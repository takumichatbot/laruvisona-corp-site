import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { REPLY_DEFAULTS, REPLY_LIMIT, dropReply, putReply, replyTemplates } from '../lib/reply-templates';
import { SERVER_OWNED_SETTING_KEYS, keepServerOwnedSettings } from '../lib/laru-entitlement';
import { siteContentMaterial } from '../lib/site-content';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('返信の定型文：保存していなければ、はじめの 3 つ。全部消したサイトは空のまま。壊れた分は読まない', () => {
  for (const v of [null, undefined, {}, { replyTemplates: 'x' }]) assert.deepEqual(replyTemplates(v), REPLY_DEFAULTS);
  assert.deepEqual(replyTemplates({ replyTemplates: [] }), []);
  assert.deepEqual(replyTemplates({ replyTemplates: [{ label: ' 駐車場 ', body: '裏に 3 台あります。\n' }, { label: '名前だけ' }, null, 3, { label: '', body: 'x' }] }), [{ label: '駐車場', body: '裏に 3 台あります。' }]);
  assert.equal(replyTemplates({ replyTemplates: Array.from({ length: 40 }, (_, i) => ({ label: `文 ${i}`, body: 'x' })) }).length, REPLY_LIMIT.count);
});

test('足す・直す・消す：同じ名前の札を並べない。名前を変えても、場所は同じ。数と空欄は、理由を返す', () => {
  const a = putReply(REPLY_DEFAULTS, '駐車場', '裏に 3 台あります。');
  assert.ok('list' in a); assert.deepEqual(a.list.map((t) => t.label), ['初回返信', '予約確定', 'フォロー', '駐車場']);
  const b = putReply(a.list, '予約確定', '直した文');
  assert.ok('list' in b); assert.deepEqual([b.list.length, b.list[1]], [4, { label: '予約確定', body: '直した文' }]);
  const c = putReply(b.list, '予約のご案内', '直した文', '予約確定');
  assert.ok('list' in c); assert.deepEqual(c.list.map((t) => t.label), ['初回返信', '予約のご案内', 'フォロー', '駐車場']);
  const d = putReply(c.list, '駐車場', '新しい文', '初回返信');
  assert.ok('list' in d); assert.deepEqual(d.list.map((t) => t.label), ['駐車場', '予約のご案内', 'フォロー'], '別の札と同じ名前に変えたら、1 つにまとめる');
  assert.deepEqual(putReply([], ' ', 'x'), { error: '定型文の名前を入れてください。', field: 'label' });
  assert.deepEqual(putReply([], '名前', ' '), { error: '定型文にする文を入れてください。', field: 'body' });
  const full = Array.from({ length: REPLY_LIMIT.count }, (_, i) => ({ label: `文 ${i}`, body: 'x' }));
  assert.ok('error' in putReply(full, 'もう 1 つ', 'x')); assert.ok('list' in putReply(full, '文 3', '直す'), 'いっぱいでも、直すのはできる');
  assert.deepEqual(dropReply(full, '文 0').length, REPLY_LIMIT.count - 1); assert.deepEqual(dropReply(full, '無い名前').length, REPLY_LIMIT.count);
});

test('定型文は、サーバーだけが書く：開いたままの制作スタジオの保存で、古い一覧に戻らない・「公開していない変更」にならない', () => {
  assert.ok((SERVER_OWNED_SETTING_KEYS as readonly string[]).includes('replyTemplates'));
  const now = { replyTemplates: [{ label: '新しい', body: 'x' }], bookingUrl: 'a' };
  assert.deepEqual(keepServerOwnedSettings(now, { replyTemplates: [], bookingUrl: 'b' }), { replyTemplates: now.replyTemplates, bookingUrl: 'b' });
  assert.equal(siteContentMaterial({ settings_json: now }), siteContentMaterial({ settings_json: { bookingUrl: 'a' } }));
  assert.match(read('app/api/sites/[id]/replies/route.ts'), /siteWriteRefusal\(c\.ctx\.scope\)/, '閲覧だけの人は、直せない');
  assert.match(read('app/api/sites/[id]/replies/route.ts'), /\.eq\('updated_at', data\.updated_at\)/, '間に入った保存を、消さない');
});
