import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APP_SERVICES, CALL_EXTRAS, CALL_NUMBER_FEE, LARU_APP } from '../lib/laru-app';
import { AI_REPLIES_PER_MONTH } from '../lib/laruhp-facts';

// アプリの紹介ページ（laruvisona.jp/app。2026-12-26）：書いてある事実が、アプリ・ストア・HP の料金の決まりと食い違わないこと
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
type Hot = { label: string; to: string; x: number; y: number; w: number; h: number };
const SCREENS = JSON.parse(read('lib/laru-app-screens.json')) as Record<string, { hot: Hot[]; mark?: Record<string, unknown>; top: string[] }>;

test('値段：ストアに登録した値段（products.json）と同じ。品目の抜けも無い', (t) => {
  const file = process.env.LARU_PRODUCTS_JSON || new URL('../mobile/store/play/products.json', import.meta.url);
  if (!fs.existsSync(file)) return t.skip('この枝には、アプリの products.json が無い（アプリの枝で確かめる）');
  const store = new Map<string, number>();
  const walk = (v: unknown) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { const o = v as Record<string, unknown>; if (typeof o.productId === 'string' && typeof o.yen === 'number') store.set(o.productId, o.yen); Object.values(o).forEach(walk); } };
  walk(JSON.parse(fs.readFileSync(file, 'utf8')));
  // 番号の用意代は、アプリで取り始めた日から（live）載せる。値段は、先にそろえておく
  const page = [...APP_SERVICES.flatMap((s) => s.plans), ...CALL_EXTRAS, CALL_NUMBER_FEE];
  for (const p of page) assert.equal(p.yen, store.get(p.id), p.id);
  // オプション（営業電話など）のほかは、全部のプランが並ぶ
  assert.deepEqual([...store.keys()].filter((k) => !k.startsWith('call_option_')).sort(), page.map((p) => p.id).sort());
});

test('AI の返事の回数：HP の料金ページと同じ数字（lib/laruhp-facts.ts）', () => {
  const what = (id: string) => APP_SERVICES.flatMap((s) => s.plans).find((p) => p.id === id)?.what ?? '';
  assert.match(what('hp_lite'), new RegExp(`月 ${AI_REPLIES_PER_MONTH.lite} 回まで`));
  assert.match(what('hp_hp_bot'), new RegExp(`月 ${AI_REPLIES_PER_MONTH.hpBot} 回まで`));
});

test('各サービスのひとことは、ストアの説明文と同じ言葉（言い換えない）', () => {
  assert.deepEqual(APP_SERVICES.map((s) => s.tagline), ['出られない電話に、AIが出て受け付けます。', 'SaaS 4つ分の機能を、LARUbotひとつに。', 'その仕事に、ふさわしいホームページを。', 'SEOコンテンツ運用を、AIで効率化する。']);
});

test('画面の写し：使う分がそろっていて、押せる所の行き先が全部ある。案内の文も全部ある', () => {
  const tryPhone = read('components/laru-app/TryPhone.tsx'), day = read('components/laru-app/Day.tsx');
  for (const [name, s] of Object.entries(SCREENS)) {
    assert.ok(fs.existsSync(new URL(`../public/laru-app/s/${name}.webp`, import.meta.url)), `写しが無い：${name}`);
    assert.match(tryPhone, new RegExp(`(^|\\s)'?${name}'?: \\{ say: `, 'm'), `案内の文が無い：${name}`);
    for (const h of s.hot) {
      assert.ok(SCREENS[h.to], `行き先が無い：${name} の「${h.label}」→ ${h.to}`);
      assert.ok(h.x >= 0 && h.y >= 0 && h.x + h.w <= 100.5 && h.y + h.h <= 100.5, `はみ出し：${name} の「${h.label}」`);
    }
  }
  for (const m of day.matchAll(/name: '([a-z-]+)'(?:, mark: '([a-z]+)')?/g)) {
    assert.ok(SCREENS[m[1]], m[1]);
    if (m[2]) assert.ok(SCREENS[m[1]].mark?.[m[2]], `目印が無い：${m[1]} の ${m[2]}`);
  }
  // すすめる順に押していくと、どの体験も終わりまで行ける
  const next = Object.fromEntries([...tryPhone.matchAll(/'?([a-z-]+)'?: \{ say: '[^']*'(?:, next: '([a-z-]+)')?/g)].map((m) => [m[1], m[2] ?? null]));
  for (const from of ['home', 'call', 'chat', 'hp', 'seo']) {
    let at: string | null = from; const seen: string[] = [];
    while (at && !seen.includes(at)) { seen.push(at); const to: string | null = next[at]; if (to) assert.ok(SCREENS[at].hot.some((h) => h.to === to), `${at} から ${to} へ、押せる所が無い`); at = to; }
    assert.ok(seen.length > 1, from);
  }
});

test('知らせの文：アプリが端末に出すものと同じ', () => {
  const hero = read('components/laru-app/Hero.tsx').replace(/', '/g, ''), push = read('lib/laru-auth/activity-push.ts');
  for (const text of ['電話の受付が 1 件あります。', 'チャットで、担当者を待っているお客さまがいます。', '記事ができました。']) { assert.ok(hero.includes(text), text); assert.ok(push.includes(text), text); }
  assert.ok(hero.includes('新しい受付内容をアプリで確認してください。') && read('app/api/contact/route.ts').includes('新しい受付内容をアプリで確認してください。'));
});

test('ストアの行き先：アプリの番号・パッケージと合っている', () => {
  assert.ok(LARU_APP.ios.url.endsWith(`/id${LARU_APP.ios.appId}`));
  assert.ok(LARU_APP.android.url.endsWith(`id=${LARU_APP.android.packageName}`));
  assert.ok(fs.existsSync(new URL('../public/laru-app/og.jpg', import.meta.url)));
});

test('たどり着ける道：サイトマップと、会社のサイトの下の帯（トップ・ほかのページ）から', () => {
  assert.match(read('app/sitemap.ts'), /\$\{base\}\/app`/);
  for (const p of ['components/company/CompanyFooter.tsx', 'components/immersive/CompanyExperience.tsx']) assert.match(read(p), /<Link href="\/app"/, p);
});

test('商標の断り：Apple・Google の名前を使うので、ページの中に 1 回だけ置く', () => {
  const page = read('app/app/page.tsx');
  assert.equal((page.match(/\{CREDIT\}/g) ?? []).length, 1);
  for (const x of ['Apple Inc. の商標です', 'アイホン株式会社', 'Apple Inc. のサービスマークです', 'Google LLC の商標です']) assert.ok(page.includes(x), x);
});

test('スマホの下の帯：相談のボタン（LARUbot）は、帯のすぐ上に置く（「入手」に重ならない）', () => {
  const css = read('components/laru-app/laru-app.css'), bar = /\.la-sticky \{ position: fixed;[^}]*\}/.exec(css)?.[0] ?? '', w = read('components/LarubotWidget.tsx');
  const bottom = Number(/bottom: calc\((\d+)px/.exec(bar)?.[1]), height = Number(/min-height: (\d+)px/.exec(bar)?.[1]), sum = /APP_BAR_LIFT = (\d+) \+ (\d+) \+ (\d+)/.exec(w);
  assert.ok(sum, 'APP_BAR_LIFT'); assert.deepEqual([Number(sum![1]), Number(sum![2])], [bottom, height]); assert.ok(Number(sum![3]) >= 8);
  assert.match(w, /path === '\/app' && window\.matchMedia\('\(max-width: 819px\)'\)/); assert.match(css, /@media \(max-width: 819px\)/); assert.match(bar, /left: 12px; right: 12px/);
});
