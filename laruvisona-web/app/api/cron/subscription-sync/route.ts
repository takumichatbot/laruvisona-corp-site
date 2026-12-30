import { revalidateOwnerSites } from '@/lib/revalidate-owner-sites';
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { stripe } from '@/lib/stripe';
import { readContactBody } from '@/lib/contact-contract';
import { unpublishSitesOfUser } from '@/lib/unpublish-on-cancel';
import { afterBillingChange, beforeBillingChange, beforeCancel } from '@/lib/publication-target-sync';
import { deletionRecorded, userIdOfSubscription } from '@/lib/account-deletion';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companyStripeDepsFromEnv, syncCompanySubscriptions } from '@/lib/hp-account/stripe-company';
import { sweepManual } from '@/lib/hp-account/manual-contract';
import { mailToOps } from '@/lib/hp-account/set-mail';
import {
  reconcileSubscription,
  isPlanSubscription,
  customerIdOf,
  isTerminal,
  isOrphanedActiveProfile,
  ACTIVE_PROFILE_STATUSES,
  type StripeSubscriptionLike,
  type ProfileBilling, PROFILE_BILLING_COLUMNS } from '@/lib/subscription-reconcile';

export const dynamic = 'force-dynamic';

const PAGE = 100;
const MAX_PAGES = 10;

/**
 * Stripeとprofilesを突き合わせて直す定期処理。
 *
 * webhookが1回落ちただけで「課金されているのに使えない人」が永久に
 * 残るのを防ぐ。Stripeを正とし、DBを合わせる。
 *
 * 呼び方は2つ。
 *
 *   1. 定期実行（Render の Cron Job など）
 *        POST /api/cron/subscription-sync
 *        Authorization: Bearer <CRON_SECRET または ADMIN_SECRET>
 *        本文 {"dryRun":true} で、書かずに差分だけ見る
 *
 *   2. 管理者がブラウザで確かめる
 *        GET /api/cron/subscription-sync   … 管理者でログインしていれば開ける
 *        こちらは必ず空打ち（読むだけ）。鍵を手で扱わずに中身を見るための口。
 *
 * 鍵を画面やログへ写さずに済むよう、この2つ目を用意してある。
 */
async function allowed(req: Request): Promise<boolean> {
  if (requireBearer(req, process.env.CRON_SECRET) || requireBearer(req, process.env.ADMIN_SECRET)) return true;
  // 管理者本人のログイン。共有の鍵を持ち出さずに確かめられるようにする。
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const admin = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    return !!admin && (user?.email || '').trim().toLowerCase() === admin;
  } catch { return false; }
}

/** 管理者がブラウザで開いたとき。書かない。 */
export async function GET(req: Request) {
  if (!await allowed(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (accountModeOrInvalid() === 'larubot') return runCompanies(true);
  return run(true);
}

/** LARU アカウントの形：Stripe の契約がある会社を、Stripe の今の状態に合わせる（lib/hp-account/stripe-company.ts） */
async function runCompanies(dryRun: boolean) {
  const deps = companyStripeDepsFromEnv();
  if (!deps) return NextResponse.json({ error: '新しい DB の設定がありません' }, { status: 503 });
  const r = await syncCompanySubscriptions(deps, dryRun);
  if (!r.ok) return NextResponse.json({ error: '契約情報を読み取れませんでした' }, { status: 503 });
  // 請求書の契約：最後の日を過ぎたものを止める・30 日前に運営へ知らせる
  const m = await sweepManual({ ...deps, mail: mailToOps }, dryRun);
  const manual = m.ok ? { checked: m.checked, ended: m.ended, told: m.told, failed: m.failed } : null, bad = r.failed + (m.ok ? m.failed : 1);
  return NextResponse.json({ dryRun, companies: r.checked, fixed: r.fixed, failed: r.failed, manual }, { status: bad ? 503 : 200 });
}

export async function POST(req: Request) {
  if (!await allowed(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let dryRun = false;
  let force = false;
  try {
    const body = await readContactBody(req, 1_000);
    dryRun = body?.dryRun === true;
    force = body?.stopWithoutStripeSubscriptions === true;
  } catch { /* 本文なしは通常実行 */ }
  if (accountModeOrInvalid() === 'larubot') return runCompanies(dryRun);
  return run(dryRun, force);
}

async function run(dryRun: boolean, force = false) {

  const db = createServiceClient();

  // 1) Stripeの契約を全部読む
  const subs: StripeSubscriptionLike[] = [];
  let complete = false;
  try {
    let startingAfter: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await stripe.subscriptions.list({
        status: 'all', limit: PAGE, ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      subs.push(...(res.data as unknown as StripeSubscriptionLike[]));
      if (!res.has_more) { complete = true; break; }
      startingAfter = res.data[res.data.length - 1]?.id;
      if (!startingAfter) { complete = true; break; }
    }
  } catch (err) {
    console.error('[cron/subscription-sync] stripe list failed:', (err as Error)?.message);
    return NextResponse.json({ error: 'Stripeの契約を読み取れませんでした' }, { status: 503 });
  }

  const planSubs = subs.filter(isPlanSubscription);

  // 2) 対応するprofileをまとめて引く
  const customerIds = [...new Set(planSubs.map(customerIdOf).filter((v): v is string => !!v))];
  const profilesByCustomer = new Map<string, ProfileBilling>();
  for (let i = 0; i < customerIds.length; i += PAGE) {
    const chunk = customerIds.slice(i, i + PAGE);
    const { data, error } = await db
      .from('profiles')
      .select(PROFILE_BILLING_COLUMNS)
      .in('stripe_customer_id', chunk);
    if (error) return NextResponse.json({ error: '契約情報を読み取れませんでした' }, { status: 503 });
    for (const row of (data || []) as ProfileBilling[]) {
      if (row.stripe_customer_id) profilesByCustomer.set(row.stripe_customer_id, row);
    }
  }

  const fixed: { profileId: string; changed: string[] }[] = [];
  const conflicts: { subscriptionId: string; reason: string }[] = [];
  const unlinked: string[] = [];
  const afterDeletion: string[] = [];
  let inSync = 0;

  for (const sub of planSubs) {
    const customerId = customerIdOf(sub);
    const profile = customerId ? profilesByCustomer.get(customerId) : undefined;
    if (!profile) {
      // Stripeに顧客が居るのにDBに紐づく人が居ない。自動で作れる話ではない。
      // ただし、アカウントを削除した人の契約は、請求の満了の日まで残る（予約済み：lib/account-deletion-billing.ts）。
      // 削除の記録があるものは「知らせる」から外し、after_deletion に分けて返す（記録の無いものは今までどおり知らせる）。
      if (!isTerminal(sub.status)) {
        const formerUser = userIdOfSubscription(sub.metadata);
        if (formerUser && await deletionRecorded(db, formerUser)) afterDeletion.push(sub.id);
        else unlinked.push(sub.id);
      }
      continue;
    }

    const outcome = reconcileSubscription(profile, sub);
    if (outcome.action === 'in-sync' || outcome.action === 'ignore') { inSync++; continue; }
    if (outcome.action === 'conflict') { conflicts.push({ subscriptionId: sub.id, reason: outcome.reason }); continue; }

    if (dryRun) { fixed.push({ profileId: profile.id, changed: outcome.changed }); continue; }
    // 契約が終わった判定なら、案内どおりサイトも非公開にする（状態を書き換える前に）
    const syncFrom = { plan: profile.plan, status: profile.subscription_status };
    // HP の記録をこの状態に直した時刻（権利の同期の event_at）。解約は Stripe 上で実際に終わった時刻を優先する
    const fixedAt = new Date().toISOString();
    const subEnded = (sub as unknown as { ended_at?: number | null; canceled_at?: number | null });
    const endedAt = subEnded.ended_at ?? subEnded.canceled_at;
    const syncTo = { plan: ((outcome.updates as { plan?: string | null }).plan ?? profile.plan), status: ((outcome.updates as { subscription_status?: string }).subscription_status ?? profile.subscription_status) };
    if ((outcome.updates as { subscription_status?: string }).subscription_status === 'canceled') {
      // 記事ページが消える前に、LARU SEO の公開先を退役させる
      if (!(await beforeCancel(db, profile.id, profile.plan, 'subscription_sync_canceled', { eventAt: endedAt ? new Date(endedAt * 1000).toISOString() : fixedAt }))) {
        return NextResponse.json({ error: '記事の公開先を切り替えられませんでした', fixed, conflicts }, { status: 503 });
      }
      const unpublished = await unpublishSitesOfUser(db, profile.id);
      if (!unpublished.ok) return NextResponse.json({ error: 'サイトを非公開にできませんでした', fixed, conflicts }, { status: 503 });
    }
    else if (!(await beforeBillingChange(db, profile.id, syncFrom, syncTo, 'subscription_sync'))) {
      return NextResponse.json({ error: '記事の公開先を切り替えられませんでした', fixed, conflicts }, { status: 503 });
    }
    const saved = await db.from('profiles').update(outcome.updates).eq('id', profile.id).select('id');
    await revalidateOwnerSites(db, [profile.id]);
    if (saved.error || saved.data?.length !== 1) {
      return NextResponse.json({ error: '契約状態を保存できませんでした', fixed, conflicts }, { status: 503 });
    }
    await afterBillingChange(db, profile.id, syncFrom, syncTo, 'subscription_sync', { eventAt: fixedAt });
    fixed.push({ profileId: profile.id, changed: outcome.changed });
  }

  // 3) 逆向き: DBだけが有効だと思っている人を止める
  //    Stripeを全部読み切れたときだけ行う（読み残しを解約と誤認しない）。
  //    Stripeの契約が1件も無いのに、DBには有効な人が居る——これは
  //    「全員解約された」よりも「鍵の環境（test/live）が入れ替わっている」
  //    ほうがずっとありそうである。その状態で逆向きを走らせると、
  //    実際に払っている人を全員止めてしまう。ここで一度止まる。
  //    分かったうえで進めるときだけ {"stopWithoutStripeSubscriptions":true}。
  const stopped: string[] = [];
  let stopSkipped: string | null = null;
  if (complete && planSubs.length === 0 && !force) {
    stopSkipped = 'Stripeに契約が1件も見つからないため、DB側の停止は行いませんでした（鍵の環境が違う可能性）';
  } else if (complete) {
    const liveIds = new Set(planSubs.filter(s => !isTerminal(s.status)).map(s => s.id));
    const { data, error } = await db
      .from('profiles')
      .select(PROFILE_BILLING_COLUMNS)
      .in('subscription_status', ACTIVE_PROFILE_STATUSES)
      .limit(1000);
    if (error) return NextResponse.json({ error: '契約情報を読み取れませんでした', fixed }, { status: 503 });
    for (const profile of (data || []) as ProfileBilling[]) {
      if (!isOrphanedActiveProfile(profile, liveIds)) continue;
      if (dryRun) { stopped.push(profile.id); continue; }
      if (!(await beforeCancel(db, profile.id, profile.plan, 'subscription_sync_orphan', { eventAt: new Date().toISOString() }))) {
        return NextResponse.json({ error: '記事の公開先を切り替えられませんでした', fixed, stopped }, { status: 503 });
      }
      const unpublished = await unpublishSitesOfUser(db, profile.id);
      if (!unpublished.ok) return NextResponse.json({ error: 'サイトを非公開にできませんでした', fixed, stopped }, { status: 503 });
      const saved = await db.from('profiles')
        .update({ subscription_status: 'canceled', stripe_subscription_id: null })
        .eq('id', profile.id).select('id');
      await revalidateOwnerSites(db, [profile.id]);
      if (saved.error || saved.data?.length !== 1) {
        return NextResponse.json({ error: '契約状態を保存できませんでした', fixed, stopped }, { status: 503 });
      }
      stopped.push(profile.id);
    }
  }

  const needsAttention = conflicts.length > 0 || unlinked.length > 0;
  if (needsAttention) {
    console.error('[cron/subscription-sync] needs attention', { conflicts, unlinked });
  }

  return NextResponse.json({
    dryRun, scanned: planSubs.length, complete, inSync,
    fixed, stopped, conflicts, unlinked, after_deletion: afterDeletion,
    ...(stopSkipped ? { stopSkipped } : {}),
  });
}
