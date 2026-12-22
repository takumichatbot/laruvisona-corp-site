import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AI_NOTICE, AI_NOTICE_VERSION, aiAnswerKey, readAnswer, sendsToAi, writeAnswer } from '../mobile/src/ai-consent.ts';
import { hpScope, parseAction, parseBlock, pickTypes, setFileOrigins } from '../mobile/src/laru-screens.ts';
import { cloneData, hasOwn } from '../mobile/src/polyfill.ts';

// AI に送る内容の説明と同意（Apple の審査の決まり 5.1.2(i)）・ファイルの種類（動画を選べない）・古い iOS の穴うめ。2026-12-22
const CID = 'cmp_a';
setFileOrigins(['https://larubot.tokyo']);

test('説明：4 つのサービスそれぞれに、送る内容と送り先（会社の名前）がある', () => {
  assert.deepEqual(AI_NOTICE.map((n) => n.tab), ['call', 'chat', 'seo', 'hp']);
  for (const n of AI_NOTICE) { assert.ok(n.data.length > 5, n.tab); assert.match(n.to, /OpenAI|Google（Gemini）|Anthropic（Claude）/); }
  assert.match(AI_NOTICE.find((n) => n.tab === 'hp')!.to, /Anthropic/);
});

test('答え：この版の説明への答えだけを使う。まだ・前の版・読めないものは、もう一度聞く。アカウントごとに分ける', () => {
  const at = new Date('2026-12-22T03:00:00Z');
  assert.deepEqual(readAnswer(writeAnswer('yes', at)), { answer: 'yes', at: at.toISOString() });
  assert.deepEqual(readAnswer(writeAnswer('no', at))?.answer, 'no');
  for (const bad of [null, undefined, '', 'x', '{}', JSON.stringify({ v: AI_NOTICE_VERSION }), JSON.stringify({ v: '2026-01-01', answer: 'yes' }), JSON.stringify({ v: AI_NOTICE_VERSION, answer: 'maybe' })]) assert.equal(readAnswer(bad), null, String(bad));
  assert.equal(readAnswer(JSON.stringify({ v: AI_NOTICE_VERSION, answer: 'yes', at: 'x' }))?.at, null);
  assert.notEqual(aiAnswerKey('a'), aiAnswerKey('b'));
});

test('内容を AI の会社へ送る操作：印（ai）があれば従う。無ければ、口の道と名前で見分ける。設定の保存は、送る操作にしない', () => {
  const app = (tail: string) => `/api/v1/companies/${CID}/app/${tail}`;
  const yes: Array<[string, string, string]> = [
    ['POST', 'seo/articles', 'つくる'], ['POST', 'seo/articles/bulk', 'この 2 本をつくる'], ['POST', 'seo/articles/strategy', 'この構成で記事をつくる'], ['POST', 'seo/articles/a1/rewrite', 'AI で書き直す'],
    ['POST', 'seo/articles/sample-a3/internal-links', '内部リンクを AI で足す'], ['POST', 'seo/articles/a1/ai/image', ''], ['POST', 'seo/recon', '分析する'], ['PUT', 'seo/autopilot', '保存する'], ['POST', 'seo/keywords/mine', 'x'],
    ['POST', 'seo/performance/growth', '伸ばし方の提案を読む'], ['POST', 'bot/crm/cards/scan', '読み取る'], ['POST', 'bot/crm/contacts/1/mail/draft', '下書き'], ['POST', 'bot/crm/mail/1/draft', '下書き'], ['POST', 'bot/aio/check', 'しらべる（30 秒ほど）'],
    ['POST', 'call/voice/preview', '試聴を作る'], ['POST', 'bot/something/new', 'AI で要約する'],
  ];
  for (const [method, tail, label] of yes) assert.equal(sendsToAi({ method, path: app(tail), label }), true, `${method} ${tail}`);
  const no: Array<[string, string, string]> = [
    ['PUT', 'bot/design/agent', 'AI の動き方 保存する'], ['PUT', 'call/callbacks/ai-callback', 'AI の折り返し 保存する'], ['POST', 'seo/keywords/suggest', 'サジェストから足す'], ['POST', 'seo/articles/a1/unpublish', '下書きに戻す'],
    ['PUT', 'seo/articles/a1/meta', '保存する'], ['POST', 'bot/crm/cards', '登録する'], ['DELETE', 'seo/articles/a1', 'AI の記事を消す'], ['POST', 'bookings', '予約を入れる'], ['POST', 'seo/articles/a1/wordpress', 'WordPress へ送る'],
  ];
  for (const [method, tail, label] of no) assert.equal(sendsToAi({ method, path: app(tail), label }), false, `${method} ${tail}`);
  // 印は、道と名前より先
  assert.equal(sendsToAi({ method: 'POST', path: app('seo/articles'), label: 'つくる', flag: false }), false);
  assert.equal(sendsToAi({ method: 'PUT', path: app('bot/qa/1'), label: '保存する', flag: true }), true);
});

test('画面の記述：押せるもの・入力のまとまりに、AI の印が付く（HP の記述は、印のとおり）', () => {
  const act = parseAction(CID, { label: '読み取る', method: 'POST', path: `/api/v1/companies/${CID}/app/bot/crm/cards/scan` });
  assert.equal(act?.call?.ai, true);
  assert.equal('ai' in (parseAction(CID, { label: '消す', method: 'POST', path: `/api/v1/companies/${CID}/app/bot/qa/bulk-delete` })?.call ?? {}), false, 'ふつうの操作には、印の欄を作らない');
  const hp = hpScope(false);
  assert.equal(parseAction(hp, { label: 'リードスコア分析', method: 'POST', path: '/api/app/do/chatlogs.leads?site=s', ai: true })?.call?.ai, true);
  const form = parseBlock(hp, { type: 'form', id: 'ai', fields: [{ key: 'prompt', label: 'どう直したいか', type: 'textarea' }], submit: { label: '案を出してもらう', method: 'POST', path: '/api/app/do/edit.ai?site=s', ai: true } });
  assert.equal(form?.type === 'form' && form.submit?.ai, true);
  const save = parseBlock(hp, { type: 'form', id: 'x', fields: [{ key: 'name', label: '名前', type: 'text' }], submit: { label: '保存する', method: 'PUT', path: '/api/app/do/site.name?site=s' } });
  assert.equal(save?.type === 'form' && save.submit && 'ai' in save.submit, false);
});

test('larubot の例（23〜35 回目）：「AI」と書いてある実行の操作は、ひとつ残らず、同意を先に確かめる操作になる', () => {
  const dir = new URL('./fixtures/', import.meta.url);
  const seen = new Set<string>();
  const walk = (o: unknown, title: string) => {
    if (Array.isArray(o)) return o.forEach((x) => walk(x, title));
    if (!o || typeof o !== 'object') return;
    const x = o as Record<string, unknown>;
    if (typeof x.path === 'string' && x.path.includes('/app/') && typeof x.label === 'string') {
      const path = x.path.replaceAll('{cid}', CID).replaceAll('{id}', 'a1');
      const method = String(x.method ?? 'POST').toUpperCase();
      if (method === 'POST' && /AI/.test(`${title} ${x.label}`)) { seen.add(x.label); assert.equal(sendsToAi({ method, path, label: `${title} ${x.label}`, flag: x.ai }), true, `${x.label}：${path}`); }
    }
    for (const [k, v] of Object.entries(x)) walk(v, k === 'submit' && typeof x.title === 'string' ? x.title : '');
  };
  for (const f of fs.readdirSync(dir).filter((n) => n.startsWith('larubot-screens') && n.endsWith('.json'))) walk(JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')), '');
  assert.ok(seen.size >= 8, [...seen].join('・'));
});

test('ファイルの種類：いつも書く。動画と「何でも」は外す（iOS の「ビデオを撮る」は、マイクの許可の文が無いと落ちる）', () => {
  assert.equal(pickTypes(null, true), 'image/*');
  assert.match(pickTypes(null, false), /application\/pdf/);
  assert.doesNotMatch(pickTypes(null, false), /video|\*/);
  assert.equal(pickTypes('text/csv,text/plain', false), 'text/csv,text/plain');
  assert.equal(pickTypes('image/png, video/mp4, .mov, */*', false), 'image/png');
  assert.match(pickTypes('video/*', false), /application\/pdf/);
  assert.equal(pickTypes('*', true), 'image/*');
  // 部品は、必ずこの関数を通す
  const src = fs.readFileSync(new URL('../mobile/src/screens-form.ts', import.meta.url), 'utf8');
  assert.equal((src.match(/type: 'file', class/g) ?? []).length, (src.match(/accept: pickTypes\(/g) ?? []).length);
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.equal((main.match(/input\.type = 'file'/g) ?? []).length, (main.match(/input\.accept = 'image\/\*'/g) ?? []).length);
});

test('iOS 15.0〜15.3 の穴うめ：hasOwn・写し（サイトの中身の形）。main.ts のいちばん先に読む', () => {
  assert.equal(hasOwn({ a: 1 }, 'a'), true); assert.equal(hasOwn({}, 'toString'), false); assert.equal(hasOwn('x', 'length'), true);
  const pages = [{ id: 'p', blocks: [{ data: { items: ['a', 'b'], n: 1, ok: false, none: null, gone: undefined } }] }];
  const copy = cloneData(pages);
  assert.deepEqual(copy, structuredClone(pages));
  copy[0].blocks[0].data.items.push('c');
  assert.equal(pages[0].blocks[0].data.items.length, 2, '元は変わらない');
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.equal(/^import '([^']+)'/m.exec(main)?.[1], './polyfill');
});

test('iOS の許可の文：使い道のとおり（写真・カメラ・写真への保存）。マイク・動画の許可は求めない', () => {
  for (const f of ['Info.plist', 'Info-Debug.plist']) {
    const plist = fs.readFileSync(new URL(`../mobile/ios/App/App/${f}`, import.meta.url), 'utf8');
    const say = (key: string) => new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(plist)?.[1] ?? '';
    assert.match(say('NSCameraUsageDescription'), /チャットの返信.*名刺/);
    assert.match(say('NSPhotoLibraryUsageDescription'), /選んだ写真だけ/);
    assert.match(say('NSPhotoLibraryAddUsageDescription'), /写真に保存するとき/);
    assert.equal(say('NSMicrophoneUsageDescription'), '');
  }
});

test('プライバシーの一覧（PrivacyInfo.xcprivacy）：集める種類が並んでいて、追跡はしない（App Store Connect の「App のプライバシー」と同じにする）', () => {
  const x = fs.readFileSync(new URL('../mobile/ios/App/App/PrivacyInfo.xcprivacy', import.meta.url), 'utf8');
  const types = [...x.matchAll(/<string>NSPrivacyCollectedDataType(?!Purpose)([A-Za-z]+)<\/string>/g)].map((m) => m[1]);
  assert.deepEqual(types, ['Name', 'EmailAddress', 'PhoneNumber', 'PhotosorVideos', 'EmailsOrTextMessages', 'CustomerSupport', 'OtherUserContent', 'UserID', 'DeviceID', 'PurchaseHistory']);
  assert.match(x, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.equal((x.match(/<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>/g) ?? []).length, types.length);
});
