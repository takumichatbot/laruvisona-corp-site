/*
  法人向けのセットの申し込みの画面に出す、会社の様子。2026-12-30
  state
    ok      … 申し込める（いまの契約があれば、替えると何が変わるかを、申し込みのときに見せる）
    using   … もうセットを使っている（大きさを替えられる）
    member  … 会社の管理者ではない
    client  … エージェンシーのクライアントの会社（契約は、エージェンシーの会社のもの）
    store   … LARU HP を、アプリで契約している
    manual  … 請求書など、運営が入れた契約
    apart   … 電話・チャット・記事を、別に契約している（相談へ）
    closed  … LARU CALL が、いまは新しい申し込みを受けていない
    unsure  … いまの契約を確かめられなかった
*/
import { hasServiceAccess } from '@/lib/subscription-access';
import { SETS, setLabel, setOfPlan, type SetId } from '@/lib/set-plans';
import { stripe } from '@/lib/stripe';
import { hpServerClientFromEnv, type HpServerClient } from '@/lib/laru-auth/hp-server-client';
import type { HpContext } from './context';
import { companyStripeRow } from './plan';
import { apartContracts, apartText, type ApartService } from './set-apart';
import { setsOpen } from './set-open';
import { contractName, setChangeBlock, type RunningContract } from './set-rules';
import { runningContract } from './stripe-company';
import type { Billing } from './stripe-set';

export type SetState = 'ok' | 'using' | 'member' | 'client' | 'store' | 'manual' | 'apart' | 'closed' | 'unsure';
export type SetView = {
  state: SetState; cid: string; email: string | null;
  /** いまの契約の名前（契約が無い・無料のときは null） */
  current: string | null;
  set: SetId | null;
  text?: string; services?: ApartService[];
  /** いま申し込めないセット（電話の、同時に受ける本数の空きが足りない） */
  full?: SetId[];
  /** いまの Web の契約の払い方と、まだ選べないもの（いつからできるか） */
  running?: { billing: Billing; firstMonth: boolean; blocked: Array<{ plan: SetId; billing: Billing; text: string }> };
};
const runningView = (cur: RunningContract): NonNullable<SetView['running']> => ({
  billing: cur.billing, firstMonth: cur.firstMonth === true,
  blocked: SETS.flatMap((s) => (['monthly', 'annual'] as const).flatMap((billing) => { const text = setChangeBlock(cur, { plan: s.id, billing }); return text ? [{ plan: s.id, billing, text }] : []; })),
});
const TEXT: Partial<Record<SetState, string>> = {
  member: '申し込めるのは、会社の管理者の方だけです。管理者の方に、このページをお知らせください。',
  client: 'この会社は、エージェンシー（代理店）のご契約で使えます。ご契約の変更は、代理店の方にご相談ください。',
  store: 'この会社の LARU HP は、アプリ（App Store・Google Play）でご契約中です。セットへのお替えは、ご相談ください。',
  manual: 'この会社は、請求書などで個別にご契約中です。セットへのお替えは、ご相談ください。',
  closed: 'LARU CALL が、いまは新しいお申し込みを受け付けていません。始められる時期を、ご相談でお知らせします。',
  unsure: 'いまのご契約を確認できませんでした。時間をおいて、もう一度お試しください。',
};

export async function setView(ctx: HpContext, larubot: HpServerClient | null = hpServerClientFromEnv()): Promise<{ status: number; body: SetView | { error: string } }> {
  const { scope } = ctx;
  if (!setsOpen() || scope.mode !== 'larubot' || !scope.cid) return { status: 404, body: { error: 'この画面は、まだ使えません' } };
  const base = { cid: scope.cid, email: ctx.user.email ?? null, current: null, set: null };
  const say = (state: SetState, more: Partial<SetView> = {}) => ({ status: 200, body: { ...base, state, ...(TEXT[state] ? { text: TEXT[state] } : {}), ...more } as SetView });
  if (scope.agency) return say('client');
  const cur = await companyStripeRow(ctx.service() as unknown as Parameters<typeof companyStripeRow>[0], scope.cid);
  if (!cur.ok) return say('unsure');
  const row = cur.row, using = !!row && hasServiceAccess(row.subscription_status) && !!row.plan;
  const set = using ? setOfPlan(row) : null, current = using ? (set ? setLabel(set) : contractName(row!.plan)) : null, now = { current, set: set?.id ?? null };
  if (scope.perm !== 'admin') return say('member', now);
  if (using && (row!.billing_source === 'app_store' || row!.billing_source === 'google_play')) return say('store', now);
  if (using && row!.billing_source === 'manual') return say('manual', now);
  let running: SetView['running'];
  if (using && row!.stripe_subscription_id) {
    try { running = runningView(runningContract(await stripe.subscriptions.retrieve(row!.stripe_subscription_id))); }
    catch (e) { console.error('[set] いまの契約を読めませんでした', { cid: scope.cid, code: (e as { code?: string })?.code }); return say('unsure', now); }
  }
  if (set) return say('using', { ...now, running });
  const apart = await apartContracts(larubot, scope.cid, ctx.user.id);
  if (!apart.ok) return say('unsure', now);
  if (apart.services.length) return say('apart', { ...now, services: apart.services, text: apartText(apart.services) });
  return say(SETS.every((s) => apart.closed.includes(s.id)) ? 'closed' : 'ok', { ...now, running, ...(apart.closed.length ? { full: apart.closed } : {}) });
}
