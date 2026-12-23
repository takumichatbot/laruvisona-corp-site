import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEV_PRICES, yen } from '../lib/dev-prices';
import { ESTIMATE_BUTTON, ESTIMATE_NOTE, KINDS, SIZES, SIZE_ADDS_ON, estimate, from, inquiryText, perMonth, startAnswers, type Answers, type Kind } from '../lib/dev-estimate';

/*
  /services の見積もりの試算（2026-12-23。larubot.tokyo 側の「Web のお願い 01」の 1）。
  金額は、ページに書いてある料金だけから出す。連絡先は聞かない・どこにも送らない。
*/
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pick = (kind: Kind, more: Partial<Answers> = {}): Answers => ({ ...startAnswers(kind), ...more });

test('料金の表：ページに出している金額（税別）。一覧と試算は、同じ表から出す', () => {
  assert.deepEqual(DEV_PRICES, {
    audit: { no: '01', title: 'AIシステム 安全点検', from: 150000 },
    repair: { no: '02', title: 'サイト・システムの修理', from: 50000, investigate: 30000 },
    homepage: { no: '03', title: 'ホームページ制作・改修', from: 300000, pages: 5 },
    system: { no: '04', title: '業務の仕組みづくり', from: 500000 },
    webservice: { no: '05', title: 'Webサービスの開発', from: 1500000, firstScreen: 250000 },
    care: { no: '06', title: '保守・運用', monthly: 30000 },
  });
  assert.equal(yen(1500000), '¥1,500,000');
  assert.equal(from(300000), '¥300,000〜（税別・目安）');
  assert.equal(perMonth(30000), '月額 ¥30,000〜（税別・目安）');
  // 一覧（SERVICES）に、金額を直に書いていない（表を直せば、一覧・構造化データ・試算が一緒に変わる）
  const page = read('app/services/page.tsx');
  const block = page.slice(page.indexOf('const SERVICES'), page.indexOf('// 用途ごとの専用ページ'));
  assert.ok(block.length > 500 && !/¥\s?\d/.test(block), '料金の一覧に、金額が直に書いてある');
  for (const part of ['price: `${yen(P.audit.from)}〜`', 'note: `原因調査のみは ${yen(P.repair.investigate)}（修理に進む場合は調査費を差し引きます）`',
    'note: `${P.homepage.pages}ページ程度／公開作業まで。既存サイトの改修は内容によりこれ以下でも承ります`', 'price: `${yen(P.system.from)}〜`',
    'note: `まずは1画面・2週間 ${yen(P.webservice.firstScreen)}〜 から。既存サイトへの決済追加のみなら、これより小さく収まることもあります`', 'price: `月額 ${yen(P.care.monthly)}〜`']) {
    assert.ok(block.includes(part), `一覧の文が変わっている：${part}`);
  }
});

test('1 つ目の質問：ページの 6 つの仕事と「まだ決まっていない」', () => {
  assert.deepEqual(KINDS.map((k) => k.key), ['audit', 'repair', 'homepage', 'system', 'webservice', 'care', 'unsure']);
  assert.deepEqual(KINDS.slice(0, 6).map((k) => k.title), Object.values(DEV_PRICES).map((p) => p.title));
  assert.equal(KINDS[6].ask, 'まだ決まっていない');
  assert.equal(estimate({ kind: null, size: 1, links: 0, data: 0, care: true }), null, '選ぶ前は、何も出さない');
});

test('金額：どの仕事も、ページに書いてある料金そのまま。出どころを書く', () => {
  const amount = (kind: Kind, more: Partial<Answers> = {}) => estimate(pick(kind, more))!;
  assert.deepEqual([amount('audit').amount, amount('audit').basis], [150000, ['AIシステム 安全点検 ¥150,000〜']]);
  assert.deepEqual([amount('repair').amount, amount('repair').basis], [50000, ['サイト・システムの修理 ¥50,000〜']]);
  assert.deepEqual([amount('homepage').amount, amount('homepage').basis], [300000, ['ホームページ制作・改修 ¥300,000〜（5ページ程度／公開作業まで）']]);
  assert.deepEqual([amount('system').amount, amount('system').basis], [500000, ['業務の仕組みづくり ¥500,000〜（まずは1画面・2週間から）']]);
  // Webサービス：1 画面なら「まずは1画面・2週間」、2 画面からはサービス全体の目安
  assert.deepEqual([amount('webservice').amount, amount('webservice').basis], [250000, ['Webサービスの開発：まずは1画面・2週間 ¥250,000〜']]);
  assert.deepEqual([amount('webservice', { size: 2 }).amount, amount('webservice', { size: 2 }).basis], [1500000, ['Webサービスの開発 ¥1,500,000〜']]);
  // 保守だけ・まだ決まっていない：一度の費用は出さない
  assert.deepEqual([amount('care').amount, amount('care').monthly, amount('care').basis], [null, 30000, ['保守・運用 月額 ¥30,000〜']]);
  assert.deepEqual([amount('unsure').amount, amount('unsure').monthly, amount('unsure').basis], [null, null, []]);
});

test('大きさ・連携・データの移行は、金額に足さない（★は、決まるまで入れない）。「金額が上がる要素」に並べる', () => {
  assert.equal(SIZE_ADDS_ON, false, '大きさで金額を足す決まり（★）は、オーナーの OK が出てから入れる');
  for (const kind of ['audit', 'repair', 'homepage', 'system', 'care'] as Kind[]) {
    const small = estimate(pick(kind))!;
    const big = estimate(pick(kind, { size: SIZES[kind]!.max, links: 2, data: 2 }))!;
    assert.equal(big.amount, small.amount, `${kind}：大きさで金額が変わっている`);
    assert.equal(small.factors.length, 0, `${kind}：何も足していないのに、上がる要素が出ている`);
    assert.ok(big.factors.length >= 1, `${kind}：大きくしたのに、上がる要素が出ない`);
  }
  const e = estimate(pick('homepage', { size: 8, links: 1, data: 2 }))!;
  assert.deepEqual(e.factors, ['ページの数が 5 ページを超える分（いまの選び方：8 ページ）', '連携する外部サービス（1〜2 つ）', 'データの移行（たくさん）']);
  assert.deepEqual(e.chosen, ['ご相談：ホームページ制作・改修', 'ページの数：8 ページ', '連携する外部サービス：1〜2 つ', 'データの移行：たくさん', '保守・運用：付ける']);
  // 作る仕事でないものには、連携とデータの移行を聞かない（結果にも出さない）
  assert.deepEqual(estimate(pick('repair', { links: 2, data: 2 }))!.factors, []);
  // 範囲の外の数は、端に寄せる
  assert.equal(estimate(pick('homepage', { size: 999 }))!.chosen[1], 'ページの数：40 ページ');
  assert.equal(estimate(pick('homepage', { size: -3 }))!.chosen[1], 'ページの数：1 ページ');
});

test('★を入れたとき（オーナーの OK のあと）の計算：修理は 1 か所ごと・6 ページ目から・3 画面目から・7 画面目から', () => {
  const on = (kind: Kind, size: number) => estimate(pick(kind, { size }), true)!;
  assert.deepEqual([on('repair', 3).amount, on('repair', 3).basis], [150000, ['サイト・システムの修理 ¥50,000〜 × 3 か所']]);
  assert.deepEqual([on('homepage', 5).amount, on('homepage', 8).amount, on('homepage', 8).basis[1]], [300000, 480000, '6 ページ目から 1 ページ ¥60,000 × 3 ページ']);
  assert.deepEqual([on('system', 2).amount, on('system', 4).amount, on('system', 4).basis[1]], [500000, 1000000, '3 画面目から 1 画面 ¥250,000 × 2 画面']);
  assert.deepEqual([on('webservice', 1).amount, on('webservice', 6).amount, on('webservice', 8).amount, on('webservice', 8).basis[1]], [250000, 1500000, 2000000, '7 画面目から 1 画面 ¥250,000 × 2 画面']);
  // 金額に入れた分は、「上がる要素」に重ねて書かない
  assert.deepEqual([on('homepage', 8).factors, on('system', 4).factors, on('webservice', 8).factors, on('repair', 3).factors], [[], [], [], []]);
});

test('安い道を先に：原因調査のみ・月額の自社サービス・まずは 1 画面', () => {
  assert.match(estimate(pick('repair'))!.first!.text, /原因調査のみは ¥30,000（税別）で、修理に進む場合は調査費を差し引きます/);
  assert.deepEqual([estimate(pick('homepage'))!.first!.href, estimate(pick('homepage'))!.first!.label], ['https://laruhp.com/', 'LARU HP（laruhp.com）を見る']);
  assert.equal(estimate(pick('system'))!.first, null, '1 画面のときは、それがいちばん小さい始め方');
  assert.match(estimate(pick('system', { size: 3 }))!.first!.text, /まずは 1 画面・2 週間から始めて/);
  assert.match(estimate(pick('webservice', { size: 3 }))!.first!.text, /まずは 1 画面・2 週間 ¥250,000〜（税別）から始めて/);
  assert.equal(estimate(pick('unsure'))!.first!.href, '#monthly');
  assert.match(read('app/services/page.tsx'), /<div id="monthly" className="mt-10 scroll-mt-24 /);
});

test('保守・運用は、一度の費用に足さず、月額の行として別に出す。作るものには標準で付け、外せる', () => {
  for (const kind of ['homepage', 'system', 'webservice'] as Kind[]) {
    const on = estimate(pick(kind))!; const off = estimate(pick(kind, { care: false }))!;
    assert.deepEqual([on.monthly, off.monthly, on.amount === off.amount], [30000, null, true], kind);
    assert.ok(on.chosen.includes('保守・運用：付ける') && off.chosen.includes('保守・運用：付けない'));
  }
  // 修理は、付けたいときだけ。点検・保守だけ・未定には、聞かない
  assert.deepEqual([estimate(pick('repair'))!.monthly, estimate(pick('repair', { care: true }))!.monthly], [null, 30000]);
  assert.equal(estimate(pick('audit', { care: true }))!.monthly, null);
  assert.ok(!estimate(pick('audit'))!.chosen.some((c) => c.startsWith('保守・運用')));
});

test('相談へ持っていく文：選んだ内容と目安だけ。決まった文とボタン', () => {
  assert.equal(inquiryText(pick('homepage', { size: 8, links: 1, data: 1 })), [
    '【試算の内容】laruvisona.jp/services', 'ご相談：ホームページ制作・改修', 'ページの数：8 ページ', '連携する外部サービス：1〜2 つ', 'データの移行：少し',
    '保守・運用：付ける（月額 ¥30,000〜）', '目安：¥300,000〜（税別）', '金額が上がる要素：ページの数が 5 ページを超える分（いまの選び方：8 ページ）・連携する外部サービス（1〜2 つ）・データの移行（少し）',
  ].join('\n'));
  assert.equal(inquiryText(pick('care')), '【試算の内容】laruvisona.jp/services\nご相談：保守・運用\n見てほしい対象（サイト・システム）の数：1 つ\n目安：月額 ¥30,000〜（税別）');
  assert.equal(inquiryText(pick('unsure')), '【試算の内容】laruvisona.jp/services\nご相談：まだ決まっていない');
  assert.equal(ESTIMATE_NOTE, '金額は目安です（税別）。内容を伺ったうえで、正式なお見積もりを項目ごとにお出しします。相談とお見積もりまでは、費用をいただきません。');
  assert.equal(ESTIMATE_BUTTON, 'この内容で相談する（無料）');
});

test('画面：料金の一覧のすぐ下に置く。連絡先を聞かない・どこにも送らない。選んだ内容は、問い合わせ欄の上に出す', () => {
  const page = read('app/services/page.tsx');
  const cards = page.indexOf('{SERVICES.map(s => (\n                <div');
  const tool = page.indexOf('<DevEstimate />');
  const monthly = page.indexOf('<div id="monthly"');
  assert.ok(cards > 0 && cards < tool && tool < monthly, '試算は、料金の一覧と「月額の自社サービスで済むご相談」のあいだ');
  assert.match(page, /<a href="#estimate"[^>]*>\s*うちの場合の目安を、その場で出す ↓/);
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
  assert.match(tool2, /<a href="#contact" onClick=\{consult\}/, '相談のボタンは、問い合わせ欄へ移る（JavaScript が無くても移れる）');
  assert.ok(tool2.includes('href="#estimate-result"') && tool2.includes('<aside id="estimate-result"'), 'スマホの帯から、結果へ飛べる');
  assert.match(tool2, /sticky bottom-3[^"]*lg:hidden/, 'スマホでは、選んでいるあいだも目安が見える');
  assert.match(tool2, /\{ESTIMATE_NOTE\}/);
  assert.match(carry, /「お問い合わせ内容」の欄/);
});
