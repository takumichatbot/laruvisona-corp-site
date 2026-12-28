import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bodyWords, extraTexts, isFixedWord, pageWords, siteWords, translateWord } from '../lib/site-words.ts';
import { BLOCK_DEFS } from '../lib/studio-schema.ts';
import { htmlTexts } from '../lib/translate-apply.ts';
import { collectTexts } from '../lib/translate-site.ts';
import { exportToHTML } from '../lib/html-export.ts';
import { customerBookingMail, reminderBookingMail, shopOf } from '../lib/scheduling/mail.ts';

/* 訳したページ（?lang=）で、部品があとから出す言葉（2026-12-27） */
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const t = (lang: 'en' | 'zh' | 'ko', text: string, attr = false, map: Record<string, string> = {}) => translateWord(siteWords(lang, map), text, attr);

test('決まった言葉：押したあとの文・欄の見本を、3 つの言葉で。前後の空白と改行の違いは見ない', () => {
  assert.deepEqual((['en', 'zh', 'ko'] as const).map((l) => t(l, '送信中...')), ['Sending…', '正在发送…', '보내는 중…']);
  assert.equal(t('en', '\n   現在販売中の商品は ありません '), null, '違う文は訳さない');
  assert.equal(t('en', '\n  現在販売中の商品はありません '), 'No products are on sale right now.');
  assert.deepEqual([t('en', 'メニュー', true), t('en', 'メニュー')], ['Menu', 'Service'], '読み上げの名前と、予約の欄では訳が違う');
  assert.equal(t('en', 'こんにちは'), null);
});

test('数・曜日・名前が入る言葉', () => {
  assert.equal(t('en', '1/6(水)'), 'Jan 6 (Wed)'); assert.equal(t('zh', '1月6日(水)'), '1月6日（周三）'); assert.equal(t('ko', '12月27日(日) 14:00'), '12월 27일 (일) 14:00');
  assert.equal(t('en', '1/6(水) 14:00 — カット で予約します', false, { カット: 'Haircut' }), 'Your booking: Jan 6 (Wed), 14:00 — Haircut');
  assert.deepEqual([t('en', '残3'), t('en', '残り3件'), t('en', 'カート 2点'), t('en', '3,300円')], ['3 left', '3 left', 'Cart (2)', '¥3,300']);
  assert.deepEqual([t('en', '朱色（+¥100）', false, { 朱色: 'Vermilion' }), t('en', '（Mサイズ）', false, { 'Mサイズ': 'Size M' })], ['Vermilion (+¥100)', ' (Size M)'], '商品の種類と、差額');
  assert.equal(t('en', 'お名前を確認してください'), 'Please check: Name', '断りの文の中の、欄の名前も');
  assert.equal(t('en', '「手ぬぐい」の在庫が不足しています（残り2件）', false, { 手ぬぐい: 'Towel' }), '“Towel” does not have enough stock (2 left).');
  assert.match(t('en', 'アクセスの様子を知るために、Cookie を使っています（Google アナリティクス・Microsoft Clarity）。「拒否」を押すと、使いません。')!, /\(Google Analytics, Microsoft Clarity\)/);
});

test('どの行も、3 つの言葉がそろっていて、日本語（かな）が残っていない', () => {
  for (const lang of ['en', 'zh', 'ko'] as const) {
    const w = siteWords(lang, null);
    for (const [ja, tr] of Object.entries(w.words)) assert.ok(typeof tr === 'string' && !/[ぁ-んァ-ヶ]/.test(tr), `${lang}：${ja} → ${tr}`);
    for (const [src, to] of w.patterns) { assert.doesNotThrow(() => new RegExp(src)); assert.ok(!/[ぁ-んァ-ヶ]/.test(to), `${lang}：${src} → ${to}`); }
  }
});

test('お店の言葉は、保存してある翻訳から：本文でもう差し替えた文は渡さない（押したあとに出る言葉は渡す）', () => {
  const settings = { translations: { en: { map: { '川沿いの宿': 'Riverside Inn', '宿に聞く': 'Ask us', '冬の割引': 'Winter sale' } }, zh: { map: {} } } };
  const html = "<h1>川沿いの宿</h1><button>宿に聞く</button><script>b.textContent='宿に聞く'</script>";
  const en = pageWords(settings, 'en', html);
  assert.deepEqual(en.langs, ['en'], '中身の無い言葉は、訳したことにしない');
  assert.deepEqual([en.words!.words['川沿いの宿'], en.words!.words['宿に聞く'], en.words!.words['冬の割引']], [undefined, 'Ask us', 'Winter sale']);
  assert.equal(pageWords(settings, 'en').words!.words['川沿いの宿'], 'Riverside Inn', '予約・ショップのページには、全部渡す');
  for (const lang of ['zh', 'ja', 'fr', null, undefined]) assert.equal(pageWords(settings, lang).words, null, String(lang));
  assert.deepEqual(pageWords(null, 'en'), { words: null, langs: [] });
});

test('訳すもとに、ポップアップ・商品・予約のメニューも入れる（止めているものは入れない）', () => {
  const settings = {
    popups: [{ enabled: true, title: '冬の割引', body: '平日は一割引き', buttonText: '見る' }, { enabled: false, title: '夏の割引' }],
    products: [{ name: '手ぬぐい', description: '宿の柄です', category: '雑貨', variantLabel: '色', variants: [{ name: '藍色' }] }, { name: '売らない品', active: false }, null, 'x'],
  };
  assert.deepEqual(extraTexts(settings), ['冬の割引', '平日は一割引き', '見る', '手ぬぐい', '宿の柄です', '雑貨', '色', '藍色']);
  assert.deepEqual(collectTexts({ name: '川沿いの宿', settings_json: settings }, ['館内の見学', 'Room A']).slice(-2), ['藍色', '館内の見学'], '日本語の無い名前は訳さない');
  assert.deepEqual(extraTexts(null), []);
});

test('ほかの言葉を勧めるのは、ブラウザの言葉が日本語でない人だけ（訳していない言葉の人には、英語があれば英語）', () => {
  const src = read('components/SiteWords.tsx'), body = /export function offerLang\(wants: readonly string\[\], langs: string\[\]\): string \| null \{([\s\S]*?)\n\}/.exec(src)![1];
  const offerLang = new Function('wants', 'langs', body) as (wants: string[], langs: string[]) => string | null;
  const all = ['en', 'zh', 'ko'];
  assert.deepEqual([offerLang(['en-US'], all), offerLang(['zh-TW', 'en'], all), offerLang(['ko-KR'], ['en']), offerLang(['fr-FR'], all), offerLang(['fr-FR'], ['ko'])], ['en', 'zh', 'en', 'en', null]);
  assert.deepEqual([offerLang(['ja', 'en-US'], all), offerLang(['ja-JP'], all), offerLang([], all)], [null, null, null], '日本語の人には出さない');
});

test('配線：訳してあるサイトの、公開ページ・予約・ショップにだけ置く。予約のページの URL に、言葉を残す', () => {
  for (const p of ['app/hp/[slug]/page.tsx', 'app/hp/[slug]/reserve/page.tsx', 'app/hp/[slug]/shop/page.tsx']) assert.match(read(p), /langs\.length > 0 && <SiteWords words=\{words\} langs=\{langs\}/, p);
  assert.doesNotMatch(read('components/scheduling/PublicBooking.tsx').replace(/const here = [\s\S]*?\n\};/, ''), /location\.pathname/);
  assert.match(read('app/api/hp/scheduling/link/route.ts'), /isTranslationLocale\(lang\)\) to\.searchParams\.set\("lang", lang\)/);
});

/** 部品が出す言葉が、表にそろっているか（言い回しを変えたら、訳も足す） */
const JP = /[ぁ-んァ-ヶ一-龠]/;
const missing = (list: Iterable<string>) => { const w = siteWords('en', null); return [...new Set([...list].map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => JP.test(x)))].filter((x) => translateWord(w, x) === null && translateWord(w, x, true) === null); };

test('予約のページの言葉は、全部そろっている', () => {
  const src = read('components/scheduling/PublicBooking.tsx').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '').replace(/^[\s\S]*?export default function/, '');
  const said = [...src.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]).concat([...src.matchAll(/[>}]([^<>{}"=;()]*)[<{]/g)].map((m) => m[1]));
  assert.ok(said.filter((x) => JP.test(x)).length > 60);
  assert.deepEqual(missing(said), []);
  const server = read('lib/scheduling/server.ts'), errors = /const names[\s\S]*?\n {2}\};/.exec(server)![0];
  const shopOnly = ['事前決済の金額を確認してください', '別の画面で設定が変わりました。読み直してから保存してください', '今後の予約があるメニュー・担当者・設備は削除できません', '固定枠に今後の予約が残っています。対応を終えてから切り替えてください'];   // お店の人にだけ出る
  assert.deepEqual(missing([...errors.matchAll(/"([^"\n]*)"/g)].map((m) => m[1])).filter((x) => !shopOnly.includes(x)), []);
});

test('公開ページの部品が、押したあと・あとから出す言葉と、欄の見本は、全部そろっている', () => {
  const X = 'https://example.com/a.jpg';
  const data: Record<string, Record<string, unknown>> = {
    hero: { heading: 'A', bgVideo: 'https://example.com/a.mp4' }, gallery: { images: [{ url: X }, { url: X }], items: [{ url: X }] }, slides: { items: [{ image: X, title: 'A' }, { image: X, title: 'B' }] }, booking: { heading: 'A', buttonText: 'A' },
    contact: { heading: 'A', buttonText: 'A' }, newsletter: { heading: 'A', buttonText: 'A' }, 'member-gate': { heading: 'A', content: 'A' }, news: { heading: 'A' }, 'shop-grid': { heading: 'A' }, 'shop-item': { productId: 'p1' }, instagram: { heading: 'A' }, testimonials: { items: [{ name: 'A', text: 'B', rating: 4 }] },
  };
  const kinds: Array<[string, Record<string, unknown>]> = [...Object.entries(data), ['booking', { heading: 'A', mode: 'calendar', buttonText: 'A' }], ['contact', { heading: 'A', formType: 'multi', buttonText: 'A' }], ['contact', { heading: 'A', formType: 'step', buttonText: 'A' }]];
  const said: string[] = [];
  for (const [type, d] of kinds) {
    const html = exportToHTML([{ id: 'p1', name: 'P', path: '/', blocks: [{ id: 'b1', type, data: d }] }] as never, { title: 'T', description: 'D' } as never, {} as never, 'S', { siteId: 'x', slug: 'x' });
    for (const m of html.matchAll(/\s(?:placeholder|aria-label|title)="([^"]*)"/g)) said.push(m[1]);
    for (const m of html.matchAll(/<script(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/g)) {
      const js = m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const q of js.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) for (const text of q[1].split(/<[^>]*>|^[^<]*">|<[^>]*$/)) said.push(text);
    }
  }
  // 編集画面のプレビューだけに出る文・前後の文と一緒に 1 つの文になるもの（型で訳す）・お店の人にしか見えないもの
  const parts = /^(公開したページでは、|カート$|点$|月$|日の$|をフォロー$|残$|月火水木金土日|[日月火水木金土]$|※ ご予約時に予約金 ¥$|のお支払いが必要です$|で予約します$|ご予約$|：$|メニュー$|希望日$|希望の時間$|Instagram の投稿)/;
  assert.ok(said.filter((x) => JP.test(x)).length > 60);
  assert.deepEqual(missing(said).filter((x) => !parts.test(x)), []);
});

test('予約のメール：訳してあるサイトでは、その言葉で確かめ・変更できるリンクを付ける（訳していないサイト・取り消したあとは付けない）', () => {
  process.env.BOOKING_LINK_SECRET = 'x'.repeat(40);
  const row = { id: 'a1a1a1a1-1111-4111-8111-111111111111', name: 'Taro', email: 't@example.com', service_name: '見学', staff_name: '女将', starts_at: '2026-09-15T01:00:00Z', ends_at: '2026-09-15T02:00:00Z' };
  const site = { id: 's', name: '川沿いの宿', slug: 'yado', custom_domain: null, settings_json: { translations: { en: { map: { 宿: 'Inn' } }, ko: { map: { 宿: '숙소' } }, zh: { map: {} } } } };
  const m = customerBookingMail(row, 'created', shopOf(site));
  assert.match(m.text, /in English\nhttps:\/\/[^\s]+\/hp\/yado\/reserve\?lang=en#booking=a1a1a1a1/); assert.match(m.text, /한국어로[^\n]*\n[^\s]+\?lang=ko#/); assert.doesNotMatch(m.text, /中文/);
  assert.match(m.html, /<a href="[^"]+\?lang=en#booking=[^"]+" lang="en"/);
  assert.match(reminderBookingMail(row, '24h', shopOf(site), new Date('2026-09-14T00:50:00Z')).text, /\?lang=en#/);
  for (const other of [customerBookingMail(row, 'cancel', shopOf(site)), customerBookingMail(row, 'created', shopOf({ ...site, settings_json: {} }))]) assert.doesNotMatch(other.text + other.html, /lang=(en|ko)|in English/);
});

test('本文を差し替える表：部品の決まった言葉は、AI の訳より先（スクリプトが動くのを待たない）。お店の言葉は、保存してある訳', () => {
  const map = bodyWords('en', { 必須: 'Mandatory!!', 川沿いの宿: 'Riverside Inn' });
  assert.deepEqual([map['必須'], map['川沿いの宿'], map['送信する']], ['Required', 'Riverside Inn', 'Send']);
  assert.deepEqual(bodyWords(null, { a: 'b' }), { a: 'b' }); assert.ok(isFixedWord(' 必須 ') && !isFixedWord('川沿いの宿'));
});

test('どの部品の決まった言葉にも、訳がある（部品を足して、訳を忘れたら、ここで分かる）', () => {
  const JP = /[ぁ-んァ-ヶ一-龠]/, known = siteWords('en', null), miss = new Set<string>();
  type Field = { key: string; type: string; options?: Array<string | { value: string }>; item?: Field[] };
  const val = (f: Field): unknown => (f.type === 'image' ? '/a.webp' : f.type === 'select' ? (typeof f.options?.[0] === 'string' ? f.options[0] : f.options?.[0]?.value) : f.type === 'toggle' ? true : f.type === 'number' ? 300 : f.type === 'color' ? '#ffffff' : 'Text');
  const run = (type: string, data: Record<string, unknown>) => {
    const html = exportToHTML([{ id: 'p1', name: 'Top', path: '/', seo: {}, blocks: [{ id: 'h', type: 'hero', data: { heading: 'Hello' } }, { id: `b-${type}`, type, data }] }] as never, { title: 'Shop', description: 'd' } as never, { design: {}, animLevel: 'none' } as never, 'Shop', { name: 'Shop', siteId: '3f4a1b2c-1111-4222-8333-444455556666', slug: 'shop' } as never);
    for (const x of htmlTexts(html)) if (JP.test(x) && translateWord(known, x) === null) miss.add(`${type}｜${x}`);
    for (const m of html.matchAll(/\s(?:placeholder|aria-label|title|alt|aria-roledescription)="([^"]*)"/g)) if (JP.test(m[1]) && translateWord(known, m[1], true) === null) miss.add(`${type}｜（属性）${m[1]}`);
  };
  for (const [type, def] of Object.entries(BLOCK_DEFS as unknown as Record<string, { fields: Field[] }>)) {
    const data: Record<string, unknown> = {};
    for (const f of def.fields) {
      if (f.item) { const row: Record<string, unknown> = Object.fromEntries(f.item.map((i) => [i.key, val(i)])); if (type === 'contact') row.type = 'text'; if (type === 'testimonials') row.rating = 5; data[f.key] = [row, { ...row }]; } else data[f.key] = f.type === 'list' ? ['Text', '/a.webp'] : val(f);
    }
    if (type === 'map') data.embedUrl = 'https://www.google.com/maps/embed?x'; if (type === 'video') data.url = 'https://youtu.be/x'; if (type === 'gallery') data.images = [{ src: '/a.webp' }, { src: '/b.webp' }]; if (type === 'instagram') data.photos = ['/a.webp'];
    run(type, data);
    if (type === 'booking') for (const mode of ['simple', 'schedule', 'calendar']) run(type, { ...data, mode });
    if (type === 'contact') {
      const d = { ...data }; delete d.items;
      run(type, { ...d, multiStep: true, typeOptions: ['A'], extraFields: ['company', 'date', 'budget', 'prefer_contact'] });
      run(type, { ...d, items: ['name', 'email', 'tel', 'text', 'textarea', 'date', 'datetime', 'select', 'radio', 'checkbox', 'consent', 'notice'].map((x) => ({ label: 'L', type: x, required: x !== 'tel', choices: 'A\nB', url: '/p' })) });
    }
  }
  // 制作の画面の中にだけ出る、見本の札（公開のページには出ない）
  const preview = /^(?:news|shop-grid)｜/;
  assert.deepEqual([...miss].filter((x) => !preview.test(x)), []);
});
