import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canHold, companiesWithTargets, holdRefusal, moveBaseBeforeDomainRelease, noteArticleTarget, noteSeoInUse, operatorCompany, pickTarget,
  releaseArticleTarget, settingsEffect, syncArticleTarget, targetView, type TargetSite,
} from '../lib/hp-account/article-target';
import { markOf } from '../lib/hp-account/article-mark';
import { keepServerOwnedSettings } from '../lib/laru-entitlement';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

/*
  LARU SEO の記事を、どのサイトのページとして公開するか（LARU アカウントの形。2026-12-23・larubot の 41 回目の 2 章）。
  1 つの会社で 1 つのサイト。先に登録したサイトのまま。ページが消える前に、移すか止める
*/
const CID = 'cmp-1';
const NOW = new Date('2026-12-23T00:00:00Z');
const env = {
  ...LARU_ENV, LARU_HP_API_SECRET: 's'.repeat(40), NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp', LARUBOT_API_URL: 'https://laru.test',
  NEXT_PUBLIC_LARUBOT_PUBLIC_ID: 'operator-co', NEXT_PUBLIC_LARUHP_BOT_PUBLIC_ID: undefined, HP_ARTICLES_READY_ORIGIN: undefined,
};
const base = (id: string) => `https://laruvisona.jp/hp/${id}`;
const mark = (id: string, o: { redirects?: boolean; seo?: boolean; base?: string } = {}) =>
  ({ laruseoTarget: { base: o.base ?? base(id), redirects: o.redirects ?? true, seo: o.seo ?? true, at: '2026-12-20T00:00:00.000Z' } });
type Row = Record<string, unknown>;
/** day：作った日（12 月の何日か） */
const site = (id: string, day: number, o: Row = {}): Row =>
  ({ id, name: `店 ${id}`, slug: id, custom_domain: null, published: true, settings_json: {}, company_public_id: CID, created_at: `2026-12-${String(day).padStart(2, '0')}`, updated_at: 't1', ...o });
const seed = (sites: Row[], plan: string | null = 'hp-bot-seo', cid = CID) =>
  memDb({ laruhp_company_plans: plan ? [{ cid, plan, subscription_status: 'active' }] : [], sites: sites.map((s) => ({ ...s, company_public_id: s.company_public_id === CID ? cid : s.company_public_id })) });
const settings = (db: ReturnType<typeof memDb>, id: string) => db.tables.sites.find((s) => s.id === id)!.settings_json as Row;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** larubot の代わり。seo：会社に LARU SEO が付いているか。fail：登録・停止の答え（数字＝その状態・down＝つながらない） */
function larubot(o: { seo?: boolean; fail?: number | 'down'; code?: string; page?: number; bare?: boolean; state?: string } = {}) {
  const calls: Row[] = []; const gets: string[] = []; const pages: string[] = []; const fresh: string[] = [];
  const seo = o.seo !== false;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (!u.includes('/api/hp/seo/publication-target')) { pages.push(u); return new Response('', { status: o.page ?? 200 }); }
    assert.equal((init?.headers as Record<string, string>)['x-laru-secret'], 's'.repeat(40), '鍵を付ける');
    if (init?.method !== 'POST') { gets.push(u); return json({ ok: true, seo_enabled: seo, registration: { state: 'active', redirects_to_hp: seo } }); }
    const body = JSON.parse(String(init.body)) as Row; calls.push(body);
    if (o.fail === 'down') throw new Error('down');
    if (typeof o.fail === 'number') return json({ ok: false, code: o.code ?? 'refused' }, o.fail);
    const state = body.action === 'reactivate' ? 'active' : body.action === 'deactivate' ? 'inactive' : body.action === 'retire' ? 'retired' : o.state ?? 'active';
    return json({ ok: true, changed: true, ...(o.bare ? {} : { seo_enabled: seo }), registration: { state, ...(o.bare ? {} : { redirects_to_hp: seo && state === 'active' }) } });
  }) as typeof fetch;
  return { calls, gets, pages, fresh, deps: { fetch: fetchImpl, sleep: async () => {}, log: () => {}, now: () => NOW, revalidate: (p: string) => { fresh.push(p); } } };
}
const REG = (id: string, b = base(id)) => ({ cid: CID, site_id: id, canonical_base: b, article_path: '/articles/{slug}', replace: true });

test('どのサイトにするか：公開中・記事を切っていない・検索に出す・閲覧パスワードなし。選んだ → 印のある → いちばん前に作った順', () => {
  const s = (id: string, day: number, set: Row = {}, published = true) => site(id, day, { settings_json: set, published }) as unknown as TargetSite;
  // プランに LARU SEO が含まれる会社は、ふつうの入切（laruseo）。含まれない会社は「この会社の記事を出す」を切ったときだけ
  assert.equal(canHold(s('a', 1), true), true);
  assert.equal(canHold(s('a', 1, { laruseo: false }), true), false);
  assert.equal(canHold(s('a', 1, { laruseo: false }), false), true, '作ったときの切は、切ると決めたことにしない');
  assert.equal(canHold(s('a', 1, { laruseoOwn: false }), false), false);
  assert.equal(canHold(s('a', 1, { laruseoOwn: false }), true), true);
  assert.equal(canHold(s('a', 1, { noIndex: true }), true), false, '検索に出さないサイトへ正規の住所を移すと、記事が検索から消える');
  assert.equal(canHold(s('a', 1, { sitePassword: 'x' }), true), false);
  assert.equal(canHold(s('a', 1, { sitePassword: '  ' }), true), true);
  assert.equal(canHold(s('a', 1, {}, false), true), false);
  assert.equal(canHold(s('3a99d73a-e676-4b25-b6e6-6bb7e52706ba', 1), true), false, '運営の一時テストサイト');

  const sites = [s('new', 9), s('old', 1), s('draft', 0, {}, false), s('marked', 5, mark('marked'))];
  assert.equal(pickTarget(sites, true)?.id, 'marked', '先に登録したサイトのまま');
  assert.equal(pickTarget(sites, true, 'new')?.id, 'new', '画面で選んだサイト');
  assert.equal(pickTarget(sites, true, 'draft')?.id, 'marked', '選べないサイトは選ばない');
  assert.equal(pickTarget(sites.slice(0, 3), true)?.id, 'old', 'いちばん前に作ったサイト');
  assert.equal(pickTarget([s('draft', 0, {}, false)], true), null);

  assert.match(holdRefusal(s('a', 1, {}, false), true) ?? '', /非公開/);
  assert.match(holdRefusal(s('a', 1, { noIndex: true }), true) ?? '', /検索結果に出さない/);
  assert.match(holdRefusal(s('a', 1, { sitePassword: 'x' }), true) ?? '', /閲覧パスワード/);
  assert.match(holdRefusal(s('a', 1, { laruseo: false }), true) ?? '', /記事の一覧を出す/);
  assert.equal(holdRefusal(s('a', 1), true), null);
});

test('登録：会社で 1 つ。会社の ID・サイト・いまの住所を送り、登録できたサイトに印を付ける。何度呼んでも同じ', () => withEnv(env, async () => {
  const db = seed([site('a', 2), site('b', 1, { published: false }), site('c', 3)]);
  const l = larubot();
  assert.deepEqual(await syncArticleTarget(db, CID, 'site_published', l.deps), { kind: 'done', siteId: 'a', redirects: true });
  assert.deepEqual(l.pages, [base('a')], '登録の前に、サイトのページが開けることを確かめる');
  assert.deepEqual(l.calls, [REG('a')], 'action は付けない。どのサイトかは HP が決めて送るので、いつも replace');
  assert.deepEqual(settings(db, 'a'), { laruseoTarget: { base: base('a'), redirects: true, seo: true, at: NOW.toISOString() } });
  assert.deepEqual(l.fresh, ['/hp/a'], '記事の一覧へのつなぎを出すので、作り置きを捨てる');
  await syncArticleTarget(db, CID, 'nightly', l.deps);
  assert.deepEqual([l.calls.length, l.fresh.length, db.log.filter((x) => x === 'update sites').length], [2, 1, 1], '同じ答えなら、サイトを書き直さない');
  assert.deepEqual([settings(db, 'b'), settings(db, 'c')], [{}, {}]);
}));

test('登録：先に登録したサイトのまま。画面で選んだときだけ替わり、前のサイトの印は消える', () => withEnv(env, async () => {
  const db = seed([site('a', 2), site('c', 3, { settings_json: { notifyEmail: 'x@example.com', ...mark('c') } })]);
  const l = larubot();
  assert.equal((await syncArticleTarget(db, CID, 'nightly', l.deps)).siteId, 'c', '前に作ったサイトがあっても、移さない');
  assert.equal((await syncArticleTarget(db, CID, 'site_chosen', { ...l.deps, prefer: 'a', waiting: true })).siteId, 'a');
  assert.deepEqual(l.calls.map((c) => c.site_id), ['c', 'a']);
  assert.deepEqual(settings(db, 'c'), { notifyEmail: 'x@example.com' }, '印だけを消す（ほかの設定は残す）');
  assert.equal(markOf(settings(db, 'a'))?.redirects, true);
  assert.deepEqual(l.fresh.slice(-2), ['/hp/a', '/hp/c']);
}));

test('登録：プランに LARU SEO が無い会社も登録しておく。LARU SEO が付いていると分かったら、記事の一覧（コラム）も出す', () => withEnv(env, async () => {
  const none = seed([site('a', 1)], 'hp'), l1 = larubot({ seo: false });
  assert.deepEqual(await syncArticleTarget(none, CID, 'site_published', l1.deps), { kind: 'done', siteId: 'a', redirects: false });
  assert.deepEqual(settings(none, 'a'), { laruseoTarget: { base: base('a'), redirects: false, seo: false, at: NOW.toISOString() } }, 'まだ無い会社は、印だけ');
  // そのあと LARU SEO を契約した（1 日 1 回・アプリで買ったとき・記事のページが開かれたときに合わせ直す）
  const l2 = larubot();
  await syncArticleTarget(none, CID, 'nightly', l2.deps);
  assert.deepEqual(settings(none, 'a'), { laruseoOwn: true, laruseoTarget: { base: base('a'), redirects: true, seo: true, at: NOW.toISOString() } });
  // 自分で切ったサイトには出さない・登録もしない。登録してあったら止める
  const off = seed([site('a', 1, { settings_json: { laruseoOwn: false, ...mark('a') } })], 'hp'), l3 = larubot();
  assert.equal((await syncArticleTarget(off, CID, 'nightly', l3.deps)).kind, 'none');
  assert.deepEqual(l3.calls, [{ cid: CID, site_id: 'a', action: 'deactivate', reason: 'seo_disabled' }]);
  assert.deepEqual(settings(off, 'a'), { laruseoOwn: false });
  const never = seed([site('a', 1, { settings_json: { noIndex: true } })]), l4 = larubot();
  assert.equal((await syncArticleTarget(never, CID, 'nightly', l4.deps)).kind, 'none');
  assert.equal(l4.calls.length + l4.pages.length, 0);
}));

test('登録：ページがまだ開けない・larubot に届かないときは、印を書かない（次の合わせ直しで拾う）。断られたら、やり直さない', () => withEnv(env, async () => {
  const run = async (o: Parameters<typeof larubot>[0], set: Row = {}) => {
    const db = seed([site('a', 1, { settings_json: set })]), l = larubot(o);
    return { r: await syncArticleTarget(db, CID, 'x', l.deps), l, db };
  };
  const early = await run({ page: 503 });
  assert.deepEqual([early.r.kind, early.l.calls.length], ['not_ready', 0], '独自ドメインの証明書がまだ、など');
  const busy = await run({ fail: 503 });
  assert.deepEqual([busy.r.kind, busy.l.calls.length, settings(busy.db, 'a')], ['failed', 4, {}], '5xx は 4 回まで');
  assert.equal((await run({ fail: 'down' })).l.calls.length, 4);
  assert.equal((await run({ fail: 400 })).l.calls.length, 1, '4xx はやり直さない');
  // HP の契約が終わったと larubot が言うとき：向こうでは、もう公開先が止まっている。印を消す
  const ended = await run({ fail: 409, code: 'hp_cancelled' }, mark('a'));
  assert.deepEqual([ended.r.kind, ended.r.code, settings(ended.db, 'a')], ['failed', 'hp_cancelled', {}]);
  const refused = await run({ fail: 409, code: 'site_in_use' }, mark('a'));
  assert.ok(markOf(settings(refused.db, 'a')), 'ほかの断りでは、印を残す');
}));

test('登録：答えに「正規の住所がこのサイトか」が無ければ、様子を聞く。止まったままの登録は戻す', () => withEnv(env, async () => {
  const db = seed([site('a', 1)]), l = larubot({ bare: true });
  assert.deepEqual(await syncArticleTarget(db, CID, 'x', l.deps), { kind: 'done', siteId: 'a', redirects: true });
  assert.deepEqual(l.gets, [`https://laru.test/api/hp/seo/publication-target?cid=${CID}`]);
  assert.equal(markOf(settings(db, 'a'))?.seo, true);
  // 様子も聞けないとき：記事を読む口が「正規の公開先はこのサイト」と言っていた（記事のページで見た）なら、そう書く
  const blind = larubot({ bare: true }); const bf = blind.deps.fetch;
  blind.deps.fetch = (async (u: string, i?: RequestInit) => (i?.method === 'POST' || !String(u).includes('publication-target') ? bf(u, i) : new Response('', { status: 500 }))) as typeof fetch;
  const db0 = seed([site('a', 1)]);
  assert.equal((await syncArticleTarget(db0, CID, 'x', blind.deps)).redirects, null);
  assert.equal((await syncArticleTarget(db0, CID, 'article_seen', { ...blind.deps, prefer: 'a', seenHere: true })).redirects, true);
  assert.equal(markOf(settings(db0, 'a'))?.redirects, true);
  const db2 = seed([site('a', 1)]), l2 = larubot({ state: 'inactive' });
  await syncArticleTarget(db2, CID, 'x', l2.deps);
  assert.deepEqual(l2.calls.map((c) => c.action), [undefined, 'reactivate']);
  assert.equal(markOf(settings(db2, 'a'))?.redirects, true);
}));

test('登録：読んでから印を書くまでに編集が保存されていたら、読み直して重ねる（編集を消さない）', () => withEnv(env, async () => {
  const db = seed([site('a', 1, { settings_json: { name: 'old' } })]), l = larubot();
  const row = db.tables.sites[0];
  let first = true; const from = db.from;
  db.from = ((t: string) => { const q = from(t); const up = q.update; q.update = (p) => { if (t === 'sites' && first) { first = false; Object.assign(row, { settings_json: { name: 'edited' }, updated_at: 't2' }); } return up(p); }; return q; }) as typeof db.from;
  await syncArticleTarget(db, CID, 'x', l.deps);
  assert.deepEqual({ ...settings(db, 'a'), laruseoTarget: undefined }, { name: 'edited', laruseoTarget: undefined });
  assert.ok(markOf(settings(db, 'a')));
}));

test('登録：新しいサイトに印を書けなかったら、前のサイトの印を残す（次の合わせ直しで、別のサイトへ移らないように）', () => withEnv(env, async () => {
  const db = seed([site('old', 1), site('a', 2), site('c', 3, { settings_json: mark('c') })]), l = larubot();
  const from = db.from;
  // a への書き込みだけ失敗する
  db.from = ((t: string) => { const q = from(t); const up = q.update; let hit = false; const eq = q.eq;
    q.update = (p) => { hit = true; return up(p); };
    q.eq = (k: string, v: unknown) => { if (hit && k === 'id' && v === 'a') { q.select = () => ({ then: (done: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'x' } }).then(done) }) as never; } return eq(k, v); };
    return q; }) as typeof db.from;
  assert.equal((await syncArticleTarget(db, CID, 'site_chosen', { ...l.deps, prefer: 'a' })).kind, 'done');
  assert.deepEqual([markOf(settings(db, 'a')), markOf(settings(db, 'c'))?.base], [null, base('c')]);
}));

test('運営の会社・審査用の見本の会社は登録しない。鍵の無い HP も、何も送らない', () => withEnv(env, async () => {
  assert.equal(operatorCompany('operator-co'), true);
  assert.equal(operatorCompany('f509753a-e62f-46e1-927e-d721dd934d1f'), true);
  assert.equal(operatorCompany(CID), false);
  const db = seed([site('a', 1, { settings_json: mark('a') })], 'hp-bot-seo', 'operator-co'), l = larubot();
  assert.equal((await syncArticleTarget(db, 'operator-co', 'nightly', l.deps)).kind, 'none');
  assert.equal(await releaseArticleTarget(db, 'operator-co', 'a', 'site_deleted', 'x', l.deps), true);
  assert.equal(await moveBaseBeforeDomainRelease(db, 'operator-co', 'a', 'shop.example.jp', l.deps), true);
  assert.equal(l.calls.length + l.pages.length + db.log.length, 0);
  // 審査用の見本の会社：審査の人の前で、サイトの動きを今までと変えない（公開しても・消しても、何も送らない）
  await withEnv({ LARUHP_STORE_SANDBOX_CIDS: 'cmp-x, cmp-review' }, async () => {
    const d3 = seed([site('a', 1, { settings_json: mark('a') })], 'hp-bot-seo', 'cmp-review');
    assert.equal((await syncArticleTarget(d3, 'cmp-review', 'site_published', l.deps)).kind, 'none');
    assert.equal(await releaseArticleTarget(d3, 'cmp-review', 'a', 'site_unpublished', 'x', l.deps), true);
    assert.deepEqual(await companiesWithTargets(d3), []);
    assert.equal((await syncArticleTarget(seed([site('a', 1)], 'hp', 'cmp-other'), 'cmp-other', 'site_published', l.deps)).kind, 'done', 'ほかの会社は、ふつうに登録する');
    assert.equal(l.calls.length, 1);
  });
  await withEnv({ LARU_HP_API_SECRET: undefined }, async () => {
    const d2 = seed([site('a', 1, { settings_json: mark('a') })]);
    assert.equal((await syncArticleTarget(d2, CID, 'x', l.deps)).kind, 'not_configured');
    assert.equal(await releaseArticleTarget(d2, CID, 'a', 'site_unpublished', 'x', l.deps), true);
    assert.equal(l.calls.length, 1, '鍵が無ければ、何も送らない');
  });
}));

test('しまう前：公開先がこのサイトなら、会社のほかの公開中のサイトへ移す。無ければ止める（非公開＝deactivate・削除＝retire）', () => withEnv(env, async () => {
  // ほかのサイトがある：そちらへ移す（止める呼び出しは要らない）
  const two = seed([site('a', 1, { settings_json: mark('a') }), site('c', 3)]), l = larubot();
  assert.equal(await releaseArticleTarget(two, CID, 'a', 'site_unpublished', 'site_unpublished', l.deps), true);
  assert.deepEqual(l.calls, [REG('c')]);
  assert.deepEqual([settings(two, 'a'), markOf(settings(two, 'c'))?.base], [{}, base('c')]);
  // このサイトだけ
  const one = seed([site('a', 1, { settings_json: mark('a') })]), l2 = larubot();
  assert.equal(await releaseArticleTarget(one, CID, 'a', 'site_unpublished', 'site_unpublished', l2.deps), true);
  assert.deepEqual(l2.calls, [{ cid: CID, site_id: 'a', action: 'deactivate', reason: 'site_unpublished' }]);
  assert.deepEqual(settings(one, 'a'), {});
  const gone = seed([site('a', 1, { settings_json: mark('a') })]), l3 = larubot();
  assert.equal(await releaseArticleTarget(gone, CID, 'a', 'site_deleted', 'site_deleted', l3.deps), true);
  assert.deepEqual(l3.calls, [{ cid: CID, site_id: 'a', action: 'retire', reason: 'site_deleted' }]);
  assert.equal(gone.log.includes('update sites'), false, 'これから消す行は、書き直さない');
  // 公開先ではないサイトをしまうとき：何も送らない
  const other = seed([site('a', 1, { settings_json: mark('a') }), site('c', 3)]), l4 = larubot();
  assert.equal(await releaseArticleTarget(other, CID, 'c', 'site_deleted', 'site_deleted', l4.deps), true);
  assert.equal(l4.calls.length, 0);
  // 契約の終わり（会社のサイトを全部しまう）：ほかのサイトへは移さない
  const all = seed([site('a', 1, { settings_json: mark('a') }), site('c', 3)]), l5 = larubot();
  assert.equal(await releaseArticleTarget(all, CID, 'a', 'plan_cancelled', 'x', { ...l5.deps, whole: true }), true);
  assert.deepEqual(l5.calls, [{ cid: CID, site_id: 'a', action: 'retire', reason: 'plan_cancelled' }]);
  // 移す先のページがまだ開けないときは、止める
  const cold = seed([site('a', 1, { settings_json: mark('a') }), site('c', 3)]), l6 = larubot({ page: 503 });
  assert.equal(await releaseArticleTarget(cold, CID, 'a', 'site_unpublished', 'x', l6.deps), true);
  assert.deepEqual(l6.calls.map((c) => [c.site_id, c.action]), [['a', 'deactivate']]);
}));

test('しまう前：larubot に届かず、状態が分からないとき。LARU SEO を使っている会社だけ待ってもらう。断られたとき・使っていない会社は待たせない', () => withEnv(env, async () => {
  const run = async (o: Parameters<typeof larubot>[0], set: Row, plan = 'hp') => {
    const db = seed([site('a', 1, { settings_json: set })], plan), l = larubot(o);
    return { ok: await releaseArticleTarget(db, CID, 'a', 'site_unpublished', 'x', l.deps), l, db };
  };
  const using = await run({ fail: 'down' }, mark('a'));
  assert.deepEqual([using.ok, using.l.calls.length], [false, 3], '人が待っているので、短く 3 回');
  assert.ok(markOf(settings(using.db, 'a')), '印は残す（あとで、もう一度）');
  assert.equal((await run({ fail: 503 }, mark('a', { redirects: false, seo: false }), 'hp-bot-seo')).ok, false, 'プランに含まれる会社も');
  assert.equal((await run({ fail: 503 }, { laruseoOwn: true, ...mark('a', { redirects: false, seo: false }) })).ok, false, '記事を出すと決めている会社も');
  const unused = await run({ fail: 'down' }, mark('a', { redirects: false, seo: false }));
  assert.deepEqual([unused.ok, unused.l.calls.length], [true, 1], '使っていない会社は、1 回だけ試して先へ');
  // larubot が断った（鍵・形の誤りなど）：状態は分からないが、自分のサイトをしまえないほうが困る。記録に残して先へ
  const refused = await run({ fail: 401 }, mark('a'));
  assert.deepEqual([refused.ok, refused.l.calls.length], [true, 1]);
  // 409・404：もう、このサイトへは送られていない
  const moved = await run({ fail: 409, code: 'other_site_active' }, mark('a'));
  assert.deepEqual([moved.ok, settings(moved.db, 'a')], [true, {}]);
  // ほかのサイトへ移そうとして届かないとき：使っている会社は待ってもらう（止める呼び出しはしない）
  const db = seed([site('a', 1, { settings_json: mark('a') }), site('c', 3)]), l = larubot({ fail: 503 });
  assert.equal(await releaseArticleTarget(db, CID, 'a', 'site_deleted', 'x', l.deps), false);
  assert.deepEqual(l.calls.map((c) => c.site_id), ['c', 'c', 'c']);
}));

test('しまう前：印が無くても、LARU SEO を使っている会社の公開中のサイトは念のため止める（印を書けなかった登録のため）', () => withEnv(env, async () => {
  const db = seed([site('a', 1)], 'hp-bot-seo'), l = larubot();
  assert.equal(await releaseArticleTarget(db, CID, 'a', 'site_unpublished', 'x', l.deps), true);
  assert.deepEqual(l.calls, [{ cid: CID, site_id: 'a', action: 'deactivate', reason: 'site_unpublished' }]);
  const plain = seed([site('a', 1)], 'hp'), l2 = larubot();
  assert.equal(await releaseArticleTarget(plain, CID, 'a', 'site_unpublished', 'x', l2.deps), true);
  assert.equal(l2.calls.length, 0, '使っていない会社は送らない');
}));

test('主な公開 URL（独自ドメイン）を外す前：外したあとの住所で、先に登録し直す', () => withEnv(env, async () => {
  const own = { custom_domain: 'shop.example.jp', settings_json: mark('a', { base: 'https://shop.example.jp' }) };
  const db = seed([site('a', 1, own)]), l = larubot();
  assert.equal(await moveBaseBeforeDomainRelease(db, CID, 'a', 'Shop.Example.jp.', l.deps), true);
  assert.deepEqual([l.pages, l.calls], [[base('a')], [REG('a')]], '外したあとの住所（/hp/<slug>）が開けることを確かめてから');
  assert.equal(markOf(settings(db, 'a'))?.base, base('a'));
  const l2 = larubot();
  assert.equal(await moveBaseBeforeDomainRelease(seed([site('a', 1, own)]), CID, 'a', 'other.example.jp', l2.deps), true, '主な公開 URL でないドメイン');
  assert.equal(await moveBaseBeforeDomainRelease(seed([site('a', 1, { custom_domain: 'shop.example.jp' })]), CID, 'a', 'shop.example.jp', l2.deps), true, '公開先ではないサイト');
  assert.equal(l2.calls.length, 0);
  assert.equal(await moveBaseBeforeDomainRelease(seed([site('a', 1, own)]), CID, 'a', 'shop.example.jp', larubot({ fail: 'down' }).deps), false, '届かないときは、外すのを待ってもらう');
  assert.equal(await moveBaseBeforeDomainRelease(seed([site('a', 1, own)]), CID, 'a', 'shop.example.jp', larubot({ fail: 400 }).deps), true);
}));

test('設定の保存で、公開先にできるかが変わるか（記事の入切・検索に出すか・閲覧パスワード）', () => withEnv(env, async () => {
  const db = seed([site('a', 1)]);
  const live = { id: 'a', published: true };
  assert.equal(await settingsEffect(db, CID, live, { laruseo: true }, { laruseo: false }), 'off');
  assert.equal(await settingsEffect(db, CID, live, { laruseo: false }, { laruseo: true }), 'on');
  assert.equal(await settingsEffect(db, CID, live, {}, { noIndex: true }), 'off');
  assert.equal(await settingsEffect(db, CID, live, { sitePassword: 'x' }, { sitePassword: '' }), 'on');
  assert.equal(await settingsEffect(db, CID, live, { laruseoOwn: true }, { laruseoOwn: false }), 'same', 'プランに含まれる会社では、ふつうの入切だけを見る');
  assert.equal(await settingsEffect(db, CID, live, { name: 'a' }, { name: 'b' }), 'same');
  assert.equal(await settingsEffect(db, CID, { id: 'a', published: false }, { laruseo: true }, { laruseo: false }), 'same', '非公開のサイトは、もともと公開先ではない');
  assert.equal(db.log.filter((x) => x === 'select laruhp_company_plans').length, 5, '関わる設定が変わらなければ、契約を読まない');
}));

test('1 日 1 回の合わせ直しで見る会社：公開中のサイトか、印の残ったサイトがある会社（運営の会社は除く）', () => withEnv(env, async () => {
  const db = memDb({ sites: [
    site('a', 1), site('b', 2),
    site('c', 3, { company_public_id: 'cmp-2', published: false, settings_json: mark('c') }),
    site('d', 4, { company_public_id: 'cmp-3', published: false }),
    site('e', 5, { company_public_id: 'operator-co' }),
  ] });
  assert.deepEqual(await companiesWithTargets(db), [CID, 'cmp-2']);
  assert.equal(await companiesWithTargets(memDb({ sites: [] }, { fail: () => true })), null);
}));

test('気づいたときの合わせ直し：記事のページで larubot の答えが印と違う・画面で LARU SEO を使っていると分かった。同じ会社は 1 分に 1 回', () => withEnv(env, async () => {
  const real = globalThis.fetch;
  try {
    // 記事のページ：larubot はこのサイトを公開先にしている（LARU SEO が付いた）のに、印がまだ
    const l = larubot(); globalThis.fetch = l.deps.fetch;
    const db = seed([site('old', 1), site('a', 2, { settings_json: mark('a', { redirects: false, seo: false }) })], 'hp', 'cmp-n1');
    await noteArticleTarget(db, 'cmp-n1', { id: 'a', settings_json: settings(db, 'a') }, true);
    assert.deepEqual(l.calls.map((c) => [c.cid, c.site_id]), [['cmp-n1', 'a']], 'larubot が公開先にしているサイトのまま（ほかへ移さない）');
    assert.deepEqual([settings(db, 'a').laruseoOwn, markOf(settings(db, 'a'))?.redirects], [true, true]);
    await noteArticleTarget(db, 'cmp-n1', { id: 'a', settings_json: mark('a', { redirects: false }) }, true);
    assert.equal(l.calls.length, 1, '続けては送らない');
    // 合っているとき・登録していないサイトが正規でないときは、何もしない
    const l2 = larubot(); globalThis.fetch = l2.deps.fetch;
    const db2 = seed([site('a', 1)], 'hp', 'cmp-n2');
    await noteArticleTarget(db2, 'cmp-n2', { id: 'a', settings_json: mark('a') }, true);
    await noteArticleTarget(db2, 'cmp-n2', { id: 'a', settings_json: {} }, false);
    assert.equal(l2.calls.length, 0);
    // 外れた（正規の住所が larubot に戻った）のに、印が前のまま
    await noteArticleTarget(db2, 'cmp-n2', { id: 'a', settings_json: mark('a') }, false);
    assert.equal(l2.calls.length, 1);
    // 画面：この会社が LARU SEO を使っているのに、どの印にも入っていない
    const l3 = larubot(); globalThis.fetch = l3.deps.fetch;
    const db3 = seed([site('a', 1)], 'hp', 'cmp-n3');
    await noteSeoInUse(db3, 'cmp-n3', [{ published: false, settings_json: {} }]);
    await noteSeoInUse(db3, 'cmp-n3', [{ published: true, settings_json: mark('a') }]);
    assert.equal(l3.calls.length, 0);
    await noteSeoInUse(db3, 'cmp-n3', [{ published: true, settings_json: {} }]);
    assert.equal(l3.calls.length, 1);
  } finally { globalThis.fetch = real; }
}));

test('画面に出す：記事は、いまどのサイトのページとして公開しているか（まだ公開していなければ、出さない）', () => {
  const rows = [{ id: 'a', name: '本店', published: true, settings_json: mark('a') }, { id: 'c', name: '2 号店', published: true, settings_json: {} }, { id: 'd', name: '下書き', published: false, settings_json: {} }];
  assert.deepEqual(targetView(rows, 'a', true), { here: true, holder: { id: 'a', name: '本店' }, refusal: null });
  assert.deepEqual(targetView(rows, 'c', true), { here: false, holder: { id: 'a', name: '本店' }, refusal: null });
  assert.match(targetView(rows, 'd', true)?.refusal ?? '', /非公開/);
  assert.equal(targetView([{ ...rows[0], settings_json: mark('a', { redirects: false, seo: false }) }, rows[1]], 'c', true), null, '登録だけで、まだ LARU SEO が無い');
});

test('印はサーバーだけが書く：画面からの保存では変えられない・複製したサイトには写さない', () => {
  const saved = { name: 'x', ...mark('a') };
  assert.deepEqual(keepServerOwnedSettings(saved, { name: 'y', laruseoTarget: { base: 'https://evil.example', redirects: true, seo: true, at: '' } }), { name: 'y', ...mark('a') });
  assert.deepEqual(keepServerOwnedSettings(saved, { name: 'y' }), { name: 'y', ...mark('a') });
  assert.deepEqual(keepServerOwnedSettings(null, saved), { name: 'x' }, '複製（元の印を持たせない）');
});
