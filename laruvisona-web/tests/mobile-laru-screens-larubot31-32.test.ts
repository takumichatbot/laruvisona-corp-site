import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bodyOf, changedBody, initialValues, parseAction, parseBlock, parseField, parseRef, parseScreen, setFileOrigins, validate, type BlockOf, type FieldOf, type Values } from '../mobile/src/laru-screens.ts';
import { createLaruData, parseConversationDetail, type LaruRequest } from '../mobile/src/laru-data.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';

// larubot.tokyo の本物のコードが返した答え（31 回目＝出荷 346〜350・32 回目＝出荷 351〜356 の例。2026-12-18）
// 外部連携（secret の項目）・Zoom・LINE で受け取る・チャットの予約の設定・007／008 へのお答え（画像の返信・メモを直す消す・対応中・予約とフォームの 1 件）
// 顧客へのメール（files の項目）・見積書の PDF と CSV（open の file）・名刺・SEO の操作・Web フォーム・自動化・セキュリティ・設定
const CID = 'cmp_a';
const read = (name: string) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').replaceAll('{cid}', CID).replaceAll('{conv_id}', 'c_1');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const R31 = JSON.parse(read('larubot-screens-examples-reply31-20261218.json')) as Raw;
const R32 = JSON.parse(read('larubot-screens-examples-reply32-20261218.json')) as Raw;
setFileOrigins(['https://larubot.tokyo']);

/** 例の中の画面（screen と blocks があるもの）を、どこにあっても全部集める */
function screensIn(v: unknown, where: string, out: Array<{ where: string; raw: Raw }> = []): Array<{ where: string; raw: Raw }> {
  if (Array.isArray(v)) { v.forEach((x, i) => screensIn(x, `${where}[${i}]`, out)); return out; }
  if (!v || typeof v !== 'object') return out;
  const o = v as Raw;
  if (typeof o.screen === 'string' && Array.isArray(o.blocks)) out.push({ where, raw: o });
  for (const [k, x] of Object.entries(o)) screensIn(x, `${where}.${k}`, out);
  return out;
}

test('31・32 回目の画面（75 個）：まとまり・押すもの・入力の欄・行の行き先を、1 つも落とさずに読む', () => {
  const all = [...screensIn(R31, 'r31'), ...screensIn(R32, 'r32')];
  assert.ok(all.length >= 70, `画面 ${all.length} 個`);
  const acts = (list: unknown) => (Array.isArray(list) ? list : []) as Raw[];
  for (const { where, raw } of all) {
    const s = parseScreen(CID, raw);
    assert.ok(s, where);
    assert.deepEqual(s.blocks.map((b) => b.type), (raw.blocks as Raw[]).map((b) => b.type), `${where} のまとまり`);
    assert.deepEqual(s.actions.map((a) => a.label), acts(raw.actions).map((a) => a.label), `${where} の押すもの`);
    for (const a of acts(raw.actions)) for (const f of acts(a.input)) assert.ok(parseField(f), `${where} の「${a.label}」の ${f.key}:${f.type}`);
    for (const rb of raw.blocks as Raw[]) {
      const b = parseBlock(CID, rb);
      assert.ok(b, `${where} の ${rb.type}`);
      if (rb.type === 'form') for (const f of acts(rb.fields)) assert.ok(parseField(f), `${where} の ${rb.id} の ${f.key}:${f.type}`);
      for (const a of [...acts(rb.actions), ...(rb.action ? [rb.action] : []), ...(rb.add ? [rb.add] : [])]) assert.ok(parseAction(CID, a), `${where} の ${rb.type} の「${a.label}」`);
      for (const it of acts(rb.items)) {
        for (const a of acts(it.actions)) assert.ok(parseAction(CID, a), `${where} の行の「${a.label}」`);
        if (it.open) assert.ok(parseRef(it.open, CID), `${where} の行 ${it.title} の行き先`);
      }
    }
  }
});

test('secret：値は持たない（set だけ）。入れたときだけ送る。直す口では、触っていない secret は送らない。長さの上限', () => {
  const line = parseScreen(CID, R31.screens['bot.integration?id=line']);
  const form = line?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === 'line');
  assert.ok(form);
  const tok = form.fields.find((f): f is FieldOf<'secret'> => f.key === 'line_channel_token' && f.type === 'secret');
  assert.ok(tok);
  assert.equal(tok.set, false);
  assert.equal(tok.max, 2000);
  const v = initialValues(form.fields);
  assert.deepEqual(changedBody(form.fields, v), {}, '触っていなければ何も送らない');
  v.line_channel_token = 'abc';
  assert.deepEqual(changedBody(form.fields, v), { line_channel_token: 'abc' });
  v.line_channel_token = 'x'.repeat(2001);
  assert.equal(validate(form.fields, v).line_channel_token, '2000 字までです。');
  const hub = parseScreen(CID, R31.screens['bot.integration?id=hubspot'])?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form');
  assert.equal(hub?.fields.find((f): f is FieldOf<'secret'> => f.type === 'secret')?.set, true, '入っている鍵は set: true');
});

test('files（メールに付けるファイル）：値は file_id の並び。個数の上限・必須・送る形', () => {
  const mail = screensIn(R32.ship351, 'ship351').find((x) => x.raw.screen === 'bot.crm.mail.new');
  assert.ok(mail);
  const s = parseScreen(CID, mail.raw);
  const send = [...(s?.actions ?? []), ...(s?.blocks.flatMap((b) => ('action' in b && b.action ? [b.action] : [])) ?? [])].find((a) => a.input.some((f) => f.type === 'files'));
  assert.ok(send, '「送る」に files の入力');
  const files = send.input.find((f): f is FieldOf<'files'> => f.type === 'files');
  assert.ok(files);
  assert.equal(files.max, 5);
  assert.equal(files.maxMb, 8);
  assert.ok(files.accept?.includes('application/pdf'));
  assert.ok(send.confirm, '送る前の確かめ（送ると取り消せない）');
  const v: Values = initialValues(send.input);
  assert.deepEqual(v[files.key], []);
  v[files.key] = ['f1', 'f2'];
  assert.deepEqual(bodyOf(send.input, v)[files.key], ['f1', 'f2']);
  v[files.key] = ['1', '2', '3', '4', '5', '6'];
  assert.equal(validate(send.input, v)[files.key], '5 個までです。');
  const req = parseField({ key: 'csv', type: 'files', label: 'CSV', required: true, max: 1, value: ['a', 'a', 3, null] });
  assert.ok(req && req.type === 'files');
  assert.deepEqual(req.value, ['a', '3'], '重なりは 1 つ・文字と数だけ');
  assert.equal(validate([req], { csv: [] }).csv, 'ファイルを付けてください。');
});

test('open の file：larubot のオリジンの URL だけ（ほかは落とす）。名前と形を持つ', () => {
  assert.deepEqual(parseRef({ file: 'https://larubot.tokyo/api/v1/app/files/abc', name: '見積書.pdf', type: 'application/pdf' }, CID),
    { kind: 'file', url: 'https://larubot.tokyo/api/v1/app/files/abc', name: '見積書.pdf', type: 'application/pdf' });
  assert.equal(parseRef({ file: 'https://evil.example/x.pdf' }, CID), null, 'ほかのオリジンは開かない');
  assert.equal(parseRef({ file: 'http://larubot.tokyo/x' }, CID), null, 'http は開かない');
  const items = screensIn(R32.ship351, 'ship351').find((x) => x.raw.screen === 'bot.crm.deal.items');
  const a = parseScreen(CID, items?.raw)?.actions.find((x) => x.open?.kind === 'file');
  assert.equal(a?.label, '見積書を開く（PDF）');
});

test('LINE の公式の URL（31 回目の 8 章の案）：larubot の記述では https://line.me/ だけを、アプリの外で開く形にする', () => {
  assert.deepEqual(parseRef({ url: 'https://line.me/R/oaMessage/@example0/?LC-1234' }, CID), { kind: 'url', url: 'https://line.me/R/oaMessage/@example0/?LC-1234', external: true });
  assert.equal(parseRef({ url: 'https://example.com/' }, CID), null, 'ほかの外のページは、larubot の記述では読まない');
  assert.equal(parseRef({ url: 'http://line.me/R/x' }, CID), null);
  assert.equal(parseRef({ url: 'https://line.me.evil.example/x' }, CID), null);
});

test('チャット（007 へのお答え）：画像の返信は file_id。ウィジェットの会話だけ。画像の発言・メモの id と直す・消す', async () => {
  const chat = R31.ship350.chat as Raw[];
  const detail = parseConversationDetail({ ...chat[0].response.body, channel: 'web', messages: chat[4].response.body['messages（最後の 2 つ）'] });
  assert.ok(detail);
  assert.equal(detail.canSendImage, true, 'ホームページのチャットは画像を送れる');
  assert.equal(parseConversationDetail({ ...chat[0].response.body, channel: 'line' })?.canSendImage, false, 'LINE の会話は送れない');
  assert.equal(detail.messages.at(-1)?.image?.startsWith('https://storage.example/'), true);
  const memoBody = chat.find((x) => String(x.what).startsWith('担当者（佐藤）がメモを足す'))!.response.body;
  const memos = parseConversationDetail(memoBody)?.memos;
  assert.deepEqual(memos?.map((m) => [m.id, m.canEdit, m.canDelete]), [['1', false, false], ['2', true, true]]);
  const calls: Array<{ method: string; path: string; json?: unknown }> = [];
  const request: LaruRequest = async (method, path, json) => { calls.push({ method, path, json }); return { status: 200, data: chat[0].response.body } satisfies HttpResult; };
  const data = createLaruData(request);
  await data.reply('c', 'c_1', '', 'k1', 'file_9');
  assert.deepEqual(calls[0].json, { text: '', client_id: 'k1', file_id: 'file_9' }, '画像は file_id で送る');
  await data.memoEdit('c', 'c_1', '2', '直した');
  assert.deepEqual([calls[1].method, calls[1].path, calls[1].json], ['PUT', '/api/v1/companies/c/chat/conversations/c_1/memo/2', { text: '直した' }]);
  await data.memoDelete('c', 'c_1', '2');
  assert.deepEqual([calls[2].method, calls[2].path], ['DELETE', '/api/v1/companies/c/chat/conversations/c_1/memo/2']);
  await data.receptions('c', { state: 'taken' });
  assert.ok(calls[3].path.includes('state=taken'), '対応中だけ');
});

test('電話の受付（007 へのお答え）：counts.taken を読む。折り返しは票から', async () => {
  const call = R31.ship350.call as Raw[];
  const request: LaruRequest = async () => ({ status: 200, data: call[1].response.body });
  const r = await createLaruData(request).receptions('c', { state: 'taken' });
  assert.ok(r.ok);
  assert.equal(r.value.counts.taken, 1);
  assert.equal(r.value.counts.open, 2);
  assert.equal(r.value.items[0].status, 'taken');
});

test('予約 1 件・フォームの受付 1 件の画面（31 回目の 1-3）と、つないだあとに戻る URL', () => {
  const screens = R31.ship350.screens as Raw;
  const booking = parseScreen(CID, Object.entries(screens).find(([k]) => k.startsWith('call.booking'))![1]);
  assert.equal(booking?.screen, 'call.booking');
  const form = parseScreen(CID, Object.entries(screens).find(([k]) => k.startsWith('bot.crm.form_receipt'))![1]);
  assert.equal(form?.screen, 'bot.crm.form_receipt');
});
