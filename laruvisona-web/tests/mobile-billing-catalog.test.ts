import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, OPTIONS, SALES_CALL_NOTE, itemByStoreId, sameSlot, type OptionDef } from '../mobile/src/billing-catalog.ts';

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
