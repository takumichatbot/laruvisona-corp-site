/*
  消えた会社の、サイトの行のほかに残るものの片付け。2026-12-22
  サイトと、それにぶら下がる行（問い合わせ・予約・注文・会員など）は、知らせを受けたその場で SQL（laruhp_security_event）が消す。独自ドメインは domain_release_queue が外す。
  ここで片付けるのは、残りの 3 つ：
    ・写真（site-images/company/<cid>/）
    ・LARU HP の Web の契約（Stripe）：アカウント削除と同じ決まり（lib/account-deletion-billing.ts。データはすぐ消し、請求は満了まで。満了の日に自動で解約される予約）
    ・会社ごとの控え（提案の表紙・運営のメモ・利用量・受け取り口座の写し・紹介の参加）と、請求が残っていない契約の行
  アプリ内課金の定期購入は、買った人の App Store・Google Play でしか止められない（アプリの削除の画面で、先に案内する）。取引の控え（laruhp_store_*）は会計のために残す。
  何度呼んでも同じ。できなかったものは left に入れて返す（知らせを受けたときと、毎日の /api/cron/laru-companies が、30 日のあいだやり直す）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { stripe } from '@/lib/stripe';
import { IMAGE_BUCKET, removeFolderImages } from '@/lib/account-deletion';
import { readSubscriptionsForDeletion, scheduleBillingEnd, type StripeForDeletion } from '@/lib/account-deletion-billing';
import { companyStripeRow, dropCompanyPlan } from '@/lib/hp-account/plan';
import { forgetMember, type RefDb } from '@/lib/referral/store';
import { companyImageFolder, previousStorage, storageFrom, type BucketApi } from '@/lib/storage';

type Db = Pick<SupabaseClient, 'from'>;
export type GoneCleanup = {
  photos: number;
  /** none：Web の契約は無い（終わっている）・scheduled：満了の日に解約される・manual：個別のご契約（運営が扱う） */
  contract: 'none' | 'scheduled' | 'manual' | 'unknown';
  endsAt: string | null;
  left: string[];
};

export async function cleanUpGoneCompany(db: Db, cid: string, deps: { stripe?: StripeForDeletion; bucket?: () => Pick<BucketApi, 'list' | 'remove'>; old?: () => Pick<BucketApi, 'list' | 'remove'> | null } = {}): Promise<GoneCleanup> {
  const out: GoneCleanup = { photos: 0, contract: 'unknown', endsAt: null, left: [] };

  try {
    const r = await removeFolderImages((deps.bucket ?? (() => storageFrom(null, IMAGE_BUCKET)))(), companyImageFolder(cid));
    out.photos = r.removed;
    if (!r.ok) out.left.push('photos');
  } catch (e) {
    // 写真の置き場所を設定していないサーバーには、消す写真も無い
    if ((e as Error)?.message !== 'storage_not_configured') out.left.push('photos');
  }
  // 置き場所を S3 に移す前の写真（元は残してある）も、同じように消す
  try {
    const old = (deps.old ?? (() => previousStorage(IMAGE_BUCKET)))();
    if (old && !(await removeFolderImages(old, companyImageFolder(cid))).ok) out.left.push('photos_old');
  } catch { out.left.push('photos_old'); }

  const plan = await companyStripeRow(db, cid);
  if (!plan.ok) out.left.push('contract');
  else if (plan.row?.billing_source === 'manual') out.contract = 'manual';
  else {
    const s = deps.stripe ?? (stripe as unknown as StripeForDeletion);
    const subs = await readSubscriptionsForDeletion(s, plan.row);
    const ended = subs.ok ? await scheduleBillingEnd(s, subs.subscriptions, plan.row?.contract_starts_at) : null;
    if (!ended?.ok) out.left.push('contract');
    else if (ended.reason) { out.contract = 'scheduled'; out.endsAt = ended.endsAt; }   // 請求が残っている：終わるまで、契約の行を残す
    else {
      out.contract = 'none';
      if (plan.row && !(await dropCompanyPlan(db, cid))) out.left.push('contract_row');
    }
  }

  // 会社ごとの控え（消すだけ。読み書きするのは、それぞれの持ち主のファイル。tests/schema-drift.test.ts）
  const rows = {
    brand: await db.from('laruhp_company_brand').delete().eq('cid', cid),
    notes: await db.from('laruhp_company_admin_notes').delete().eq('cid', cid),
    usage: await db.from('laruhp_usage_budget').delete().eq('cid', cid),
    payout: await db.from('hp_company_payment_accounts').delete().eq('company_public_id', cid),
  };
  for (const [name, r] of Object.entries(rows)) if (r.error) out.left.push(name);
  // LARU の紹介に参加していた会社：参加の控え・紹介リンク・明細・振込先（暗号）を消す。払った記録は、帳簿として残す（lib/referral/store.ts）
  try { await forgetMember(db as unknown as RefDb, cid); } catch { out.left.push('referral'); }
  return out;
}

/** 消えた会社か（控えは 30 日残る）。読めないときは false */
export async function isGoneCompany(db: Db, cid: string): Promise<boolean> {
  const { data, error } = await db.from('laruhp_deleted_companies').select('cid').eq('cid', cid).limit(1);
  return !error && (data?.length ?? 0) > 0;
}

/** この 30 日に消えた会社（知らせの控え。古いものは laruhp_security_events_prune が消す）。読めなければ空 */
export async function recentlyGoneCompanies(db: Db, limit = 1000): Promise<string[]> {
  const { data, error } = await db.from('laruhp_deleted_companies').select('cid').order('received_at', { ascending: false }).limit(limit);
  if (error) { console.error('[company-gone] 消えた会社の控えを読めません', error.code); return []; }
  return ((data ?? []) as Array<{ cid: string }>).map((r) => r.cid);
}

/** 記録に残す 1 行（会社の名前・写真の名前は入れない） */
export const goneLine = (r: GoneCleanup): string => `photos=${r.photos} contract=${r.contract}${r.left.length ? ` left=${r.left.join(',')}` : ''}`;
