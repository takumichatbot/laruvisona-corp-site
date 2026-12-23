import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { endedMailHtml, planEnded, syncCompanySites, type EndedMail } from '../lib/hp-account/company-sites';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

/* 会社の LARU HP の契約が変わったあとに、サイトでやること（LARU アカウントの形。2026-12-22） */
const CID = 'cmp-1';
const env = { ...LARU_ENV, LARU_HP_API_SECRET: 's'.repeat(40), NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp' };
/** plan・status：いまの会社の契約（契約を写したあとで呼ばれる） */
const seed = (plan = 'hp-bot-seo', status = 'active') => memDb({
  profiles: [{ id: 'p1', email: 'owner@example.com', larubot_company_public_id: CID, last_login_at: '2026-12-20' }],
  laruhp_company_plans: [{ cid: CID, plan, subscription_status: status, billing_sub: null }],
  sites: [
    { id: 's1', name: 'さくら', slug: 'sakura', custom_domain: null, published: true, published_html: '<p>1</p>', settings_json: {}, company_public_id: CID, created_at: '2026-12-01' },
    { id: 's2', name: 'もも', slug: 'momo', custom_domain: null, published: false, published_html: null, settings_json: {}, company_public_id: CID, created_at: '2026-12-02' },
    { id: 's3', name: '別の会社', slug: 'other', custom_domain: null, published: true, published_html: '<p>3</p>', settings_json: {}, company_public_id: 'cmp-2', created_at: '2026-12-03' },
  ],
});
const MARK = { laruseoTarget: { base: 'https://laruvisona.jp/hp/sakura', redirects: true, seo: true, at: '2026-12-20T00:00:00.000Z' } };
/** page：サイトのページの答え。seo：larubot の側で、この会社に LARU SEO が付いているか */
function deps(o: { page?: number; seo?: boolean } = {}) {
  const calls: Array<Record<string, unknown>> = []; const pages: string[] = []; const mails: EndedMail[] = [];
  return { calls, pages, mails, d: {
    fetch: (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/api/hp/seo/publication-target')) {
        calls.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ ok: true, changed: true, seo_enabled: o.seo !== false, registration: { state: 'active', redirects_to_hp: o.seo !== false } }), { status: 200 });
      }
      return new Response('', { status: o.page ?? 200 });   // サイトのページ
    }) as typeof fetch,
    sleep: async () => {}, log: () => {}, now: () => new Date('2026-12-23T00:00:00Z'), revalidate: (p: string) => { pages.push(p); }, mail: async (m: EndedMail) => { mails.push(m); return true; },
  } };
}
const run = (db: ReturnType<typeof memDb>, before: [string | null, string | null], now: [string | null, string | null], d: ReturnType<typeof deps>) =>
  syncCompanySites(db as unknown as SupabaseClient, CID, { plan: before[0], status: before[1] }, { plan: now[0], status: now[1] }, 'test', d.d);

test('契約が終わったか：使えていた・遅れていた会社の、解約・期限切れだけ。支払いの遅れでは終わりにしない', () => {
  const p = (plan: string | null, status: string | null) => ({ plan, status });
  assert.equal(planEnded(p('hp', 'active'), p('hp', 'canceled')), true);
  assert.equal(planEnded(p('hp', 'past_due'), p('hp', 'canceled')), true);
  assert.equal(planEnded(p('hp', 'trialing'), p('hp', 'inactive')), true);
  assert.equal(planEnded(p('hp', 'active'), p('hp', 'past_due')), false);
  assert.equal(planEnded(p(null, null), p('hp', 'canceled')), false);
  assert.equal(planEnded(p('hp', 'canceled'), p('hp', 'canceled')), false);
});

test('LARU SEO が付いた：会社で 1 つ、公開中のサイトを、会社の ID で記事の公開先に登録する。作り置きも捨てる', () => withEnv(env, async () => {
  const db = seed(), d = deps();
  const r = await run(db, [null, null], ['hp-bot-seo', 'active'], d);
  assert.deepEqual([r.sites, r.unpublished, r.seo, r.mailed], [2, 0, 'on', false]);
  assert.deepEqual(d.calls, [{ cid: CID, site_id: 's1', canonical_base: 'https://laruvisona.jp/hp/sakura', article_path: '/articles/{slug}', replace: true }]);
  assert.deepEqual(d.pages, ['/hp/sakura', '/hp/momo', '/hp/sakura'], '別の会社のページは触らない。登録できたサイトは、記事の一覧へのつなぎを出すので、もう一度');
  // 作ったときに切だった入切を入れる（会社のサイト全部。別の会社は触らない）。登録したサイトには印
  const mark = { laruseoTarget: { base: 'https://laruvisona.jp/hp/sakura', redirects: true, seo: true, at: '2026-12-23T00:00:00.000Z' } };
  assert.deepEqual(db.tables.sites.map((s) => s.settings_json), [{ larubot: true, laruseo: true, ...mark }, { larubot: true, laruseo: true }, {}]);
  // サイトのページがまだ 200 でなければ登録しない（1 日 1 回の合わせ直しが拾う）
  const late = deps({ page: 503 });
  await run(seed(), [null, null], ['hp-bot-seo', 'active'], late);
  assert.equal(late.calls.length, 0);
}));

test('LARU SEO の無いプランへ：登録はそのまま（正規の住所は larubot が戻す）。印を合わせ、記事の一覧へのつなぎを消す。サイトは公開のまま', () => withEnv(env, async () => {
  const db = seed('hp'), d = deps({ seo: false }); db.tables.sites[0].settings_json = { larubot: false, laruseo: true, notifyEmail: 'a@example.com', ...MARK };
  const r = await run(db, ['hp-bot-seo', 'active'], ['hp', 'active'], d);
  assert.deepEqual([r.unpublished, r.seo], [0, 'off']);
  assert.deepEqual(d.calls.map((c) => [c.action, c.site_id, c.replace]), [[undefined, 's1', true]], '止めない。LARU SEO を別に契約したら、そのまま公開先になる');
  assert.deepEqual(db.tables.sites[0].settings_json, { larubot: false, laruseo: true, notifyEmail: 'a@example.com', laruseoTarget: { ...MARK.laruseoTarget, redirects: false, seo: false, at: '2026-12-23T00:00:00.000Z' } }, '下げるときは、入切を変えない');
  assert.equal(db.tables.sites[0].published, true);
  assert.equal(d.mails.length, 0);
}));

test('LARUbot だけ付いた：チャットの入切だけ入れる。読んだあとに編集が保存されていたら、読み直してやり直す（編集を消さない）', () => withEnv(env, async () => {
  const db = seed(), d = deps(); const s = db.tables.sites[0];
  Object.assign(s, { settings_json: { larubot: false, laruseo: false, name: 'old' }, updated_at: 't1' });
  let first = true; const from = db.from;
  db.from = ((t: string) => { const q = from(t); const up = q.update; q.update = (p) => { if (t === 'sites' && first) { first = false; Object.assign(s, { settings_json: { larubot: false, laruseo: false, name: 'edited' }, updated_at: 't2' }); } return up(p); }; return q; }) as typeof db.from;
  await run(db, ['hp', 'active'], ['hp-bot', 'active'], d);
  assert.deepEqual(s.settings_json, { larubot: true, laruseo: false, name: 'edited' });
  assert.equal(d.calls.length, 0, 'LARU SEO の公開先は触らない');
}));

test('契約が終わった：公開中のサイトを非公開にして、会社の人へ 1 通知らせる。ほかの会社のサイトは触らない', () => withEnv(env, async () => {
  const db = seed('hp-bot-seo', 'canceled'), d = deps();
  const r = await run(db, ['hp-bot-seo', 'past_due'], ['hp-bot-seo', 'canceled'], d);
  assert.deepEqual([r.unpublished, r.mailed], [1, true]);
  assert.deepEqual(db.tables.sites.map((s) => [s.published, s.published_html]), [[false, null], [false, null], [true, '<p>3</p>']]);
  assert.deepEqual(d.mails.map((m) => [m.to, m.sites]), [['owner@example.com', [{ name: 'さくら', url: 'https://laruvisona.jp/hp/sakura' }]]]);
  assert.equal(d.calls.length, 0, '公開先として登録していないので、止めるものは無い');
  // 公開先として登録してあるサイト：非公開にする前に、しまう（retire）
  const ended = seed('hp-bot-seo', 'canceled'), live = deps(); ended.tables.sites[0].settings_json = { ...MARK };
  const order: string[] = []; const f = live.d.fetch;
  live.d.fetch = (async (u: string, i?: RequestInit) => { if (String(u).endsWith('/publication-target')) order.push(`retire:${ended.tables.sites[0].published}`); return f(u, i); }) as typeof fetch;
  await run(ended, ['hp-bot-seo', 'active'], ['hp-bot-seo', 'canceled'], live);
  assert.deepEqual(live.calls, [{ cid: CID, site_id: 's1', action: 'retire', reason: 'plan_cancelled' }]);
  assert.deepEqual(order, ['retire:true'], 'ページが消える前');
  assert.deepEqual(ended.tables.sites[0].settings_json, {}, '印を消す');
  // 試しの購入（Sandbox）の期限切れでは、公開のまま（審査の人・TestFlight の試しで、サイトを消さない）
  const trial = seed('hp', 'canceled'), t = deps();
  const kept = await syncCompanySites(trial as unknown as SupabaseClient, CID, { plan: 'hp', status: 'active' }, { plan: 'hp', status: 'canceled' }, 'test', { ...t.d, keepPublished: true });
  assert.deepEqual([kept.unpublished, trial.tables.sites[0].published, t.mails.length], [0, true, 0]);
  // 公開中のサイトが無ければ、メールは出さない
  const none = seed('hp', 'canceled'); none.tables.sites[0].published = false; const q = deps();
  assert.equal((await run(none, ['hp', 'active'], ['hp', 'canceled'], q)).mailed, false);
}));

test('支払いの遅れ・同じ契約の知らせ直しでは、何もしない', () => withEnv(env, async () => {
  const db = seed(), d = deps();
  await run(db, ['hp', 'active'], ['hp', 'active'], d);
  assert.deepEqual([d.pages.length, db.log.length], [0, 0]);
  await run(db, ['hp-bot', 'active'], ['hp-bot', 'past_due'], d);
  assert.equal(db.tables.sites[0].published, true, '公開は続ける');
  assert.deepEqual(d.pages, ['/hp/sakura', '/hp/momo'], 'チャットの窓は、使えない間は出さないので、作り置きは捨てる');
}));

test('知らせのメール：サイトの名前を、そのまま動く HTML にしない・もう一度公開する方法を書く', () => {
  const html = endedMailHtml([{ name: '<b>店</b>', url: 'https://laruvisona.jp/hp/a' }], 'https://laruvisona.jp');
  assert.match(html, /&lt;b&gt;店&lt;\/b&gt;（laruvisona\.jp\/hp\/a）/);
  assert.match(html, /もう一度ご契約のうえ「公開する」を押すと/);
});

test('契約を書いた所（Web・アプリ）から、必ず呼ぶ。larubot へ送れなかったときも', () => {
  const stripe = readFileSync(new URL('../lib/hp-account/stripe-company.ts', import.meta.url), 'utf8');
  const store = readFileSync(new URL('../lib/store/gateway.ts', import.meta.url), 'utf8');
  assert.ok(stripe.indexOf('await companyPlanChanged(') > stripe.indexOf('await saveCompanyPlan(deps.db'), 'Web：契約を写したあと');
  assert.match(store, /catch \(e\) \{ failed = sendError\(e\); \}[\s\S]{0,400}await companyPlanChanged\(/, 'アプリ：送れなくても呼ぶ');
  assert.match(store, /keepPublished: row\.environment !== 'production'/, '試しの購入では、サイトを非公開にしない');
});
