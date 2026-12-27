import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hpScope, parseField, parseRef, parseScreen } from '../mobile/src/laru-screens.ts';
import { createLaruAuth, type HttpResult } from '../mobile/src/laru-auth-core.ts';

// アプリ：エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2 章・2026-12-27）
const HP = hpScope();
const S = '11111111-1111-4111-8111-111111111111';

test('行き先：会社を切り替えて開く（HP の記述だけ）。先の画面が読めない・さらに会社を替えるものは、押せるものにしない', () => {
  assert.deepEqual(parseRef({ company: 'cl_1' }, HP), { kind: 'company', cid: 'cl_1', then: null });
  assert.deepEqual(parseRef({ company: 'cl_1', then: { screen: 'hp.contact', params: { site: S, id: 'k1' } } }, HP),
    { kind: 'company', cid: 'cl_1', then: { kind: 'screen', screen: 'hp.contact', params: { site: S, id: 'k1' } } });
  assert.deepEqual(parseRef({ company: 'cl_1', then: { laru: { service: 'account', screen: 'account.team' } } }, HP),
    { kind: 'company', cid: 'cl_1', then: { kind: 'laru', service: 'account', screen: 'account.team', params: {} } });
  assert.deepEqual(parseRef({ company: 'cl_1', then: { native: 'hp.editor', id: S } }, HP), { kind: 'company', cid: 'cl_1', then: { kind: 'native', target: 'hp.editor', id: S } });
  for (const v of [{ company: '' }, { company: 'x y' }, { company: null }, { company: 'cl_1', then: { screen: '../x' } }, { company: 'cl_1', then: { company: 'cl_2' } }, { company: 'cl_1', then: 'hp.home' }]) assert.equal(parseRef(v, HP), null, JSON.stringify(v));
  assert.equal(parseRef({ company: 'cl_1' }, 'cmp_a'), null, 'larubot の記述では使わない');
  const sc = parseScreen(HP, { screen: 'hp.agency.company', title: '見本設備', blocks: [{ type: 'buttons', items: [{ label: 'この会社を開く', style: 'primary', open: { company: 'cl_1' } }] }] });
  assert.deepEqual(sc?.blocks[0].type === 'buttons' ? sc.blocks[0].items[0].open : null, { kind: 'company', cid: 'cl_1', then: null });
});

test('入っている会社・プランの状態：親の会社・やめている印・どの代理店の契約で使えるかを読む', async () => {
  const jwt = (o: object) => `e30.${Buffer.from(JSON.stringify(o)).toString('base64url')}.s`;
  const store = new Map<string, string>([['app.laru.session', JSON.stringify({ refresh: 'r', sub: 's', email: 'a@example.com', cid: 'cl_1' })]]);
  const http = async (_m: string, path: string): Promise<HttpResult> => {
    if (path === '/oauth/token') return { status: 200, data: { access_token: jwt({ sub: 's', email: 'a@example.com', cid: 'cl_1', perm: 'admin', exp: 9_999_999_999 }), refresh_token: 'r2', expires_in: 900 } };
    if (path === '/api/v1/me/companies') return { status: 200, data: { companies: [{ cid: 'cmp_a', name: '〇〇制作所', perm: 'admin' }, { cid: 'cl_1', name: '見本設備', perm: 'admin', current: true, parent_cid: 'cmp_a' }, { cid: 'cl_2', name: '山田商店', perm: 'admin', parent_cid: 'cmp_a', stopped: true }] } };
    if (path.startsWith('/api/v1/companies/cl_1/plans')) return { status: 200, data: { cid: 'cl_1', agency: { cid: 'cmp_a', name: '〇〇制作所', state: 'active' }, services: { bot: { plan: 'lite', source: 'laru_hp', manage: 'none', limit: 'ok', ai_replies: { used: 1450, included: 2000, left: 550, level: 'ok', resets_on: '2027-01-01', own: 120 } }, seo: { plan: 'laru_hp', source: 'laru_hp', manage: 'none', limit: 'ok' } } } };
    return { status: 200, data: { cid: 'cmp_a', services: { bot: { plan: 'free', source: 'free' } } } };
  };
  const auth = createLaruAuth({ http, store: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); }, remove: async (k) => { store.delete(k); } }, now: () => 1_800_000_000_000 });
  assert.deepEqual(await auth.companies(), [
    { cid: 'cmp_a', name: '〇〇制作所', perm: 'admin', current: false },
    { cid: 'cl_1', name: '見本設備', perm: 'admin', current: true, parent: 'cmp_a' },
    { cid: 'cl_2', name: '山田商店', perm: 'admin', current: false, parent: 'cmp_a', stopped: true },
  ]);
  const own = await auth.companyPlans('cl_1');
  assert.deepEqual([own.agency, own.bot?.ai_replies?.own], [{ cid: 'cmp_a', name: '〇〇制作所', state: 'active' }, 120]);
  assert.equal('agency' in await auth.companyPlans('cmp_a'), false, 'ふつうの会社には付かない');
});

test('クライアントの会社では、買う・変えるの案内を出さない（契約は代理店の会社のもの。ストアも larubot も購入を断る）', () => {
  const s = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  const cut = (from: string) => { const i = s.indexOf(from); assert.ok(i > 0, from); return s.slice(i, s.indexOf('\n}\n', i)); };
  const plans = cut('async function plansScreen(');
  assert.ok(plans.indexOf('clientPlansScreen(') > 0 && plans.indexOf('clientPlansScreen(') < plans.indexOf('const products ='), '商品を並べる前に、クライアントの会社の画面へ');
  const own = cut('function clientPlansScreen(');
  assert.doesNotMatch(own, /buyButton|storeProducts|plans-restore/);
  assert.match(cut('function serviceBefore('), /if \(services\?\.agency\) \{[\s\S]*return page/);
  assert.match(cut('function lockedSheet('), /plansCache\?\.services\.agency \? null/);
  // どの会社を開いているかは、下のタブのある画面のいちばん上に、いつも出す
  assert.match(s, /o\.tab && !o\.back \? clientStrip\(\) : null/);
});

test('代理店の会社のホーム：会社の名前・クライアントの未読の数・「ホームページを作る」の案内は出さない（クライアントのサイトは、それぞれの会社にあるため）', () => {
  const s = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  const cut = (from: string) => { const i = s.indexOf(from); assert.ok(i > 0, from); return s.slice(i, s.indexOf('\n}\n', i)); };
  const home = cut('async function homeScreen(');
  assert.match(home, /sites\.length === 1 && !agencyHere\(\) \? sites\[0\]\.name : ''/, 'サイトが 1 つの会社だけ、サイトの名前');
  assert.match(home, /api\('\/api\/agency'\)[\s\S]*クライアントの未読/);
  assert.match(cut('function startSection('), /!sites\.length && !staff && !agencyHere\(\)/);
  // クライアントの会社で使えない電話は「ご契約前」と書かない（その会社では申し込めない）
  assert.match(s, /s\.client \? '対象外' : 'ご契約前'/);
});

test('数の欄（larubot の「顧客の自由な項目」の "input": "number"）は、小数点の打てる数字のキーボード。中身は、入れた文字のまま送る', () => {
  const f = parseField({ key: 'weight', type: 'text', label: '重さ', value: '12.5', input: 'number' });
  assert.ok(f && f.type === 'text');
  assert.deepEqual([f.input, f.value], ['number', '12.5']);
  const form = fs.readFileSync(new URL('../mobile/src/screens-form.ts', import.meta.url), 'utf8');
  assert.match(form, /inputmode: f\.input === 'number' \? 'decimal' : f\.input/);
  assert.match(form, /type: f\.input === 'number' \? 'text' : f\.input/, 'type=number にすると、「1,000」や「2〜3」が消える');
});

test('数の欄（type: number）：マイナスを入れることがある欄（min が無い・0 より小さい）には、inputmode を付けない。iPhone の小数点つきの数字のキーボードには、マイナスが無い', () => {
  const form = fs.readFileSync(new URL('../mobile/src/screens-form.ts', import.meta.url), 'utf8');
  assert.match(form, /const signed = f\.min === null \|\| f\.min < 0;\n\s*const input = h\('input', \{ id, type: 'number', inputmode: signed \? undefined : 'decimal'/);
  // 商品の「価格との差」（500 円安いなら -500、と案内している）は、マイナスを受ける
  const shop = fs.readFileSync(new URL('../lib/app-screens/hp/shop.ts', import.meta.url), 'utf8');
  assert.match(shop, /key: 'priceDelta', label: '価格との差', type: 'number', min: -/);
  // 読めない数は、送る前に止める（2 か所：入力のまとまりと、押したときに聞く小さな画面）
  const view = fs.readFileSync(new URL('../mobile/src/screens-view.ts', import.meta.url), 'utf8');
  assert.equal((view.match(/\.\.\.badNumbers\(form\)/g) ?? []).length, 2);
});
