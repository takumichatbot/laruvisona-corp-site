/*
  ページがいくつもあるサイトの、ページの切り替え（公開した HTML の中で動くスクリプト）。2026-12-22

  以前の形には、2 つの不具合があった（最初の版から。2026-12-22 に手元のブラウザで確かめた）：
  ・「お問い合わせ（#contact）」のように、ページの中の場所へ行くボタンを押すと、画面がまっ白になる
    （# の後ろを、いつもページの名前として扱い、全部のページを隠していた）
  ・開いたときと戻るときに、そのたび履歴を足していたので、戻るボタンで前のサイトへ帰れない
  いまの形：
  ・# の後ろがページの中の場所なら、その場所のあるページを開いて、そこまで動かす。無い場所なら、いまのページのまま
  ・履歴を足すのは、メニューでページを替えたときだけ

  公開済みの HTML（published_html）にも以前の形が残っているので、配信のときに差し替える（replaceOldPageSwitch。lib/published-html.ts の決まりと同じく、元の行は書き換えない）
*/
import { jsonForScript } from './safe-markup';

/** ページの見出し・説明（LHP_SEO）のあとに置くスクリプトの中身 */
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
function lhpPage(e,id){
  if(e)e.preventDefault();
  if(window.location.hash.slice(1)!==id)window.history.pushState({},'','#'+id);
  lhpShow(id);
}
function lhpHash(){
  var id=window.location.hash.slice(1);
  try{id=decodeURIComponent(id);}catch(e){}
  lhpShow(id);
}
window.addEventListener('DOMContentLoaded',lhpHash);
window.addEventListener('popstate',lhpHash);
window.addEventListener('hashchange',lhpHash);`;
}

const OLD = /function lhpPage\(e,id\)\{\n {2}if\(e\)e\.preventDefault\(\);\n {2}document\.querySelectorAll\('\.lhp-page'\)[\s\S]*?var startId=hash\|\|'([^']{1,80})';[\s\S]*?window\.addEventListener\('popstate',function\(\)\{[\s\S]*?\n\}\);/;

/* ── ページごとの題と説明（LHP_SEO）。ページを替えたときに、ブラウザの題がこれに替わる ── */
type PageSeo = Record<string, { title?: string; desc?: string }>;
const SEO = /var LHP_SEO=(\{[^\n]*\});\n/;
function readSeo(html: string): PageSeo | null {
  const m = SEO.exec(html);
  if (!m) return null;
  try { const v = JSON.parse(m[1]) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? v as PageSeo : null; } catch { return null; }
}
/** 題と説明を 1 つずつ替える（null：そのまま） */
export function mapPageSeo(html: string, change: (text: string) => string | null): string {
  const seo = readSeo(html);
  if (!seo) return html;
  const one = (t: string | undefined) => (typeof t === 'string' && t ? change(t) ?? t : t);
  const next = Object.fromEntries(Object.entries(seo).map(([id, x]) => [id, { title: one(x?.title), desc: one(x?.desc) }]));
  return html.replace(SEO, () => `var LHP_SEO=${jsonForScript(next)};\n`);
}
/** 公開の HTML に入っている、ページごとの題と説明（訳すもとにする） */
export function pageSeoTexts(html: string): string[] {
  return Object.values(readSeo(html) ?? {}).flatMap((x) => [x?.title, x?.desc]).filter((t): t is string => typeof t === 'string' && !!t);
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (t: string) => t.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m);

/** 公開済みの HTML の、以前の切り替えを、いまの形に差し替える（ページが 1 つのサイト・いまの形の HTML は、そのまま） */
export function replaceOldPageSwitch(html: string): string {
  const s = String(html ?? '');
  if (!s.includes('function lhpPage(e,id){')) return s;
  const fixed = s.replace(OLD, (_m, first: string) => pageSwitchJs(first));
  // 以前は、題の「&」を &amp; と書いていたので、ページを替えるとブラウザの題に「&amp;」と出ていた
  return fixed === s ? s : mapPageSeo(fixed, decode);
}
