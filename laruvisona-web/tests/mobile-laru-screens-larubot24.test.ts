import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bodyOf, createLaruScreens, initialValues, parseScreen, rowHead, validate, type BlockOf, type Field, type FieldOf, type ScreenRequest, type Values } from '../mobile/src/laru-screens.ts';
import { createLaruData, parseArticleDetail, parseConversationDetail, type LaruRequest } from '../mobile/src/laru-data.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';

// larubot.tokyo の本物のコード（12/18 の本番の形）が返した答え（24 回目の返事の例。2026-12-17）。
// 23 回目からの違い：並べ替えの印（sortable）・短い札・さがす／しぼり込みの今の値・back のときは screen 無し・くり返しの中の誤りの鍵・G-1
const CID = 'cmp_a';
const RAW = fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply24-20261217.json', import.meta.url), 'utf8').replaceAll('{cid}', CID);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const EX = JSON.parse(RAW) as { screens: Record<string, Raw>; saves: Raw[]; errors: Raw[]; g1: Raw[] };
const formOf = (name: string, id: string) => {
  const s = parseScreen(CID, EX.screens[name]);
  const b = s?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === id);
  assert.ok(b, `${name} の ${id}`);
  return b;
};
const repeatOf = (fields: Field[], key: string) => { const f = fields.find((x) => x.key === key); assert.ok(f && f.type === 'repeat', key); return f as FieldOf<'repeat'>; };

test('並べ替えの印：部署は sortable: false（並べ替えを出さない）。ルールは出す。担当者は数が決まっているので出さない（画面の側で）', () => {
  const f = formOf('call.routing', 'routing');
  assert.equal(repeatOf(f.fields, 'departments').sortable, false);
  assert.equal(repeatOf(f.fields, 'rules').sortable, true, '書いていなければ true');
  const staff = repeatOf(f.fields, 'staff');
  assert.deepEqual([staff.sortable, staff.min, staff.max], [true, 2, 2]);
  // 1 件だけのルールの見出し
  const v = initialValues(f.fields);
  assert.equal(rowHead(repeatOf(f.fields, 'rules'), (v.rules as Values[])[0], 0, true), '1. 至急は山田へ');
});

test('Q&A の一覧：短い札（両方）・さがす／しぼり込みの今の値を読む', () => {
  const list = (name: string) => { const s = parseScreen(CID, EX.screens[name]); const b = s?.blocks.find((x): x is BlockOf<'list'> => x.type === 'list'); assert.ok(b); return b; };
  const all = list('call.qa');
  assert.deepEqual(all.items.map((r) => r.badge?.text), ['両方', '両方', '両方']);
  assert.deepEqual([all.search?.value, all.filters[0].value], ['', '']);
  const found = list('call.qa?show=both&q=見積');
  assert.deepEqual([found.search?.value, found.filters[0].value, found.items.length, found.empty], ['見積', 'both', 1, '当てはまる Q&A はありません。']);
});

test('保存の答え：back のときは screen が無い（前の画面へ戻って読み直す）。並べ替えた順で送る', async () => {
  for (const s of EX.saves) {
    const request: ScreenRequest = async () => ({ status: s.response.status, data: s.response.body } as HttpResult);
    const r = await createLaruScreens(request).run(CID, { method: s.request.method, path: s.request.path }, s.request.body);
    assert.ok(r.ok, s.what);
    assert.equal(r.value.back, s.response.body.back === true, s.what);
    assert.equal(r.value.message, s.response.body.message);
    if (s.response.body.back) assert.equal(r.value.screen, null, 'back のときは screen を使わない');
  }
  // アプリが並べ替えたあとに送る形と、larubot の例の並べ替えの保存が同じ
  const f = formOf('call.routing', 'routing');
  const v = initialValues(f.fields);
  (v.rules as Values[]).unshift({ kind: 'department', word: '', department: '修理', mark: '', to: '', label: '' });
  assert.deepEqual(bodyOf(f.fields, v).rules, [{ kind: 'department', department: '修理', label: '' }, { kind: 'keyword', word: '至急', to: 'user:1', label: '至急は山田へ' }]);
});

test('断る答え：くり返しの中の誤りを、行と項目まで（何か所も一緒に）。行を決められない誤りは、くり返しの key', async () => {
  for (const e of EX.errors) {
    const request: ScreenRequest = async () => ({ status: e.response.status, data: e.response.body } as HttpResult);
    const r = await createLaruScreens(request).run(CID, { method: e.request.method, path: e.request.path }, e.request.body);
    assert.equal(r.ok, false, e.what);
    if (r.ok) continue;
    assert.deepEqual(r.fields, e.response.body.fields, e.what);
    assert.equal(r.message, e.response.body.error_description);
  }
  // アプリの送る前の確かめも、同じ鍵の形（部署の名前が空）
  const f = formOf('call.routing', 'routing');
  const v = initialValues(f.fields);
  (v.departments as Values[]).push({ name: '', keywords: '' });
  assert.deepEqual(validate(f.fields, v), { 'departments.2.name': '入れてください。' });
});

test('G-1：返信（client_id を付ける・409 は送っていない）・既読・公開の答えを読む', async () => {
  const g = (what: string) => { const x = EX.g1.find((y) => String(y.what).startsWith(what)); assert.ok(x, what); return x; };
  const conv = parseConversationDetail(g('会話の中身').response.body);
  assert.ok(conv);
  assert.deepEqual([conv.canReply, conv.unread, conv.open, conv.messages.length], [true, true, true, 4]);

  const calls: Array<{ method: string; path: string; json?: Record<string, unknown> }> = [];
  let answer: Raw = g('返信（client_id').response;
  const request: LaruRequest = async (method, path, json) => { calls.push({ method, path, json }); return { status: answer.status, data: answer.body } as HttpResult; };
  const data = createLaruData(request);
  const sent = await data.reply(CID, 'c_d2ViLWJmMTRlYg', 'お待たせしました。担当の山田です。', 'a1b2c3');
  assert.deepEqual(calls[0], { method: 'POST', path: `/api/v1/companies/${CID}/chat/conversations/c_d2ViLWJmMTRlYg/messages`, json: { text: 'お待たせしました。担当の山田です。', client_id: 'a1b2c3' } });
  assert.ok(sent.ok);
  assert.deepEqual(sent.value.messages.at(-1), { who: 'staff', text: 'お待たせしました。担当の山田です。', at: '2026-12-17T04:55:39.000Z', by: '山田 太郎', image: null });
  assert.equal(sent.value.open, false);
  // 印は英数字 64 字まで。形の違う印は付けない
  await data.reply(CID, 'c_1', 'x', 'bad id!');
  await data.reply(CID, 'c_1', 'x', 'a'.repeat(65));
  assert.deepEqual([calls[1].json, calls[2].json], [{ text: 'x' }, { text: 'x' }]);

  answer = g('返信: ほかの人が担当中').response;
  const busy = await data.reply(CID, 'c_d2ViLWJmMTRlYg', '代わりにお答えします。', 'b2');
  assert.equal(busy.ok, false);
  if (!busy.ok) assert.deepEqual([busy.message, busy.conflict], ['別の担当者が対応中です。お客様には送っていません。', true]);

  answer = g('既読').response;
  const read = await data.markRead(CID, 'c_d2ViLWJmMTRlYg');
  assert.ok(read.ok && read.value.unread === 0);

  const before = parseArticleDetail(g('記事の中身').response.body);
  assert.deepEqual([before?.status, before?.canPublish], ['draft', true]);
  answer = g('公開').response;
  const pub = await data.publish(CID, '1');
  assert.ok(pub.ok);
  assert.deepEqual([pub.value.status, pub.value.canPublish, pub.value.url], ['published', false, 'https://larubot.tokyo/blog/roof-check-guide']);
});
