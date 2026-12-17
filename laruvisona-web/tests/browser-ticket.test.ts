import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTicket, readTicket } from '../lib/hp-account/browser-ticket.ts';

// アプリから外のブラウザで続ける手続き（Google の連携）に渡す札。2026-12-17
const U = 'c8c1a099-ae76-58b2-baa2-8cd722543ad4';
test('札：署名・用途・期限が合うときだけ人がわかる。書き換え・鍵の違い・期限切れ・鍵が無い環境は通さない', () => {
  const before = process.env.LARU_HP_SESSION_KEY;
  try {
    process.env.LARU_HP_SESSION_KEY = 'k'.repeat(43);
    const now = 1_800_000_000_000;
    const t = makeTicket(U, 'gsc', now)!;
    assert.ok(t && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t));
    assert.equal(readTicket(t, 'gsc', now + 60_000)?.userId, U);
    assert.equal(readTicket(t, 'gsc', now + 11 * 60_000), null, '10 分を過ぎたら通さない');
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), u: '00000000-0000-4000-8000-000000000000' })).toString('base64url');
    assert.equal(readTicket(`${forged}.${sig}`, 'gsc', now), null, '人を書き換えた札は通さない');
    assert.equal(readTicket(`${body}.${sig.slice(0, -2)}AA`, 'gsc', now), null, '署名を書き換えた札は通さない');
    assert.equal(readTicket(`${t}.x`, 'gsc', now), null);
    assert.equal(readTicket('', 'gsc', now), null);
    assert.notEqual(makeTicket(U, 'gsc', now), t, '毎回ちがう札（1 回だけ使う印）');
    process.env.LARU_HP_SESSION_KEY = 'z'.repeat(43);
    assert.equal(readTicket(t, 'gsc', now), null, '鍵が違えば通さない');
    delete process.env.LARU_HP_SESSION_KEY;
    assert.equal(makeTicket(U, 'gsc', now), null, '鍵が無い環境では作らない');
    assert.equal(readTicket(t, 'gsc', now), null);
  } finally {
    if (before === undefined) delete process.env.LARU_HP_SESSION_KEY; else process.env.LARU_HP_SESSION_KEY = before;
  }
});
