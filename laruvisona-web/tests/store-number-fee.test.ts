/** LARU CALL の番号の用意代（はじめの 1 回だけ・税込 1,100 円）を、アプリでも取る（2026-12-26）。lib/store/catalog.ts・gateway.ts・lib/laru-auth/hp-server-client.ts */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCredits, storeIntent, type GatewayDeps } from '../lib/store/gateway';
import { NUMBER_FEE, byAppleProductId, byGoogleProduct, consumableByAppleId, consumableByGoogleId } from '../lib/store/catalog';

type Row = Record<string, unknown>;
/** 札の表と、1 回きりの購入の控えだけを持つ、小さな偽の DB */
function fakeDb() {
  const tables: Record<string, Row[]> = {};
  const rows = (t: string) => (tables[t] ??= []);
  const from = (t: string) => {
    const where: Array<[string, unknown]> = []; let write: Row | null = null, made: Row | null = null;
    const hit = () => rows(t).filter((r) => where.every(([k, v]) => r[k] === v));
    const q: Record<string, unknown> = {
      select: () => q, eq: (k: string, v: unknown) => { where.push([k, v]); if (write) for (const r of hit()) Object.assign(r, write); return q; },
      update: (v: Row) => { write = v; return q; },
      upsert: (v: Row, o: { onConflict: string }) => {
        const keys = o.onConflict.split(','); const old = rows(t).find((r) => keys.every((k) => r[k] === v[k]));
        made = old ?? { token: '00000000-0000-4000-8000-000000000001', ...v }; if (old) Object.assign(old, v); else rows(t).push(made);
        return q;
      },
      maybeSingle: async () => ({ data: hit()[0] ?? null, error: null }), single: async () => ({ data: made, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(done),
    };
    return q;
  };
  return { db: { from } as unknown as GatewayDeps['db'], rows };
}
const sent: Array<{ path: string; body: Row }> = [];
const deps = (answer: Row): GatewayDeps => ({
  db: fakeDb().db, sandboxCompanies: new Set(),
  larubot: { post: async (path: string, body: Row) => { sent.push({ path, body }); return answer; } } as unknown as GatewayDeps['larubot'],
});
const who = { cid: 'cmp_1', sub: 'usr_1', perm: 'admin' as const };
const entry = byAppleProductId('jp.laruvisona.laru.call.entry.monthly')!;

test('商品：App Store・Google Play・larubot の名前（いったん作ると変えられない）', () => {
  assert.deepEqual([NUMBER_FEE.appleProductId, NUMBER_FEE.googleProductId, NUMBER_FEE.larubotProduct, NUMBER_FEE.calls], ['jp.laruvisona.laru.call.number_setup', 'call_number_setup', 'call.number_setup', 0]);
  assert.equal(consumableByAppleId('jp.laruvisona.laru.call.number_setup'), NUMBER_FEE); assert.equal(consumableByGoogleId('call_number_setup'), NUMBER_FEE);
});

test('はじめての LARU CALL：用意代がかかる会社には、その費用を画面に出しているアプリだけが売れる（古い版は、更新をお願いする）', async () => {
  const due = { allowed: true, reason: 'ok', number_fee: 'due' };
  const old = await storeIntent(deps(due), { ...who, store: 'apple', item: entry });
  assert.equal(old.allowed, false); assert.equal(old.reason, 'update_app');
  assert.match((old as { message: string }).message, /新しい版のアプリ/);
  assert.equal((await storeIntent(deps(due), { ...who, store: 'apple', item: entry, feeShown: true })).allowed, true);
  // Google も同じ・ほかのサービスには関係しない
  assert.equal((await storeIntent(deps(due), { ...who, store: 'google', item: byGoogleProduct('call_pro', 'monthly')! })).reason, 'update_app');
  assert.equal((await storeIntent(deps(due), { ...who, store: 'google', item: byGoogleProduct('bot_starter', 'monthly')! })).allowed, true);
});

test('用意代がかからない会社・プランの変更：今までどおり', async () => {
  for (const answer of [{ allowed: true, reason: 'ok' }, { allowed: true, reason: 'ok', number_fee: null }, { allowed: true, reason: 'ok', number_fee: 'paid' }]) {
    assert.equal((await storeIntent(deps(answer), { ...who, store: 'apple', item: entry })).allowed, true, JSON.stringify(answer));
  }
  assert.equal((await storeIntent(deps({ allowed: true, reason: 'change_in_store', number_fee: 'due' }), { ...who, store: 'apple', item: entry })).reason, 'change_in_store');
});

test('用意代の購入：買える会社だけ。断るわけは、その場で分かる言葉で', async () => {
  assert.equal((await storeIntent(deps({ allowed: true, reason: 'ok' }), { ...who, store: 'google', item: NUMBER_FEE })).allowed, true);
  for (const [reason, text] of [['no_call_plan', /LARU CALL をご契約中の会社だけ/], ['number_ready', /番号の用意代はかかりません/], ['already_paid', /もうお支払いいただいています/]] as const) {
    const r = await storeIntent(deps({ allowed: false, reason }), { ...who, store: 'google', item: NUMBER_FEE });
    assert.equal(r.allowed, false); assert.match((r as { message: string }).message, text);
  }
  assert.equal((await storeIntent(deps({ allowed: true, reason: 'ok' }), { ...who, perm: 'member', store: 'google', item: NUMBER_FEE })).reason, 'not_admin');
});

test('買ったあと：larubot へ call.number_setup を 1 つだけ送る。返金も同じ印で送る', async () => {
  const d = deps({ cid: 'cmp_1', applied: true, reason: 'applied', credits: { added: null, left: null } });
  const base = { store: 'google' as const, sourceId: 'token-1', item: NUMBER_FEE, eventAt: '2026-12-26T10:00:00.000Z', environment: 'sandbox' as const, account: { cid: 'cmp_1', sub: 'usr_1' } };
  sent.length = 0;
  const bought = await applyCredits(d, { ...base, quantity: 3, state: 'purchased' });
  assert.equal(bought.ok && bought.sent, true);
  assert.deepEqual([sent[0].path, sent[0].body.product, sent[0].body.quantity, sent[0].body.state], ['/store/credits', 'call.number_setup', 1, 'purchased']);
  await applyCredits(d, { ...base, quantity: 1, state: 'revoked' });
  assert.deepEqual([sent[1].body.product, sent[1].body.state, sent[1].body.store_ref], ['call.number_setup', 'revoked', sent[0].body.store_ref]);
});
