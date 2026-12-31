import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_REPLY_NOTE, EXTRAS, FREE_BOT_NOTE, ITEMS, NUMBER_FEE, OPTIONS, PLANS, SALES_CALL_NOTE, SERVICE_ORDER, WEB_FORM_NOTE, googleReason, itemByStoreId, numberFeeNote, payWhere, renewalText, sameSlot, taxIncluded, type OptionDef } from '../mobile/src/billing-catalog.ts';
import { NUMBER_FEE as SERVER_FEE } from '../lib/store/catalog.ts';
import { AI_REPLIES_PER_MONTH } from '../lib/laruhp-facts.ts';

// アプリ内課金の商品の一覧（アプリ側）。ID は HP のサーバー（lib/store/catalog.ts）・ストアに作った商品と同じ形
test('営業電話（AI）の 3 段：ID はサーバー・larubot と同じ形。フォローコールと同じ「発信」のまとまり', () => {
  const ids = ['sales_call_lite', 'sales_call', 'sales_call_pro'];
  const tiers = ids.map((id) => OPTIONS.find((o) => o.option === id));
  assert.deepEqual(tiers.map((o) => o?.apple), ids.map((id) => `jp.laruvisona.laru.call_option.${id}.monthly`));
  assert.deepEqual(tiers.map((o) => o?.google), ids.map((id) => `call_option_${id}`));
  assert.deepEqual(tiers.map((o) => o?.name), ['営業電話（AI）Lite', '営業電話（AI）Standard', '営業電話（AI）Pro']);
  // 分数・本数は larubot の 23 回目の返事の 5-1 のとおり。アプリのご契約は、期間の分数で止まる（超えた分の請求は無い）
  assert.deepEqual(tiers.map((o) => [/1 日 (\d+) 本/.exec(o!.rule)?.[1], /期間ごとに (\d+) 分まで/.exec(o!.rule)?.[1]]), [['20', '100'], ['40', '250'], ['80', '600']]);
  for (const o of tiers) assert.doesNotMatch(o!.rule, /円/, 'アプリの中では、超えた分の値段（Web の決まり）を出さない');
  // 文は larubot の 24 回目の返事の 4 章（Web のプランの画面と同じ言葉）。真ん中の段に「おすすめ」
  assert.deepEqual(tiers.map((o) => o?.lead), ['まず試したい・かける先が少ない会社に', '毎日こつこつ、新しいお客様へご案内したい会社に', '営業の電話を、毎日たくさんかけたい会社に']);
  assert.equal(tiers[1]?.rule, '期間ごとに 250 分まで（次の期間から、またおかけできます）。新しいご案内は 1 日 40 本まで。');
  assert.deepEqual(tiers.map((o) => o?.recommend === true), [false, true, false]);
  assert.equal(SALES_CALL_NOTE.strong, '個人の方への勧誘には使えません。');
  assert.equal(SALES_CALL_NOTE.link.url, 'https://larubot.tokyo/terms#followcall', '営業電話（AI）も、利用規約 第5条の2');
  const outbound = OPTIONS.filter((o) => o.group === 'outbound').map((o) => o.option);
  assert.deepEqual(outbound, ['followcall', 'sales_call_lite', 'sales_call', 'sales_call_pro'], '下から順（ストアのグループの並びと同じ）');
  assert.equal(itemByStoreId('call_option_sales_call_pro'), tiers[2]);
  assert.equal(itemByStoreId('jp.laruvisona.laru.call_option.sales_call.monthly'), tiers[1]);
});

test('同時に 1 つしか持てない間柄：同じサービスのプランどうし・発信のオプションどうしだけ', () => {
  const byId = (id: string) => { const d = itemByStoreId(id); assert.ok(d, id); return d; };
  const follow = byId('call_option_followcall');
  const pro = byId('call_option_sales_call_pro');
  const smart = byId('call_option_smart_transfer');
  assert.equal(sameSlot(follow, pro), true);
  assert.equal(sameSlot(pro, follow), true);
  assert.equal(sameSlot(pro, pro), false, '自分自身とは比べない');
  assert.equal(sameSlot(smart, pro), false, 'Smart Transfer・AI Team は、発信と別に足せる');
  assert.equal(sameSlot(smart, byId('call_option_ai_team')), false);
  assert.equal(sameSlot(byId('call_entry'), byId('call_pro')), true, '同じサービスのプランどうし');
  assert.equal(sameSlot(byId('call_entry'), byId('bot_starter')), false);
  assert.equal(sameSlot(byId('call_entry'), follow), false, 'プランとオプションは別');
  assert.equal(sameSlot(byId('call_extra_10'), byId('call_extra_50')), false, '追加の件数（1 回の購入）は、いくつでも');
  // ID が重ならない
  assert.equal(new Set(ITEMS.map((d) => d.apple)).size, ITEMS.length);
  assert.equal(new Set(ITEMS.map((d) => d.google)).size, ITEMS.length);
  const options: OptionDef[] = OPTIONS;
  assert.ok(options.every((o) => o.rule && o.lead));
});

test('値段の横の「税込」：日本のストアのときだけ（iPhone は通貨の名前が来ないので、¥ で見る）', () => {
  assert.equal(taxIncluded({ displayPrice: '¥2,180' }), true); assert.equal(taxIncluded({ displayPrice: '￥2,180', currency: 'JPY' }), true);
  assert.equal(taxIncluded({ displayPrice: '$14.99' }), false); assert.equal(taxIncluded({ displayPrice: '¥98.00', currency: 'CNY' }), false); assert.equal(taxIncluded(undefined), false);
});

test('LARU CALL の番号の用意代：サーバーの表と同じ ID。追加の件数の一覧には並べない（かかる会社にだけ、プランの画面が出す）', () => {
  assert.deepEqual([NUMBER_FEE.apple, NUMBER_FEE.google, NUMBER_FEE.calls], [SERVER_FEE.appleProductId, SERVER_FEE.googleProductId, SERVER_FEE.calls]);
  assert.ok(!EXTRAS.includes(NUMBER_FEE)); assert.equal(itemByStoreId('call_number_setup'), NUMBER_FEE); assert.equal(itemByStoreId('jp.laruvisona.laru.call.number_setup'), NUMBER_FEE);
  assert.equal(sameSlot(NUMBER_FEE, itemByStoreId('call_entry')!), false, 'プランとは別の、1 回だけの購入');
  // 申し込む前に、値段・1 回だけ・いつ払うかを知らせる（値段はストアから。ここには書かない）
  assert.match(numberFeeNote('¥1,100（税込）'), /番号の用意代 ¥1,100（税込）がかかります。/);
  assert.match(numberFeeNote('¥1,100'), /お申し込みのときに 1 回だけ、月額のほかに、番号の用意代 ¥1,100 がかかります。.*プランのお申し込みのすぐあとに、この画面でお支払いいただきます。/);
  // 解約して 7 日たつと番号を手放すので、そのあとの申し込みでは、もう 1 回かかる（larubot の「Web の返事 09」の 1 章。Web と同じ）
  assert.match(numberFeeNote('¥1,100'), /解約から 7 日を過ぎると番号を手放すため、そのあともう一度お申し込みになるときは、またかかります。$/);
  assert.match(NUMBER_FEE.rule ?? '', /ふつうは数分/);
  assert.doesNotMatch(`${NUMBER_FEE.lead}${NUMBER_FEE.rule}`, /円|¥|1,?100/);
});

test('定期購入のこれから：止めた・次の更新で替わる・次の更新日を、1 行で言い分ける（分からないときは、今の期間の終わりだけ）', () => {
  const end = '2027-01-22T03:00:00Z';
  const lite = itemByStoreId('hp_lite')!;
  assert.equal(renewalText({ end, on: true, next: null }), '次の更新日 2027年1月22日');
  assert.equal(renewalText({ end, on: false, next: null }), '2027年1月22日で終わります（自動更新はオフ）');
  assert.equal(renewalText({ end, on: false, next: null }, true), '2027年1月22日で終わります');
  assert.equal(renewalText({ end, on: true, next: lite }), '2027年1月22日の更新から「Lite」に変わります');
  assert.equal(renewalText({ end, on: false, next: lite }), '2027年1月22日で終わります（自動更新はオフ）', '止めたあとは、次のプランを言わない');
  assert.equal(renewalText({ end, on: null, next: null }), '2027年1月22日まで', '更新するかが分からないとき（古い答え）に、終わるとは言わない');
  assert.equal(renewalText({ end: null, on: true, next: null }), '');
  assert.equal(renewalText({ end: 'x', on: true, next: null }), '');
  assert.equal(renewalText(null), '');
  assert.deepEqual(SERVICE_ORDER, ['call', 'bot', 'hp', 'seo'], '並びは、下のタブ（電話・チャット・HP・SEO）と同じ');
});

test('お支払いが確かめられないとき：その会社の契約の窓口だけを書く（ほかのストアの名前は出さない）', () => {
  assert.match(payWhere('app_store'), /App Store/);
  assert.match(payWhere('google_play'), /Google Play/);
  assert.match(payWhere('stripe'), /会社の管理者の方が、Web の管理画面の「ご契約」/);
  for (const s of ['app_store', 'stripe', 'manual', null, undefined]) assert.doesNotMatch(payWhere(s), /Google|Android/, String(s));
  for (const s of ['google_play', 'stripe', 'manual', null]) assert.doesNotMatch(payWhere(s), /App Store|iPhone/, String(s));
});

test('Google Play がうまくいかなかったわけ：応答の番号を、使う人に分かる文にする（番号は出さない）', () => {
  // 番号は Play Billing の BillingResponseCode。12・2・-1・-3 は通信、3 はお支払いが使えない、4 は商品が無い
  for (const code of ['purchase_failed_12', 'launch_failed_2', 'billing_unavailable_-1', 'query_failed_-3']) assert.match(googleReason(code) ?? '', /Google Play につながりませんでした。電波の良い所で/, code);
  assert.match(googleReason('billing_unavailable_3') ?? '', /Google Play のお支払いを使えません。Google Play ストアを開いて/);
  assert.equal(googleReason('purchase_failed_4'), 'この商品は、いま購入できません。');
  for (const code of ['purchase_failed_5', 'purchase_failed_6', 'purchase_failed_8', 'launch_failed_-2', 'products_failed_99']) assert.match(googleReason(code) ?? '', /時間をおいて、もう一度/, code);
  for (const code of ['purchase_failed_12', 'purchase_failed_3', 'purchase_failed_6']) assert.doesNotMatch(googleReason(code) ?? '', /\d/, '番号は出さない');
  // 番号の無いもの：プラグインの文をそのまま使う（準備ができていない・ほかの購入の途中・iPhone の断り）
  for (const code of ['invalid_request', 'busy', 'product_not_found', 'network', 'store', undefined, null, '']) assert.equal(googleReason(code), null, String(code));
});

test('チャットの AI の返事の月の回数：買う前に、プランのカードで分かる（larubot の「Web の返事 06」の 1 章）', () => {
  const rule = (service: string, plan: string) => PLANS.find((d) => d.service === service && d.plan === plan)?.rule;
  assert.deepEqual(['starter', 'professional', 'laru_cloud'].map((p) => rule('bot', p)), ['AI の返事は、1 か月 500 回まで。', 'AI の返事は、1 か月 3,000 回まで。', 'AI の返事は、1 か月 8,000 回まで。']);
  assert.equal(rule('hp', 'lite'), 'チャットの AI の返事は、1 か月 200 回まで。');
  for (const p of ['hp-bot', 'hp-bot-seo']) assert.equal(rule('hp', p), 'チャットの AI の返事は、1 か月 500 回まで。', 'HP + Bot に付くのは Starter と同じもの');
  assert.equal(rule('hp', 'agency'), 'チャットの AI の返事は、1 か月 2,000 回まで（全部のサイトの合計）。クライアントごとに会社を分けて、チャット・記事・担当者を別々にできます。', '「Web の返事 09」の 2 章・「10」の 2 章');
  assert.deepEqual([200, 500, 500, 2000], [AI_REPLIES_PER_MONTH.lite, AI_REPLIES_PER_MONTH.hpBot, AI_REPLIES_PER_MONTH.hpBotSeo, AI_REPLIES_PER_MONTH.agency], '料金ページと同じ数字');
  assert.equal(rule('hp', 'hp'), undefined, 'チャットの付かないプランには書かない');
  for (const d of PLANS.filter((x) => x.service === 'seo' || x.service === 'call')) assert.equal(d.rule, undefined);
  assert.equal(FREE_BOT_NOTE, '（AI の返事は 1 か月 100 回まで）', '無料プランの分も、いまの契約の行で分かる');
  assert.match(AI_REPLY_NOTE, /翌月 1 日まで AI の返事を休みます。お問い合わせはそのまま届き/, '達したあとに起きることも書く');
  for (const x of ['無料プランでは 1 つ', '1 か月 50 件まで', '50 個まで', '受付の数に上限はありません', '「by LARU」を消す', '自動のお返事の文を直す']) assert.ok(WEB_FORM_NOTE.includes(x), `Web フォームの、無料と有料のちがい（「Web の返事 14」の 2 章）：${x}`);
});
