import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEV_PRICES, incl, priced, yen } from '../lib/dev-prices';
import { ESTIMATE_BUTTON, ESTIMATE_NOTE, KINDS, SIZES, estimate, inquiryText, startAnswers, type Answers, type Kind } from '../lib/dev-estimate';

/*
  /services の見積もりの試算（2026-12-23。larubot.tokyo 側の「Web のお願い 01」の 1）。
  金額は、ページに書いてある料金だけから出す。連絡先は聞かない。
  2026-12-24（オーナーの決定）：料金を全体に 2 割ほど下げ、大きさで金額を足す決まりを入れた。
*/
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pick = (kind: Kind, more: Partial<Answers> = {}): Answers => ({ ...startAnswers(kind), ...more });

test('料金の表：表の額は税別。ページには、税込を大きく・税別を小さく。一覧と試算は、同じ表から出す', () => {
  assert.deepEqual(DEV_PRICES, {
    audit: { no: '01', title: 'AIシステム 安全点検', from: 120000 },
    repair: { no: '02', title: 'サイト・システムの修理', from: 40000, investigate: 25000 },
    homepage: { no: '03', title: 'ホームページ制作・改修', from: 250000, pages: 5, perPage: 50000 },
    system: { no: '04', title: '業務の仕組みづくり', from: 400000, screens: 2, perScreen: 200000 },
    webservice: { no: '05', title: 'Webサービスの開発', from: 1200000, firstScreen: 200000, screens: 6, perScreen: 200000 },
    care: { no: '06', title: '保守・運用', monthly: 25000 },
  });
  // 大きさで足す金額は、もとの金額を割ったもの（一覧の金額と、足し算の金額がずれない）
  assert.equal(DEV_PRICES.homepage.perPage * DEV_PRICES.homepage.pages, DEV_PRICES.homepage.from);
  assert.equal(DEV_PRICES.system.perScreen * DEV_PRICES.system.screens, DEV_PRICES.system.from);
  assert.equal(DEV_PRICES.webservice.perScreen * DEV_PRICES.webservice.screens, DEV_PRICES.webservice.from);
  assert.equal(DEV_PRICES.webservice.firstScreen, DEV_PRICES.webservice.perScreen, 'まずは 1 画面の金額と、足す 1 画面の金額は同じ');
  assert.equal(DEV_PRICES.system.perScreen, DEV_PRICES.webservice.perScreen, '画面 1 つの金額は、仕組みづくりと Webサービスで同じ');
  assert.equal(yen(1200000), '¥1,200,000');
  assert.equal(incl(250000), '¥275,000');
  assert.deepEqual(priced(250000), { price: '¥275,000〜', before: '税別 ¥250,000〜' });
  assert.deepEqual(priced(25000, '〜', '月額 '), { price: '月額 ¥27,500〜', before: '税別 ¥25,000〜' });
  assert.deepEqual(priced(25000, ''), { price: '¥27,500', before: '税別 ¥25,000' });
  // 一覧（SERVICES）に、金額を直に書いていない（表を直せば、一覧・構造化データ・試算が一緒に変わる）
  const page = read('app/services/page.tsx');
  const block = page.slice(page.indexOf('const SERVICES'), page.indexOf('// 用途ごとの専用ページ'));
  assert.ok(block.length > 500 && !/¥\s?\d/.test(block), '料金の一覧に、金額が直に書いてある');
  for (const part of ['...priced(P.audit.from),', 'note: `原因調査のみは ${incl(P.repair.investigate)}（修理に進む場合は調査費を差し引きます）`',
    'note: `${P.homepage.pages}ページ程度／公開作業まで。既存サイトの改修は内容によりこれ以下でも承ります`', '...priced(P.system.from),',
    'note: `まずは1画面・2週間 ${incl(P.webservice.firstScreen)}〜 から。既存サイトへの決済追加のみなら、これより小さく収まることもあります`', "...priced(P.care.monthly, '〜', '月額 '),",
    // 大きさで金額がどう変わるか（試算が足す金額と同じことを、一覧にも書く）
    "size: '直す所 1か所ごとの金額です'", 'size: `${P.homepage.pages + 1}ページ目からは、1ページ ${incl(P.homepage.perPage)}〜`',
    'size: `${P.system.screens}画面まで。\\n${P.system.screens + 1}画面目からは、1画面 ${incl(P.system.perScreen)}〜`',
    'size: `${P.webservice.screens}画面まで。\\n${P.webservice.screens + 1}画面目からは、1画面 ${incl(P.webservice.perScreen)}〜`']) {
    assert.ok(block.includes(part), `一覧の文が変わっている：${part}`);
  }
  assert.match(page, /\{s\.size && <div className="[^"]*">\{s\.size\}<\/div>\}/, '一覧のカードに、大きさの決まりを出す');
  // 困りごとのページ（lib/trouble-data.ts）も、同じ表から出す（数字を直に書かない）
  const trouble = read('lib/trouble-data.ts');
  assert.ok(!/¥\s?\d/.test(trouble) && trouble.includes("import { DEV_PRICES as P, incl, priced } from './dev-prices';"), '困りごとのページに、金額が直に書いてある');
  // 税別の額を、税込の印なしに出さない（一覧・試算・困りごとの 3 か所とも）
  assert.ok(!/\$\{yen\(P\./.test(block + trouble + read('lib/dev-estimate.ts')), '税別の額が、そのまま文に入っている');
  assert.match(read('app/trouble/[slug]/page.tsx'), /\{t\.offer\.price\}<\/span><span className="[^"]*text-xs[^"]*">税込（\{t\.offer\.before\}）<\/span>/);
});

test('1 つ目の質問：ページの 6 つの仕事と「まだ決まっていない」', () => {
  assert.deepEqual(KINDS.map((k) => k.key), ['audit', 'repair', 'homepage', 'system', 'webservice', 'care', 'unsure']);
  assert.deepEqual(KINDS.slice(0, 6).map((k) => k.title), Object.values(DEV_PRICES).map((p) => p.title));
  assert.equal(KINDS[6].ask, 'まだ決まっていない');
  assert.equal(estimate({ kind: null, size: 1, links: 0, data: 0, care: true }), null, '選ぶ前は、何も出さない');
});

test('金額：どの仕事も、ページに書いてある料金そのまま。出どころを書く', () => {
  const amount = (kind: Kind, more: Partial<Answers> = {}) => estimate(pick(kind, more))!;
  assert.deepEqual([amount('audit').amount, amount('audit').basis], [120000, ['AIシステム 安全点検 ¥132,000〜']]);
  assert.deepEqual([amount('repair').amount, amount('repair').basis], [40000, ['サイト・システムの修理 ¥44,000〜']]);
  assert.deepEqual([amount('homepage').amount, amount('homepage').basis], [250000, ['ホームページ制作・改修 ¥275,000〜（5ページ程度／公開作業まで）']]);
  assert.deepEqual([amount('system').amount, amount('system').basis], [400000, ['業務の仕組みづくり ¥440,000〜（まずは1画面・2週間から。2画面まで）']]);
  // Webサービス：1 画面なら「まずは1画面・2週間」、2 画面からはサービス全体の目安（6 画面まで）
  assert.deepEqual([amount('webservice').amount, amount('webservice').basis], [200000, ['Webサービスの開発：まずは1画面・2週間 ¥220,000〜']]);
  assert.deepEqual([amount('webservice', { size: 2 }).amount, amount('webservice', { size: 2 }).basis], [1200000, ['Webサービスの開発 ¥1,320,000〜（6画面まで）']]);
  // 保守だけ・まだ決まっていない：一度の費用は出さない
  assert.deepEqual([amount('care').amount, amount('care').monthly, amount('care').basis], [null, 25000, ['保守・運用 月額 ¥27,500〜']]);
  assert.deepEqual([amount('unsure').amount, amount('unsure').monthly, amount('unsure').basis], [null, null, []]);
});

test('大きさで金額を足す：修理は 1 か所ごと・6 ページ目から・3 画面目から・7 画面目から。足した分の出どころを書く', () => {
  const on = (kind: Kind, size: number) => estimate(pick(kind, { size }))!;
  assert.deepEqual([on('repair', 3).amount, on('repair', 3).basis], [120000, ['サイト・システムの修理 ¥44,000〜 × 3 か所']]);
  assert.deepEqual([on('homepage', 5).amount, on('homepage', 8).amount, on('homepage', 8).basis[1]], [250000, 400000, '6 ページ目から 1 ページ ¥55,000 × 3 ページ']);
  assert.deepEqual([on('homepage', 1).amount, on('homepage', 1).basis.length], [250000, 1], '5 ページより少なくても、下げない（一覧の金額が、いちばん小さい目安）');
  assert.deepEqual([on('system', 1).amount, on('system', 2).amount, on('system', 4).amount, on('system', 4).basis[1]], [400000, 400000, 800000, '3 画面目から 1 画面 ¥220,000 × 2 画面']);
  assert.deepEqual([on('webservice', 1).amount, on('webservice', 6).amount, on('webservice', 8).amount, on('webservice', 8).basis[1]], [200000, 1200000, 1600000, '7 画面目から 1 画面 ¥220,000 × 2 画面']);
  assert.equal(on('system', 6).amount, on('webservice', 6).amount, '6 画面は、仕組みづくりでも Webサービスでも同じ金額');
  // いちばん大きい選び方
  assert.deepEqual([on('repair', 10).amount, on('homepage', 40).amount, on('system', 20).amount, on('webservice', 30).amount], [400000, 2000000, 4000000, 6000000]);
  // 金額に入れた分は、「上がる要素」に重ねて書かない
  assert.deepEqual([on('homepage', 8).factors, on('system', 4).factors, on('webservice', 8).factors, on('repair', 3).factors], [[], [], [], []]);
});

test('連携・データの移行は、金額に足さない。点検と保守は、対象の数でも足さない。どれも「金額が上がる要素」に並べる', () => {
  for (const kind of ['audit', 'care'] as Kind[]) {
    const small = estimate(pick(kind))!;
    const big = estimate(pick(kind, { size: SIZES[kind]!.max }))!;
    assert.deepEqual([big.amount, big.monthly], [small.amount, small.monthly], `${kind}：対象の数で金額が変わっている`);
    assert.equal(small.factors.length, 0, `${kind}：何も足していないのに、上がる要素が出ている`);
    assert.equal(big.factors.length, 1, `${kind}：対象を増やしたのに、上がる要素が出ない`);
  }
  for (const kind of ['homepage', 'system', 'webservice'] as Kind[]) {
    const plain = estimate(pick(kind, { size: 8 }))!;
    const more = estimate(pick(kind, { size: 8, links: 2, data: 2 }))!;
    assert.equal(more.amount, plain.amount, `${kind}：連携・データの移行で金額が変わっている`);
    assert.deepEqual(more.factors, ['連携する外部サービス（3 つ以上）', 'データの移行（たくさん）'], kind);
  }
  const e = estimate(pick('homepage', { size: 8, links: 1, data: 2 }))!;
  assert.deepEqual(e.factors, ['連携する外部サービス（1〜2 つ）', 'データの移行（たくさん）']);
  assert.deepEqual(e.chosen, ['ご相談：ホームページ制作・改修', 'ページの数：8 ページ', '連携する外部サービス：1〜2 つ', 'データの移行：たくさん', '保守・運用：付ける']);
  // 作る仕事でないものには、連携とデータの移行を聞かない（結果にも出さない）
  assert.deepEqual(estimate(pick('repair', { links: 2, data: 2 }))!.factors, []);
  // 範囲の外の数は、端に寄せる
  assert.equal(estimate(pick('homepage', { size: 999 }))!.chosen[1], 'ページの数：40 ページ');
  assert.equal(estimate(pick('homepage', { size: -3 }))!.chosen[1], 'ページの数：1 ページ');
});

test('安い道を先に：原因調査のみ・月額の自社サービス・まずは 1 画面', () => {
  assert.match(estimate(pick('repair'))!.first!.text, /原因調査のみは ¥27,500（税込）で、修理に進む場合は調査費を差し引きます/);
  assert.deepEqual([estimate(pick('homepage'))!.first!.href, estimate(pick('homepage'))!.first!.label], ['https://laruhp.com/', 'LARU HP（laruhp.com）を見る']);
  assert.equal(estimate(pick('system'))!.first, null, '1 画面のときは、それがいちばん小さい始め方');
  assert.match(estimate(pick('system', { size: 3 }))!.first!.text, /まずは 1 画面・2 週間から始めて/);
  assert.match(estimate(pick('webservice', { size: 3 }))!.first!.text, /まずは 1 画面・2 週間 ¥220,000〜（税込）から始めて/);
  assert.equal(estimate(pick('unsure'))!.first!.href, '#monthly');
  assert.match(read('app/services/page.tsx'), /<div id="monthly" className="mt-10 scroll-mt-24 /);
});

test('保守・運用は、一度の費用に足さず、月額の行として別に出す。作るものには標準で付け、外せる', () => {
  for (const kind of ['homepage', 'system', 'webservice'] as Kind[]) {
    const on = estimate(pick(kind))!; const off = estimate(pick(kind, { care: false }))!;
    assert.deepEqual([on.monthly, off.monthly, on.amount === off.amount], [25000, null, true], kind);
    assert.ok(on.chosen.includes('保守・運用：付ける') && off.chosen.includes('保守・運用：付けない'));
  }
  // 修理は、付けたいときだけ。点検・保守だけ・未定には、聞かない
  assert.deepEqual([estimate(pick('repair'))!.monthly, estimate(pick('repair', { care: true }))!.monthly], [null, 25000]);
  assert.equal(estimate(pick('audit', { care: true }))!.monthly, null);
  assert.ok(!estimate(pick('audit'))!.chosen.some((c) => c.startsWith('保守・運用')));
});

test('相談へ持っていく文：選んだ内容と目安だけ。決まった文とボタン', () => {
  assert.equal(inquiryText(pick('homepage', { size: 8, links: 1, data: 1 })), [
    '【試算の内容】laruvisona.jp/services', 'ご相談：ホームページ制作・改修', 'ページの数：8 ページ', '連携する外部サービス：1〜2 つ', 'データの移行：少し',
    '保守・運用：付ける（月額 ¥27,500〜・税込）', '目安：¥440,000〜（税込。税別 ¥400,000〜）', '金額が上がる要素：連携する外部サービス（1〜2 つ）・データの移行（少し）',
  ].join('\n'));
  assert.equal(inquiryText(pick('care')), '【試算の内容】laruvisona.jp/services\nご相談：保守・運用\n見てほしい対象（サイト・システム）の数：1 つ\n目安：月額 ¥27,500〜（税込。税別 ¥25,000〜）');
  assert.equal(inquiryText(pick('unsure')), '【試算の内容】laruvisona.jp/services\nご相談：まだ決まっていない');
  assert.equal(ESTIMATE_NOTE, '金額は税込の目安です。内容を伺ったうえで、正式なお見積もりを項目ごとにお出しします。相談とお見積もりまでは、費用をいただきません。');
  assert.equal(ESTIMATE_BUTTON, 'この内容で相談する（無料）');
});

test('画面：料金の一覧のすぐ下に置く。連絡先を聞かない・どこにも送らない。選んだ内容は、問い合わせ欄の上に出す', () => {
  const page = read('app/services/page.tsx');
  const cards = page.indexOf('{SERVICES.map(s => (\n                <div');
  const tool = page.indexOf('<DevEstimate />');
  const monthly = page.indexOf('<div id="monthly"');
  assert.ok(cards > 0 && cards < tool && tool < monthly, '試算は、料金の一覧と「月額の自社サービスで済むご相談」のあいだ');
  assert.match(page, /<a href="#estimate"[^>]*>\s*見積もりはこちら（シミュレーター） ↓/);
  // ページの中の飛び先は、どれも実在する（試算の入口・結果・問い合わせ欄・月額の自社サービス）
  assert.match(page, /<div id="estimate" className="mt-10 scroll-mt-24">\s*<DevEstimate \/>/);
  assert.match(page, /<section id="contact"/);
  assert.ok(page.indexOf('<EstimateCarry mail="info@laruvisona.jp" />') > 0 && page.indexOf('<EstimateCarry') < page.indexOf('<LarubotContactForm />'), '試算の内容は、フォームの上');
  const tool2 = read('components/company/DevEstimate.tsx');
  const carry = read('components/company/EstimateCarry.tsx');
  for (const [name, src] of [['DevEstimate', tool2], ['EstimateCarry', carry]] as const) {
    for (const bad of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'gtag(', 'dataLayer', 'localStorage', 'sessionStorage', 'document.cookie']) assert.ok(!src.includes(bad), `${name}：${bad}（どこにも送らない・残さない）`);
    assert.ok(!/type="(?:email|tel|text)"|<textarea/.test(src), `${name}：入力欄がある（連絡先を聞かない）`);
  }
  assert.match(tool2, /<a href=\{home \? '\/services#contact' : '#contact'\} onClick=\{consult\}/, '相談のボタンは、問い合わせ欄へ移る（JavaScript が無くても移れる）');
  assert.ok(tool2.includes('href="#estimate-result"') && tool2.includes('<aside id="estimate-result"'), 'スマホの帯から、結果へ飛べる');
  assert.match(tool2, /sticky \$\{home \? 'bottom-\[76px\]' : 'bottom-3'\}[^`]*lg:hidden/, 'スマホでは、選んでいるあいだも目安が見える');
  assert.match(tool2, /\{ESTIMATE_NOTE\}/);
  assert.match(carry, /「お問い合わせ内容」の欄/);
});

test('シミュレーターの大きなボタン：仕事の種類は、計算の 7 つと同じ。はじめから 1 つ選んであり、押す前から金額が出ている', async () => {
  const { TILES } = await import('../lib/dev-estimate.ts');
  assert.deepEqual([...TILES.map((t) => t.key)].sort(), KINDS.map((k) => k.key).sort());
  for (const t of TILES) assert.ok(t.short.length <= 14 && t.sub.length <= 10, `${t.short}：スマホの半分の幅で、語の途中で折れない長さに`);
  assert.equal(TILES[0].key, 'homepage'); assert.ok(TILES.some((t) => /SaaS/.test(t.short)));
  assert.match(read('components/company/DevEstimate.tsx'), /useState<Answers>\(FIRST\)/);
  assert.equal(estimate(startAnswers('homepage'))!.amount, 250000);
});

test('会社のトップの最後の方にも、同じ試算を置く（計算は 1 つ）。選んだ内容は、このタブの中だけで /services の問い合わせ欄へ渡す', async () => {
  const top = read('components/immersive/CompanyExperience.tsx');
  const at = (s: string) => { const i = top.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('<Services />') < at('<Estimate />') && at('<Estimate />') < at('id="lv-contact"'), '制作・開発の下、相談の上');
  assert.match(top, /<DevEstimate home \/>/);
  // 気づいてもらえるように：上のメニュー・最初の画面・スマホのメニューの 3 か所から
  assert.match(top, /className="lv-header-estimate" href="#estimate"/); assert.match(top, /<a href="#estimate" className="lv-button lv-button-line">\s*見積もりはこちら/); assert.match(top, /\["#estimate", "見積もりはこちら"\]/); assert.match(top, /見積もりシミュレーター/);
  assert.match(top, /id="estimate"/);
  // 部品の見た目を、トップの共通の指定（a・button・p・h3）で崩さない
  const css = read('components/immersive/company.css');
  for (const t of ['a', 'button', 'h3', 'p']) assert.ok(css.includes(`.lv-experience ${t}:where(:not(.lv-est *))`), t);
  const { keepEstimate, takeEstimate } = await import('../lib/dev-estimate.ts');
  assert.equal(takeEstimate(), '', '保存できない所では、何も渡さない');
  const box = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => { box.set(k, v); }, removeItem: (k: string) => { box.delete(k); } };
  try { keepEstimate('ご相談：x'.padEnd(3000, 'あ')); assert.equal(takeEstimate().length, 2000); assert.equal(takeEstimate(), '', '読んだら消す'); }
  finally { delete (globalThis as { sessionStorage?: unknown }).sessionStorage; }
});
