import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFill, clearExamples, fillParts, fillPlan, mergeFill, reviewFill, type FillResult } from '../lib/draft-fill';
import { exportToHTML } from '../lib/html-export';
import { pagePaths } from '../lib/page-switch';
import { checkPublishReadiness } from '../lib/publish-readiness';
import { readinessTargets } from '../lib/readiness-targets';
import { SAMPLES } from '../lib/samples/index';
import { SAMPLE_OF_INDUSTRY } from '../lib/samples/paths';
import { makeFromSample, sampleForIndustry } from '../lib/samples/start';
import { arrivalDecision } from '../lib/studio-draft';
import { makeStarterSite } from '../lib/studio-start';
import type { IntakeAnswers } from '../lib/studio-schema';
import type { Page } from '../types/laruHP';

/* 見本のサイトと同じ形で作りはじめる（lib/samples/start.ts）。2026-12-28 */
const NAME = 'うみべの店';
const intake = (industry: string, over: Partial<IntakeAnswers> = {}): IntakeAnswers => ({ industry, name: NAME, area: '千葉県館山市', audience: '', goal: 'contact', description: '海の見える、小さな店です。', phone: '', ...over });
const texts = (v: unknown, key = ''): string[] => (typeof v === 'string' ? (/^(?:alt|bgImageAlt|photo|bgImage|link|ctaLink|buttonLink|id|type|path)$/.test(key) ? [] : [v]) : Array.isArray(v) ? v.flatMap((x) => texts(x, key)) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => texts(x, k)) : []);

test('業種の見本は、全部この形で始められる。ページの分け方・色・書体・写真は同じ', () => {
  for (const [industry, slug] of Object.entries(SAMPLE_OF_INDUSTRY)) {
    const sample = SAMPLES.find((s) => s.slug === slug)!, made = makeFromSample(slug, intake(industry))!, info = sampleForIndustry(industry)!;
    assert.deepEqual([info.slug, info.name, info.pages], [slug, sample.name, sample.pages.length]); assert.equal(made.pages.length, sample.pages.length); assert.equal(made.name, NAME);
    assert.deepEqual((made.settings as unknown as { design: unknown }).design, (sample.settings as unknown as { design: unknown }).design); assert.equal(made.settings.fontFamily, sample.settings.fontFamily);
    assert.equal(new Set(pagePaths(made.pages)).size, made.pages.length, '同じ URL のページがある'); assert.ok(exportToHTML(made.pages, made.pages[0].seo!, made.settings, made.name, { name: made.name, siteId: '' }).includes(NAME));
    // 節の番号は、サイトの中で 1 つずつ
    const ids = made.pages.flatMap((p) => p.blocks.map((b) => b.id)); assert.equal(new Set(ids).size, ids.length);
  }
  assert.equal(makeFromSample('daidokoro', intake('blog')), null, 'ブログは、アフィリエイトの始め方で'); assert.equal(makeFromSample('__proto__', intake('hotel')), null); assert.equal(sampleForIndustry('dental'), null);
});
test('見本の事実を持ち込まない：見本の文は全部「【例】」。金額・見本の店の名前・見本だけの項目は、例としても残さない', () => {
  for (const [industry, slug] of Object.entries(SAMPLE_OF_INDUSTRY)) {
    const sample = SAMPLES.find((s) => s.slug === slug)!, made = makeFromSample(slug, intake(industry))!, all = texts([made.pages, (made.settings as unknown as { globalFooter: unknown }).globalFooter]);
    const from = new Set(sample.pages.flatMap((p) => texts(p.blocks)).filter((t) => /[ぁ-んァ-ヶ一-龯]/.test(t) && /[。、\n]|[0-9０-９]/.test(t)));
    assert.deepEqual(all.filter((t) => from.has(t)), [], `${slug}：見本の文が、そのまま入っている`);
    assert.deepEqual(all.filter((t) => /[\d０-９][\d,]*\s*万?円|[¥￥]\s*\d/.test(t)), [], `${slug}：金額`); assert.deepEqual(all.filter((t) => t.includes(sample.name) || t.includes('LARU HP の見本')), [], `${slug}：見本の店の名前`);
    assert.ok(!JSON.stringify(made.pages.flatMap((p) => p.blocks.filter((b) => b.type === 'contact'))).includes('"items"'), `${slug}：見本のフォームの項目`);
    // 写真は「見本の写真です」と出る（公開の準備で、自分の写真に替えてもらう）
    assert.ok(readinessTargets(made.pages).filter((t) => t.kind === 'sample-photo').length >= 5, slug);
    const ready = checkPublishReadiness({ name: made.name, pages: made.pages, notifyEmail: '' }); assert.equal(ready.find((x) => x.id === 'placeholder')!.ok, false, '例文のままでは、公開の準備が終わらない');
  }
});
test('予約は「希望の日時を送ってもらう」で始まる。文も、その受け方に合っている（その場で決まる、とは書かない）', () => {
  for (const [industry, slug] of Object.entries(SAMPLE_OF_INDUSTRY)) {
    const made = makeFromSample(slug, intake(industry))!; assert.ok(made.pages.flatMap((p) => p.blocks).filter((b) => b.type === 'booking').every((b) => b.data.mode === 'simple'), slug);
    assert.deepEqual(texts(made.pages).filter((t) => /その場で(?:決ま|予約)|空いている時間|空き時間|確認のメールから/.test(t)), [], slug);
  }
  const steps = makeFromSample('yuian', intake('beauty'))!.pages.flatMap((p) => p.blocks).filter((b) => b.type === 'steps').at(-1)!; assert.deepEqual((steps.data as { items: Array<{ title: string }> }).items.map((x) => x.title), ['【例】希望の日時を送る', '【例】お店からお返事します', '【例】当日']);
});
test('電話番号を入れた人にだけ、電話の案内が出る', () => {
  const on = makeFromSample('kissa', intake('restaurant', { phone: '0470-11-2222' }))!, off = makeFromSample('kissa', intake('restaurant'))!;
  assert.match(JSON.stringify(on), /お電話（0470-11-2222）でも承ります。/); assert.match(JSON.stringify(on.settings), /お電話：0470-11-2222/); assert.doesNotMatch(JSON.stringify(off), /お電話/);
});
test('使わない所を外すと、例文は 1 つも残らない。空になったページは、メニューからもリンクからも消える', () => {
  for (const [industry, slug] of Object.entries(SAMPLE_OF_INDUSTRY)) {
    const made = makeFromSample(slug, intake(industry))!, r = clearExamples(made.pages), ids = new Set(r.pages.map((p) => p.id)), gone = made.pages.filter((p) => !ids.has(p.id));
    assert.doesNotMatch(JSON.stringify(r.pages), /【例】/, slug); assert.ok(r.pages.every((p) => p.blocks.length), `${slug}：空のページ`); assert.ok(r.pages[0].blocks.some((b) => b.type === 'hero'));
    for (const g of gone) { assert.ok(!JSON.stringify(r.pages).includes(`"#${g.id}"`), `${slug}：外したページへのリンク`); assert.ok(r.removed.includes(`「${g.name}」のページ`)); }
  }
});
test('書く所が多いサイトは、分けて頼む。分けても、場所は 1 つも落ちず、重ならない。まとめた答えが、カード・流れ・お品書きにも入る', () => {
  const made = makeFromSample('kissa', intake('restaurant'))!, plan = fillPlan(made.pages, NAME), parts = fillParts(plan), ids = (x: typeof plan) => [...x.texts, ...x.lists].map((t) => t.id);
  assert.ok(parts.length >= 2); assert.deepEqual(parts.flatMap(ids).sort(), ids(plan).sort()); assert.equal(parts.filter((x) => x.hero).length, 1); assert.equal(parts.filter((x) => x.hours).length, 1); assert.deepEqual(parts.flatMap((x) => x.sections), plan.sections);
  assert.deepEqual(plan.lists.map((l) => l.type), ['cards', 'info-table', 'info-table', 'info-table', 'price-table', 'cards', 'faq']); assert.deepEqual(plan.lists.slice(1, 4).map((l) => l.section), ['飲みもの（メニュー）', '食べもの（メニュー）', '甘いもの（メニュー）'], '写真のすぐ下の表は、写真の題で呼ぶ');
  const answers = { services: 'コーヒー 500 円、あんみつ 800 円', strength: '海を見ながら、ゆっくりしてもらえます' }, about = { name: NAME, industry: '飲食店・カフェ' };
  const say = (part: typeof plan) => reviewFill(part, { catch: ['海を見ながら、ゆっくり'], texts: {}, lists: Object.fromEntries(part.lists.map((l) => [l.id, l.type === 'faq' ? [] : l.section.startsWith('食べもの') ? [] : [{ name: l.section.startsWith('甘いもの') ? 'あんみつ' : 'コーヒー', description: '海を見ながら、ゆっくりどうぞ。', price: l.section.startsWith('甘いもの') ? '800 円' : '500 円' }]])) }, about, answers)!;
  const made2 = applyFill(made.pages, plan, mergeFill(parts.map(say)) as unknown as FillResult, { name: NAME, newId: () => 'x' }), at = (page: number, type: string, n = 0) => (made2.pages[page].blocks.filter((b) => b.type === type)[n].data as { items: Array<Record<string, unknown>> }).items;
  assert.deepEqual([at(0, 'cards').length, at(0, 'cards')[0].title, at(0, 'cards')[0].text], [1, 'コーヒー', '海を見ながら、ゆっくりどうぞ。']); assert.match(String(at(0, 'cards')[0].photo), /\/studio\/samples\/kissa\//, '写真は、同じ順のものが残る');
  assert.deepEqual([at(1, 'info-table', 0), at(1, 'info-table', 2)], [[{ label: 'コーヒー', value: '500 円' }], [{ label: 'あんみつ', value: '800 円' }]]); assert.match(String(at(1, 'info-table', 1)[0].label), /【例】/, '書いていないものは、例のまま');
  const one: Page[] = [{ ...made.pages[0], blocks: made.pages[0].blocks.slice(0, 2) }]; assert.equal(fillParts(fillPlan(one, NAME)).length, 1, '少なければ、分けない');
});
test('見本を見比べて来た人：まだ質問に答えただけなら、選んだ見本で始まる。もう作ってあれば、失くさないように聞く', () => {
  const answers = { intake: { industry: 'hotel' }, site: { pages: [] as Array<{ blocks?: unknown[] }> } }, made = { intake: { industry: 'hotel' }, site: { pages: [{ blocks: [{}] }] } }, kissa = { fresh: true, industry: 'restaurant', sample: 'kissa' };
  assert.equal(arrivalDecision(answers, kissa), 'follow'); assert.equal(arrivalDecision({ ...answers, site: { pages: [{ blocks: [] }] } }, kissa), 'follow', '空のページだけ'); assert.equal(arrivalDecision(made, kissa), 'ask'); assert.equal(arrivalDecision(made, { fresh: true, industry: 'hotel', sample: 'ryokan' }), 'ask');
  assert.equal(arrivalDecision(made, { ...kissa, fresh: false }), 'open', '読み直しただけ'); assert.equal(arrivalDecision(answers, { fresh: true, industry: null, sample: null }), 'open', '何も選ばずに来た'); assert.equal(arrivalDecision(made, { fresh: true, industry: 'hotel', sample: null }), 'open', '同じ業種の続き'); assert.equal(arrivalDecision(made, { fresh: true, industry: 'dental', sample: null }), 'ask');
});
test('チャット・記事・届け先の設定は、いつもの始め方と同じ（プランに含まれていれば、サーバーが入れる。app/api/sites/route.ts）', () => {
  for (const [industry, slug] of Object.entries(SAMPLE_OF_INDUSTRY)) {
    const pick = (s: unknown) => { const x = s as Record<string, unknown>; return [x.larubot, x.laruseo, x.notifyEmail, x.gaTrackingId, x.customCss]; };
    assert.deepEqual(pick(makeFromSample(slug, intake(industry))!.settings), pick(makeStarterSite(intake(industry), 'refined').settings), slug);
  }
});
