import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type Stripe from 'stripe';
import { memDb } from './_mem-db.ts';
import { SETS, SETS_LIVE, SET_HP_PLAN, SET_START, setById, setLabel, setOfPlan, type SetId } from '../lib/set-plans.ts';
import { shown, taxed } from '../lib/consumption-tax.ts';
import { hasFeature, getSiteLimit } from '../lib/plan-limits.ts';
import { featuresWithSet } from '../lib/hp-account/plan.ts';
import { apartContracts, apartText } from '../lib/hp-account/set-apart.ts';
import { setNoticeMail, setWelcomeMail, sendSetMails } from '../lib/hp-account/set-mail.ts';
import { openSet, setsOpen } from '../lib/hp-account/set-open.ts';
import { planChangeNotes } from '../lib/laru-entitlement.ts';
import { contractName, setChangeBlock, setChangeNotes, setProration } from '../lib/hp-account/set-rules.ts';
import { forgetSetPrices, setPrice, setPriceKey, setProductId } from '../lib/hp-account/stripe-set.ts';
import { applyCompanySubscription, runningContract } from '../lib/hp-account/stripe-company.ts';

/* 法人向けのセットの契約（申し込み・支払い・控え・larubot への知らせ）。2026-12-30 */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const std = setById('set-standard')!, lite = setById('set-lite')!, pro = setById('set-pro')!;
const NOW = new Date('2027-02-10T00:00:00Z');

test('売ってよいか：公開の合図か、隔離の確かめのときだけ。前は、どの名前でも申し込めない', () => {
  const was = process.env.LARUHP_SETS_PREVIEW;
  try {
    delete process.env.LARUHP_SETS_PREVIEW;
    if (!SETS_LIVE) { assert.equal(setsOpen(), false); assert.equal(openSet('set-standard'), null); }
    process.env.LARUHP_SETS_PREVIEW = '1'; assert.equal(openSet('set-standard')?.id, 'set-standard'); assert.equal(openSet('hp'), null); assert.equal(openSet(undefined), null);
  } finally { if (was === undefined) delete process.env.LARUHP_SETS_PREVIEW; else process.env.LARUHP_SETS_PREVIEW = was; }
  assert.match(read('app/laruHP/set/page.tsx'), /if \(!setsOpen\(\)\) notFound\(\);/); assert.match(read('lib/hp-account/set-view.ts'), /if \(!setsOpen\(\) \|\|/);
  // 今の形（人の契約）の申し込みと、前のプランの差し替えの口では、セットを受けない
  assert.doesNotMatch(read('app/api/stripe/checkout/route.ts'), /set-(lite|standard|pro)/); assert.match(read('lib/hp-account/stripe-company.ts'), /typeof body\.plan !== 'string' \|\| !HP_PLANS\.has\(body\.plan\)/);
});

test('LARU HP の中身は「HP + Bot + SEO」と同じ。控えの印（features.set）で、どのセットかが分かる', () => {
  assert.ok(hasFeature(SET_HP_PLAN, 'publish') && hasFeature(SET_HP_PLAN, 'shop') && hasFeature(SET_HP_PLAN, 'translate')); assert.equal(getSiteLimit(SET_HP_PLAN), 3);
  const row = { plan: SET_HP_PLAN, billing_source: 'stripe', features: { ai: true, set: 'set-standard' } };
  assert.equal(setOfPlan(row)?.name, 'スタンダード'); assert.equal(setOfPlan({ ...row, plan: 'hp' }), null); assert.equal(setOfPlan({ ...row, features: { set: 'x' } }), null); assert.equal(setOfPlan(null), null);
  assert.equal(setOfPlan({ ...row, billing_source: 'app_store' }), null, 'アプリの契約に替わったあとは、前の印を見ない');
  assert.deepEqual(featuresWithSet(null, 'set-pro'), { ai: true, builder: true, publish: true, set: 'set-pro' });
  assert.deepEqual(featuresWithSet({ ai: true, client_of: 'x', set: 'set-pro' }, null), { ai: true, client_of: 'x' }); assert.equal(featuresWithSet({ ai: true }, null), null, '変わらないときは書かない'); assert.equal(featuresWithSet({ set: 'set-lite' }, 'set-lite'), null);
});

function fakeStripe(o: { prices?: Array<Record<string, unknown>>; products?: string[] } = {}) {
  const prices = [...(o.prices ?? [])], products = new Set(o.products ?? []), log: string[] = [];
  const api = {
    prices: {
      list: async (q: { lookup_keys?: string[] }) => { log.push(`list ${q.lookup_keys}`); return { data: prices.filter((x) => q.lookup_keys!.includes(x.lookup_key as string)) }; },
      create: async (p: Record<string, unknown>) => { log.push(`price ${p.lookup_key}`); const made = { id: `price_${prices.length + 1}`, ...p }; prices.push(made); return made; },
    },
    products: {
      retrieve: async (id: string) => { if (!products.has(id)) throw Object.assign(new Error('none'), { code: 'resource_missing' }); return { id }; },
      create: async (p: { id: string; name: string }) => { log.push(`product ${p.id} ${p.name}`); products.add(p.id); return p; },
    },
  };
  return { api: api as unknown as Parameters<typeof setPrice>[0], prices, log };
}
test('Stripe の値段：はじめて売るときに、画面と同じ額（税別・外税）で 1 つだけ作る。2 回目からは使い回す', async () => {
  forgetSetPrices(); const f = fakeStripe();
  const id = await setPrice(f.api, std, 'monthly');
  assert.deepEqual(f.log, ['list laru_set_standard_monthly_40000', 'product laru_set_standard LARU 法人向けセット（スタンダード）', 'price laru_set_standard_monthly_40000']);
  assert.deepEqual([f.prices[0].unit_amount, f.prices[0].currency, f.prices[0].recurring, f.prices[0].tax_behavior, f.prices[0].product], [40_000, 'jpy', { interval: 'month' }, 'exclusive', 'laru_set_standard']);
  assert.equal(taxed(40_000), 44_000); assert.equal(await setPrice(f.api, std, 'monthly'), id); assert.equal(f.log.length, 3, '覚えた値段を使う');
  forgetSetPrices(); assert.equal(await setPrice(f.api, std, 'monthly'), id, '立て直したあとも、同じ値段を見つける');
  await setPrice(f.api, std, 'annual'); assert.deepEqual([f.prices[1].unit_amount, f.prices[1].recurring], [400_000, { interval: 'year' }]); assert.equal(f.log.filter((x) => x.startsWith('product')).length, 1, '商品は、月払いと年払いで 1 つ');
  assert.equal(new Set(SETS.flatMap((s) => [setPriceKey(s, 'monthly'), setPriceKey(s, 'annual')])).size, 6); assert.equal(setProductId('set-pro'), 'laru_set_pro');
});
test('Stripe の値段：額が違うものが見つかったら、売らない', async () => {
  forgetSetPrices(); const f = fakeStripe({ prices: [{ id: 'price_x', lookup_key: setPriceKey(lite, 'monthly'), unit_amount: 1, currency: 'jpy', recurring: { interval: 'month' } }] });
  await assert.rejects(setPrice(f.api, lite, 'monthly'), /set_price_mismatch/);
});

test('替える決まり：大きいほうへはいつでも。小さいほうへは、最低 6 か月のあと。年払いは、更新の日まで小さいほう・月払いへ替えられない', () => {
  const monthly = { plan: 'set-standard', billing: 'monthly' as const, startsAt: '2027-01-05T00:00:00Z', endsAt: '2027-03-05T00:00:00Z' };
  assert.equal(setChangeBlock(monthly, { plan: 'set-pro', billing: 'monthly' }, NOW), null); assert.equal(setChangeBlock(monthly, { plan: 'set-standard', billing: 'annual' }, NOW), null);
  assert.match(setChangeBlock(monthly, { plan: 'set-lite', billing: 'monthly' }, NOW)!, /2027年7月5日からできます/); assert.match(setChangeBlock(monthly, { plan: 'hp', billing: 'monthly' }, NOW)!, /最低のご契約期間の途中/);
  assert.equal(setChangeBlock(monthly, { plan: 'set-lite', billing: 'monthly' }, new Date('2027-07-06T00:00:00Z')), null);
  const yearly = { ...monthly, billing: 'annual' as const, endsAt: '2028-01-05T00:00:00Z' };
  assert.equal(setChangeBlock(yearly, { plan: 'set-pro', billing: 'annual' }, NOW), null);
  for (const next of [{ plan: 'set-lite', billing: 'annual' as const }, { plan: 'set-pro', billing: 'monthly' as const }]) assert.match(setChangeBlock(yearly, next, NOW)!, /次の更新日（2028年1月5日）から/);
  assert.equal(setChangeBlock({ ...monthly, plan: 'hp-bot-seo' }, { plan: 'hp', billing: 'monthly' }, NOW), null, '1 つずつの契約どうしは、これまでどおり');
});
test('替える前に見せる文：何から何へ・使えるもの・お支払い', () => {
  assert.equal(contractName('set-pro'), '法人向けセット（プロ）'); assert.equal(contractName('hp-bot'), 'HP + Bot Standard'); assert.equal(contractName(null), '未契約');
  const up = setChangeNotes({ plan: 'hp-bot', billing: 'monthly' }, { plan: 'set-lite', billing: 'monthly' }).join('\n');
  assert.match(up, /現在: HP \+ Bot Standard → 変更後: 法人向けセット（ライト）/); assert.match(up, /LARU CALL/); assert.match(up, /日割りで次回の請求/); assert.match(up, /はじめてご契約のときだけ/);
  assert.match(setChangeNotes({ plan: 'set-lite', billing: 'monthly' }, { plan: 'hp', billing: 'monthly' }).join('\n'), /変更と同時に使えなくなります/);
  assert.match(setChangeNotes({ plan: 'set-lite', billing: 'monthly' }, { plan: 'set-lite', billing: 'annual' }).join('\n'), /きょうから新しい 1 年分/);
  assert.match(setChangeNotes({ plan: 'set-lite', billing: 'annual' }, { plan: 'set-pro', billing: 'annual' }).join('\n'), /差額は、日割りにして、きょうお支払い/, '年払いどうし：次の請求は 1 年近く先なので、その日に');
  assert.match(setChangeNotes({ plan: 'set-lite', billing: 'monthly', firstMonth: true }, { plan: 'set-pro', billing: 'monthly' }).join('\n'), /はじめの月は、無料のままです/);
});
test('差額の扱い：月払いどうしは次の請求・年払いはその日・はじめの月（無料）は取らない', () => {
  assert.equal(setProration({ billing: 'monthly' }, 'monthly'), 'next'); assert.equal(setProration({ billing: 'monthly', firstMonth: true }, 'monthly'), 'none'); assert.equal(setProration({ billing: 'monthly', firstMonth: true }, 'annual'), 'now');
  assert.equal(setProration({ billing: 'annual' }, 'annual'), 'now'); assert.equal(setProration({ billing: 'annual' }, 'monthly'), 'now');
  const sec = (d: string) => Date.parse(d) / 1000, item = (interval: string, from: string) => ({ data: [{ price: { recurring: { interval } }, current_period_start: sec(from), current_period_end: sec('2027-03-05T00:00:00Z') }] });
  assert.equal(runningContract(subOf({ items: item('month', '2027-01-05T00:00:00Z') })).firstMonth, true); assert.equal(runningContract(subOf({ items: item('month', '2027-02-05T00:00:00Z') })).firstMonth, false);
  assert.deepEqual([runningContract(subOf({ items: item('year', '2027-01-05T00:00:00Z') })).firstMonth, runningContract(subOf({ items: item('year', '2027-01-05T00:00:00Z') })).billing], [false, 'annual']);
  // 月払いの 1 つずつの契約どうしの変更は、これまでどおり（日割りで次の請求）。年払いが入るときは、セットと同じ（その日に）
  const src = read('lib/hp-account/stripe-company.ts');
  assert.match(src, /const plain = !setById\(plan\) && !setById\(cur\.plan\) && cur\.billing === 'monthly' && billing === 'monthly';/);
  assert.match(src, /const proration = plain \? 'create_prorations' as const/);
});
test('1 つずつの契約の年払い：更新の日まで、小さいプラン・月払いへは替えられない。大きいプランへは、年払いのまま', () => {
  const yearly = { plan: 'hp-bot', billing: 'annual' as const, startsAt: '2027-01-05T00:00:00Z', endsAt: '2028-01-05T00:00:00Z' };
  assert.equal(setChangeBlock(yearly, { plan: 'hp-bot-seo', billing: 'annual' }, NOW), null);
  for (const next of [{ plan: 'hp', billing: 'annual' as const }, { plan: 'hp-bot-seo', billing: 'monthly' as const }]) assert.match(setChangeBlock(yearly, next, NOW)!, /次の更新日（2028年1月5日）から/);
  assert.equal(setChangeBlock(yearly, { plan: 'hp', billing: 'monthly' }, new Date('2028-01-06T00:00:00Z')), null, '更新の日を過ぎたら');
  // プランの変更は、払い方をそのままにする（前は、年払いの会社が、黙って月払いになった）
  const src = read('lib/hp-account/stripe-company.ts'), up = src.slice(src.indexOf('export async function laruUpgrade'), src.indexOf('export async function laruPortal'));
  assert.match(up, /const next = \{ plan: body\.plan, billing: now\.contract\.billing \};/); assert.match(up, /switchPlan\(deps, cid, cur\.row\.stripe_subscription_id, next\.plan, next\.billing, prices\.priceId\)/); assert.doesNotMatch(up, /'monthly'/);
  assert.match(src, /NextResponse\.json\(\{ ok: true, upgraded: true, plan \}\)/, 'ホームは ok を見る');
});
test('1 つずつの契約を替える前に見せる文：年払いに替えると、きょう 1 年分。月払いどうしは、次の請求', () => {
  const last = (x: string[]) => x[x.length - 1];
  assert.equal(last(planChangeNotes('hp', 'hp-bot')), 'サイトは作り直しません。料金の差額は日割りで次回の請求に反映されます。');
  const yearly = planChangeNotes('hp', 'hp', { from: 'monthly', to: 'annual', year: '21,780円・税別19,800円' });
  assert.equal(yearly[0], '現在: HP単体（月払い） → 変更後: HP単体（年払い）');
  assert.equal(last(yearly), 'サイトは作り直しません。お支払いは、きょうから新しい 1 年分（21,780円・税別19,800円）になります。いまの期間の残りは、日割りで差し引きます。年払いは、途中でやめても返金はありません。');
  assert.match(last(planChangeNotes('hp', 'hp-bot', { from: 'monthly', to: 'annual', first: true })), /はじめの月の無料は、ここで終わります。/);
  assert.match(last(planChangeNotes('hp', 'hp-bot', { from: 'annual', to: 'annual' })), /差額は、日割りにして、きょうお支払いいただきます。/);
});

test('別に契約していないか：セットに合う段の名前で聞く。Web・ストアの契約があれば止める。聞けないときも、申し込ませない', async () => {
  let asked: string[] = [];
  const bot = (r: Record<string, string>) => ({ post: async (path: string, b: unknown) => { const q = b as { product: string; store: string }; assert.deepEqual([path, q.store], ['/store/eligibility', 'apple']); asked.push(q.product); const reason = r[q.product] ?? r[q.product.split('.')[0]] ?? 'ok'; return { allowed: reason === 'ok', reason }; } });
  const names = async (set?: SetId) => { asked = []; await apartContracts(bot({}), 'cmp_a', 'u', set); return asked; };
  assert.deepEqual(await names('set-lite'), ['call.entry.monthly', 'bot.starter.monthly', 'seo.lite.monthly']);
  assert.deepEqual(await names('set-standard'), ['call.standard.monthly', 'bot.professional.monthly', 'seo.starter.monthly']);
  assert.deepEqual(await names('set-pro'), ['call.pro.monthly', 'bot.laru_cloud.monthly', 'seo.pro.monthly']);
  assert.deepEqual(await names(), ['call.entry.monthly', 'bot.starter.monthly', 'seo.lite.monthly', 'call.standard.monthly', 'call.pro.monthly'], '画面を開いたとき：別の契約は 1 回ずつ、電話の空きはセットごとに');
  assert.deepEqual(await apartContracts(bot({}), 'cmp_a', 'u'), { ok: true, services: [], closed: [] });
  assert.deepEqual(await apartContracts(bot({ call: 'web_active', seo: 'change_in_store', bot: 'included_in_hp' }), 'cmp_a', 'u'), { ok: true, services: ['call', 'seo'], closed: [] });
  assert.deepEqual(await apartContracts(bot({ call: 'capacity_full' }), 'cmp_a', 'u'), { ok: true, services: [], closed: ['set-lite', 'set-standard', 'set-pro'] });
  assert.deepEqual(await apartContracts(bot({ 'call.pro.monthly': 'capacity_full' }), 'cmp_a', 'u'), { ok: true, services: [], closed: ['set-pro'] }, '大きいセットだけ、空きが足りない');
  assert.deepEqual(await apartContracts(bot({ 'call.pro.monthly': 'capacity_full' }), 'cmp_a', 'u', 'set-standard'), { ok: true, services: [], closed: [] });
  assert.deepEqual(await apartContracts({ post: async () => { throw new Error('down'); } }, 'cmp_a', 'u'), { ok: false }); assert.deepEqual(await apartContracts(null, 'cmp_a', 'u'), { ok: false });
  assert.match(apartText(['call', 'seo']), /^LARU CALL・LARU SEO を、いま別にご契約中です。/);
});
test('申し込んだあとの行き先：電話・チャット・記事の、はじめの設定の画面（「Web の返事 23」の 2 章）。メールにも同じ所', () => {
  assert.deepEqual(SET_START, { call: 'https://larubot.tokyo/call-next/start', chat: 'https://larubot.tokyo/start/bot', seo: 'https://larubot.tokyo/start/seo' });
  const m = setWelcomeMail(setById('set-standard')!, 'monthly', null); for (const u of Object.values(SET_START)) assert.ok(m.text.includes(u), u);
  assert.match(m.text, /はじめの 30 日は、30 件までです/); assert.match(read('components/sets/SetDone.tsx'), /SET_START\.chat[\s\S]*SET_START\.call[\s\S]*SET_START\.seo/);
});

const subOf = (o: Record<string, unknown> = {}) => ({
  id: 'sub_1', status: 'active', customer: 'cus_1', start_date: Date.parse('2027-01-05T00:00:00Z') / 1000,
  metadata: { cid: 'cmp_a', plan: 'set-standard', billing: 'monthly', buyer: '11111111-1111-4111-8111-111111111111' },
  items: { data: [{ id: 'si_1', price: { id: 'p', recurring: { interval: 'month' } }, current_period_end: Date.parse('2027-02-05T00:00:00Z') / 1000 }] }, ...o,
}) as unknown as Stripe.Subscription;
test('契約の写し：控えは「HP + Bot + SEO」＋セットの印。larubot へは、セットの名前で知らせる。1 つずつの契約に替えると、印は消える', async () => {
  const t: Record<string, Array<Record<string, unknown>>> = { laruhp_company_plans: [{ cid: 'cmp_a', plan: 'hp', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', features: { ai: true, note: 'keep' } }], sites: [] };
  const sent: Array<Record<string, unknown>> = [], deps = { db: memDb(t), larubot: { entitlement: async (u: Record<string, unknown>) => { sent.push(u); return {}; } } } as unknown as Parameters<typeof applyCompanySubscription>[0];
  assert.deepEqual(await applyCompanySubscription(deps, subOf(), '2027-01-05T00:00:01Z'), { ok: true, state: 'active', sent: true });
  const row = t.laruhp_company_plans[0];
  assert.deepEqual([row.plan, row.features, row.billing_source], ['hp-bot-seo', { ai: true, note: 'keep', set: 'set-standard' }, 'stripe']); assert.equal(setLabel(setOfPlan(row)!), '法人向けセット（スタンダード）');
  assert.deepEqual([sent[0].plan, sent[0].state], ['set-standard', 'active']);
  await applyCompanySubscription(deps, subOf({ metadata: { cid: 'cmp_a', plan: 'hp-bot', billing: 'monthly' } }), '2027-08-05T00:00:01Z');
  assert.deepEqual([row.plan, row.features], ['hp-bot', { ai: true, note: 'keep' }]); assert.equal(sent[1].plan, 'hp-bot');
  await applyCompanySubscription(deps, subOf({ status: 'canceled' }), '2027-09-05T00:00:01Z');
  assert.deepEqual([row.subscription_status, sent[2].state, sent[2].plan], ['canceled', 'cancelled', undefined]);
});

test('申し込みのメール：申し込んだ人へ、中身と次にすること。運営へも 1 通。同じ契約には重ねて送らない', async () => {
  const t = { laruhp_company_plans: [{ cid: 'cmp_a', billing_sub: 'u1' }], profiles: [{ id: 'u1', email: 'buyer@example.com' }] }, box: Array<[string, string, string]> = [];
  const db = (memDb(t)) as unknown as Parameters<typeof sendSetMails>[0], send = async (to: string, m: { subject: string }, key: string) => { box.push([to, m.subject, key]); return true; };
  assert.equal(await sendSetMails(db, subOf(), send), 2);
  assert.deepEqual(box, [['buyer@example.com', '【LARU】法人向けセット（スタンダード）のお申し込みを受け付けました', 'laru-set-welcome-sub_1'], ['info@laruvisona.jp', '【LARU】セットの申し込み：スタンダード（月払い）', 'laru-set-notice-sub_1']]);
  assert.equal(await sendSetMails(db, subOf({ metadata: { cid: 'cmp_a', plan: 'hp-bot' } }), send), 0, 'LARU HP のプランでは送らない'); assert.equal(box.length, 2);
  const m = setWelcomeMail(std, 'monthly', Date.parse('2027-02-05T00:00:00Z') / 1000);
  for (const w of ['はじめの月は無料・そのあと 月 44,000円（税込）', '最低 6 か月', '2027年2月5日', '1,100円・税込', 'LARU CALL Standard', 'https://larubot.tokyo/start/bot']) assert.ok(m.text.includes(w), w);
  assert.match(setWelcomeMail(pro, 'annual', null).text, new RegExp(`年払い ${shown(850_000).toLocaleString('ja-JP')}円`)); assert.match(setNoticeMail(std, 'annual', { cid: 'cmp_a', email: 'a@example.com' }).text, /cmp_a/);
});

test('申し込みの画面：額・約束は、案内のページと同じ元から。初月無料は月払いだけ', () => {
  const o = read('components/sets/SetOrder.tsx');
  assert.match(o, /setAmount\(s, billing\)/); assert.match(o, /TERMS\.minimumMonths/); assert.match(o, /annual \? shownYen\(amount\) : '0'/);
  assert.match(o, /if \(!agree\)/, '利用規約への同意が無いと進まない'); assert.match(o, /https:\/\/laruhp\.com\/terms/); assert.match(o, /https:\/\/larubot\.tokyo\/terms/);
  const c = read('lib/hp-account/stripe-company.ts');
  assert.match(c, /success_url: choice\.set \? `\$\{origin\}\/laruHP\/set\?done=1`/); assert.match(c, /default_tax_rates/); assert.match(c, /apartContracts\(deps\.larubot, cid, ctx\.user\.id, choice\.set\.id\)/);
});
