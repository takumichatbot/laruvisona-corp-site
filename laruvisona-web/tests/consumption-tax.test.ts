import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { beforeTax, offerPrice, perMonthText, priceIn, priceNote, priceText, shown, shownWord, shownYen, taxed, WEB_TAX } from '../lib/consumption-tax.ts';
import { forgetTaxRate, TAX_MARK, webTaxRate } from '../lib/hp-account/stripe-tax.ts';
import { watchPrices } from '../lib/price-watch.ts';
import { ANNUAL_TOTAL, FAQ, MONTHLY, TERMS } from '../lib/laruhp-facts.ts';
import { FAQ_PAGES } from '../lib/laruhp-faq.ts';
import { SHOWN_AMOUNT } from '../lib/price-integrity.ts';

/* 消費税（2026-12-28）：Web のお申し込みに 10% を足す。請求と画面を、同じ 1 つの切り替え（WEB_TAX）で動かす */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('税込の額：どのプランも、税別の 1.1 倍ちょうど', () => {
  assert.deepEqual(Object.values(MONTHLY).map(taxed), [2178, 3278, 5478, 10780, 21780]);
  assert.deepEqual(Object.values(ANNUAL_TOTAL).map(taxed), [21780, 32780, 54780, 107800, 217800]);
  assert.equal(taxed(2483), 2731, '1 円に満たない分は切り捨て');
});

test('値段の書き方（2026-12-30）：税込を先に大きく、税別を小さく添える。足さないときは、税別と書く', () => {
  assert.equal(priceText(1980, true), '2,178円（税別1,980円）');
  assert.equal(priceText(1980, false), '1,980円（税別）');
  // かっこの中では、かっこを重ねない
  assert.deepEqual([priceIn(1980, true), priceIn(1980, false)], ['2,178円・税別1,980円', '1,980円・税別']);
  assert.deepEqual([priceNote(9900, '7ヶ月目から自由', true), priceNote(9900, '7ヶ月目から自由', false)], ['10,890円（税別9,900円・7ヶ月目から自由）', '9,900円（税別・7ヶ月目から自由）']);
  assert.equal(perMonthText(9800, true), '¥10,780/月（税別¥9,800）');
  assert.equal(perMonthText(9800, false), '¥9,800/月（税別）');
  assert.deepEqual([shown(4980, true), shownYen(4980, true), shownWord(true), beforeTax(4980, true)], [5478, '5,478', '税込', '税別 4,980円']);
  assert.deepEqual([shown(4980, false), shownYen(4980, false), shownWord(false), beforeTax(4980, false)], [4980, '4,980', '税別', '']);
  assert.deepEqual([offerPrice(1980, true), offerPrice(1980, false)], ['2178', '1980']);
});

type Rate = { id: string; percentage: number; inclusive: boolean; active: boolean; metadata: Record<string, string> };
function world(rates: Rate[] = []) {
  const calls: { op: string; params: unknown; opt?: unknown }[] = [];
  return {
    calls,
    api: { taxRates: {
      list: async (params: unknown) => { calls.push({ op: 'list', params }); return { data: rates }; },
      create: async (params: Record<string, unknown>, opt: unknown) => { calls.push({ op: 'create', params, opt }); const r = { id: 'txr_new', active: true, ...params } as unknown as Rate; rates.push(r); return r; },
    } } as unknown as Parameters<typeof webTaxRate>[0],
  };
}

test('税率：足さない設定なら Stripe に聞かない。無ければ 1 つだけ作り、あとは同じものを使う', async () => {
  forgetTaxRate();
  const off = world();
  assert.equal(await webTaxRate(off.api, false), null);
  assert.equal(off.calls.length, 0);

  const w = world([
    // 別の用途の税率（内税・印が無い・8%）は、使わない
    { id: 'txr_incl', percentage: 10, inclusive: true, active: true, metadata: { laru: TAX_MARK } },
    { id: 'txr_other', percentage: 10, inclusive: false, active: true, metadata: {} },
    { id: 'txr_8', percentage: 8, inclusive: false, active: true, metadata: { laru: TAX_MARK } },
  ]);
  assert.equal(await webTaxRate(w.api, true, 0), 'txr_new');
  assert.deepEqual(w.calls[1].params, { display_name: '消費税', percentage: 10, inclusive: false, country: 'JP', tax_type: 'jct', metadata: { laru: TAX_MARK } });
  assert.deepEqual(w.calls[1].opt, { idempotencyKey: `${TAX_MARK}-10` }, '同時に 2 回作っても、1 つになる');
  assert.equal(await webTaxRate(w.api, true, 1000), 'txr_new');
  assert.equal(w.calls.length, 2, '1 時間は、聞き直さない');
  assert.equal(await webTaxRate(w.api, true, 61 * 60_000), 'txr_new');
  assert.deepEqual(w.calls.map((c) => c.op), ['list', 'create', 'list'], '聞き直しても、2 つ目は作らない');
});

test('税率が用意できないときは、税を付けずに売らない（どちらの申し込みの口も）', async () => {
  forgetTaxRate();
  await assert.rejects(webTaxRate({ taxRates: { list: async () => { throw new Error('down'); }, create: async () => { throw new Error('no'); } } } as unknown as Parameters<typeof webTaxRate>[0], true));
  for (const p of ['lib/hp-account/stripe-company.ts', 'app/api/stripe/checkout/route.ts']) {
    const s = read(p), rate = s.indexOf('taxRate = await webTaxRate(stripe)'), create = s.indexOf('checkout.sessions.create(');
    assert.ok(rate > 0 && create > rate, `${p}：申し込みの画面を作る前に、税率を用意する`);
    assert.match(s.slice(rate, create), /503/, p);
    assert.match(s, /\.\.\.\(taxRate \? \{ default_tax_rates: \[taxRate\] \} : \{\}\)/, `${p}：契約に付ける（更新のたびに足される）`);
  }
});

test('見張り：税率を用意できない（鍵に権限が無い）ときは、運営へ知らせる。通信の失敗は「分からない」', async () => {
  const good = (id: string) => { const [, plan, billing] = id.match(/^price_(.+)_(monthly|annual)$/)!; return { unit_amount: SHOWN_AMOUNT[plan][billing as 'monthly' | 'annual'], currency: 'jpy', active: true, livemode: true, recurring: { interval: billing === 'annual' ? 'year' : 'month' } }; };
  const run = (tax?: () => Promise<string | null>) => watchPrices((p, b) => `price_${p}_${b}`, 'cp', { price: async (id) => good(id), coupon: async () => ({ percent_off: 100, duration: 'once', valid: true }), tax });
  assert.equal((await run(async () => 'txr_1')).prices, 'ok');
  assert.deepEqual((await run(async () => { throw Object.assign(new Error('x'), { statusCode: 403 }); })).wrong, ['消費税：税率を用意できない']);
  assert.equal((await run(async () => { throw new Error('ETIMEDOUT'); })).prices, 'unknown');
  assert.match(read('app/api/cron/config-check/route.ts'), /tax: \(\) => webTaxRate\(stripe\)/);
});

test('画面と請求の言うことが同じ：LARU HP の値段には、必ず税の説明が付く', () => {
  const words = JSON.stringify([FAQ, FAQ_PAGES, TERMS]);
  if (WEB_TAX) {
    assert.match(words, /2,178円（税別1,980円）/);
    assert.match(words, /21,780円（税別19,800円）/);
    assert.match(words, /本当に月額2,178円だけですか/);
    assert.match(TERMS.taxNote, /税込/);
    assert.doesNotMatch(words, /表示はすべて税別|別途申し受け|円（税込\d/, '税別を先に書く、前の形が残っている');
  } else assert.match(words, /税別/);
  // かっこの中に、かっこの付いた値段を重ねない
  for (const f of ['lib/laruhp-faq.ts', 'lib/laruhp-facts.ts', 'app/lp-next/page.tsx', 'app/laruHP/terms/page.tsx', 'app/laruHP/auth/signup/SignupClient.tsx']) assert.doesNotMatch(read(f), /（[^（）\n]*\{priceText\(/, f);
  // 値段を出す画面に、手書きの値段・税の無い値段を残さない
  const files = execSync(`grep -rlE "import .*\\b(MONTHLY|PLANS|ANNUAL)\\b.*from '(@/lib/laruhp-facts|\\./facts)'" app/laruHP app/trouble app/lp-next lib --include=*.ts --include=*.tsx`, { cwd: new URL('..', import.meta.url) }).toString().trim().split('\n')
    // 運営の画面・報酬の計算（税別で数える）・見張りは、値段の案内ではない
    .filter((f) => !/\/admin\/|guide\/partner|^lib\/(?:price-integrity|stripe|larubot-seo)/.test(f));
  assert.ok(files.length > 12, String(files.length));
  for (const f of files) {
    const s = read(f).replace(/placeholder="[^"]*"/g, '');   // お客さまの料金表の、書き方の例は別
    assert.doesNotMatch(s, /円（税別）|円・税別|（税別）<|¥(?:2,980|4,980|9,800|19,800)\b/, f);
    assert.match(s, /consumption-tax|TERMS\.taxNote|AI_REPLIES|priceText/, `${f}：値段に、税の説明が付いていない`);
    // 大きな数字は、税込（shownYen）。税別の額を、そのまま大きく出さない
    for (const m of s.matchAll(/(.{0,24})\{[^{}]*\b(?:monthly|price|annualTotal|MONTHLY\.\w+|ANNUAL_TOTAL\.\w+|P\[c\.key\]|price\[c\.key\])\)?\.toLocaleString\(/g)) assert.match(m[1], /税別 ¥\$?$/, `${f}：税別の額が、税込より先に出ている（${m[0]}）`);
  }
});

test('終わった期間の札・実際とちがう割引を、書かない', () => {
  for (const f of ['app/laruHP/plans/page.tsx', 'app/laruHP/builder/page.tsx', 'app/laruHP/dashboard/DashboardClient.tsx']) {
    const s = read(f);
    assert.doesNotMatch(s, /半年間限定/, `${f}：6 月から出したままだった`);
    assert.doesNotMatch(s, />20%オフ</, `${f}：年払いは 10 か月分（2 か月分の割引）`);
  }
});

test('解約の案内：次の更新日の前日までに手続きすれば、更新日からのお支払いは無い', () => {
  const words = JSON.stringify([FAQ, FAQ_PAGES]);
  assert.doesNotMatch(words, /翌月末までに/);
  assert.equal(words.split('次の更新日（毎月のお支払い日）の前日まで').length - 1, 2);
});
