/** 法人向けのセットの会社の、電話のいま（lib/laru-auth/company-plans.ts の callNow。ダッシュボードの components/sets/SetCall.tsx）。2026-12-31 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { callNow, callNowOf } from '../lib/laru-auth/company-plans';
import type { HpContext } from '../lib/hp-account/context';

test('番号の用意代：まだ・払った・かからない。件数は、larubot が正しい形で返したときだけ', () => {
  assert.deepEqual(callNowOf({ plan: 'entry', source: 'laru_hp', number_fee: 'due' }), { number: 'due', calls: null });
  assert.deepEqual(callNowOf({ plan: 'entry', number_fee: 'paid', calls: null }), { number: 'paid', calls: null });
  assert.deepEqual(callNowOf({ plan: 'entry', number_fee: null, calls: { included: 50, used: 63, left: 0, credits: 0, period_end: '2027-02-27T14:59:59Z' } }), { number: null, calls: { included: 50, used: 63, until: '2027-02-27T14:59:59Z' } });
  assert.deepEqual(callNowOf({ calls: { included: 50, used: 12 } }).calls, { included: 50, used: 12, until: null });
  for (const bad of [{ included: '50', used: 1 }, { included: 50 }, { included: 50, used: -1 }, { included: 50, used: 1.5 }]) assert.equal(callNowOf({ calls: bad }).calls, null);
  for (const nothing of [null, undefined, 'x', {}]) assert.deepEqual(callNowOf(nothing), { number: null, calls: null });
});

test('いま開いている会社のプランの口を、その人の札で読む。答えないときは null（何も出さない）', async () => {
  const ctx = { scope: { mode: 'larubot', cid: 'cmp_a' }, larubotToken: { value: 'tok' } } as unknown as HpContext;
  const seen: Array<[string, string]> = [];
  const ok = (async (u: string, i: RequestInit) => { seen.push([String(u), String((i.headers as Record<string, string>).authorization)]); return new Response(JSON.stringify({ services: { call: { plan: 'entry', number_fee: 'due' } } }), { status: 200 }); }) as unknown as typeof fetch;
  assert.deepEqual(await callNow(ctx, { fetchImpl: ok, issuer: 'https://larubot.tokyo' }), { number: 'due', calls: null });
  assert.deepEqual(seen, [['https://larubot.tokyo/api/v1/companies/cmp_a/plans', 'Bearer tok']]);
  const down = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
  assert.equal(await callNow(ctx, { fetchImpl: down, issuer: 'https://larubot.tokyo' }), null);
  assert.equal(await callNow({ ...ctx, larubotToken: null } as unknown as HpContext, { fetchImpl: ok, issuer: 'https://larubot.tokyo' }), null);
});
