import test from 'node:test';
import assert from 'node:assert/strict';
import type { Block, Page } from '../types/laruHP.ts';
import { aboutFrom, applyFill, clearExamples, fillExample, fillPlan, fillRequest, FILL_KEYS, FILL_MAX, planIsEmpty, readAnswers, resultIsEmpty, reviewFill, type FillAnswers } from '../lib/draft-fill.ts';
import { checkPublishReadiness, placeholderPlaces, readyLabel } from '../lib/publish-readiness.ts';
import { exampleFor, makeStarterSite } from '../lib/studio-start.ts';
import { INDUSTRY_CHOICES } from '../lib/studio-schema.ts';
import { exportToHTML } from '../lib/html-export.ts';

// 下書きの例文を、本人が書いたことだけを使って、まとめて文章にする（lib/draft-fill.ts）。2026-12-23

const NAME = 'みなと整骨院';
const starter = (industry = 'clinic', goal?: string) => makeStarterSite({ industry, name: NAME, area: '横浜市中区', audience: '', goal: goal ?? exampleFor(industry).goal, description: '肩こり・腰痛を、毎日の動きから見直す整骨院です。' } as never, 'refined');
const blocksOf = (pages: Page[]) => pages[0].blocks as Block[];
const find = (pages: Page[], type: string) => blocksOf(pages).find((b) => b.type === type)!.data as Record<string, unknown>;
const answers: FillAnswers = {
  services: '肩・首の施術 40 分 4,500 円。腰の施術 60 分 6,500 円。産後の骨盤まわりの施術もしています',
  strength: '一人で受けているので、はじめから終わりまで同じ人が担当します',
  hours: '平日は 10 時から 19 時半、土曜は 17 時まで。日曜と祝日は休み',
  place: '横浜市中区本町 1-2-3。関内駅から歩いて 5 分。電話は 045-123-4567',
};
const about = aboutFrom({ name: NAME, industry: '整体・治療院', facts: { area: '横浜市中区', shortDescription: '肩こり・腰痛を、毎日の動きから見直す整骨院です。' }, info: {} });
/** 見本の答え：場所ごとに文を入れる（kinds：場所の番号は、中身の順で決まる） */
const reply = (plan: ReturnType<typeof fillPlan>, over: Record<string, unknown> = {}) => ({
  catch: ['肩の重さを、動きから見直す', NAME, '治療実績1万人の安心'],
  texts: Object.fromEntries(plan.texts.map((t, i) => [t.id, t.max > 60 ? `お話を聞いてから、はじめから終わりまで同じ人が担当します（その${'一二三四五六七八九十'[i] ?? '外'}）。` : '肩と首の重さ'])),
  lists: Object.fromEntries(plan.lists.map((l) => [l.id, [{ name: '肩・首の施術', description: '40 分かけて、肩と首まわりをみます。', price: '4,500円' }, { name: '腰の施術', description: '国家資格を持つ施術者が担当します。', price: '6,500 円' }, { name: '産後の骨盤まわりの施術', description: '', price: '8,000円' }]])),
  hours: { rows: [{ day: '月〜金', hours: '10:00〜19:30' }, { day: '土', hours: '10:00〜17:00' }, { day: '日・祝', hours: '休み' }], note: '最終受付は 18:45 です。' },
  address: '横浜市中区本町1-2-3', phone: '045-123-4567', missing: ['キャンセルの決まり', '<b>x</b>'], ...over,
});

test('場所：例文のままの欄だけを拾う。見本の写真の印は、場所に入れない。全部が例文の並びは、並びごと', () => {
  const pages = starter().pages;
  const plan = fillPlan(pages, NAME);
  assert.deepEqual(plan.sections, placeholderPlaces(pages), '画面と「公開の準備」で、同じ名前・同じ順');
  assert.deepEqual(plan.sections, ['こんなお悩みありませんか？', '対応内容', 'ご相談からの流れ', '営業時間']);
  assert.deepEqual(plan.lists.map((l) => [l.type, l.section]), [['services', '対応内容']]);
  assert.equal(plan.texts.filter((t) => t.section === 'こんなお悩みありませんか？').length, 6);
  assert.deepEqual(plan.texts.filter((t) => t.section === 'ご相談からの流れ').map((t) => t.label), ['1. ご相談の中身', '2. お困りごとを伺うの中身', '3. ご案内の中身']);
  assert.ok(plan.hours && plan.hero?.heading === NAME);
  assert.ok(!plan.texts.some((t) => /alt/i.test(t.field)));
  // 1 件だけ自分で直してあれば、並びは入れ替えない（残りの欄だけを書く）
  const items = find(pages, 'services').items as Array<Record<string, unknown>>;
  items[0] = { ...items[0], title: '肩の施術', description: '40 分です' };
  const part = fillPlan(pages, NAME);
  assert.equal(part.lists.length, 0);
  assert.deepEqual(part.texts.filter((t) => t.section === '対応内容').map((t) => [t.index, t.sub]), [[1, 'title'], [1, 'description'], [2, 'title'], [2, 'description']]);
  // 店名のままでない大きな文字は、そのまま（案を頼まない）
  assert.equal(fillPlan(starter().pages, 'ちがう名前').hero, null);
});

test('頼む文：見本の文章は渡さない（見本の中身が、事実として混ざらないように）', () => {
  for (const c of INDUSTRY_CHOICES) {
    const s = starter(c.value);
    const plan = fillPlan(s.pages, NAME);
    assert.equal(planIsEmpty(plan), false, c.value);
    const sent = fillRequest(plan, about, answers);
    assert.ok(!sent.includes('【例】') && !sent.includes('サンプル'), c.value);
    assert.ok(sent.includes('4,500 円') && sent.includes('横浜市中区'));
    assert.ok(fillExample('services', c.value).startsWith('例：'), '業種ごとの書き方の例');
  }
  const visit = fillPlan(starter('restaurant').pages, NAME).texts.find((t) => t.kept);
  assert.equal(visit?.kept, '横浜市中区', '例文の上に入っている本人の行は、上の行として渡す');
});

test('答え：書かれていない数字・資格は外す。店名と同じ案・根拠の無い数の案も外す。時刻の書き方の違いは通す', () => {
  const plan = fillPlan(starter().pages, NAME);
  const r = reviewFill(plan, reply(plan), about, answers)!;
  assert.deepEqual(r.catches, ['肩の重さを、動きから見直す']);
  const list = r.lists[plan.lists[0].id] as Array<{ name: string; description: string; price: string }>;
  assert.deepEqual(list, [
    { name: '肩・首の施術', description: '40 分かけて、肩と首まわりをみます。', price: '4,500円' },
    { name: '腰の施術', description: '', price: '6,500 円' },                         // 「国家資格」は書かれていない
    { name: '産後の骨盤まわりの施術', description: '', price: '' },                    // 8,000 円は書かれていない
  ]);
  assert.deepEqual(r.hours, { rows: [{ day: '月〜金', hours: '10:00〜19:30' }, { day: '土', hours: '10:00〜17:00' }, { day: '日・祝', hours: '休み' }], note: '' }, '18:45 は書かれていない');
  assert.equal(r.address, '横浜市中区本町1-2-3');
  assert.equal(r.phone, '045-123-4567');
  assert.deepEqual(r.missing, ['キャンセルの決まり'], 'HTML の入ったものは出さない');
  assert.equal(r.dropped, 4);
  // 住所・電話：書かれていない・短い・ちがう番号は入れない
  const none = reviewFill(plan, reply(plan, { address: '横浜市', phone: '045-999-9999' }), about, answers)!;
  assert.deepEqual([none.address, none.phone], ['', '']);
  // 形の違う答え
  assert.equal(reviewFill(plan, 'x', about, answers), null);
  assert.equal(reviewFill(plan, [], about, answers), null);
  assert.equal(resultIsEmpty(reviewFill(plan, { texts: { t1: '【例】のまま', t99: '知らない場所' }, lists: 'x', hours: null }, about, answers)!), true);
});

test('入れる：場所ごとに入り、サービスは件数ごと替わり、営業時間・地図・電話のボタンもできる。入れなかった所は例文のまま', () => {
  const pages = starter().pages;
  const plan = fillPlan(pages, NAME);
  const r = reviewFill(plan, reply(plan), about, answers)!;
  const skip = plan.texts[0].id;
  const made = applyFill(pages, plan, { heading: r.catches[0], texts: { ...r.texts, [skip]: '  ' }, lists: r.lists, hours: r.hours, address: r.address, phone: r.phone }, { name: NAME, newId: () => 'new-1' });
  assert.equal(JSON.stringify(pages), JSON.stringify(starter().pages), '元の中身は変えない');
  const hero = find(made.pages, 'hero');
  assert.equal(hero.heading, '肩の重さを、動きから見直す');
  assert.match(String(hero.subheading), /^みなと整骨院｜/, '店名は、下の文に残す');
  assert.deepEqual((find(made.pages, 'services').items as Array<{ title: string }>).map((x) => x.title), ['肩・首の施術', '腰の施術', '産後の骨盤まわりの施術']);
  const hours = find(made.pages, 'hours');
  assert.deepEqual((hours.schedule as Array<Record<string, unknown>>)[2], { day: '日・祝', hours: '', closed: true });
  assert.equal(hours.note, '', '例文の注意書きは残さない');
  assert.match(String(find(made.pages, 'map').embedUrl), /google/);
  assert.ok(blocksOf(made.pages).some((b) => b.type === 'cta' && (b.data as { buttonLink?: string }).buttonLink === 'tel:0451234567'));
  assert.equal(find(made.pages, 'three-col').col1Title, '【例】肩・首のこり', '空にした所は、例文のまま');
  assert.ok(made.changed.includes('対応内容') && made.changed.includes('営業時間') && made.changed.includes('住所・地図'));
  // 公開の HTML にも出る
  const html = exportToHTML(made.pages, made.pages[0].seo!, starter().settings as never, NAME);
  for (const w of ['肩の重さを、動きから見直す', '4,500円', '10:00〜19:30', '定休日']) assert.ok(html.includes(w), w);
});

test('入れる：料金表・よくある質問・来店の案内（本人の行は残す）', () => {
  const shop = starter('beauty');
  const p1 = fillPlan(shop.pages, NAME);
  const menu = p1.lists.find((l) => l.type === 'price-table')!;
  const a = applyFill(shop.pages, p1, { lists: { [menu.id]: [{ name: 'カット', description: 'シャンプー込み', price: '5,500円' }] } }, { name: NAME, newId: () => 'n' });
  const plan0 = (find(a.pages, 'price-table').plans as Array<Record<string, unknown>>)[0];
  assert.deepEqual([plan0.name, plan0.price, plan0.period, plan0.highlighted], ['カット', '5,500', '円', false]);
  assert.ok(!JSON.stringify(plan0).includes('【例】'));
  const dental = starter('dental');
  const p2 = fillPlan(dental.pages, NAME);
  const faq = p2.lists.find((l) => l.type === 'faq')!;
  const r = reviewFill(p2, { lists: { [faq.id]: [{ q: 'カードは使えますか？', a: 'カードが使えます。' }, { q: '保険は使えますか？', a: '各種保険が使えます。' }, { q: '答えの無い質問' }] } }, about, { more: 'カードが使えます' })!;
  assert.deepEqual(r.lists[faq.id], [{ q: 'カードは使えますか？', a: 'カードが使えます。' }], '保険のことは書かれていない');
  assert.deepEqual(find(applyFill(dental.pages, p2, { lists: r.lists }, { name: NAME, newId: () => 'n' }).pages, 'faq').items, [{ q: 'カードは使えますか？', a: 'カードが使えます。' }]);
  const cafe = starter('restaurant');
  const p3 = fillPlan(cafe.pages, NAME);
  const way = p3.texts.find((t) => t.kept)!;
  const b = applyFill(cafe.pages, p3, { texts: { [way.id]: '関内駅から歩いて 5 分です。' } }, { name: NAME, newId: () => 'n' });
  assert.equal(find(b.pages, 'two-col').col1Text, '横浜市中区\n関内駅から歩いて 5 分です。');
  const same = applyFill(cafe.pages, p3, { texts: { [way.id]: '横浜市中区本町 1-2-3。関内駅から歩いて 5 分。' } }, { name: NAME, newId: () => 'n' });
  assert.equal(find(same.pages, 'two-col').col1Text, '横浜市中区本町 1-2-3。関内駅から歩いて 5 分。', '同じ地名を 2 回ならべない');
});

test('残った例文を外す：どの業種でも、例文が 1 つも残らず、見出しだけの節・行き先の無いボタンも残らない', () => {
  for (const c of INDUSTRY_CHOICES) {
    for (const goal of ['booking', 'contact', 'visit', 'buy']) {
      const s = starter(c.value, goal);
      const before = JSON.stringify(s.pages);
      const r = clearExamples(s.pages);
      assert.equal(JSON.stringify(s.pages), before);
      const label = `${c.value}/${goal}`;
      assert.deepEqual(placeholderPlaces(r.pages), [], label);
      assert.equal(checkPublishReadiness({ name: NAME, pages: r.pages }).find((i) => i.id === 'placeholder')?.ok, true, label);
      assert.ok(r.removed.length + r.touched.length > 0, label);
      const list = blocksOf(r.pages);
      assert.ok(list.length >= 2 && list[0].type === 'hero', label);
      list.forEach((b, i) => { if (b.type === 'heading') assert.ok(list[i + 1] && list[i + 1].type !== 'heading', `${label}：見出しだけが残った`); });
      const link = String((list[0].data as Record<string, unknown>).ctaLink ?? '');
      if (link.startsWith('#')) assert.ok(list.some((b) => b.id === link.slice(1) || (b.data as Record<string, unknown>).anchorId === link.slice(1) || b.type === link.slice(1)), `${label}：${link}`);
      assert.ok(String((list[0].data as Record<string, unknown>).bgImageAlt).startsWith('サンプル写真'), '写真の印は残す（写真は別に替える）');
    }
  }
});

test('残った例文を外す：自分で書いた行・説明は残す。例文の無いサイトは変えない', () => {
  const s = starter('construction');
  const items = find(s.pages, 'services').items as Array<Record<string, unknown>>;
  items[0] = { ...items[0], title: '外壁の塗り替え', description: '【例】のまま' };
  items[1] = { ...items[1], title: '雨漏りの修理', description: '小さな修理から承ります' };
  const three = find(s.pages, 'three-col');
  three.col2Text = '建設業許可があります';
  const r = clearExamples(s.pages);
  assert.deepEqual((find(r.pages, 'services').items as Array<{ title: string; description: string }>).map((x) => [x.title, x.description]), [['外壁の塗り替え', ''], ['雨漏りの修理', '小さな修理から承ります']]);
  assert.deepEqual([find(r.pages, 'three-col').col1Title, find(r.pages, 'three-col').col2Title, find(r.pages, 'three-col').col3Title], ['', '許可・保険', ''], '説明が例文の枠は、見出しも外す');
  assert.ok(r.touched.includes('私たちの強み'));
  const again = clearExamples(r.pages);
  assert.deepEqual([again.removed, again.touched], [[], []]);
  assert.equal(JSON.stringify(again.pages), JSON.stringify(r.pages));
});

test('答えの読み取り：知らない欄・見本の言い回しは捨てる。長すぎる欄は、どの欄かを返す', () => {
  assert.deepEqual(readAnswers({ services: ' 外壁の塗り替え ', more: '【例】のまま', x: 'y', hours: 3 }), { ok: true, answers: { services: '外壁の塗り替え' } });
  assert.deepEqual(readAnswers({ hours: 'あ'.repeat(FILL_MAX.hours + 1) }), { ok: false, key: 'hours' });
  assert.deepEqual(readAnswers(null), { ok: true, answers: {} });
  for (const k of FILL_KEYS) assert.ok(fillExample(k).length <= 200, 'アプリの薄い文字は 200 字まで');
});

test('公開の準備の見出し：できていないときは、できていない言い方にする', () => {
  const items = checkPublishReadiness({ name: '', pages: starter().pages, ownerEmail: '' });
  const label = (id: string) => readyLabel(items.find((i) => i.id === id)!);
  assert.equal(label('name'), '店名を入れてください');
  assert.equal(label('placeholder'), '例文のままの所が残っています');
  assert.equal(label('hero-photo'), '最初の画面が、見本の写真のままです');
  assert.equal(label('notify'), 'お知らせの届け先が決まっていません');
  assert.equal(label('form'), '連絡を受け取る欄がある');
  for (const i of items) if (!i.ok) assert.ok(i.todo, `${i.id} に、できていないときの言い方がない`);
});
