/*
  ページがいくつもあるサイトの、ページの分け方。2026-12-22

  1. 公開のページ（/hp/<slug>・独自ドメイン）：ページごとに本物の URL を持つ（/menu など）。
     公開した HTML（published_html）には全部のページが入っているので、配信のときに、開かれたページだけを残して、
     ほかのページへの # リンクを本物の URL に替える（servePage）。題・説明・正規 URL・サイトマップもページごと。
     アプリの「ページの URL」は、前から「公開の URL の後ろに付きます」と書いていたが、どこも使っておらず、開けなかった
  2. 書き出した HTML（1 枚のファイル）と、制作スタジオのプレビュー：1 枚の中で、# の後ろでページを切り替える（pageSwitchJs）
  3. 以前の形で公開した HTML（ページの URL を持たない）：2 と同じ切り替えで動かす（replaceOldPageSwitch）

  以前の切り替えには、2 つの不具合があった（最初の版から。手元のブラウザで確かめた）：
  ・「お問い合わせ（#contact）」のように、ページの中の場所へ行くボタンを押すと、画面がまっ白になる
    （# の後ろを、いつもページの名前として扱い、全部のページを隠していた）
  ・開いたときと戻るときに、そのたび履歴を足していたので、戻るボタンで前のサイトへ帰れない（1 枚のファイルで開いたとき）
*/
import { escapeHtml, jsonForScript } from './safe-markup';

/* ── ページの URL ── */
export const PAGE_PATH = /^\/[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** 公開のサイトが、ほかのことに使っている URL（app/hp/[slug]/ の下・proxy.ts がそのまま通す所） */
export const RESERVED_PAGE_PATHS: ReadonlySet<string> = new Set(['/articles', '/post', '/reserve', '/shop', '/opengraph-image', '/api', '/hp', '/laruhp']);

/** 各ページの、公開の URL の後ろに付く所（最初のページは /）。使えない名前・重なる名前のページは /page-2 の形にする */
export function pagePaths(pages: Array<{ path?: unknown }>): string[] {
  const own = pages.map((p) => String(p?.path ?? '').trim().toLowerCase().replace(/\/+$/, ''));
  const used = new Set<string>(['/']);
  return own.map((path, i) => {
    if (!i) return '/';
    let use = PAGE_PATH.test(path) && !RESERVED_PAGE_PATHS.has(path) && !used.has(path) ? path : '';
    for (let n = i + 1; !use; n++) if (!used.has(`/page-${n}`) && !own.includes(`/page-${n}`)) use = `/page-${n}`;
    used.add(use);
    return use;
  });
}

/* ── ページごとの題・説明・URL（公開した HTML の中の LHP_SEO）── */
type PageSeo = { title?: string; desc?: string; path?: string };
const SEO = /var LHP_SEO=(\{[^\n]*\});\n/;
export function readPageSeo(html: string): Record<string, PageSeo> | null {
  const m = SEO.exec(html);
  if (!m) return null;
  try { const v = JSON.parse(m[1]) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, PageSeo> : null; } catch { return null; }
}
/** 題と説明を 1 つずつ替える（null：そのまま） */
export function mapPageSeo(html: string, change: (text: string) => string | null): string {
  const seo = readPageSeo(html);
  if (!seo) return html;
  const one = (t: string | undefined) => (typeof t === 'string' && t ? change(t) ?? t : t);
  const next = Object.fromEntries(Object.entries(seo).map(([id, x]) => [id, { ...x, title: one(x?.title), desc: one(x?.desc) }]));
  return html.replace(SEO, () => `var LHP_SEO=${jsonForScript(next)};\n`);
}
/** 公開した HTML に入っている、ページごとの題と説明（訳すもとにする） */
export function pageSeoTexts(html: string): string[] {
  return Object.values(readPageSeo(html) ?? {}).flatMap((x) => [x?.title, x?.desc]).filter((t): t is string => typeof t === 'string' && !!t);
}
/** 公開した HTML の、最初のページのほかのページの URL（サイトマップ・題を決めるとき）。ページの URL を持たない HTML は空 */
export function publicPages(html: string): Array<{ id: string; path: string; title: string; desc: string }> {
  const seo = readPageSeo(html);
  if (!seo) return [];
  const all = Object.entries(seo).map(([id, x]) => ({ id, path: typeof x?.path === 'string' ? x.path : '', title: x?.title ?? '', desc: x?.desc ?? '' }));
  return all.every((x) => x.path) ? all : [];
}

/* ── 書き出すときの、ページの入れ物（配信のときに、ページごとに切り分けられるように印を付ける）── */
export const pageBox = (index: number, id: string, html: string): string =>
  `<!--lhp-page:${index}--><div id="${escapeHtml(id)}" class="lhp-page"${index > 0 ? ' hidden' : ''}>${html}</div><!--/lhp-page:${index}-->`;
const BOX = /<!--lhp-page:(\d+)--><div id="([^"]*)" class="lhp-page"(?: hidden)?>([\s\S]*?)<!--\/lhp-page:\1-->/g;
/** メニュー（いくつもページがあるとき）。書き出したファイルでも動くように、行き先は # で書く */
export function pageMenu(siteName: string, pages: Array<{ id: string; name: string }>): string {
  const link = (cls: string, id: string, text: string) => `<a class="${cls}" data-page="${escapeHtml(id)}" href="#${escapeHtml(encodeURIComponent(id))}" onclick="lhpPage(event,this)">${escapeHtml(text)}</a>`;
  return `<nav class="lhp-navbar" id="lhp-navbar">
  <div class="lhp-navbar-inner">
    ${link('lhp-navbar-brand', pages[0].id, siteName)}
    <button class="lhp-nav-toggle" aria-label="メニュー" onclick="document.getElementById('lhp-nav-menu').classList.toggle('lhp-nav-open')">☰</button>
    <ul class="lhp-nav-menu" id="lhp-nav-menu">
      ${pages.map((p) => `<li>${link('lhp-nav-link', p.id, p.name)}</li>`).join('')}
    </ul>
  </div>
</nav>`;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (t: string) => t.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m);
const percent = (t: string) => { try { return decodeURIComponent(t); } catch { return t; } };

/*
  メニューの右の、言葉の切り替え（訳してある言葉があるサイトだけ）。2026-12-28
  前は、言葉の行き来がページのいちばん下にしか無く、海外のお客さまが訳したページに気づけなかった。見ているページのまま、言葉だけが替わる。
  見た目はここに持つ（公開した HTML には書体と色が焼き込んであるので、以前に公開したサイトにも、公開し直さずに出る）
*/
const LANG_NAMES: Record<string, string> = { ja: '日本語', en: 'EN', zh: '中文', ko: '한국어' };
const LANG_CSS = '.lhp-nav-langs{display:flex;align-items:center;gap:2px;margin-left:10px;padding-left:14px;border-left:1px solid color-mix(in srgb,currentColor 18%,transparent);font-size:.8125rem;white-space:nowrap}'
  + '.lhp-nav-langs>*{padding:8px 6px;color:inherit;text-decoration:none;opacity:.6}.lhp-nav-langs>a:hover{opacity:1}.lhp-nav-langs>[aria-current]{opacity:1;font-weight:700}'
  + '@media(min-width:601px) and (max-width:940px){.lhp-nav-langs{display:none}}@media(min-width:601px){.lhp-nav-langs-sp{display:none}}'
  + '@media(max-width:600px){.lhp-nav-langs{margin:0;padding:6px 8px;border-left:0;gap:10px;font-size:.9375rem}.lhp-nav-langs>*{padding:12px 6px}}';
/** 横に並べたときの、およその幅（全角は文字の大きさ・半角はその 6 割） */
const textWidth = (t: string, size: number) => [...decode(t)].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? size * 0.6 : size), 0);
/** メニュー（店名とページの名前）の右に、言葉の切り替えを置く余りがあるか。ページの多いサイトでは、スマホのメニューの中にだけ出す（下の言葉のリンクは、いつもある） */
function langsFit(nav: string, langs: number): boolean {
  const brand = />([^<]*)<\/a>/.exec(nav)?.[1] ?? '';
  const links = [...nav.matchAll(/<a class="lhp-nav-link[^>]*>([^<]*)<\/a>/g)].map((m) => textWidth(m[1], 14.5) + 32);
  return textWidth(brand, 17) + 24 + links.reduce((a, b) => a + b, 0) + 40 + (langs + 1) * 48 <= 1052;
}
function langMenu(here: string, lang: string | null | undefined, langs: readonly string[], fits: boolean): string {
  const now = lang || 'ja';
  const one = (code: string) => (code === now
    ? `<span lang="${code}" aria-current="true">${LANG_NAMES[code]}</span>`
    : `<a href="${escapeHtml(here || '/')}${code === 'ja' ? '' : `?lang=${code}`}" hreflang="${code}" lang="${code}">${LANG_NAMES[code]}</a>`);
  return `<li class="lhp-nav-langs${fits ? '' : ' lhp-nav-langs-sp'}" role="group" aria-label="Language">${['ja', ...langs].map(one).join('')}</li>`;
}

/** 編集の画面の完成像：直しているページだけを見せる（ページがいくつもあるサイト）。見つからなければ最初のページ。リンクは、編集の画面では動かない */
export function showPage(html: string, id: string | undefined): string {
  const path = publicPages(html).find((x) => x.id === id)?.path ?? '/';
  const served = servePage(html, { page: path.slice(1), base: 'https://preview.invalid' });
  return served && served !== 'none' ? served.html : html;
}

/** link：# の後ろの名前（ページの id・場所の名前）→ 本物の URL。いま開いているページの中なら null（ポップアップのボタンのように、HTML に無いリンクのため） */
export type ServedPage = { html: string; id: string; path: string; link: (to: string) => string | null };
/**
 * 公開した HTML から、開かれたページだけの HTML を作る。
 * page：URL の後ろ（'' は最初のページ）・base：サイトの正規 URL・lang：訳したページの言葉（リンクにも引き継ぐ）・langs：訳してある言葉（メニューに切り替えを出す）
 * null：ページごとの URL を持たない HTML（ページが 1 つ・以前の形）。'none'：そのページは無い
 */
export function servePage(html: string, o: { page: string; base: string; lang?: string | null; langs?: readonly string[] }): ServedPage | 'none' | null {
  const pages = publicPages(html);
  if (!pages.length || !html.includes('<!--lhp-page:0-->')) return null;
  const start = pages.find((x) => x.path === (o.page ? `/${o.page.toLowerCase()}` : '/'));
  if (!start) return 'none';
  const byId = new Map(pages.map((x) => [x.id, x]));
  const url = (id: string) => `${o.base.replace(/\/$/, '')}${byId.get(id)!.path === '/' ? '' : byId.get(id)!.path}${o.lang ? `?lang=${encodeURIComponent(o.lang)}` : ''}`;
  // 場所の名前（お問い合わせ・予約など）→ それがあるページ。同じ名前が、開いたページにもあれば、そちら
  const owner = new Map<string, string>();
  let out = html.replace(BOX, (_m, _n: string, raw: string, body: string) => {
    const id = decode(raw);
    for (const a of body.matchAll(/\sid="([^"]+)"/g)) if (id === start.id || !owner.has(decode(a[1]))) owner.set(decode(a[1]), id);
    return id === start.id ? `<div id="${raw}" class="lhp-page">${body}` : '';
  });
  // ほかのページ・ほかのページの中の場所へのリンクを、本物の URL に
  const link = (to: string): string | null => {
    if (byId.has(to)) return url(to);
    const at = owner.get(to);
    return at && at !== start.id ? `${url(at)}#${encodeURIComponent(to)}` : null;
  };
  out = out.replace(/\shref="#([^"]+)"/g, (m, raw: string) => { const u = link(percent(decode(raw))); return u ? ` href="${escapeHtml(u)}"` : m; });
  out = out.replace(/\sonclick="lhpPage\(event,this\)"/g, '')
    .replace(`<a class="lhp-nav-link" data-page="${escapeHtml(start.id)}"`, (m) => `${m.replace('lhp-nav-link', 'lhp-nav-link lhp-nav-active')} aria-current="page"`)
    .replace(/<script>\nvar LHP_SEO=[^\n]*\n[\s\S]*?<\/script>/, '');
  const langs = (o.langs ?? []).filter((l) => l !== 'ja' && LANG_NAMES[l]);
  if (langs.length) {
    const here = `${o.base.replace(/\/$/, '')}${start.path === '/' ? '' : start.path}`;
    out = out.replace(/(<nav class="lhp-navbar"[\s\S]*?<ul class="lhp-nav-menu" id="lhp-nav-menu">[\s\S]*?)(\s*<\/ul>)/, (_m, a: string, b: string) => `<style>${LANG_CSS}</style>${a}${langMenu(here, o.lang, langs, langsFit(a, langs.length))}${b}`);
  }
  return { html: out, id: start.id, path: start.path, link };
}

/* ── 1 枚の中での切り替え（書き出したファイル・プレビュー・以前の形で公開した HTML）── */
/** ページの題・説明（LHP_SEO）のあとに置くスクリプトの中身 */
export function pageSwitchJs(firstId: string): string {
  return `var LHP_FIRST=${jsonForScript(firstId)},LHP_ON=false;
function lhpShow(id){
  var el=id?document.getElementById(id):null,pg=el&&el.closest?el.closest('.lhp-page'):null;
  if(!pg){if(id&&LHP_ON)return;el=pg=document.getElementById(LHP_FIRST);if(!pg)return;}
  LHP_ON=true;
  document.querySelectorAll('.lhp-page').forEach(function(x){x.hidden=x!==pg;});
  document.querySelectorAll('.lhp-nav-link').forEach(function(a){a.classList.toggle('lhp-nav-active',a.getAttribute('data-page')===pg.id);});
  var menu=document.getElementById('lhp-nav-menu');if(menu)menu.classList.remove('lhp-nav-open');
  var s=LHP_SEO[pg.id];
  if(s){
    document.title=s.title;
    var m=document.querySelector('meta[name="description"]');
    if(m)m.setAttribute('content',s.desc);
  }
  if(el===pg){window.scrollTo(0,0);return;}
  var bar=document.getElementById('lhp-navbar');
  window.scrollTo(0,Math.max(0,el.getBoundingClientRect().top+window.pageYOffset-(bar?bar.offsetHeight:0)));
}
function lhpPage(e,to){
  if(e)e.preventDefault();
  var id=typeof to==='string'?to:to.getAttribute('data-page');
  if(lhpId()!==id)window.history.pushState({},'','#'+encodeURIComponent(id));
  lhpShow(id);
}
function lhpId(){
  var id=window.location.hash.slice(1);
  try{return decodeURIComponent(id);}catch(e){return id;}
}
function lhpHash(){lhpShow(lhpId());}
if(document.readyState==='loading')window.addEventListener('DOMContentLoaded',lhpHash);else lhpHash();
window.addEventListener('popstate',lhpHash);
window.addEventListener('hashchange',lhpHash);`;
}

const OLD = /function lhpPage\(e,id\)\{\n {2}if\(e\)e\.preventDefault\(\);\n {2}document\.querySelectorAll\('\.lhp-page'\)[\s\S]*?var startId=hash\|\|'([^']{1,80})';[\s\S]*?window\.addEventListener\('popstate',function\(\)\{[\s\S]*?\n\}\);/;
/** 以前の形で公開した HTML の切り替えを、いまの形に差し替える（ページが 1 つのサイト・いまの形の HTML は、そのまま） */
export function replaceOldPageSwitch(html: string): string {
  const s = String(html ?? '');
  if (!s.includes('function lhpPage(e,id){')) return s;
  const fixed = s.replace(OLD, (_m, first: string) => pageSwitchJs(first));
  // 以前は、題の「&」を &amp; と書いていたので、ページを替えるとブラウザの題に「&amp;」と出ていた
  return fixed === s ? s : mapPageSeo(fixed, decode);
}
