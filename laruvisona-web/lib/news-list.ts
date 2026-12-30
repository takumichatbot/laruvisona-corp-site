/*
  「お知らせ・記事の一覧」の節に、記事を書き込む。2026-12-28
  公開のページでは、配信のときに、サーバーが記事のリンクまで書き込む（前は、開いたあとに読み込んでいたので、検索エンジンや、読み込みに失敗した人には記事への道が無かった）。
  分類を書くと、その分類の記事だけを出す（うつわ・鍋とフライパン、のように、ページを分けられる）。ならべ方は lib/news-looks.ts
*/
import { newsClass, newsLook, type NewsLook } from './news-looks';
import { photoFor } from './photo-sizes';
import { siteUrl } from './public-site-url';
import { escapeHtml } from './safe-markup';

export type NewsRow = { id: string; title: string; category: string | null; published_at: string | null; image_url: string | null; /** 本文の書き出し（形によって使う） */ text?: string; /** この 30 日に読まれた数 */ views?: number };
/** 本文の書き出しが要る形（文字の数） */
const TEXT: Partial<Record<NewsLook, { first: number; rest: number }>> = { lead: { first: 110, rest: 0 }, diary: { first: 70, rest: 70 }, rank: { first: 70, rest: 70 }, paper: { first: 170, rest: 84 }, cover: { first: 80, rest: 0 } };
/** よく読まれている順は、読まれた記事がこの数たまってから出す */
export const RANK_LEAST = 3;

const day = (iso: string | null): { y: string; m: string; d: string } | null => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day };
};
const date = (iso: string | null): string => { const x = day(iso); return x ? `${x.y}.${x.m}.${x.d}` : ''; };
const e = escapeHtml;
const span = (cls: string, inner: string) => `<span class="lhp-news-${cls}">${inner}</span>`;
const tagOf = (p: NewsRow) => (p.category ? span('tag', e(p.category)) : '');
const dayOf = (p: NewsRow) => span('date', e(date(p.published_at)));
const titleOf = (p: NewsRow) => span('title', e(p.title));
const metaOf = (p: NewsRow) => span('meta', `${dayOf(p)}${tagOf(p)}`);
const textOf = (p: NewsRow, max: number) => { const t = Array.from(p.text ?? ''); return max && t.length ? span('text', e(t.length > max ? `${t.slice(0, max).join('')}…` : t.join(''))) : ''; };
const photoOf = (p: NewsRow, width: number, first = false) => span('photo', p.image_url ? `<img src="${e(photoFor(p.image_url, width))}" alt=""${first ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async">` : span('nophoto', e(p.category || '')));

export function newsItem(p: NewsRow, look: string, href: string): string {
  if (look !== 'cards') return `<a class="lhp-news-item" href="${e(href)}">${dayOf(p)}${tagOf(p)}${titleOf(p)}</a>`;
  return `<a class="lhp-news-card" href="${e(href)}">${photoOf(p, 640)}${metaOf(p)}${titleOf(p)}</a>`;
}
/** 一覧の中身（しぼり込みと並べ替えは、済んでいるもの） */
export function newsItems(list: NewsRow[], look: NewsLook, href: (p: NewsRow) => string): string {
  const a = (p: NewsRow, cls: string, inner: string) => `<a class="${cls}" href="${e(href(p))}">${inner}</a>`, t = TEXT[look];
  let month = '';
  return list.map((p, i) => {
    const first = i === 0;
    switch (look) {
      case 'lead': return first ? a(p, `lhp-news-lead${p.image_url ? '' : ' lhp-news-lead-word'}`, `${p.image_url ? photoOf(p, 1200, true) : ''}${span('in', `${metaOf(p)}${titleOf(p)}${textOf(p, t!.first)}`)}`) : newsItem(p, 'cards', href(p));
      case 'cover': return first ? a(p, `lhp-news-cover${p.image_url ? '' : ' lhp-news-cover-word'}`, `${p.image_url ? photoOf(p, 1600, true) : ''}${span('in', `${metaOf(p)}${titleOf(p)}${textOf(p, t!.first)}`)}`) : newsItem(p, 'cards', href(p));
      case 'diary': {
        const x = day(p.published_at), ym = x ? `${x.y}.${x.m}` : '', head = ym && ym !== month ? `<p class="lhp-news-ym">${ym}</p>` : '';
        month = ym || month;
        return `${head}${a(p, 'lhp-news-day', `${span('dd', x ? String(Number(x.d)) : '')}${span('in', `${titleOf(p)}${textOf(p, t!.rest)}`)}${p.image_url ? photoOf(p, 320) : ''}`)}`;
      }
      case 'photo': return a(p, 'lhp-news-shot', p.image_url ? `${photoOf(p, 640, first)}${titleOf(p)}` : `${span('photo', span('word', e(p.title)))}${span('title', e(date(p.published_at)))}`);
      case 'rank': return a(p, 'lhp-news-rank', `${span('no', String(i + 1))}${photoOf(p, 640)}${span('in', `${p.category ? span('meta', tagOf(p)) : ''}${titleOf(p)}${textOf(p, t!.rest)}`)}`);
      case 'paper': return first
        ? a(p, `lhp-news-col lhp-news-top${p.image_url ? '' : ' lhp-news-top-word'}`, `${p.image_url ? photoOf(p, 1200, true) : ''}${span('in', `${metaOf(p)}${titleOf(p)}${textOf(p, t!.first)}`)}`)
        : a(p, 'lhp-news-col', `${p.image_url ? photoOf(p, 640) : ''}${metaOf(p)}${titleOf(p)}${textOf(p, t!.rest)}`);
      case 'pop': return a(p, 'lhp-news-pop', `${photoOf(p, 640)}${span('in', `${metaOf(p)}${titleOf(p)}`)}`);
      default: return newsItem(p, look, href(p));
    }
  }).join('');
}

const BOX = /<div class="lhp-news(?: lhp-(?:news|nw)-[a-z]+)?" id="([^"]+)" data-lhp-news="([a-z]+)" data-limit="(\d+)" data-category="([^"]*)">[\s\S]*?<\/div>/g;
const decode = (t: string) => t.replace(/&(amp|lt|gt|quot|#39);/g, (_m, x: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[x] ?? '');
/** この HTML に、記事の一覧の置き場があるか */
export const hasNewsBox = (html: string): boolean => html.includes(' data-lhp-news="');
/** 1 つの置き場に出す記事（しぼって、ならべて、数をそろえる） */
function pick(posts: NewsRow[], look: NewsLook, limit: number, category: string): NewsRow[] {
  const some = category ? posts.filter((p) => (p.category ?? '').trim() === category) : posts, max = Math.min(20, limit || 20);
  if (look !== 'rank') return some.slice(0, max);
  const read = some.filter((p) => (p.views ?? 0) > 0);
  return read.length < RANK_LEAST ? [] : read.map((p, i) => ({ p, i })).sort((x, y) => y.p.views! - x.p.views! || x.i - y.i).slice(0, max).map((x) => x.p);
}
/** 書き出しの要る記事（id）。本文は大きいので、出す分だけ読む */
export function textWanted(html: string, posts: NewsRow[]): string[] {
  const ids = new Set<string>();
  for (const m of html.matchAll(BOX)) { const look = newsLook(m[2]), t = TEXT[look]; if (t) pick(posts, look, Number(m[3]), decode(m[4])).forEach((p, i) => { if (i === 0 || t.rest) ids.add(p.id); }); }
  return [...ids];
}
/** 置き場に、記事を書き込む。posts：公開中の記事（新しい順） */
export function fillNews(html: string, posts: NewsRow[], base: string): string {
  const empty: string[] = [];
  const out = html.replace(BOX, (_m, id: string, name: string, limit: string, category: string) => {
    const look = newsLook(name), list = pick(posts, look, Number(limit), decode(category));
    if (!list.length && look === 'rank') empty.push(id);
    const inner = list.length ? newsItems(list, look, (p) => siteUrl(base, `post/${p.id}`)) : '<p class="lhp-empty">お知らせは、まだありません。</p>';
    return `<div class="${newsClass(look)}" id="${id}" data-lhp-news="${look}" data-ready="1">${inner}</div>`;
  });
  // 読まれた記事が、まだ少ない：「よく読まれている」の節は、見出しごと出さない
  return empty.reduce((h, id) => h.replace(` id="${id.replace('lhp-news-list-', 'lhp-news-')}">`, ` id="${id.replace('lhp-news-list-', 'lhp-news-')}" hidden>`), out);
}
/** 記事がまだ 1 本も無いサイトの、プレビュー（編集画面と、見た目を選ぶ画面）に出す見本 */
const SOON: NewsRow[] = Array.from({ length: 12 }, (_x, i) => ({ id: `s${i}`, title: '記事の題が、ここに入ります', category: '分類', published_at: new Date(Date.UTC(2026, 11, 28 - i * 5)).toISOString(), image_url: null, text: '記事の書き出しが、ここに入ります。' }));
/** プレビュー用：公開したときと同じ形で、記事を入れる。押しても、どこへも行かない。読まれた記事が少ない「よく読まれている順」は、節の説明の文のまま */
export function previewNews(html: string, posts: NewsRow[]): string {
  if (!hasNewsBox(html)) return html;
  const rows = posts.length ? posts : SOON;
  return html.replace(BOX, (m, id: string, name: string, limit: string, category: string) => {
    const look = newsLook(name), list = pick(rows, look, Number(limit), decode(category));
    return list.length ? `<div class="${newsClass(look)}" id="${id}" data-lhp-news="${look}" data-ready="1">${newsItems(list, look, () => '#')}</div>` : m;
  });
}
