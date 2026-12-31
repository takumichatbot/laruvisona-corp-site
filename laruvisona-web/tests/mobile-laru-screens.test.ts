import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  appPath, blankItem, bodyOf, createLaruScreens, hpScope, initialValues, isDirty, isShown, shownValues, parseAction, parseBlock, parseField, parseMenu, parseRef, parseScreen, validate,
  type BlockOf, type FieldOf, type ScreenRequest, type Values,
} from '../mobile/src/laru-screens.ts';
import { LaruAuthError, type HttpResult } from '../mobile/src/laru-auth-core.ts';
import { niceMax, shortNumber } from '../mobile/src/screens-view.ts';
import { cancelWord } from '../mobile/src/sheet.ts';

// 画面の記述（larubot が JSON で出す、設定・一覧・道具の画面の中身）。2026-12-17
// 形は、LARU HP 側から larubot 側へ出した 003 の 3 章。例は fixtures/laru-screens-examples-hp-20261217.json（HP 側が作ったもの）。
const CID = 'cmp_a';
const RAW = fs.readFileSync(new URL('./fixtures/laru-screens-examples-hp-20261217.json', import.meta.url), 'utf8').replaceAll('{cid}', CID);
const EX = JSON.parse(RAW) as { menu: unknown; screens: Record<string, unknown>; errors: Record<string, { status: number; body: Record<string, unknown> }> };
const BASE = `/api/v1/companies/${CID}/app`;

type Call = { method: string; path: string; json?: Record<string, unknown> };
function setup(answer: (c: Call) => HttpResult | Promise<HttpResult>) {
  const calls: Call[] = [];
  const request: ScreenRequest = async (method, path, json) => { const c = { method, path, json }; calls.push(c); return answer(c); };
  return { screens: createLaruScreens(request), calls };
}
const screenOf = (name: string) => { const s = parseScreen(CID, EX.screens[name]); assert.ok(s, `${name} を読める`); return s; };
const formOf = (name: string, id: string) => { const b = screenOf(name).blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === id); assert.ok(b, `${name} の ${id}`); return b; };

test('呼んでよい道は、いまの会社の app の下だけ（別の会社・別の口・上へ戻る形・外の URL は呼ばない）', () => {
  assert.equal(appPath(CID, `${BASE}/qa/101`), `${BASE}/qa/101`);
  assert.equal(appPath(CID, `${BASE}/screens/call.settings/forms/basic?x=1&y=a%20b`), `${BASE}/screens/call.settings/forms/basic?x=1&y=a%20b`);
  for (const bad of [
    '/api/v1/companies/other/app/qa/1',            // 別の会社
    `/api/v1/companies/${CID}/call/receptions`,    // app の下でない
    `${BASE}/../plans`, `${BASE}/qa//1`, `${BASE}/qa/%2e%2e/x`, `${BASE}/`, `${BASE}/qa/1?a=1?b=2`, `${BASE}/qa/1 2`,
    `https://larubot.tokyo${BASE}/qa/1`, `//evil.example${BASE}/qa/1`, '', null, 12,
  ]) assert.equal(appPath(CID, bad), null, String(bad));
  assert.equal(appPath('', `${BASE}/qa/1`), null, '会社が分からないときは呼ばない');
  assert.equal(appPath('cmp a', '/api/v1/companies/cmp%20a/app/menu'), '/api/v1/companies/cmp%20a/app/menu', '会社の ID は、道の形（%20）で比べる');
});

test('行き先：画面・専用の画面・電話・プラン・ブラウザ（/in-app/ の下だけ）', () => {
  assert.deepEqual(parseRef({ screen: 'call.qa.item', params: { id: 101, 'bad key!': 'x', q: ' a ' } }), { kind: 'screen', screen: 'call.qa.item', params: { id: '101', q: 'a' } });
  assert.deepEqual(parseRef({ native: 'seo.article', id: 'sample-a1' }), { kind: 'native', target: 'seo.article', id: 'sample-a1' });
  assert.deepEqual(parseRef({ tel: '090-0000-0002' }), { kind: 'tel', number: '09000000002' });
  assert.deepEqual(parseRef({ plans: 'bot' }), { kind: 'plans', service: 'bot' });
  assert.deepEqual(parseRef({ web: '/in-app/connect/google-calendar?cid=cmp_a' }), { kind: 'web', path: '/in-app/connect/google-calendar?cid=cmp_a' });
  for (const bad of [{ screen: 'a b' }, { screen: '../x' }, { native: 'hp.site', id: '1' }, { native: 'seo.article' }, { tel: '090-****-0001' }, { tel: '非通知' }, { plans: 'pro' },
    { web: 'https://larubot.tokyo/in-app/x' }, { web: '/dashboard' }, { web: '/in-app/../manage_plan' }, { web: '/in-app//x' }, { url: 'https://example.com' }, null, 'x']) {
    assert.equal(parseRef(bad), null, JSON.stringify(bad));
  }
});

test('押せるもの：呼べない口が書いてあるものは出さない。行き先だけのものは、口を呼ばずに開く', () => {
  const del = parseAction(CID, { label: '消す', style: 'danger', confirm: { title: '消しますか？', text: '元に戻せません。', ok: '消す' }, method: 'delete', path: `${BASE}/qa/101`, then: 'back' });
  assert.deepEqual(del, { id: null, label: '消す', style: 'danger', confirm: { title: '消しますか？', text: '元に戻せません。', ok: '消す' }, call: { method: 'DELETE', path: `${BASE}/qa/101`, body: {} }, input: [], open: null, then: 'back' });
  const open = parseAction(CID, { label: '開く', open: { screen: 'call.voice' } });
  assert.equal(open?.call, null);
  assert.deepEqual(open?.open, { kind: 'screen', screen: 'call.voice', params: {} });
  assert.equal(parseAction(CID, { label: '確かめ', confirm: 'よろしいですか', path: `${BASE}/x` })?.confirm?.text, 'よろしいですか', '確かめの文だけでも読める（既定は POST）');
  assert.equal(parseAction(CID, { label: '確かめ', path: `${BASE}/x` })?.call?.method, 'POST');
  for (const bad of [
    { label: '外へ', method: 'POST', path: 'https://evil.example/x' },
    { label: 'ほかの会社', method: 'POST', path: '/api/v1/companies/other/app/x' },
    { label: '読むだけ', method: 'GET', path: `${BASE}/x` },
    { label: '変な呼び方', method: 'TRACE', path: `${BASE}/x` },
    { label: '何もしない' }, { method: 'POST', path: `${BASE}/x` }, { label: '行き先がだめ', open: { web: 'https://example.com' } },
  ]) assert.equal(parseAction(CID, bad), null, JSON.stringify(bad));
  const ask = parseAction(CID, { label: '招待する', path: `${BASE}/team/invitations`, input: [{ key: 'email', type: 'text', input: 'email', label: 'メール', required: true }, { key: 'x', type: 'unknown' }] });
  assert.deepEqual(ask?.input.map((f) => f.key), ['email'], '押したときに聞く項目。知らない種類は捨てる');
});

test('入力の項目：種類ごとに読む。知らない種類・変な名前・同じ名前の 2 つめは捨てる', () => {
  const f = formOf('call.settings', 'basic');
  assert.deepEqual(f.fields.map((x) => `${x.key}:${x.type}`), ['company_name:text', 'hours:select', 'open:time', 'close:time', 'closed_days:multi', 'holiday_closed:toggle', 'max_concurrent:number']);
  assert.deepEqual(f.submit, { label: '保存する', method: 'PUT', path: `${BASE}/screens/call.settings/forms/basic`, confirm: null });
  // 送る前の確かめ（一斉に送る、など）：文だけでも、題・文・押すものの名前でも
  const withConfirm = (confirm: unknown) => (parseBlock(CID, { type: 'form', id: 'f', fields: [{ key: 'a', type: 'text' }], submit: { method: 'POST', path: `${BASE}/send`, confirm } }) as BlockOf<'form'>).submit?.confirm;
  assert.deepEqual(withConfirm({ title: '送信内容の確認', text: '送信後は取り消しできません。', ok: '送信を確定する' }), { title: '送信内容の確認', text: '送信後は取り消しできません。', ok: '送信を確定する' });
  assert.deepEqual(withConfirm('送りますか？'), { title: null, text: '送りますか？', ok: null });
  assert.equal(withConfirm({ title: '題だけ' }), null, '文の無い確かめは、無いものとして扱う');
  const hours = f.fields[1] as FieldOf<'select'>;
  assert.equal(hours.value, 'always');
  assert.deepEqual(f.fields[2].showIf, { key: 'hours', in: ['business'] });
  const n = f.fields[6] as FieldOf<'number'>;
  assert.deepEqual([n.value, n.min, n.max, n.unit], [2, 1, 3, '本']);

  assert.equal(parseField({ key: 'x', type: 'slider', label: '知らない' }), null);
  assert.equal(parseField({ key: 'bad key', type: 'text' }), null);
  assert.equal(parseField({ type: 'text' }), null);
  assert.equal((parseField({ key: 's', type: 'select', value: 'zzz', options: [{ value: 'a', label: 'A' }] }) as FieldOf<'select'>).value, null, '選べない値は、選んでいないものとして扱う');
  assert.deepEqual((parseField({ key: 'm', type: 'multi', value: ['a', 'zzz', 'a', 2], options: [{ value: 'a', label: 'A' }, { value: 2, label: '2' }] }) as FieldOf<'multi'>).value, ['a', '2']);
  assert.equal((parseField({ key: 'c', type: 'color', value: 'red' }) as FieldOf<'color'>).value, null);
  const secret = parseField({ key: 't', type: 'secret', label: 'トークン', set: true, value: 'should-not-be-read' }) as FieldOf<'secret'>;
  assert.equal(secret.set, true);
  assert.equal('value' in secret, false, 'secret の値は読まない（larubot も返さない）');
  const opt = parseField({ key: 'v', type: 'radio', value: 'luna', options: [{ value: 'luna', label: 'Luna', help: '女性的な声', audio: 'https://larubot.tokyo/a.mp3' }, { value: 'x', label: 'X', audio: 'http://insecure.example/a.mp3' }] }) as FieldOf<'radio'>;
  assert.deepEqual(opt.options.map((o) => o.audio), ['https://larubot.tokyo/a.mp3', null], '音は https だけ');

  const dup = parseBlock(CID, { type: 'form', id: 'f', fields: [{ key: 'a', type: 'text', value: '1' }, { key: 'a', type: 'text', value: '2' }] }) as BlockOf<'form'>;
  assert.equal(dup.fields.length, 1);
  assert.equal(dup.submit, null, '保存の口が無いまとまりは、読むだけ');
  assert.equal((parseBlock(CID, { type: 'form', id: 'f', fields: [{ key: 'a', type: 'text' }], submit: { method: 'PUT', path: '/api/v1/companies/other/app/x' } }) as BlockOf<'form'>).submit, null, '呼べない口なら、保存を出さない');
});

test('まとまり（group）とくり返し（repeat）：値の形・足す・深さの上限', () => {
  const f = formOf('call.routing', 'routing');
  const v = initialValues(f.fields);
  assert.deepEqual(v, {
    enabled: true,
    main: { number: '09000000001', hours_only: false, from: '09:00' },
    departments: [{ name: '営業', words: '見積、料金', away: false }, { name: '工事', words: '工期、現場', away: true }],
  });
  const rep = f.fields[2] as FieldOf<'repeat'>;
  assert.deepEqual(blankItem(rep), { name: '', words: '', away: false });
  assert.deepEqual([rep.itemLabel, rep.addLabel, rep.min, rep.max], ['部署', '部署を足す', 0, 8], '足すボタンの頭の「＋」は、アプリが付ける（届いた「＋」は外しておく）');
  // 届いた値の形が違うとき：ひな形の値にする（画面を壊さない）
  const odd = parseField({ key: 'r', type: 'repeat', fields: [{ key: 'name', type: 'text', value: '' }, { key: 'on', type: 'toggle', value: true }], value: [{ name: 5, on: 'yes', extra: 1 }, 'broken', { }] }) as FieldOf<'repeat'>;
  assert.deepEqual(odd.items, [{ name: '5', on: false }, { name: '', on: true }]);
  assert.equal(parseField({ key: 'r', type: 'repeat', fields: [] }), null, 'ひな形の無いくり返しは出さない');
  // 深さ：まとまりの中のまとまり…は 3 段まで
  const deep = (n: number): unknown => (n === 0 ? { key: 'leaf', type: 'text', value: 'x' } : { key: `g${n}`, type: 'group', fields: [deep(n - 1)] });
  assert.ok(parseField(deep(3)));
  const tooDeep = parseField(deep(4)) as FieldOf<'group'>;
  assert.equal(JSON.stringify(tooDeep).includes('leaf'), false, '深すぎる中身は捨てる');
});

test('出す・出さない（show_if）：選んだ値・切り替え・複数の選択で決まる', () => {
  const f = formOf('call.settings', 'basic');
  const open = f.fields[2];
  assert.equal(isShown(open, { hours: 'always' }), false);
  assert.equal(isShown(open, { hours: 'business' }), true);
  const content = formOf('call.settings', 'content');
  const retention = content.fields.find((x) => x.key === 'retention')!;
  assert.equal(isShown(retention, { recording: false }), false);
  assert.equal(isShown(retention, { recording: true }), true);
  const byMulti = parseField({ key: 'x', type: 'text', show_if: { key: 'days', in: ['sat', 'sun'] } })!;
  assert.equal(isShown(byMulti, { days: ['mon'] }), false);
  assert.equal(isShown(byMulti, { days: ['mon', 'sun'] }), true);
  const byEmpty = parseField({ key: 'x', type: 'text', show_if: { key: 'kind', in: [''] } })!;
  assert.equal(isShown(byEmpty, { kind: null }), true, '選んでいないとき、に合わせられる');
  assert.equal(isShown(parseField({ key: 'x', type: 'text', show_if: { key: 'n', in: ['2'] } })!, { n: 2 }), true);
});

test('送る前の確かめ：入れ忘れ・長さ・行の数・数の範囲・メールと URL の形。出していない項目・読むだけの項目は確かめない', () => {
  const basic = formOf('call.settings', 'basic');
  const v = initialValues(basic.fields);
  assert.deepEqual(validate(basic.fields, v), {});
  assert.deepEqual(validate(basic.fields, { ...v, company_name: '  ', max_concurrent: 5 }), { company_name: '入れてください。', max_concurrent: '3 以下で入れてください。' });
  assert.deepEqual(validate(basic.fields, { ...v, company_name: 'あ'.repeat(41), max_concurrent: 0 }), { company_name: '40 字までです。', max_concurrent: '1 以上で入れてください。' });

  const content = formOf('call.settings', 'content');
  const c = initialValues(content.fields);
  assert.deepEqual(validate(content.fields, { ...c, must_ask: Array.from({ length: 11 }, (_, i) => `項目${i}`).join('\n') }), { must_ask: '10 行までです。' });
  assert.deepEqual(validate(content.fields, { ...c, must_ask: `${'a\n'.repeat(10)}\n\n` }), {}, '空の行は数えない');

  // secret：もう入っている（set）なら空でよい。入っていなくて必須なら、入れてもらう。隠れている項目は確かめない
  const notify = formOf('call.settings', 'notify');
  const n = initialValues(notify.fields);
  assert.deepEqual(validate(notify.fields, n), {}, 'Slack：URL は入っている。Chatwork のトークンは隠れている');
  assert.deepEqual(validate(notify.fields, { ...n, kind: 'chatwork' }), { token: '入れてください。' });
  assert.deepEqual(validate(notify.fields, { ...n, kind: 'chatwork', token: 'abc' }), {});

  const design = formOf('bot.design', 'design');
  const d = initialValues(design.fields);
  assert.deepEqual(validate(design.fields, { ...d, site_url: 'example.com', notify_email: 'a@b' }), { site_url: 'https:// から始まる URL を入れてください。', notify_email: 'メールアドレスの形で入れてください。' });
  assert.deepEqual(validate(design.fields, { ...d, site_url: '', notify_email: '' }), {}, '任意の項目は、空でよい');

  // まとまり・くり返しの中：鍵は「まとまり.項目」「くり返し.番号.項目」
  const routing = formOf('call.routing', 'routing');
  const r = initialValues(routing.fields);
  const bad: Values = { ...r, departments: [{ name: '', words: '', away: false }, { name: 'あ'.repeat(21), words: '', away: false }] };
  assert.deepEqual(validate(routing.fields, bad), { 'departments.0.name': '入れてください。', 'departments.1.name': '20 字までです。' });
  assert.deepEqual(validate(routing.fields, { ...r, departments: Array.from({ length: 9 }, () => ({ name: 'x', words: '', away: false })) }), { departments: '8 件までです。' });
  assert.deepEqual(validate(routing.fields, { ...r, enabled: false, main: { number: '', hours_only: true, from: '' } }), {}, '隠れているまとまりは確かめない');
});

test('送る値：出している・変えられる項目だけ。secret は入れたときだけ。文字の前後の空白は落とす', () => {
  const basic = formOf('call.settings', 'basic');
  const v = initialValues(basic.fields);
  assert.deepEqual(bodyOf(basic.fields, { ...v, company_name: '  サンプル工務店  ' }), { company_name: 'サンプル工務店', hours: 'always', closed_days: ['sun'], holiday_closed: true, max_concurrent: 2 }, '隠れている open・close は送らない');
  assert.deepEqual(Object.keys(bodyOf(basic.fields, { ...v, hours: 'business' })), ['company_name', 'hours', 'open', 'close', 'closed_days', 'holiday_closed', 'max_concurrent']);

  const content = formOf('call.settings', 'content');
  assert.equal('plan_note' in bodyOf(content.fields, initialValues(content.fields)), false, '読むだけの項目は送らない');

  const notify = formOf('call.settings', 'notify');
  const n = initialValues(notify.fields);
  assert.deepEqual(bodyOf(notify.fields, n), { kind: 'slack', phone: '' }, '入れていない secret は送らない（larubot は、送られなかった項目を変えない）');
  assert.deepEqual(bodyOf(notify.fields, { ...n, url: 'https://hooks.example/x' }), { kind: 'slack', url: 'https://hooks.example/x', phone: '' });

  const routing = formOf('call.routing', 'routing');
  const r = initialValues(routing.fields);
  assert.deepEqual(bodyOf(routing.fields, r), {
    enabled: true, main: { number: '09000000001', hours_only: false },
    departments: [{ name: '営業', words: '見積、料金', away: false }, { name: '工事', words: '工期、現場', away: true }],
  }, 'まとまりの中の、隠れている from は送らない');
});

test('変えたか：はじめの値と比べる（入れて戻したら、変えていない）', () => {
  const f = formOf('call.settings', 'basic');
  const v = initialValues(f.fields);
  assert.equal(isDirty(f.fields, v), false);
  assert.equal(isDirty(f.fields, { ...v, holiday_closed: false }), true);
  assert.equal(isDirty(f.fields, { ...v, company_name: 'サンプル工務店 ' }), false, '前後の空白だけなら、変えていない');
  assert.equal(isDirty(f.fields, { ...v, closed_days: ['sun', 'sat'] }), true);
  const notify = formOf('call.settings', 'notify');
  assert.equal(isDirty(notify.fields, { ...initialValues(notify.fields), url: 'x' }), true, 'secret を入れたら、変えた');
});

test('ブロック：種類ごとに読む。知らない種類・中身の無いものは捨てる。音と絵は https だけ', () => {
  const s = screenOf('call.settings');
  assert.deepEqual(s.blocks.map((b) => b.type), ['note', 'kv', 'form', 'form', 'form']);
  assert.equal(s.sub, 'お電話を受ける時間と、AI が伺う内容を決めます。');
  assert.deepEqual((s.blocks[1] as BlockOf<'kv'>).rows, [{ label: '受付', value: 'オン', kind: 'badge' }, { label: '受付の番号', value: '050-0000-0001', kind: 'tel' }]);

  const qa = screenOf('call.qa');
  assert.equal(qa.sample, true);
  assert.deepEqual(qa.actions.map((a) => [a.label, a.style, a.call, a.open]), [['足す', 'primary', null, { kind: 'screen', screen: 'call.qa.item', params: { id: 'new' } }]]);
  const list = qa.blocks[0] as BlockOf<'list'>;
  assert.deepEqual([list.id, list.next, list.counts, list.empty], ['qa', 'cursor-2', { all: 3 }, 'Q&A は、まだありません。']);
  assert.deepEqual(list.search, { key: 'q', placeholder: '質問・答えの言葉で探す', value: '' });
  assert.deepEqual(list.filters, [{ key: 'channel', label: '使い道', value: 'all', options: [{ value: 'all', label: 'すべて' }, { value: 'call', label: '電話' }, { value: 'chat', label: 'チャット' }] }]);
  assert.deepEqual(list.items.map((r) => [r.id, r.badge?.tone ?? null, r.unread, r.actions.length]), [['101', 'soft', false, 0], ['102', 'line', false, 0], ['103', null, true, 1]]);
  assert.equal(list.bulk.length, 1);

  const onb = screenOf('call.onboarding');
  assert.deepEqual(onb.blocks.map((b) => b.type), ['stats', 'steps', 'text']);
  const steps = onb.blocks[1] as BlockOf<'steps'>;
  assert.deepEqual(steps.items.map((i) => [i.done, i.action?.label ?? null, i.action?.call?.method ?? null]), [[true, null, null], [true, '開く', null], [false, '開く', null], [false, 'オンにする', 'POST']]);

  const cal = screenOf('call.bookings');
  const c = cal.blocks[0] as BlockOf<'calendar'>;
  assert.deepEqual([c.month, c.days.length, c.days[2]], ['2026-12', 3, { date: '2026-12-19', state: 'closed', count: null, label: '休' }]);
  assert.deepEqual(cal.actions[0].input.map((f) => `${f.key}:${f.type}`), ['date:date', 'time:time', 'name:text']);
  const day = cal.blocks[1] as BlockOf<'list'>;
  assert.deepEqual(day.items.map((r) => r.open), [{ kind: 'tel', number: '09000000002' }, { kind: 'native', target: 'call.reception', id: 'sample-1' }]);

  const rank = screenOf('seo.rank');
  assert.deepEqual(rank.blocks.map((b) => b.type), ['chart', 'chart', 'list', 'talk', 'html']);
  const line = rank.blocks[0] as BlockOf<'chart'>;
  assert.deepEqual([line.kind, line.unit, line.labels.length, line.series[0].values[6]], ['line', '回', 7, 35]);
  assert.deepEqual((rank.blocks[3] as BlockOf<'talk'>).messages[0].who, 'ai');

  const embed = screenOf('bot.embed');
  assert.deepEqual(embed.blocks.map((b) => b.type), ['text', 'copy', 'note']);
  assert.deepEqual((embed.blocks[2] as BlockOf<'note'>).action?.open, { kind: 'plans', service: 'bot' });
  assert.deepEqual(embed.actions[0].open, { kind: 'web', path: '/in-app/connect/google-calendar?cid=cmp_a' });

  assert.deepEqual(screenOf('call.voice').blocks.map((b) => b.type), ['audio', 'form']);
  assert.deepEqual(screenOf('bot.design').blocks.map((b) => b.type), ['image', 'form']);

  for (const bad of [
    { type: 'hologram', text: 'x' }, { type: 'note' }, { type: 'stats', items: [] }, { type: 'kv', rows: [{ label: 'x' }] }, { type: 'form', id: 'f', fields: [] },
    { type: 'list', items: [] }, { type: 'audio', items: [{ label: 'x', url: 'http://insecure.example/a.mp3' }] }, { type: 'image', url: 'javascript:alert(1)' },
    { type: 'chart', labels: ['a', 'b'], series: [{ label: 's', values: [1] }] }, { type: 'calendar', month: '2026-13-01', days: [] }, { type: 'copy', text: '  ' }, null, 'x',
  ]) assert.equal(parseBlock(CID, bad), null, JSON.stringify(bad));
});

test('画面：題と blocks が要る。同じ名前の入力のまとまり・一覧は 1 つだけ。壊れたブロックがあっても、ほかは出す', () => {
  assert.equal(parseScreen(CID, { title: 'x' }), null);
  assert.equal(parseScreen(CID, { blocks: [] }), null);
  const s = parseScreen(CID, { title: '題', blocks: [
    { type: 'form', id: 'a', fields: [{ key: 'k', type: 'text' }] },
    { type: 'form', id: 'a', fields: [{ key: 'k2', type: 'text' }] },
    { type: 'unknown' }, 'broken',
    { type: 'text', text: 'のこる' },
  ], actions: [{ label: '外', method: 'POST', path: 'https://evil.example' }] });
  assert.deepEqual(s?.blocks.map((b) => b.type), ['form', 'text']);
  assert.deepEqual(s?.actions, []);
  assert.equal(s?.sample, false);
});

test('メニュー：サービスごとのまとまり。開けない画面は届かない前提。プランで使えない画面は locked', () => {
  const m = parseMenu(EX.menu);
  assert.ok(m);
  assert.deepEqual(m.services.map((s) => [s.service, s.groups.map((g) => g.items.length)]), [['call', [2, 6]], ['bot', [2]], ['seo', [1]], ['account', [1]]]);
  const call = m.services[0];
  assert.deepEqual(call.groups[0].items[0], { screen: 'call.actions', title: '次にすること', sub: '担当と期限を決める', badge: 3, locked: null });
  assert.deepEqual(call.groups[1].items[5].locked, { reason: 'いまのプランでは使えません。' });
  assert.equal(m.services[3].groups[0].title, null);
  assert.equal(m.sampleCompany, false);
  const odd = parseMenu({ sample_company: true, services: [{ service: 'hp', groups: [] }, { service: 'call', groups: [{ title: '空', items: [] }, { items: [{ screen: 'bad name!', title: 'x' }, { screen: 'ok', title: 'のこる', locked: {} }] }] }, { service: 'call', groups: [] }] });
  assert.deepEqual(odd, { sampleCompany: true, services: [{ service: 'call', groups: [{ title: null, items: [{ screen: 'ok', title: 'のこる', sub: null, badge: null, locked: { reason: 'いまのプランでは使えません。' } }] }] }] });
  assert.equal(parseMenu({}), null);
});

test('通信：メニュー・画面（行き先の値と、続き・さがす）・保存と実行', async () => {
  const { screens, calls } = setup((c) => {
    if (c.path.endsWith('/menu')) return { status: 200, data: EX.menu as Record<string, unknown> };
    if (c.method === 'GET') return { status: 200, data: EX.screens['call.qa'] as Record<string, unknown> };
    if (c.method === 'PUT') return { status: 200, data: { message: '保存しました', screen: EX.screens['call.settings'] } };
    if (c.method === 'DELETE') return { status: 204, data: null };
    return { status: 200, data: { message: 'できました', open: { screen: 'call.qa' } } };
  });
  const menu = await screens.menu('cmp_a');
  assert.ok(menu.ok);
  assert.equal(calls[0].path, `${BASE}/menu`);

  const s = await screens.screen('cmp_a', 'call.qa', { q: 'よる 日曜', before: 'cursor-2', channel: 'call', id: null, 'bad key!': 'x', empty: '' });
  assert.ok(s.ok);
  // 空の値はそのまま送る（しぼり込みの「すべて」。30 回目のテストも見る）。null・変な名前の鍵は送らない
  assert.equal(calls[1].path, `${BASE}/screens/call.qa?q=%E3%82%88%E3%82%8B+%E6%97%A5%E6%9B%9C&before=cursor-2&channel=call&empty=`);
  assert.equal((await screens.screen('cmp_a', '../menu')).ok, false, '変な名前の画面は呼ばない');
  assert.equal(calls.length, 2);

  const saved = await screens.run('cmp_a', { method: 'PUT', path: `${BASE}/screens/call.settings/forms/basic` }, { values: { company_name: 'x' } });
  assert.ok(saved.ok);
  assert.deepEqual(calls[2], { method: 'PUT', path: `${BASE}/screens/call.settings/forms/basic`, json: { values: { company_name: 'x' } } });
  assert.equal(saved.value.message, '保存しました');
  assert.equal(saved.value.screen?.title, '受付設定', '保存したあとの画面の記述');

  const gone = await screens.run('cmp_a', { method: 'DELETE', path: `${BASE}/qa/101` }, {});
  assert.ok(gone.ok, '中身の無い 204 も、できたものとして扱う');
  assert.deepEqual(gone.value, { message: null, screen: null, open: null, back: false });

  const next = await screens.run('cmp_a', { method: 'POST', path: `${BASE}/call/enable` }, {});
  assert.ok(next.ok);
  assert.deepEqual(next.value.open, { kind: 'screen', screen: 'call.qa', params: {} });

  const n = calls.length;
  const outside = await screens.run('cmp_a', { method: 'POST', path: '/api/v1/companies/other/app/x' }, {});
  assert.equal(outside.ok, false);
  assert.equal(calls.length, n, '呼べない道は、呼ばずに断る');
});

test('断られたとき：入力のだめな所（項目ごとの文）・見られない・無い・ログインが切れた・通信できない', async () => {
  let mode = 'invalid';
  const { screens } = setup(() => {
    if (mode === 'throw-login') throw new LaruAuthError('login_required');
    if (mode === 'throw-net') throw new LaruAuthError('network');
    if (mode === 'garbage') return { status: 200, data: { hello: 'world' } };
    const e = EX.errors[mode];
    return { status: e.status, data: e.body };
  });
  const call = { method: 'PUT' as const, path: `${BASE}/screens/call.settings/forms/content` };
  const bad = await screens.run('cmp_a', call, { values: {} });
  assert.deepEqual(bad, { ok: false, reason: 'error', message: '入力を確かめてください。', fields: { greeting: '200 字までです', 'departments.0.name': '入れてください' } });

  mode = 'forbidden';
  assert.deepEqual(await screens.screen('cmp_a', 'account.team'), { ok: false, reason: 'denied', message: 'この画面は、管理者だけが使えます。' });
  assert.deepEqual(await screens.run('cmp_a', call, {}), { ok: false, reason: 'denied', message: 'この画面は、管理者だけが使えます。' });

  mode = 'not_found';
  assert.deepEqual(await screens.menu('cmp_a'), { ok: false, reason: 'unavailable', message: '見つかりません' }, 'メニューの口が無い：まだ出ていない（アプリは入口を出さない）');
  const gone = await screens.screen('cmp_a', 'call.qa.item', { id: '999' });
  assert.equal(gone.ok, false);
  assert.equal(gone.ok === false && gone.reason, 'error', '画面の 1 つが無い：その 1 件が無い');

  mode = 'garbage';
  assert.equal((await screens.screen('cmp_a', 'call.qa')).ok, false, '形の違う答えは、読めなかったものとして扱う');
  assert.equal((await screens.menu('cmp_a')).ok, false);

  mode = 'throw-login';
  const relogin = await screens.screen('cmp_a', 'call.qa');
  assert.equal(relogin.ok === false && relogin.relogin, true);
  mode = 'throw-net';
  const net = await screens.run('cmp_a', call, {});
  assert.equal(net.ok === false && net.message, '通信できませんでした。電波の良い所で、もう一度お試しください。');
});

test('グラフの目盛り：きりのよい上限と、数字の出し方（1 万からは「万」）', () => {
  assert.deepEqual([35, 50, 51, 7, 0.4, 1234, 99_999, 0, -3].map(niceMax), [50, 50, 100, 10, 0.5, 2000, 100_000, 1, 1]);
  assert.deepEqual([0, 12, 1234, 9999.4, 10_000, 12_345, 250_000, 123_456_789, 2.5, -1500].map(shortNumber), ['0', '12', '1,234', '9,999.4', '1万', '1.2万', '25万', '1.2億', '2.5', '-1,500']);
});

/* ── HP の画面（HP のサーバーが、同じ形で出す。呼べる口は /api/app/ の下） ── */
const HP = hpScope();

test('HP：呼んでよい道は /api/app/ の下だけ。larubot の会社の道・ほかの HP の API は呼ばない', () => {
  assert.equal(appPath(HP, '/api/app/do/contacts.update?site=s1&id=c1'), '/api/app/do/contacts.update?site=s1&id=c1');
  for (const bad of ['/api/sites/s1', '/api/app/../sites/s1', '/api/app//do/x', '/api/app/', `${BASE}/qa/1`, 'https://laruvisona.jp/api/app/do/x', '/api/application/do/x', '/api/app/do/x?a=1?b=2']) {
    assert.equal(appPath(HP, bad), null, bad);
  }
  assert.equal(appPath(CID, '/api/app/do/site.publish'), null, 'larubot の記述から、HP の口は呼べない');
  assert.equal(appPath({ base: 'https://evil.example/api/app/', urls: 'https' }, 'https://evil.example/api/app/do/x'), null, '場所は、道の形だけ');
  // 押せるもの：HP の口が書いてあれば出す。larubot の会社の記述として読むと、出さない
  const a = { label: '公開する', method: 'POST', path: '/api/app/do/site.publish?site=s1' };
  assert.equal(parseAction(HP, a)?.call?.path, '/api/app/do/site.publish?site=s1');
  assert.equal(parseAction(CID, a), null);
});

test('HP：外のページ（公開したサイトなど）は https の URL だけ。larubot の記述では読まない', () => {
  assert.deepEqual(parseRef({ url: 'https://laruvisona.jp/hp/sakura' }, HP), { kind: 'url', url: 'https://laruvisona.jp/hp/sakura' });
  assert.equal(parseRef({ url: 'https://laruvisona.jp/hp/sakura' }, CID), null, 'larubot の記述');
  assert.equal(parseRef({ url: 'https://laruvisona.jp/hp/sakura' }), null, '場所を渡さないとき');
  for (const bad of ['http://laruvisona.jp/hp/x', 'javascript:alert(1)', 'capacitor://localhost/', 'file:///etc/passwd', 'https://user:pw@example.com/', '/hp/x', 'data:text/html,x', '']) {
    assert.equal(parseRef({ url: bad }, HP), null, bad);
  }
  // 手元の検証（HP のサーバーが http の自分自身）だけ、http も受ける
  assert.deepEqual(parseRef({ url: 'http://127.0.0.1:3330/hp/x' }, hpScope(true)), { kind: 'url', url: 'http://127.0.0.1:3330/hp/x' });
  assert.equal(parseRef({ url: 'javascript:alert(1)' }, hpScope(true)), null);
  // アプリが自分の画面で開くもの（編集・プレビュー・新しいサイト）
  assert.deepEqual(parseRef({ native: 'hp.editor', id: 's1' }, HP), { kind: 'native', target: 'hp.editor', id: 's1' });
  assert.deepEqual(parseRef({ native: 'hp.preview', id: 's1' }, HP), { kind: 'native', target: 'hp.preview', id: 's1' });
  assert.equal(parseRef({ native: 'hp.nothing', id: 's1' }, HP), null);
  // 画面の記述の中でも同じ（行・押せるもの・答えの行き先）
  const sc = parseScreen(HP, { screen: 'hp.home', title: 'さくら珈琲店', actions: [{ label: 'サイトを見る', open: { url: 'https://laruvisona.jp/hp/sakura' } }, { label: '外へ', open: { url: 'http://evil.example/' } }],
    blocks: [{ type: 'list', id: 'menu', items: [{ id: 'contacts', title: '問い合わせ', open: { screen: 'hp.contacts', params: { site: 's1' } } }] }] });
  assert.ok(sc);
  assert.deepEqual(sc.actions.map((x) => x.label), ['サイトを見る'], 'https でない行き先の押せるものは、出さない');
  const list = sc.blocks[0] as BlockOf<'list'>;
  assert.deepEqual(list.items[0].open, { kind: 'screen', screen: 'hp.contacts', params: { site: 's1' } });
});

test('HP で足したブロック：押せるものの並び・切り替え・QR コード・確かめの一覧（まだは「！」）', () => {
  const buttons = parseBlock(HP, { type: 'buttons', title: 'サイトの複製・削除', items: [
    { label: 'このサイトを複製する', method: 'POST', path: '/api/app/do/site.duplicate?site=s1' },
    { label: '呼べない', method: 'POST', path: '/api/sites/s1/duplicate' },
    { label: 'プレビュー', open: { native: 'hp.preview', id: 's1' } },
  ] }) as BlockOf<'buttons'>;
  assert.deepEqual(buttons.items.map((x) => x.label), ['このサイトを複製する', 'プレビュー']);
  assert.equal(parseBlock(HP, { type: 'buttons', items: [{ label: '呼べない', method: 'POST', path: '/api/sites/s1' }] }), null, '押せるものが残らなければ、出さない');

  const tabs = parseBlock(HP, { type: 'tabs', key: 'period', label: '期間', value: '30', options: [{ value: '7', label: '7日間' }, { value: '30', label: '30日間' }, { value: '90', label: '90日間' }] }) as BlockOf<'tabs'>;
  assert.equal(tabs.value, '30');
  assert.equal(tabs.options.length, 3);
  assert.equal((parseBlock(HP, { type: 'tabs', key: 'period', value: 'x', options: [{ value: '7', label: '7日間' }, { value: '30', label: '30日間' }] }) as BlockOf<'tabs'>).value, '7', '知らない値は、はじめの選択肢');
  assert.equal(parseBlock(HP, { type: 'tabs', key: 'period', options: [{ value: '7', label: '7日間' }] }), null, '選択肢が 1 つなら、出さない');
  assert.equal(parseBlock(HP, { type: 'tabs', key: 'bad key', options: [{ value: '7', label: 'a' }, { value: '30', label: 'b' }] }), null);

  const qr = parseBlock(HP, { type: 'qr', title: 'QR コード', text: ' https://laruvisona.jp/hp/sakura ', caption: 'お店に置けます。' }) as BlockOf<'qr'>;
  assert.equal(qr.text, 'https://laruvisona.jp/hp/sakura');
  assert.equal(qr.caption, 'お店に置けます。');
  assert.equal(parseBlock(HP, { type: 'qr', text: '' }), null);
  assert.equal(parseBlock(HP, { type: 'qr', text: 'x'.repeat(601) }), null, '長すぎる中身は、QR にしない');

  const checks = parseBlock(HP, { type: 'steps', marks: 'check', items: [{ title: '店名が入っている', done: true }, { title: '例文が残っていない', text: '1 行目\n2 行目', done: false, action: { label: '編集で直す', open: { native: 'hp.editor', id: 's1' } } }] }) as BlockOf<'steps'>;
  assert.equal(checks.marks, 'check');
  assert.equal(checks.items[1].text, '1 行目\n2 行目');
  assert.equal(checks.items[1].action?.open?.kind, 'native');
  assert.equal((parseBlock(CID, { type: 'steps', items: [{ title: 'a', done: false }] }) as BlockOf<'steps'>).marks, 'number', '書いていなければ、順に進める手順');
});

test('HP：通信（画面・保存と実行）は /api/app/ の下へ。答えの行き先も、HP の決まりで読む', async () => {
  const { screens, calls } = setup((c) => {
    if (c.method === 'GET') return { status: 200, data: { screen: 'hp.contacts', title: '問い合わせ', blocks: [] } };
    return { status: 200, data: { message: '複製しました。', open: { screen: 'hp.home', params: { site: 's2' } } } };
  });
  const r = await screens.screen(HP, 'hp.contacts', { site: 's1', q: '通販' });
  assert.equal(r.ok, true);
  assert.equal(calls[0].path, '/api/app/screens/hp.contacts?site=s1&q=%E9%80%9A%E8%B2%A9');
  const done = await screens.run(HP, { method: 'POST', path: '/api/app/do/site.duplicate?site=s1' }, {});
  assert.equal(done.ok, true);
  assert.deepEqual(done.ok && done.value.open, { kind: 'screen', screen: 'hp.home', params: { site: 's2' } });
  const refused = await screens.run(HP, { method: 'POST', path: '/api/sites/s1/duplicate' }, {});
  assert.equal(refused.ok, false, '/api/app/ の下でない口は、呼ばない');
  assert.equal(calls.length, 2);
  assert.equal(done.ok && done.value.back, false, '書いていなければ、戻らない');
  // 終わったら前の画面へ戻る（送信・追加のあと）：true のときだけ
  const back = setup((c) => (c.method === 'GET' ? { status: 200, data: {} } : { status: 200, data: { message: '3件に送信しました', back: c.path.includes('yes') ? true : 'true' } }));
  const sent = await back.screens.run(HP, { method: 'POST', path: '/api/app/do/newsletter.send?yes=1' }, {});
  assert.deepEqual(sent.ok && [sent.value.message, sent.value.back, sent.value.open], ['3件に送信しました', true, null]);
  const odd = await back.screens.run(HP, { method: 'POST', path: '/api/app/do/newsletter.send' }, {});
  assert.equal(odd.ok && odd.value.back, false, 'true 以外の値は、戻らない');
});

test('一覧の行：押したときにそのまま行う操作（press）。くり返しの 1 件を 1 行に並べる（compact）', () => {
  const list = parseBlock(HP, { type: 'list', id: 'slots', items: [
    { id: '2026-12-18T01:00:00Z', title: '10:00', press: { label: 'この時間に変更', method: 'POST', path: '/api/app/do/booking.move?site=s1&id=a1&to=2026-12-18T01%3A00%3A00Z', then: 'back', confirm: { title: '日時変更', text: '変更します。', ok: '変更を確定' } } },
    { id: 'x', title: '11:00', press: { label: '呼べない', method: 'POST', path: '/api/sites/s1/schedule' } },
  ] }) as BlockOf<'list'>;
  assert.equal(list.items[0].press?.call?.method, 'POST');
  assert.equal(list.items[0].press?.then, 'back');
  assert.equal(list.items[0].press?.confirm?.ok, '変更を確定');
  assert.equal(list.items[1].press, null, '呼べない口の操作は、付けない');
  assert.equal(list.items[0].open, null);

  const hours = parseField({ key: 'd1', label: '月曜', type: 'repeat', compact: true, max: 4, item_label: '時間帯', add_label: '時間帯を追加',
    value: [{ start: '09:00', end: '18:00' }], fields: [{ key: 'start', label: '開始', type: 'time', required: true }, { key: 'end', label: '終了', type: 'time', required: true }] }) as FieldOf<'repeat'>;
  assert.equal(hours.compact, true);
  assert.deepEqual(hours.items, [{ start: '09:00', end: '18:00' }]);
  // 長い入力（文章）・まとまりを含むくり返しは、1 行にしない。書いていなければ、ふつうの並べ方
  const long = parseField({ key: 'qa', label: 'Q&A', type: 'repeat', compact: true, fields: [{ key: 'q', label: '質問', type: 'text' }, { key: 'a', label: '答え', type: 'textarea' }] }) as FieldOf<'repeat'>;
  assert.equal(long.compact, false);
  assert.equal((parseField({ key: 'x', label: 'x', type: 'repeat', fields: [{ key: 'a', label: 'a', type: 'text' }] }) as FieldOf<'repeat'>).compact, false);
  assert.equal((parseField({ key: 'x', label: 'x', type: 'repeat', compact: true, fields: [1, 2, 3, 4].map((n) => ({ key: `k${n}`, label: 'a', type: 'text' })) }) as FieldOf<'repeat'>).compact, false, '項目が 4 つ以上なら、1 行にしない');
});

test('ヒートマップの部品：点は [横 %, 縦 %]（0〜100）だけを受ける。点が無ければ出さない', () => {
  const b = parseBlock(HP, { type: 'heat', title: 'クリックヒートマップ', caption: '赤いほど集中', points: [[50, 50], [0, 100], [120, 5], ['10', 5], [10], 'x', [33.3, 66.6]] }) as BlockOf<'heat'>;
  assert.deepEqual(b.points, [[50, 50], [0, 100], [33.3, 66.6]]);
  assert.equal(b.caption, '赤いほど集中');
  assert.equal(parseBlock(HP, { type: 'heat', points: [] }), null);
  assert.equal(parseBlock(HP, { type: 'heat', points: [[-1, 5]] }), null);
  assert.equal((parseBlock(HP, { type: 'heat', points: Array.from({ length: 5000 }, () => [1, 1]) }) as BlockOf<'heat'>).points.length, 3000, '多すぎる点は、3000 個まで');
});

test('送る前の確かめに、入れた内容を出す：選んだ言葉で・隠れている項目と空の項目は出さない（2026-12-27）', () => {
  const b = parseBlock(CID, { type: 'form', id: 'compose', submit: { label: '確認する', method: 'POST', path: `${BASE}/send`, confirm: { title: '確認', text: '送ります。', ok: '送る', show: ['segment', 'subject', 'subjectB', 'body', null] } }, fields: [
    { key: 'segment', label: '送る相手', type: 'select', options: [{ value: 'all', label: '全員（3件）' }], value: 'all' }, { key: 'subject', label: '件名', type: 'text' },
    { key: 'ab', label: '比べる', type: 'toggle' }, { key: 'subjectB', label: 'もう 1 つの件名', type: 'text', show_if: { key: 'ab', in: ['true'] } }, { key: 'body', label: '本文', type: 'textarea' }] });
  assert.ok(b?.type === 'form' && b.submit?.confirm);
  assert.deepEqual(b.submit.confirm.show, ['segment', 'subject', 'subjectB', 'body']);
  const v = { segment: 'all', subject: ' お知らせ ', ab: false, subjectB: '隠れている', body: '' };
  assert.deepEqual(shownValues(b.fields, v, b.submit.confirm.show ?? []), [['送る相手', '全員（3件）'], ['件名', 'お知らせ']]);
  assert.deepEqual(shownValues(b.fields, { ...v, ab: true, body: '本文' }, b.submit.confirm.show ?? []).map((x) => x[0]), ['送る相手', '件名', 'もう 1 つの件名', '本文']);
  const plain = parseAction(CID, { label: '消す', confirm: '消しますか', path: `${BASE}/x` });
  assert.deepEqual(plain?.confirm, { title: null, text: '消しますか', ok: null }, '前の形は、そのまま');
});

test('空き時間の並び：look が grid のときだけ、小さな札で並べる（知らない言葉は、いつもの並び）', () => {
  const rows = [{ id: 'a', title: '09:00', press: { label: '変える', method: 'POST', path: `${BASE}/x` } }];
  const of = (look: unknown) => (parseBlock(CID, { type: 'list', id: 's', look, items: rows }) as BlockOf<'list'>).grid ?? false;
  assert.deepEqual([of('grid'), of(undefined), of('poster')], [true, false, false]);
});

test('コピーの部品：人に送るもの（share）にだけ、「共有」を置く印が付く。印が無い・形が違うときは、コピーだけ', () => {
  const at = (share?: unknown) => { const b = parseBlock(CID, { type: 'copy', label: 'URL', text: 'https://a.example', ...(share === undefined ? {} : { share }) }); return b?.type === 'copy' ? b.share : null; };
  assert.deepEqual([at(true), at(), at('yes'), at(1), at(false)], [true, false, false, false, false]);
});
test('確かめの画面：「やめる・止める」ことの確かめでは、取りやめのボタンは「戻る」（「やめる」が 2 つ並ばない）', () => {
  assert.deepEqual([cancelWord({ title: '参加をやめますか？', ok: '参加をやめる' }), cancelWord({ title: 'LINE への知らせを止めますか？', ok: '止める' }), cancelWord({ title: '登録を取り消しますか？', ok: '取り消す' }), cancelWord({ title: '解約しますか？', ok: '解約する' }), cancelWord({ title: 'この商品を消しますか？', ok: '消す' })], ['戻る', '戻る', '戻る', '戻る', 'やめる']);
});
