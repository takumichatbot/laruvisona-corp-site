import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  loyaltyTokenHash,
  loyaltyTokenMatches,
  parseCardCommand,
  readCardBody,
  parseLoyaltyCommand,
  readLoyaltyBody,
} from '../lib/loyalty-contract.ts';
import { changeCard, loyaltyRules } from '../lib/loyalty-cards.ts';

const siteId = '11111111-1111-4111-8111-111111111111';

test('ポイント設定と発行入力を整形し、範囲外や余分な型を拒否する', () => {
  assert.deepEqual(parseLoyaltyCommand({ action: 'configure', siteId, maxStamps: 12, reward: ' 特典 ', cardName: ' 会員カード ' }), {
    action: 'configure', siteId, maxStamps: 12, reward: '特典', cardName: '会員カード',
  });
  assert.deepEqual(parseLoyaltyCommand({ action: 'issue', siteId, customerName: ' 齋藤 匠 ', customerPhone: ' 090-0000-0000 ' }), {
    action: 'issue', siteId, customerName: '齋藤 匠', customerPhone: '090-0000-0000',
  });
  assert.throws(() => parseLoyaltyCommand({ action: 'configure', siteId, maxStamps: 0, reward: '特典', cardName: 'カード' }));
  assert.throws(() => parseLoyaltyCommand({ action: 'configure', siteId, maxStamps: 10.5, reward: '特典', cardName: 'カード' }));
  assert.throws(() => parseLoyaltyCommand({ action: 'issue', siteId, customerName: '', customerPhone: '' }));
  assert.throws(() => parseLoyaltyCommand({ action: 'issue', siteId, customerName: 'a'.repeat(101), customerPhone: '' }));
});

test('本文はContent-Lengthが無くても実バイト数で打ち切る', async () => {
  const req = new Request('https://example.test/api/loyalty', {
    method: 'POST', body: JSON.stringify({ customerName: 'あ'.repeat(1000) }),
  });
  await assert.rejects(() => readLoyaltyBody(req, 1000), /長すぎ/);
});

test('公開カードのトークンは生値を保存せず一定時間比較する', () => {
  const token = 'a'.repeat(43);
  const hash = loyaltyTokenHash(token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(loyaltyTokenMatches(token, hash), true);
  assert.equal(loyaltyTokenMatches('b'.repeat(43), hash), false);
  assert.equal(loyaltyTokenMatches(token, 'broken'), false);
});

test('APIは原子的RPCを使い、DB失敗を成功として返さない', () => {
  const route = fs.readFileSync(new URL('../app/api/loyalty/route.ts', import.meta.url), 'utf8');
  assert.match(route, /rpc\('laruhp_loyalty_configure'/);
  assert.match(route, /rpc\('laruhp_loyalty_add_stamp'/);
  assert.doesNotMatch(route, /card\.stamps \+ 1/);
  assert.match(route, /if \(error \|\| !result\?\.ok/);
  assert.match(route, /public_token_hash: loyaltyTokenHash\(token\)/);
  // お客さまのカードは管理画面の外（ホーム画面に足したときに、LARU HP の管理画面が開かない）。前の URL は移す
  assert.match(fs.readFileSync(new URL('../lib/loyalty-cards.ts', import.meta.url), 'utf8'), /\/hp\/card\/\$\{id\}\?token=/);
  assert.match(fs.readFileSync(new URL('../app/laruHP/loyalty/card/[id]/page.tsx', import.meta.url), 'utf8'), /permanentRedirect\(`\/hp\/card\//);
  assert.doesNotMatch(route, /error\.message \}, \{ status: 500/);
});

test('公開カードは新規カードのトークンを必須にし、旧カードでも氏名を表示しない', () => {
  const page = fs.readFileSync(new URL('../app/hp/card/[id]/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /if \(!card \|\| \(card\.public_token_hash && !mine\)\) return null;/);
  assert.match(page, /name: mine \? card\.customer_name : ''/);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  assert.match(page, /referrer: 'no-referrer'/);
  const route = fs.readFileSync(new URL('../app/api/loyalty/route.ts', import.meta.url), 'utf8');
  assert.match(route, /!validLoyaltyToken\(token\)/);
  assert.match(route, /loyaltyTokenMatches\(token, card\.public_token_hash\)/);
});

test('DB定義はカード表・原子的処理・権限境界を再現可能にする', () => {
  const sql = fs.readFileSync(new URL('../supabase/hp_loyalty.sql', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists public\.loyalty_cards/);
  assert.match(sql, /public_token_hash text/);
  assert.match(sql, /card_name text not null default 'スタンプカード'/);
  assert.match(sql, /for update of c/);
  assert.match(sql, /set stamps=stamps\+1/);
  assert.match(sql, /jsonb_set\(coalesce\(settings_json/);
  assert.match(sql, /revoke all on public\.loyalty_cards from anon, authenticated/);
  assert.match(sql, /grant execute on function public\.laruhp_loyalty_add_stamp\(uuid,uuid\) to service_role/);
  const runner = fs.readFileSync(new URL('../supabase/run-sql-regression.sh', import.meta.url), 'utf8');
  assert.match(runner, /hp_loyalty\.sql/);
  assert.match(runner, /hp_loyalty_regression\.sql/);
});

test('管理画面は保存・発行・加算の失敗を利用者へ示す', () => {
  const page = fs.readFileSync(new URL('../app/laruHP/loyalty/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /通信できませんでした。入力内容は残っています/);
  assert.match(page, /setStampError\(d\.error \|\| 'ポイントを追加できませんでした'\)/);
  assert.match(page, /role="alert"/);
  assert.doesNotMatch(page, /🎉|⭐/u);
});

test('発行したあとの操作：本文なしは「押す」・知らない操作は断る', async () => {
  const req = (init: RequestInit) => new Request('https://example.test/api/loyalty?cardId=x', { method: 'PATCH', ...init });
  assert.deepEqual(await readCardBody(req({})), {}); assert.deepEqual(await readCardBody(req({ body: '' })), {}, '空の流れで届いたとき（本物のサーバーではこの形）'); assert.deepEqual(await readCardBody(req({ body: '{"action":"undo"}' })), { action: 'undo' });
  await assert.rejects(readCardBody(req({ body: '{"action":' })), /入力を確認してください/);
  assert.deepEqual([parseCardCommand({}), parseCardCommand(undefined), parseCardCommand({ action: 'redeem' })], [{ action: 'stamp' }, { action: 'stamp' }, { action: 'redeem' }]);
  assert.deepEqual(parseCardCommand({ action: 'edit', customerName: ' 山田 ', customerPhone: '' }), { action: 'edit', customerName: '山田', customerPhone: '' });
  assert.throws(() => parseCardCommand({ action: 'edit', customerName: '' }), /お名前/); assert.throws(() => parseCardCommand({ action: 'wipe' }), /操作/);
});

test('取り消す・特典を渡して 0 から・QR の出し直し・直す：数が変わっていないときだけ書く', async () => {
  const made: Array<{ set: Record<string, unknown>; where: Record<string, unknown> }> = []; let rows = 1;
  const db = { from: () => ({ update: (set: Record<string, unknown>) => { const where: Record<string, unknown> = {}; made.push({ set, where }); const q = { eq: (k: string, v: unknown) => { where[k] = v; return q; }, select: async () => ({ data: Array.from({ length: rows }, () => ({ id: 'k' })), error: null }) }; return q; } }) } as never;
  const rules = loyaltyRules({ loyalty_config: { maxStamps: 5, reward: ' コーヒー ', cardName: '' } }); assert.deepEqual(rules, { maxStamps: 5, reward: 'コーヒー', cardName: 'スタンプカード' });
  const card = { id: 'k', site_id: 's', customer_name: '山田', stamps: 3, max_stamps: 3, reward: '前の特典' };
  assert.deepEqual(await changeCard(db, card, rules, { action: 'undo' }), { ok: true, body: { stamps: 2, maxStamps: 3 } }); assert.deepEqual(made.at(-1), { set: { stamps: 2, completed_at: null }, where: { id: 'k', stamps: 3 } });
  assert.deepEqual(await changeCard(db, card, rules, { action: 'redeem' }), { ok: true, body: { stamps: 0, maxStamps: 5, reward: 'コーヒー' } }); assert.deepEqual(made.at(-1)?.where, { id: 'k', stamps: 3 });
  const again = await changeCard(db, card, rules, { action: 'reissue' }); assert.ok(again.ok && /\/hp\/card\/k\?token=[A-Za-z0-9_-]{43}$/.test(String(again.body.cardUrl))); assert.match(String(made.at(-1)?.set.public_token_hash), /^[0-9a-f]{64}$/); assert.doesNotMatch(JSON.stringify(made.at(-1)), /token=/, '鍵そのものは置かない');
  assert.equal((await changeCard(db, card, rules, { action: 'edit', customerName: '山本', customerPhone: '' })).ok, true); assert.deepEqual(made.at(-1)?.set, { customer_name: '山本', customer_phone: null });
  const n = made.length;
  assert.deepEqual([await changeCard(db, { ...card, stamps: 0 }, rules, { action: 'undo' }), await changeCard(db, { ...card, stamps: 2 }, rules, { action: 'redeem' })].map((r) => (r.ok ? 200 : r.status)), [409, 409]); assert.equal(made.length, n, '断ったときは書かない');
  rows = 0; const moved = await changeCard(db, card, rules, { action: 'redeem' }); assert.ok(!moved.ok && moved.status === 409 && /ほかの端末/.test(moved.error), '2 台で同時に押した');
});
