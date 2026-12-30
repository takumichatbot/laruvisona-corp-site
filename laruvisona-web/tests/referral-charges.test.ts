import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import type Stripe from 'stripe';
import { createHpServerClient, parseCharge, type Charge } from '../lib/laru-auth/hp-server-client';
import { noteCharges } from '../lib/referral/charges';
import { referralNight } from '../lib/referral/night';
import type { RefDb } from '../lib/referral/store';

/* LARU の紹介：LARUbot・LARU CALL・LARU SEO を Web で契約した分（larubot のお支払いの一覧。文書 035 の 5 章）。2026-12-28 */
const NOW = new Date('2027-03-10T19:00:00Z');
type Row = { customer_cid: string; source: string; source_ref: string; service?: string; paid: number; paid_at?: string };
/** DB の関数（laruhp_ref_paid・laruhp_ref_refund）と同じ決まりで、明細を持つ小さな DB。関数そのものは supabase/newdb/95_checks.sql の N で見ている */
function money(customers: Array<Record<string, unknown>> = []) {
  const rows: Row[] = [], calls: string[] = [];
  const from = (t: string) => { const where: Array<[string, unknown]> = [], q: Record<string, unknown> = { eq: (k: string, v: unknown) => { where.push([k, v]); return q; }, then: (done: (v: unknown) => unknown) => Promise.resolve({ data: ((t === 'laruhp_ref_rewards' ? rows : t === 'laruhp_ref_customers' ? customers : []) as Array<Record<string, unknown>>).filter((r) => where.every(([k, v]) => r[k] === v)), error: null }).then(done), maybeSingle: async () => ({ data: null, error: null }) }; for (const k of ['select', 'is', 'in', 'order', 'limit']) q[k] = () => q; return q; };
  const rpc = async (fn: string, a: Record<string, never>) => {
    calls.push(fn); const has = (ref: string) => rows.some((r) => r.source === a.p_source && r.source_ref === ref); let data: unknown = null;
    if (fn === 'laruhp_ref_paid') { if (!(a.p_paid > 0)) data = 'invalid'; else if (has(a.p_ref)) data = 'same'; else { rows.push({ customer_cid: a.p_customer, source: a.p_source, source_ref: a.p_ref, service: a.p_service, paid: a.p_paid, paid_at: a.p_at }); data = 'ok'; } }
    if (fn === 'laruhp_ref_refund') { const of = rows.find((r) => r.source === a.p_source && r.source_ref === a.p_of), ref = `${a.p_of}:r:${a.p_ref}`; if (!of) data = 'none'; else if (has(ref)) data = 'same'; else { rows.push({ customer_cid: of.customer_cid, source: a.p_source, source_ref: ref, paid: -(a.p_amount as number), paid_at: a.p_at }); data = 'ok'; } }
    return { data, error: null };
  };
  return { rows, calls, db: { from, rpc } as unknown as RefDb };
}
const one = (o: Partial<Charge> = {}): Charge => ({ id: 'in_1', service: 'bot', once: false, paidAt: '2027-01-20T03:12:00.000Z', amount: 5000, refunded: 0, ...o });
const shop = { cid: 'cmp_shop', joined_at: '2027-01-05T16:30:00Z' };

test('お支払いの一覧：登録した日（日本時間）から読む。毎月・毎年の料金だけを、古い順に足す。0 円と、1 回だけの物は数えない。何度読んでも同じ', async () => {
  const m = money(), asked: string[] = [], larubot = { charges: async (cid: string, from: string) => { asked.push(`${cid} ${from}`); return { odd: 0, items: [one({ id: 'in_2', service: 'call', paidAt: '2027-02-20T03:00:00.000Z', amount: 11800 }), one(), one({ id: 'fee', once: true, amount: 1000 }), one({ id: 'zero', amount: 0 })] }; } };
  assert.deepEqual(await noteCharges(m.db, larubot, shop, NOW), { added: 2, back: 0, odd: 0 }); assert.deepEqual(asked, ['cmp_shop 2027-01-06'], '日本時間の日付');
  assert.deepEqual(m.rows.map((r) => [r.source, r.source_ref, r.service, r.paid, r.paid_at]), [['larubot', 'in_1', 'bot', 5000, '2027-01-20T03:12:00.000Z'], ['larubot', 'in_2', 'call', 11800, '2027-02-20T03:00:00.000Z']]);
  const n = m.calls.length; assert.deepEqual(await noteCharges(m.db, larubot, shop, NOW), { added: 0, back: 0, odd: 0 }); assert.equal(m.calls.length, n, 'もう入っている分は、DB の関数も呼ばない');
});
test('あとから返した：返した合計で届くので、前に引いた分との差だけ引く。もとの額を超えない', async () => {
  const m = money(); let refunded = 0; const larubot = { charges: async () => ({ odd: 0, items: [one({ refunded })] }) };
  await noteCharges(m.db, larubot, shop, NOW);
  refunded = 2000; assert.equal((await noteCharges(m.db, larubot, shop, NOW)).back, 1); assert.equal((await noteCharges(m.db, larubot, shop, NOW)).back, 0, '同じ合計なら、もう引かない');
  refunded = 5000; await noteCharges(m.db, larubot, shop, NOW); refunded = 9000; await noteCharges(m.db, larubot, shop, NOW);
  assert.deepEqual(m.rows.map((r) => r.paid), [5000, -2000, -3000]); assert.equal(m.rows[1].paid_at, NOW.toISOString(), '引くのは、気づいた月の明細から');
  // はじめて読んだときに、もう返していた分も
  const late = money(); assert.deepEqual(await noteCharges(late.db, { charges: async () => ({ odd: 1, items: [one({ refunded: 5000 })] }) }, shop, NOW), { added: 1, back: 1, odd: 1 }); assert.equal(late.rows.reduce((s, r) => s + r.paid, 0), 0);
});
test('毎晩の照らし合わせ：larubot が答えない夜も、ほかの会社と、Stripe の分は進む', async () => {
  const m = money([{ cid: 'cmp_a', joined_at: shop.joined_at, first_paid_at: null }, { cid: 'cmp_b', joined_at: shop.joined_at, first_paid_at: null }]), stripe = { invoices: { list: async () => ({ data: [] }) } } as unknown as Stripe;
  const larubot = { charges: async (cid: string) => { if (cid === 'cmp_a') throw new Error('timeout'); return { odd: 0, items: [one({ id: `in_${cid}` })] }; } };
  const r = await referralNight(m.db, stripe, NOW, async () => true, larubot); assert.deepEqual([r.ready, r.customers, r.charges, r.failed], [true, 2, 1, 1]);
  const off = await referralNight(money([{ cid: 'cmp_a', joined_at: shop.joined_at, first_paid_at: null }]).db, stripe, NOW, async () => true); assert.deepEqual([off.charges, off.failed], [0, 0], '鍵の無い環境では、読まない');
});
test('口の形：続き（next）を最後まで読む。使っていない会社（404）は 0 件。読めない行は数える。同じ続きが返ってきたら止める', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), asked: string[] = [], scopes: string[] = []; let answer = (u: URL): Response => Response.json(u.searchParams.get('cursor') ? { items: [{ ...raw, id: 'in_2', service: 'seo' }], next: null } : { items: [raw, { ...raw, id: 'x', amount: '4980' }], next: 'p2' });
  const raw = { id: 'in_1', service: 'bot', plan: 'starter', kind: 'subscription', paid_at: '2027-01-20T03:12:00Z', amount: 4980, refunded: 0 };
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => { if (url.endsWith('/oauth/token')) { scopes.push(new URLSearchParams(String(init.body)).get('scope')!); return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); } asked.push(url.replace('https://larubot.tokyo', '')); return answer(new URL(url)); }) as unknown as typeof fetch });
  const r = await client.charges('cmp_1', '2027-01-06'); assert.deepEqual([r.items.map((x) => `${x.id} ${x.service} ${x.amount}`), r.odd], [['in_1 bot 4980', 'in_2 seo 4980'], 1]);
  assert.deepEqual(asked, ['/api/hp/v1/companies/cmp_1/charges?from=2027-01-06', '/api/hp/v1/companies/cmp_1/charges?from=2027-01-06&cursor=p2']); assert.deepEqual(scopes, ['hp.charges.read']);
  answer = () => Response.json({ error: 'not_found' }, { status: 404 }); assert.deepEqual(await client.charges('cmp_1', '2027-01-06'), { items: [], odd: 0 });
  answer = () => Response.json({ items: [], next: 'same' }); await assert.rejects(client.charges('cmp_1', '2027-01-06'), /invalid_response/);
  answer = () => Response.json({ charges: [] }); await assert.rejects(client.charges('cmp_1', '2027-01-06'), /invalid_response/, '形が違うときは、0 件と読まない');
  for (const bad of [null, { ...raw, id: '' }, { ...raw, service: 'hp' }, { ...raw, kind: 'free' }, { ...raw, paid_at: 'きのう' }, { ...raw, amount: 4980.5 }, { ...raw, refunded: -1 }]) assert.equal(parseCharge(bad), null, JSON.stringify(bad));
  assert.equal(parseCharge({ ...raw, refunded: undefined })?.refunded, 0);
});
