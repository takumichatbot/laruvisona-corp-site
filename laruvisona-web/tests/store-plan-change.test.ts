/** Google Play でプランを替えたとき：前の購入の「終わり」は、前の商品の名前で larubot へ送る（「Web の返事 08」の 6 章・2026-12-26）。lib/store/gateway.ts */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applySubscription, type GatewayDeps } from '../lib/store/gateway';
import { byGoogleProduct } from '../lib/store/catalog';
import type { StoreSnapshot } from '../lib/store/snapshot';

type Row = Record<string, unknown>;
function fakeDb() {
  const tables = new Map<string, Row[]>();
  const rows = (t: string) => { if (!tables.has(t)) tables.set(t, []); return tables.get(t)!; };
  const from = (t: string) => {
    const where: Array<[string, unknown]> = []; let write: Row | null = null;
    const settle = () => { const got = rows(t).filter((r) => where.every(([k, v]) => r[k] === v)); if (write) for (const r of got) Object.assign(r, write); return { data: got, error: null }; };
    const q: Record<string, unknown> = {
      select: () => q, eq: (k: string, v: unknown) => { where.push([k, v]); return q; }, update: (v: Row) => { write = v; return q; },
      upsert: async (v: Row, o: { onConflict: string }) => { const old = rows(t).find((r) => r[o.onConflict] === v[o.onConflict]); if (old) Object.assign(old, v); else rows(t).push({ ...v }); return { data: null, error: null }; },
      maybeSingle: async () => ({ data: settle().data[0] ?? null, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve(settle()).then(done),
    };
    return q;
  };
  return { db: { from } as unknown as GatewayDeps['db'], rows };
}

test('Starter → Professional：larubot には「Starter が終わった」「Professional が始まった」の順に届く', async () => {
  const sent: Row[] = [];
  const { db, rows } = fakeDb();
  const deps: GatewayDeps = {
    db, sandboxCompanies: new Set(),
    larubot: { post: async (_path: string, body: Row) => { sent.push(body); return { cid: 'cmp_1', applied: true, reason: 'applied' }; } } as unknown as GatewayDeps['larubot'],
  };
  const account = { cid: 'cmp_1', sub: 'usr_1' };
  const snap = (o: Partial<StoreSnapshot>): StoreSnapshot => ({
    store: 'google', storeRef: 'token-starter', productId: 'bot_starter', basePlanId: 'monthly', account: null, state: 'active', periodEnd: '2027-01-26T00:00:00.000Z',
    autoRenew: true, environment: 'sandbox', eventAt: '2026-12-26T10:00:00.000Z', ...o,
  } as StoreSnapshot);
  await applySubscription(deps, { snap: snap({}), item: byGoogleProduct('bot_starter', 'monthly')!, account });
  await applySubscription(deps, {
    snap: snap({ storeRef: 'token-pro', productId: 'bot_professional', replaces: 'token-starter', eventAt: '2026-12-26T10:05:00.000Z' }),
    item: byGoogleProduct('bot_professional', 'monthly')!, account,
  });
  assert.deepEqual(sent.map((b) => [b.product, b.state]), [
    ['bot.starter.monthly', 'active'], ['bot.starter.monthly', 'expired'], ['bot.professional.monthly', 'active'],
  ]);
  assert.notEqual(sent[1].store_ref, sent[2].store_ref, '前の購入と新しい購入は、別の印');
  assert.deepEqual(rows('laruhp_store_subscriptions').map((r) => [r.product, r.state]), [['bot.starter.monthly', 'expired'], ['bot.professional.monthly', 'active']]);
});
