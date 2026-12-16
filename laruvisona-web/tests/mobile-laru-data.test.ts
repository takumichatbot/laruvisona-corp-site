import test from 'node:test';
import assert from 'node:assert/strict';
import { createLaruData, parseArticle, parseArticleDetail, parseConversationDetail, parseReception, parseReceptionDetail, type LaruRequest } from '../mobile/src/laru-data.ts';
import { createLaruAuth, LaruAuthError, type HttpResult } from '../mobile/src/laru-auth-core.ts';
import { routeFromUrl } from '../mobile/src/routes.ts';

// アプリが larubot.tokyo から読む、電話・チャット・SEO の中身（2026-12-17）。
// 答えは見本（形は「LARU HP 側から larubot.tokyo 側へのお願い（2026-12-17）」の案）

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
  assert.deepEqual(r.value.items, [{ id: '1234', at: '2026-12-17T04:52:00.000Z', callerName: '田中 様', callerNumber: '090-0000-0142', title: '外壁の塗り替えの見積もり', callback: true, handled: false, durationSec: 95 }], '形の違う行は捨てる。ID は文字として扱う');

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
  assert.deepEqual(parseReception({ id: 'x' }), { id: 'x', at: null, callerName: null, callerNumber: null, title: null, callback: false, handled: false, durationSec: null });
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
  await data.reply('c', 'c_1', 'ありがとうございます。');
  assert.deepEqual(calls[1], { method: 'POST', path: '/api/v1/companies/c/chat/conversations/c_1/messages', json: { text: 'ありがとうございます。' } });
  assert.equal(parseConversationDetail({ ...conv, can_reply: 'yes' })?.canReply, false, 'true のときだけ');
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
});

test('知らせから開く先：LARU のタブ（電話・チャット・HP・SEO）だけを受ける', () => {
  assert.deepEqual(routeFromUrl('/laru/call'), { kind: 'tab', tab: 'call' });
  assert.deepEqual(routeFromUrl('/laru/chat'), { kind: 'tab', tab: 'chat' });
  assert.deepEqual(routeFromUrl('/laru/seo'), { kind: 'tab', tab: 'seo' });
  assert.deepEqual(routeFromUrl('/laru/hp'), { kind: 'tab', tab: 'hp' });
  for (const u of ['/laru/home', '/laru/call/1234', '/laru/', '/laru/call/../admin', 'https://larubot.tokyo/laru/call', '//evil.example/laru/call']) {
    assert.deepEqual(routeFromUrl(u), { kind: 'home' }, u);
  }
});
