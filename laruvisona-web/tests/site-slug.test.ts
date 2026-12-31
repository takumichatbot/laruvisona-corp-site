import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeSiteSlug, isValidSiteSlug, isAutoSiteSlug, cleanSiteSlugInput, RESERVED_SITE_SLUGS, siteSlugProblem } from '../lib/site-slug';

/**
 * 公開URLに入る文字列の検査。
 *
 * 2026-09-17、本番で見つけたこと。
 * 作る側と直す側で**別の決まり**を使っていた。
 *   作る  ひらがな・漢字を残す
 *   直す  英数字とハイフンだけ、連続ハイフンも禁止
 * その結果、すべてのサイトが「直す側では通らない値」で生まれていた。
 *   実際の値: 新しい--mtzlm6eu
 *
 * 貼ると laruvisona.jp/hp/%E6%96%B0%E3%81%97%E3%81%84--mtzlm6eu になる。
 * しかも作った直後の名前は「新しいサイト」なので、
 * **全員のURLに「新しい」が残る。** お客様が配るチラシに載るのが、その文字。
 */

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('作った値が、直す側の決まりでも通る', () => {
  // ここが食い違うと、生まれた時点で直せない値ができる。
  for (const name of [
    '新しいサイト', 'カフェ木もれ日', '鈴木整体院', 'LARU Cafe', 'ＡＢＣ商店',
    '   ', '---', 'a', 'あ', '🍰🍰', 'My Shop!!', 'x'.repeat(200),
  ]) {
    const slug = makeSiteSlug(name);
    assert.ok(isValidSiteSlug(slug), `「${name}」→「${slug}」が決まりを満たさない`);
  }
});

test('URLに日本語を入れない', () => {
  // 貼った先で %E6%96%B0... になる。怪しいリンクに見える。
  for (const name of ['新しいサイト', 'カフェ木もれ日', '鈴木整体院']) {
    const slug = makeSiteSlug(name);
    assert.match(slug, /^[a-z0-9-]+$/, `「${name}」→「${slug}」に日本語が残っている`);
    assert.doesNotMatch(slug, /新|し|い|木|鈴/);
  }
});

test('日本語だけの屋号は、読み替えずに預かる', () => {
  // 「木もれ日」を komorebi と読むか kimoreb i と読むかは、こちらには分からない。
  // 間違えた読みがURLとして一生残るより、画面で本人に決めてもらう。
  const slug = makeSiteSlug('カフェ木もれ日', 1_700_000_000_000);
  assert.ok(isAutoSiteSlug(slug), `「${slug}」が「決めてください」の対象にならない`);
  assert.match(slug, /^site-/);
});

test('直す前に作られたサイトにも、「URLを決める」を出す', () => {
  // 新しく作るものだけ直しても、**すでに作られている分は置き去りになる。**
  // このアカウントの7件はすべて `新しい--xxxx` だった。困っているのはそちら。
  for (const old of ['新しい--mqikh22t', '新しい--mtzlm6eu', '本番動作確認20260917-削除予定-mu49u3j2']) {
    assert.ok(isAutoSiteSlug(old), `「${old}」に「URLを決める」が出ない`);
  }
  // ちゃんと決めてある値には出さない
  assert.ok(!isAutoSiteSlug('laru-cafe'));
  assert.ok(!isAutoSiteSlug('suzuki-seitai-2026'));
});

test('英字のある屋号は、その字を使う', () => {
  assert.match(makeSiteSlug('LARU Cafe', 1_700_000_000_000), /^laru-cafe-/);
  assert.match(makeSiteSlug('Suzuki Seitai', 1_700_000_000_000), /^suzuki-seitai-/);
  // 英字から作った値は「決めてください」を出さない
  assert.ok(!isAutoSiteSlug(makeSiteSlug('LARU Cafe', 1_700_000_000_000)));
});

test('ハイフンが2つ続かない', () => {
  // 直す側が禁じている形。作る側が作っていた（新しい--mtzlm6eu）。
  for (const name of ['LARU  Cafe', 'a - - b', '新しいサイト', 'A!!!B']) {
    assert.doesNotMatch(makeSiteSlug(name), /--/, name);
  }
});

test('長い屋号でも、決まりの長さに収まる', () => {
  const slug = makeSiteSlug('a'.repeat(300));
  assert.ok(slug.length <= 60, `${slug.length}文字`);
  assert.ok(isValidSiteSlug(slug));
  assert.doesNotMatch(slug, /-$/, '切った末尾がハイフンで終わっている');
});

test('入力欄は、使えない文字をその場で落とす', () => {
  assert.equal(cleanSiteSlugInput('My Shop!'), 'myshop');
  assert.equal(cleanSiteSlugInput('カフェ'), '');
  assert.equal(cleanSiteSlugInput('A-B_C'), 'a-bc');
  assert.ok(cleanSiteSlugInput('x'.repeat(200)).length <= 60);
});

test('決まりを書き写した場所が、ほかに無い', () => {
  // 食い違いは「同じ規則を2箇所に書いた」ことから起きた。
  const copies: string[] = [];
  for (const path of [
    'app/api/sites/route.ts',
    'app/api/sites/[id]/route.ts',
    'components/home/SiteHomeView.tsx',
  ]) {
    const src = read(path);
    if (/\[\^a-z0-9ぁ-ん一-龯\]/.test(src)) copies.push(`${path}: 日本語を残す古い規則`);
    if (/\^\[a-z0-9\]\(\[a-z0-9-\]\*\[a-z0-9\]\)\?\$/.test(src)) copies.push(`${path}: 規則の書き写し`);
    assert.match(src, /site-slug/, `${path} が lib/site-slug.ts を使っていない`);
  }
  assert.deepEqual(copies, []);
});

test('自動で付いた値は、画面で「決めてください」と出す', () => {
  const card = read('components/home/SiteHomeView.tsx');
  assert.match(card, /auto = !site\.custom_domain && isAutoSiteSlug\(site\.slug \?\? ''\)/);
  // 指で触る画面には hover が無い。鉛筆だけに頼らず、文字のボタンにする
  assert.match(card, /className="hm-quiet" onClick=\{open\}>\{auto \|\| !site\.slug \? 'URL を決める' : 'URL を変える'\}<\/button>/);
  assert.doesNotMatch(card, /group-hover/);
});

test('/hp の下で別のページが使っている名前は、サイトの URL に選べない', () => {
  // app/hp/ にフォルダを足したら、ここが止まる（同じ名前のサイトの、下のページが開けなくなるため）
  const folders = fs.readdirSync(new URL('../app/hp', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('[')).map((d) => d.name);
  assert.deepEqual(folders.filter((x) => !RESERVED_SITE_SLUGS.has(x)), []);
  for (const x of [...folders, 'www', 'mail']) assert.equal(isValidSiteSlug(x), false, x);
  assert.match(siteSlugProblem('card') ?? '', /システムで使っている名前/); assert.match(siteSlugProblem('あ') ?? '', /3〜60文字/); assert.equal(siteSlugProblem('sakura-hair'), null);
});
