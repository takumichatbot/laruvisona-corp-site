import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoDescription } from '../lib/auto-description';
import { schemaTypeFor, INDUSTRY_SCHEMA_TYPE } from '../lib/industry-schema';
import { INDUSTRY_CHOICES } from '../lib/studio-schema';
import { exportToHTML } from '../lib/html-export';
import { INDUSTRIES } from '../lib/laruhp-facts';
import type { Block, SEOSettings, SiteSettings } from '../types/laruHP';

const seo: SEOSettings = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const settings = { colorScheme: 'professional-blue', style: '', designStyle: 'modern', larubot: false, laruseo: false, fontFamily: 'noto', customCss: '', accentColor: '#f59e0b', heroLayout: 'center', headerStyle: 'solid', animLevel: 'subtle' } as unknown as SiteSettings;

test('説明文が空でも、本文から作って空タグで公開しない', () => {
  const blocks = [
    { id: 'h', type: 'hero', data: { heading: '結い庵', subheading: '東京都国立市の、予約制のヘアサロンです。' } },
    { id: 'p', type: 'paragraph', data: { text: '朝のお手入れが楽になる切り方を、髪質を見てから決めます。' } },
  ] as unknown as Block[];
  const desc = autoDescription(blocks, '結い庵');
  assert.ok(desc.length > 10);
  assert.match(desc, /予約制のヘアサロン/);

  const html = exportToHTML([{ id: 'page-main', name: 'トップ', path: '/', blocks, seo }], seo, settings, '結い庵');
  assert.doesNotMatch(html, /<meta name="description" content="">/, '空の説明文で公開している');
  assert.match(html, /<meta name="description" content="[^"]{10,}"/);
});

test('自分で書いた説明文があれば、必ずそちらを使う', () => {
  const blocks = [{ id: 'p', type: 'paragraph', data: { text: '本文から作られるはずの文章です。' } }] as unknown as Block[];
  const own: SEOSettings = { ...seo, title: '結い庵', description: '自分で書いた説明文' };
  const html = exportToHTML([{ id: 'page-main', name: 'トップ', path: '/', blocks, seo: own }], own, settings, '結い庵');
  assert.match(html, /<meta name="description" content="自分で書いた説明文">/);
  // 本文は当然ページに出るので、見るのは meta タグの中身だけ
  const meta = /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '';
  assert.equal(meta, '自分で書いた説明文');
});

test('説明文が空なら、SEO設定の紹介文を使う（1 ページ目だけ）。見本の文は使わない', () => {
  const blocks = (text: string) => [{ id: 'p', type: 'paragraph', data: { text } }] as unknown as Block[];
  const meta = (html: string) => /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '';
  const pages = [{ id: 'main', name: 'トップ', path: '/', blocks: blocks('本文から作られる文章です。'), seo }, { id: 'menu', name: 'メニュー', path: '/menu', blocks: blocks('カットとカラーの料金です。'), seo }];
  const out = exportToHTML(pages, seo, { ...settings, businessInfo: { description: ' 国立駅から歩いて 3 分の、\n予約制のヘアサロンです。 ' } } as never, '結い庵');
  assert.equal(meta(out), '国立駅から歩いて 3 分の、 予約制のヘアサロンです。');
  assert.match(out, /カットとカラーの料金です/); assert.match(/var LHP_SEO=(.*);/.exec(out)?.[1] ?? '', /"menu":\{[^}]*カットとカラーの料金です/, 'ほかのページは、そのページの本文から');
  assert.equal(meta(exportToHTML([{ ...pages[0], seo: { ...seo, title: '結い庵', description: '自分で書いた説明文' } }], seo, { ...settings, businessInfo: { description: '紹介文です。' } } as never, '結い庵')), '自分で書いた説明文');
  assert.match(meta(exportToHTML([pages[0]], seo, { ...settings, businessInfo: { description: '紹介文を入力してください' } } as never, '結い庵')), /本文から作られる/);
});

test('構造化データ：営業時間は Google が読む形・電話は国番号つき・都道府県を分ける・schema.org に無い業種は正しい型に', async () => {
  const { buildJsonLd, intlPhone } = await import('../lib/site-jsonld.ts');
  const { SCHEMA_TYPES, schemaTypeOf } = await import('../lib/industry-schema.ts');
  const ld = (bi: object, industry?: string) => JSON.parse(buildJsonLd('結い庵', 'https://yui.example', {}, bi as never, industry)) as Record<string, unknown>;
  const a = ld({ type: 'SpaOrBeautyBusiness', phone: '042-000-1234', city: '東京都国立市', address: '中1-2-3', openingHours: ['Mo-We,Fr 10:00-19:00', 'Sa 18:00-02:00'] });
  assert.equal(a['@type'], 'DaySpa'); assert.equal(a.telephone, '+81-42-000-1234');
  assert.deepEqual(a.address, { '@type': 'PostalAddress', streetAddress: '中1-2-3', addressRegion: '東京都', addressLocality: '国立市', addressCountry: 'JP' });
  assert.deepEqual(a.openingHoursSpecification, [
    { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Friday'], opens: '10:00', closes: '19:00' },
    { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Saturday'], opens: '18:00', closes: '02:00' },
  ]);
  assert.equal('openingHours' in a, false);
  const odd = ld({ openingHours: ['Mo 09:00-10:00', '年末は休み'] }, 'beauty');
  assert.deepEqual(odd.openingHours, ['Mo 09:00-10:00', '年末は休み'], '読めない行があるときは、以前のまま');
  assert.equal(odd['@type'], 'BeautySalon');
  assert.equal(schemaTypeOf('そんな型は無い', 'dental'), 'Dentist'); assert.equal(schemaTypeOf(undefined), 'LocalBusiness');
  // 選び先は、重ならず、15 業種のどれを選んでいても、その型が選び先にある
  assert.equal(new Set(SCHEMA_TYPES.map((t) => t.value)).size, SCHEMA_TYPES.length); assert.equal(new Set(SCHEMA_TYPES.map((t) => t.label)).size, SCHEMA_TYPES.length);
  for (const t of Object.values(INDUSTRY_SCHEMA_TYPE)) assert.ok(SCHEMA_TYPES.some((x) => x.value === t), t);
  assert.equal(intlPhone('（03）1234-5678'), '+81-3-1234-5678'); assert.equal(intlPhone('0120-000-000'), '+81-120-000-000'); assert.equal(intlPhone('+81 3 1234 5678'), '+81 3 1234 5678'); assert.equal(intlPhone('110'), '110');
});

test('説明文は文の途中で切らない', () => {
  const blocks = [{ id: 'p', type: 'paragraph', data: { text: 'あ'.repeat(60) + '。' + 'い'.repeat(80) + '。' } }] as unknown as Block[];
  const desc = autoDescription(blocks, '店');
  assert.ok(desc.length <= 110);
  assert.ok(desc.endsWith('。') || desc.endsWith('…'));
});

test('本文が何も無くても、空文字を返さない', () => {
  assert.equal(autoDescription([], '結い庵'), '結い庵のホームページです。');
});

test('構造化データの業種が、売っている15業種すべてに対応している', () => {
  for (const industry of INDUSTRIES) {
    const type = schemaTypeFor(industry.id);
    assert.notEqual(type, 'LocalBusiness', `${industry.id}（${industry.name}）が汎用のLocalBusinessに落ちている`);
  }
  for (const { value } of INDUSTRY_CHOICES) assert.ok(INDUSTRY_SCHEMA_TYPE[value], `${value}：制作画面で選べる業種に、型が決まっていない`);
  assert.equal(Object.keys(INDUSTRY_SCHEMA_TYPE).length, INDUSTRY_CHOICES.length);
  assert.equal(schemaTypeFor(null), 'LocalBusiness');
  assert.equal(schemaTypeFor('知らない業種'), 'LocalBusiness');
});

test('空の項目を構造化データに出さない', async () => {
  /*
    2026-09-17まで、店舗の構造化データは**2箇所から出ていた。**
      公開HTML（lib/html-export.ts）… 住所も電話もいつも空、
        URLは必ず laruvisona.jp/hp/<slug>（独自ドメインでもこちらを名乗る）
      配信するページ（app/hp/[slug]）… 住所も営業時間も独自ドメインも入った正しいもの
    検索側には、食い違う店舗情報が2件見えていた。

    正しいほうへ寄せ、作る所を lib/site-jsonld.ts に出した。
    この検査もそちらへ移す（業種→型の対応も、そちらへ持っていった）。
  */
  const { buildJsonLd } = await import('../lib/site-jsonld.ts');
  const json = buildJsonLd('常盤台不動産', 'https://tokiwadai.example', {}, {} as never, 'realestate');
  assert.match(json, /"@type": ?"RealEstateAgent"/);
  assert.doesNotMatch(json, /"url": ?""/, '空文字のURLは「URLが無い」ではなく「空がURL」と読まれる');
  assert.doesNotMatch(json, /"telephone": ?""/);
  assert.doesNotMatch(json, /"address"/, '中身の無い住所を出している');
});

test('店舗の構造化データを、2箇所から出さない', () => {
  // 出どころが2つあると、食い違った瞬間に検索側が混乱する。
  const blocks = [{ id: 'h', type: 'hero', data: { heading: '常盤台不動産' } }] as unknown as Block[];
  const html = exportToHTML([{ id: 'page-main', name: 'トップ', path: '/', blocks, seo }], seo, settings, '常盤台不動産', { industry: 'realestate' });
  assert.doesNotMatch(html, /application\/ld\+json/, '公開HTMLに焼き込みが残っている');
});

test('案内ページで売っている機能に、制作スタジオから届く導線がある', async () => {
  const fs = await import('node:fs');
  const read = (p: string) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  // 「AIによる文章と画像の生成」
  const imageField = read('components/studio/ImageField.tsx');
  assert.match(imageField, /\/api\/ai\/image/, 'AI画像生成が旧エディタにしか無い状態に戻っている');
  // 「Google Analytics 連携」
  const studio = read('app/laruHP/studio/page.tsx');
  assert.match(studio, /gaTrackingId/, '測定IDを入れる場所が制作スタジオに無い');
});

test('LARUbotの用意を、黙って飛ばさない', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../lib/larubot-provision.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /if \(!process\.env\.LARU_HP_API_SECRET\) return;/,
    '鍵が無いときに無言で戻ると、課金済みなのにボットが付かない失敗が誰にも見えない');
  assert.match(src, /LARU_HP_API_SECRET が未設定/);
});
