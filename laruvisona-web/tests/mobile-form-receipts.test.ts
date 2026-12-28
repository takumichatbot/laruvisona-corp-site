/* フォームの受付（LARUbot の Web フォームに届いた問い合わせ）の読み取りと、メニューの「さがす」。2026-12-23 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createLaruData, parseFormReceipt } from '../mobile/src/laru-data.ts';
import { createLaruScreens, hpScope, parseMenu, parseRef, parseScreen, type Screen } from '../mobile/src/laru-screens.ts';
import { bookScreen, freshKeys, readFormBook, readSeen, writeSeen, FORMS_MAX } from '../mobile/src/form-receipts.ts';
import { findMenu, findPlaces, findRows, isMenuList } from '../mobile/src/menu-search.ts';

const CID = 'cmp_a';
const HP = hpScope(false);
/** larubot の 32 回目の例の、本物のフォームの画面（受付の一覧は、id が receipts） */
const FORM = (() => {
  const raw = JSON.parse(fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply32-20261218.json', import.meta.url), 'utf8').replaceAll('{cid}', CID)) as { ship354: Array<{ response: { body: { screen: { blocks: Array<{ id?: string; items?: unknown[] }> } } } }> };
  return raw.ship354[0].response.body.screen;
})();
const formWith = (rows: unknown[]) => { const sc = structuredClone(FORM); sc.blocks.find((b) => b.id === 'receipts')!.items = rows; return sc; };
const receipt = (id: string, title: string) => ({ id, title, sub: `受付番号 ${id}`, meta: '12/23 15:01', open: { screen: 'bot.crm.deal', params: { id } } });
const list = (ids: string[]) => ({ screen: 'bot.crm.forms', title: 'Web フォーム', blocks: [{ type: 'list', id: 'forms', items: ids.map((id) => ({ id, title: `フォーム ${id}`, open: { screen: 'bot.crm.form', params: { id } } })) }] });
function server(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const client = createLaruScreens(async (_m, path) => {
    calls.push(path);
    const hit = Object.entries(routes).find(([k]) => path.endsWith(k));
    return hit ? { status: 200, data: hit[1] as Record<string, unknown> } : { status: 404, data: { error: 'not_found' } };
  });
  return { client, calls };
}

test('一覧の口：形・しぼり込み・続き。口が無い（404）は unavailable', async () => {
  const seen: string[] = [];
  const data = createLaruData(async (_m, path) => { seen.push(path); return { status: 200, data: { sample: false, counts: { today: 1, open: 2 }, next: 'x1', items: [
    { id: 'F1', at: '2026-12-23T06:01:00Z', form: 'お問い合わせ', name: '見本 太郎', preview: '外壁の相談', handled: false, unread: true }, { id: '' }, { id: 'F2', handled: true }] } }; });
  const r = await data.formReceipts(CID, { state: 'open', before: 'abc' });
  assert.ok(r.ok);
  assert.equal(seen[0], '/api/v1/companies/cmp_a/chat/form_receipts?limit=30&state=open&before=abc');
  assert.deepEqual([r.value.items.length, r.value.counts, r.value.next], [2, { today: 1, open: 2 }, 'x1']);
  assert.deepEqual(r.value.items[0], { id: 'F1', at: '2026-12-23T06:01:00.000Z', form: 'お問い合わせ', name: '見本 太郎', preview: '外壁の相談', handled: false, unread: true, canView: true });
  assert.equal(parseFormReceipt({ id: 'F3' })?.handled, null, '対応したかどうかが届かないときは、未対応と決めない');
  // larubot の本物の口（出荷 383・42 回目の 2）：名前と書き出しは null のことがある・handled は null（分からない）のことがある・can_view が false なら中身は届かない
  assert.deepEqual(parseFormReceipt({ id: 'F4', at: '2026-12-01T00:00:00Z', form: 'お問い合わせ', name: null, preview: null, handled: null, unread: false, can_view: false }),
    { id: 'F4', at: '2026-12-01T00:00:00.000Z', form: 'お問い合わせ', name: null, preview: null, handled: null, unread: false, canView: false });
  assert.equal(parseFormReceipt({ id: 'sample-f1', handled: false, unread: true })?.canView, true, 'can_view が届かないとき（前の形）は、見られるものとして扱う');
  // 受付を見られない人は 403：unavailable（口が無い）とは分ける（画面の記述から読み直さない。行を出さない）
  const denied = await createLaruData(async () => ({ status: 403, data: { error: 'forbidden' } })).formReceipts(CID);
  assert.deepEqual([denied.ok, !denied.ok && denied.reason], [false, 'denied']);
  const none = await createLaruData(async () => ({ status: 404, data: { error: 'not_found' } })).formReceipts(CID);
  assert.ok(!none.ok && none.reason === 'unavailable');
});

test('画面の記述から読む：フォームごとの受付の一覧（larubot の本物のフォームの画面から）', async () => {
  const s = server({ 'bot.crm.forms': list(['1', '2']), 'bot.crm.form?id=1': formWith([receipt('F3', '見本 太郎'), receipt('F1', '見本 次郎')]), 'bot.crm.form?id=2': formWith([]) });
  const r = await readFormBook(s.client, CID);
  assert.ok(r.ok);
  assert.deepEqual(s.calls, ['/api/v1/companies/cmp_a/app/screens/bot.crm.forms', '/api/v1/companies/cmp_a/app/screens/bot.crm.form?id=1', '/api/v1/companies/cmp_a/app/screens/bot.crm.form?id=2']);
  assert.deepEqual(r.value.forms.map((f) => [f.id, f.title, f.rows.map((x) => x.title), f.read]), [['1', 'フォーム 1', ['見本 太郎', '見本 次郎'], true], ['2', 'フォーム 2', [], true]]);
  assert.deepEqual(r.value.forms[0].rows[0].open, { kind: 'screen', screen: 'bot.crm.deal', params: { id: 'F3' } }, '押すと、larubot が決めた行き先（案件）を開く');
  const sc = bookScreen(r.value, new Set(['1/F3']));
  assert.deepEqual(sc.blocks.map((b) => [b.type, b.title, b.type === 'list' ? b.items.map((x) => [x.badge?.text ?? null, x.unread]) : null]), [['list', 'フォーム 1', [['新着', true], [null, false]]], ['list', 'フォーム 2', []]]);
});

test('画面の記述から読む：多いとき・一部が読めないとき・全部読めないとき・フォームが無いとき', async () => {
  const many = Array.from({ length: FORMS_MAX + 3 }, (_, i) => String(i + 1));
  const s = server({ 'bot.crm.forms': list(many), ...Object.fromEntries(many.slice(1).map((id) => [`bot.crm.form?id=${id}`, formWith([receipt(`F${id}`, '見本')])])) });
  const r = await readFormBook(s.client, CID);
  assert.ok(r.ok);
  assert.deepEqual([r.value.forms.length, r.value.rest, s.calls.length], [FORMS_MAX, 3, FORMS_MAX + 1], '受付まで読むのは決めた数まで');
  assert.deepEqual([r.value.forms[0].read, r.value.forms[1].read], [false, true], '読めなかったフォームだけ、そう出す');
  assert.match(bookScreen(r.value, new Set()).blocks.flatMap((b) => (b.type === 'list' ? [b.empty ?? ''] : []))[0], /読み込めませんでした/);
  const bad = await readFormBook(server({ 'bot.crm.forms': list(['1']) }).client, CID);
  assert.ok(!bad.ok, '1 つも読めないときは、失敗として出す');
  const none = await readFormBook(server({ 'bot.crm.forms': list([]) }).client, CID);
  assert.ok(none.ok && none.value.forms.length === 0 && none.value.rest === 0);
  const other = await readFormBook(server({ 'bot.crm.forms': { screen: 'bot.crm.forms', title: 'Web フォーム', blocks: [{ type: 'list', id: 'forms', items: [{ id: '1', title: 'お問い合わせ', open: { screen: 'bot.crm.form_detail', params: { id: '1' } } }] }] } }).client, CID);
  assert.ok(other.ok && other.value.forms.length === 0 && other.value.rest === 1, '行き先の形が変わっても、「フォームが無い」とは言わない');
});

test('新着：この端末でまだ見ていない受付だけ。はじめて・見本では数えない。控えるのは番号だけ', async () => {
  const read = async (rows: unknown[], sample = false) => { const r = await readFormBook(server({ 'bot.crm.forms': { ...list(['1']), sample }, 'bot.crm.form?id=1': formWith(rows) }).client, CID); assert.ok(r.ok); return r.value; };
  const first = await read([receipt('F1', '見本 次郎')]);
  assert.equal(freshKeys(first, readSeen(null)).size, 0);
  const kept = writeSeen(first, null);
  assert.equal(kept, '["1/F1"]');
  const next = await read([receipt('F2', '見本 太郎'), receipt('F1', '見本 次郎')]);
  assert.deepEqual([...freshKeys(next, readSeen(kept))], ['1/F2']);
  assert.equal(freshKeys(next, readSeen(writeSeen(next, readSeen(kept)))).size, 0);
  assert.equal(freshKeys(await read([receipt('F9', '見本')], true), readSeen(kept)).size, 0);
  assert.equal(readSeen('{こわれた'), null);
  assert.equal(readSeen('{"a":1}'), null);
  const many = writeSeen(first, new Set(Array.from({ length: 900 }, (_, i) => `1/X${i}`)));
  assert.ok((JSON.parse(many) as string[]).length <= 300 && many.includes('1/F1'), '新しい分を残して、古い分から落とす');
});

test('HP の画面から、電話・チャット・SEO の画面へ（laru）。HP の記述だけ・決めたサービスだけ', () => {
  assert.deepEqual(parseRef({ laru: { service: 'chat', screen: 'bot.crm.forms' } }, HP), { kind: 'laru', service: 'chat', screen: 'bot.crm.forms', params: {} });
  assert.deepEqual(parseRef({ laru: { service: 'call', screen: 'call.bookings', params: { month: '2026-12', n: 3 } } }, HP), { kind: 'laru', service: 'call', screen: 'call.bookings', params: { month: '2026-12', n: '3' } });
  assert.deepEqual(parseRef({ laru: { service: 'account', screen: 'account.team' } }, HP), { kind: 'laru', service: 'account', screen: 'account.team', params: {} }, '会社の設定・チーム（版 6 から）');
  for (const v of [{ laru: { service: 'admin', screen: 'account.team' } }, { laru: { service: 'chat', screen: '../x' } }, { laru: { service: 'chat' } }, { laru: 'chat' }, { laru: null }]) assert.equal(parseRef(v, HP), null, JSON.stringify(v));
  assert.equal(parseRef({ laru: { service: 'chat', screen: 'bot.crm.forms' } }, CID), null, 'larubot の記述では、自分の画面は screen で開く');
});

test('電話・チャット・SEO の画面から、HP の画面へ（laru の hp。larubot の版 3 から）。サイトは書かなくてよい', () => {
  assert.deepEqual(parseRef({ laru: { service: 'hp', screen: 'hp.booking' } }, CID), { kind: 'laru', service: 'hp', screen: 'hp.booking', params: {} });
  assert.deepEqual(parseRef({ laru: { service: 'hp', screen: 'hp.booking', params: { date: '2027-01-06' } } }, CID), { kind: 'laru', service: 'hp', screen: 'hp.booking', params: { date: '2027-01-06' } });
  for (const v of [{ service: 'hp', screen: 'bot.crm.forms' }, { service: 'hp', screen: 'hp/../x' }, { service: 'hp' }]) assert.equal(parseRef({ laru: v }, CID), null, JSON.stringify(v));
  assert.equal(parseRef({ laru: { service: 'hp', screen: 'hp.booking' } }, HP), null, 'HP の記述では、自分の画面は screen で開く');
  const main = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /ref\.kind === 'laru' && ref\.service === 'hp'[\s\S]{0,120}ref\.params\.site \?\? \(ref\.screen\.startsWith\('hp\.booking'\) \? null : hpSite\)/, 'いま選んでいるサイトを渡す。予約は、サーバーが選ぶ（AI が予約を入れるサイト）');
});

test('HP のメニューの「さがす」：ふだんの言葉・プランで使えない行も。メニューの一覧だけに効く', () => {
  const sc = parseScreen(HP, { screen: 'hp.home', title: 'さくら', blocks: [
    { type: 'list', id: 'menu-publish', title: 'サイト', items: [
      { id: 'publish', title: '公開', sub: '公開の準備', open: { screen: 'hp.publish' } }, { id: 'site', title: 'サイトの設定', sub: '名前・URL', open: { screen: 'hp.site' } },
      { id: 'manage', title: 'サイトの複製・削除', sub: 'このサイトを消す', open: { screen: 'hp.site.manage' } }, { id: 'domain', title: '独自ドメイン', open: { plans: 'hp' } }] },
    { type: 'list', id: 'sites', title: 'ほかのサイト', items: [{ id: 's2', title: '削除の会', open: { screen: 'hp.home' } }] }] }) as Screen;
  const menus = sc.blocks.filter(isMenuList);
  assert.equal(menus.length, 1);
  const names = (q: string) => menus[0].items.filter((_, i) => findRows(menus[0], q)[i]).map((r) => r.title);
  assert.deepEqual(names('消したい'), ['サイトの複製・削除']);
  assert.deepEqual(names('さくじょ'), [], '読みがなだけの言葉は、当てない（漢字の読みは持たない）');
  assert.deepEqual(names('ＵＲＬ'), ['サイトの設定', '独自ドメイン'], '全角・大文字でも当たる');
  assert.deepEqual(names('  '), ['公開', 'サイトの設定', 'サイトの複製・削除', '独自ドメイン']);
});

test('全部のサービスからさがす：題 → 説明 → 言いかえの順・空なら出さない', () => {
  const all = [{ title: 'フォームの受付', sub: '届いたもの', screen: 'app.forms', group: null, words: '問い合わせ' }, { title: 'サイトの設定', sub: '問い合わせの届け先', screen: 'hp.site', group: 'サイト' }, { title: '問い合わせ', sub: null, screen: 'hp.contacts', group: '応対' }, { title: '通知', sub: null, screen: 'app.push', group: null, words: 'お知らせ プッシュ' }];
  assert.deepEqual(findPlaces(all, '問い合わせ').map((x) => x.title), ['問い合わせ', 'サイトの設定', 'フォームの受付']);
  assert.deepEqual(findPlaces(all, 'プッシュ').map((x) => x.title), ['通知']);
  assert.deepEqual(findPlaces(all, ' '), []);
});

test('larubot の 41 回目：メニューの words と search も探す。search は、さがしたときだけ・メニューにある画面は二重に出さない', () => {
  // 41 回目の 3 章の例（そのまま）と、変な形のもの
  const m = parseMenu({ services: [{ service: 'call', groups: [{ title: '受付', items: [{ screen: 'call.settings', title: '受付設定', sub: '営業時間・お休み・挨拶・伺うこと', words: '営業時間 定休日 休み 祝日 挨拶' }] }] }],
    search: [{ service: 'call', screen: 'call.block', title: '着信拒否', sub: '設定の一覧の中', words: '迷惑電話 ブロック 非通知 出ない番号' }, { service: 'call', screen: 'call.settings', title: '受付設定（二重）' },
      { service: 'hp', screen: 'hp.x', title: '知らないサービス' }, { service: 'bot', screen: '../x', title: '変な名前' }, { service: 'bot', screen: 'bot.crm.contact.new', title: '顧客の登録' }, null] })!;
  assert.deepEqual(m.search?.map((x) => [x.service, x.item.screen]), [['call', 'call.block'], ['bot', 'bot.crm.contact.new']]);
  assert.equal(m.services[0].groups[0].items[0].words, '営業時間 定休日 休み 祝日 挨拶');
  const call = m.services[0].groups; const extra = m.search!.filter((x) => x.service === 'call').map((x) => x.item);
  const names = (q: string) => findMenu(call, q, extra).flatMap((g) => g.items.map((i) => `${g.title}:${i.title}`));
  assert.deepEqual(names('祝日'), ['受付:受付設定'], 'words だけにある言葉でも見つかる');
  assert.deepEqual(names('非通知'), ['ほかの画面:着信拒否']);
  assert.deepEqual(names('ブロック　迷惑'), ['ほかの画面:着信拒否'], '全部の言葉が入っている行だけ');
  assert.deepEqual(names(''), ['受付:受付設定'], '何も入れないときは、メニューに無い画面を出さない');
  assert.equal(parseMenu({ services: [] })?.search, undefined);
});
