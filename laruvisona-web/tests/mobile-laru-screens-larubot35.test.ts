import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseAction, parseBlock, parseField, parseRef, parseScreen, setFileOrigins } from '../mobile/src/laru-screens.ts';
import { createLaruData, type LaruRequest } from '../mobile/src/laru-data.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';
import { routeFromUrl } from '../mobile/src/routes.ts';

// larubot.tokyo の本物のコードが返した答え（35 回目＝出荷 365 の例。2026-12-19）
// 見本の記事の「記事の道具」・LARU EC の Stripe の登録（アプリの中のブラウザ）と特商法の表記・声の試聴を作る・記事の本文の AI（手直し・画像）・
// あなた宛てのメールが見られた知らせ
const CID = 'cmp_a';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const R35 = JSON.parse(fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply35-20261219.json', import.meta.url), 'utf8').replaceAll('{cid}', CID).replaceAll('{id}', 'a1')) as Raw;
setFileOrigins(['https://larubot.tokyo']);
const acts = (list: unknown) => (Array.isArray(list) ? list : []) as Raw[];
const pairs = (R35.ship365 as Raw[]).filter((x) => x.request && x.response);
const screens = pairs.flatMap((p) => [p.response.body, p.response.body?.screen]).filter((b): b is Raw => !!b && typeof b === 'object' && typeof b.screen === 'string' && Array.isArray(b.blocks));

test('35 回目の画面：まとまり・押すもの・入力の欄・行き先を、1 つも落とさずに読む', () => {
  assert.ok(screens.length >= 10, `画面 ${screens.length} 個`);
  for (const raw of screens) {
    const where = String(raw.screen);
    const s = parseScreen(CID, raw);
    assert.ok(s, where);
    assert.deepEqual(s.blocks.map((b) => b.type), (raw.blocks as Raw[]).map((b) => b.type), `${where} のまとまり`);
    assert.deepEqual(s.actions.map((a) => a.label), acts(raw.actions).map((a) => a.label), `${where} の押すもの`);
    for (const a of acts(raw.actions)) {
      for (const f of acts(a.input)) assert.ok(parseField(f), `${where} の「${a.label}」の ${f.key}`);
      if (a.open) assert.ok(parseRef(a.open, CID), `${where} の「${a.label}」の行き先`);
    }
    for (const rb of raw.blocks as Raw[]) {
      assert.ok(parseBlock(CID, rb), `${where} の ${rb.type}`);
      if (rb.type === 'form') for (const f of acts(rb.fields)) assert.ok(parseField(f), `${where} の ${rb.id} の ${f.key}:${f.type}`);
      if (rb.add) assert.ok(parseAction(CID, rb.add), `${where} の「${rb.add.label}」`);
    }
  }
});

test('LARU EC：Stripe の登録は /in-app/ec/stripe（1 回だけの URL・アプリの中のブラウザ）。特商法の表記はアプリの画面', () => {
  const products = screens.find((s) => s.screen === 'bot.products');
  assert.ok(products);
  const s = parseScreen(CID, products);
  const stripe = s?.actions.find((a) => a.label.startsWith('Stripe'));
  assert.deepEqual(stripe?.open, { kind: 'web', path: `/in-app/ec/stripe?cid=${CID}` });
  const legal = s?.actions.find((a) => a.label.startsWith('特定商取引法'));
  assert.deepEqual(legal?.open, { kind: 'screen', screen: 'bot.ec_legal', params: {} });
});

test('声の試聴を作る：確かめの文（費用のこと）と、選ぶ声を聞いてから送る', () => {
  const voice = parseScreen(CID, screens.find((x) => x.screen === 'call.voice'));
  const make = voice?.actions.find((a) => a.label === '試聴を作る');
  assert.ok(make?.confirm && /費用/.test(make.confirm.text));
  assert.deepEqual(make?.input.map((f) => `${f.key}:${f.type}`), ['voice:select']);
  assert.equal(make?.call?.path, `/api/v1/companies/${CID}/app/call/voice/preview`);
});

type Call = { method: string; path: string; json?: Record<string, unknown> };
function setup(answer: (c: Call) => HttpResult) {
  const calls: Call[] = [];
  const request: LaruRequest = async (method, path, json) => { const c = { method, path, json }; calls.push(c); return answer(c); };
  return { data: createLaruData(request), calls };
}

test('記事の本文の AI：選んだ所の手直し（保存しない）。口・本文・答えの形', async () => {
  const ex = pairs.find((p) => /ai\/rewrite$/.test(p.request.path) && p.response.status === 200 && !p.response.body.sample);
  assert.ok(ex);
  const { data, calls } = setup(() => ({ status: 200, data: ex.response.body }));
  const r = await data.aiRewrite(CID, 'a1', ex.request.body.html, ex.request.body.instruction);
  assert.deepEqual(calls[0], { method: 'POST', path: `/api/v1/companies/${CID}/seo/articles/a1/ai/rewrite`, json: { html: ex.request.body.html, instruction: ex.request.body.instruction } });
  assert.ok(r.ok);
  assert.equal(r.value.html, ex.response.body.html);
  assert.equal(r.value.note, null);
  // 見本の記事：元の文のまま・note
  const sample = pairs.find((p) => /sample-a3\/ai\/rewrite$/.test(p.request.path));
  assert.ok(sample);
  const s = await setup(() => ({ status: 200, data: sample.response.body })).data.aiRewrite(CID, 'sample-a3', '<p>x</p>', 'やさしく');
  assert.ok(s.ok && /AI は使っていません/.test(s.value.note ?? ''));
});

test('記事の本文の AI：画像（https の URL と alt・保存しない）。断り（400 の欄・403・503）は文で返す', async () => {
  const ex = pairs.find((p) => /ai\/image$/.test(p.request.path) && p.response.status === 200 && !p.response.body.sample);
  assert.ok(ex);
  const { data, calls } = setup(() => ({ status: 200, data: ex.response.body }));
  const r = await data.aiImage(CID, 'a1', ex.request.body.prompt);
  assert.equal(calls[0].path, `/api/v1/companies/${CID}/seo/articles/a1/ai/image`);
  assert.deepEqual(calls[0].json, { prompt: ex.request.body.prompt });
  assert.ok(r.ok);
  assert.deepEqual(r.value, { url: ex.response.body.url, alt: ex.response.body.alt, note: null });
  // http の画像は使わない
  const bad = await setup(() => ({ status: 200, data: { url: 'http://example.com/a.jpg', alt: 'a' } })).data.aiImage(CID, 'a1', 'a');
  assert.equal(bad.ok, false);
  for (const status of [400, 403, 503]) {
    const err = pairs.find((p) => /ai\/(rewrite|image)$/.test(p.request.path) && p.response.status === status);
    assert.ok(err, String(status));
    const res = await setup(() => ({ status, data: err.response.body })).data.aiRewrite(CID, 'a1', '<p>x</p>', 'x');
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.message, err.response.body.error_description, `${status} の文`);
      if (status === 400) assert.deepEqual(res.fields, err.response.body.fields);
    }
  }
});

test('あなた宛てのメールが見られた知らせ（mail_viewed）：アプリは「あなたのメールが見られた記録」を開く', () => {
  assert.deepEqual(routeFromUrl('/laru/account/mail-access?cid=cmp_a'), { kind: 'laruScreen', screen: 'account.mail_access', params: {}, cid: 'cmp_a' });
  const ev = (R35.ship365 as Raw[]).find((x) => x.body?.type === 'mail_viewed');
  assert.equal(ev?.body.service, 'account');
});
