/*
  「お知らせ・記事の一覧」の節の、1 件ずつの形。2026-12-28
  公開のページでは、配信のときに、サーバーが記事のリンクまで書き込む（前は、開いたあとに読み込んでいたので、検索エンジンや、読み込みに失敗した人には記事への道が無かった）。
  見た目は 2 つ：文字のならび（前からの形）・写真つきカード。分類を書くと、その分類の記事だけを出す（うつわ・鍋とフライパン、のように、ページを分けられる）
*/
import { photoFor } from './photo-sizes';
import { siteUrl } from './public-site-url';
import { escapeHtml } from './safe-markup';

export type NewsRow = { id: string; title: string; category: string | null; published_at: string | null; image_url: string | null };
const date = (iso: string | null): string => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}.${p.month}.${p.day}`;
};
export function newsItem(p: NewsRow, look: string, href: string): string {
  const e = escapeHtml, tag = p.category ? `<span class="lhp-news-tag">${e(p.category)}</span>` : '', day = `<span class="lhp-news-date">${e(date(p.published_at))}</span>`;
  if (look !== 'cards') return `<a class="lhp-news-item" href="${e(href)}">${day}${tag}<span class="lhp-news-title">${e(p.title)}</span></a>`;
  const photo = p.image_url ? `<img src="${e(photoFor(p.image_url, 640))}" alt="" loading="lazy" decoding="async">` : `<span class="lhp-news-nophoto">${e(p.category || '')}</span>`;
  return `<a class="lhp-news-card" href="${e(href)}"><span class="lhp-news-photo">${photo}</span><span class="lhp-news-meta">${day}${tag}</span><span class="lhp-news-title">${e(p.title)}</span></a>`;
}
const BOX = /<div class="lhp-news(?: lhp-news-cards)?" id="([^"]+)" data-lhp-news="(list|cards)" data-limit="(\d+)" data-category="([^"]*)">[\s\S]*?<\/div>/g;
const decode = (t: string) => t.replace(/&(amp|lt|gt|quot|#39);/g, (_m, x: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[x] ?? '');
/** この HTML に、記事の一覧の置き場があるか */
export const hasNewsBox = (html: string): boolean => html.includes(' data-lhp-news="');
/** 置き場に、記事を書き込む。posts：公開中の記事（新しい順） */
export function fillNews(html: string, posts: NewsRow[], base: string): string {
  return html.replace(BOX, (_m, id: string, look: string, limit: string, category: string) => {
    const cat = decode(category), n = Number(limit) || 20;
    const list = posts.filter((p) => !cat || (p.category ?? '').trim() === cat).slice(0, Math.min(60, n));
    const inner = list.length ? list.map((p) => newsItem(p, look, siteUrl(base, `post/${p.id}`))).join('') : '<p class="lhp-empty">お知らせは、まだありません。</p>';
    return `<div class="lhp-news${look === 'cards' ? ' lhp-news-cards' : ''}" id="${id}" data-lhp-news="${look}" data-ready="1">${inner}</div>`;
  });
}
