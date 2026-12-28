import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLaruData, parseArticle, parseArticleDetail, parseConversationDetail, parseReception, parseReceptionDetail, type LaruRequest } from '../mobile/src/laru-data.ts';
import { createLaruAuth, LaruAuthError, type HttpResult } from '../mobile/src/laru-auth-core.ts';
import { routeFromUrl } from '../mobile/src/routes.ts';

// アプリが larubot.tokyo から読む、電話・チャット・SEO の中身（2026-12-17）。
// 形は larubot.tokyo 側の 21 回目の返事（出荷 330）。その答えの例（審査用の会社の見本）は fixtures/larubot-app-data-examples-20261217.json
const EX = JSON.parse(fs.readFileSync(new URL('./fixtures/larubot-app-data-examples-20261217.json', import.meta.url), 'utf8')) as Record<string, { status: number; body: Record<string, unknown> }>;

type Call = { method: string; path: string; json?: Record<string, unknown> };
function setup(answer: (c: Call) => HttpResult | Promise<HttpResult>) {
  const calls: Call[] = [];
  const request: LaruRequest = async (method, path, json) => { const c = { method, path, json }; calls.push(c); return answer(c); };
  return { data: createLaruData(request), calls };
}
const ok = (data: Record<string, unknown>): HttpResult => ({ status: 200, data });

const RECEPTION = { id: 1234, at: '2026-12-17T04:52:00Z', caller_name: '田中 様', caller_number: '090-0000-0142', title: '外壁の塗り替えの見積もり', callback: true, handled: false, duration_sec: 95, extra: 'ignored' };

test('一覧：道とページ送り（limit の既定は 30・state・before）。答えの counts・items・next を読む', async () => {
  const { data, calls } = setup(() => ok({ cid: 'cmp a', counts: { today: 3, open: 2, weird: 'x', 'bad key!': 1 }, items: [RECEPTION, { no_id: true }, 'broken'], next: '1234' }));
  const r = await data.receptions('cmp a', { state: 'open', before: 'n 1' });
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].path, '/api/v1/companies/cmp%20a/call/receptions?limit=30&state=open&before=n+1');
  assert.ok(r.ok);
  assert.deepEqual(r.value.counts, { today: 3, open: 2 }, '数でないもの・変な名前は捨てる');
  assert.equal(r.value.next, '1234');
  assert.deepEqual(r.value.items, [{ id: '1234', at: '2026-12-17T04:52:00.000Z', callerName: '田中 様', callerNumber: '090-0000-0142', title: '外壁の塗り替えの見積もり', callback: true, handled: false, durationSec: 95,
    status: null, statusLabel: null, callbackLabel: null, handledBy: null, handledAt: null }], '形の違う行は捨てる。ID は文字として扱う');
  assert.equal(r.value.sample, false, '見本の印が無ければ、見本ではない');

  await data.conversations('cmp_a');
  assert.equal(calls[1].path, '/api/v1/companies/cmp_a/chat/conversations?limit=30&state=all');
  await data.articles('cmp_a', { status: 'draft', limit: 1 });
  assert.equal(calls[2].path, '/api/v1/companies/cmp_a/seo/articles?limit=1&status=draft');
});

test('断られたとき：口が無い（404）・見られない（403）・読めない、を分けて返す。larubot の文はそのまま出す', async () => {
  let next: HttpResult = { status: 404, data: null };
  const { data } = setup(() => next);
  // 一覧の 404・405・501：口がまだ無い
  for (const status of [404, 405, 501]) {
    next = { status, data: null };
    const r = await data.receptions('c');
    assert.ok(!r.ok && r.reason === 'unavailable', String(status));
  }
  // 中身の 404：その 1 件が無い（口が無いのではない）
  next = { status: 404, data: { error: 'not_found', error_description: 'この受付は見つかりませんでした。' } };
  const gone = await data.reception('c', '9');
  assert.ok(!gone.ok && gone.reason === 'error' && gone.message === 'この受付は見つかりませんでした。');
  next = { status: 404, data: null };
  const gone2 = await data.article('c', '9');
  assert.ok(!gone2.ok && gone2.reason === 'error' && gone2.message.includes('見つかりませんでした'));
  // 403：わけ（larubot の日本語の文）
  next = { status: 403, data: { error: 'no_contract', error_description: 'この会社は LARU CALL をご契約いただいていません。' } };
  const denied = await data.receptions('c');
  assert.ok(!denied.ok && denied.reason === 'denied' && denied.message === 'この会社は LARU CALL をご契約いただいていません。');
  next = { status: 403, data: null };
  const denied2 = await data.conversations('c');
  assert.ok(!denied2.ok && denied2.reason === 'denied' && denied2.message.length > 0, '文が無ければ、こちらの文');
  // 429・500・形の違う 200
  next = { status: 429, data: null };
  const busy = await data.articles('c');
  assert.ok(!busy.ok && busy.reason === 'error' && busy.message.includes('回数'));
  next = { status: 500, data: null };
  const down = await data.articles('c');
  assert.ok(!down.ok && down.reason === 'error' && !down.relogin);
  next = ok({ items: 'not-a-list' });
  const odd = await data.receptions('c');
  assert.ok(!odd.ok && odd.reason === 'error');
});

test('通信できない・ログインが終わっている：やり直せる失敗として返す（ログインが終わっていれば relogin）', async () => {
  const { data: offline } = setup(() => { throw new LaruAuthError('network'); });
  const a = await offline.receptions('c');
  assert.ok(!a.ok && a.reason === 'error' && !a.relogin && a.message.includes('通信'));
  const { data: out } = setup(() => { throw new LaruAuthError('login_required'); });
  const b = await out.conversations('c');
  assert.ok(!b.ok && b.reason === 'error' && b.relogin === true);
});

test('電話：受付票の中身（項目・まとめ・会話の記録）。対応済みは POST {handled}。答えは変えたあとの中身', async () => {
  const detail = { ...RECEPTION, summary: '見積もりのご依頼。', fields: [{ label: 'ご用件', value: '外壁の塗り替え' }, { label: '', value: 'x' }, { label: 'y' }, 'z'],
    transcript: [{ who: 'assistant', text: 'お電話ありがとうございます。' }, { who: 'caller', text: '見積もりをお願いします。' }, { who: 'unknown', text: 'はい' }, { who: 'ai' }],
    handled_by: null, handled_at: null, can_handle: true };
  const { data, calls } = setup((c) => (c.method === 'POST' ? ok({ ...detail, handled: true, handled_by: '見本 太郎', handled_at: '2026-12-17T05:00:00Z' }) : ok(detail)));
  const r = await data.reception('c', 'a/b');
  assert.equal(calls[0].path, '/api/v1/companies/c/call/receptions/a%2Fb');
  assert.ok(r.ok);
  assert.deepEqual(r.value.fields, [{ label: 'ご用件', value: '外壁の塗り替え' }], '見出しか中身の無い項目は出さない');
  assert.deepEqual(r.value.transcript, [{ who: 'ai', text: 'お電話ありがとうございます。' }, { who: 'caller', text: '見積もりをお願いします。' }, { who: 'caller', text: 'はい' }]);
  assert.equal(r.value.canHandle, true);
  const done = await data.setHandled('c', '1234', true);
  assert.deepEqual(calls[1], { method: 'POST', path: '/api/v1/companies/c/call/receptions/1234/handled', json: { handled: true } });
  assert.ok(done.ok && done.value.handled && done.value.handledBy === '見本 太郎' && done.value.handledAt === '2026-12-17T05:00:00.000Z');
  // 会話の記録を出さない会社：null（空の一覧も null）
  assert.equal(parseReceptionDetail({ ...detail, transcript: null })?.transcript, null);
  assert.equal(parseReceptionDetail({ ...detail, transcript: [] })?.transcript, null);
  // 見せない名前・番号は null。無い項目は、無いものとして扱う
  assert.deepEqual(parseReception({ id: 'x' }), { id: 'x', at: null, callerName: null, callerNumber: null, title: null, callback: false, handled: false, durationSec: null,
    status: null, statusLabel: null, callbackLabel: null, handledBy: null, handledAt: null });
  assert.equal(parseReception({ id: 'c_' + 'a'.repeat(138) })?.id.length, 140, '長い ID（チャットは 140 文字ほど）を切らない');
  assert.equal(parseReception({ id: 'x', status: 'TAKEN', status_label: '対応中' })?.status, 'taken');
  assert.equal(parseReception({ id: 'x', status: 'archived' })?.status, null, '知らない状態は null（handled・callback から見る）');
  assert.equal(parseReception({ at: '2026-12-17T04:52:00Z' }), null, 'ID の無い行は出さない');
  assert.equal(parseReception({ id: 'x', at: 'いつか' })?.at, null, '読めない時刻は null');
});

test('チャット：会話の中身と返信（返信は can_reply の会話だけ・POST {text}）', async () => {
  const conv = { id: 'c_1', at: '2026-12-17T05:10:00Z', started_at: '2026-12-17T05:02:00Z', channel: 'web', visitor_name: null, preview: '土曜日に見学はできますか？', open: true, unread: true,
    messages: [{ who: 'visitor', text: '土曜日に見学はできますか？', at: '2026-12-17T05:10:00Z' }, { who: 'bot', text: 'はい。', at: 'x' }, { who: 'operator', text: '担当です。' }, { text: '' }], can_reply: true };
  const { data, calls } = setup(() => ok(conv));
  const r = await data.conversation('c', 'c_1');
  assert.ok(r.ok);
  assert.equal(r.value.open, true);
  assert.equal(r.value.canReply, true);
  assert.deepEqual(r.value.messages.map((m) => [m.who, m.text, m.at]), [['visitor', '土曜日に見学はできますか？', '2026-12-17T05:10:00.000Z'], ['ai', 'はい。', null], ['staff', '担当です。', null]]);
  // 担当者の表示名（by）と、larubot に預かっている画像（https の URL だけ）
  const withImage = parseConversationDetail({ ...conv, messages: [{ who: 'staff', text: '担当です。', by: '見本の担当' }, { who: 'visitor', text: '[画像が送信されました]', image: 'https://larubot.tokyo/files/x.png' }, { who: 'visitor', text: '[画像が送信されました]', image: 'http://example.jp/x.png' }] });
  assert.deepEqual(withImage?.messages.map((m) => [m.by, m.image]), [['見本の担当', null], [null, 'https://larubot.tokyo/files/x.png'], [null, null]]);
  await data.reply('c', 'c_1', 'ありがとうございます。');
  assert.deepEqual(calls[1], { method: 'POST', path: '/api/v1/companies/c/chat/conversations/c_1/messages', json: { text: 'ありがとうございます。' } });
  assert.equal(parseConversationDetail({ ...conv, can_reply: 'yes' })?.canReply, false, 'true のときだけ');
});

test('チャット：返信に画像を付ける（ホームページのチャットの会話だけ・uploads の file_id を file_id で送る）・画像だけの発言も残す', async () => {
  const conv = { id: 'c_2', at: '2026-12-18T05:10:00Z', channel: 'web', open: true, can_reply: true,
    messages: [{ who: 'visitor', text: '', image: 'https://larubot.tokyo/files/y.png' }, { who: 'visitor', text: '' }, { who: 'staff', text: '写真です。', image: 'https://larubot.tokyo/files/z.png' }] };
  const d = parseConversationDetail(conv);
  assert.equal(d?.canSendImage, true, 'ホームページのチャット（web）の会話は画像を送れる');
  assert.deepEqual(d?.messages.map((m) => [m.who, m.text, m.image]), [['visitor', '', 'https://larubot.tokyo/files/y.png'], ['staff', '写真です。', 'https://larubot.tokyo/files/z.png']], '画像だけの発言は残し、文も画像も無い発言は捨てる');
  assert.equal(parseConversationDetail({ ...conv, channel: 'line' })?.canSendImage, false, 'LINE などの会話は送れない（larubot は 400）');
  assert.equal(parseConversationDetail({ ...conv, channel: undefined })?.canSendImage, false, '分からない会話は出さない');
  const { data, calls } = setup(() => ok(conv));
  await data.reply('c', 'c_2', '現場の写真です。', 'abc123', 'file_42');
  assert.deepEqual(calls[0], { method: 'POST', path: '/api/v1/companies/c/chat/conversations/c_2/messages', json: { text: '現場の写真です。', client_id: 'abc123', file_id: 'file_42' } });
  await data.reply('c', 'c_2', '', 'abc124', 'file_43');
  assert.deepEqual(calls[1].json, { text: '', client_id: 'abc124', file_id: 'file_43' }, '画像だけ（文は空）');
  await data.reply('c', 'c_2', '文だけ', 'abc125', null);
  assert.deepEqual(calls[2].json, { text: '文だけ', client_id: 'abc125' }, '画像が無ければ file_id を送らない');
});

test('チャット：会話を開いたら既読にする（POST …/read。答えは {"unread": 0}）。口がまだ無い会社では、止めずに「無い」と分かる', async () => {
  const seen = setup(() => ok({ unread: 0 }));
  const r = await seen.data.markRead('c', 'c 1');
  assert.deepEqual(seen.calls[0], { method: 'POST', path: '/api/v1/companies/c/chat/conversations/c%201/read', json: {} });
  assert.ok(r.ok);
  assert.equal(r.value.unread, 0);
  const odd = await setup(() => ok({ unread: '3' })).data.markRead('c', 'c_1');
  assert.ok(odd.ok && odd.value.unread === 0, '数でない値は 0 として読む');
  const none = await setup(() => ({ status: 404, data: { error: 'not_found' } })).data.markRead('c', 'c_1');
  assert.equal(none.ok, false);
  if (!none.ok) assert.equal(none.reason, 'unavailable');
});

test('SEO：記事の状態は 3 つに寄せる。公開ページは https だけ。本文はそのまま渡す（画面が、決めた要素だけに作り直す）', async () => {
  assert.equal(parseArticle({ id: 1, title: '題', status: 'wp_synced' })?.status, 'published');
  assert.equal(parseArticle({ id: 1, title: '題', status: 'SCHEDULED' })?.status, 'scheduled');
  assert.equal(parseArticle({ id: 1, title: '題', status: '審査中' })?.status, 'draft', '知らない状態は下書き');
  assert.equal(parseArticle({ id: 1, status: 'draft' }), null, '題の無い記事は出さない');
  assert.equal(parseArticle({ id: 1, title: '題', url: 'javascript:alert(1)' })?.url, null);
  assert.equal(parseArticle({ id: 1, title: '題', url: 'http://example.jp/a' })?.url, null);
  assert.equal(parseArticle({ id: 1, title: '題', url: 'https://example.jp/a' })?.url, 'https://example.jp/a');
  const d = parseArticleDetail({ id: 'a1', title: '題', status: 'draft', meta_description: '説明', body_html: '<p>本文</p><script>x()</script>', can_publish: true });
  assert.ok(d && d.description === '説明' && d.bodyHtml.includes('<script>') && d.canPublish === true);
  const { data, calls } = setup(() => ok({ id: 'a1', title: '題', status: 'published', url: 'https://example.jp/a' }));
  const r = await data.publish('c', 'a1');
  assert.deepEqual(calls[0], { method: 'POST', path: '/api/v1/companies/c/seo/articles/a1/publish', json: {} });
  assert.ok(r.ok && r.value.status === 'published');
});

test('larubot の 21 回目の返事の答えの例（出荷 330・審査用の会社の見本）を、そのまま読める', async () => {
  const serve = (key: string) => setup(() => ({ status: EX[key].status, data: EX[key].body })).data;
  // 電話：一覧（番号はマスクした形・状態は open／taken／done／none）
  const a = await serve('A1_call_receptions').receptions('c');
  assert.ok(a.ok && a.value.sample === true && a.value.next === null);
  assert.deepEqual(a.value.counts, { open: 2, today: 2 });
  assert.deepEqual(a.value.items.map((x) => [x.id, x.status, x.handled, x.callback, x.callerNumber]),
    [['sample-1', 'open', false, true, '090-****-0001'], ['sample-2', 'none', true, false, '080-****-0002'], ['sample-3', 'open', false, true, '03-****-0003'], ['sample-4', 'done', true, false, '070-****-0004']]);
  assert.equal(a.value.items[2].callerName, null);
  assert.deepEqual([a.value.items[3].handledBy, a.value.items[3].statusLabel, a.value.items[0].callbackLabel], ['見本の担当者', '完了', '折り返し希望']);
  const ao = await serve('A1b_call_receptions_open').receptions('c', { state: 'open' });
  assert.ok(ao.ok && ao.value.items.length === 2 && ao.value.items.every((x) => !x.handled));
  // 電話：中身（受付票の項目・まとめ・会話の記録。見本は折り返し先の番号が無い）
  const d = await serve('A2_call_reception_sample-1').reception('c', 'sample-1');
  assert.ok(d.ok && d.value.sample && d.value.canHandle && d.value.callbackNumber === null);
  assert.deepEqual(d.value.fields.map((f) => f.label), ['ご用件', '折り返しのご希望', '折り返し先', '誰から']);
  assert.deepEqual(d.value.transcript?.map((m) => m.who), ['ai', 'caller', 'ai', 'caller']);
  assert.ok(d.value.summary.startsWith('見本 太郎 様からのお電話です。'));
  const d2 = await serve('A2b_call_reception_sample-2').reception('c', 'sample-2');
  assert.ok(d2.ok && d2.value.status === 'none' && d2.value.handled && !d2.value.canHandle && d2.value.statusLabel === '対応不要');
  // 「対応不要」を未対応に戻せるか（can_reopen。39 回目の 2 章）。欄が無い・true でないときは、戻せない扱い
  assert.equal(d2.value.canReopen, false);
  assert.deepEqual([true, false, 'true', undefined].map((v) => parseReceptionDetail({ id: '1', status: 'none', handled: true, can_reopen: v })?.canReopen), [true, false, false, false]);
  const main39 = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(main39, /d\.status === 'none' \? d\.canReopen : d\.canHandle/);
  // 電話：対応済みにする・戻す・できない受付（409）
  const h1 = await serve('A3_call_reception_handled_true').setHandled('c', 'sample-1', true);
  assert.ok(h1.ok && h1.value.handled && h1.value.status === 'done' && h1.value.handledBy === '見本の担当者' && h1.value.handledAt === '2026-12-16T17:50:25.000Z');
  const h2 = await serve('A3b_call_reception_handled_false').setHandled('c', 'sample-1', false);
  assert.ok(h2.ok && !h2.value.handled && h2.value.status === 'open' && h2.value.handledAt === null);
  const h3 = await serve('A3c_call_reception_handled_conflict').setHandled('c', 'sample-2', true);
  assert.ok(!h3.ok && h3.reason === 'error' && h3.message === 'この受付は、対応の記録が要らない受付です。');
  // チャット
  const b = await serve('B1_chat_conversations').conversations('c');
  assert.ok(b.ok && b.value.sample);
  assert.deepEqual(b.value.counts, { open: 1, today: 2 });
  assert.deepEqual(b.value.items.map((x) => [x.id, x.open, x.unread, x.channel, x.visitorName, x.preview]),
    [['sample-c1', true, true, 'web', null, '土曜日に見学はできますか？'], ['sample-c2', false, false, 'web', '見本 花子', '料金を教えてください'], ['sample-c3', false, false, 'line', null, '駐車場はありますか'], ['sample-c4', false, false, 'web', null, '予約の変更をしたいです']]);
  const bo = await serve('B1b_chat_conversations_open').conversations('c', { state: 'open' });
  assert.ok(bo.ok && bo.value.items.length === 1 && bo.value.items[0].open);
  const c1 = await serve('B2_chat_conversation_sample-c1').conversation('c', 'sample-c1');
  assert.ok(c1.ok && c1.value.sample && !c1.value.canReply && c1.value.open);
  assert.deepEqual(c1.value.messages.map((m) => m.who), ['visitor', 'ai', 'visitor', 'ai']);
  const c4 = await serve('B2b_chat_conversation_sample-c4').conversation('c', 'sample-c4');
  assert.ok(c4.ok && c4.value.messages.filter((m) => m.who === 'staff').length === 2 && c4.value.messages.every((m) => m.at && m.image === null));
  // SEO（公開の予定は無い・公開した時刻は無い・見本は公開先の URL が無い）
  const s = await serve('C1_seo_articles').articles('c');
  assert.ok(s.ok && s.value.sample);
  assert.deepEqual(s.value.counts, { draft: 2, published: 2, scheduled: 0, this_month: 4 });
  assert.deepEqual(s.value.items.map((x) => [x.id, x.status, x.publishedAt, x.scheduledAt, x.url]),
    [['sample-a1', 'published', null, null, null], ['sample-a2', 'published', null, null, null], ['sample-a3', 'draft', null, null, null], ['sample-a4', 'draft', null, null, null]]);
  assert.ok(s.value.items.every((x) => x.createdAt && x.updatedAt && x.keyword));
  const s1 = await serve('C1b_seo_articles_limit1').articles('c', { limit: 1 });
  assert.ok(s1.ok && s1.value.counts.published === 2 && s1.value.items.length === 4, '見本は limit を見ない（ホームは counts だけを使う）');
  const sp = await serve('C1c_seo_articles_published').articles('c', { status: 'published' });
  assert.ok(sp.ok && sp.value.items.every((x) => x.status === 'published'));
  const a1 = await serve('C2_seo_article_sample-a1').article('c', 'sample-a1');
  assert.ok(a1.ok && a1.value.sample && !a1.value.canPublish && a1.value.bodyHtml.includes('<h2>塗り替えの目安</h2>') && a1.value.description.startsWith('外壁の塗り替えの時期'));
  const a3 = await serve('C2b_seo_article_sample-a3').article('c', 'sample-a3');
  assert.ok(a3.ok && a3.value.status === 'draft' && a3.value.url === null);
  // エラー（error_description は日本語。そのまま出す）
  const e1 = await serve('E1_error_not_found').reception('c', 'sample-9');
  assert.ok(!e1.ok && e1.reason === 'error' && e1.message === 'その受付はありません。');
  const e2 = await serve('E2_error_invalid_request').conversations('c');
  assert.ok(!e2.ok && e2.reason === 'error' && e2.message === 'state は all・open のどれかで指定してください。');
  const e3 = await serve('E3_error_invalid_token').receptions('c');
  assert.ok(!e3.ok && e3.reason === 'error' && !e3.relogin);
});

// laruAuth.request：その人の札で larubot の口を呼ぶ。401 なら 1 回だけ札を更新して呼び直す
const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function authSetup() {
  const store = new Map<string, string>();
  let n = 0;
  let current = '';
  let reject = 0;                 // 口が 401 を返す回数
  let refreshOk = true;
  const seen: Array<{ path: string; bearer?: string }> = [];
  const tokens = () => { n++; current = `rt-${n}`; const iat = Math.floor(Date.now() / 1000); return { access_token: `${b64u({ alg: 'ES256' })}.${b64u({ sub: 's', email: 'a@example.com', email_verified: true, cid: 'cmp_a', perm: 'admin', iat, exp: iat + 900 })}.sig-${n}`, refresh_token: current, expires_in: 900 }; };
  const auth = createLaruAuth({
    store: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); }, remove: async (k) => { store.delete(k); } },
    http: async (_method, path, o = {}) => {
      seen.push({ path, bearer: o.bearer });
      if (path === '/api/app/v1/auth/login') return { status: 200, data: { authorization_code: 'code' } };
      if (path === '/oauth/token' && o.form?.grant_type === 'authorization_code') return { status: 200, data: tokens() };
      if (path === '/oauth/token') return refreshOk && o.form?.refresh_token === current ? { status: 200, data: tokens() } : { status: 400, data: { error: 'invalid_grant' } };
      if (reject > 0) { reject--; return { status: 401, data: { error: 'invalid_token' } }; }
      return { status: 200, data: { items: [], next: null } };
    },
  });
  return { auth, seen, set: (o: { reject?: number; refreshOk?: boolean }) => { if (o.reject !== undefined) reject = o.reject; if (o.refreshOk !== undefined) refreshOk = o.refreshOk; } };
}

test('larubot の口を呼ぶ：401 なら 1 回だけ札を更新して呼び直す。更新できなければ「もう一度ログイン」', async () => {
  const { auth, seen, set } = authSetup();
  await auth.signIn('a@example.com', 'pw');
  const data = createLaruData((m, p, j) => auth.request(m, p, j));
  const first = await data.receptions('cmp_a');
  assert.ok(first.ok);
  // 1 回目が 401：札を更新して、新しい札で呼び直す
  set({ reject: 1 });
  const before = seen.length;
  const again = await data.receptions('cmp_a');
  assert.ok(again.ok);
  const mine = seen.slice(before).filter((c) => c.path.includes('/call/receptions'));
  assert.equal(mine.length, 2);
  assert.notEqual(mine[0].bearer, mine[1].bearer, '呼び直しは新しい札で');
  // 更新しても 401：そのまま失敗として返す（くり返さない）
  set({ reject: 2 });
  const b2 = seen.length;
  const still = await data.receptions('cmp_a');
  assert.ok(!still.ok && still.reason === 'error' && !still.relogin);
  assert.equal(seen.slice(b2).filter((c) => c.path.includes('/call/receptions')).length, 2);
  // 更新が断られた（取り消し・期限切れ）：ログインの画面へ戻す合図
  set({ reject: 1, refreshOk: false });
  const out = await data.receptions('cmp_a');
  assert.ok(!out.ok && out.relogin === true);
  assert.equal(await auth.account(), null, '端末のログインは消えている');
});

test('/in-app/ の画面をログインし直さずに開く URL：もらえたらその URL、口が無い・断られた・通信できないときは null', async () => {
  const store = new Map<string, string>();
  let answer: HttpResult | 'throw' = { status: 404, data: null };
  const posts: Array<{ path: string; json?: Record<string, unknown>; bearer?: string }> = [];
  const auth = createLaruAuth({
    store: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); }, remove: async (k) => { store.delete(k); } },
    http: async (_method, path, o = {}) => {
      if (path === '/api/app/v1/auth/login') return { status: 200, data: { authorization_code: 'code' } };
      if (path === '/oauth/token') { const iat = Math.floor(Date.now() / 1000); return { status: 200, data: { access_token: `${b64u({ alg: 'ES256' })}.${b64u({ sub: 's', cid: 'cmp_a', perm: 'admin', iat, exp: iat + 900 })}.sig`, refresh_token: 'rt', expires_in: 900 } }; }
      posts.push({ path, json: o.json, bearer: o.bearer });
      if (answer === 'throw') throw new LaruAuthError('network');
      return answer;
    },
  });
  await auth.signIn('a@example.com', 'pw');
  assert.equal(await auth.webSession('/in-app/call/setup?cid=cmp_a'), null, '口がまだ無い（404）');
  assert.deepEqual(posts[0].json, { path: '/in-app/call/setup?cid=cmp_a' });
  assert.equal(posts[0].path, '/api/app/v1/web-session');
  assert.ok(posts[0].bearer, 'その人の札で呼ぶ');
  answer = { status: 200, data: { url: 'https://larubot.tokyo/in-app/handoff?ticket=abc', expires_in: 60 } };
  assert.equal(await auth.webSession('/in-app/call/setup?cid=cmp_a'), 'https://larubot.tokyo/in-app/handoff?ticket=abc');
  answer = { status: 200, data: { url: 123 } };
  assert.equal(await auth.webSession('/in-app/call/setup?cid=cmp_a'), null, '形の違う答え');
  answer = { status: 403, data: { error: 'forbidden' } };
  assert.equal(await auth.webSession('/in-app/call/setup?cid=cmp_a'), null);
  answer = 'throw';
  assert.equal(await auth.webSession('/in-app/call/setup?cid=cmp_a'), null, '通信できないときも、ふつうの URL を開けるように null');
  // plans の答えの例（21 回目の返事）：審査用の会社の印・LARUbot の無料は「使っている」・電話と SEO は契約なし
  answer = { status: 200, data: EX.P_plans.body };
  const sv = await auth.companyPlans('cmp_a');
  assert.equal(sv.sample_company, true);
  assert.deepEqual([sv.bot?.plan, sv.bot?.source, sv.call?.plan, sv.call?.source, sv.seo?.plan, sv.seo?.source], ['free', 'free', null, null, null, null]);
  answer = { status: 200, data: { cid: 'cmp_a', services: { bot: { plan: 'free', source: 'free' } } } };
  assert.equal((await auth.companyPlans('cmp_a')).sample_company, false, '印が無ければ、ふつうの会社');
});

test('知らせから開く先：LARU のタブ（電話・チャット・HP・SEO）だけを受ける', () => {
  assert.deepEqual(routeFromUrl('/laru/call'), { kind: 'tab', tab: 'call', cid: null });
  assert.deepEqual(routeFromUrl('/laru/chat'), { kind: 'tab', tab: 'chat', cid: null });
  assert.deepEqual(routeFromUrl('/laru/seo'), { kind: 'tab', tab: 'seo', cid: null });
  assert.deepEqual(routeFromUrl('/laru/hp'), { kind: 'tab', tab: 'hp', cid: null });
  for (const u of ['/laru/home', '/laru/call/1234', '/laru/', '/laru/call/../admin', 'https://larubot.tokyo/laru/call', '//evil.example/laru/call']) {
    assert.deepEqual(routeFromUrl(u), { kind: 'home' }, u);
  }
});

test('知らせから開く先：HP の予約・注文の知らせは、その画面（サイトの ID がある形だけ）', () => {
  const site = '11111111-1111-4111-8111-aaaaaaaaaaaa';
  assert.deepEqual(routeFromUrl(`/laruHP/booking?siteId=${site}`), { kind: 'hpScreen', screen: 'hp.booking', siteId: site });
  assert.deepEqual(routeFromUrl(`/laruHP/booking/schedule?siteId=${site}`), { kind: 'hpScreen', screen: 'hp.booking', siteId: site });
  assert.deepEqual(routeFromUrl(`/laruHP/orders?siteId=${site}`), { kind: 'hpScreen', screen: 'hp.orders', siteId: site });
  assert.deepEqual(routeFromUrl(`/laruHP/analytics?siteId=${site}`), { kind: 'hpScreen', screen: 'hp.analytics', siteId: site });
  assert.deepEqual(routeFromUrl(`/laruHP/heatmap?siteId=${site}`), { kind: 'hpScreen', screen: 'hp.heatmap', siteId: site });
  for (const u of ['/laruHP/orders', '/laruHP/orders?siteId=id-sample', '/laruHP/booking?siteId=../x', 'https://evil.example/laruHP/orders?siteId=' + site]) {
    assert.deepEqual(routeFromUrl(u), { kind: 'home' }, u);
  }
});
