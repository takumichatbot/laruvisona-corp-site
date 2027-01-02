/*
  アフィリエイト：公開ページに出す形（商品カード・広告の絵・文の中のリンク・比べる表・「PR」の表示）。2026-12-28
  ・記事（components/SiteFrame.tsx の中。色は --pl-…）と、HP の節（lib/html-export.ts。色は --lhp-…）の両方で同じ形
  ・貼られた HTML は使わない。行き先・文字・計測の画像・広告の絵の 4 つを、ここで組み立て直す
  ・rel は sponsored nofollow noopener。noreferrer は付けない（どのサイトから押されたかが伝わらないと、広告の会社が数えられない）
  ・「PR」は 3 か所（ページのいちばん上・カード・サイトの下）。消す設定は作らない（景品表示法のステルスマーケティングの決まり）
    https://www.caa.go.jp/policies/policy/representation/fair_labeling/faq/stealth_marketing/
*/
import { photoFor } from '../photo-sizes';
import { escapeHtml } from '../safe-markup';
import { aspById, type AspId } from './asp';
import type { AdItem, AdTable, Affiliate } from './data';
import type { ShopLink } from './parse';

export type DrawOpts = { /** 見本・下書きの表示：押された数を数えない */ preview?: boolean };
const e = escapeHtml;
const REL = 'sponsored nofollow noopener';
const PR = '<span class="aff-pr">PR</span>';
/** リンクの中身（文字か絵）を、広告のリンクで包む。at：押された数を数えるときの番号（商品の番号.何番目の店か） */
const link = (s: ShopLink, at: string, inner: string, cls: string, o: DrawOpts) =>
  `<a class="${cls}" href="${e(s.url)}" target="_blank" rel="${REL}" referrerpolicy="no-referrer-when-downgrade"${o.preview ? '' : ` data-aff="${e(at)}"`}>${inner}</a>`;
const pixels = (shops: ShopLink[], o: DrawOpts) => (o.preview ? '' : shops.map((s) => (s.pixel ? `<img class="aff-px" src="${e(s.pixel)}" width="1" height="1" alt="" loading="lazy" referrerpolicy="no-referrer-when-downgrade">` : '')).join(''));
const short = (t: string) => Array.from(t).length <= 16;
/** 広告の絵が、商品の写真として使えるか（楽天の商品の絵）。それ以外（バナー）は、絵だけを大きさのまま出す */
const isProductPicture = (s: ShopLink) => !!s.banner && s.asp === 'rakuten';

/** 商品カード */
export function cardHtml(it: AdItem, o: DrawOpts = {}): string {
  const at = (i: number) => `${it.id}.${i}`;
  const pic = it.shops.findIndex(isProductPicture), big = it.shops.findIndex((s) => !!s.banner && !isProductPicture(s));
  const photo = it.photo ? `<div class="aff-photo"><img src="${e(photoFor(it.photo, 640))}" alt="" loading="lazy" decoding="async"></div>`
    : pic >= 0 ? `<div class="aff-photo aff-official">${link(it.shops[pic], at(pic), bannerImg(it.shops[pic], it.name), 'aff-img', o)}</div>` : '';
  const banner = !it.photo && big >= 0 ? `<div class="aff-banner">${link(it.shops[big], at(big), bannerImg(it.shops[big], it.name), 'aff-img', o)}</div>` : '';
  // 文字のリンク：短い文字はボタン・長い文字（もらったまま使う決まりのもの）は、文字のリンクで
  const shops = it.shops.map((s, i) => ({ s, i })).filter(({ s, i }) => !(banner && i === big && !s.keep && it.shops.length > 1));
  const buttons = shops.filter(({ s }) => short(s.label)), words = shops.filter(({ s }) => !short(s.label));
  const go = [
    ...(words.length ? [`<p class="aff-words">${words.map(({ s, i }) => `<span><span class="aff-shop">${e(shopName(s))}</span>${link(s, at(i), e(s.label), 'aff-word', o)}</span>`).join('')}</p>`] : []),
    ...(buttons.length ? [`<p class="aff-go">${buttons.map(({ s, i }, n) => link(s, at(i), e(s.label), `aff-btn${n ? ' aff-btn2' : ''}`, o)).join('')}</p>`] : []),
  ].join('');
  return `<div class="aff-card${photo ? '' : ' aff-plain'}">${photo}<div class="aff-body"><p class="aff-name">${PR}<span>${e(it.name)}</span></p>${it.note ? `<p class="aff-note">${e(it.note)}</p>` : ''}${banner}${go}</div>${pixels(it.shops, o)}</div>`;
}
const bannerImg = (s: ShopLink, name: string) => {
  const b = s.banner!;
  return `<img src="${e(b.src)}"${b.w ? ` width="${b.w}"` : ''}${b.h ? ` height="${b.h}"` : ''} alt="${e(name)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade">`;
};
/** 長い文字のリンクの前に添える、お店の名前（リンクの外） */
const shopName = (s: ShopLink): string => (s.asp === 'rakuten' ? '楽天' : s.asp === 'amazon' ? 'Amazon' : 'お店');
/** 文の中のリンク。html：リンクにする文字（もう HTML にしてあるもの） */
export function inlineHtml(it: AdItem, html: string, o: DrawOpts = {}): string {
  const s = it.shops[0];
  return `${link(s, `${it.id}.0`, s.keep ? e(s.label) : html || e(it.name), 'aff-in', o)}${PR_IN}${pixels([s], o)}`;
}
const PR_IN = '<span class="aff-pr aff-pr-in">PR</span>';
/** 本文にふつうに書いてある、広告の会社のリンク（html：もう HTML にしてある文字） */
export const plainAdHtml = (url: string, html: string): string => `<a class="aff-in" href="${e(url)}" target="_blank" rel="${REL}" referrerpolicy="no-referrer-when-downgrade">${html}</a>${PR_IN}`;
/** 比べる表。商品の名前が、広告のリンクになる。aff-cell：出すときに、文節でだけ折る（lib/phrase.ts。スマホのせまい列で「90／円」と割れないように） */
export function tableHtml(t: AdTable, a: Pick<Affiliate, 'items'>, o: DrawOpts = {}): string {
  const items = new Map(a.items.map((x) => [x.id, x])), used: ShopLink[] = [];
  const rows = t.rows.map((r) => {
    const it = items.get(r.item), name = r.name || it?.name || '';
    if (it) used.push(it.shops[0]);
    // もらった文字のまま使う決まりのリンクは、名前の下に、その文字で置く
    const cell = !it ? `<span>${e(name)}</span>` : it.shops[0].keep ? `<span>${e(name)}</span><br>${link(it.shops[0], `${it.id}.0`, e(it.shops[0].label), 'aff-word', o)}` : link(it.shops[0], `${it.id}.0`, e(name), 'aff-in', o);
    return `<tr><th scope="row" class="aff-cell">${cell}</th>${r.cells.map((c) => `<td class="aff-cell">${e(c)}</td>`).join('')}</tr>`;
  }).join('');
  if (!rows) return '';
  return `<figure class="aff-table">${t.title ? `<figcaption>${e(t.title)}</figcaption>` : ''}<div class="aff-scroll" tabindex="0" role="region" aria-label="${e(t.title || '比べる表')}"><table><thead><tr><th scope="col">商品</th>${t.cols.map((c) => `<th scope="col">${e(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>${used.length ? `<p class="aff-cap">${PR}商品の名前は、広告のリンクです。</p>` : ''}${pixels(used, o)}</figure>`;
}

/** ページのいちばん上に出す文（記事・HP のページ） */
export const NOTICE = { post: 'この記事には、広告（PR）のリンクがあります。', page: 'このページには、広告（PR）のリンクがあります。' } as const;
export const noticeHtml = (kind: keyof typeof NOTICE): string => `<p class="aff-notice">${NOTICE[kind]}</p>`;
/** サイトの下に出す文。Amazon は、決まった文を出すことが参加の条件（運営規約 5 https://affiliate.amazon.co.jp/help/operating/agreement） */
export const FOOT = 'このサイトは、広告のリンクから商品が売れると、報酬を受け取ることがあります。';
export const usesAsp = (a: Pick<Affiliate, 'items'>, id: AspId) => a.items.some((it) => it.shops.some((s) => s.asp === id));
export const amazonLine = (siteName: string): string => `Amazonのアソシエイトとして、${siteName}は適格販売により収入を得ています。`;
export const footText = (a: Pick<Affiliate, 'items'>, siteName: string): string => `${FOOT}${usesAsp(a, 'amazon') ? amazonLine(siteName) : ''}`;
/** 1 文ずつ分ける（訳したページで、それぞれの訳に差し替わるように） */
export const footHtml = (a: Pick<Affiliate, 'items'>, siteName: string): string => [FOOT, ...(usesAsp(a, 'amazon') ? [amazonLine(siteName)] : [])].map((t) => `<p class="aff-foot">${e(t)}</p>`).join('');
/** 画面に出す、広告の会社の名前（重なりは 1 つに） */
export const aspNames = (it: AdItem): string => [...new Set(it.shops.map((s) => aspById(s.asp).name))].join('・');

/** 色：記事のページ（--pl-…）→ HP のデザインの設定（--lhp-d-…）→ 以前からの HP の色 → 決まった色 */
const D: Record<string, string> = { line: 'line', ink: 'ink', accent: 'accent', 'on-accent': 'on-accent', surface: 'surface', bg: 'bg' };
const V = (pl: string, lhp: string, fallback: string) => `var(--pl-${pl},${D[pl] ? `var(--lhp-d-${D[pl]},var(--lhp-${lhp},${fallback}))` : `var(--lhp-${lhp},${fallback})`})`;
/** カード・表・「PR」の見た目（1 ページに 1 回だけ） */
export const AFF_CSS = `
.aff-card{--aff-line:${V('line', 'rule', '#e5e7eb')};--aff-ink:${V('ink', 'text', '#1f2937')};--aff-acc:${V('accent', 'accent', '#0369a1')};--aff-on:${V('on-accent', 'on-accent', '#fff')};--aff-acc-ink:${V('accent-ink', 'accent-ink', '#0369a1')};--aff-r:${V('r', 'd-r', '12px')};position:relative;display:grid;grid-template-columns:minmax(0,210px) minmax(0,1fr);gap:22px;align-items:start;margin:1.8em 0;padding:20px;border:1px solid var(--aff-line);border-radius:max(var(--aff-r),10px);background:color-mix(in srgb,${V('surface', 'soft', '#fafafa')} 55%,${V('bg', 'card', '#fff')});color:var(--aff-ink);text-align:left}
.aff-card.aff-plain{grid-template-columns:minmax(0,1fr)}
.aff-photo img{display:block;width:100%;aspect-ratio:5/4;object-fit:cover;border-radius:calc(max(var(--aff-r),10px) - 4px)}
.aff-photo.aff-official{text-align:center}
.aff-photo.aff-official img{width:auto;max-width:100%;height:auto;aspect-ratio:auto;object-fit:contain;margin:0 auto;background:#fff}
.aff-card p{margin:0}
.aff-name{display:flex;align-items:baseline;gap:8px;font-size:1.13em;font-weight:700;line-height:1.55}
.aff-name>span:last-child{min-width:0;overflow-wrap:anywhere}
.aff-pr{flex:none;display:inline-block;padding:0 7px;border:1px solid currentColor;border-radius:5px;font-size:11px;font-weight:700;line-height:18px;letter-spacing:.06em;opacity:.72}
.aff-pr-in{margin:0 .2em 0 .35em;padding:0 5px;font-size:10px;line-height:15px;vertical-align:.12em}
.aff-card .aff-note{margin-top:8px;font-size:.94em;line-height:1.85;white-space:pre-line;opacity:.86}
.aff-card .aff-go{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
.aff-btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:8px 22px;border:1px solid var(--aff-acc);border-radius:max(calc(var(--aff-r) - 4px),8px);background:var(--aff-acc);color:var(--aff-on);font-size:.95em;font-weight:700;line-height:1.4;text-decoration:none;transition:opacity .15s}
.aff-btn2{background:transparent;border-color:color-mix(in srgb,var(--aff-acc-ink) 45%,transparent);color:var(--aff-acc-ink)}
.aff-btn:hover{opacity:.85}
.aff-card .aff-words{display:grid;gap:8px;margin-top:14px;font-size:.94em}
.aff-shop{display:inline-block;margin-right:8px;font-size:12px;opacity:.7}
.aff-word,.aff-in{color:${V('accent-ink', 'accent-ink', '#0369a1')};text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere}
.aff-word{display:inline-block;padding:4px 0;line-height:1.7}
.aff-banner{margin-top:14px;overflow-x:auto}
.aff-banner img{display:block;max-width:100%;height:auto}
.aff-px{position:absolute!important;width:1px!important;height:1px!important;margin:0!important;border:0!important;opacity:0;pointer-events:none}
.aff-notice{display:block;width:fit-content;margin:0 0 20px;padding:7px 13px;border-radius:8px;background:color-mix(in srgb,${V('accent', 'accent', '#0369a1')} 8%,${V('bg', 'card', '#fff')});color:${V('ink', 'text', '#1f2937')};font-size:13px;line-height:1.7}
.aff-table{min-width:0;margin:1.8em 0;padding:0;color:${V('ink', 'text', '#1f2937')};text-align:left}
.aff-table figcaption{margin:0 0 8px;font-weight:700;line-height:1.6}
.aff-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.aff-table table{width:100%;min-width:min(100%,30em);border-collapse:collapse;font-size:.94em}
.aff-table :is(th,td){padding:13px 12px 13px 0;border-bottom:1px solid ${V('line', 'rule', '#e5e7eb')};text-align:left;vertical-align:top;line-height:1.7;font-weight:400}
.aff-table thead th{font-size:.86em;font-weight:700;opacity:.7;white-space:nowrap}
.aff-table tbody th{font-weight:700;min-width:7em}
.aff-table [data-ph]{overflow-wrap:break-word}
.aff-cap{display:flex;align-items:center;gap:8px;margin:10px 0 0;font-size:12px;opacity:.8}
.aff-foot{margin:0;font-size:12px;line-height:1.9;opacity:.8}
.aff-page-notice{padding:8px 20px 0;text-align:center}
.aff-page-notice .aff-notice{margin:0 auto}
.aff-page-foot{padding:14px 20px 22px;text-align:center;color:${V('ink', 'text', '#1f2937')}}
.aff-cards{display:grid;gap:18px;max-width:46rem;margin:0 auto}
.aff-cards>*{min-width:0}
.aff-cards .aff-card,.aff-cards .aff-table{margin:0}
.aff-cards .aff-cap{font-size:12px}
@media(max-width:560px){.aff-card{grid-template-columns:minmax(0,1fr);gap:14px;padding:14px}.aff-photo img{aspect-ratio:16/10}.aff-card .aff-go{gap:8px}.aff-btn{flex:1 1 8em;padding:8px 12px}.aff-table table{min-width:32em}}
`.trim();
