import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { siteFace } from '../lib/site-home';

const code = (p: string) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

/**
 * サイトの面（ホームと一覧に出す写真）。
 *
 * 2026-09-17、カードの中に**実物**を出そうとして、外した。
 * 下書きからHTMLを作る口（export-html?inline=1）に sandbox="" の iframe を読ませる作りで、
 * 3回出荷して3回とも本番で白いままだった。白い四角は、頭文字の面より悪い（壊れて見える）。
 *
 * 2026-12-31：いまは、そのサイトの最初の画面の写真をそのまま出す（lib/site-home.ts の siteFace）。
 * 写真が無い・読めないときは、名前の 1 文字目（components/home/SiteHomeView.tsx の Face）。
 */

const hero = (data: Record<string, unknown>) => ({ v: 2, pages: [{ id: 'p', blocks: [{ type: 'hero', data }] }] });

test('面は、最初の画面の写真。無ければ、ページの中のはじめの写真', () => {
  assert.deepEqual(siteFace(hero({ bgImage: 'https://img.example.com/a.jpg', heading: '【例】こんにちは' })), { photo: 'https://img.example.com/a.jpg', heading: 'こんにちは' });
  assert.equal(siteFace({ v: 2, pages: [{ blocks: [{ type: 'hero', data: {} }, { type: 'image', data: { src: '/photos/b.webp' } }] }] }).photo, '/photos/b.webp');
  assert.equal(siteFace([{ type: 'hero', data: { bgImage: '/a.webp' } }]).photo, '/a.webp', '前の形（節だけの配列）も読む');
});

test('絵として出せない値・壊れた中身では、写真なし（例外にしない）', () => {
  for (const v of ['data:image/png;base64,AAAA', '//evil.example/a.png', 'javascript:alert(1)', 'http://a b', '', null, 3]) assert.equal(siteFace(hero({ bgImage: v })).photo, null, String(v));
  for (const raw of [null, undefined, 'x', [], {}, { pages: null }, { pages: [null] }, { pages: [{ blocks: [null, { type: 'image' }] }] }]) assert.deepEqual(siteFace(raw), { photo: null, heading: '' });
});

test('写真が読めないときは、白い穴にせず、名前の 1 文字目にする', () => {
  const view = code('components/home/SiteHomeView.tsx'), face = view.slice(view.indexOf('export function Face'), view.indexOf('function Address'));
  assert.match(face, /photo && bad !== photo \? <img src=\{photo\} alt="" onError=\{\(\) => setBad\(photo\)\} \/> : <b aria-hidden="true">\{\(name \|\| '\?'\)\.charAt\(0\)\}<\/b>/);
  assert.match(code('components/home/home.css'), /\.hm-photo/);
  // 出るまでに「読み込み」「縮小」「描き直し」を挟むほど、どれか1つが動かなかった日に何も出なくなる。実際に3回そうなった
  assert.doesNotMatch(view, /<iframe|requestAnimationFrame/, 'また枠で出そうとしている');
});

test('下書きを画面用の HTML にする口は、残してある', () => {
  const route = code('app/api/sites/[id]/export-html/route.ts');
  assert.match(route, /inline'\) === '1'/, '下書きから画面用のHTMLを作る口');
  assert.match(route, /X-Robots-Tag/, '検索に拾わせない');
  // 取り出し（ダウンロード）は、これまでどおり保存ダイアログを出す
  assert.match(route, /Content-Disposition/);
  // 持ち主（会社）だけが読める（siteOwner：今の形は user_id、LARU アカウントの形は company_public_id。2026-12-15 つなぎ替え）
  assert.match(route, /\.eq\(owner\.column, owner\.value\)/);
});
