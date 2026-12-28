/*
  アフィリエイト：公開ページへの入れ方。2026-12-28
  ・記事（Markdown）：markdownAds を renderMarkdown に渡す
  ・HP のページ（公開した HTML）：節の中の印（<!--lhp-aff:…-->）を、いまの商品で作り直す。1 回直すと、公開し直さなくても、使っているページが全部替わる
  ・独自ドメインで公開していないサイトでは、広告を出さない（live = false。カードも表も出さず、文の中のリンクは文字だけ）
*/
import { isAdUrl } from './asp';
import type { Affiliate } from './data';
import { AFF_CSS, cardHtml, footHtml, inlineHtml, noticeHtml, plainAdHtml, tableHtml } from './render';
import type { MarkdownAds } from '../markdown';

export type AdsPen = MarkdownAds & { /** 広告を 1 つでも出したか */ used(): boolean };
/** 記事の中の印を、どう出すか。preview：編集の画面の見本（押された数を数えない・公開の前でも出す） */
export function markdownAds(a: Affiliate | null, o: { live: boolean; preview?: boolean }): AdsPen {
  const items = new Map((a?.items ?? []).map((x) => [x.id, x])), tables = new Map((a?.tables ?? []).map((x) => [x.id, x]));
  let used = false;
  const show = (html: string) => { if (!o.live || !html) return ''; used = true; return html; };
  return {
    card: (id) => { const it = items.get(id); return it ? show(cardHtml(it, o)) : ''; },
    table: (id) => { const t = tables.get(id); if (!t || !a) return ''; const ad = t.rows.some((r) => items.has(r.item)); return ad ? show(tableHtml(t, a, o)) : tableHtml(t, a, o); },
    inline: (id, text) => { const it = items.get(id); return it ? show(inlineHtml(it, text, o)) || text : text; },
    link: (url, text) => (isAdUrl(url) ? show(plainAdHtml(url, text)) || text : null),
    used: () => used,
  };
}

/* ── HP の節 ── */
const box = (kind: 'cards' | 'table', ids: string, html: string) => `<!--lhp-aff:${kind}:${ids}-->${html}<!--/lhp-aff-->`;
const BOX = /<!--lhp-aff:(cards|table):([a-z0-9,]{0,200})-->[\s\S]*?<!--\/lhp-aff-->/g;
/** 「登録した商品を、全部ならべる」の印と、1 つの節に出す数 */
const ALL = 'all', ALL_MAX = 60;
const cards = (a: Affiliate | null, ids: string[], o: { preview?: boolean }) => (ids[0] === ALL ? [...(a?.items ?? [])].sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, ALL_MAX) : ids.map((id) => a?.items.find((x) => x.id === id)).filter((x) => !!x)).map((x) => cardHtml(x, o)).join('');
const table = (a: Affiliate | null, id: string, o: { preview?: boolean }) => { const t = a?.tables.find((x) => x.id === id); return t && a ? tableHtml(t, a, o) : ''; };
const cleanIds = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && /^[a-z0-9]{6,12}$/.test(x)).slice(0, 12);
/** 書き出し（lib/html-export.ts）が、節の中に置くもの。中身は、書き出したときの商品 */
export const affCardsBox = (a: Affiliate | null, ids: unknown, all = false): { html: string; empty: boolean } => { const list = all ? [ALL] : cleanIds(ids), html = cards(a, list, {}); return { html: box('cards', list.join(','), html), empty: !html }; };
export const affTableBox = (a: Affiliate | null, id: unknown): { html: string; empty: boolean } => { const one = cleanIds(id)[0] ?? '', html = one ? table(a, one, {}) : ''; return { html: box('table', one, html), empty: !html }; };

const AD_ANCHOR = /<a\b([^>]*)\shref="(https?:\/\/[^"]+)"([^>]*)>([\s\S]*?)<\/a>/g;
const SECTION = /<!--lhp-aff-sec-->([\s\S]*?)<!--\/lhp-aff-sec-->/g;
/** 書き出しのときに足したもの（見た目・はじめと終わりの文）。配信のときに外して、いまの形で足し直す */
const ADDED = /<!--aff-add-->[\s\S]*?<!--\/aff-add-->/g;
const added = (html: string) => `<!--aff-add-->${html}<!--/aff-add-->`;
export type AdsPage = { html: string; /** このページに広告がある */ ads: boolean };
/**
 * 公開した HTML を、いまの商品で仕上げる。広告があれば、はじめに「PR」の文・（アフィリエイトをしているサイトなら）いちばん下に、報酬の文を足す。
 * アフィリエイトをしていない・広告のリンクが 1 つも無いサイトでは、何も変えない。
 * keep：書き出すとき（制作スタジオのプレビュー・公開・ダウンロード）。印を残して、あとで作り直せるようにする
 */
export function affiliatePage(html: string, a: Affiliate | null, o: { live: boolean; siteName: string; keep?: boolean }): AdsPage {
  let ads = false;
  let out = html.replace(ADDED, '').replace(BOX, (_m, kind: string, ids: string) => {
    const made = !o.live ? '' : kind === 'table' ? table(a, ids, {}) : cards(a, ids.split(','), {});
    if (made && (kind !== 'table' || made.includes('class="aff-pr"'))) ads = true;
    return o.keep ? box(kind as 'cards' | 'table', ids, made) : made;
  });
  // 中身の無くなった節（独自ドメインで公開していない・商品を消した）は、見出しごと出さない
  if (!o.keep) out = out.replace(SECTION, (_m, section: string) => (/<div class="aff-cards">\s*<\/div>/.test(section) ? '' : section.replace(/^(\s*<section\b[^>]*?) hidden>/, '$1>')));
  // ふつうのボタンや文のリンクに、広告の会社の URL が書いてあるとき（カードの中は、もう付いている）
  out = out.replace(AD_ANCHOR, (m, before: string, url: string, after: string, inner: string) => {
    if (/\sdata-aff="|\bsponsored\b/.test(`${before} ${after}`)) { if (!o.live && isAdUrl(url)) return ''; ads = true; return m; }
    if (!isAdUrl(url)) return m;
    if (!o.live) return '';
    ads = true;
    const rest = `${before}${after}`.replace(/\s(?:rel|target|referrerpolicy)="[^"]*"/g, '');
    return `<a${rest} href="${url}" target="_blank" rel="sponsored nofollow noopener" referrerpolicy="no-referrer-when-downgrade">${inner}</a>`;
  });
  const foot = o.live && !!a?.items.length;
  if (!ads && !foot) return { html: out, ads };
  if (ads) out = beforeFirst(out, added(`<div class="aff-page-notice">${noticeHtml('page')}</div>`));
  if (foot) out = afterLast(out, added(`<div class="aff-page-foot">${footHtml(a!, o.siteName)}</div>`));
  const style = added(`<style>${AFF_CSS}</style>`), head = o.keep ? out.search(/<\/head>/i) : -1;
  return { html: head > 0 ? out.slice(0, head) + style + out.slice(head) : style + out, ads };
}
/** メニューのすぐ下（無ければ、最初の節の前） */
function beforeFirst(html: string, add: string): string {
  const body = Math.max(0, html.search(/<body\b/i)), nav = /<nav class="lhp-nav(?:bar)?\b[\s\S]*?<\/nav>/.exec(html.slice(body));
  const at = nav ? body + nav.index + nav[0].length : html.indexOf('<section', body);
  return at < 0 ? add + html : html.slice(0, at) + add + html.slice(at);
}
/** フッターの下（無ければ、最後の節の下） */
function afterLast(html: string, add: string): string {
  const i = html.lastIndexOf('</footer>'), j = html.lastIndexOf('</section>');
  const at = i >= 0 ? i + 9 : j >= 0 ? j + 10 : html.length;
  return html.slice(0, at) + add + html.slice(at);
}
