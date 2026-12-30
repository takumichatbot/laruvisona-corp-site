// アプリ内課金の窓口（HP のサーバー）。2026-12-16（larubot.tokyo 側の 14〜16 回目の返事・出荷 321・322）
//
// - 買う前：会社の管理者か・二重の契約にならないかを確かめ、会社×人の札（Apple の appAccountToken・Google の
//   obfuscatedExternalAccountId）を渡す（storeIntent）
// - 買ったあと・ストアの通知・毎日の読み直し：ストアで確かめた状態（lib/store/apple.ts・google.ts）を控え（新しい DB の 14）に置き、
//   権利の正本へ渡す（applySubscription・applyCredits）
//     LARU HP のプラン … 会社の契約の表（lib/hp-account/plan.ts の applyStorePlan）＋ larubot への権利の連携
//     LARUbot・LARU SEO・LARU CALL … larubot の口（/api/hp/v1/store/subscriptions・credits）
// - 同じ会社の送りは 1 本ずつ（14 回目の 1 章）。この起動の中で会社ごとに順に流す（HP のサービスは 1 台）
// - 渡せなかったときは send_error に残し、5 分ごと（1 日のあいだ）と、毎日の読み直し（/api/cron/store-reconcile）で送り直す
// - 試しの購入（Sandbox）は、LARU HP のプランは LARUHP_STORE_SANDBOX_CIDS の会社と、運営の試し用のアカウント（「+」付きのアドレス）が買ったものだけに写す。
//   一度写した定期購入は、そのあとの更新・終わりも写す（終わりが写らないと、試しのプランが残るため）。larubot 側は larubot が印で決める
import type { SupabaseClient } from '@supabase/supabase-js';
import { storeApi, LarubotApiError, type HpServerClient, type StoreName } from '@/lib/laru-auth/hp-server-client';
import { applyStorePlan, clientLink, companyPlanRow } from '@/lib/hp-account/plan';
import { companyPlanChanged } from '@/lib/hp-account/company-sites';
import { syncArticleTargetLater } from '@/lib/hp-account/article-target';
import { hasServiceAccess } from '@/lib/subscription-access';
import { NUMBER_FEE, productKey, type CatalogItem, type ConsumableItem } from './catalog';
import { companyPlanStatus, isUsable, type StoreSnapshot, type StoreState } from './snapshot';
import { storeRefHash } from './apple';
import { noteStore } from '@/lib/referral/earn';
import type { RefDb } from '@/lib/referral/store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

export type GatewayDeps = {
  /** 新しい DB の service_role */
  db: Db;
  /** larubot のサーバー同士の口（無ければ larubot へは渡さず send_error に残す） */
  larubot: HpServerClient | null;
  /** LARU HP のプランを Sandbox の購入で写してよい会社 */
  sandboxCompanies: ReadonlySet<string>;
  /** 運営の試し用のアカウント（lib/adminAuth.ts の isAdminAlias）が、いまアプリで買ったもの */
  ownerTest?: boolean;
};

export function sandboxCompaniesFromEnv(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set((env.LARUHP_STORE_SANDBOX_CIDS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
}

/* ── 会社ごとに 1 本ずつ ── */
const chains = new Map<string, Promise<unknown>>();
export function serial<T>(cid: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(cid) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  chains.set(cid, next);
  void next.catch(() => undefined).finally(() => { if (chains.get(cid) === next) chains.delete(cid); });
  return next;
}

/* ── 買う前 ── */

const MESSAGES: Record<string, string> = {
  not_admin: '購入できるのは、会社の管理者だけです。',
  company_gone: '会社が見つかりません。',
  web_active: 'このサービスは Web でご契約中のため、アプリでは購入できません。',
  store_active: 'このサービスは、ほかの管理者の方、またはほかのストアでご契約中です。',
  included_in_hp: 'LARU HP のプランに、このサービスが含まれています。',
  not_sold: 'このサービスは、いまアプリでは購入できません。',
  granted: 'このサービスは運営からのご提供でお使いです。',
  no_call_plan: '追加の件数は、アプリで LARU CALL をご契約中の会社だけ購入できます。',
  not_open: 'いまは新しいお申し込みを受け付けていません。時間をおいてお試しください。',
  capacity_full: 'いまは新しいお申し込みを受け付けていません。時間をおいてお試しください。',
  company_required: '会社を選んでから購入してください。',
  // エージェンシーのクライアントの会社（larubot の「Web の返事 10」の 2-2）
  agency_client: 'この会社は、エージェンシーのご契約で使えます。プランの購入は要りません。',
  update_app: 'LARU CALL のお申し込みは、新しい版のアプリからお願いします。ストアで LARU を更新してから、もう一度お試しください。',
};
// LARU CALL の番号の用意代（2026-12-26）
const FEE_MESSAGES: Record<string, string> = {
  no_call_plan: '番号の用意代は、アプリで LARU CALL をご契約中の会社だけお支払いいただけます。',
  number_ready: '受付の番号が、もうあるか、用意を始めているので、番号の用意代はかかりません。',
  already_paid: '番号の用意代は、もうお支払いいただいています。',
};
// LARU CALL のオプション（18 回目の 3 章）。アプリの中では、ほかの払い方へは案内しない（ストアの決まり）
const OPTION_MESSAGES: Record<string, string> = {
  no_call_plan: 'オプションは、アプリで LARU CALL の基本プランをご契約中の会社だけ購入できます。',
  web_active: 'LARU CALL を Web でご契約中のため、アプリではオプションを購入できません。',
  store_active: 'このオプションは、ほかの管理者の方、またはほかのストアでご契約中です。',
};
export function eligibilityMessage(reason: string, item?: CatalogItem | ConsumableItem): string {
  if (item && !('calls' in item) && item.service === 'call_option' && OPTION_MESSAGES[reason]) return OPTION_MESSAGES[reason];
  if (item && 'calls' in item && item.id === NUMBER_FEE.id && FEE_MESSAGES[reason]) return FEE_MESSAGES[reason];
  return MESSAGES[reason] ?? 'いまは購入できません。時間をおいてお試しください。';
}

export type IntentResult =
  | { allowed: true; reason: string; accountToken: string }
  | { allowed: false; reason: string; message: string };

/** 会社×人の札（無ければ作る）。同じ会社×人なら、いつも同じ札 */
export async function accountToken(db: Db, cid: string, sub: string): Promise<string> {
  const got = await db.from('laruhp_store_accounts').select('token').eq('cid', cid).eq('sub', sub).maybeSingle();
  if (got.error) throw new Error('store_db');
  if (got.data?.token) return got.data.token as string;
  const made = await db.from('laruhp_store_accounts').upsert({ cid, sub }, { onConflict: 'cid,sub' }).select('token').single();
  if (made.error || !made.data?.token) throw new Error('store_db');
  return made.data.token as string;
}

/** 札から会社と人を引く（Apple の appAccountToken・Google の obfuscatedExternalAccountId） */
export async function accountByToken(db: Db, token: string | null): Promise<{ cid: string; sub: string } | null> {
  if (!token || !/^[0-9a-f-]{36}$/i.test(token)) return null;
  const { data, error } = await db.from('laruhp_store_accounts').select('cid, sub').eq('token', token.toLowerCase()).maybeSingle();
  if (error) throw new Error('store_db');
  return data ? { cid: data.cid as string, sub: data.sub as string } : null;
}

/**
 * 札の無い購入を、アプリで開いた会社の管理者の会社へ付ける。2026-12-16
 * ストアの画面で買われた定期購入（Apple のストリームライン購入・Google Play の画面から）には札が付かない。
 * そのお客さまがアプリを開いて「購入を復元」したときに、いま開いている会社（管理者だけ）のものとして受け取る。
 * 札があるのに引けない購入（別の環境の札・消えた会社×人）は付けない。一度付いた購入は、控えの会社が正（applySubscription）
 */
export function claimAccount(
  token: string | null | undefined, scope: { cid: string | null; perm: string | null }, sub: string,
): { cid: string; sub: string } | null {
  if (token) return null;
  if (!scope.cid || scope.perm !== 'admin' || !sub) return null;
  return { cid: scope.cid, sub };
}

/** LARU HP のプランを買えるか（Web の契約・ほかのストアの契約と重ならないか・クライアントの会社でないか） */
async function hpEligibility(db: Db, cid: string, store: StoreName): Promise<{ allowed: boolean; reason: string }> {
  const client = await clientLink(db, cid);
  if (!client.ok) throw new Error('store_db');
  if (client.link) return { allowed: false, reason: 'agency_client' };
  const cur = await companyPlanRow(db, cid);
  if (!cur) throw new Error('store_db');
  const row = cur.row;
  if (!row || !hasServiceAccess(row.subscription_status)) return { allowed: true, reason: 'ok' };
  const source = row.billing_source ?? 'stripe';
  if (source === 'stripe' || source === 'manual') return { allowed: false, reason: 'web_active' };
  const same = (source === 'app_store' && store === 'apple') || (source === 'google_play' && store === 'google');
  return same ? { allowed: true, reason: 'change_in_store' } : { allowed: false, reason: 'store_active' };
}

export async function storeIntent(deps: GatewayDeps, q: {
  cid: string | null; sub: string; perm: string | null; store: StoreName; item: CatalogItem | ConsumableItem;
  /** アプリの購入の画面に、番号の用意代（はじめの 1 回だけ）を出しているか。古い版のアプリは送らない */
  feeShown?: boolean;
}): Promise<IntentResult> {
  const refuse = (reason: string): IntentResult => ({ allowed: false, reason, message: eligibilityMessage(reason, q.item) });
  if (!q.cid) return refuse('company_required');
  if (q.perm !== 'admin') return refuse('not_admin');
  let verdict: { allowed: boolean; reason: string; numberFee?: 'due' | null };
  if ('calls' in q.item || q.item.owner === 'larubot') {
    if (!deps.larubot) throw new Error('larubot_not_configured');
    const product = 'calls' in q.item ? q.item.larubotProduct : q.item.larubotProduct!;
    verdict = await storeApi(deps.larubot).eligibility({ cid: q.cid, sub: q.sub, product, store: q.store });
  } else {
    verdict = await hpEligibility(deps.db, q.cid, q.store);
  }
  if (!verdict.allowed) return refuse(verdict.reason);
  // 番号の用意代がかかる会社の、はじめての LARU CALL のお申し込み：買う前に、その費用を見せていないアプリ（古い版）では受けない
  if (!('calls' in q.item) && q.item.service === 'call' && verdict.numberFee === 'due' && verdict.reason !== 'change_in_store' && !q.feeShown) return refuse('update_app');
  return { allowed: true, reason: verdict.reason, accountToken: await accountToken(deps.db, q.cid, q.sub) };
}

/* ── 買ったあと・通知・読み直し ── */

type SubRow = {
  store_ref: string; store: StoreName; cid: string; sub: string | null; owner: 'hp' | 'larubot'; product: string;
  store_product: string; source_id: string; state: StoreState; period_end: string | null; auto_renew: boolean;
  environment: 'production' | 'sandbox' | 'xcode'; event_at: string;
  /** 控えから読んだときだけ：正本へ渡せなかった理由・渡せた時刻 */
  send_error?: string | null;
  sent_at?: string | null;
};
/** 試しの購入で、もう会社に写してあるもの（続きも写してよい） */
const testApplied = (r: SubRow | null): boolean => !!r && r.environment === 'sandbox' && !!r.sent_at && !r.send_error;

export type ApplyResult =
  | { ok: true; storeRef: string; cid: string; state: StoreState; periodEnd: string | null; stale: boolean; sent: boolean; error: string | null }
  | { ok: false; error: 'unknown_account' | 'company_mismatch' };

const larubotEnv = (e: SubRow['environment']) => (e === 'production' ? 'production' as const : 'sandbox' as const);

function sendError(e: unknown): string {
  if (e instanceof LarubotApiError) return e.status === 404 ? 'company_gone' : e.code;
  return e instanceof Error ? e.message.slice(0, 120) : 'error';
}

async function forwardSubscription(deps: GatewayDeps, row: SubRow, item: CatalogItem, known = false): Promise<string | null> {
  try {
    if (row.owner === 'larubot') {
      if (!deps.larubot) return 'larubot_not_configured';
      await storeApi(deps.larubot).subscription({
        // 商品の名前は、控えのもの：プランを替えたときの「前の購入が終わった」を、新しい商品の名前で送らない（「Web の返事 08」の 6 章）
        cid: row.cid, product: row.product, store: row.store, state: row.state === 'pending' ? 'billing_retry' : row.state,
        periodEnd: isUsable(row.state) ? row.period_end : null, autoRenew: row.auto_renew, eventAt: row.event_at,
        storeRef: row.store_ref, environment: larubotEnv(row.environment),
      });
      // LARU SEO を買った：公開中のサイトに、記事の一覧（コラム）をすぐに出す（lib/hp-account/article-target.ts）
      if (item.service === 'seo') await syncArticleTargetLater(deps.db, row.cid, `seo_${row.state}`);
      return null;
    }
    // LARU HP のプラン：試しの購入は、決めた会社・運営の試し用のアカウント・もう写してあるもの（と手元の Xcode の試験）だけ
    if (row.environment === 'sandbox' && !deps.sandboxCompanies.has(row.cid) && !deps.ownerTest && !known) {
      // 審査の前に、持ち主が自分の会社で試すときのため：LARUHP_STORE_SANDBOX_CIDS に足す会社の番号を残す（人の名前・購入の中身は書かない）
      console.info('[store] 試しの購入を受け取りました（この会社には反映しません）', row.cid, item.plan, row.store);
      return 'sandbox_not_allowed';
    }
    const status = companyPlanStatus(row.state);
    const before = (await companyPlanRow(deps.db, row.cid))?.row ?? null;
    const r = await applyStorePlan(deps.db, {
      cid: row.cid, plan: item.plan, status, periodEnd: row.period_end,
      billingSource: row.store === 'apple' ? 'app_store' : 'google_play', storeRef: row.store_ref,
    });
    if (r !== 'applied') return r;
    // larubot への権利の連携（LARU HP のプランに付く LARUbot・LARU SEO）。送れなければ、あとで送り直す（send_error）
    let failed: string | null = null;
    if (deps.larubot) {
      const usable = status === 'active' || status === 'trialing';
      try {
        await deps.larubot.entitlement(usable
          ? { cid: row.cid, plan: item.plan, state: 'active', eventAt: row.event_at }
          : { cid: row.cid, state: 'cancelled', eventAt: row.event_at });
      } catch (e) { failed = sendError(e); }
    }
    // 公開ページの作り直し・記事の公開先・契約が終わったときの非公開（lib/hp-account/company-sites.ts）。契約はもう写したので、送れなくても行う
    await companyPlanChanged(deps.db as unknown as SupabaseClient, row.cid, { plan: before?.plan ?? null, status: before?.subscription_status ?? null }, { plan: item.plan, status }, `store_${row.state}`,
      { keepPublished: row.environment !== 'production' });
    return failed;
  } catch (e) {
    return sendError(e);
  }
}

async function readSub(db: Db, storeRef: string): Promise<SubRow | null> {
  const { data, error } = await db.from('laruhp_store_subscriptions').select('*').eq('store_ref', storeRef).maybeSingle();
  if (error) throw new Error('store_db');
  return (data as SubRow | null) ?? null;
}

/** その会社が、アプリで買った定期購入（product：larubot の商品は bot.starter.monthly・HP は hp:hp:monthly の形）。読めなければ null */
export async function companyProducts(db: Db, cid: string): Promise<Array<Pick<SubRow, 'product' | 'state'>> | null> {
  const { data, error } = await db.from('laruhp_store_subscriptions').select('product, state').eq('cid', cid).limit(200);
  return error ? null : data ?? [];
}

async function markSent(db: Db, table: string, storeRef: string, error: string | null) {
  await db.from(table).update(error ? { send_error: error } : { sent_at: new Date().toISOString(), send_error: null }).eq('store_ref', storeRef);
}

/**
 * 自動更新が入っているか。ストアの答えに更新の情報が無いとき（アプリから、取引だけが届いたとき）は分からないので、
 * 同じ期間の控えの印を残す（解約の予約を、後から届いた取引で消さない・入っているものを「止まっている」にしない）。
 * 期間が新しくなっていれば、買った・更新された直後なので入っている
 */
export function knownAutoRenew(
  snap: Pick<StoreSnapshot, 'autoRenew' | 'periodEnd' | 'state'>, existing: Pick<SubRow, 'auto_renew' | 'period_end'> | null,
): boolean {
  if (snap.autoRenew !== null) return snap.autoRenew;
  const samePeriod = !!existing?.period_end && !!snap.periodEnd && Date.parse(existing.period_end) === Date.parse(snap.periodEnd);
  return samePeriod ? existing!.auto_renew : isUsable(snap.state);
}

/** その定期購入（控えの鍵）の、自動更新が入っているか（画面に「次の更新日」か「この日で終わる」かを出すため）。読めない・無いときは null */
export async function autoRenewOf(db: Db, storeRef: string | null | undefined): Promise<boolean | null> {
  if (!storeRef) return null;
  const { data, error } = await db.from('laruhp_store_subscriptions').select('auto_renew').eq('store_ref', storeRef).maybeSingle();
  return error || typeof data?.auto_renew !== 'boolean' ? null : data.auto_renew;
}

/** その定期購入が、試しの購入（TestFlight・Google のテスト・手元の Xcode。お金は動いていない）か。読めない・無いときは false */
export async function trialSubscription(db: Db, storeRef: string | null | undefined): Promise<boolean> {
  if (!storeRef) return false;
  const { data, error } = await db.from('laruhp_store_subscriptions').select('environment').eq('store_ref', storeRef).maybeSingle();
  return !error && (data?.environment === 'sandbox' || data?.environment === 'xcode');
}

/**
 * 定期購入の状態を控えに置き、正本へ渡す。
 * account は買ったときの札（Apple の appAccountToken・Google の obfuscatedExternalAccountId）から引いた会社と人。
 * 控えがある（2 回目以降・通知）ときは控えの会社を使う。expectCid を渡すと、違う会社なら company_mismatch
 */
export async function applySubscription(deps: GatewayDeps, input: {
  snap: StoreSnapshot; item: CatalogItem; account: { cid: string; sub: string } | null; expectCid?: string | null;
}): Promise<ApplyResult> {
  const { snap, item } = input;
  const storeRef = storeRefHash(snap.store, snap.storeRef);
  const existing = await readSub(deps.db, storeRef);
  const cid = existing?.cid ?? input.account?.cid ?? null;
  if (!cid) return { ok: false, error: 'unknown_account' };
  if (input.expectCid && input.expectCid !== cid) return { ok: false, error: 'company_mismatch' };
  if (existing && Date.parse(existing.event_at) > Date.parse(snap.eventAt)) {
    return { ok: true, storeRef, cid, state: existing.state, periodEnd: existing.period_end, stale: true, sent: false, error: null };
  }
  const row: SubRow = {
    store_ref: storeRef, store: snap.store, cid, sub: existing?.sub ?? input.account?.sub ?? null, owner: item.owner,
    product: item.larubotProduct ?? productKey(item), store_product: snap.productId, source_id: snap.storeRef,
    state: snap.state, period_end: snap.periodEnd, auto_renew: knownAutoRenew(snap, existing), environment: snap.environment, event_at: snap.eventAt,
  };
  const up = await deps.db.from('laruhp_store_subscriptions').upsert(row, { onConflict: 'store_ref' });
  if (up.error) throw new Error('store_db');
  // 紹介された会社の支払いなら、紹介した人の報酬の明細に足す（返金・取り消しは引く。lib/referral/earn.ts。うまくいかなくても、契約の処理は進む）
  await noteStore(deps.db as unknown as RefDb, row, item);

  return serial(cid, async () => {
    // Google：段の変更などで購入トークンが替わったら、前の定期購入を expired で送ってから新しいほうを送る（14 回目の 1 章）
    if (snap.replaces) {
      const oldRef = storeRefHash(snap.store, snap.replaces);
      const old = await readSub(deps.db, oldRef);
      if (old && old.state !== 'expired') {
        const ended: SubRow = { ...old, state: 'expired', event_at: snap.eventAt };
        await deps.db.from('laruhp_store_subscriptions').update({ state: 'expired', replaced_by: storeRef, event_at: snap.eventAt }).eq('store_ref', oldRef);
        if (old.owner === 'larubot') await markSent(deps.db, 'laruhp_store_subscriptions', oldRef, await forwardSubscription(deps, ended, item));
      }
    }
    const error = await forwardSubscription(deps, row, item, testApplied(existing));
    await markSent(deps.db, 'laruhp_store_subscriptions', storeRef, error);
    return { ok: true as const, storeRef, cid, state: row.state, periodEnd: row.period_end, stale: false, sent: !error, error };
  });
}

export type CreditsResult =
  | { ok: true; storeRef: string; cid: string; sent: boolean; error: string | null; left: number | null }
  | { ok: false; error: 'unknown_account' | 'company_mismatch' };

/** LARU CALL の追加の件数・番号の用意代（消耗型）。1 回の購入で 1 行。返金は state revoked */
export async function applyCredits(deps: GatewayDeps, input: {
  store: StoreName; sourceId: string; item: ConsumableItem; quantity: number; state: 'purchased' | 'revoked';
  eventAt: string; environment: SubRow['environment']; account: { cid: string; sub: string } | null; expectCid?: string | null;
}): Promise<CreditsResult> {
  const storeRef = storeRefHash(input.store, input.sourceId);
  const got = await deps.db.from('laruhp_store_credits').select('cid, sub, state').eq('store_ref', storeRef).maybeSingle();
  if (got.error) throw new Error('store_db');
  const cid = (got.data?.cid as string | undefined) ?? input.account?.cid ?? null;
  if (!cid) return { ok: false, error: 'unknown_account' };
  if (input.expectCid && input.expectCid !== cid) return { ok: false, error: 'company_mismatch' };
  const quantity = input.item.calls ? Math.min(10, Math.max(1, Math.floor(input.quantity) || 1)) : 1;
  const up = await deps.db.from('laruhp_store_credits').upsert({
    store_ref: storeRef, store: input.store, cid, sub: (got.data?.sub as string | null | undefined) ?? input.account?.sub ?? null,
    product: input.item.larubotProduct, quantity, state: got.data?.state === 'revoked' ? 'revoked' : input.state,
    environment: input.environment, source_id: input.sourceId, event_at: input.eventAt,
  }, { onConflict: 'store_ref' });
  if (up.error) throw new Error('store_db');
  return serial(cid, async () => {
    let error: string | null = null;
    let left: number | null = null;
    try {
      if (!deps.larubot) throw new Error('larubot_not_configured');
      const r = await storeApi(deps.larubot).credits({
        cid, product: input.item.larubotProduct, quantity, store: input.store, storeRef, state: input.state,
        eventAt: input.eventAt, environment: larubotEnv(input.environment),
      });
      left = r.credits.left;
    } catch (e) {
      error = sendError(e);
    }
    await markSent(deps.db, 'laruhp_store_credits', storeRef, error);
    return { ok: true as const, storeRef, cid, sent: !error, error, left };
  });
}

/** まだ渡せていない定期購入 */
export async function unsentSubscriptions(db: Db, limit = 500): Promise<SubRow[]> {
  const { data, error } = await db.from('laruhp_store_subscriptions').select('*').not('send_error', 'is', null).limit(limit);
  if (error) throw new Error('store_db');
  return (data ?? []) as SubRow[];
}

/** 毎日の読み直しで見る定期購入（使える・支払いのやり直し・保留中・まだ渡せていない） */
export async function liveSubscriptions(db: Db, limit = 500): Promise<SubRow[]> {
  const live = await db.from('laruhp_store_subscriptions').select('*').in('state', ['trial', 'active', 'grace', 'billing_retry', 'pending']).limit(limit);
  if (live.error) throw new Error('store_db');
  const seen = new Map<string, SubRow>();
  for (const r of [...((live.data ?? []) as SubRow[]), ...await unsentSubscriptions(db, limit)]) seen.set(r.store_ref, r);
  return [...seen.values()];
}

/** 送り直しても変わらない理由（決めた会社でない試しの購入・閉じた会社・Web でご契約中） */
const NO_RETRY = new Set(['sandbox_not_allowed', 'company_gone', 'web_active', 'store_active']);
/** 5 分ごとの送り直しの相手か：あとで通る見込みのある理由で、出来事から 1 日のあいだだけ（そのあとは、毎日の読み直しに任せる） */
export function retryableNow(row: { send_error?: string | null; event_at: string }, at = Date.now()): boolean {
  return !!row.send_error && !NO_RETRY.has(row.send_error) && at - Date.parse(row.event_at) < 24 * 60 * 60_000;
}

/** まだ渡せていない追加の件数（毎日の読み直しで送り直す） */
export async function unsentCredits(db: Db, limit = 500) {
  const { data, error } = await db.from('laruhp_store_credits').select('*').not('send_error', 'is', null).limit(limit);
  if (error) throw new Error('store_db');
  return (data ?? []) as Array<{ store_ref: string; store: StoreName; cid: string; sub: string | null; product: string; quantity: number; state: 'purchased' | 'revoked'; environment: SubRow['environment']; source_id: string; event_at: string; send_error?: string | null }>;
}

/** 控えの定期購入（Google の購入トークンなどから、返金の知らせを控えに当てるとき） */
export async function subscriptionBySource(db: Db, store: StoreName, sourceId: string): Promise<SubRow | null> {
  return readSub(db, storeRefHash(store, sourceId));
}

/** 控えの追加の件数（Google の返金の知らせを控えに当てるとき） */
export async function creditBySource(db: Db, store: StoreName, sourceId: string): Promise<{ product: string; quantity: number; environment: SubRow['environment'] } | null> {
  const { data, error } = await db.from('laruhp_store_credits').select('product, quantity, environment').eq('store_ref', storeRefHash(store, sourceId)).maybeSingle();
  if (error) throw new Error('store_db');
  return (data as { product: string; quantity: number; environment: SubRow['environment'] } | null) ?? null;
}
