/*
  サイトのページ：足す・名前と URL を直す・並べ替える・消す。アプリ（lib/app-screens/hp/editor.ts）と、Web の制作スタジオ（components/studio/PageList.tsx）で同じ決まり。2026-12-28
  前は、ページを足せるのがアプリと「これまでの編集画面」だけで、制作スタジオは最初のページしか直せなかった。
  通信も保存もしない。直した後の並びを返すだけ
*/
import type { Block, Page, SEOSettings } from '@/types/laruHP';
import { PAGE_PATH, pagePaths, RESERVED_PAGE_PATHS } from './page-switch';
import { defaultBlockData } from './studio-schema';

export const PAGES_MAX = 20;
export const PAGE_NAME_MAX = 40;
/** 直せない所：項目（name・path。サイト全体のことは空）と、画面に出す文 */
export class PageError extends Error { field: 'name' | 'path' | ''; constructor(field: 'name' | 'path' | '', message: string) { super(message); this.field = field; } }

export function pageName(raw: string | undefined | null): string {
  const n = (raw ?? '').trim();
  if (!n) throw new PageError('name', 'ページの名前を入れてください。');
  if (n.length > PAGE_NAME_MAX) throw new PageError('name', `${PAGE_NAME_MAX} 字までです。`);
  return n;
}
/** ページの URL（公開のページは、サイトの URL の後ろにこれを付けて開ける）。self：直しているページ（自分の今の URL とは、重なってよい） */
export function pagePath(raw: string, pages: Array<Pick<Page, 'id' | 'path'>>, self: string | null): string {
  const p = `/${raw.trim().toLowerCase().replace(/^\/+|\/+$/g, '')}`;
  if (!PAGE_PATH.test(p)) throw new PageError('path', '英数字とハイフンで入れてください（例：menu）。');
  if (RESERVED_PAGE_PATHS.has(p)) throw new PageError('path', 'この名前は、ショップや予約などのページで使っています。ほかの名前にしてください。');
  if (pagePaths(pages).some((x, i) => pages[i].id !== self && x === p)) throw new PageError('path', 'この URL のページは、もうあります。');
  return p;
}
/** ページの名前から、URL の案を出す（使えない・もうあるときは、番号を付ける）。書く人が英語を考えなくてよいように */
const WORDS: Array<[RegExp, string]> = [
  [/お?品書き|メニュー/, 'menu'], [/料金|価格|値段|費用|プラン/, 'price'], [/予約|空き/, 'yoyaku'], [/問い?合わ?せ|相談|連絡/, 'contact'], [/会社|事業者|概要/, 'company'],
  [/アクセス|地図|場所|行き方/, 'access'], [/スタッフ|担当|先生|講師/, 'staff'], [/実績|事例|作品|施工|つくった/, 'works'], [/お客さ?ま|声|感想/, 'voice'], [/質問|FAQ/i, 'faq'],
  [/採用|求人/, 'recruit'], [/写真|ギャラリー/, 'gallery'], [/流れ|できるまで/, 'flow'], [/サービス|できること|内容/, 'service'], [/商品|お?買い?物/, 'items'], [/お知らせ|ニュース/, 'news'], [/部屋|客室/, 'rooms'],
  [/はじめて|初めて/, 'first'], [/について|こと|紹介|想い|思い/, 'about'],
];
export function suggestPath(name: string, pages: Array<Pick<Page, 'id' | 'path'>>, self: string | null = null): string {
  const plain = name.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const base = WORDS.find(([re]) => re.test(name))?.[1] ?? (PAGE_PATH.test(`/${plain}`) ? plain : 'page');
  for (let n = base === 'page' ? pages.length + 1 : 1; ; n++) {
    const tryIt = n === 1 && base !== 'page' ? base : `${base}-${n}`;
    try { return pagePath(tryIt, pages, self).slice(1); } catch { /* 使えない・もうある */ }
  }
}

const EMPTY: SEOSettings = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
/** ページを足す（はじめは、ページの名前の見出しだけ） */
export function addPage(pages: Page[], o: { name: string; path: string; id: string; blockId: string }): Page[] {
  if (pages.length >= PAGES_MAX) throw new PageError('', `ページは ${PAGES_MAX} 枚までです。`);
  const name = pageName(o.name), path = pagePath(o.path, pages, null);
  return [...pages, { id: o.id, name, path, blocks: [{ id: o.blockId, type: 'heading', data: { ...defaultBlockData('heading'), text: name } } as Block], seo: { ...EMPTY } }];
}
/** 名前と URL を直す（最初のページの URL は、サイトの URL のまま） */
export function editPage(pages: Page[], id: string, change: { name?: string; path?: string }): Page[] {
  return pages.map((p, i) => (p.id !== id ? p : { ...p, ...(change.name !== undefined ? { name: pageName(change.name) } : {}), ...(change.path !== undefined && i > 0 ? { path: pagePath(change.path, pages, id) } : {}) }));
}
export function movePage(pages: Page[], id: string, dir: -1 | 1): Page[] {
  const i = pages.findIndex((p) => p.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= pages.length) return pages;
  const next = [...pages];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
export function removePage(pages: Page[], id: string): Page[] {
  if (pages[0]?.id === id) throw new PageError('', '最初のページは消せません。');
  return pages.filter((p) => p.id !== id);
}
