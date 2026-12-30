import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { ALL_INDUSTRIES, cleanTrade, groupedIndustries, industryName, INDUSTRY_GROUPS, isBlogWord, OTHER_INDUSTRY, searchIndustries, topIndustries, TOP_INDUSTRIES, TRADE_MAX, tradeOf } from '../lib/industries.ts';
import { INFO_TITLE, KIND_ORDER, MORE_INDUSTRIES } from '../lib/industry-more.ts';
import { SCHEMA_TYPES } from '../lib/industry-schema.ts';
import { LARUHP_INDUSTRIES } from '../lib/laruhp-public.ts';
import { placeholderPlaces } from '../lib/publish-readiness.ts';
import { exampleFor, makeStarterSite, STARTER_EXAMPLES } from '../lib/studio-start.ts';
import { INDUSTRY_CHOICES } from '../lib/studio-schema.ts';
import { exportToHTML } from '../lib/html-export.ts';
import { stockWords } from '../lib/stock-photos.ts';

const first = (q: string) => searchIndustries(q)[0]?.value ?? null;

test('業種の一覧：IT など、よくある仕事がそろっている。値と名前は重ならない。まとまりは全部に付いている', () => {
  assert.ok(ALL_INDUSTRIES.length >= 45, String(ALL_INDUSTRIES.length));
  for (const id of ['it', 'medical', 'care', 'manufacturing', 'logistics', 'consulting', 'design', 'freelance', 'npo', 'farm', OTHER_INDUSTRY]) assert.ok(ALL_INDUSTRIES.some((x) => x.value === id), id);
  assert.equal(new Set(ALL_INDUSTRIES.map((x) => x.value)).size, ALL_INDUSTRIES.length);
  assert.equal(new Set(ALL_INDUSTRIES.map((x) => x.label)).size, ALL_INDUSTRIES.length);
  assert.deepEqual(INDUSTRY_CHOICES.map((x) => x.value), ALL_INDUSTRIES.map((x) => x.value), '制作画面の選び先と同じ');
  for (const id of LARUHP_INDUSTRIES) assert.ok(ALL_INDUSTRIES.some((x) => x.value === id), `公開している業種ページ：${id}`);
  assert.equal(groupedIndustries().reduce((n, g) => n + g.items.length, 0), ALL_INDUSTRIES.length);
  assert.ok(groupedIndustries().every((g) => g.items.length >= 4)); assert.equal(INDUSTRY_GROUPS.length, 6);
  assert.equal(topIndustries().length, 8); assert.ok(TOP_INDUSTRIES.includes('it'));
});

test('さがす：名前・言い換え・読み・長い言葉・英字の大小', () => {
  for (const [q, id] of [
    ['IT', 'it'], ['ｉｔ', 'it'], ['システム', 'it'], ['エンジニア', 'it'], ['アプリ', 'it'], ['ウェブ', 'it'], ['web', 'it'], ['ソフトウェア開発', 'it'], ['人工知能', 'it'],
    ['カフェ', 'restaurant'], ['ラーメン屋', 'restaurant'], ['渋谷のイタリアン', 'restaurant'], ['ぱん', 'bakery'], ['ケーキ屋', 'bakery'], ['いざかや', 'bar'],
    ['美容院', 'beauty'], ['びようしつ', 'beauty'], ['床屋', 'beauty'], ['ネイルサロン', 'esthetic'], ['整体', 'clinic'], ['接骨院', 'clinic'], ['はいしゃ', 'dental'], ['歯医者さん', 'dental'], ['内科', 'medical'], ['デイサービス', 'care'],
    ['工務店', 'construction'], ['リフォーム', 'construction'], ['塗装', 'construction'], ['ふどうさん', 'realestate'], ['掃除', 'cleaning'], ['便利屋', 'repair'], ['カメラマン', 'photo'],
    ['弁護士', 'legal'], ['税理士', 'accounting'], ['コンサル', 'consulting'], ['派遣', 'staffing'], ['町工場', 'manufacturing'], ['引っ越し', 'logistics'], ['農家', 'farm'],
    ['ピアノ', 'education'], ['塾', 'education'], ['保育園', 'nursery'], ['お寺', 'temple'], ['ハンドメイド', 'artist'], ['占い', 'fortune'], ['ライター', 'freelance'],
    ['花', 'flower'], ['犬', 'pet'], ['車', 'car'],
  ] as const) assert.equal(first(q), id, `「${q}」→ ${searchIndustries(q).map((x) => x.label).join(' / ') || '（なし）'}`);
  assert.deepEqual(searchIndustries(''), []); assert.deepEqual(searchIndustries('   '), []); assert.deepEqual(searchIndustries('ゼンマイ'), []);
  assert.ok(searchIndustries('サロン').length >= 2, 'いくつか当てはまる言葉は、いくつか出す');
  assert.ok(!searchIndustries('そのほか').some((x) => x.value === OTHER_INDUSTRY));
});

test('ブログ・アフィリエイトを探している言葉は、専用の始め方へ', () => {
  for (const q of ['ブログ', 'アフィリエイト', 'あふぃりえいと', '副業', '趣味ブログ', '商品紹介']) assert.ok(isBlogWord(q), q);
  for (const q of ['美容室', 'IT', 'ブ', '', '工務店']) assert.ok(!isBlogWord(q), q);
});

test('自分で書いた業種：記号・改行を外して 30 字まで。名前は、そのほかのときだけその言葉', () => {
  assert.equal(cleanTrade(' 熱帯魚の\n専門店<b> '), '熱帯魚の 専門店 b'); assert.equal(cleanTrade('あ'.repeat(80)).length, TRADE_MAX); assert.equal(cleanTrade(3), '');
  assert.equal(industryName('other', '熱帯魚の専門店'), '熱帯魚の専門店'); assert.equal(industryName('other'), ''); assert.equal(industryName('it', '熱帯魚'), 'IT・Web・システム開発');
  assert.equal(industryName('しらない'), ''); assert.equal(industryName(null), '');
  assert.equal(tradeOf({ trade: ' 占い ' }), '占い'); assert.equal(tradeOf(null), ''); assert.equal(tradeOf({ trade: 1 }), '');
});

test('足した業種の中身：3 つずつ・【例】で始まる・数字や約束の言い方が無い・型と絵がある', () => {
  const names = new Set<string>();
  assert.deepEqual(Object.keys(MORE_INDUSTRIES).filter((id) => !ALL_INDUSTRIES.some((x) => x.value === id)), []);
  assert.deepEqual(ALL_INDUSTRIES.map((x) => x.value).filter((id) => !STARTER_EXAMPLES[id]), [OTHER_INDUSTRY], '見本の無い業種は「そのほか」だけ');
  for (const [id, m] of Object.entries(MORE_INDUSTRIES)) {
    assert.equal(m.services.items.length, 3, id); assert.equal(m.features.items.length, 3, id); assert.equal(m.faq.length, 3, id); assert.equal(m.stock.length, 6, id);
    for (const [title, text] of [...m.services.items, ...m.features.items, ...(m.flow?.items ?? [])]) {
      assert.match(text, /^【例】/, `${id}：${title}`); assert.ok(title.length <= 16, `${id}：${title}`);
      assert.doesNotMatch(`${title}${text}`, /\d|必ず|保証|満足|実績|日本一|No\.?1|治り|完治|絶対/, `${id}：${title}${text}`);
    }
    assert.match(m.intro, /^【例】/, id); assert.match(m.fill, /^例：/, id);
    assert.ok(SCHEMA_TYPES.some((t) => t.value === m.schema), `${id}：${m.schema}`);
    assert.ok(KIND_ORDER[m.kind].includes('contact'), id); assert.deepEqual(stockWords(id), [...m.stock]);
    if (!m.example) { assert.equal(id, OTHER_INDUSTRY); assert.equal(exampleFor(id).name, 'あなたの屋号'); continue; }
    assert.ok(!names.has(m.example.name), m.example.name); names.add(m.example.name);
    assert.ok(existsSync(new URL(`../public/studio/placeholders/${id}.webp`, import.meta.url)), `${id}：絵が無い（node tools/studio-placeholders.mjs）`);
  }
});

test('はじめの下書き（足した業種ぜんぶ × 4 つの目的）：節の順・流れ・会社概要・営業時間が 2 つ並ばない・公開の前に止まる', () => {
  for (const [id, m] of Object.entries(MORE_INDUSTRIES)) for (const goal of ['contact', 'booking', 'visit', 'buy'] as const) {
    const s = makeStarterSite({ industry: id, name: 'みほん商店', area: '東京都足立区', audience: '', description: '', goal }, 'refined');
    const blocks = s.pages[0].blocks, types = blocks.map((b) => b.type), at = `${id}・${goal}`;
    assert.equal(types[0], 'hero', at); assert.equal(new Set(blocks.map((b) => b.id)).size, blocks.length, `${at}：節の番号が重なっている`);
    assert.equal(types.filter((t) => t === 'steps').length, m.flow ? 1 : 0, at);
    assert.equal(types.includes('info-table'), !!INFO_TITLE[m.kind], at);
    if (INFO_TITLE[m.kind]) { const rows = blocks.find((b) => b.type === 'info-table')!.data.items as Array<{ label: string; value: string }>; assert.equal(rows[0].value, 'みほん商店'); assert.match(rows[1].value, /^東京都足立区\n【例】/); }
    // 営業時間は、節か、来店の案内か、どちらか 1 つ
    assert.ok((JSON.stringify(blocks).match(/"営業時間"/g) ?? []).length <= 1, `${at}：営業時間が 2 つ`);
    assert.ok(placeholderPlaces(s.pages as never).length > 0, `${at}：例文が残っているのに、公開の前に止まらない`);
    // 見出しのすぐ下に中身がある
    blocks.forEach((b, i) => { if (b.type === 'heading') assert.ok(blocks[i + 1] && blocks[i + 1].type !== 'heading', `${at}：空の見出し ${String(b.data.text)}`); });
    if (goal === m.goal) assert.ok(exportToHTML(s.pages, s.pages[0].seo!, { ...s.settings, animLevel: 'none' } as never, s.name, { name: s.name, industry: id }).includes('みほん商店'), at);
  }
});
