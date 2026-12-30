import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETS, SETS_LIVE, SET_ROWS, SET_TERMS, annualOf, askText, savingOf } from '../lib/set-plans.ts';
import { taxed } from '../lib/consumption-tax.ts';
import { MONTHLY } from '../lib/laruhp-facts.ts';
import { APP_SERVICES } from '../lib/laru-app.ts';

/* 法人向けのセット（2026-12-30）。値段はオーナーの決定。中身は、公開している各サービスの料金と同じ */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('値段：オーナーが決めた額（税込 15,950／44,000／93,500）。年払いは 10 か月分', () => {
  assert.deepEqual(SETS.map((s) => [s.name, taxed(s.monthly)]), [['ライト', 15950], ['スタンダード', 44000], ['プロ', 93500]]);
  assert.deepEqual(SETS.map((s) => taxed(annualOf(s))), [159500, 440000, 935000]);
  assert.deepEqual(SETS.map((s) => s.main ?? false), [false, true, false], '大きく見せるのは 1 つだけ');
});

test('お得な額：別々に契約したときの、いちばん安い合計との差。税込どうしで比べる', () => {
  assert.deepEqual(SETS.map((s) => s.singles), [17358, 52558, 109258]);
  assert.deepEqual(SETS.map(savingOf), [1408, 8558, 15758]);
  assert.equal(SETS[0].singles, taxed(MONTHLY.hpBotSeo) + taxed(5980), 'ライトは「HP + Bot + SEO」のほうが、4 つ別々より安いので、そちらと比べる');
  for (const s of SETS) assert.ok(savingOf(s) > 0, s.name);
});

test('中身：どのセットも 4 つのサービスが 1 つずつ。回数・人数は、くらべる表とアプリの料金の表とも同じ', () => {
  for (const s of SETS) assert.deepEqual(s.items.map((x) => x.service), ['call', 'chat', 'hp', 'seo'], s.name);
  const plan = (id: string) => APP_SERVICES.flatMap((x) => x.plans).find((p) => p.id === id)!.what;
  const cell = (label: string) => SET_ROWS.flatMap((g) => g.rows).find((r) => r.label === label)!.values;
  const num = (t: string | boolean) => Number(String(t).replace(/[^\d]/g, ''));
  assert.deepEqual(cell('月に受けられる電話').map(num), ['call_entry', 'call_standard', 'call_pro'].map((id) => Number(/受付 (\d+) 件/.exec(plan(id))![1])));
  assert.deepEqual(cell('同時に受けられる数').map(num), ['call_entry', 'call_standard', 'call_pro'].map((id) => Number(/同時 (\d) 通話/.exec(plan(id))![1])));
  assert.deepEqual(cell('AI の返事').map(num), ['bot_starter', 'bot_professional', 'bot_laru_cloud'].map((id) => Number(/月 ([\d,]+) 回/.exec(plan(id))![1].replace(',', ''))));
  assert.deepEqual(cell('AI が書く記事').map(num), ['seo_lite', 'seo_starter', 'seo_pro'].map((id) => Number(/月 (\d+) 記事/.exec(plan(id))![1])));
  SETS.forEach((s, i) => {
    assert.match(s.items[0].what, new RegExp(`月 ${num(cell('月に受けられる電話')[i])} 件まで`)); assert.match(s.items[1].what, new RegExp(`月 ${num(cell('AI の返事')[i]).toLocaleString('ja-JP')} 回まで`)); assert.match(s.items[3].what, new RegExp(`月 ${num(cell('AI が書く記事')[i])} 本`));
    // 「1 日に何件くらい」は、月の件数を営業日（21 日）で割った目安
    assert.equal(Math.round(num(cell('月に受けられる電話')[i]) / 21), Number(/1 日に (\d+) 件くらい/.exec(s.items[0].what)![1]));
  });
});

test('公開の前：ページは 404・検索に出さない・案内のリンクとサイトマップにも出さない', () => {
  const page = read('app/sets/page.tsx');
  assert.match(page, /const OPEN = SETS_LIVE \|\| process\.env\.LARUHP_SETS_PREVIEW === '1';/); assert.match(page, /if \(!OPEN\) notFound\(\);/);
  assert.match(page, /metadata: Metadata = OPEN \? \{[\s\S]*\} : \{ title: 'ページが見つかりません \| 株式会社LaruVisona', robots: \{ index: false, follow: false \} \};/, '公開の前は、題と説明にも、中身を出さない');
  if (!SETS_LIVE) for (const f of ['app/sitemap.ts', 'components/company/CompanyFooter.tsx', 'app/laruHP/plans/page.tsx', 'app/services/page.tsx', 'app/laruHP/page.tsx', 'app/page.tsx', 'components/immersive/CompanyExperience.tsx']) {
    const s = read(f);
    assert.ok(!/['"`]\/sets|laruvisona\.jp\/sets/.test(s) || /SETS_LIVE/.test(s), `${f}：公開の前に、セットの案内へのリンクが出る`);
  }
  // 金額は、ページに直に書かない（lib/set-plans.ts と lib/consumption-tax.ts から）
  assert.doesNotMatch(page.replace(/\/\*[\s\S]*?\*\//g, ''), /\d{1,3},\d{3}円|¥\d/);
});

test('相談の文：選んだセットの名前・値段・中身だけ。500 字まで', () => {
  const t = askText(SETS[1]);
  assert.ok(t.startsWith('【法人向けセットの相談】スタンダード（月 44,000円・税込）'), t);
  for (const x of SETS[1].items) assert.ok(t.includes(x.name));
  for (const s of SETS) assert.ok(Array.from(askText(s)).length <= 500);
  assert.match(read('components/sets/SetAsk.tsx'), /href="#ask"/, 'JavaScript が無くても、フォームへ移れる');
  assert.ok(SET_TERMS.some((x) => /1,100円/.test(x.d)) && SET_TERMS.some((x) => /88円/.test(x.d)));
});
