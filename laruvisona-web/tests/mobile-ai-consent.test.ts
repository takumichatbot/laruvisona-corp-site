import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AI_NOTICE, AI_NOTICE_VERSION, aiAnswerKey, opensAiPage, readAnswer, writeAnswer } from '../mobile/src/ai-consent.ts';
import { hpScope, initialValues, parseAction, parseBlock, pickTypes, setFileOrigins, startsAi, type Values } from '../mobile/src/laru-screens.ts';
import { at, cloneData, hasOwn } from '../mobile/src/polyfill.ts';
import { tooNew } from '../mobile/scripts/old-phones.mjs';

// AI に送る内容の説明と同意（Apple の審査の決まり 5.1.2(i)）・ファイルの種類（動画を選べない）・古い iOS の穴うめ。2026-12-22
const CID = 'cmp_a';
setFileOrigins(['https://larubot.tokyo']);

test('説明：4 つのサービスそれぞれに、送る内容と送り先（会社の名前）がある。中身は、larubot の 38 回目の 1-1 の表・ポリシーと同じ', () => {
  assert.deepEqual(AI_NOTICE.map((n) => n.tab), ['call', 'chat', 'seo', 'hp']);
  for (const n of AI_NOTICE) { assert.ok(n.data.length > 5, n.tab); assert.match(n.to, /OpenAI|Google（Gemini）|Anthropic（Claude）/); }
  assert.match(AI_NOTICE.find((n) => n.tab === 'hp')!.to, /Anthropic/);
  const of = (tab: string) => AI_NOTICE.find((n) => n.tab === tab)!.data;
  for (const part of ['通話の音声と文字', '留守番電話の音声', '電話番号', '会社の情報', 'お伝えすること']) assert.ok(of('call').includes(part), part);
  for (const part of ['会話と画像', '商品', '名刺の写真', 'メールの内容', 'お客さま・案件の情報', '会社の情報']) assert.ok(of('chat').includes(part), part);
  for (const part of ['キーワード', '記事の文', 'サイトの URL', 'お客さまが書いた質問']) assert.ok(of('seo').includes(part), part);
  // 送る内容を変えたら、版も変える（前の説明への答えは使わず、もう一度聞く）
  assert.notEqual(AI_NOTICE_VERSION, '2026-12-22');
});

test('答え：この版の説明への答えだけを使う。まだ・前の版・読めないものは、もう一度聞く。アカウントごとに分ける', () => {
  const at = new Date('2026-12-22T03:00:00Z');
  assert.deepEqual(readAnswer(writeAnswer('yes', at)), { answer: 'yes', at: at.toISOString() });
  assert.deepEqual(readAnswer(writeAnswer('no', at))?.answer, 'no');
  for (const bad of [null, undefined, '', 'x', '{}', JSON.stringify({ v: AI_NOTICE_VERSION }), JSON.stringify({ v: '2026-01-01', answer: 'yes' }), JSON.stringify({ v: AI_NOTICE_VERSION, answer: 'maybe' })]) assert.equal(readAnswer(bad), null, String(bad));
  assert.equal(readAnswer(JSON.stringify({ v: AI_NOTICE_VERSION, answer: 'yes', at: 'x' }))?.at, null);
  assert.notEqual(aiAnswerKey('a'), aiAnswerKey('b'));
});

test('画面の記述：AI の会社へ送る操作は、印（ai: true）のとおり。無い・false は送らない（口の道や名前では見分けない）', () => {
  const path = `/api/v1/companies/${CID}/app/bot/qa/1`;
  const act = (o: Record<string, unknown>) => parseAction(CID, { label: '保存する', method: 'PUT', path, ...o })?.call;
  assert.equal(act({ ai: true })?.ai, true);
  for (const o of [{}, { ai: false }, { ai: 'true' }, { ai: 1 }]) assert.equal('ai' in (act(o) ?? {}), false, JSON.stringify(o));
  assert.equal('ai' in (parseAction(CID, { label: 'AI で並べ替える', method: 'POST', path })?.call ?? {}), false, '名前に「AI」とあっても、印が無ければ送らない操作');
  const hp = hpScope(false);
  assert.equal(parseAction(hp, { label: 'リードスコア分析', method: 'POST', path: '/api/app/do/chatlogs.leads?site=s', ai: true })?.call?.ai, true);
  const form = (submit: Record<string, unknown>) => parseBlock(hp, { type: 'form', id: 'x', title: 'AI の設定', fields: [{ key: 'name', label: '名前', type: 'text' }], submit: { label: '保存する', method: 'PUT', path: '/api/app/do/site.name?site=s', ...submit } });
  const on = form({ ai: true }), off = form({});
  assert.equal(on?.type === 'form' && on.submit?.ai, true);
  assert.equal(off?.type === 'form' && !!off.submit && 'ai' in off.submit, false);
});

test('HP のサーバーの記述：AI の会社へ送る操作には、どれも印が付いている（印だけで見分けるので、付け忘れると聞かずに送ってしまう）', () => {
  // HP の画面が、AI のサーバーの口（/api/ai/*）を呼ぶ操作の名前。増やしたら、ここと画面の印の両方に足す
  const dir = new URL('../lib/app-screens/hp/', import.meta.url);
  if (!fs.existsSync(dir)) return;               // サーバーの側の枝に無い置き方のときは、確かめない
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    for (const line of fs.readFileSync(new URL(f, dir), 'utf8').split('\n')) {
      const acts = line.replace(/\{ key: '[^{}]*\}/g, '');   // 入れる欄の名前（「AI の書いた記事」を貼る欄など）は、押す所ではない
      if (/method: 'POST'/.test(acts) && /label: '[^']*AI/.test(acts)) assert.match(acts, /ai: true/, `${f}：${line.trim().slice(0, 120)}`);
    }
  }
});

test('AI へ送り始める欄（切り替え）：オンにする保存の前に聞く。もともとオン・オフにする・出していない欄では聞かない。新しく作るときは、オンなら聞く', () => {
  const block = parseBlock(CID, { type: 'form', id: 'a', submit: { label: '保存する', method: 'PUT', path: `/api/v1/companies/${CID}/app/bot/crm/automation/1` },
    fields: [
      { key: 'name', label: '名前', type: 'text', value: 'x' },
      { key: 'use_ai', label: 'AI が書く', type: 'toggle', value: false, ai: true },
      { key: 'plain', label: 'ふつうの切り替え', type: 'toggle', value: false },
      { key: 'more', label: 'くわしく', type: 'group', fields: [{ key: 'ai_call', label: 'AI の電話', type: 'toggle', value: true, ai: true, show_if: { key: 'mode', in: ['on'] } }, { key: 'mode', label: '動き', type: 'select', value: 'off', options: [{ value: 'on', label: 'する' }, { value: 'off', label: 'しない' }] }] },
      { key: 'rows', label: '手順', type: 'repeat', fields: [{ key: 'ai', label: 'AI が書く', type: 'toggle', ai: true }], value: [{ id: 7, ai: true }, { id: 8, ai: false }] },
    ] });
  assert.ok(block?.type === 'form');
  const fields = block.fields;
  const was = initialValues(fields);
  const now = (edit: (v: Values) => void) => { const v = initialValues(fields); edit(v); return v; };
  assert.equal(startsAi(fields, now(() => undefined), was), false, '変えていない');
  assert.equal(startsAi(fields, now((v) => { v.use_ai = true; }), was), true, 'オンにした');
  assert.equal(startsAi(fields, now((v) => { v.plain = true; }), was), false, '印の無い切り替え');
  assert.equal(startsAi(fields, now((v) => { (v.more as Values).mode = 'on'; }), was), false, 'もともとオンの欄が出てきただけ');
  assert.equal(startsAi(fields, now((v) => { (v.rows as Values[])[1].ai = true; }), was), true, '行の中の欄');
  assert.equal(startsAi(fields, now((v) => { (v.rows as Values[]).reverse(); }), was), false, '並べ替えただけ（行の印で、同じ行を見る）');
  assert.equal(startsAi(fields, now((v) => { (v.rows as Values[]).push({ ai: true }); }), was), true, '足した行');
  assert.equal(startsAi(fields, now((v) => { v.use_ai = true; }), null), true, '新しく作る');
  assert.equal(startsAi(fields, now((v) => { v.rows = []; }), null), false, '新しく作る：オンの欄が無い（出していない欄は数えない）');
  const view = fs.readFileSync(new URL('../mobile/src/screens-view.ts', import.meta.url), 'utf8');
  assert.match(view, /submit\.ai \|\| startsAi\(b\.fields, values, submit\.method === 'POST' \? null : initialValues\(b\.fields\)\)/);
  assert.match(view, /startsAi\(a\.input, values, call\.method === 'POST' \? null : initialValues\(a\.input\)\)/);
});

test('アプリの中で開く画面のうち、マイクの音声を AI の会社へ送るもの（AI と話して試す）は、開く前に聞く', () => {
  for (const p of ['/in-app/call/try', '/in-app/call/try?cid=cmp_a', '/in-app/call/try/']) assert.equal(opensAiPage(p), true, p);
  for (const p of ['/in-app/call/setup?cid=cmp_a', '/in-app/call/tryout', '/in-app/chat/setup']) assert.equal(opensAiPage(p), false, p);
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /if \(ref\.kind === 'web'\) return void \(async \(\) => \{ if \(!opensAiPage\(ref\.path\) \|\| \(await ensureAi\(\)\)\)/);
  // 記述の外の AI（記事の本文の書き直し・画像）は、いつも先に聞く
  for (const name of ['aiRewrite', 'aiImage']) assert.match(main, new RegExp(`ensureAi\\(\\)\\)\\) return \\{ ok: false, message: AI_NOT_ALLOWED \\};\\s+const res = await laruData\\.${name}\\(`), name);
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

test('iOS 15.0〜15.3 の穴うめ：hasOwn・写し（サイトの中身の形）・at。main.ts のいちばん先に読む', () => {
  for (const list of [['月', '火', '水'], '月火水']) for (const n of [0, 1, -1, -3, -4, 3, 1.7, Number.NaN]) assert.equal(at.call(list, n), (list as string[]).at(n), `${n}`);
  assert.equal(hasOwn({ a: 1 }, 'a'), true); assert.equal(hasOwn({}, 'toString'), false); assert.equal(hasOwn('x', 'length'), true);
  const pages = [{ id: 'p', blocks: [{ data: { items: ['a', 'b'], n: 1, ok: false, none: null, gone: undefined } }] }];
  const copy = cloneData(pages);
  assert.deepEqual(copy, structuredClone(pages));
  copy[0].blocks[0].data.items.push('c');
  assert.equal(pages[0].blocks[0].data.items.length, 2, '元は変わらない');
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.equal(/^import '([^']+)'/m.exec(main)?.[1], './polyfill');
});

test('組み立てたアプリに、古い iPhone が読めない・持っていないものがあれば、出す前に止める', () => {
  assert.deepEqual(tooNew('const a=/(?<![0-9-])0\\d/g;b.toSorted()'), ['正規表現の「手前を見る書き方」（iOS 16.4 から）', 'toSorted・toReversed・toSpliced（iOS 16 から）']);
  assert.deepEqual(tooNew('const a=/(?<year>\\d{4})(?!-)/;b.at(-1);structuredClone(c);Object.hasOwn(d,"e")'), [], '名前を付ける書き方と、穴うめのあるものは、よい');
  assert.match(fs.readFileSync(new URL('../mobile/scripts/check-release.mjs', import.meta.url), 'utf8'), /tooNew\(body\)/);
});

test('iOS の許可の文：使い道のとおり（写真・カメラ・写真への保存・Face ID）。マイク・動画の許可は求めない', () => {
  for (const f of ['Info.plist', 'Info-Debug.plist']) {
    const plist = fs.readFileSync(new URL(`../mobile/ios/App/App/${f}`, import.meta.url), 'utf8');
    const say = (key: string) => new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(plist)?.[1] ?? '';
    assert.match(say('NSCameraUsageDescription'), /チャットの返信.*名刺/);
    assert.match(say('NSPhotoLibraryUsageDescription'), /選んだ写真だけ/);
    assert.match(say('NSPhotoLibraryAddUsageDescription'), /写真に保存するとき/);
    assert.match(say('NSFaceIDUsageDescription'), /「この iPhone に保存する」.*ご本人/);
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
