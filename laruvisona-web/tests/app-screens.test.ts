import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createInternalApi, matchRoute, type ApiResult, type InternalApi } from '../lib/app-screens/internal-api.ts';
import { createRegistry, failFrom, need, type Env, type OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, doPath, longDate, oneLine, shortTime, toScreen, tokyoYmd, type Block, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { screensVersion } from '../lib/app-screens/serve.ts';
import { csvOf, setExportSender, type ExportMail } from '../lib/app-screens/export-mail.ts';
import { setSupportSender, type SupportMail } from '../lib/app-screens/support-mail.ts';
import { bucket } from '../lib/app-screens/hp/analytics.ts';
import { deliveryWarning } from '../lib/app-screens/hp/contacts.ts';
import { postalText } from '../lib/app-screens/hp/seo.ts';
import { mapEmbedUrl } from '../lib/map-embed.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリの画面の記述（HP：/api/app/screens・/api/app/do）。2026-12-17
// 本物の流れ（ログイン・DB・権限）は、隔離環境の tools/isolated/v2/app-screens-check.mjs で確かめる。ここは、決まりと組み立て。

const SITE = '11111111-1111-4111-8111-111111111111';
const SITE2 = '22222222-2222-4222-8222-222222222222';
const C1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-12-17T03:00:00Z');   // 日本の 12/17 12:00

type Call = { method: string; path: string; body?: unknown; opts?: { ownCompany?: boolean } };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const no = (status: number, data: unknown = {}): ApiResult => ({ status, ok: false, data });

/** 会社の契約の表だけを答える、にせの DB（readPlan が読む） */
function fakeDb(plan: { plan: string; subscription_status: string } | null) {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: plan, error: null }) };
  return { from: () => q };
}
function ctxOf(perm: 'admin' | 'member' | 'readonly', plan: { plan: string; subscription_status: string } | null = { plan: 'hp-bot-seo', subscription_status: 'active' }): HpContext {
  return {
    mode: 'larubot', user: { id: 'u1', email: 'owner@example.com' },
    scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm },
    db: fakeDb(plan) as never, service: () => fakeDb(plan) as never,
  };
}
const sites = [
  { id: SITE, name: 'さくら珈琲店', slug: 'sakura', industry: 'cafe', published: false, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-16T00:00:00Z', view_count: 120, custom_domain: null, settings_json: {} },
  { id: SITE2, name: '2 号店', slug: 'sakura-2', industry: 'cafe', published: true, created_at: '2026-12-02T00:00:00Z', updated_at: '2026-12-10T00:00:00Z', view_count: 5, custom_domain: 'shop.example.jp', settings_json: {} },
];
const contacts = [
  { id: C1, site_id: SITE, name: '山田 花子', email: 'hanako@example.com', phone: '090-0000-0001', message: '席の予約はできますか？\n土曜の 4 名です。', type: 'contact', read: false, created_at: '2026-12-17T01:30:00Z', crm_status: null, crm_tags: null, crm_note: null, crm_followup_at: null, extra_fields: { owner_email_status: 'not_configured', owner_email_id: 'x1' } },
  { id: C2, site_id: SITE, name: '佐藤 一郎', email: 'ichiro@example.com', phone: null, message: 'コーヒー豆の通販はありますか。', type: 'contact', read: true, created_at: '2026-12-15T01:30:00Z', crm_status: 'in_progress', crm_tags: ['VIP'], crm_note: 'メモ', crm_followup_at: '2026-12-16T00:00:00Z', extra_fields: null },
];
const PLACED = ['news', 'shop-grid', 'newsletter', 'member-gate', 'instagram'].map((type, i) => ({ id: `p${i}`, type, data: {} }));
function envOf(perm: 'admin' | 'member' | 'readonly', answer: (c: Call) => ApiResult | undefined, params: Record<string, string> = {}, plan?: { plan: string; subscription_status: string } | null) {
  const calls: Call[] = [];
  const api: InternalApi = async (method, path, body, opts) => {
    const c = { method, path, body, opts };
    calls.push(c);
    const a = answer(c);
    if (a) return a;
    if (method === 'GET' && path === '/api/sites') return ok({ sites });
    // サイト 1 つ（中身ごと）。機能の節は、もう全部ある（無いときの案内は、下の「節を足す」の試験で見る）
    // ?changes=1：公開中のサイトで、保存した内容が公開したときと違うか（ここでは「確かめられない」＝ null。違うときの画面は、下の試験で答えを決める）
    const one = method === 'GET' ? /^\/api\/sites\/([0-9a-f-]{36})(\?changes=1)?$/.exec(path) : null;
    const mine = one && sites.find((x) => x.id === one[1]);
    if (mine) return ok({ site: { ...mine, blocks_json: PLACED }, content_version: 'v-1', ...(one[2] ? { unpublished_changes: null } : {}) });
    if (method === 'GET' && path.startsWith('/api/contacts')) return ok({ contacts });
    if (method === 'GET' && path.startsWith('/api/sites/analytics')) return ok({ data: { [SITE]: [], [SITE2]: [] }, days: [] });
    return no(404, { error: 'Not found' });
  };
  const env: Env = { api, ctx: ctxOf(perm, plan), params, now: NOW, ver: 2 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}, ids: string[] = []): OpEnv => ({ ...env, values, ids, body: {} });
const block = <T extends Block['type']>(sc: Screen, type: T, pick: (b: Extract<Block, { type: T }>) => boolean = () => true) =>
  sc.blocks.find((b): b is Extract<Block, { type: T }> => b.type === type && pick(b as Extract<Block, { type: T }>));
const allActions = (sc: Screen) => [...(sc.actions ?? []), ...sc.blocks.flatMap((b) => (b.type === 'buttons' ? b.items : b.type === 'note' && b.action ? [b.action] : []))];
/** 回数の数え上げ（claimPublicRate）が答える値だけを決めた、にせの DB */
const withRate = (env: Env, allowed: boolean | null = true): Env => ({ ...env, ctx: { ...env.ctx, service: () => ({ rpc: async () => ({ data: allowed, error: null }) }) as never } });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };

test('道の組み立て：保存・実行の口は /api/app/do/ の下。空の値は付けない', () => {
  assert.equal(doPath('contacts.update', { site: SITE, id: C1 }), `/api/app/do/contacts.update?site=${SITE}&id=${C1}`);
  assert.equal(doPath('site.publish', { site: SITE, version: null }), `/api/app/do/site.publish?site=${SITE}`);
  assert.equal(doPath('x'), '/api/app/do/x');
  assert.deepEqual(toScreen('hp.contacts', { site: SITE, q: '' }), { screen: 'hp.contacts', params: { site: SITE } });
  assert.deepEqual(toScreen('hp.home'), { screen: 'hp.home' });
});

test('表示の道具：日本の時刻で出す。1 行にまとめる', () => {
  assert.equal(shortTime('2026-12-16T15:05:00Z'), '12/17 0:05');
  assert.equal(longDate('2026-12-16T15:05:00Z'), '2026年12月17日');
  assert.equal(tokyoYmd(new Date('2026-12-16T15:05:00Z')), '2026-12-17');
  assert.equal(shortTime('x'), '');
  assert.equal(oneLine('a\n  b\tc', 80), 'a b c');
  assert.equal(oneLine('あ'.repeat(100), 10).length, 10);
});

test('今ある API の表：道の形を当てる。[id] の位置の値を取り出す。変な値は当てない', () => {
  const table = [['/api/sites', 0], ['/api/sites/[id]', 0], ['/api/sites/[id]/versions/[versionId]', 0]] as const;
  assert.deepEqual(matchRoute('/api/sites', table), { index: 0, params: {} });
  assert.deepEqual(matchRoute(`/api/sites/${SITE}`, table), { index: 1, params: { id: SITE } });
  assert.deepEqual(matchRoute(`/api/sites/${SITE}/versions/v1`, table), { index: 2, params: { id: SITE, versionId: 'v1' } });
  assert.equal(matchRoute('/api/sites/a/b', table), null);
  assert.equal(matchRoute('/api/sites/..', table), null);
  assert.equal(matchRoute('/api/sites/a%2Fb', table), null, '区切りを含む値');
  assert.equal(matchRoute('/api/sites/%E0%A4%A', table), null, '読めない値');
  assert.equal(matchRoute('/api/admin/users', table), null, '表に無い API');
});

test('今ある API を呼ぶ：同じ要求のヘッダー（ログイン・会社）を渡す。長さ・種類は作り直す。表に無い API は呼べない', async () => {
  const seen: Array<{ url: string; method: string; auth: string | null; cid: string | null; type: string | null; len: string | null; body: string; params: Record<string, string> }> = [];
  const handler = async (req: Request, c: { params: Promise<Record<string, string>> }) => {
    seen.push({ url: req.url, method: req.method, auth: req.headers.get('authorization'), cid: req.headers.get('x-laru-cid'), type: req.headers.get('content-type'), len: req.headers.get('content-length'), body: await req.text(), params: await c.params });
    return new Response(JSON.stringify({ ok: true }), { status: 201 });
  };
  const table: Array<[string, () => Promise<unknown>]> = [['/api/contacts', async () => ({ GET: handler, PATCH: handler })], ['/api/sites/[id]', async () => ({ GET: handler })]];
  const req = new Request('https://laruvisona.jp/api/app/do/contacts.update?site=s', { method: 'PATCH', headers: { authorization: 'Bearer a.b.c', 'x-laru-cid': 'cmp_a', 'content-type': 'application/json', 'content-length': '999' }, body: '{}' });
  const api = createInternalApi(req, { cid: 'cmp_a', table });
  const r = await api('PATCH', '/api/contacts', { id: C1, read: true });
  assert.deepEqual(r, { status: 201, ok: true, data: { ok: true } });
  assert.equal(seen[0].url, 'https://laruvisona.jp/api/contacts');
  assert.equal(seen[0].auth, 'Bearer a.b.c');
  assert.equal(seen[0].cid, 'cmp_a');
  assert.equal(seen[0].type, 'application/json');
  assert.equal(seen[0].len, null, '元の要求の長さは渡さない');
  assert.equal(seen[0].body, JSON.stringify({ id: C1, read: true }));
  await api('GET', `/api/sites/${SITE}?x=1`);
  assert.deepEqual(seen[1].params, { id: SITE });
  assert.equal(seen[1].url, `https://laruvisona.jp/api/sites/${SITE}?x=1`);
  assert.equal(seen[1].type, null, '中身の無い要求には、種類を付けない');
  assert.equal((await api('DELETE', '/api/contacts')).status, 405, 'その方法の無い API');
  await assert.rejects(() => api('GET', '/api/admin/users'), /表に無い API/);

  // 読む要求（会社の印が無い）の中の小さな書き込み：いまのトークンの会社を付ける。付けると言わなければ、付けない
  const get = new Request('https://laruvisona.jp/api/app/screens/hp.contact', { headers: { authorization: 'Bearer a.b.c' } });
  const api2 = createInternalApi(get, { cid: 'cmp_a', table });
  await api2('PATCH', '/api/contacts', { id: C1, read: true }, { ownCompany: true });
  assert.equal(seen.at(-1)?.cid, 'cmp_a');
  await api2('PATCH', '/api/contacts', { id: C1, read: true });
  assert.equal(seen.at(-1)?.cid, null);
});

test('登録：名前で引く。方法の違う操作・知らない名前は「使えない」。同じ名前は 2 つ置けない', async () => {
  const reg = createRegistry([{ screens: { 'a.b': async () => ({ screen: 'a.b', title: 'A', blocks: [] }) }, ops: { 'a.save': { method: 'PUT', run: async () => ({ message: 'ok' }) } } }]);
  const { env } = envOf('admin', () => undefined);
  assert.equal((await reg.screen('a.b', env)).title, 'A');
  assert.equal((await failOf(reg.screen('a.c', env))).status, 404);
  assert.equal((await failOf(reg.screen('../x', env))).status, 404);
  assert.deepEqual(await reg.run('a.save', 'PUT', op(env)), { message: 'ok' });
  assert.equal((await failOf(reg.run('a.save', 'POST', op(env)))).status, 404);
  assert.throws(() => createRegistry([{ screens: { x: async () => ({ screen: 'x', title: 'x', blocks: [] }) } }, { screens: { x: async () => ({ screen: 'x', title: 'x', blocks: [] }) } }]), /重なって/);
  // HP の登録：この版で出す画面と操作
  for (const name of ['hp.home', 'hp.contacts', 'hp.contact', 'hp.publish', 'hp.site', 'hp.versions', 'hp.share', 'hp.analytics', 'hp.domain', 'hp.blog', 'hp.post', 'hp.seo']) assert.ok(hpRegistry.hasScreen(name), name);
  for (const name of ['contacts.update', 'contacts.reply', 'contacts.delete', 'site.publish', 'site.unpublish', 'site.update', 'site.slug', 'site.restore']) assert.ok(hpRegistry.opNames().includes(name), name);
});

test('今ある API の断りを、アプリへの断りに直す：日本語の文はそのまま・英語の文は決まった文に', () => {
  const a = failFrom(no(403, { error: 'この会社では閲覧のみの権限です。保存・変更はできません', code: 'perm_readonly' }));
  assert.equal(a.status, 403);
  assert.equal(a.description, 'この会社では閲覧のみの権限です。保存・変更はできません。');
  assert.equal(a.extra.code, 'perm_readonly');
  assert.equal(failFrom(no(404, { error: 'Site not found' })).description, '見つかりませんでした（消されたか、見られなくなっています）。');
  assert.equal(failFrom(no(404, { error: 'Not found' }), 'サイトが見つかりませんでした。').description, 'サイトが見つかりませんでした。');
  assert.equal(failFrom(no(500, { error: 'boom' })).status, 503, '知らない失敗は 503');
  assert.equal(failFrom(no(500, { error: 'boom' }), '商品を読み込めませんでした').description, '商品を読み込めませんでした。時間をおいて、もう一度お試しください。', 'こちらの都合の失敗には、次にすることを足す');
  assert.equal(failFrom(no(409, { error: 'もう使われています' })).description, 'もう使われています。', '言い切る形にそろえる');
  assert.equal(failFrom(no(428, { error: 'version_required', message: 'この画面は古い版です。' })).description, 'この画面は古い版です。');
  assert.equal(failFrom(no(402, {})).status, 403);
  assert.throws(() => need(no(409, { error: '会社が切り替わっています。', code: 'company_changed' })), (e) => e instanceof AppFail && e.status === 409 && e.extra.code === 'company_changed');
  assert.deepEqual(need(ok({ a: 1 })), { a: 1 });
});

test('ホーム：選んだサイト（無ければ、いちばん新しいサイト）。押せるもの・アドバイス・数字・メニュー・ほかのサイト', async () => {
  const { env } = envOf('admin', (c) => (c.path.startsWith('/api/sites/analytics') ? ok({ data: { [SITE]: [{ date: '2026-12-16', views: 3 }, { date: '2026-12-17', views: 4 }] } }) : undefined), { site: SITE });
  const sc = await hpRegistry.screen('hp.home', env);
  assert.equal(sc.title, 'さくら珈琲店');
  assert.match(sc.sub ?? '', /非公開/);
  // まだ公開していないサイト：いちばん上は「公開する」（公開の準備の画面へ）。すぐ下に、編集・プレビュー・ページとデザイン。「サイトを見る」は出さない
  assert.deepEqual(sc.actions?.map((a) => [a.label, a.style, a.open]), [['公開する', 'primary', { screen: 'hp.publish', params: { site: SITE } }]]);
  const under = sc.blocks[0];
  assert.deepEqual(under.type === 'buttons' && under.items.map((a) => [a.label, a.style]), [['編集する', 'secondary'], ['プレビュー', 'secondary'], ['ページとデザイン', 'secondary']]);
  assert.deepEqual(under.type === 'buttons' && under.items[0].open, { native: 'hp.editor', id: SITE });
  assert.ok((sc.actions?.length ?? 0) <= 4 && under.type === 'buttons' && under.items.length <= 6, 'アプリが出せる数まで');
  const notes = sc.blocks.filter((b) => b.type === 'note');
  assert.equal(notes.length, 2, 'アドバイスは 2 つまで');
  assert.equal(notes[0].type === 'note' && notes[0].title, '未読のお問い合わせが1件あります');
  // まだ公開していないサイト：公開までにすること（済んだものには印）。最後は、いつも「公開する」
  const steps = block(sc, 'steps')!;
  assert.equal(sc.blocks[2], steps, 'ボタンとご契約の行のすぐ下に出す');
  assert.equal(steps.title, '公開までにすること');
  assert.deepEqual(steps.items.map((i) => [i.title, i.done]), [['サイトの下書きを作る', true], ['例文を、自分の言葉にする', true], ['最初の画面の写真を替える', false], ['公開する', false]]);
  assert.deepEqual(steps.items[2].action?.open, { native: 'hp.editor', id: SITE, focus: 'photo' });
  assert.deepEqual(steps.items[3].action?.open, { screen: 'hp.publish', params: { site: SITE } });
  const stats = block(sc, 'stats');
  assert.deepEqual(stats?.items.map((i) => i.value), ['7', '1', '120']);
  assert.equal(block(sc, 'chart')?.series[0].values.join(','), '3,4');
  const rows = sc.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  const contactsRow = rows.find((r) => r.id === 'contacts');
  assert.deepEqual(contactsRow?.open, { screen: 'hp.contacts', params: { site: SITE } });
  assert.equal(contactsRow?.badge?.text, '1');
  const other = block(sc, 'list', (b) => b.id === 'sites');
  assert.equal(other?.items[0].title, '2 号店');
  assert.equal(other?.items[0].sub, 'shop.example.jp', '独自ドメインのサイトは、そのドメイン');
  assert.ok(allActions(sc).some((a) => a.label === '新しいサイトを作る'), '上限（3 サイト）まで作れる');

  // サイトを選ばない・知らないサイト：いちばん新しいサイト
  assert.equal((await hpRegistry.screen('hp.home', envOf('admin', () => undefined).env)).title, 'さくら珈琲店');
  assert.equal((await hpRegistry.screen('hp.home', envOf('admin', () => undefined, { site: 'x' }).env)).title, 'さくら珈琲店');
  // 公開中のサイト
  const pub = await hpRegistry.screen('hp.home', envOf('member', () => undefined, { site: SITE2 }).env);
  assert.equal(pub.sub, '公開中・shop.example.jp');
  // 公開したばかり（まだあまり見られていない・問い合わせもほとんど無い）：公開したら、次にすること。落ち着いたら出さない
  const next = block(pub, 'steps')!;
  assert.equal(next.title, '公開したら、次にすること');
  assert.equal(pub.blocks[2], next, 'ボタンとご契約の行のすぐ下に出す');
  assert.deepEqual(next.items.map((i) => i.action?.label), ['サイトを見る', 'URL と QR コード', '登録のしかたを見る']);
  assert.deepEqual(next.items[1].action?.open, { screen: 'hp.share', params: { site: SITE2 } });
  assert.deepEqual(next.items[2].action?.open, { screen: 'hp.gsc', params: { site: SITE2 } });
  assert.ok(!pub.blocks.some((b) => b.type === 'note' && b.title === 'ボタンの言葉を見直す'), '言葉の見直しは、見てもらってから');
  const seen = await hpRegistry.screen('hp.home', envOf('member', (c) => (c.path === '/api/sites' ? ok({ sites: sites.map((s) => ({ ...s, view_count: 50 })) }) : undefined), { site: SITE2 }).env);
  assert.equal(block(seen, 'steps'), undefined, '50 回見られたら、出さない');
  // 公開中のサイト：いちばん上は「編集する」。すぐ下に「サイトを見る」と「公開し直す」、「ページとデザイン」と「プレビュー」
  assert.deepEqual(pub.actions?.map((a) => [a.label, a.style]), [['編集する', 'primary']]);
  const pubUnder = pub.blocks[0];
  assert.deepEqual(pubUnder.type === 'buttons' && pubUnder.items.map((a) => [a.label, a.style]), [['サイトを見る', 'secondary'], ['公開し直す', 'secondary'], ['ページとデザイン', 'secondary'], ['プレビュー', 'secondary']]);
  assert.deepEqual(pubUnder.type === 'buttons' && [pubUnder.items[0].open, pubUnder.items[1].open], [{ url: 'https://shop.example.jp' }, { screen: 'hp.publish', params: { site: SITE2 } }]);
  // ご契約中の会社：いちばん上に、いまのプランと、プランの画面への入口（1 行）。「有料プランで使えます」の知らせは出さない
  const planRow = block(pub, 'list', (b) => b.id === 'plan')!;
  assert.equal(pub.blocks[1], planRow, 'ボタンのすぐ下');
  assert.deepEqual(planRow.items.map((r) => [r.title, r.sub, r.open]), [['プラン：HP + Bot + SEO', '変更・解約・購入の復元', { plans: 'hp' }]]);
  assert.ok(!pub.blocks.some((b) => b.type === 'note' && b.title === '公開は、有料プランで使えます'));
  assert.ok(!allActions(pub).some((a) => a.label === '新しいサイトを作る'), 'サイトを作るのは管理者だけ');
});

test('ホーム：公開中のサイトで、保存した変更がまだ公開されていないときは、いちばん上で知らせる（確かめられたときだけ）', async () => {
  // GET /api/sites/[id]?changes=1 の unpublished_changes：true＝違う・false＝同じ・null＝分からない（lib/unpublished-changes.ts）
  const home = (changes: boolean | null | 'fail', site = SITE2) => {
    const x = envOf('admin', (c) => {
      if (c.method !== 'GET' || c.path !== `/api/sites/${site}?changes=1`) return undefined;
      return changes === 'fail' ? no(503, { error: 'サイトを読み込めませんでした' }) : ok({ site: { ...sites.find((y) => y.id === site)!, blocks_json: PLACED }, content_version: 'v-1', unpublished_changes: changes });
    }, { site });
    return hpRegistry.screen('hp.home', x.env).then((sc) => ({ sc, calls: x.calls }));
  };
  const noteOf = (sc: Screen) => sc.blocks.find((b) => b.type === 'note' && b.title === '保存した変更が、まだ公開されていません');
  const under = (sc: Screen) => { const b = block(sc, 'buttons'); return b ? b.items.map((a) => a.label) : []; };

  const pending = await home(true);
  assert.equal(pending.sc.blocks[0], noteOf(pending.sc), 'いちばん上（ボタンのまとまりより前）');
  const n = pending.sc.blocks[0];
  assert.deepEqual(n.type === 'note' && [n.tone, n.text, n.action?.label, n.action?.style, n.action?.open], ['warn', '公開中のサイトは、前に公開したときの内容のままです。', '公開し直す', 'primary', { screen: 'hp.publish', params: { site: SITE2 } }]);
  assert.deepEqual(under(pending.sc), ['サイトを見る', 'ページとデザイン', 'プレビュー'], '同じ「公開し直す」を、2 つ並べない');
  assert.equal(allActions(pending.sc).filter((a) => a.label === '公開し直す').length, 1);
  assert.deepEqual(pending.sc.actions?.map((a) => a.label), ['編集する'], 'いちばん上のボタンは、変えない');
  assert.equal(pending.sc.sub, '公開中・shop.example.jp');
  assert.equal(pending.calls.filter((c) => c.path.startsWith(`/api/sites/${SITE2}`) && !c.path.endsWith('/price-day')).length, 1, '中身を読むのは 1 回（公開したばかりの手順も、同じ読みを使う）');
  assert.ok(block(pending.sc, 'steps'), '公開したばかりの手順は、そのまま出る');

  for (const answer of [false, null, 'fail'] as const) {
    const x = await home(answer);
    assert.equal(noteOf(x.sc), undefined, `知らせを出さない：${answer}`);
    assert.deepEqual(under(x.sc), ['サイトを見る', '公開し直す', 'ページとデザイン', 'プレビュー']);
    assert.equal(x.sc.blocks[0].type, 'buttons');
  }
  // 読めなかったとき：画面は出す（知らせと、公開したばかりの手順が出ないだけ）
  assert.equal(block((await home('fail')).sc, 'steps'), undefined);
  // まだ公開していないサイト：中身を読みに行かない（知らせも出さない）
  const draft = await home(true, SITE);
  assert.equal(noteOf(draft.sc), undefined);
  assert.ok(!draft.calls.some((c) => c.path === `/api/sites/${SITE}?changes=1`));
});

test('ホーム：サイトが無い会社には、作る入口だけ（管理者）。無料の会社は、サイトは 1 つまで', async () => {
  const empty = await hpRegistry.screen('hp.home', envOf('admin', (c) => (c.path === '/api/sites' ? ok({ sites: [] }) : undefined)).env);
  assert.equal(empty.blocks.length, 1);
  assert.deepEqual(empty.blocks[0].type === 'note' && empty.blocks[0].action?.open, { native: 'hp.new-site', id: 'new' });
  const member = await hpRegistry.screen('hp.home', envOf('member', (c) => (c.path === '/api/sites' ? ok({ sites: [] }) : undefined)).env);
  assert.equal(member.blocks[0].type === 'note' && member.blocks[0].action, undefined);
  assert.match(member.blocks[0].type === 'note' ? member.blocks[0].text : '', /会社の管理者です/);
  const free = await hpRegistry.screen('hp.home', envOf('admin', (c) => (c.path === '/api/sites' ? ok({ sites: [sites[0]] }) : undefined), {}, null).env);
  assert.ok(!allActions(free).some((a) => a.label === '新しいサイトを作る'));
  // 無料の会社：いちばん上で「公開は、有料プランで使えます」と知らせて、プランの画面へ。ご契約の行にも印
  const top = free.blocks[1];
  assert.equal(free.blocks[0].type, 'buttons');
  assert.deepEqual(top.type === 'note' && [top.title, top.action?.label, top.action?.style, top.action?.open], ['公開は、有料プランで使えます', 'プランを見る', 'primary', { plans: 'hp' }]);
  assert.equal(free.blocks[2].type, 'steps', '知らせのすぐ下に、公開までにすること');
  assert.equal(block(free, 'list', (b) => b.id === 'plan'), undefined, '無料の会社には、知らせだけ（入口を 2 つ並べない）');
});

test('問い合わせの一覧：未読・札・さがす・しぼり込み・続き。まとめての操作は、書ける人にだけ', async () => {
  const many = Array.from({ length: 65 }, (_, i) => ({ ...contacts[1], id: `${String(i).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, name: `人 ${i}`, crm_followup_at: null }));
  const { env } = envOf('admin', () => undefined, { site: SITE });
  const sc = await hpRegistry.screen('hp.contacts', env);
  const list = block(sc, 'list')!;
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0].unread, true);
  assert.deepEqual(list.items[0].badge, { text: '新規', tone: 'solid' });
  assert.equal(list.items[0].sub, '席の予約はできますか？ 土曜の 4 名です。', '改行は 1 行に');
  assert.deepEqual(list.items[1].badge, { text: '連絡する日', tone: 'solid' }, '連絡する日が過ぎた分');
  assert.equal(list.items[0].meta, '12/17 10:30');
  assert.deepEqual(list.bulk?.map((a) => a.label), ['対応中にする', '完了にする']);
  assert.equal(list.filters?.length, 3, '期限の来ているものがあるときだけ、フォローのしぼり込みを出す');
  assert.equal(block(sc, 'stats')?.items.find((i) => i.label === '連絡する日')?.value, '1');

  const q = await hpRegistry.screen('hp.contacts', envOf('admin', () => undefined, { site: SITE, q: 'vip' }).env);
  assert.deepEqual(block(q, 'list')?.items.map((r) => r.id), [C2], 'タグでもさがせる（大文字と小文字を分けない）');
  const st = await hpRegistry.screen('hp.contacts', envOf('admin', () => undefined, { site: SITE, status: 'new' }).env);
  assert.deepEqual(block(st, 'list')?.items.map((r) => r.id), [C1]);
  const none = await hpRegistry.screen('hp.contacts', envOf('admin', () => undefined, { site: SITE, q: 'どこにも無い言葉' }).env);
  assert.equal(block(none, 'list')?.empty, '条件に合う問い合わせは、ありません。');

  const page1 = await hpRegistry.screen('hp.contacts', envOf('readonly', (c) => (c.path.startsWith('/api/contacts') ? ok({ contacts: many }) : undefined), { site: SITE }).env);
  assert.equal(block(page1, 'list')?.items.length, 30);
  assert.equal(block(page1, 'list')?.next, '30');
  assert.deepEqual(block(page1, 'list')?.bulk, [], '閲覧のみの人には、まとめての操作を出さない');
  const page3 = await hpRegistry.screen('hp.contacts', envOf('readonly', (c) => (c.path.startsWith('/api/contacts') ? ok({ contacts: many }) : undefined), { site: SITE, before: '60', list: 'contacts' }).env);
  assert.equal(block(page3, 'list')?.items.length, 5);
  assert.equal(block(page3, 'list')?.next, null);

  assert.equal((await failOf(hpRegistry.screen('hp.contacts', envOf('admin', () => undefined, { site: 'not-a-uuid' }).env))).status, 404);
});

test('問い合わせの 1 件：開くと既読にする（書ける人だけ・いまの会社として）。内容 → 返す → 記録 → 削除の順', async () => {
  const { env, calls } = envOf('admin', (c) => (c.method === 'PATCH' ? ok({ ok: true }) : undefined), { site: SITE, id: C1 });
  const sc = await hpRegistry.screen('hp.contact', env);
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.deepEqual(patch?.body, { id: C1, read: true });
  assert.deepEqual(patch?.opts, { ownCompany: true });
  assert.deepEqual(sc.blocks.map((b) => b.type), ['note', 'kv', 'text', 'buttons', 'form', 'kv', 'buttons'], '通知が届いたかの記録は、最後の方に出す');
  assert.match(sc.blocks[0].type === 'note' ? sc.blocks[0].text : '', /メール配信が未設定/);
  const kv = block(sc, 'kv')!;
  assert.deepEqual(kv.rows.map((r) => r.label), ['お名前', 'メールアドレス', '電話番号', '種類', '受付']);
  const facts = sc.blocks[5].type === 'kv' ? sc.blocks[5] : null;
  assert.deepEqual([facts?.title, facts?.rows.map((r) => [r.label, r.value])], ['通知の記録', [['お店への通知メール', '未設定のため送信していません']]], '控えの番号は出さない');
  const reply = sc.blocks[3].type === 'buttons' ? sc.blocks[3].items : [];
  assert.deepEqual(reply.map((a) => a.label), ['メールで返信する', '電話をかける', 'AI で要約する', '返信の定型文を直す']);
  assert.equal(reply[0].input?.[0].type, 'textarea');
  assert.deepEqual(reply[1].open, { tel: '090-0000-0001' });
  const form = block(sc, 'form')!;
  assert.deepEqual(form.fields.map((f) => f.key), ['crm_status', 'crm_tags', 'crm_note', 'crm_followup_at']);
  assert.equal(form.submit?.path, `/api/app/do/contacts.update?site=${SITE}&id=${C1}`);

  const ro = envOf('readonly', () => undefined, { site: SITE, id: C1 });
  const view = await hpRegistry.screen('hp.contact', ro.env);
  assert.ok(!ro.calls.some((c) => c.method === 'PATCH'), '閲覧のみの人では、既読にしない');
  assert.deepEqual(view.blocks.map((b) => b.type), ['note', 'kv', 'text', 'buttons', 'kv'], '入力・削除は出さない');
  assert.deepEqual(view.blocks[3].type === 'buttons' && view.blocks[3].items.map((a) => a.label), ['電話をかける']);
  assert.ok(block(view, 'kv')?.rows.some((r) => r.label === '対応状態'), '変えられない人には、対応状態を表で出す');

  const member = await hpRegistry.screen('hp.contact', envOf('member', (c) => (c.method === 'PATCH' ? ok({}) : undefined), { site: SITE, id: C2 }).env);
  assert.ok(!allActions(member).some((a) => a.label === '削除する'), '削除は管理者だけ');
  assert.ok(member.blocks.some((b) => b.type === 'note' && /次に連絡する日/.test(b.text)));
  assert.equal((await failOf(hpRegistry.screen('hp.contact', envOf('admin', () => undefined, { site: SITE, id: SITE2 }).env))).status, 404, 'このサイトに無い問い合わせ');
});

test('問い合わせの保存：送られた項目だけを、今ある API へ渡す。形の違う値は、項目ごとに断る', async () => {
  const a = envOf('admin', (c) => (c.method === 'PATCH' ? ok({ ok: true }) : undefined), { site: SITE, id: C1 });
  assert.deepEqual(await hpRegistry.run('contacts.update', 'PATCH', op(a.env, { crm_note: ' 折り返す ' })), { message: '保存しました。' });
  assert.deepEqual(a.calls.at(-1)?.body, { id: C1, crm_note: ' 折り返す ' });
  await hpRegistry.run('contacts.update', 'PATCH', op(a.env, { crm_status: 'done', crm_tags: [' VIP ', '', '既存顧客'], crm_followup_at: null }));
  assert.deepEqual(a.calls.at(-1)?.body, { id: C1, crm_status: 'done', crm_tags: ['VIP', '既存顧客'], crm_followup_at: null });
  await hpRegistry.run('contacts.update', 'PATCH', op(a.env, { crm_followup_at: '2026-12-20T01:00:00.000Z' }));
  assert.deepEqual(a.calls.at(-1)?.body, { id: C1, crm_followup_at: '2026-12-20T01:00:00.000Z' });
  assert.deepEqual((await failOf(hpRegistry.run('contacts.update', 'PATCH', op(a.env, { crm_status: 'x' })))).extra.fields, { crm_status: '対応状態を選んでください。' });
  assert.ok((await failOf(hpRegistry.run('contacts.update', 'PATCH', op(a.env, { crm_followup_at: 'いつか' })))).extra.fields?.crm_followup_at);
  assert.equal((await failOf(hpRegistry.run('contacts.update', 'PATCH', op(a.env, {})))).status, 400, '変更なし');
  // 今ある API が断ったら、その文のまま断る
  const ro = envOf('readonly', (c) => (c.method === 'PATCH' ? no(403, { error: 'この会社では閲覧のみの権限です。保存・変更はできません。', code: 'perm_readonly' }) : undefined), { site: SITE, id: C1 });
  const f = await failOf(hpRegistry.run('contacts.update', 'PATCH', op(ro.env, { crm_note: 'x' })));
  assert.equal(f.status, 403);
  assert.match(f.description, /閲覧のみ/);
});

test('問い合わせ：返信・まとめて状態を変える（このサイトのものだけ）・削除', async () => {
  const a = envOf('admin', (c) => (c.method === 'POST' && c.path === '/api/crm/reply' ? ok({ ok: true }) : c.method === 'PATCH' || c.method === 'DELETE' ? ok({ ok: true }) : undefined), { site: SITE, id: C1 });
  const replied = await hpRegistry.run('contacts.reply', 'POST', op(a.env, { message: ' ありがとうございます。 ' }));
  assert.deepEqual([replied.message, replied.screen?.screen], ['返信を送りました。', 'hp.contact']);
  assert.deepEqual(a.calls.find((c) => c.path === '/api/crm/reply')?.body, { contactId: C1, message: 'ありがとうございます。' });
  // 送った中身の控えと「対応中」への変更は、返信の API がする（Web と同じ）
  assert.ok(!a.calls.some((c) => c.method === 'PATCH' && (c.body as { crm_status?: string })?.crm_status));
  assert.ok((await failOf(hpRegistry.run('contacts.reply', 'POST', op(a.env, { message: '  ' })))).extra.fields?.message);
  const limited = envOf('admin', (c) => (c.path === '/api/crm/reply' ? no(429, { error: '送信回数が上限に達しました。時間をおいてお試しください' }) : undefined), { site: SITE, id: C1 });
  assert.equal((await failOf(hpRegistry.run('contacts.reply', 'POST', op(limited.env, { message: 'こんにちは' })))).status, 429);

  const b = envOf('admin', (c) => (c.method === 'PATCH' ? ok({}) : undefined), { site: SITE, status: 'done' });
  const done = await hpRegistry.run('contacts.bulk-status', 'POST', op(b.env, {}, [C1, C2, SITE2, 'x']));
  assert.equal(b.calls.filter((c) => c.method === 'PATCH').length, 2, 'このサイトに無いもの・形の違うものには、書かない');
  assert.match(done.message ?? '', /2 件を更新しました（1 件は更新できませんでした）/);
  assert.equal((await failOf(hpRegistry.run('contacts.bulk-status', 'POST', op(b.env, {}, [])))).status, 400);
  assert.equal((await failOf(hpRegistry.run('contacts.bulk-status', 'POST', op(envOf('admin', () => undefined, { site: SITE, status: 'x' }).env, {}, [C1])))).status, 400);

  const d = envOf('admin', (c) => (c.method === 'DELETE' ? ok({ ok: true }) : undefined), { site: SITE, id: C2 });
  assert.deepEqual(await hpRegistry.run('contacts.delete', 'DELETE', op(d.env)), { message: '削除しました。' });
  assert.equal(d.calls.at(-1)?.path, `/api/contacts?id=${C2}`);
});

test('通知メールの知らせ：届かなかった・未設定・送れなかった', () => {
  assert.match(deliveryWarning({ owner_email_status: 'bounced' }), /宛先まで届きませんでした/);
  assert.match(deliveryWarning({ customer_email_status: 'not_configured' }), /メール配信が未設定/);
  assert.match(deliveryWarning({ owner_email_status: 'failed' }), /送れませんでした/);
  assert.equal(deliveryWarning({ owner_email_status: 'delivered', customer_email_status: 'accepted' }), '');
  assert.equal(deliveryWarning(null), '');
});

const fullSite = (o: Record<string, unknown> = {}) => ({ ...sites[0], blocks_json: { v: 2, pages: [{ id: 'p', name: 'トップページ', path: '/', blocks: [] }] }, seo_json: { title: '', description: '駅前の珈琲店' }, ...o });

test('公開したら、次にすること：フォームの有無・届いた数・検索の設定に合わせる。公開の画面にも出す', async () => {
  const page = (type: string) => ({ v: 2, pages: [{ id: 'p', name: 'トップページ', path: '/', blocks: [{ id: 'b', type, data: {} }] }] });
  const show = async (o: Record<string, unknown>, got: unknown[] = []) => {
    const sc = await hpRegistry.screen('hp.publish', envOf('admin', (c) => (c.method === 'GET' && c.path.split('?')[0] === `/api/sites/${SITE}` ? ok({ site: fullSite({ published: true, view_count: 3, settings_json: { notifyEmail: 'shop@example.com' }, ...o }), content_version: 'a'.repeat(32) })
      : c.method === 'GET' && c.path.startsWith('/api/contacts') ? ok({ contacts: got }) : undefined), { site: SITE }).env);
    return sc.blocks.find((b) => b.type === 'steps' && b.title === '公開したら、次にすること') as Extract<Block, { type: 'steps' }> | undefined;
  };
  const fresh = (await show({ blocks_json: page('contact') }))!;
  assert.deepEqual(fresh.items.map((i) => [i.title, i.done]), [['自分で 1 通送って、届くか確かめる', false], ['お店の人やお客さまに知らせる', false], ['Google に見つけてもらう', false]]);
  assert.match(fresh.items[0].text ?? '', /shop@example\.com へ届きます/);
  const tried = (await show({ blocks_json: page('booking') }, [contacts[0]]))!;
  assert.equal(tried.items[0].done, true, '1 通届いたら、済み'); assert.equal(tried.items[0].action, undefined);
  assert.equal((await show({ blocks_json: page('heading') }))!.items[0].title, '公開したサイトを見てみる', '送る欄が無いサイト');
  assert.equal((await show({ settings_json: { noIndex: true } }))!.items[2].title, '検索結果に出す', '検索に出さない設定のサイト');
  assert.equal((await show({ settings_json: { googleSiteVerification: 'abcdefghij_klmnopqrstuvwxyz0123456789ABCDEF' } }))!.items[2].done, true, '確認コードを入れてあれば、済み');
  assert.equal(await show({ view_count: 50 }), undefined, 'もう見られているサイトには出さない');
  assert.equal(await show({}, [contacts[0], contacts[1], { ...contacts[1], id: C1 }]), undefined, '問い合わせが 3 件来たら出さない');
});

test('公開：準備の確かめ・公開できる人とプラン。公開のあとは、その画面を返す', async () => {
  // changes：公開中のサイトで、保存した内容が公開したときと違うか（GET /api/sites/[id]?changes=1 の unpublished_changes）
  const answer = (site: Record<string, unknown>, changes?: boolean | null) => (c: Call) => (c.method === 'GET' && c.path.split('?')[0] === `/api/sites/${SITE}`
    ? ok({ site, content_version: 'a'.repeat(32), ...(changes !== undefined && c.path.endsWith('?changes=1') ? { unpublished_changes: changes } : {}) }) : undefined);
  const first = envOf('admin', answer(fullSite()), { site: SITE });
  const sc = await hpRegistry.screen('hp.publish', first.env);
  assert.equal(first.calls.find((c) => c.path.startsWith(`/api/sites/${SITE}`))?.path, `/api/sites/${SITE}?changes=1`, '公開の画面は、保存した変更がまだ出ていないかも確かめる');
  assert.equal(block(sc, 'kv')?.rows[0].value, '非公開');
  assert.ok(!block(sc, 'kv')?.rows.some((r) => r.label === '公開中の内容'), '公開していないサイトには出さない');
  assert.ok(sc.blocks.filter((b) => b.type === 'steps').every((b) => b.type === 'steps' && b.marks === 'check'));
  const pub = sc.actions?.find((a) => a.label === '公開する');
  assert.equal(pub?.path, `/api/app/do/site.publish?site=${SITE}&version=${'a'.repeat(32)}`);
  // 直さないと困ることが残っているときだけ、押したときに確かめる
  const ready = sc.blocks.find((b) => b.type === 'note' && b.title === '公開の準備');
  const blocking = ready?.type === 'note' && /困ることが \d+ 件あります/.test(ready.text);
  assert.equal(!!pub?.confirm, blocking);
  assert.equal(ready?.type === 'note' && ready.tone, blocking ? 'warn' : 'ok');
  assert.ok(!sc.actions?.some((a) => a.label === '非公開にする'));

  const live = await hpRegistry.screen('hp.publish', envOf('admin', answer(fullSite({ published: true })), { site: SITE }).env);
  assert.deepEqual(live.actions?.map((a) => a.label), ['この内容で公開し直す', '非公開にする']);
  assert.match(String((live.actions?.[1].confirm as { text: string }).text), /120 回アクセス/);
  // 保存した変更が、まだ公開されていない（2026-12-25）：確かめられたときだけ、いちばん上で知らせる。分からないときは、何も出さない
  const changesRow = (x: Screen) => block(x, 'kv')?.rows.find((r) => r.label === '公開中の内容')?.value;
  const changesNote = (x: Screen) => x.blocks.find((b) => b.type === 'note' && b.title === '保存した変更が、まだ公開されていません');
  assert.equal(changesRow(live), undefined); assert.equal(changesNote(live), undefined);
  const pending = await hpRegistry.screen('hp.publish', envOf('admin', answer(fullSite({ published: true }), true), { site: SITE }).env);
  assert.equal(pending.blocks[0], changesNote(pending), 'いちばん上');
  assert.deepEqual(pending.blocks[0].type === 'note' && [pending.blocks[0].tone, pending.blocks[0].text], ['warn', '公開中のサイトは、前に公開したときの内容のままです。']);
  assert.equal(changesRow(pending), '未公開の変更があります');
  const same = await hpRegistry.screen('hp.publish', envOf('admin', answer(fullSite({ published: true }), false), { site: SITE }).env);
  assert.equal(changesRow(same), '保存した内容と同じです'); assert.equal(changesNote(same), undefined);
  const unknown = await hpRegistry.screen('hp.publish', envOf('admin', answer(fullSite({ published: true }), null), { site: SITE }).env);
  assert.equal(changesRow(unknown), undefined); assert.equal(changesNote(unknown), undefined);
  // 公開していないサイト：答えが付いて来ても、出さない
  const draftOnly = await hpRegistry.screen('hp.publish', envOf('admin', answer(fullSite(), true), { site: SITE }).env);
  assert.equal(changesRow(draftOnly), undefined); assert.equal(changesNote(draftOnly), undefined);

  const member = await hpRegistry.screen('hp.publish', envOf('member', answer(fullSite()), { site: SITE }).env);
  assert.deepEqual(member.actions, []);
  assert.ok(member.blocks.some((b) => b.type === 'note' && /管理者だけ/.test(b.text)));
  const free = await hpRegistry.screen('hp.publish', envOf('admin', answer(fullSite()), { site: SITE }, null).env);
  assert.deepEqual(free.actions, []);
  assert.deepEqual(free.blocks.find((b) => b.type === 'note' && b.action)?.type === 'note' && allActions(free).find((a) => a.label === 'プランを見る')?.open, { plans: 'hp' });
  // 公開できないプラン：いちばん上で知らせる（下まで読まないと分からない、をやめた。2026-12-25）。入口は 1 つだけ
  assert.deepEqual(free.blocks[0].type === 'note' && [free.blocks[0].title, free.blocks[0].action?.style], ['公開は、有料プランで使えます', 'primary']);
  assert.equal(allActions(free).filter((a) => a.label === 'プランを見る').length, 1);

  // 公開する：版を付けて呼ぶ。契約が無いと断られたら、プランの言葉で断る
  let published = false;
  const run = envOf('admin', (c) => {
    if (c.method === 'POST' && c.path === `/api/sites/${SITE}/publish`) { published = true; return ok({ success: true, content_version: 'b'.repeat(32) }); }
    return answer(fullSite({ published }))(c);
  }, { site: SITE, version: 'a'.repeat(32) });
  const done = await hpRegistry.run('site.publish', 'POST', op(run.env));
  assert.deepEqual(run.calls.find((c) => c.method === 'POST')?.body, { expected_version: 'a'.repeat(32) });
  assert.equal(done.message, '公開しました。');
  assert.equal(done.screen && block(done.screen, 'kv')?.rows[0].value, '公開中');
  const refused = envOf('admin', (c) => (c.method === 'POST' ? no(403, { error: 'subscription_required', message: 'サイトの公開にはサブスクリプションが必要です' }) : answer(fullSite())(c)), { site: SITE });
  const f = await failOf(hpRegistry.run('site.publish', 'POST', op(refused.env)));
  assert.equal(f.extra.code, 'subscription_required');
  assert.match(f.description, /有料プラン/);
  const stale = envOf('admin', (c) => (c.method === 'POST' ? no(409, { error: 'ほかの画面で保存されています。読み込み直してください', code: 'version_conflict' }) : answer(fullSite())(c)), { site: SITE, version: 'x' });
  assert.equal((await failOf(hpRegistry.run('site.publish', 'POST', op(stale.env)))).status, 409);
  assert.deepEqual(stale.calls.find((c) => c.method === 'POST')?.body, {}, '形の違う版は、送らない');
});

test('サイトの設定：変えた項目だけを保存する。URL は決まりに合うものだけ。複製・削除は管理者だけ', async () => {
  const site = fullSite({ settings_json: { notifyEmail: 'a@example.com', noIndex: false, design: { bg: '#fff' } } });
  const answer = (c: Call) => (c.method === 'GET' && c.path === `/api/sites/${SITE}` ? ok({ site, content_version: 'c'.repeat(32) }) : c.method === 'PUT' || c.method === 'PATCH' ? ok({ site }) : undefined);
  const sc = await hpRegistry.screen('hp.site', envOf('admin', answer, { site: SITE }).env);
  const basic = block(sc, 'form', (b) => b.id === 'basic')!;
  assert.deepEqual(basic.fields.map((f) => f.key), ['name', 'description', 'notifyEmail', 'gaTrackingId']);
  assert.equal(basic.fields[1].type === 'textarea' && basic.fields[1].value, '駅前の珈琲店');
  assert.deepEqual(block(sc, 'list', (b) => b.id === 'more')?.items.map((r) => r.title), ['くわしい設定', 'サイトの複製・削除']);
  const member = await hpRegistry.screen('hp.site', envOf('member', answer, { site: SITE }).env);
  assert.equal(block(member, 'form', (b) => b.id === 'slug')?.submit, undefined);
  assert.deepEqual(allActions(member), []);
  assert.deepEqual(block(member, 'list', (b) => b.id === 'more')?.items.map((r) => r.title), ['くわしい設定'], '複製・削除の入口は、管理者だけ');
  const ro = await hpRegistry.screen('hp.site', envOf('readonly', answer, { site: SITE }).env);
  assert.ok(block(ro, 'form', (b) => b.id === 'basic')?.fields.every((f) => f.readonly), '閲覧のみの人は、読むだけ');

  const a = envOf('admin', answer, { site: SITE });
  await hpRegistry.run('site.update', 'PUT', op(a.env, { name: ' さくら珈琲店 ', description: '駅前の珈琲店', notifyEmail: 'a@example.com', gaTrackingId: 'G-ABCD1234' }));
  assert.deepEqual(a.calls.at(-1)?.body, { settings_json_patch: { gaTrackingId: 'G-ABCD1234' }, expected_version: 'c'.repeat(32) }, '変わったのは測定 ID だけ');
  await hpRegistry.run('site.update', 'PUT', op(a.env, { name: '新しい名前', description: '新しい説明' }));
  assert.deepEqual(a.calls.at(-1)?.body, { name: '新しい名前', seo_json: { title: '', description: '新しい説明' }, expected_version: 'c'.repeat(32) });
  const before = a.calls.length;
  assert.deepEqual(await hpRegistry.run('site.update', 'PUT', op(a.env, { name: 'さくら珈琲店' })), { message: '変更はありません。' });
  assert.equal(a.calls.filter((c) => c.method === 'PUT').length, a.calls.slice(0, before).filter((c) => c.method === 'PUT').length, '変わっていなければ、書かない');
  assert.ok((await failOf(hpRegistry.run('site.update', 'PUT', op(a.env, { name: '  ' })))).extra.fields?.name);
  assert.ok((await failOf(hpRegistry.run('site.update', 'PUT', op(a.env, { notifyEmail: 'x' })))).extra.fields?.notifyEmail);
  assert.ok((await failOf(hpRegistry.run('site.update', 'PUT', op(a.env, { gaTrackingId: 'UA-1' })))).extra.fields?.gaTrackingId);

  await hpRegistry.run('site.slug', 'PATCH', op(a.env, { slug: ' Sakura-Cafe ' }));
  assert.deepEqual(a.calls.at(-1)?.body, { slug: 'sakura-cafe' });
  for (const bad of ['ab', 'さくら', 'a--b', '-abc', 'abc-', 'a b c']) assert.ok((await failOf(hpRegistry.run('site.slug', 'PATCH', op(a.env, { slug: bad })))).extra.fields?.slug, bad);
  const taken = envOf('admin', (c) => (c.method === 'PATCH' ? no(409, { error: 'このURLは既に使われています' }) : answer(c)), { site: SITE });
  assert.deepEqual((await failOf(hpRegistry.run('site.slug', 'PATCH', op(taken.env, { slug: 'sakura-2' })))).extra.fields, { slug: 'このURLは既に使われています' });
});

test('サイトの複製・削除：HP の一覧と「ほかのサービス」からも行ける。消えるものを書いてから聞く。公開中・問い合わせのあるサイトは「削除」と打ってから', async () => {
  const contact = { id: C1, site_id: SITE, name: '山田', email: 'y@example.com', message: 'こんにちは', type: 'contact', read: true, created_at: '2026-12-20T00:00:00Z' };
  const answer = (site: ReturnType<typeof fullSite>, contacts: unknown[] = []) => (c: Call) => (c.method === 'GET' && c.path === `/api/sites/${SITE}` ? ok({ site }) : c.path.startsWith('/api/contacts') ? ok({ contacts }) : c.method === 'DELETE' ? ok({ success: true }) : c.path === '/api/account/profile' || c.path === '/api/digest/settings' ? ok({}) : undefined);
  const MANAGE = { screen: 'hp.site.manage', params: { site: SITE } };
  // 入口：HP の一覧（管理者だけ）・「ほかのサービス・まとめのメール」
  const rows = (sc: Awaited<ReturnType<typeof hpRegistry.screen>>) => sc.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  const home = await hpRegistry.screen('hp.home', envOf('admin', answer(fullSite()), { site: SITE }).env);
  assert.deepEqual(rows(home).find((r) => r.title === 'サイトの複製・削除')?.open, MANAGE);
  assert.ok(!rows(await hpRegistry.screen('hp.home', envOf('member', answer(fullSite()), { site: SITE }).env)).some((r) => r.title === 'サイトの複製・削除'));
  const settings = await hpRegistry.screen('hp.settings', envOf('admin', answer(fullSite()), { site: SITE }).env);
  assert.deepEqual(rows(settings).slice(-2).map((r) => r.title), ['サイトの設定', 'サイトの複製・削除'], '「設定」で探す人のために');

  // 下書きのまま・問い合わせなし：確かめるだけで消せる
  const draft = envOf('admin', answer(fullSite()), { site: SITE });
  const sc = await hpRegistry.screen('hp.site.manage', draft.env);
  assert.deepEqual(allActions(sc).map((a) => [a.label, a.method, a.input?.length ?? 0]), [['このサイトを複製する', 'POST', 0], ['このサイトを削除する', 'DELETE', 0]]);
  assert.match(sc.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''), /問い合わせ・予約・注文・登録者・会員・ブログ.*元に戻せません。LARU HP のご契約は、そのまま続きます。/);
  assert.deepEqual((await hpRegistry.run('site.delete', 'DELETE', op(draft.env))).open, { screen: 'hp.home' });
  assert.equal(draft.calls.at(-1)?.path, `/api/sites/${SITE}`);

  // 公開中・問い合わせあり：打ってから
  const live = envOf('admin', answer(fullSite({ published: true }), [contact]), { site: SITE });
  const lsc = await hpRegistry.screen('hp.site.manage', live.env);
  assert.deepEqual(allActions(lsc).map((a) => a.label), ['このサイトを複製する', '非公開にする画面へ', 'データの書き出し', 'このサイトを削除する']);
  const del = allActions(lsc).at(-1)!;
  assert.deepEqual([del.method, del.input?.map((f) => f.key), del.style], ['POST', ['word'], 'danger']);
  for (const word of ['', 'はい', 'delete']) assert.ok((await failOf(hpRegistry.run('site.remove', 'POST', op(live.env, { word })))).extra.fields?.word, word);
  assert.ok(!live.calls.some((c) => c.method === 'DELETE'), 'まだ消していない');
  await hpRegistry.run('site.remove', 'POST', op(live.env, { word: ' 「削除」 ' }));
  assert.equal(live.calls.filter((c) => c.method === 'DELETE').length, 1);

  // 独自ドメインをつないでいる：先に外す（ボタンを出さない・口でも断る）
  const dom = envOf('admin', answer(fullSite({ published: true, custom_domain: 'shop.example.jp' })), { site: SITE });
  assert.deepEqual(allActions(await hpRegistry.screen('hp.site.manage', dom.env)).map((a) => a.label), ['このサイトを複製する', '独自ドメインを外す']);
  assert.match((await failOf(hpRegistry.run('site.delete', 'DELETE', op(dom.env)))).description, /先に外してから/);
  // メンバー：わけだけ
  assert.deepEqual(allActions(await hpRegistry.screen('hp.site.manage', envOf('member', answer(fullSite()), { site: SITE }).env)), []);
});

test('履歴・共有・複製と削除のあとの行き先', async () => {
  const v = envOf('admin', (c) => (c.path === `/api/sites/${SITE}/versions` ? ok({ versions: [{ id: SITE2, label: null, created_at: '2026-12-16T03:00:00Z' }, { id: C1, label: '公開前', created_at: '2026-12-15T03:00:00Z' }] }) : c.method === 'POST' ? ok({}) : undefined), { site: SITE });
  const sc = await hpRegistry.screen('hp.versions', v.env);
  const list = block(sc, 'list')!;
  assert.deepEqual(list.items.map((r) => r.title), ['12/16 12:00 に公開した内容', '公開前']);
  assert.deepEqual(list.items.map((r) => r.meta ?? null), [null, '12/15 12:00'], '名前を付けた版だけ、日時を横に出す（2 回ならべない）');
  assert.equal(list.items[0].actions?.[0].path, `/api/app/do/site.restore?site=${SITE}&version=${SITE2}`);
  const ro = await hpRegistry.screen('hp.versions', envOf('readonly', (c) => (c.path.endsWith('/versions') ? ok({ versions: [{ id: SITE2, label: null, created_at: null }] }) : undefined), { site: SITE }).env);
  assert.equal(block(ro, 'list')?.items[0].actions, undefined);
  await hpRegistry.run('site.restore', 'POST', op({ ...v.env, params: { site: SITE, version: SITE2 } }));
  assert.equal(v.calls.at(-1)?.path, `/api/sites/${SITE}/versions/${SITE2}`);
  assert.equal((await failOf(hpRegistry.run('site.restore', 'POST', op({ ...v.env, params: { site: SITE, version: '../x' } })))).status, 400);

  const share = await hpRegistry.screen('hp.share', envOf('readonly', () => undefined, { site: SITE2 }).env);
  assert.equal(block(share, 'qr')?.text, 'https://shop.example.jp');
  assert.equal(block(share, 'copy')?.text, 'https://shop.example.jp');
  const hidden = await hpRegistry.screen('hp.share', envOf('readonly', () => undefined, { site: SITE }).env);
  assert.ok(hidden.blocks.some((b) => b.type === 'note' && /まだ非公開/.test(b.text)));
  assert.match(block(hidden, 'qr')?.text ?? '', /\/hp\/sakura$/);

  const d = envOf('admin', (c) => (c.method === 'POST' && c.path.endsWith('/duplicate') ? ok({ site: { id: SITE2 } }) : c.method === 'DELETE' ? ok({ success: true }) : undefined), { site: SITE });
  assert.deepEqual((await hpRegistry.run('site.duplicate', 'POST', op(d.env))).open, { screen: 'hp.home', params: { site: SITE2 } });
  assert.deepEqual((await hpRegistry.run('site.delete', 'DELETE', op(d.env))).open, { screen: 'hp.home' });
});

const NO_SUMS = { views: 0, contacts: 0, bookings: 0, orders: 0, tel: 0, line: 0, map: 0 };
const numbers = (o: { days: Array<{ date: string; views: number }>; now?: Partial<typeof NO_SUMS>; before?: Partial<typeof NO_SUMS>; pages?: Array<{ path: string; name: string; views: number }>; bar?: boolean; partial?: boolean }) => {
  const now = { ...NO_SUMS, views: o.days.reduce((n, d) => n + d.views, 0), ...o.now };
  return ok({ period: o.days.length, days: o.days.map((d) => ({ contacts: 0, bookings: 0, orders: 0, ...d })), now, before: { ...NO_SUMS, ...o.before }, pages: o.pages ?? [], rate: now.views ? Math.round(((now.contacts + now.bookings + now.orders) / now.views) * 1000) / 10 : null, tapsPartial: !!o.partial, bar: !!o.bar });
};
test('アクセス：期間の切り替え・前の期間との比べ・90 日は週ごと。訪問が無いときは、グラフの代わりに知らせ', async () => {
  const days = (n: number, v: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.UTC(2026, 11, 17) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10), views: v(i) }));
  const answer = (a: ReturnType<typeof numbers>) => (c: Call) => (c.path.startsWith(`/api/sites/${SITE2}/numbers`) ? a : undefined);
  const a = envOf('readonly', answer(numbers({ days: days(7, () => 20), before: { views: 70, contacts: 2 }, now: { contacts: 4, bookings: 3, tel: 12, line: 5 }, pages: [{ path: '/', name: 'トップ', views: 90 }, { path: '/menu', name: 'メニュー', views: 40 }] })), { site: SITE2 });
  const sc = await hpRegistry.screen('hp.analytics', a.env);
  assert.ok(a.calls.some((c) => c.path === `/api/sites/${SITE2}/numbers?days=7`), '数え方は、Web と同じ所（lib/site-numbers.ts）');
  assert.equal(block(sc, 'tabs')?.value, '7');
  const stats = block(sc, 'stats')!;
  assert.deepEqual(stats.items.map((x) => [x.label, x.value, x.hint]), [['訪問（7日）', '140', '前の7日より +100%'], ['問い合わせ', '4', undefined], ['予約', '3', undefined]], '前が少ないときは、割合で比べない。注文の無いサイトに、注文の欄は出さない');
  assert.deepEqual(block(sc, 'kv', (b) => /押された数/.test(b.title ?? ''))!.rows, [{ label: '電話', value: '12 回' }, { label: 'LINE', value: '5 回' }, { label: '地図', value: '0 回' }]);
  assert.deepEqual(block(sc, 'kv', (b) => b.title === '訪問からのつながり')!.rows.map((r) => r.value), ['140 回', '7 件', '5.0%']);
  assert.deepEqual(block(sc, 'kv', (b) => b.title === '見られたページ')!.rows, [{ label: 'トップ', value: '90 回' }, { label: 'メニュー', value: '40 回' }]);
  assert.equal(block(sc, 'chart')?.kind, 'bar');
  assert.equal(block(sc, 'chart')?.labels.length, 7);
  const q = await hpRegistry.screen('hp.analytics', envOf('readonly', answer(numbers({ days: days(90, () => 1), now: { orders: 2 } })), { site: SITE2, period: '90' }).env);
  assert.equal(block(q, 'chart')?.kind, 'line');
  assert.equal(block(q, 'chart')?.labels.length, 13);
  assert.ok(block(q, 'stats')?.items.some((x) => x.label === '注文' && x.value === '2'));
  const zero = await hpRegistry.screen('hp.analytics', envOf('readonly', answer(numbers({ days: days(7, () => 0) })), { site: SITE2 }).env);
  assert.equal(block(zero, 'chart'), undefined);
  assert.ok(zero.blocks.some((b) => b.type === 'note' && /まだありません/.test(b.text)));
  await assert.rejects(hpRegistry.screen('hp.analytics', envOf('readonly', answer(no(503, { error: 'x' })), { site: SITE2 }).env), '読めないときは、0 と書かない');
  assert.deepEqual(bucket([{ date: '2026-12-01', views: 1 }, { date: '2026-12-02', views: 2 }], '7'), { labels: ['12/1', '12/2'], values: [1, 2] });
  const w = bucket(days(15, () => 2), '90');
  assert.deepEqual(w.values, [14, 14, 2]);
});

test('アクセス：電話などがまだ押されていない公開中のサイトには、下に出すボタンを案内する（出しているとき・閲覧のみの人には出さない）', async () => {
  const day = [{ date: '2026-12-17', views: 3 }];
  const see = async (perm: 'admin' | 'readonly', o: Partial<Parameters<typeof numbers>[0]>, site = SITE) =>
    (await hpRegistry.screen('hp.analytics', envOf(perm, (c) => (c.path.includes('/numbers') ? numbers({ days: day, ...o }) : undefined), { site }).env)).blocks.flatMap((b) => (b.type === 'note' && b.action ? [b.action] : [])).map((a) => ('open' in a && a.open && 'screen' in a.open ? a.open.screen : ''));
  const live = sites.find((x) => x.published)!.id;
  assert.deepEqual(await see('admin', {}, live), ['hp.edit.bar']);
  assert.deepEqual(await see('admin', { bar: true }, live), []); assert.deepEqual(await see('admin', { now: { tel: 1 } }, live), []); assert.deepEqual(await see('readonly', {}, live), []);
});

test('SEO設定：お店の情報は、今ある値に重ねて保存する（画面に無い項目も消さない）。営業時間は曜日と時刻で選ぶ', async () => {
  const site = fullSite({ published: true, settings_json: { noIndex: false, businessInfo: { type: 'Restaurant', name: 'さくら珈琲店', description: '', phone: '03-0000-0000', openingHours: ['Mo-Fr 09:00-18:00', '年末は休み'], sameAs: [], extra: 'そのまま' } } });
  const answer = (c: Call) => (c.method === 'GET' && c.path === `/api/sites/${SITE}` ? ok({ site, content_version: 'd'.repeat(32) }) : c.method === 'PATCH' || c.method === 'POST' ? ok({ site }) : undefined);
  const sc = await hpRegistry.screen('hp.seo', envOf('member', answer, { site: SITE }).env);
  const form = block(sc, 'form')!;
  assert.deepEqual(form.fields.map((f) => f.key), ['type', 'name', 'description', 'phone', 'place', 'openingHours', 'ogImage', 'icon', 'sameAs', 'priceRange', 'geo']);
  assert.deepEqual(form.fields.filter((f) => f.fine).map((f) => f.key), ['priceRange', 'geo'], 'ふだん要らない項目は、たたむ');
  assert.equal(form.fields[0].type === 'select' && form.fields[0].value, 'Restaurant');
  const hours = form.fields.find((f) => f.key === 'openingHours');
  assert.deepEqual(hours?.type === 'repeat' && hours.value, [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '09:00', closes: '18:00' }]);
  assert.match(hours?.help ?? '', /「年末は休み」は、曜日と時刻に分けられませんでした/);
  const price = form.fields.find((f) => f.key === 'priceRange');
  assert.equal(price?.type === 'radio' && price.value, 'none', '選んでいない価格帯を、勝手に決めない');
  const checks = block(sc, 'steps')!;
  assert.equal(checks.title, '5 項目のうち 3 項目が入っています');
  assert.deepEqual(checks.items.filter((i) => !i.done).map((i) => i.title), ['紹介文', '住所']);
  const index = sc.blocks.find((b) => b.type === 'note' && b.title === '検索結果に出す');
  assert.equal(index?.type === 'note' && index.action?.label, '検索に出さない');

  const a = envOf('member', answer, { site: SITE });
  const done = await hpRegistry.run('seo.update', 'PATCH', op(a.env, {
    description: ' 駅前の自家焙煎の珈琲店です。 ', place: { city: '東京都渋谷区' }, geo: { latitude: '35.658100', longitude: '' }, priceRange: '¥¥',
    openingHours: [{ days: ['Fr', 'Mo', 'Tu', 'We', 'Th'], opens: '09:00', closes: '18:00' }, { days: [], opens: '', closes: null }, { days: ['Su', 'Sa'], opens: '18:00', closes: '02:00' }],
    sameAs: [{ url: 'https://www.instagram.com/sakura' }, { url: ' ' }],
  }));
  assert.deepEqual(a.calls.filter((c) => c.method === 'PATCH').at(-1)?.body, { settings_patch: { businessInfo: {
    type: 'Restaurant', name: 'さくら珈琲店', description: '駅前の自家焙煎の珈琲店です。', phone: '03-0000-0000', openingHours: ['Mo-Fr 09:00-18:00', 'Sa,Su 18:00-02:00'], sameAs: ['https://www.instagram.com/sakura'], extra: 'そのまま',
    address: '', city: '東京都渋谷区', postalCode: '', priceRange: '¥¥', latitude: '35.658100', longitude: '', ogImage: '', icon: '',
  } } });
  assert.equal(done.message, '保存しました。');
  assert.ok(done.screen?.blocks.some((b) => b.type === 'note' && /公開し直すと、Google に伝わります/.test(b.text) && !b.action), '公開し直すボタンは、管理者にだけ');
  const admin = envOf('admin', answer, { site: SITE });
  const saved = await hpRegistry.run('seo.update', 'PATCH', op(admin.env, { description: '' }));
  const republish = saved.screen?.blocks.flatMap((b) => (b.type === 'note' && b.action ? [b.action] : [])).find((x) => x.label === '公開し直す');
  assert.equal(republish?.path, `/api/app/do/seo.republish?site=${SITE}&version=${'d'.repeat(32)}`);
  await hpRegistry.run('seo.republish', 'POST', op(admin.env));
  assert.deepEqual(admin.calls.find((c) => c.method === 'POST')?.body, { expected_version: 'd'.repeat(32) });

  const refused = async (values: Record<string, unknown>) => (await failOf(hpRegistry.run('seo.update', 'PATCH', op(a.env, values)))).extra.fields ?? {};
  assert.deepEqual(Object.keys(await refused({ openingHours: [{ days: [], opens: '09:00', closes: '18:00' }] })), ['openingHours.0.days']);
  assert.deepEqual(Object.keys(await refused({ openingHours: [{ days: ['Mo'], opens: '09:00', closes: '18:00' }, { days: ['Sa'], opens: '09:00', closes: '' }] })), ['openingHours.1.closes']);
  assert.deepEqual(Object.keys(await refused({ openingHours: [{ days: ['Mo'], opens: '09:00', closes: '09:00' }] })), ['openingHours.0.closes']);
  assert.ok((await refused({ sameAs: [{ url: 'https://a.example' }, { url: 'instagram.com/x' }] }))['sameAs.1.url']);
  assert.ok((await refused({ geo: { longitude: '東経139度' } }))['geo.longitude']);
  assert.ok((await refused({ type: 'Nothing' })).type);
  // 郵便番号：数字のキーボード（「-」が無い）・全角・「〒」付きでも、123-4567 の形で入る。7 けたでないものは、入れたまま（2026-12-27）
  await hpRegistry.run('seo.update', 'PATCH', op(a.env, { place: { postalCode: '1500041' } }));
  assert.equal((a.calls.filter((c) => c.method === 'PATCH').at(-1)?.body as { settings_patch: { businessInfo: { postalCode: string } } }).settings_patch.businessInfo.postalCode, '150-0041');
  for (const [given, want] of [['〒150-0041', '150-0041'], ['１５０００４１', '150-0041'], ['150 0041', '150-0041'], ['150ー0041', '150-0041'], ['15000', '15000'], ['', '']]) assert.equal(postalText(given), want, given);
  assert.equal(postalText(undefined), undefined);

  await hpRegistry.run('seo.indexable', 'POST', op({ ...a.env, params: { site: SITE, to: 'off' } }));
  assert.deepEqual(a.calls.filter((c) => c.method === 'PATCH').at(-1)?.body, { settings_patch: { noIndex: true } });
  const ro = await hpRegistry.screen('hp.seo', envOf('readonly', answer, { site: SITE }).env);
  assert.equal(block(ro, 'form')?.submit, undefined);
  const roIndex = ro.blocks.find((b) => b.type === 'note' && b.title === '検索結果に出す');
  assert.equal(roIndex?.type === 'note' && roIndex.action, undefined);
});

test('SEO設定：サイトに書いてある電話番号・住所・営業時間を、空いている所にだけ入れる', async () => {
  const pages = [{ id: 'main', name: 'トップ', blocks: [
    { id: 'c', type: 'cta', data: { heading: 'お電話で', buttonText: '電話する（042-000-1234）', buttonLink: 'tel:0420001234' } },
    { id: 'm', type: 'map', data: { heading: '地図', embedUrl: mapEmbedUrl('〒186-0004 東京都国立市中1-2-3 結ビル1F') } },
    { id: 'h', type: 'hours', data: { schedule: [{ day: '火〜土', hours: '10:00〜19:00', closed: false }, { day: '日', hours: '10時〜17時', closed: false }, { day: '月', hours: '', closed: true }] } },
  ] }];
  const at = (businessInfo: Record<string, unknown>, list: unknown = pages) => fullSite({ published: false, industry: 'beauty', blocks_json: { v: 2, pages: list, active: 'main' }, settings_json: { businessInfo } });
  const envWith = (site: unknown, role: 'member' | 'readonly' = 'member') => envOf(role, (c: Call) => (c.method === 'GET' && c.path === `/api/sites/${SITE}` ? ok({ site, content_version: 'd'.repeat(32) }) : c.method === 'PATCH' ? ok({ site }) : undefined), { site: SITE });
  const offer = (sc: Screen) => sc.blocks.find((b) => b.type === 'note' && b.title === 'サイトに書いてある内容を使えます');
  const empty = envWith(at({}));
  const sc = await hpRegistry.screen('hp.seo', empty.env);
  const note = offer(sc);
  assert.equal(note?.type === 'note' && note.text, '電話番号：042-000-1234\n住所：〒186-0004 東京都国立市中1-2-3 結ビル1F\n営業時間：火〜土 10:00〜19:00、日 10:00〜17:00');
  assert.equal(note?.type === 'note' && note.action?.path, `/api/app/do/seo.fill?site=${SITE}`);
  assert.equal(block(sc, 'form')!.fields[0].type === 'select' && (block(sc, 'form')!.fields[0] as { value?: string }).value, 'BeautySalon', '業種は、サイトの業種から');
  await hpRegistry.run('seo.fill', 'POST', op(empty.env));
  assert.deepEqual(empty.calls.find((c) => c.method === 'PATCH')?.body, { settings_patch: { businessInfo: {
    phone: '042-000-1234', address: '中1-2-3 結ビル1F', city: '東京都国立市', postalCode: '186-0004', openingHours: ['Tu-Sa 10:00-19:00', 'Su 10:00-17:00'],
  } } });
  // 入っている所は、そのまま
  const some = await hpRegistry.screen('hp.seo', envWith(at({ phone: '03-1', city: '東京都', openingHours: ['Mo 09:00-10:00'] })).env);
  assert.equal(offer(some), undefined);
  assert.equal(offer(await hpRegistry.screen('hp.seo', envWith(at({}), 'readonly').env)), undefined, '閲覧だけの人には出さない');
  // 読めない行があるときは、営業時間を出さない・見本の番号は使わない
  const odd = [{ id: 'main', name: 'トップ', blocks: [{ id: 'h', type: 'hours', data: { schedule: [{ day: '月〜金', hours: '10:00〜19:00' }, { day: '土', hours: 'お問い合わせください' }] } }] }];
  assert.equal(offer(await hpRegistry.screen('hp.seo', envWith(at({}, odd)).env)), undefined);
});

test('ブログ：一覧の札と操作（管理者だけ）・新規と編集の入力・公開日は、選んだ日のまま保存する', async () => {
  const P1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const posts = [
    { id: P1, site_id: SITE, title: '年末年始の営業', content: '短い本文', category: 'お知らせ', image_url: null, published: true, published_at: '2026-12-20T00:00:00.000Z', scheduled_at: null, created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-11T00:00:00Z' },
    { id: C2, site_id: SITE, title: '下書きの記事', content: 'あ'.repeat(400), category: null, image_url: null, published: false, published_at: '2026-12-16T20:00:00.000Z', scheduled_at: null, created_at: '2026-12-16T20:00:00Z', updated_at: null },
  ];
  const answer = (c: Call) => {
    if (c.method === 'GET' && c.path === `/api/sites/${SITE}/posts?all=true`) return ok({ posts });
    if (c.method === 'GET' && c.path.startsWith('/api/posts/')) { const p = posts.find((x) => c.path.endsWith(x.id)); return p ? ok({ post: p }) : no(404, { error: 'Not found' }); }
    if (c.method === 'POST' && c.path === `/api/sites/${SITE}/posts`) return ok({ post: { id: P1, published: false } });
    if (c.method === 'PATCH' || c.method === 'DELETE') return ok({ post: { published: (c.body as { published?: boolean } | undefined)?.published ?? false } });
    return undefined;
  };
  const sc = await hpRegistry.screen('hp.blog', envOf('admin', answer, { site: SITE }).env);
  assert.deepEqual(allActions(sc).map((x) => x.label), ['記事を書く', 'AI に下書きを頼む']);
  const list = block(sc, 'list')!;
  assert.deepEqual(list.items.map((r) => [r.title, r.sub, r.badge?.text]), [['年末年始の営業', 'お知らせ・2026/12/20・本文 4 字', '公開中'], ['下書きの記事', '2026/12/16', '未公開']]);
  assert.deepEqual(list.items[0].actions?.map((x) => x.label), ['未公開に戻す', '削除']);
  assert.deepEqual(list.items[1].actions?.map((x) => x.label), ['公開する', '削除']);
  const member = await hpRegistry.screen('hp.blog', envOf('member', answer, { site: SITE }, { plan: 'hp', subscription_status: 'active' }).env);
  assert.deepEqual(allActions(member).map((x) => x.label), ['記事を書く', 'プランを見る'], 'AI の下書きが無いプランには、案内を出す');
  assert.equal(block(member, 'list')?.items[0].actions, undefined, '公開の切り替え・削除は管理者だけ');
  assert.deepEqual(allActions(await hpRegistry.screen('hp.blog', envOf('readonly', answer, { site: SITE }).env)), [], '閲覧のみの人には、押せるものを出さない');
  assert.deepEqual(block(await hpRegistry.screen('hp.blog', envOf('admin', answer, { site: SITE, status: 'draft' }).env), 'list')?.items.map((r) => r.id), [C2]);

  const blank = await hpRegistry.screen('hp.post', envOf('member', answer, { site: SITE, id: 'new' }).env);
  const fields = block(blank, 'form')!.fields;
  assert.deepEqual(fields.map((f) => f.key), ['title', 'category', 'published_at', 'content', 'image_url', 'published']);
  assert.equal(fields[2].type === 'date' && fields[2].value, '2026-12-17', 'はじめの公開日は、日本のきょう');
  assert.equal(fields[5].readonly, true, 'member は、公開するを変えられない');
  assert.equal(block(blank, 'form')?.submit?.path, `/api/app/do/blog.create?site=${SITE}`);
  const edit = await hpRegistry.screen('hp.post', envOf('member', answer, { site: SITE, id: P1 }).env);
  assert.equal(block(edit, 'form')?.submit, undefined, '公開中の記事は、member には読むだけ');
  const mine = await hpRegistry.screen('hp.post', envOf('member', answer, { site: SITE, id: C2 }).env);
  assert.equal(block(mine, 'form')?.submit?.method, 'PATCH');
  assert.equal(block(mine, 'form')?.fields[2].type === 'date' && block(mine, 'form')!.fields[2].type === 'date' && (block(mine, 'form')!.fields[2] as { value?: string }).value, '2026-12-16', '保存してある日時の日付の部分');
  assert.equal((await failOf(hpRegistry.screen('hp.post', envOf('admin', answer, { site: SITE2, id: P1 }).env))).status, 404, '別のサイトの記事');

  const a = envOf('admin', answer, { site: SITE, id: C2 });
  const made = await hpRegistry.run('blog.create', 'POST', op(a.env, { title: ' 新しい記事 ', category: 'お知らせ', published_at: '2026-12-24', content: '', image_url: null, published: false }));
  assert.deepEqual(a.calls.at(-1)?.body, { title: '新しい記事', content: null, category: 'お知らせ', image_url: null, published_at: '2026-12-24', published: false });
  assert.deepEqual(made.open, { screen: 'hp.post', params: { site: SITE, id: P1 } });
  assert.ok((await failOf(hpRegistry.run('blog.create', 'POST', op(a.env, { content: 'x' })))).extra.fields?.title, 'タイトルは必ず');
  await hpRegistry.run('blog.update', 'PATCH', op(a.env, { content: '直した本文' }));
  assert.deepEqual(a.calls.at(-1)?.body, { content: '直した本文' }, '送られた項目だけ');
  assert.ok((await failOf(hpRegistry.run('blog.update', 'PATCH', op(a.env, { published_at: '12/24' })))).extra.fields?.published_at);
  const pub = await hpRegistry.run('blog.publish', 'POST', op({ ...a.env, params: { site: SITE, id: C2, to: 'published' } }));
  assert.deepEqual(a.calls.at(-1)?.body, { published: true, published_at: '2026-12-17' }, '公開するときは、公開日を日本のきょうにする');
  assert.match(pub.message ?? '', /公開しました/);
  const refused = envOf('member', (c) => (c.method === 'PATCH' ? no(403, { error: 'この操作は、会社の管理者だけができます', code: 'perm_admin_required' }) : answer(c)), { site: SITE, id: C2, to: 'published' });
  assert.equal((await failOf(hpRegistry.run('blog.publish', 'POST', op(refused.env)))).status, 403);
  const limit = envOf('admin', (c) => (c.path === '/api/ai/blog-generate' ? no(429, { error: '今月のAIブログ生成上限（20件）に達しました。来月1日にリセットされます。', upgradeRequired: true }) : answer(c)), { site: SITE });
  const f = await failOf(hpRegistry.run('blog.generate', 'POST', op(limit.env, { keyword: ' 渋谷 カフェ ' })));
  assert.equal(f.status, 429);
  assert.deepEqual(limit.calls.at(-1)?.body, { siteId: SITE, save: true, keyword: '渋谷 カフェ' });
});

test('独自ドメイン：状態ごとの知らせと押せるもの。DNS のレコードは、名前と値を別々にコピーできる形で出す', async () => {
  const rec = [
    { purpose: '持ち主の確認', type: 'TXT', name: '_laruhp-challenge.www.example.jp', value: 'laruhp-site-verification=abc', note: 'このレコードは接続後も残してください。' },
    { purpose: 'サイトの場所', group: 'delivery', type: 'CNAME', name: 'www.example.jp', value: 'laruhp.onrender.com', recommended: true },
    { purpose: 'サイトの場所', group: 'delivery', type: 'A', name: 'www.example.jp', value: '216.24.57.1', recommended: false },
  ];
  const domains = [
    { host: 'www.example.jp', status: 'pending_ownership', label: '持ち主の確認待ち', next: '下の「持ち主の確認」の 1 行を足してから、「確認する」を押してください。', isPrimary: false, canBePrimary: false, forwardsTo: null, lastError: 'TXT が見つかりません', lastCheckedAt: '2026-12-17T01:00:00Z', records: rec },
    { host: 'shop.example.jp', status: 'connected', label: 'つながりました', next: 'このドメインでアクセスできます。', isPrimary: true, canBePrimary: false, forwardsTo: null, lastError: null, lastCheckedAt: null, records: rec },
    { host: 'old.example.jp', status: 'connected', label: 'つながりました', next: '', isPrimary: false, canBePrimary: true, forwardsTo: 'shop.example.jp', lastError: null, lastCheckedAt: null, records: rec },
    { host: 'gone.example.jp', status: 'release_pending', label: '解除の途中', next: 'このドメインでは、もうサイトは開きません。', isPrimary: false, canBePrimary: false, forwardsTo: null, lastError: null, lastCheckedAt: null, records: [] },
  ];
  const answer = (c: Call) => (c.method === 'GET' && c.path === `/api/sites/${SITE2}/domain` ? ok({ liveDomain: 'shop.example.jp', domains, notes: ['DNSの反映には数分〜最大48時間かかることがあります。'] }) : undefined);
  const sc = await hpRegistry.screen('hp.domain', envOf('admin', answer, { site: SITE2 }).env);
  assert.equal(block(sc, 'kv')?.rows[0].value, 'shop.example.jp');
  const copies = sc.blocks.filter((b) => b.type === 'copy');
  assert.equal(copies.length, 6, '手順が要るドメイン（1 つ）の、3 つのレコードの名前と値');
  assert.deepEqual(copies.slice(0, 2).map((b) => b.type === 'copy' && [b.label, b.text]), [['名前', '_laruhp-challenge.www.example.jp'], ['値', 'laruhp-site-verification=abc']]);
  assert.match(copies[2].title ?? '', /^サイトの場所（種類：CNAME）$/);
  assert.match(copies[4].title ?? '', /上の 1 行を足せないときは、代わりにこちら（種類：A）/);
  const groups = sc.blocks.filter((b) => b.type === 'buttons').map((b) => (b.type === 'buttons' ? b.items.map((x) => x.label) : []));
  assert.deepEqual(groups, [['確認する', '解除'], ['確認する', '解除'], ['確認する', '主な公開URLにする', '解除'], ['もう一度解除する']]);
  assert.ok(sc.blocks.some((b) => b.type === 'note' && b.tone === 'ok' && /このドメインでサイトを公開しています/.test(b.text)));
  assert.ok(sc.blocks.some((b) => b.type === 'note' && /shop.example.jp に自動で移ります/.test(b.text)));
  assert.ok(sc.blocks.some((b) => b.type === 'note' && /前回の確認: TXT が見つかりません/.test(b.text)));
  assert.ok(block(sc, 'form', (b) => b.id === 'add')?.submit);
  assert.ok(!JSON.stringify(sc).includes('muumuu') && !JSON.stringify(sc).includes('onamae.com'), 'ドメインを買う所へのリンクは置かない');

  const member = await hpRegistry.screen('hp.domain', envOf('member', answer, { site: SITE2 }).env);
  assert.deepEqual(member.blocks.filter((b) => b.type === 'buttons' || b.type === 'form'), []);
  const free = await hpRegistry.screen('hp.domain', envOf('admin', answer, { site: SITE2 }, null).env);
  assert.equal(block(free, 'form'), undefined);
  assert.deepEqual(allActions(free).find((x) => x.label === 'プランを見る')?.open, { plans: 'hp' });

  const a = envOf('admin', (c) => (c.method === 'PUT' ? ok({ ok: true, host: 'new.example.jp' }) : c.method === 'POST' ? ok({ host: 'www.example.jp', status: 'connected', label: 'つながりました', next: 'このドメインでアクセスできます。', switched: true }) : c.method === 'DELETE' ? ok({ ok: true, released: false, message: null }) : answer(c)), { site: SITE2, host: 'WWW.Example.jp' });
  const added = await hpRegistry.run('domain.add', 'PUT', op(a.env, { customDomain: ' https://New.example.jp/path ' }));
  assert.deepEqual(a.calls.find((c) => c.method === 'PUT')?.body, { customDomain: 'New.example.jp' }, '貼り付けた URL から、ドメインだけを取り出す（確かめは、今ある API）');
  assert.ok(added.screen?.blocks.some((b) => b.type === 'note' && /new.example.jp を追加しました/.test(b.text)));
  const verified = await hpRegistry.run('domain.verify', 'POST', op(a.env));
  assert.deepEqual(a.calls.find((c) => c.method === 'POST')?.body, { host: 'www.example.jp' });
  assert.ok(verified.screen?.blocks.some((b) => b.type === 'note' && /独自ドメインでの公開に切り替えました/.test(b.text)));
  const released = await hpRegistry.run('domain.release', 'DELETE', op(a.env));
  assert.equal(a.calls.find((c) => c.method === 'DELETE')?.path, `/api/sites/${SITE2}/domain?host=www.example.jp`);
  assert.ok(released.screen?.blocks.some((b) => b.type === 'note' && /片付けが 1 つ残っています/.test(b.text)));
  assert.equal((await failOf(hpRegistry.run('domain.verify', 'POST', op({ ...a.env, params: { site: SITE2, host: 'not a host' } })))).status, 400);
  const taken = envOf('admin', (c) => (c.method === 'PUT' ? no(409, { error: 'このドメインは、すでに使われています' }) : answer(c)), { site: SITE2 });
  assert.deepEqual((await failOf(hpRegistry.run('domain.add', 'PUT', op(taken.env, { customDomain: 'x.example.jp' })))).extra.fields, { customDomain: 'このドメインは、すでに使われています' });
});

test('ショップ：入金先の状態ごとの知らせ（LARU アカウントは会社の口座）・商品の一覧と操作・編集では選択肢の id を引き継ぐ', async () => {
  const P1 = 'prod_1';
  const products = [{ id: P1, name: 'コーヒー豆 200g', description: '深煎り', price: 1500, images: ['https://img.example.com/a.jpg'], stock: 12, active: true, category: '商品', createdAt: '2026-12-01T00:00:00Z',
    variantLabel: '挽き方', variants: [{ id: 'v1', name: '豆のまま', priceDelta: 0, stock: 5 }, { id: 'v2', name: '中挽き', priceDelta: 100, stock: null }] }];
  const answer = (pay: unknown) => (c: Call) => {
    if (c.method === 'GET' && c.path.startsWith('/api/products')) return ok({ products, collectShipping: true });
    if (c.method === 'GET' && c.path === '/api/laru/payments') return pay ? ok(pay) : no(502, { error: 'payments_unavailable' });
    if (c.method === 'PATCH' || c.method === 'POST' || c.method === 'DELETE') return ok({ ok: true, url: 'https://connect.stripe.com/setup/x' });
    return undefined;
  };
  const sc = await hpRegistry.screen('hp.shop', envOf('admin', answer({ state: 'none', charges_enabled: false, can_continue: true, can_connect: true }), { site: SITE2 }).env);
  assert.equal(block(sc, 'copy')?.text, 'https://shop.example.jp/shop', '独自ドメインのサイトでは、そのドメインのショップの URL');
  const pay = block(sc, 'note', (b) => b.title === '売上の入金先');
  assert.match(pay?.text ?? '', /決済の会社 Stripe（ストライプ）の口座をつなぎます/);
  assert.equal(pay?.action?.label, 'Stripe の口座をつなぐ');
  assert.ok(sc.blocks.some((b) => b.type === 'note' && /カードの支払いは、まだ使えません/.test(b.text)), 'サーバーが受け付けられないときは、そう書く');
  const list = block(sc, 'list', (b) => b.id === 'products');
  assert.deepEqual(list?.items.map((r) => [r.title, r.meta, r.badge?.text, r.sub]), [['コーヒー豆 200g', '¥1,500', '販売中', '在庫 12 件・挽き方 2つ']]);
  assert.deepEqual(list?.items[0].actions?.map((a) => a.label), ['販売を止める', '削除']);
  assert.deepEqual(list?.add?.open, { screen: 'hp.product', params: { site: SITE2, id: 'new' } });
  assert.equal(block(sc, 'form', (b) => b.id === 'shipping')?.fields[0].type === 'toggle' && (block(sc, 'form', (b) => b.id === 'shipping')?.fields[0] as { value?: boolean }).value, true);
  // 状態ごと
  const text = async (p: unknown, perm: 'admin' | 'member' = 'admin') => {
    const s = await hpRegistry.screen('hp.shop', envOf(perm, answer(p), { site: SITE2 }).env);
    const n = block(s, 'note', (b) => b.title === '売上の入金先');
    return [n?.tone, n?.action?.label ?? null, n?.text.slice(0, 12)];
  };
  assert.deepEqual(await text({ state: 'pending', can_continue: true, can_connect: true }), ['info', 'Stripe の登録を続ける', 'Stripe での登録が']);
  assert.deepEqual(await text({ state: 'restricted', can_continue: false, can_connect: true }), ['info', null, 'Stripe の確認が終']);
  assert.deepEqual(await text({ state: 'ready', can_continue: false, can_connect: true }), ['ok', null, '売上を受け取る準備ができ']);
  assert.deepEqual(await text({ state: 'none', can_continue: true, can_connect: false }, 'member'), ['info', null, 'カードの支払いを受け取る']);
  assert.deepEqual(await text(null), ['warn', null, '売上の入金先を読み込めま']);
  // readonly には、変える操作を出さない
  const ro = await hpRegistry.screen('hp.shop', envOf('readonly', answer({ state: 'none', can_connect: false }), { site: SITE2 }).env);
  assert.equal(block(ro, 'list', (b) => b.id === 'products')?.add, undefined);
  assert.equal(block(ro, 'list', (b) => b.id === 'products')?.items[0].actions, undefined);
  assert.equal(block(ro, 'form', (b) => b.id === 'shipping')?.submit, undefined);

  // 編集：同じ名前の選択肢は id を引き継ぐ。画像は、送られたときだけ渡す
  const a = envOf('admin', answer({ state: 'none' }), { site: SITE2, id: P1 });
  const form = block(await hpRegistry.screen('hp.product', a.env), 'form');
  assert.deepEqual(form?.fields.map((f) => f.key), ['name', 'description', 'price', 'stock', 'category', 'image', 'variantLabel', 'variants']);
  assert.deepEqual(form?.submit, { label: '保存する', method: 'PATCH', path: `/api/app/do/shop.update?site=${SITE2}&id=${P1}` });
  await hpRegistry.run('shop.update', 'PATCH', op(a.env, { name: ' コーヒー豆 ', price: 1600, stock: null, category: '商品', variantLabel: '挽き方', variants: [{ name: '中挽き', priceDelta: 50, stock: '' }, { name: '細挽き' }] }));
  const sent = a.calls.find((c) => c.method === 'PATCH');
  assert.equal(sent?.path, `/api/products?siteId=${SITE2}&productId=${P1}`);
  assert.deepEqual(sent?.body, { product: { name: 'コーヒー豆', description: '深煎り', price: 1600, stock: null, category: '商品', variantLabel: '挽き方',
    variants: [{ id: 'v2', name: '中挽き', priceDelta: 50, stock: null }, { name: '細挽き', priceDelta: 0, stock: null }] } });
  // 断り：項目ごと
  const fields = async (v: Record<string, unknown>) => Object.keys((await failOf(hpRegistry.run('shop.add', 'POST', op(a.env, v)))).extra.fields ?? {});
  assert.deepEqual(await fields({ name: '', price: 500 }), ['name']);
  assert.deepEqual(await fields({ name: 'x', price: 49 }), ['price']);
  assert.deepEqual(await fields({ name: 'x', price: 500.5 }), ['price']);
  assert.deepEqual(await fields({ name: 'x', price: 500, stock: -1 }), ['stock']);
  assert.deepEqual(await fields({ name: 'x', price: 500, variants: [{ name: 'M', priceDelta: -480 }], variantLabel: 'サイズ' }), ['variants']);
  assert.deepEqual(await fields({ name: 'x', price: 500, variants: [{ name: 'M' }] }), ['variantLabel']);
  assert.deepEqual(await fields({ name: 'x', price: 500, image: 'http://example.com/a.jpg' }), ['image']);
  // つなぐ：答えの URL（https）を開く。https でなければ断る
  const conn = await hpRegistry.run('shop.connect', 'POST', op(a.env));
  assert.deepEqual(conn.open, { url: 'https://connect.stripe.com/setup/x' });
  assert.equal(a.calls.at(-1)?.path, '/api/laru/payments/connect');
  const badUrl = envOf('admin', (c) => (c.method === 'POST' ? ok({ url: 'javascript:alert(1)' }) : undefined), { site: SITE2 });
  assert.equal((await failOf(hpRegistry.run('shop.connect', 'POST', op(badUrl.env)))).status, 503);
});

test('注文管理：札・しぼり込み・次の状態だけを出す・返金は管理者だけ。ポイントカード：発行のあとは QR コードの画面', async () => {
  const O1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const O2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const K1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const orders = [
    { id: O1, site_id: SITE, customer_name: '田中 実', customer_email: 'm@example.com', customer_phone: '090-2222-3333', amount: 3100, status: 'paid', note: null, created_at: '2026-12-17T01:00:00Z',
      items: [{ name: 'コーヒー豆', variant: '中挽き', quantity: 2, unit: 1500 }, { name: 'ドリップ', quantity: 1, unit: 100 }], shipping: { name: '田中 実', postal_code: '150-0001', state: '東京都', city: '渋谷区', line1: '神宮前 1-2-3' } },
    { id: O2, site_id: SITE, customer_name: null, customer_email: null, customer_phone: null, amount: 800, status: 'refunded', note: null, created_at: '2026-12-16T01:00:00Z', items: [], shipping: null },
  ];
  const cards = [
    { id: K1, customer_name: '山田 太郎', customer_phone: '090-1111-2222', stamps: 2, max_stamps: 3, reward: 'コーヒー 1 杯', created_at: '2026-12-10T00:00:00Z', last_stamped_at: null },
    { id: O2, customer_name: '達成の人', customer_phone: null, stamps: 3, max_stamps: 3, reward: 'x', created_at: null, last_stamped_at: '2026-12-16T03:00:00Z' },
  ];
  const answer = (c: Call) => {
    if (c.method === 'GET' && c.path.startsWith('/api/orders')) return ok({ orders });
    if (c.method === 'GET' && c.path.startsWith('/api/loyalty')) return ok({ cards, config: null });
    if (c.method === 'POST' && c.path === '/api/loyalty') return ok({ ok: true, cardId: K1, cardUrl: 'https://laruvisona.jp/laruHP/loyalty/card/x?token=t' });
    if (c.method === 'PATCH' && c.path.startsWith('/api/loyalty')) return ok({ ok: true, stamps: 3, maxStamps: 3, completed: true, reward: 'コーヒー 1 杯' });
    if (c.method === 'PATCH' || c.method === 'POST') return ok({ order: { id: O1, status: 'refund_pending' } });
    return undefined;
  };
  const list = block(await hpRegistry.screen('hp.orders', envOf('admin', answer, { site: SITE }).env), 'list');
  assert.deepEqual(list?.items.map((r) => [r.title, r.meta, r.badge?.text, r.unread]), [['コーヒー豆（中挽き） × 2 ほか1点', '¥3,100', '入金済', true], ['注文', '¥800', '返金済', false]]);
  assert.deepEqual(block(await hpRegistry.screen('hp.orders', envOf('admin', answer, { site: SITE, status: 'refund' }).env), 'list')?.items.map((r) => r.id), [O2]);
  const labels = async (perm: 'admin' | 'member' | 'readonly', id: string) => allActions(await hpRegistry.screen('hp.order', envOf(perm, answer, { site: SITE, id }).env)).map((x) => x.label);
  assert.deepEqual(await labels('admin', O1), ['発送済にする', '完了にする', '全額返金']);
  assert.deepEqual(await labels('member', O1), ['発送済にする', '完了にする']);
  assert.deepEqual(await labels('readonly', O1), []);
  assert.deepEqual(await labels('admin', O2), [], '返金済には、操作を出さない');
  const a = envOf('admin', answer, { site: SITE, id: O1, to: 'shipped' });
  await hpRegistry.run('orders.status', 'PATCH', op(a.env));
  assert.deepEqual(a.calls.find((c) => c.method === 'PATCH')?.body, { id: O1, status: 'shipped' });
  assert.equal((await failOf(hpRegistry.run('orders.status', 'PATCH', op({ ...a.env, params: { site: SITE, id: O1, to: 'paid' } })))).status, 400);
  assert.match((await hpRegistry.run('orders.refund', 'POST', op(a.env))).message ?? '', /返金確認中/);
  assert.equal((await failOf(hpRegistry.screen('hp.order', envOf('admin', answer, { site: SITE, id: C1 }).env))).status, 404, '一覧に無い注文');

  // ポイントカード
  const l = await hpRegistry.screen('hp.loyalty', envOf('admin', answer, { site: SITE }).env);
  const rows = block(l, 'list', (b) => b.id === 'cards')?.items ?? [];
  assert.deepEqual(rows.map((r) => [r.title, r.meta, r.badge?.text ?? null, !!r.press]), [['山田 太郎', '2/3', null, true], ['達成の人', '3/3', 'たまりました', true]]);
  assert.deepEqual(rows.map((r) => [r.press?.label, (r.actions ?? []).map((x) => x.label)]), [['スタンプ', ['スタンプを 1 つ取り消す', 'お名前・電話番号を直す', 'QR コードを出し直す', 'カードを消す']], ['特典を渡した', ['スタンプを 1 つ取り消す', 'お名前・電話番号を直す', 'QR コードを出し直す', 'カードを消す']]]);
  assert.deepEqual((block(await hpRegistry.screen('hp.loyalty', envOf('readonly', answer, { site: SITE }).env), 'list', (b) => b.id === 'cards')?.items ?? []).map((r) => [!!r.press, r.actions]), [[false, undefined], [false, undefined]], '見るだけの人には、操作を出さない');
  assert.match(typeof rows[0].press?.confirm === 'object' ? rows[0].press.confirm.text : '', /2\/3枚 → 3\/3枚/);
  assert.ok(l.blocks.some((b) => b.type === 'note' && /はじめに、下の「カードの内容」を決めて/.test(b.text)), '設定がまだのとき');
  assert.equal(block(l, 'list', (b) => b.id === 'cards')?.add, undefined, '特典を決めるまで、カードは発行できない');
  assert.equal((block(l, 'form', (b) => b.id === 'config')?.fields.find((f) => f.key === 'reward') as { value?: string }).value, '', '特典を、こちらで決めておかない');
  const b = envOf('member', answer, { site: SITE, id: K1 });
  const issued = await hpRegistry.run('loyalty.issue', 'POST', op(b.env, { customerName: ' 山田 太郎 ', customerPhone: '' }));
  assert.deepEqual(b.calls.find((c) => c.method === 'POST')?.body, { action: 'issue', siteId: SITE, customerName: '山田 太郎', customerPhone: '' });
  assert.equal(issued.screen?.screen, 'hp.loyalty.card');
  assert.equal(block(issued.screen!, 'qr')?.text, 'https://laruvisona.jp/laruHP/loyalty/card/x?token=t');
  assert.match((await hpRegistry.run('loyalty.stamp', 'PATCH', op(b.env))).message ?? '', /スタンプがたまりました。特典：コーヒー 1 杯/);
  assert.equal((await failOf(hpRegistry.run('loyalty.stamp', 'PATCH', op({ ...b.env, params: { site: SITE, id: O2 } })))).status, 409, '達成したカード');
  assert.equal((await failOf(hpRegistry.run('loyalty.stamp', 'PATCH', op({ ...b.env, params: { site: SITE, id: C2 } })))).status, 404, 'このサイトに無いカード');
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('loyalty.configure', 'POST', op(b.env, { cardName: 'x', maxStamps: 0, reward: 'y' })))).extra.fields ?? {}), ['maxStamps']);
  // 発行したあとの操作（2026-12-27）：このサイトのカードだけに、決まった操作だけを送る
  const sent = async (name: string, method: 'PATCH' | 'POST' | 'DELETE', values: Record<string, unknown> = {}) => { const c = envOf('member', (x) => (x.method === 'GET' ? answer(x) : ok({ ok: true, stamps: 1, maxStamps: 3, cardUrl: 'https://laruvisona.jp/hp/card/x?token=t' })), { site: SITE, id: K1 }); const r = await hpRegistry.run(name, method, op(c.env, values)); const w = c.calls.find((x) => x.method !== 'GET'); return [w?.method, w?.path, w?.body, r.screen?.title ?? r.message]; };
  assert.deepEqual(await sent('loyalty.undo', 'PATCH'), ['PATCH', `/api/loyalty?cardId=${K1}`, { action: 'undo' }, 'スタンプを 1 つ取り消しました（1/3枚）']);
  assert.deepEqual(await sent('loyalty.redeem', 'PATCH'), ['PATCH', `/api/loyalty?cardId=${K1}`, { action: 'redeem' }, '山田 太郎 さんのカードを、0 に戻しました。']);
  assert.deepEqual(await sent('loyalty.edit', 'PATCH', { customerName: ' 山本 ', customerPhone: '' }), ['PATCH', `/api/loyalty?cardId=${K1}`, { action: 'edit', customerName: '山本', customerPhone: '' }, '直しました。']);
  assert.deepEqual(await sent('loyalty.reissue', 'POST'), ['PATCH', `/api/loyalty?cardId=${K1}`, { action: 'reissue' }, '新しい QR コード']);
  assert.deepEqual((await sent('loyalty.delete', 'DELETE')).slice(0, 2), ['DELETE', `/api/loyalty?cardId=${K1}`]);
  for (const name of ['loyalty.undo', 'loyalty.redeem'] as const) assert.equal((await failOf(hpRegistry.run(name, 'PATCH', op({ ...b.env, params: { site: SITE, id: C2 } })))).status, 404, `${name}：このサイトに無いカード`);
});

test('顧客：CRM の数字と段階・メールの送信（しるし・A/B・戻る）・シーケンスの 1 通目は即時・会員の削除は管理者だけ', async () => {
  const RID = '99999999-9999-4999-8999-999999999999';
  const M1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const subs = [
    { id: C1, email: 'a@example.com', name: '秋山', subscribed_at: '2026-12-10T00:00:00Z', unsubscribed_at: null },
    { id: C2, email: 'b@example.com', name: null, subscribed_at: '2026-06-01T00:00:00Z', unsubscribed_at: null },
    { id: M1, email: 'c@example.com', name: null, subscribed_at: '2026-06-01T00:00:00Z', unsubscribed_at: '2026-07-01T00:00:00Z' },
  ];
  const seq = { id: 'seq_1', name: 'フォロー', trigger: 'manual', steps: [{ delay: 0, subject: 's', body: 'b' }], active: true, enrolledCount: 2, sentCount: 0, lastSentAt: null, createdAt: '2026-12-01T00:00:00Z' };
  const answer = (c: Call) => {
    if (c.method === 'GET' && c.path.includes('/subscribers')) return ok({ subscribers: subs });
    if (c.method === 'GET' && c.path.startsWith('/api/newsletter/campaigns')) return ok({ campaigns: [] });
    if (c.method === 'GET' && c.path.startsWith('/api/newsletter/settings')) return ok({ paused: false });
    if (c.method === 'GET' && c.path.startsWith('/api/sequences')) return ok({ sequences: [seq] });
    if (c.method === 'GET' && c.path.startsWith('/api/hp/members/manage')) return ok({ members: [{ id: M1, email: 'm@example.com', name: '会員', plan: 'paid', status: 'active', created_at: '2026-12-01T00:00:00Z' }] });
    if (c.method === 'POST' && c.path === '/api/newsletter/send') return ok({ ok: true, sent: 3, failed: 1, groups: { A: 2, B: 1 } });
    if (c.method === 'POST' && c.path === '/api/sequences/enroll') return no(409, { error: 'この顧客は登録済みです' });
    if (c.method !== 'GET') return ok({ ok: true, sequence: { id: 'seq_2' } });
    return undefined;
  };
  // CRM：今月（12 月）の 2 件・成約 0・期限の来たフォロー 1 件。段階は 未対応／対応中／成約
  const crm = await hpRegistry.screen('hp.crm', envOf('admin', answer, { site: SITE }).env);
  assert.deepEqual(block(crm, 'stats')?.items.map((x) => [x.label, x.value]), [['今月の問い合わせ', '2件'], ['今月の成約', '0件'], ['成約率', '0%'], ['連絡の期限', '1件']]);
  assert.deepEqual(block(crm, 'tabs')?.options.map((o) => o.label), ['未対応（1）', '対応中（1）', '成約（0）']);
  const row = block(crm, 'list')?.items[0];
  assert.deepEqual([row?.id, row?.open], [C1, { screen: 'hp.contact', params: { site: SITE, id: C1 } }]);
  assert.deepEqual(row?.actions?.map((a) => a.label), ['対応中にする', '成約にする']);
  assert.equal(block(await hpRegistry.screen('hp.crm', envOf('admin', answer, { site: SITE, stage: 'in_progress' }).env), 'list')?.items[0].badge?.text, '期限を過ぎています');
  assert.equal(block(await hpRegistry.screen('hp.crm', envOf('readonly', answer, { site: SITE }).env), 'list')?.items[0].actions, undefined);
  const mv = envOf('member', answer, { site: SITE, id: C1, to: 'done' });
  assert.match((await hpRegistry.run('crm.move', 'POST', op(mv.env))).message ?? '', /山田 花子 を「成約」にしました/);
  assert.deepEqual(mv.calls.find((c) => c.method === 'PATCH')?.body, { id: C1, crm_status: 'done' });
  assert.equal((await failOf(hpRegistry.run('crm.move', 'POST', op({ ...mv.env, params: { site: SITE, id: C1, to: 'lost' } })))).status, 400, '失注は、問い合わせの画面で');

  // メール：書く画面（セグメントの数・確かめ・しるし）。送信は、API の形で渡して、前の画面へ戻る
  const compose = await hpRegistry.screen('hp.newsletter.compose', envOf('admin', answer, { site: SITE }).env);
  const form = block(compose, 'form');
  assert.deepEqual((form?.fields[0] as { options: Array<{ label: string }> }).options.map((o) => o.label), ['全員（2件）', 'この 30 日に登録した人（1件）', '登録から 30〜90 日の人（0件）', '登録から 90 日より長い人（1件）', '自分だけ（送る前の確かめ）']);
  assert.match(form?.submit?.path ?? '', /^\/api\/app\/do\/newsletter\.send\?site=[0-9a-f-]+&rid=[0-9a-f-]{36}$/);
  assert.equal(typeof form?.submit?.confirm === 'object' && form.submit.confirm.title, '送信内容の確認');
  assert.deepEqual(typeof form?.submit?.confirm === 'object' && form.submit.confirm.show, ['segment', 'subject', 'subjectB', 'body'], '送る前に、相手と中身を出す');
  // 自分だけに 1 通：登録者には送らず、書いた内容を残して同じ画面へ
  const me = envOf('admin', (c: Call) => (c.path === '/api/newsletter/send' ? ok({ ok: true, test: true, to: 'me@example.com' }) : answer(c)), { site: SITE, rid: RID });
  const tried = await hpRegistry.run('newsletter.send', 'POST', op(me.env, { segment: 'me', subject: '件名', body: '本文です' }));
  assert.equal((me.calls.find((c) => c.method === 'POST')?.body as { test?: boolean }).test, true);
  assert.deepEqual([tried.back, block(tried.screen!, 'form')?.fields.map((f) => (f as { value?: unknown }).value)], [undefined, ['all', '件名', false, '', '本文です']]);
  assert.ok(tried.screen!.blocks.some((b) => b.type === 'note' && /me@example\.com に、確かめのメール/.test(b.text)));
  assert.equal(block(await hpRegistry.screen('hp.newsletter.compose', envOf('member', answer, { site: SITE }).env), 'form')?.submit, undefined);
  // 古いアプリ（送る前の確かめを出せない）には、送信を出さない・送らせない
  const old = { ...envOf('admin', answer, { site: SITE, rid: RID }).env, ver: 1 };
  const oldScreen = await hpRegistry.screen('hp.newsletter.compose', old);
  assert.equal(block(oldScreen, 'form')?.submit, undefined);
  assert.ok(oldScreen.blocks.some((b) => b.type === 'note' && /アプリを最新の版に更新/.test(b.text)));
  assert.equal((await failOf(hpRegistry.run('newsletter.send', 'POST', op(old, { subject: 'x', body: 'y' })))).status, 400);
  const s = envOf('admin', answer, { site: SITE, rid: RID });
  const sent = await hpRegistry.run('newsletter.send', 'POST', op(s.env, { segment: 'veteran', subject: ' 件名A ', ab: true, subjectB: '件名B', body: '本文\n2 行目' }));
  assert.deepEqual(s.calls.find((c) => c.method === 'POST')?.body, { siteId: SITE, requestId: RID, subject: '件名A', body: '本文\n2 行目', segment: 'veteran', subjectB: '件名B' });
  assert.deepEqual([sent.message, sent.back, sent.open], ['3件に送信しました（件名 A 2件・件名 B 1件）・1件は送れませんでした', true, undefined]);
  await hpRegistry.run('newsletter.send', 'POST', op(s.env, { segment: 'all', subject: 'x', ab: false, subjectB: '使わない', body: 'y' }));
  assert.equal((s.calls.at(-1)?.body as { subjectB?: string }).subjectB, undefined, 'A/B でなければ、件名 B は送らない');
  const fields = async (v: Record<string, unknown>, params = { site: SITE, rid: RID }) => (await failOf(hpRegistry.run('newsletter.send', 'POST', op({ ...s.env, params }, v)))).extra.fields ?? {};
  assert.deepEqual(Object.keys(await fields({ subject: '', body: 'y' })), ['subject']);
  assert.deepEqual(Object.keys(await fields({ subject: 'x', body: ' ' })), ['body']);
  assert.deepEqual(Object.keys(await fields({ subject: 'x', body: 'y', segment: 'vip' })), ['segment']);
  assert.deepEqual(Object.keys(await fields({ subject: 'x', body: 'y', ab: true })), ['subjectB']);
  assert.equal((await failOf(hpRegistry.run('newsletter.send', 'POST', op({ ...s.env, params: { site: SITE } }, { subject: 'x', body: 'y' })))).status, 400, 'しるしの無い送信は断る');
  // 登録者：解除は、その人のメールで API へ。解除済みは、もう呼ばない
  const u = envOf('member', answer, { site: SITE, id: C1 });
  await hpRegistry.run('newsletter.unsubscribe', 'DELETE', op(u.env));
  assert.deepEqual([u.calls.at(-1)?.path, u.calls.at(-1)?.body], [`/api/newsletter/${SITE}/subscribers`, { email: 'a@example.com' }]);
  const u2 = envOf('member', answer, { site: SITE, id: M1 });
  assert.match((await hpRegistry.run('newsletter.unsubscribe', 'DELETE', op(u2.env))).message ?? '', /解除済み/);
  assert.equal(u2.calls.some((c) => c.method === 'DELETE'), false);

  // シーケンス：1 通目は即時に直す。登録済みは、項目の断りにする。知らせ（有効なのに 1 通も出ていない）
  const q = envOf('admin', answer, { site: SITE, id: 'seq_1' });
  const detail = await hpRegistry.screen('hp.sequence', q.env);
  assert.ok(detail.blocks.some((b) => b.type === 'note' && /まだ 1 通も送っていません/.test(b.text)));
  assert.deepEqual(allActions(detail).map((a) => a.label), ['止める', 'お客さまを選んで送る', '削除']);
  await hpRegistry.run('sequences.update', 'PATCH', op(q.env, { name: 'フォロー', trigger: 'booking', steps: [{ delay: 12, subject: 'a', body: 'b' }, { delay: 24, subject: 'c', body: 'd' }] }));
  assert.deepEqual(q.calls.find((c) => c.method === 'PATCH')?.body, { name: 'フォロー', trigger: 'booking', steps: [{ delay: 0, subject: 'a', body: 'b' }, { delay: 24, subject: 'c', body: 'd' }] });
  assert.deepEqual((await failOf(hpRegistry.run('sequences.enroll', 'POST', op(q.env, { contact: C1 })))).extra.fields, { contact: 'この方には、もう送り始めています。' });
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('sequences.update', 'PATCH', op(q.env, { name: 'x', trigger: 'manual', steps: [{ subject: 'a', body: 'b' }, { subject: 'c', body: 'd' }] })))).extra.fields ?? {}), ['steps'], '2 通目の間隔が無い');
  const created = await hpRegistry.run('sequences.create', 'POST', op(q.env, { name: '新しい', trigger: 'manual', steps: [{ subject: 'a', body: 'b' }] }));
  assert.deepEqual(created.open, { screen: 'hp.sequence', params: { site: SITE, id: 'seq_2' } });
  // 日と時間で決められる（表は時間で持つ）。1 年をこえる・空は断る
  await hpRegistry.run('sequences.update', 'PATCH', op(q.env, { name: 'x', trigger: 'visit', steps: [{ delay: 3, unit: 'day', subject: 'a', body: 'b' }, { delay: 45, unit: 'day', subject: 'c', body: 'd' }, { delay: 6, unit: 'hour', subject: 'e', body: 'f' }] }));
  assert.deepEqual((q.calls.at(-1)?.body as { trigger: string; steps: Array<{ delay: number }> }), { name: 'x', trigger: 'visit', steps: [{ delay: 0, subject: 'a', body: 'b' }, { delay: 1080, subject: 'c', body: 'd' }, { delay: 6, subject: 'e', body: 'f' }] });
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('sequences.update', 'PATCH', op(q.env, { name: 'x', trigger: 'visit', steps: [{ subject: 'a', body: 'b' }, { delay: 400, unit: 'day', subject: 'c', body: 'd' }] })))).extra.fields ?? {}), ['steps']);
  // よく使う形：一覧から選ぶと、文の入った画面が開く。予約表を始めていないときは、そう知らせる
  const shape = { trigger: 'visit', name: '来店のお礼', hint: 'h', steps: [{ delay: 0, subject: 'ご来店ありがとうございました', body: 'b' }, { delay: 1080, subject: 'その後', body: 'd' }] };
  const withShapes = (o: Record<string, unknown> = {}) => (c: Call) => (c.method === 'GET' && c.path.startsWith('/api/sequences') ? ok({ sequences: [], templates: [shape], schedule: false, linked: true, ...o }) : answer(c));
  const lite = { plan: 'hp-bot', subscription_status: 'active' };
  const menu = await hpRegistry.screen('hp.sequences', envOf('admin', withShapes(), { site: SITE }, lite).env);
  assert.deepEqual(block(menu, 'list', (b) => b.id === 'templates')?.items.map((x) => [x.title, x.open]), [['来店のお礼', { screen: 'hp.sequence', params: { site: SITE, id: 'new', from: 'visit' } }]]);
  assert.equal(block(await hpRegistry.screen('hp.sequences', envOf('readonly', withShapes(), { site: SITE }, lite).env), 'list', (b) => b.id === 'templates'), undefined);
  const fresh = await hpRegistry.screen('hp.sequence', envOf('admin', withShapes(), { site: SITE, id: 'new', from: 'visit' }, lite).env), made = block(fresh, 'form')!;
  assert.deepEqual(made.fields.map((f) => (f as { value?: unknown }).value), ['来店のお礼', 'visit', [{ delay: 0, unit: 'hour', subject: 'ご来店ありがとうございました', body: 'b' }, { delay: 45, unit: 'day', subject: 'その後', body: 'd' }]]);
  assert.ok(fresh.blocks.some((b) => b.type === 'note' && /受け付けを始めると、動きます/.test(b.text) && !!b.action));
  assert.ok(!(await hpRegistry.screen('hp.sequence', envOf('admin', withShapes({ schedule: true }), { site: SITE, id: 'new', from: 'visit' }, lite).env)).blocks.some((b) => b.type === 'note'));
  const blank = await hpRegistry.screen('hp.sequence', envOf('admin', withShapes(), { site: SITE, id: 'new' }, lite).env);
  assert.deepEqual(block(blank, 'form')!.fields.slice(0, 2).map((f) => (f as { value?: unknown }).value), ['', 'manual']);
  // プラン：シーケンスの無いプランには、作る入口を出さない
  const free = await hpRegistry.screen('hp.sequences', envOf('admin', answer, { site: SITE }, { plan: 'hp', subscription_status: 'active' }).env);
  assert.equal(block(free, 'list')?.add, undefined);
  assert.ok(free.blocks.some((b) => b.type === 'note' && /Lite 以上のプラン/.test(b.text)));

  // 会員：削除は管理者だけ
  const members = await hpRegistry.screen('hp.members', envOf('admin', answer, { site: SITE }).env);
  assert.deepEqual(block(members, 'list')?.items.map((r) => [r.title, r.badge?.text, r.actions?.map((a) => a.label)]), [['m@example.com', '有料', ['削除する']]]);
  assert.equal(block(await hpRegistry.screen('hp.members', envOf('member', answer, { site: SITE }).env), 'list')?.items[0].actions, undefined);
});

test('集客と分析：ポップアップは設定の popups だけを書き換える・予約はその日の 9 時（日本）・ヒートマップの点・会話ログ・翻訳はプランで出し分け', async () => {
  const P1 = '1766000000000123';
  const popup = { id: P1, title: '相談会', body: 'b', buttonText: '予約', buttonUrl: '#contact', trigger: 'timer', triggerValue: 10, bgColor: '#0c1a3a', textColor: '#ffffff', enabled: true, createdAt: '2026-12-01T00:00:00Z', maxShows: 0, hideForDays: 7 };
  const POST = 'abababab-abab-4bab-8bab-abababababab';
  const CONV = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  const site = { ...sites[0], settings_json: { popups: [popup], notifyEmail: 'a@example.com', translations: { en: { translatedAt: '2026-12-10T00:00:00Z', textCount: 42 } } } };
  const answer = (c: Call) => {
    if (c.method === 'GET' && c.path === `/api/sites/${SITE}`) return ok({ site, content_version: 'v1' });
    if (c.method === 'GET' && c.path.startsWith('/api/heatmap')) return c.path.includes('type=scroll')
      ? ok({ type: 'scroll', total: 4, histogram: [{ depth: 0, count: 4, pct: 100 }, { depth: 50, count: 1, pct: 25 }, { depth: 100, count: 0, pct: 0 }] })
      : ok({ type: 'click', points: [{ x: 50, y: 50 }, { x: 10.26, y: 90 }, { x: 'x', y: 1 }], total: 3 });
    if (c.method === 'GET' && c.path.includes('/posts?all=true')) return ok({ posts: [
      { id: POST, site_id: SITE, title: '年始の営業', category: 'お知らせ', published: false, published_at: '2026-12-17T00:00:00Z', scheduled_at: null },
      { id: C1, site_id: SITE, title: '公開済み', category: null, published: true, published_at: '2026-12-05T00:00:00Z', scheduled_at: null },
      { id: C2, site_id: SITE, title: '予約済み', category: null, published: false, published_at: null, scheduled_at: '2026-12-24T00:00:00Z' }] });
    if (c.method === 'GET' && c.path.startsWith('/api/larubot/conversations')) return ok({ conversations: [{ id: CONV, session_id: 's', summary: null, created_at: '2026-12-16T00:00:00Z', updated_at: '2026-12-16T01:00:00Z', messages: [{ role: 'user', content: '駐車場は？' }, { role: 'assistant', content: 'あります' }] }] });
    if (c.method === 'POST' && c.path === '/api/ai/lead-score') return ok({ scores: [{ conversationId: CONV, score: 82, intent: 'hot', reasons: ['来店の意思'], suggestedAction: '電話する' }] });
    if (c.method === 'POST' && c.path === '/api/ai/chat-analysis') return ok({ ok: true, analysis: null, message: 'ユーザーメッセージが見つかりませんでした。' });
    if (c.method === 'POST' && c.path === '/api/ai/translate') return ok({ textCount: 12, sample: [{ src: 'ようこそ', dst: 'Welcome' }] });
    if (c.method === 'PATCH') return ok({ ok: true, post: {} });
    return undefined;
  };
  // ポップアップ：一覧・保存（popups だけを送る）・無効化・削除・入力の断り
  const list = block(await hpRegistry.screen('hp.popups', envOf('admin', answer, { site: SITE }).env), 'list');
  assert.deepEqual(list?.items.map((r) => [r.title, r.sub, r.badge?.text, r.actions?.map((a) => a.label)]), [['相談会', '開いてから 10 秒で出す', '出しています', ['止める', '削除']]]);
  const a = envOf('member', answer, { site: SITE, id: P1 });
  const base = { title: ' 相談会 2 ', body: '1 行目\n2 行目', buttonText: '予約', buttonUrl: '/menu', trigger: 'exit', scrollValue: 50, timerValue: 10, maxShows: 2, hideForDays: 0, bgColor: '#112233', textColor: '#ffffff' };
  await hpRegistry.run('popups.save', 'POST', op(a.env, base));
  const saved = a.calls.find((c) => c.method === 'PATCH');
  assert.equal(saved?.path, `/api/sites/${SITE}`);
  assert.deepEqual(saved?.body, { settings_patch: { popups: [{ ...popup, title: '相談会 2', body: '1 行目 2 行目', buttonUrl: '/menu', trigger: 'exit', triggerValue: 0, maxShows: 2, hideForDays: 0, bgColor: '#112233' }] } });
  const created = await hpRegistry.run('popups.save', 'POST', op({ ...a.env, params: { site: SITE, id: 'new' } }, { ...base, trigger: 'scroll', scrollValue: 60 }));
  const added = (a.calls.at(-1)?.body as { settings_patch: { popups: Array<Record<string, unknown>> } }).settings_patch.popups;
  assert.deepEqual([created.back, added.length, added[1].enabled, added[1].triggerValue, /^\d{16,}$/.test(String(added[1].id))], [true, 2, true, 60, true]);
  // 新しく作る画面：見本の文を入れておかない・行き先は選ぶ形・すぐ出すかを選べる
  const blank = block(await hpRegistry.screen('hp.popup', { ...a.env, params: { site: SITE, id: 'new' } }), 'form')!;
  const valueOf = (key: string) => (blank.fields.find((f) => f.key === key) as { value?: unknown }).value;
  assert.deepEqual([valueOf('title'), valueOf('body'), valueOf('buttonUrl__to'), valueOf('enabled')], ['', '', '#contact', true]);
  assert.deepEqual(blank.fields.filter((f) => f.fine).map((f) => f.key), ['maxShows', 'bgColor', 'textColor']);
  const picks = async (values: Record<string, unknown>) => { await hpRegistry.run('popups.save', 'POST', op(a.env, { ...base, buttonUrl: undefined, ...values })); return (a.calls.at(-1)?.body as { settings_patch: { popups: Array<{ buttonUrl: string }> } }).settings_patch.popups[0].buttonUrl; };
  assert.equal(await picks({ buttonUrl__to: 'tel', buttonUrl__tel: '03-1234-5678' }), 'tel:0312345678');
  assert.equal(await picks({ buttonUrl__to: 'url', buttonUrl: 'https://example.com/a' }), 'https://example.com/a');
  assert.equal(await picks({ buttonUrl__to: 'keep' }), '#contact', 'いまのまま');
  await hpRegistry.run('popups.save', 'POST', op({ ...a.env, params: { site: SITE, id: 'new' } }, { ...base, enabled: false, bgColor: '#777777', textColor: '#888888' }));
  assert.equal((a.calls.at(-1)?.body as { settings_patch: { popups: Array<{ enabled: boolean }> } }).settings_patch.popups.at(-1)?.enabled, false, 'まだ出さない');
  assert.match((await hpRegistry.run('popups.save', 'POST', op(a.env, { ...base, bgColor: '#777777', textColor: '#888888' }))).message ?? '', /地の色と文字の色が近い/);
  await hpRegistry.run('popups.enable', 'POST', op({ ...a.env, params: { site: SITE, id: P1, to: 'off' } }));
  assert.equal((a.calls.at(-1)?.body as { settings_patch: { popups: Array<{ enabled: boolean }> } }).settings_patch.popups[0].enabled, false);
  await hpRegistry.run('popups.delete', 'DELETE', op(a.env));
  assert.deepEqual((a.calls.at(-1)?.body as { settings_patch: { popups: unknown[] } }).settings_patch.popups, []);
  const field = async (v: Record<string, unknown>) => Object.keys((await failOf(hpRegistry.run('popups.save', 'POST', op(a.env, { ...base, ...v })))).extra.fields ?? {})[0];
  assert.deepEqual([await field({ title: '' }), await field({ buttonUrl: 'http://example.com' }), await field({ trigger: 'timer', timerValue: 0 }), await field({ maxShows: 1001 }), await field({ textColor: '#fff' })], ['title', 'buttonUrl', 'timerValue', 'maxShows', 'textColor']);
  assert.equal((await failOf(hpRegistry.run('popups.delete', 'DELETE', op({ ...a.env, params: { site: SITE, id: 'none' } })))).status, 404);

  // ヒートマップ：点は [横 %, 縦 %]。形の違うものは捨てる。スクロールは到達率のグラフ
  const heat = block(await hpRegistry.screen('hp.heatmap', envOf('readonly', answer, { site: SITE }).env), 'heat');
  assert.deepEqual(heat?.points, [[50, 50], [10.3, 90]]);
  const scroll = await hpRegistry.screen('hp.heatmap', envOf('readonly', answer, { site: SITE, type: 'scroll', device: 'mobile' }).env);
  assert.deepEqual(block(scroll, 'chart')?.series[0].values, [100, 25, 0]);
  assert.ok(scroll.blocks.some((b) => b.type === 'note' && b.tone === 'warn' && /半分まで読んだ人は 25% で、少なめです/.test(b.text)));
  assert.ok(!/ビューポート|CTA|コンバージョン|ファーストビュー|セッション/.test(JSON.stringify([heat, scroll.blocks])), '専門の言葉を使わない');

  // カレンダー：予約は、その日の 9 時（日本）。管理者だけ。公開済みは予約できない
  const cal = await hpRegistry.screen('hp.calendar', envOf('admin', answer, { site: SITE, month: '2026-12' }).env);
  assert.deepEqual(block(cal, 'calendar')?.days, [{ date: '2026-12-05', count: 1 }, { date: '2026-12-24', count: 1, state: 'planned', label: '予約' }]);
  assert.deepEqual(block(cal, 'list', (b) => b.id === 'drafts')?.items.map((r) => [r.id, r.actions?.map((x) => x.label)]), [[POST, ['公開する日を決める']]]);
  assert.equal(block(await hpRegistry.screen('hp.calendar', envOf('member', answer, { site: SITE }).env), 'list', (b) => b.id === 'drafts')?.items[0].actions, undefined);
  const s = envOf('admin', answer, { site: SITE, id: POST });
  assert.match((await hpRegistry.run('calendar.schedule', 'POST', op(s.env, { date: '2026-12-24' }))).message ?? '', /12月24日の 9 時に公開します/);
  assert.deepEqual([s.calls.at(-1)?.path, s.calls.at(-1)?.body], [`/api/posts/${POST}`, { scheduled_at: '2026-12-24T00:00:00.000Z' }]);
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('calendar.schedule', 'POST', op(s.env, { date: '2026-12-16' })))).extra.fields ?? {}), ['date'], 'きのうは選べない');
  assert.equal((await failOf(hpRegistry.run('calendar.schedule', 'POST', op({ ...s.env, params: { site: SITE, id: C1 } }, { date: '2026-12-24' })))).status, 400, '公開済み');
  await hpRegistry.run('calendar.schedule', 'POST', op({ ...s.env, params: { site: SITE, id: C2, clear: '1' } }));
  assert.deepEqual(s.calls.at(-1)?.body, { scheduled_at: null });

  // 会話ログ：数字・会話の向き・AI の答えを、同じ画面に足して返す
  const logs = await hpRegistry.screen('hp.chatlogs', envOf('admin', answer, { site: SITE }).env);
  assert.deepEqual(block(logs, 'stats')?.items.map((x) => x.value), ['1件', '1回', '1件']);
  assert.deepEqual(block(await hpRegistry.screen('hp.chatlog', envOf('readonly', answer, { site: SITE, id: CONV }).env), 'talk')?.messages.map((m) => [m.who, m.text]), [['them', '駐車場は？'], ['ai', 'あります']]);
  const l = envOf('admin', answer, { site: SITE });
  const leads = await hpRegistry.run('chatlogs.leads', 'POST', op(l.env));
  assert.deepEqual(block(leads.screen!, 'list', (b) => b.id === 'leads')?.items.map((r) => [r.title, r.badge?.text, r.open]), [['駐車場は？', '見込み 高い・82点', { screen: 'hp.chatlog', params: { site: SITE, id: CONV } }]]);
  const none = await hpRegistry.run('chatlogs.analyze', 'POST', op(l.env));
  assert.ok(none.screen?.blocks.some((b) => b.type === 'note' && /ユーザーメッセージが見つかりませんでした/.test(b.text)));

  // 多言語翻訳：翻訳済みの言語の URL・実行のあとはサンプルを足す・使えないプランには実行を出さない
  const tr = await hpRegistry.screen('hp.translate', envOf('admin', answer, { site: SITE }).env);
  assert.deepEqual(block(tr, 'list')?.items.map((r) => [r.title, r.badge?.text ?? null, r.press?.label]), [['英語', '訳した文 42件', '訳し直す'], ['中国語', null, 'AI で訳す'], ['韓国語', null, 'AI で訳す']]);
  assert.match(block(tr, 'copy')?.text ?? '', /\/hp\/sakura\?lang=en$/);
  // 訳したあとに増えた文があるとき：数と、続きを訳すボタン・わけを出す（訳していない言葉には出さない）
  const more = await hpRegistry.screen('hp.translate', envOf('admin', (c) => (c.method === 'GET' && c.path.startsWith('/api/ai/translate?siteId=') ? ok({ left: { en: 3 } }) : answer(c)), { site: SITE }).env);
  assert.deepEqual(block(more, 'list')?.items.map((r) => [r.meta, r.press?.label]), [['残り 3件', '続きを訳す'], ['訳す', 'AI で訳す'], ['訳す', 'AI で訳す']]);
  assert.ok(more.blocks.some((b) => b.type === 'note' && b.title === 'まだ訳していない文があります') && !tr.blocks.some((b) => b.type === 'note' && b.title === 'まだ訳していない文があります'));
  const ran = await hpRegistry.run('translate.run', 'POST', op({ ...l.env, params: { site: SITE, locale: 'ko' } }));
  assert.deepEqual(l.calls.find((c) => c.path === '/api/ai/translate')?.body, { siteId: SITE, targetLocale: 'ko' });
  assert.match(ran.message ?? '', /韓国語に訳しました（12件）/);
  assert.deepEqual(block(ran.screen!, 'kv')?.rows, [{ label: 'ようこそ', value: 'Welcome' }]);
  assert.equal((await failOf(hpRegistry.run('translate.run', 'POST', op({ ...l.env, params: { site: SITE, locale: 'fr' } })))).status, 400);
  const hp = await hpRegistry.screen('hp.translate', envOf('admin', answer, { site: SITE }, { plan: 'hp', subscription_status: 'active' }).env);
  assert.equal(block(hp, 'list')?.items[0].press, undefined);
});

test('アプリの版：X-LARUHP-Client の screens= を読む。書いていない・読めないものは 1', () => {
  assert.equal(screensVersion('app; screens=2'), 2);
  assert.equal(screensVersion('app;screens=12'), 12);
  assert.equal(screensVersion('app'), 1);
  assert.equal(screensVersion(null), 1);
  assert.equal(screensVersion('app; screens=0'), 1);
  assert.equal(screensVersion('app; xscreens=9'), 1);
  assert.equal(screensVersion('app; screens=two'), 1);
});

test('設定と道具：週次レポート・Instagram・Google のお店と AI の返信案・サイト診断・データの書き出し（本人のメールへ）', async () => {
  process.env.PUBLIC_RATE_LIMIT_SECRET = 'x'.repeat(40);
  const reviews = [{ author_name: '田中', rating: 5, text: 'コーヒーがおいしい', relative_time_description: '1 週間前' }, { author_name: '佐藤', rating: 2, text: '', relative_time_description: '2 か月前' }];
  const subs = [{ id: 's1', email: 'a@example.com', name: '=SUM(A1)', subscribed_at: '2026-12-10T00:00:00Z', unsubscribed_at: null }, { id: 's2', email: 'b@example.com', name: null, subscribed_at: '2026-06-01T00:00:00Z', unsubscribed_at: '2026-07-01T00:00:00Z' }];
  const answer = (o: { ig?: unknown; place?: string | null } = {}) => (c: Call) => {
    if (c.method === 'GET' && c.path === '/api/account/profile') return ok({ business_name: 'さくら珈琲店', gmb_place_id: o.place === undefined ? 'ChIJabc' : o.place, instagram_username: o.ig ? 'sakura' : null });
    if (c.method === 'GET' && c.path === '/api/digest/settings') return ok({ enabled: true });
    if (c.method === 'GET' && c.path === '/api/instagram') return ok(o.ig ?? { connected: false, media: [] });
    if (c.method === 'POST' && c.path === '/api/instagram') return (c.body as { access_token: string }).access_token.startsWith('bad') ? no(400, { error: 'Invalid access token' }) : ok({ ok: true, username: 'sakura' });
    if (c.method === 'GET' && c.path.startsWith('/api/google/reviews')) return ok({ name: 'さくら珈琲店', rating: 4.3, totalRatings: 128, reviews });
    if (c.method === 'POST' && c.path === '/api/ai/review-reply') return ok({ replies: ['案 1', ' 案 2 ', '案 3', '案 4'] });
    if (c.method === 'GET' && c.path.endsWith('/pagespeed')) return ok({ url: 'https://x', mobile: { performance: 42, accessibility: 90, seo: 100, bestPractices: 80 }, desktop: null });
    if (c.method === 'POST' && c.path === '/api/ai/site-audit') return ok({ ok: true, audit: { score: 72, summary: '全体によくできています。', items: [{ category: '導線', issue: 'ボタンが下にある', suggestion: '上にも置く', impact: 'low', score: 85 }, { category: 'SEO最適化', issue: '説明文が短い', suggestion: '120 字にする', impact: 'high', score: 40 }] } });
    if (c.method === 'GET' && c.path.includes('/subscribers')) return ok({ subscribers: subs });
    if (c.method === 'GET' && c.path.endsWith('/export-html')) return { status: 200, ok: true, data: null, text: '<!doctype html><title>x</title>' };
    if (c.method !== 'GET') return ok({ ok: true });
    return undefined;
  };

  // 設定：週次レポートと、外部連携の入口
  const st = await hpRegistry.screen('hp.settings', envOf('admin', answer({ ig: { connected: true, media: [] } }), { site: SITE }).env);
  assert.deepEqual(block(st, 'form')?.fields.map((f) => [f.label, (f as { value?: boolean }).value]), [['メールで受け取る', true]]);
  assert.deepEqual(block(st, 'list', (b) => b.id === 'integrations')?.items.map((r) => [r.title, r.badge?.text ?? null, r.open]), [
    ['Instagram', 'つながっています', { screen: 'hp.settings.instagram', params: { site: SITE } }],
    ['Google のお店の口コミ', '選んであります', { screen: 'hp.settings.gmb', params: { site: SITE } }],
    ['Google 検索での見つかり方', null, { screen: 'hp.gsc', params: { site: SITE } }]]);
  const d = envOf('readonly', answer(), {});
  await hpRegistry.run('settings.digest', 'PATCH', op(d.env, { enabled: false }));
  assert.deepEqual([d.calls.at(-1)?.path, d.calls.at(-1)?.body], ['/api/digest/settings', { enabled: false }]);

  // Instagram：値は secret の項目で受ける。だめなトークンは、項目の断り
  const ig = await hpRegistry.screen('hp.settings.instagram', envOf('admin', answer(), {}).env);
  assert.deepEqual(block(ig, 'form')?.fields.map((f) => [f.key, f.type]), [['access_token', 'secret']]);
  assert.equal(block(await hpRegistry.screen('hp.settings.instagram', envOf('readonly', answer(), {}).env), 'form'), undefined);
  const i = envOf('admin', answer(), {});
  assert.match((await hpRegistry.run('settings.instagram.connect', 'POST', op(i.env, { access_token: 'good-token-0123456789' }))).message ?? '', /@sakura と連携しました/);
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('settings.instagram.connect', 'POST', op(i.env, { access_token: 'bad-token-0123456789' })))).extra.fields ?? {}), ['access_token']);
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('settings.instagram.connect', 'POST', op(i.env, { access_token: 'short' })))).extra.fields ?? {}), ['access_token']);
  assert.ok(!JSON.stringify(ig).includes('good-token'), '入れた値を、画面に返さない');
  // つなぐのは管理者だけ（公開中のサイトの見え方が変わるため）。期限切れ・ほかの人のつないだもの・サイトに節があるか
  assert.equal(block(await hpRegistry.screen('hp.settings.instagram', envOf('member', answer(), {}).env), 'form'), undefined);
  assert.equal(block(ig, 'steps')?.items.length, 4, 'アクセストークンの取り方');
  const texts = async (o: { ig?: unknown }, site?: Record<string, unknown>) => {
    const sc = await hpRegistry.screen('hp.settings.instagram', envOf('admin', (c) => (site && c.path === `/api/sites/${SITE}` ? ok({ site: { ...sites[0], ...site }, content_version: 'v-1' }) : answer(o)(c)), { site: SITE }).env);
    return sc.blocks.flatMap((b) => (b.type === 'note' ? [b.text] : []));
  };
  assert.match((await texts({ ig: { connected: false, expired: true, media: [] } }))[0], /期限が切れました/);
  assert.deepEqual(await texts({ ig: { connected: true, media: [{}] } }), ['サイトに「Instagram」の節があります。新しい投稿は、サイトに自動で出ます（反映まで、30 分ほどかかることがあります）。']);
  assert.match((await texts({}, { blocks_json: [], settings_json: { instagramLink: { by: 'someone', username: 'sakura' } } })).join('/'), /ほかの方がつないだ @sakura[\s\S]*Instagram の節がまだありません/);

  // Google のお店：評価・口コミ・AI の返信案（3 つまで）
  const g = envOf('admin', answer(), {});
  const gmb = await hpRegistry.screen('hp.settings.gmb', g.env);
  assert.deepEqual(block(gmb, 'stats')?.items.map((x) => x.value), ['★ 4.3', '128件']);
  assert.deepEqual(block(gmb, 'list')?.items.map((r) => [r.title, r.sub]), [['★★★★★ 田中', 'コーヒーがおいしい・1 週間前'], ['★★ 佐藤', '（コメントなし）・2 か月前']]);
  const reply = await hpRegistry.run('settings.gmb.reply', 'POST', op({ ...g.env, params: { i: '0' } }));
  assert.deepEqual(g.calls.find((c) => c.path === '/api/ai/review-reply')?.body, { reviewText: 'コーヒーがおいしい', reviewerName: '田中', rating: 5, businessName: 'さくら珈琲店' });
  assert.deepEqual(reply.screen?.blocks.filter((b) => b.type === 'copy').map((b) => (b.type === 'copy' ? [b.label, b.text] : [])), [['案 1', '案 1'], ['案 2', '案 2'], ['案 3', '案 3']]);
  assert.equal((await failOf(hpRegistry.run('settings.gmb.reply', 'POST', op({ ...g.env, params: { i: '9' } })))).status, 404);
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('settings.gmb', 'PATCH', op(g.env, { gmb_place_id: 'ChIJ abc!' })))).extra.fields ?? {}), ['gmb_place_id']);
  assert.equal(block(await hpRegistry.screen('hp.settings.gmb', envOf('admin', answer({ place: null }), {}).env), 'list'), undefined, 'お店を選ぶまでは、口コミを読まない');
  // お店を選ぶ：名前でさがす → 出てきた行を押すと、その場で決まる（ID を手で調べさせない）
  const f = envOf('admin', (c) => (c.path.startsWith('/api/google/places') ? ok({ places: [{ id: 'ChIJ_a-1', name: 'さくら珈琲店', address: '〒154-0004 東京都世田谷区太子堂1-1-1' }, { id: 'だめな形', name: 'x' }] }) : answer({ place: null })(c)), { site: SITE });
  const pickForm = block(await hpRegistry.screen('hp.settings.gmb', f.env), 'form');
  assert.equal(pickForm?.submit?.path, `/api/app/do/settings.gmb.find?site=${SITE}`);
  const found = await hpRegistry.run('settings.gmb.find', 'POST', op(f.env, { q: ' さくら珈琲店 世田谷 ' }));
  assert.equal(f.calls.find((c) => c.path.startsWith('/api/google/places'))?.path, `/api/google/places?q=${encodeURIComponent('さくら珈琲店 世田谷')}`);
  assert.deepEqual(block(found.screen!, 'list')?.items.map((r) => [r.title, r.sub, r.press?.path]), [['さくら珈琲店', '〒154-0004 東京都世田谷区太子堂1-1-1', `/api/app/do/settings.gmb?site=${SITE}&place=ChIJ_a-1`]]);
  await hpRegistry.run('settings.gmb', 'PATCH', op({ ...f.env, params: { site: SITE, place: 'ChIJ_a-1' } }));
  assert.deepEqual(f.calls.find((c) => c.method === 'PATCH')?.body, { gmb_place_id: 'ChIJ_a-1' });
  await hpRegistry.run('settings.gmb', 'PATCH', op({ ...f.env, params: { site: SITE, place: '-' } }));
  assert.deepEqual(f.calls.filter((c) => c.method === 'PATCH').at(-1)?.body, { gmb_place_id: '' }, 'やめる');
  assert.deepEqual(Object.keys((await failOf(hpRegistry.run('settings.gmb.find', 'POST', op(f.env, { q: 'x' })))).extra.fields ?? {}), ['q']);

  // サイト診断：速さ（スマホ・PC）と、AI の診断（効果の大きい順）
  const a = envOf('admin', answer(), { site: SITE2 });
  const speed = await hpRegistry.run('audit.speed', 'POST', op(a.env));
  assert.deepEqual(block(speed.screen!, 'stats')?.items.map((x) => [x.label, x.value]), [['速さ', '42'], ['SEO', '100'], ['使いやすさ', '90'], ['作りの良さ', '80']]);
  assert.ok(speed.screen?.blocks.some((b) => b.type === 'note' && /スマホの表示が遅め/.test(b.text)));
  // Google が混んでいても、こちらで測った重さを出す。重い写真は、その節を開いて入れ替えられる
  const big = 'https://img.example/company/c/9.webp';
  const w = envOf('admin', (c) => (c.path.endsWith('/pagespeed') ? ok({ url: 'https://x', mobile: null, desktop: null, busy: true, weight: { ms: 320, htmlBytes: 20_000, firstBytes: 900_000, totalBytes: 2_400_000, seconds: 5.3, unknown: 0, count: 2, photos: [{ url: big, bytes: 1_800_000, first: true }, { url: 'https://img.example/b.webp', bytes: 90_000, first: false }] } })
    : c.method === 'GET' && c.path === `/api/sites/${SITE2}` ? ok({ site: { ...sites[1], blocks_json: { v: 2, pages: [{ id: 'p1', name: 'トップ', blocks: [{ id: 'b1', type: 'hero', data: { bgImage: big } }] }] } }, content_version: 'v' }) : answer()(c)), { site: SITE2 });
  const weight = (await hpRegistry.run('audit.speed', 'POST', op(w.env))).screen!;
  assert.deepEqual(block(weight, 'stats')?.items.map((x) => x.value), ['約 5.3秒', '2.4MB', '0.3秒']);
  assert.deepEqual(block(weight, 'list')?.items.map((r) => [r.title, r.sub, r.open]), [['最初の画面', '1.8MB・最初から読む写真', { screen: 'hp.edit.block', params: { site: SITE2, page: 'p1', block: 'b1' } }]]);
  assert.ok(!weight.blocks.some((b) => b.type === 'note' && /測れませんでした|混み合って/.test(b.text)));
  const ai = await hpRegistry.run('audit.ai', 'POST', op(a.env));
  assert.deepEqual(block(ai.screen!, 'steps')?.items.map((x) => [x.title, x.done]), [['SEO最適化（40点）・効果：大', false], ['導線（85点）・効果：小', true]]);
  assert.deepEqual(allActions(await hpRegistry.screen('hp.audit', envOf('readonly', answer(), { site: SITE }).env)).map((x) => x.label), ['公開の準備を見る'], '非公開・閲覧のみ：測る・診断は出さない');

  // 書き出し：CSV の形（式として動かない・" の重ね・BOM と CRLF）
  assert.equal(csvOf([['a', 'b'], ['=1+1', 'x"y'], [null, 3]]), '\uFEFF"a","b"\r\n"\'=1+1","x""y"\r\n"","3"');
  // 宛先は、いつも本人。解除済みの登録者は入れない。回数の上限・送り手が無いときは断る
  const sent: ExportMail[] = [];
  setExportSender(async (m) => { sent.push(m); return { ok: true }; });
  try {
    const x = envOf('admin', answer(), { site: SITE });
    const form = block(await hpRegistry.screen('hp.export', x.env), 'form');
    assert.equal(typeof form?.submit?.confirm === 'object' && /owner@example\.com 宛て/.test(form.submit.confirm.text), true);
    const done = await hpRegistry.run('export.send', 'POST', op(withRate(x.env), { kind: 'subscribers', site: SITE }));
    assert.deepEqual([sent[0].to, sent[0].file.name, sent[0].file.mime], ['owner@example.com', 'subscribers_2026-12-17.csv', 'text/csv']);
    assert.equal(sent[0].file.content, '\uFEFF"メールアドレス","お名前","登録日"\r\n"a@example.com","\'=SUM(A1)","2026年12月10日"');
    assert.deepEqual([done.back, /owner@example\.com 宛てに送りました（メールの登録者・1件）/.test(done.message ?? '')], [true, true]);
    await hpRegistry.run('export.send', 'POST', op(withRate(x.env), { kind: 'contacts', site: SITE }));
    assert.match(sent[1].file.content, /"日時","種類","サイト","名前","メール","電話","内容","対応状態","タグ","メモ"/);
    assert.match(sent[1].file.content, /"問い合わせ","さくら珈琲店","山田 花子","hanako@example\.com","090-0000-0001","席の予約はできますか？ 土曜の 4 名です。"/);
    await hpRegistry.run('export.send', 'POST', op(withRate(x.env), { kind: 'html', site: SITE }));
    assert.deepEqual([sent[2].file.name, sent[2].file.content], ['sakura_2026-12-17.html', '<!doctype html><title>x</title>']);
    await hpRegistry.run('export.send', 'POST', op(withRate(x.env), { kind: 'backup' }));
    assert.deepEqual(Object.keys(JSON.parse(sent[3].file.content)), ['exported_at', 'sites', 'contacts']);
    assert.equal((await failOf(hpRegistry.run('export.send', 'POST', op(withRate(x.env, false), { kind: 'contacts', site: SITE })))).status, 429, '回数の上限');
    assert.equal((await failOf(hpRegistry.run('export.send', 'POST', op(x.env, { kind: 'contacts', site: SITE })))).status, 503, '数えられないときは送らない');
    assert.deepEqual(Object.keys((await failOf(hpRegistry.run('export.send', 'POST', op(withRate(x.env), { kind: 'everything' })))).extra.fields ?? {}), ['kind']);
    assert.deepEqual(Object.keys((await failOf(hpRegistry.run('export.send', 'POST', op(withRate({ ...x.env, params: {} }), { kind: 'members', site: C1 })))).extra.fields ?? {}), ['site'], 'この会社に無いサイト');
    assert.equal(sent.length, 4, '断ったときは、送っていない');
    setExportSender(async () => ({ ok: false, reason: 'not_configured' }));
    assert.equal((await failOf(hpRegistry.run('export.send', 'POST', op(withRate(x.env), { kind: 'contacts', site: SITE })))).description, 'メール送信が設定されていません');
  } finally { setExportSender(null); }
});

test('お問い合わせ・報告：だれでも（閲覧のみ・サイトの無い会社でも）送れる。宛先は会社・返信先は本人。対象の番号は決めた形だけ', async () => {
  const answer = (c: Call) => (c.path === '/api/sites' ? ok({ sites: [] }) : undefined);
  const e = envOf('readonly', answer, { about: 'ai', ref: 'chat:123' });
  const sc = await hpRegistry.screen('hp.support', e.env);
  assert.equal(e.calls.length, 0, 'サイトは読まない');
  const form = block(sc, 'form');
  const kind = form?.fields.find((f) => f.key === 'kind');
  assert.equal(kind?.type === 'radio' && kind.value, 'ai', '「報告する」から来たときは、選んだ形で開く');
  assert.ok(sc.blocks.some((b) => b.type === 'note' && /チャットの会話（番号 123）/.test(b.text)));
  assert.equal(form?.submit?.path, '/api/app/do/support.send?ref=chat%3A123');
  assert.match(form?.help ?? '', /owner@example\.com へメール/);
  // 変な対象・知らない種類は、使わない
  const odd = await hpRegistry.screen('hp.support', envOf('admin', answer, { about: 'x', ref: 'chat:<b>1</b>' }).env);
  assert.equal(odd.blocks.some((b) => b.type === 'note'), false);
  assert.equal(block(odd, 'form')?.submit?.path, '/api/app/do/support.send');

  const sent: SupportMail[] = [];
  setSupportSender(async (m) => { sent.push(m); return { ok: true }; });
  try {
    const run = (values: Record<string, unknown>, allowed: boolean | null = true) => hpRegistry.run('support.send', 'POST', op(allowed === null ? e.env : withRate(e.env, allowed), values));
    const done = await run({ kind: 'ai', text: '  料金が間違っています  ' });
    assert.deepEqual([done.back, done.message], [true, '送りました。お返事は、メールでお送りします。']);
    assert.equal(sent[0].replyTo, 'owner@example.com');
    assert.equal(sent[0].subject, '【LARU アプリ】AI が作った内容を報告する');
    assert.match(sent[0].text, /対象：チャットの会話（番号 123）\n会社：cmp_a\n送った人：owner@example\.com/);
    assert.match(sent[0].text, /――――――――\n料金が間違っています\n――――――――/);
    assert.deepEqual(Object.keys((await failOf(run({ text: 'a' }))).extra.fields ?? {}), ['kind']);
    assert.deepEqual(Object.keys((await failOf(run({ kind: 'ai', text: '   ' }))).extra.fields ?? {}), ['text']);
    assert.deepEqual(Object.keys((await failOf(run({ kind: 'ai', text: 'あ'.repeat(3001) }))).extra.fields ?? {}), ['text']);
    assert.equal((await failOf(run({ kind: 'ai', text: 'a' }, false))).status, 429);
    assert.equal((await failOf(run({ kind: 'ai', text: 'a' }, null))).status, 503, '数えられないときは送らない');
    assert.equal(sent.length, 1, '断ったときは、送っていない');
    setSupportSender(async () => ({ ok: false, reason: 'failed' }));
    assert.equal((await failOf(run({ kind: 'other', text: 'a' }))).status, 503);
  } finally { setSupportSender(null); }
});

test('内容を外部の AI の会社へ送る操作には、印（ai）が付いている（アプリが、同意を先に確かめる）。ほかの操作には付いていない', async () => {
  const marked = async (name: string, env: Env) => {
    const sc = await hpRegistry.screen(name, env);
    const out: Array<[string, boolean]> = [];
    for (const b of sc.blocks) {
      if (b.type === 'form' && b.submit) out.push([b.submit.label ?? '', b.submit.ai === true]);
      for (const a of b.type === 'buttons' ? b.items : b.type === 'list' ? b.items.flatMap((r) => [...(r.actions ?? []), ...(r.press ? [r.press] : [])]) : []) if (a.path) out.push([a.label, a.ai === true]);
    }
    return out;
  };
  const answer = (c: Call): ApiResult | undefined => {
    if (c.path === `/api/sites/${SITE}`) return ok({ site: { ...sites[0], settings_json: {} } });
    if (c.path.startsWith('/api/larubot/conversations')) return ok({ conversations: [{ id: C1, messages: [{ role: 'user', content: '料金は？' }], updated_at: '2026-12-17T01:00:00Z' }] });
    if (/^\/api\/sites\/[^/]+\/posts/.test(c.path)) return ok({ posts: [] });
    return undefined;
  };
  const params = { site: SITE };
  assert.deepEqual((await marked('hp.translate', envOf('admin', answer, params).env)).map(([, ai]) => ai), [true, true, true]);
  assert.deepEqual(await marked('hp.chatlogs', envOf('admin', answer, params).env), [['よくある質問と困りごとを、AI でまとめる', true], ['見込みの高い会話を、AI で探す', true]]);
  assert.deepEqual((await marked('hp.blog', envOf('admin', answer, params).env)).filter(([l]) => l === 'AI に下書きを頼む'), [['AI に下書きを頼む', true]]);
  assert.deepEqual((await marked('hp.audit', envOf('admin', answer, { site: SITE2 }).env)), [['表示の速さを測る', false], ['AI のサイト診断', true]]);
  assert.deepEqual((await marked('hp.contact', envOf('admin', answer, { site: SITE, id: C1 }).env)).filter(([, ai]) => ai), [['AI で要約する', true]]);
});

test('チャットと SEO の記事：プランに含まれるとき・この会社が使っているとき・使っていないとき。保存は、すぐに効く設定だけ', async () => {
  const site = (o: Record<string, unknown> = {}) => fullSite({ published: true, slug: 'sakura', settings_json: { larubot: true, laruseo: true, ...o } });
  const saved: unknown[] = [];
  const env = (perm: 'admin' | 'readonly', plan: { plan: string; subscription_status: string } | null, s = site()) => envOf(perm, (c) => {
    if (c.method === 'GET' && c.path === `/api/sites/${SITE}`) return ok({ site: s, content_version: 'v'.repeat(32) });
    if (c.method === 'PUT' && c.path === `/api/sites/${SITE}`) { saved.push(c.body); return ok({ site: s }); }
    return undefined;
  }, { site: SITE }, plan).env;
  const both = await hpRegistry.screen('hp.laru', env('admin', { plan: 'hp-bot-seo', subscription_status: 'active' }));
  const form = block(both, 'form');
  assert.deepEqual(form?.fields.map((f) => [f.key, (f as { value?: unknown }).value]), [['chat', true], ['articles', true]]);
  assert.match(form?.fields[0].help ?? '', /プランに含まれています/);
  assert.equal(form?.submit?.method, 'PATCH');
  // larubot の口を読めないとき（分からないとき）は、この会社の物を出す入切を出す
  const own = block(await hpRegistry.screen('hp.laru', env('admin', { plan: 'hp', subscription_status: 'active' })), 'form');
  assert.deepEqual(own?.fields.map((f) => (f as { value?: unknown }).value), [false, false], '初めの印（larubot: true）だけでは「出している」にしない');
  assert.match(own?.fields[0].help ?? '', /この会社の LARUbot/);
  assert.equal(block(await hpRegistry.screen('hp.laru', env('readonly', { plan: 'hp-bot-seo', subscription_status: 'active' })), 'form')?.submit, undefined, '閲覧だけの人は変えられない');

  await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp-bot-seo', subscription_status: 'active' }), { chat: false, articles: true }));
  // 変えた入切だけを書く：触っていない「切」を、切ると決めたことにしない（あとで LARU SEO が付いたときに、記事が出るように。lib/hp-account/article-target.ts）
  assert.deepEqual(saved.at(-1), { settings_json_patch: { larubot: false, larubotOwn: false }, expected_version: 'v'.repeat(32) });
  await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp', subscription_status: 'active' }), { chat: true, articles: false }));
  assert.deepEqual((saved.at(-1) as { settings_json_patch: unknown }).settings_json_patch, { larubot: true, larubotOwn: true }, '含まれるプランに替えたときは、ふつうに出る');
  const before = saved.length;
  assert.equal((await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp', subscription_status: 'active' }), {}))).message, '変更はありません。');
  assert.equal((await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp', subscription_status: 'active' }), { chat: false, articles: false }))).message, '変更はありません。', '同じ値で保存を押しても、書かない');
  assert.equal(saved.length, before);
  // 自分で出す・切る（プランに含まれない会社）：決めたことを書く
  await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp', subscription_status: 'active' }), { articles: true }));
  assert.deepEqual((saved.at(-1) as { settings_json_patch: unknown }).settings_json_patch, { laruseo: true, laruseoOwn: true });
  await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp', subscription_status: 'active' }, site({ laruseoOwn: true })), { articles: false }));
  assert.deepEqual((saved.at(-1) as { settings_json_patch: unknown }).settings_json_patch, { laruseo: true, laruseoOwn: false });
  await hpRegistry.run('site.laru', 'PATCH', op(env('admin', { plan: 'hp-bot-seo', subscription_status: 'active' }), { articles: false }));
  assert.deepEqual((saved.at(-1) as { settings_json_patch: unknown }).settings_json_patch, { laruseo: false, laruseoOwn: false });
});

test('チャットと SEO の記事：記事を、いまどのサイトのページとして公開しているか。サイトが 2 つ以上の会社は、管理者がここで替えられる', async () => {
  const mark = { laruseoTarget: { base: 'https://laruvisona.jp/hp/sakura', redirects: true, seo: true, at: '2026-12-23T00:00:00Z' } };
  const row = (id: string, name: string, slug: string, set: Record<string, unknown>, published = true) => fullSite({ id, name, slug, published, settings_json: { larubot: true, laruseo: true, ...set } });
  const posted: string[] = [];
  /** holder：記事の公開先のサイト。open：いま開いているサイトの設定 */
  const env = (perm: 'admin' | 'member', holder: string | null, open: Record<string, unknown> = {}, published = true) => {
    const list = [row(SITE, 'さくら珈琲店', 'sakura', holder === SITE ? { ...open, ...mark } : open, published), row(SITE2, '2 号店', 'sakura-2', holder === SITE2 ? mark : {})];
    return envOf(perm, (c) => {
      if (c.method === 'GET' && c.path === '/api/sites') return ok({ sites: list });
      if (c.method === 'GET' && c.path === `/api/sites/${SITE}`) return ok({ site: list[0], content_version: 'v'.repeat(32) });
      if (c.method === 'POST' && c.path === `/api/sites/${SITE}/article-target`) { posted.push(c.path); return ok({ ok: true, redirects: true }); }
      return undefined;
    }, { site: SITE }, { plan: 'hp-bot-seo', subscription_status: 'active' }).env;
  };
  const notes = (sc: Screen) => sc.blocks.flatMap((b) => (b.type === 'note' ? [b.text] : []));
  const swap = (sc: Screen) => allActions(sc).find((a) => a.label === 'このサイトに替える');
  // まだどのサイトでも公開していない（LARU SEO がまだ、など）：何も足さない
  const none = await hpRegistry.screen('hp.laru', env('admin', null));
  assert.ok(!notes(none).some((t) => /ページとして公開/.test(t)) && !swap(none));
  // このサイトで公開している
  const here = await hpRegistry.screen('hp.laru', env('admin', SITE));
  assert.ok(notes(here).includes('LARU SEO の記事は、このサイトのページとして公開しています。'));
  assert.deepEqual(here.blocks.find((b) => b.type === 'note' && /このサイトのページとして/.test(b.text)), { type: 'note', tone: 'ok', text: 'LARU SEO の記事は、このサイトのページとして公開しています。', action: { label: '記事の一覧を見る', open: { url: 'https://laruvisona.jp/hp/sakura/articles' } } });
  assert.equal(swap(here), undefined);
  // ほかのサイトで公開している：どのサイトかを出し、替えるボタン（確かめつき）
  const other = await hpRegistry.screen('hp.laru', env('admin', SITE2));
  assert.ok(notes(other).some((t) => t.startsWith('LARU SEO の記事は、いま「2 号店」のページとして公開しています')));
  const b = swap(other)!;
  assert.deepEqual([b.method, b.path], ['POST', `/api/app/do/site.article-target?site=${SITE}`]);
  assert.match((b.confirm as { text: string }).text, /「さくら珈琲店」のページとして公開します。「2 号店」の記事の URL を開いた人は、新しい URL へ自動で送られます/);
  // 管理者でない人・選べないサイトには、ボタンを出さず、わけを書く
  const member = await hpRegistry.screen('hp.laru', env('member', SITE2));
  assert.ok(!swap(member) && notes(member).some((t) => /替えられるのは、会社の管理者です/.test(t)));
  const hidden = await hpRegistry.screen('hp.laru', env('admin', SITE2, { noIndex: true }));
  assert.ok(!swap(hidden) && notes(hidden).some((t) => /「検索結果に出さない」にしているサイトは、記事の公開先に選べません/.test(t)));
  const draft = await hpRegistry.screen('hp.laru', env('admin', SITE2, {}, false));
  assert.ok(!swap(draft) && notes(draft).some((t) => /まだ非公開です。公開すると、記事の公開先に選べます/.test(t)));
  // 押す
  const done = await hpRegistry.run('site.article-target', 'POST', op(env('admin', SITE2)));
  assert.deepEqual([posted, done.message], [[`/api/sites/${SITE}/article-target`], '記事を公開するサイトを替えました。']);
  assert.equal(done.screen?.screen, 'hp.laru');
});

test('LARU アカウントの形のメニュー：会話ログの代わりに「チャットと SEO の記事」。会話は「チャット」のタブにある', async () => {
  const sc = await hpRegistry.screen('hp.home', envOf('admin', () => undefined, { site: SITE }).env);
  const rows = sc.blocks.flatMap((b) => (b.type === 'list' ? b.items : []));
  assert.ok(rows.some((r) => r.id === 'laru'));
  assert.ok(!rows.some((r) => r.id === 'chatlogs'));
});

test('問い合わせの一覧：LARUbot の Web フォームの分がどこにあるかを書く。前のアプリには道順の文だけ・新しいアプリ（版 4）には開くボタン', async () => {
  const noteOf = async (ver?: number) => {
    const env = { ...envOf('readonly', (c) => (c.path.startsWith('/api/contacts') ? ok({ contacts: [] }) : undefined), { site: SITE }).env, ...(ver ? { ver } : {}) };
    const b = (await hpRegistry.screen('hp.contacts', env)).blocks.at(-1)!;
    return b.type === 'note' ? b : null;
  };
  for (const ver of [undefined, 3]) { const n = await noteOf(ver); assert.match(n!.text, /「チャット」→「メニュー」→「Web フォーム」/); assert.equal(n!.action, undefined); }
  const n4 = await noteOf(4);
  assert.doesNotMatch(n4!.text, /メニュー/);
  assert.deepEqual(n4!.action?.open, { laru: { service: 'chat', screen: 'bot.crm.forms' } });
});

test('上の数を押すと、その数の一覧へ：サイトのホーム・問い合わせ（ほかの条件でしぼっている間は、数と合わなくなるので押せない）', async () => {
  const contacts = [{ id: 'c1', site_id: SITE, name: '田中', message: '見積もり', created_at: '2026-12-20T01:00:00Z', read: false, crm_status: 'new', type: 'contact' }, { id: 'c2', site_id: SITE, name: '鈴木', message: '予約', created_at: '2026-12-19T01:00:00Z', read: true, crm_status: 'in_progress', type: 'contact' }];
  const stats = async (screen: string, params: Record<string, string>) => {
    const { env } = envOf('admin', (c) => (c.path.startsWith('/api/contacts') ? ok({ contacts }) : undefined), { site: SITE, ...params });
    const b = (await hpRegistry.screen(screen, env)).blocks.find((x) => x.type === 'stats');
    return b?.type === 'stats' ? Object.fromEntries(b.items.map((i) => [i.label, i.open ?? null])) : {};
  };
  assert.deepEqual(await stats('hp.home', {}), { '訪問（7日）': { screen: 'hp.analytics', params: { site: SITE } }, 未読: { screen: 'hp.contacts', params: { site: SITE } }, 累計の訪問: { screen: 'hp.analytics', params: { site: SITE } } });
  assert.deepEqual(await stats('hp.contacts', {}), { 未読: null, 新規: { screen: 'hp.contacts', params: { site: SITE, status: 'new' } }, 対応中: { screen: 'hp.contacts', params: { site: SITE, status: 'in_progress' } }, 連絡する日: null });
  assert.equal((await stats('hp.contacts', { status: 'new' })).対応中 !== null, true, '状態どうしは、押し替えられる');
  assert.deepEqual(await stats('hp.contacts', { q: '田中' }), { 未読: null, 新規: null, 対応中: null, 連絡する日: null });
});

test('AI の会社へ送る操作には、どれも印（ai: true）がある（アプリは印だけで同意を確かめる。付け忘れると、聞かずに送ってしまう。2026-12-22）', async () => {
  const fsp = await import('node:fs');
  const dir = new URL('../lib/app-screens/hp/', import.meta.url);
  const src = Object.fromEntries(fsp.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => [f, fsp.readFileSync(new URL(f, dir), 'utf8')]));
  // AI のサーバーの口を呼ぶ操作（op）を、実装から集める
  const ops = new Set<string>();
  for (const s of Object.values(src)) {
    for (const m of s.matchAll(/^\s*'([a-z]+(?:\.[a-z]+)+)':/gim)) {
      const next = s.slice(m.index! + m[0].length).search(/^\s{2,4}'[a-z]+(?:\.[a-z]+)+':/im);
      const body = s.slice(m.index!, next < 0 ? undefined : m.index! + m[0].length + next);
      if (/e\.api\('POST', '\/api\/ai\//.test(body)) ops.add(m[1]);
    }
  }
  assert.deepEqual([...ops].sort(), ['audit.ai', 'blog.generate', 'chatlogs.analyze', 'chatlogs.leads', 'contacts.summarize', 'edit.ai', 'fill.make', 'import.read', 'settings.gmb.reply', 'translate.run'], '増えたら、下の印も確かめる');
  const all = Object.values(src).join('\n');
  for (const op of ops) {
    const at = all.indexOf(`doPath('${op}'`);
    assert.ok(at > 0, op);
    assert.match(all.slice(at, at + 420), /ai: true/, op);
  }
});

test('画面が呼ぶ API は、全部「呼べる API の表」にある（無いと、その画面だけが開けない）', () => {
  // 2026-12-28：担当者の画面で足した API を表に入れ忘れて、通しの検査で「いまは、表示できませんでした」になった
  const dir = new URL('../lib/app-screens/', import.meta.url), files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
  const paths = new Set<string>();
  for (const f of files) for (const m of fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/\bapi\(\s*'(?:GET|POST|PUT|PATCH|DELETE)',\s*(?:'([^']+)'|`([^`]+)`)/g)) paths.add((m[1] ?? m[2]).replace(/\$\{[^}`]*\}/g, 'x').replace(/\$\{.*$/, '').split('?')[0]);
  assert.ok(paths.size > 60, `数え方が変わった（${paths.size}）`);
  assert.deepEqual([...paths].filter((p) => p.startsWith('/api/') && !matchRoute(p)), []);
});
