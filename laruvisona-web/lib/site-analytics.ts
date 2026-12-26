/**
 * お客さまのサイトに、お店が自分で入れた計測（Google アナリティクス・Microsoft Clarity）と、その Cookie のお知らせ。2026-12-27
 *
 * 前は 2 つの困りごとがあった：
 *   ・計測を何も入れていないサイトにも、はじめての人の画面の下に、Cookie の帯が必ず出ていた（カートの「レジに進む」も隠れた）
 *   ・「拒否」を押しても、計測は止まらなかった
 * いまは、計測を入れたサイトにだけ帯を出し、「拒否」を押した人には読み込まない（途中で押したら、そこで止めて Cookie を消す）。
 *
 * 出す所は 3 つ：公開ページ（app/hp/[slug]/page.tsx）・記事とショップ（components/SiteExtras.tsx）・HTML の書き出し（lib/html-export.ts）。
 * 公開したときの HTML に焼き込まれた古い帯と計測は、配信のときに落とす（lib/published-html.ts）。
 */
import { escapeHtml, jsonForScript, safeToken, safeUrl } from './safe-markup';

export type SiteAnalytics = { ga: string; clarity: string };
/**
 * 選んだことの控え（見ている人のブラウザの中）。お店ごとに分ける：laruvisona.jp/hp/… は、どのお店のサイトも同じ場所に控えが入るため。
 * 前の控え（お店の区別が無い）の「拒否」は、いまも拒否として扱う
 */
export const CONSENT_KEY = 'lhp_cookie_consent';
const keyOf = (a: SiteAnalytics) => `${CONSENT_KEY}:${a.ga}:${a.clarity}`;

export function siteAnalytics(settings: unknown): SiteAnalytics {
  const s = (settings && typeof settings === 'object' ? settings : {}) as { gaTrackingId?: unknown; clarityId?: unknown };
  const id = (v: unknown) => (typeof v === 'string' ? safeToken(v) : '');
  return { ga: id(s.gaTrackingId), clarity: id(s.clarityId) };
}
export const hasAnalytics = (a: SiteAnalytics) => !!(a.ga || a.clarity);

/** お店がいちばん下の帯に「プライバシーポリシー」を置いていれば、その行き先。無ければ何も出さない（会社のポリシーへ飛ばさない） */
export function privacyLinkOf(settings: unknown): { label: string; href: string } | null {
  const links = ((settings as { globalFooter?: { links?: Array<{ label?: unknown; href?: unknown }> } } | null)?.globalFooter?.links ?? []);
  const l = (Array.isArray(links) ? links : []).find((x) => /プライバシー|個人情報|privacy/i.test(String(x?.label ?? '')) && String(x?.href ?? '').trim());
  return l ? { label: String(l.label), href: safeUrl(String(l.href), '#') } : null;
}

/** 計測を読み込むスクリプト（<script> の中身）。「拒否」を選んだ人には読み込まない。gtag は、ほかのスクリプトが呼んでも困らないように、いつも置く */
export function analyticsJs(a: SiteAnalytics): string {
  if (!hasAnalytics(a)) return '';
  return `(function(w,d){var GA=${jsonForScript(a.ga)},CL=${jsonForScript(a.clarity)},no=false;try{no=localStorage.getItem(${jsonForScript(keyOf(a))})==='rejected'||localStorage.getItem('${CONSENT_KEY}')==='rejected'}catch(e){}`
    + `w.dataLayer=w.dataLayer||[];w.gtag=w.gtag||function(){w.dataLayer.push(arguments)};`
    + `function add(u){var s=d.createElement('script');s.async=true;s.src=u;(d.head||d.documentElement).appendChild(s)}`
    + `w.lhpAnalyticsOff=function(){if(GA)w['ga-disable-'+GA]=true;if(typeof w.clarity==='function')try{w.clarity('stop')}catch(e){}`
    + `(d.cookie||'').split(';').forEach(function(c){var k=c.split('=')[0].trim();if(!/^(_ga|_gid$|_gat|_clck$|_clsk$)/.test(k))return;var h=location.hostname.split('.');for(var i=0;i<h.length;i++)d.cookie=k+'=; Max-Age=0; path=/; domain=.'+h.slice(i).join('.');d.cookie=k+'=; Max-Age=0; path=/'})};`
    + `if(no){if(GA)w['ga-disable-'+GA]=true;return}`
    + `if(GA){w.gtag('js',new Date());w.gtag('config',GA);add('https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(GA))}`
    + `if(CL){w.clarity=w.clarity||function(){(w.clarity.q=w.clarity.q||[]).push(arguments)};add('https://www.clarity.ms/tag/'+encodeURIComponent(CL))}`
    + `})(window,document);`;
}

/** Cookie のお知らせの帯（計測を入れたサイトだけ）。1 度選べば、次からは出ない。画面の下の固定のボタンは、--lhp-cookie-h の分だけ上へ逃がす（<html> には書かない：React が受け取る前に変わると、食い違いの知らせが出る） */
export function cookieNotice(a: SiteAnalytics, privacy: { label: string; href: string } | null): string {
  if (!hasAnalytics(a)) return '';
  const names = [a.ga && 'Google アナリティクス', a.clarity && 'Microsoft Clarity'].filter(Boolean).join('・');
  const link = privacy ? ` <a href="${escapeHtml(privacy.href)}" style="color:#93c5fd;text-decoration:underline">${escapeHtml(privacy.label)}</a>` : '';
  const btn = 'min-height:44px;padding:8px 18px;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit;';
  return `<div id="lhp-cookie-banner" role="region" aria-label="Cookie のお知らせ" style="display:none;position:fixed;bottom:0;left:0;right:0;z-index:9999;background:#1e293b;border-top:1px solid rgba(255,255,255,0.1);padding:12px 16px calc(12px + env(safe-area-inset-bottom));font-family:inherit">
  <div style="max-width:880px;margin:0 auto;display:flex;align-items:center;gap:10px 16px;flex-wrap:wrap">
    <p style="margin:0;font-size:13px;line-height:1.7;color:#e2e8f0;flex:1;min-width:240px">アクセスの様子を知るために、Cookie を使っています（${names}）。「拒否」を押すと、使いません。${link}</p>
    <div style="display:flex;gap:8px;flex-shrink:0"><button type="button" id="lhp-cookie-reject" style="${btn}border:1px solid rgba(255,255,255,0.35);background:transparent;color:#e2e8f0">拒否</button><button type="button" id="lhp-cookie-accept" style="${btn}border:none;background:#fff;color:#111827">同意する</button></div>
  </div>
</div>
<style id="lhp-cookie-h"></style>
<script>(function(){var KEY=${jsonForScript(keyOf(a))},OLD='${CONSENT_KEY}',b=document.getElementById('lhp-cookie-banner'),was=null;if(!b)return;try{was=localStorage.getItem(KEY)||(localStorage.getItem(OLD)==='rejected'?'rejected':null)}catch(e){}
function shift(px){document.getElementById('lhp-cookie-h').textContent=':root{--lhp-cookie-h:'+px+'px}'}
function done(v){try{localStorage.setItem(KEY,v)}catch(e){}b.style.display='none';shift(0);if(v==='rejected'&&window.lhpAnalyticsOff)window.lhpAnalyticsOff()}
document.getElementById('lhp-cookie-accept').onclick=function(){done('accepted')};document.getElementById('lhp-cookie-reject').onclick=function(){done('rejected')};
if(was)return;b.style.display='block';shift(b.offsetHeight);if(window.ResizeObserver)try{new ResizeObserver(function(){if(b.style.display!=='none')shift(b.offsetHeight)}).observe(b)}catch(e){}})();</script>`;
}

/** 公開したときの HTML に焼き込まれた帯（いまの形・前の形）を落とす。配信するページが、いまの設定に合わせて出し直す */
export const withoutCookieNotice = (html: string): string =>
  html.replace(/<div id="lhp-cookie-banner"[\s\S]*?<script>\s*\(function\(\)\{(?:(?!<\/script>)[\s\S])*?lhp_cookie_consent[\s\S]*?<\/script>\s*/g, '');
