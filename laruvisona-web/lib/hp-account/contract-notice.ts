/*
  会社の契約（Web の Stripe・請求書）を、larubot へ知らせる。届かなかったら控えて、送り直す。2026-12-30
  前は、届かなかったとき（larubot の入れ替え中など）に、次の Stripe の知らせ（多くは翌月の更新）まで送り直していなかった。
  払ったのに電話・チャットが使えない・やめたのに使えたまま、が続くので、5 分ごと（/api/cron/store-reconcile?unsent=1）と毎晩に送り直す
  ・印は、会社の契約の控えの features.laru_unsent（渡せなかった時刻）。渡せたら消す
  ・送り直すときは、そのときの控えを読んで、いまの状態を送る（larubot は event_at の新しいほうを正とする）
*/
import { hasServiceAccess } from '@/lib/subscription-access';
import type { HpServerClient } from '@/lib/laru-auth/hp-server-client';
import { setById } from '@/lib/set-plans';
import { saveCompanyPlan, unsentContracts } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
type Deps = { db: Db; larubot: Pick<HpServerClient, 'entitlement'> | null };
type Row = { plan: string | null; status: string | null; features: unknown };
const objectOf = (f: unknown): Record<string, unknown> | null => (f && typeof f === 'object' && !Array.isArray(f) ? f as Record<string, unknown> : null);

/** いまの契約を知らせる。row は、控えに書いたあとの中身。届いたか（口が無いときは false。印は付けない） */
export async function tellLarubot(deps: Deps, cid: string, row: Row, eventAt: string): Promise<boolean> {
  if (!deps.larubot) return false;
  const f = objectOf(row.features), plan = hasServiceAccess(row.status) ? setById(f?.set)?.id ?? row.plan : null;
  let sent = false;
  try {
    const r = await deps.larubot.entitlement(plan ? { cid, plan, state: 'active', eventAt } : { cid, state: 'cancelled', eventAt }); sent = true;
    // larubot で何が使えるようになったか（契約の名前と段だけ。人の名前は無い）
    console.info('[contract-notice] larubot へ知らせました', JSON.stringify({ cid, plan: plan ?? 'cancelled', reason: r?.reason ?? null, got: r?.entitlement ?? null }));
  }
  catch (e) { console.error('[contract-notice] larubot へ契約を知らせられませんでした（送り直します）', { cid, reason: e instanceof Error ? e.message.slice(0, 80) : 'error' }); }
  if (sent ? f?.laru_unsent : !f?.laru_unsent) {
    const next: Record<string, unknown> = { ...(f ?? { ai: true, builder: true, publish: true }) };
    if (sent) delete next.laru_unsent; else next.laru_unsent = eventAt;
    await saveCompanyPlan(deps.db as Parameters<typeof saveCompanyPlan>[0], cid, { features: next }, true);
  }
  return sent;
}

/** 届かなかった分の送り直し。recentOnly：1 日のうちに届かなかったものだけ（5 分ごと。それより前のものは、毎晩 1 回）。読めなければ null */
export async function resendContracts(deps: Deps, recentOnly = false, now: Date = new Date()): Promise<{ tried: number; sent: number } | null> {
  if (!deps.larubot) return { tried: 0, sent: 0 };
  const all = await unsentContracts(deps.db as Parameters<typeof unsentContracts>[0]);
  if (!all) return null;
  const rows = recentOnly ? all.filter((r) => now.getTime() - Date.parse(String(objectOf(r.features)?.laru_unsent)) < 86_400_000) : all;
  let sent = 0;
  for (const r of rows) if (await tellLarubot(deps, r.cid, { plan: r.plan, status: r.subscription_status, features: r.features }, now.toISOString())) sent++;
  return { tried: rows.length, sent };
}
