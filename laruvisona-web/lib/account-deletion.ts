import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { ownerLaruEntitlement } from '@/lib/hp-owner-entitlement';
import { syncPublicationTarget } from '@/lib/publication-target-sync';
import { companyPublicId, entitlementBeforeSiteDelete } from '@/lib/hp-entitlement-sync';
import { storageFrom, type BucketApi } from '@/lib/storage';

/*
  アカウント削除（2026-12-02）。必要な表（supabase/account_deletion.sql）は、2026-12-02 に本番へ適用した。

  流れ（app/api/account/delete）：
    1. 削除処理中を記録する（account_deletions.state = deleting）。
       この間、写真のアップロード・サイトの作成・公開は断る（refuseWhileDeleting）。
    (2) 契約（Stripe）の終わりを予約する（lib/account-deletion-billing.ts。2026-12-02 に追加。請求が続く日は billing_ends_at に控える）
    2. サイトを 1 件ずつ消す。消す前に、サイトの削除（app/api/sites/[id] の DELETE）と同じ手順で、
       LARU SEO の公開先を退役させ（retire・site_deleted）、LARUbot へ site_deleted を送る。
       できなければ止める（記事ページが消えたあとも、LARU 側の旧入口が 301 し続けないように）。
       以前は auth.users の cascade でサイトを消すだけで、この手順を通っていなかった。
    3. 写真（site-images/{利用者ID}/）を消す。auth.users の cascade では消えない（Storage は外部キーで繋がっていない）
    4. 利用者を消す（auth.users → cascade でプロフィール・通知の登録など）
    5. 念のため写真をもう一度消し、完了を記録する
  途中で失敗したら deleting のまま止める。もう一度削除を押すと、続きから進む（どの段も、何度やっても同じ結果になる）。
  表がまだ無い（SQL 未適用）ときは、記録なしで 2〜5 を行う（今の本番より悪くならない。ただし受付の停止は効かない）。
*/
export const IMAGE_BUCKET = 'site-images';

/* ── 方針（報告の未決事項 1〜4）。決まったら、ここ（と呼んでいる 1 か所）だけを変える ──
   1. 契約中（最低利用期間中を含む）の削除：2026-12-02 に案 a に決めた（データはすぐ消す・請求は満了まで続け、満了の日に自動で解約）。
      中身は lib/account-deletion-billing.ts（削除 API の 2 の段で Stripe に解約を予約する。以前は「解約が済むまで削除しない」409 だった）。
   2. 残すもの：この表（account_deletions）には、利用者 ID・日時・進み具合・消した写真の数・失敗の要約だけを置く。残す期間は未決（消す仕組みはまだ作らない）。
   3. 手動の契約（Stripe の ID が無いのに、契約が続いている状態）：manualContract で切り替える。
        'allow'         … 今の動き（止めない）
        'contact_first' … 担当者が契約の扱いを確かめるまで、削除を止める（409 manual_contract）
   4. 解約の流れ：削除とは別の画面・API で扱う（ここでは変えない）。 */
export interface DeletionPolicy { manualContract: 'allow' | 'contact_first' }
export const DELETION_POLICY: DeletionPolicy = { manualContract: 'allow' };

type ProfileForPolicy = { stripe_customer_id?: string | null; stripe_subscription_id?: string | null; subscription_status?: string | null } | null;
const LIVE_STATUS = new Set(['active', 'trialing', 'past_due']);

/** 方針 3：手動の契約として、削除を止めるか（止めるときは画面に出す文） */
export function manualContractBlock(profile: ProfileForPolicy, policy: DeletionPolicy = DELETION_POLICY): { error: 'manual_contract'; message: string } | null {
  if (policy.manualContract !== 'contact_first' || !profile) return null;
  if (profile.stripe_customer_id || profile.stripe_subscription_id) return null;   // Stripe の契約は、削除 API の Stripe の確認で扱う
  if (!LIVE_STATUS.has(String(profile.subscription_status || ''))) return null;
  return { error: 'manual_contract', message: 'ご契約の扱いを担当者が確かめてから削除します。お手数ですが、お問い合わせください' };
}

/* ── 削除の進み具合 ── */
export type DeletionRecordState = 'none' | 'deleting' | 'completed';
export type DeletionState = { ok: true; state: DeletionRecordState; installed: boolean } | { ok: false };

/** 表がまだ無い（SQL 未適用）ことを示すエラーか（PostgREST の PGRST205・PostgreSQL の 42P01） */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  const m = error.message || '';
  return /account_deletions/.test(m) && /not find|does not exist/.test(m);
}

/**
 * その利用者の削除の記録。
 * 表が無い環境（SQL 未適用）では、記録なし（none）として今までどおり動かす（installed: false）。
 * 読めなかったときは ok: false（呼ぶ側は受け付けずに 503 を返す。削除中にアップロードを通さないため）。
 */
export async function deletionState(admin: SupabaseClient, userId: string): Promise<DeletionState> {
  const { data, error } = await admin.from('account_deletions').select('state').eq('user_id', userId).maybeSingle();
  if (error) return isMissingTable(error) ? { ok: true, state: 'none', installed: false } : { ok: false };
  const state = data?.state === 'deleting' || data?.state === 'completed' ? data.state : 'none';
  return { ok: true, state, installed: true };
}

/**
 * 削除中（または削除済み）なら、受け付けない応答を返す（写真の追加・サイトの作成・公開）。
 * 状態は 423（既存の画面が 409 を「版の食い違い」、403 を「契約が要る」として扱うので、それと重ねない）。
 * 完了の記録があるのに届いた要求（削除の直前に受け付けた要求の続き）も断る。
 */
export async function refuseWhileDeleting(admin: SupabaseClient, userId: string, action: string): Promise<NextResponse | null> {
  const s = await deletionState(admin, userId);
  if (!s.ok) return NextResponse.json({ error: `いまは${action}できません。時間をおいてもう一度お試しください`, code: 'deletion_state_unknown' }, { status: 503 });
  if (s.state !== 'none') return NextResponse.json({ error: `アカウントの削除中のため、${action}できません`, code: 'account_deleting' }, { status: 423 });
  return null;
}

/**
 * 1. 削除処理中を記録する。すでに記録があれば（前回途中で止まった）、そのまま続きから進む。
 * 表が無いとき（SQL 未適用）は、記録なし（tracked: false）で進める。
 * 表が無いときの書き込みの失敗の形は PostgREST の版で違う（隔離環境の 12.2.3 は 404 と空の本文）。
 * そのため書き込みに失敗したら、読み出し（deletionState）で「表が無い」のかを確かめてから決める。
 */
export async function startDeletion(admin: SupabaseClient, userId: string): Promise<{ ok: true; tracked: boolean; removedImages: number } | { ok: false }> {
  const started = await admin.from('account_deletions')
    .upsert({ user_id: userId, state: 'deleting', updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select('removed_images')
    .single();
  if (!started.error) return { ok: true, tracked: true, removedImages: Number(started.data?.removed_images || 0) };
  const probe = isMissingTable(started.error) ? { ok: true as const, state: 'none' as const, installed: false } : await deletionState(admin, userId);
  if (probe.ok && !probe.installed) {
    console.warn('[account-delete] account_deletions が無いので、記録なしで進めます（supabase/account_deletion.sql が未適用）');
    return { ok: true, tracked: false, removedImages: 0 };
  }
  console.error('[account-delete] 削除処理中を記録できませんでした', started.error.code ?? started.status);
  return { ok: false };
}

/** 進み具合を書く（記録なしのときは何もしない。失敗しても削除そのものは止めない。記録の失敗はログに残す） */
export async function recordDeletion(admin: SupabaseClient, userId: string, tracked: boolean, patch: Record<string, unknown>): Promise<void> {
  if (!tracked) return;
  const { error } = await admin.from('account_deletions').update({ ...patch, updated_at: new Date().toISOString() }).eq('user_id', userId);
  if (error) console.error('[account-delete] 進み具合を記録できませんでした', error.code);
}

/* ── 2. サイト ── */
type SiteRow = { id: string; user_id: string; slug: string | null; custom_domain: string | null; settings_json: unknown };
export type SitesOutcome =
  | { ok: true; removed: number }
  | { ok: false; code: 'sites_not_read' | 'publication_target_pending' | 'entitlement_pending' | 'site_not_deleted'; message: string };

/**
 * その利用者のサイトを、1 件ずつ「外部の後始末 → 行の削除」の順で消す。何度呼んでも同じ結果になる（消し終えたサイトは次の呼び出しでは出てこない）。
 * 外部の後始末は、サイトの削除（app/api/sites/[id] の DELETE）と同じ手順・同じ判定（変えるときは両方）：
 *   ・LARU SEO の公開先を退役（retire・site_deleted）。消してよいと言えない結果なら止める
 *   ・LARUbot へ site_deleted。同じ会社（public_id）を使うサイトが残っていれば送らない（最後の 1 件を消す前に送る）。届かなければ止める
 */
export async function removeUserSites(service: SupabaseClient, userId: string): Promise<SitesOutcome> {
  const ownerSeo = (await ownerLaruEntitlement(service, userId)).seo;
  const { data: owner } = await service.from('profiles').select('plan').eq('id', userId).maybeSingle();
  const plan = (owner?.plan as string | null) ?? null;
  let removed = 0;
  // 削除中はサイトの作成を断っているが、記録より前に受け付けた作成が後から入ることがある。無くなるまで読み直す（上限あり）
  for (let round = 0; round < 5; round++) {
    const listed = await service.from('sites').select('id, user_id, slug, custom_domain, settings_json').eq('user_id', userId).order('id');
    if (listed.error) return { ok: false, code: 'sites_not_read', message: 'サイトを確認できませんでした。もう一度押すと続きから進みます' };
    const sites = (listed.data ?? []) as SiteRow[];
    if (sites.length === 0) return { ok: true, removed };
    for (const target of sites) {
      const retired = await syncPublicationTarget(target, 'retire', { event: 'site_deleted', ownerSeo, reason: 'site_deleted' });
      if (!retired.safeForRemoval) {
        return { ok: false, code: 'publication_target_pending', message: '記事の公開先の切り替えができなかったため、削除を途中で止めました。少し時間をおいて、もう一度押すと続きから進みます' };
      }
      const pid = companyPublicId(target.settings_json);
      if (pid) {
        const remaining = await service.from('sites').select('id, settings_json').eq('user_id', userId);
        if (remaining.error) return { ok: false, code: 'sites_not_read', message: 'サイトを確認できませんでした。もう一度押すと続きから進みます' };
        const shared = (remaining.data ?? []).some((s) => s.id !== target.id && companyPublicId(s.settings_json) === pid);
        if (!shared && !(await entitlementBeforeSiteDelete(service, target, plan))) {
          return { ok: false, code: 'entitlement_pending', message: 'AIチャットの契約情報を切り替えられなかったため、削除を途中で止めました。少し時間をおいて、もう一度押すと続きから進みます' };
        }
      }
      const gone = await service.from('sites').delete().eq('id', target.id).eq('user_id', userId).select('id');
      if (gone.error) return { ok: false, code: 'site_not_deleted', message: 'サイトを削除できませんでした。もう一度押すと続きから進みます' };
      removed += gone.data?.length ?? 0;
    }
  }
  return { ok: false, code: 'site_not_deleted', message: 'サイトを削除しきれませんでした。もう一度押すと続きから進みます' };
}

/* ── 3・5. 写真 ── */
/**
 * site-images の、その場所（人の {userId}/・会社の company/{cid}/）の直下を、無くなるまで消す（アップロードは直下にだけ置く：app/api/images/upload）。
 * 何度呼んでも同じ結果になる。途中で失敗したら、それまでに消した数と ok: false を返す（続きは次の呼び出しで消す）。
 * 消す指示が 1 件も消さなかったとき（同じ削除を 2 回押して、もう一方が先に消した等）は、読み直して確かめる。2 回続いたら失敗とする。
 */
export async function removeFolderImages(bucket: Pick<BucketApi, 'list' | 'remove'>, folder: string): Promise<{ ok: boolean; removed: number }> {
  let removed = 0, stalled = 0;
  for (let round = 0; round < 50; round++) {
    const listed = await bucket.list(folder, { limit: 1000, offset: 0 });
    if (listed.error) return { ok: false, removed };
    const files = (listed.data || []).filter((o) => o.id !== null).map((o) => `${folder}/${o.name}`);
    if (files.length === 0) return { ok: true, removed };
    const gone = await bucket.remove(files);
    if (gone.error || !gone.data) return { ok: false, removed };
    if (gone.data.length === 0) {
      if (++stalled >= 2) return { ok: false, removed };
      continue;
    }
    stalled = 0;
    removed += gone.data.length;
  }
  return { ok: false, removed };
}
export const removeUserImages = (admin: SupabaseClient, userId: string) => removeFolderImages(storageFrom(admin, IMAGE_BUCKET), userId);

/* ── 削除したあとに届く、契約（Stripe）の知らせ ──
   削除した人の契約は、請求の満了の日まで Stripe に残る（lib/account-deletion-billing.ts）。
   その間と満了の日に届く webhook・定期の突き合わせ（app/api/cron/subscription-sync）は、こちらに直す相手（プロフィール）が無い。 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 契約の metadata の利用者 ID（申し込みのときに入れている：app/api/stripe/checkout の subscription_data.metadata） */
export function userIdOfSubscription(metadata: unknown): string | null {
  const id = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).supabase_user_id : null;
  return typeof id === 'string' && UUID_RE.test(id) ? id : null;
}

/** その利用者のアカウント削除の記録があるか（読めないとき・表が無いときは false） */
export async function deletionRecorded(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.from('account_deletions').select('user_id').eq('user_id', userId).maybeSingle();
  return !error && !!data;
}

/** その利用者が、認証（auth.users）にもう居ないか。削除の指示が失敗したように見えても、同時に押した別の削除が先に消していることがある */
export async function userAlreadyGone(admin: SupabaseClient, userId: string): Promise<boolean> {
  const found = await admin.auth.admin.getUserById(userId);
  if (found.data?.user) return false;
  const e = found.error as { status?: number; code?: string } | null;
  return !!e && (e.status === 404 || e.code === 'user_not_found');
}
