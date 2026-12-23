/** 試しの購入（TestFlight・審査）を、だれの会社に写すか：決めた会社・運営の試し用のアカウント・もう写してあるものだけ（lib/store/gateway.ts・lib/adminAuth.ts） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isAdminAlias } from '../lib/adminAuth';
import { applySubscription, type GatewayDeps } from '../lib/store/gateway';
import { byAppleProductId } from '../lib/store/catalog';
import type { StoreSnapshot } from '../lib/store/snapshot';

type Row = Record<string, unknown>;
/** 表を 1 つずつ持つ、小さな偽の DB（eq で引く・upsert・update・insert だけ。知らない絞り込みは、そのまま通す） */
function fakeDb() {
  const tables = new Map<string, Row[]>();
  const rows = (t: string) => { if (!tables.has(t)) tables.set(t, []); return tables.get(t)!; };
  const from = (t: string) => {
    const where: Array<[string, unknown]> = []; let write: Row | null = null;
    const hit = () => rows(t).filter((r) => where.every(([k, v]) => r[k] === v));
    const settle = () => { const got = hit(); if (write) for (const r of got) Object.assign(r, write); return { data: got, error: null }; };
    const q: Record<string, unknown> = {
      select: () => q, eq: (k: string, v: unknown) => { where.push([k, v]); return q; },
      update: (v: Row) => { write = v; return q; },
      insert: async (v: Row) => { rows(t).push({ ...v }); return { data: [v], error: null }; },
      upsert: async (v: Row, o: { onConflict: string }) => { const old = rows(t).find((r) => r[o.onConflict] === v[o.onConflict]); if (old) Object.assign(old, v); else rows(t).push({ ...v }); return { data: null, error: null }; },
      maybeSingle: async () => ({ data: settle().data[0] ?? null, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve(settle()).then(done),
    };
    for (const k of ['in', 'not', 'is', 'or', 'neq', 'gt', 'gte', 'lt', 'lte', 'order', 'limit', 'range']) q[k] = () => q;
    return q;
  };
  return { db: { from } as unknown as GatewayDeps['db'], rows };
}
const item = byAppleProductId('jp.laruvisona.laru.hp.hp.monthly')!;
const snap = (o: Partial<StoreSnapshot> = {}): StoreSnapshot => ({
  store: 'apple', storeRef: 'orig-1', productId: 'jp.laruvisona.laru.hp.hp.monthly', basePlanId: null, account: null, state: 'active',
  periodEnd: '2027-01-23T00:00:00.000Z', autoRenew: true, environment: 'sandbox', eventAt: '2026-12-23T00:00:00.000Z', ...o,
} as StoreSnapshot);
const account = { cid: 'cmp_owner_test', sub: 'usr_1' };

test('運営の試し用のアカウント：運営のアドレスの「+」付きの別名だけ', () => {
  const before = { a: process.env.ADMIN_EMAIL, b: process.env.NEXT_PUBLIC_ADMIN_EMAIL };
  try {
    process.env.ADMIN_EMAIL = 'boss@example.com'; delete process.env.NEXT_PUBLIC_ADMIN_EMAIL;
    for (const ok of ['boss+test@example.com', 'Boss+Test2@Example.com', ' boss+a+b@example.com ']) assert.equal(isAdminAlias(ok), true, ok);
    for (const no of ['boss@example.com', 'other+test@example.com', 'boss+test@evil.example', 'boss+@example.com', 'x@boss+test@example.com', '+test@example.com', '', null, undefined]) assert.equal(isAdminAlias(no), false, String(no));
    delete process.env.ADMIN_EMAIL;
    assert.equal(isAdminAlias('boss+test@example.com'), false, '運営のアドレスが決まっていなければ、だれも通さない');
  } finally {
    if (before.a === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = before.a;
    if (before.b !== undefined) process.env.NEXT_PUBLIC_ADMIN_EMAIL = before.b;
  }
});

test('試しの購入：ふつうの会社には写さない。運営の試し用のアカウントなら写し、そのあとの更新・終わりも写す', async () => {
  const log = console.info; console.info = () => {};
  try {
    const { db, rows } = fakeDb();
    const deps: GatewayDeps = { db, larubot: null, sandboxCompanies: new Set() };
    const plan = () => rows('laruhp_company_plans')[0] as { plan: string; subscription_status: string } | undefined;

    const no = await applySubscription(deps, { snap: snap(), item, account });
    assert.equal(no.ok && no.error, 'sandbox_not_allowed'); assert.equal(plan(), undefined, '契約の表は変えない');
    const note = await applySubscription(deps, { snap: snap({ eventAt: '2026-12-23T00:05:00.000Z' }), item, account: null });
    assert.equal(note.ok && note.error, 'sandbox_not_allowed', 'あとから届いた知らせでも、写していないものは写さない');

    const yes = await applySubscription({ ...deps, ownerTest: true }, { snap: snap({ eventAt: '2026-12-23T00:10:00.000Z' }), item, account });
    assert.deepEqual([yes.ok && yes.sent, plan()?.plan, plan()?.subscription_status], [true, 'hp', 'active']);
    // 更新・終わりは、Apple からの知らせで届く（だれの操作でもない）
    const end = await applySubscription(deps, { snap: snap({ state: 'expired', autoRenew: false, eventAt: '2026-12-24T00:00:00.000Z' }), item, account: null });
    assert.equal(end.ok && end.sent, true); assert.notEqual(plan()?.subscription_status, 'active', '試しの期間が終わったら、契約も終わる');
  } finally { console.info = log; }
});

test('決めた会社（LARUHP_STORE_SANDBOX_CIDS）は、今までどおり写す', async () => {
  const { db, rows } = fakeDb();
  const r = await applySubscription({ db, larubot: null, sandboxCompanies: new Set(['cmp_owner_test']) }, { snap: snap(), item, account });
  assert.equal(r.ok && r.sent, true); assert.equal(rows('laruhp_company_plans').length, 1);
});
