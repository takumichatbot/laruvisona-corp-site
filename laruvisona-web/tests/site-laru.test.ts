import test from 'node:test';
import assert from 'node:assert/strict';
import { laruForSettings, siteLaru, siteOwnerColumn, withCompanyIds } from '../lib/hp-account/site-laru';

/* 公開サイトに、LARUbot のチャットの窓と LARU SEO の記事を出すか（2026-12-22）。
   LARU アカウントの形では、会社の契約（laruhp_company_plans）と会社の ID で決める。以前は作った人の契約（profiles）を見ていたため、
   LARUbot・LARU SEO の付いたプランの会社のサイトに、どちらも出ていなかった */
const LARU = { LARUHP_ACCOUNTS: 'larubot', LARUBOT_ISSUER: 'https://larubot.tokyo', LARUHP_PGRST_URL: 'http://127.0.0.1:1', LARUHP_PGRST_JWT_SECRET: 'x'.repeat(40) };
async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(LARU).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const CID = '7f1c9a52-0000-4000-8000-000000000001';
type Row = Record<string, unknown> | null;
/** 1 行だけ返す DB。どの表の・どの値を引いたかを控える */
function db(rows: Record<string, Row | 'error'>) {
  const asked: string[] = [];
  return { asked,
    from: (table: string) => { let key = ''; const q = {
      select: () => q, eq: (c: string, v: string) => { key = `${table}.${c}=${v}`; return q; },
      maybeSingle: async () => { asked.push(key); const r = rows[table]; return r === 'error' ? { data: null, error: { message: 'x' } } : { data: r ?? null, error: null }; },
    }; return q; },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'owner@example.com' } } }) } },
  };
}

test('LARU アカウントの形：会社の契約に含まれれば、会社の ID で出す（設定に識別子が無くても）', () => withEnv(LARU, async () => {
  const site = { user_id: 'u1', company_public_id: CID, settings_json: { larubot: true } };
  const d = db({ laruhp_company_plans: { plan: 'hp-bot-seo', subscription_status: 'active' }, profiles: { plan: null, subscription_status: 'inactive' } });
  // まだ公開先として登録していないサイト：今までどおり（プランに LARU SEO が含まれれば、記事の一覧のページへもつなぐ）
  assert.deepEqual(await siteLaru(d, site), { chatId: CID, blogId: CID, articles: true, articleId: CID });
  assert.deepEqual(d.asked, [`laruhp_company_plans.cid=${CID}`], '作った人の契約（profiles）は見ない');
  assert.deepEqual(await siteLaru(db({ laruhp_company_plans: { plan: 'lite', subscription_status: 'trialing' } }), site), { chatId: CID, blogId: '', articles: false, articleId: '' });
  const mark = (redirects: boolean) => ({ laruseoTarget: { base: 'https://laruvisona.jp/hp/sakura', redirects, seo: redirects, at: '2026-12-23T00:00:00Z' } });
  const plan = (p: string) => db({ laruhp_company_plans: { plan: p, subscription_status: 'active' } });
  // 登録してあるサイト（印。lib/hp-account/article-target.ts）：記事のページへつなぐのは、正規の公開先がこのサイトのとき
  assert.deepEqual(await siteLaru(plan('hp-bot-seo'), { ...site, settings_json: { ...mark(true) } }), { chatId: CID, blogId: CID, articles: true, articleId: CID });
  assert.deepEqual(await siteLaru(plan('hp-bot-seo'), { ...site, settings_json: { ...mark(false) } }), { chatId: CID, blogId: CID, articles: false, articleId: CID });
  assert.deepEqual(await siteLaru(plan('hp'), { ...site, settings_json: { laruseoOwn: true } }), { chatId: '', blogId: CID, articles: false, articleId: CID }, 'プランに無い会社は、登録が済むまでつながない');
  // プランに LARU SEO が無くても、この会社の記事を出すと決めていて、公開先がこのサイトなら、同じ
  assert.deepEqual(await siteLaru(plan('hp'), { ...site, settings_json: { laruseoOwn: true, ...mark(true) } }), { chatId: '', blogId: CID, articles: true, articleId: CID });
  assert.deepEqual(await siteLaru(plan('hp'), { ...site, settings_json: { laruseoOwn: true, ...mark(false) } }), { chatId: '', blogId: CID, articles: false, articleId: CID });
  // 一覧を切っても、公開先として登録してある間は、記事のページを出してよいかを larubot に聞く（届いた人を 404 にしない）
  assert.deepEqual(await siteLaru(plan('hp'), { ...site, settings_json: { laruseoOwn: false, ...mark(true) } }), { chatId: '', blogId: '', articles: false, articleId: CID });
  assert.equal(siteOwnerColumn(), 'company_public_id');
}));

test('LARU アカウントの形：含まれない・契約なし・止めている・読めないときは出さない。ほかの会社の識別子は使わない', () => withEnv(LARU, async () => {
  const site = { company_public_id: CID, settings_json: { larubotPublicId: 'someone-else', laruseoPublicId: 'someone-else' } };
  const none = { chatId: '', blogId: '', articles: false, articleId: '' };
  for (const row of [{ plan: 'hp', subscription_status: 'active' }, null, { plan: 'hp-bot-seo', subscription_status: 'canceled' }, { plan: 'hp-bot-seo', subscription_status: 'active', is_suspended: true }, 'error'] as const) {
    assert.deepEqual(await siteLaru(db({ laruhp_company_plans: row }), site), none, JSON.stringify(row));
  }
  assert.equal((await siteLaru(db({ laruhp_company_plans: { plan: 'hp-bot', subscription_status: 'active' } }), site)).chatId, CID);
  assert.deepEqual(await siteLaru(db({ laruhp_company_plans: { plan: 'hp-bot', subscription_status: 'active' } }), { company_public_id: null, settings_json: {} }), none);
}));

test('入切：切った物は出さない。プランに含まれなくても、会社が「自分の物を出す」と決めたら出す', () => {
  const both = { bot: true, seo: true }, no = { bot: false, seo: false };
  assert.deepEqual(laruForSettings({}, both), { chat: true, blog: true });
  assert.deepEqual(laruForSettings({ larubot: false, laruseo: false }, both), { chat: false, blog: false });
  assert.deepEqual(laruForSettings({ larubot: true, laruseo: true }, no), { chat: false, blog: false }, '初めから入っている印（larubot: true）だけでは出さない');
  assert.deepEqual(laruForSettings({ larubotOwn: true, laruseoOwn: true }, no), { chat: true, blog: true });
});

test('今の形：設定の識別子と、作った人の契約で決める（今までどおり）', () => withEnv({ LARUHP_ACCOUNTS: 'supabase' }, async () => {
  const site = { user_id: 'u1', settings_json: { larubotPublicId: 'pub_1' } };
  assert.deepEqual(await siteLaru(db({ profiles: { plan: 'hp-bot-seo', subscription_status: 'active' } }), site), { chatId: 'pub_1', blogId: 'pub_1', articles: true, articleId: 'pub_1' });
  assert.deepEqual(await siteLaru(db({ profiles: { plan: 'hp-bot', subscription_status: 'active' } }), { ...site, settings_json: { larubotPublicId: 'pub_1', larubot: false } }), { chatId: '', blogId: '', articles: false, articleId: '' });
  const d = db({});
  assert.deepEqual(await siteLaru(d, { user_id: 'u1', settings_json: {} }), { chatId: '', blogId: '', articles: false, articleId: '' });
  assert.deepEqual(d.asked, [], '識別子が無ければ、契約を読まない');
  assert.equal(siteOwnerColumn(), 'user_id');
}));

test('識別子をそろえる：LARU アカウントの形では、いつも会社の ID。会社が無ければ消す。今の形では触らない', () => {
  assert.deepEqual(withCompanyIds({ a: 1, larubotPublicId: 'old' }, CID, 'larubot'), { a: 1, larubotPublicId: CID, laruseoPublicId: CID });
  assert.deepEqual(withCompanyIds({ a: 1, larubotPublicId: 'old' }, null, 'larubot'), { a: 1 });
  assert.deepEqual(withCompanyIds({ a: 1, larubotPublicId: 'old' }, CID, 'supabase'), { a: 1, larubotPublicId: 'old' });
  assert.deepEqual(withCompanyIds(null, CID, 'larubot'), { larubotPublicId: CID, laruseoPublicId: CID });
});
