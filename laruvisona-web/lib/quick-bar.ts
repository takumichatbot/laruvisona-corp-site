/*
  スマホの画面の下に、いつも出しておくボタン（電話・LINE・地図・お問い合わせ・予約 から 3 つまで）。2026-12-28
  スマホで見ているお客さまが、どのページの、どこを読んでいても、1 回押すだけで電話や予約へ進めるように。パソコンでは出さない。
  ・決める所：サイト全体の設定（settings.quickBar）。Web は制作スタジオの「サイト全体」、アプリは「ページとデザイン」
  ・電話番号と住所は、店の情報（settings.businessInfo。「SEO設定」と同じもの）。空なら、サイトの中に書いてあるもの（lib/site-own-facts.ts）
  ・行き先の無いボタン（番号が無い・予約の節が無い）は、出さない。1 つも無ければ、帯ごと出さない
  ・フォームを入れている間は引っ込む（送るボタンに重ならないように）
  前の「予約の節の、スマホの画面下の予約ボタン」（stickyCta。予約の節があるページにしか出ない）の代わり。こちらを出しているサイトでは、前のものは出さない
*/
import type { Block } from '@/types/laruHP';
import { mapSearchUrl } from './map-embed';
import { siteUrl } from './public-site-url';
import { publicPages, servePage } from './page-switch';
import { escapeHtml } from './safe-markup';
import { ownFacts } from './site-own-facts';

export const BAR_KINDS = ['tel', 'line', 'map', 'contact', 'booking'] as const;
export type BarKind = (typeof BAR_KINDS)[number];
export const BAR_MAX = 3;
export const BAR_LABEL: Record<BarKind, string> = { tel: '電話する', line: 'LINE', map: '地図', contact: 'お問い合わせ', booking: '予約する' };
export type QuickBar = { on: boolean; items: BarKind[]; line: string };
type Pages = Array<{ blocks?: Block[] | unknown }>;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** 大事な順（4 つ以上入っていたときに残す順・色の付いたボタンを決める順） */
const FIRST: readonly BarKind[] = ['booking', 'contact', 'tel', 'line', 'map'];
/** 並びは、いつも同じ（予約は、親指の届きやすい右の端）。3 つまで */
export const barItems = (v: unknown): BarKind[] => { const list = Array.isArray(v) ? v : [], keep = FIRST.filter((k) => list.includes(k)).slice(0, BAR_MAX); return BAR_KINDS.filter((k) => keep.includes(k)); };
/** 保存してある設定。書いていなければ、出さない */
export function readBar(settings: unknown): QuickBar {
  const b = rec(rec(settings).quickBar);
  return { on: b.on === true, items: barItems(b.items), line: text(b.line, 300) };
}

/**
 * LINE 公式アカウントの、友だち追加のページ。受けるもの：友だち追加の URL（https://lin.ee/… ・ https://line.me/…）か、ID（@ から始まるもの）。
 * 読めないものは null（ほかのサイトへ送らないように、LINE の住所だけを通す）
 */
export function lineUrl(input: unknown): string | null {
  const v = text(input, 300).normalize('NFKC');
  if (/^@[a-z0-9._-]{3,20}$/i.test(v)) return `https://line.me/R/ti/p/${encodeURIComponent(v)}`;
  try {
    const u = new URL(/^(?:lin\.ee|line\.me|page\.line\.me|liff\.line\.me)\//i.test(v) ? `https://${v}` : v);
    return u.protocol === 'https:' && !u.username && !u.port && /^(?:lin\.ee|line\.me|page\.line\.me|liff\.line\.me)$/.test(u.hostname) && u.pathname.length > 1 ? u.href : null;
  } catch { return null; }
}

const blocksOf = (pages: Pages): Block[] => pages.flatMap((p) => (Array.isArray(p?.blocks) ? p.blocks as Block[] : [])).filter((b) => b && typeof b === 'object');
/** 店の情報（電話・住所）。無ければ、サイトの中に書いてあるもの */
export function barFacts(settings: unknown, pages: Pages): { phone: string; place: string } {
  const info = rec(rec(settings).businessInfo), own = ownFacts(pages as Array<{ blocks?: unknown }>);
  return { phone: text(info.phone, 40) || own.phone, place: text(info.address) || own.place };
}
const telHref = (phone: string): string | null => { const n = phone.normalize('NFKC').replace(/[^\d+]/g, ''); return /^\+?\d{9,15}$/.test(n) ? `tel:${n}` : null; };

export type BarLink = { kind: BarKind; label: string; href: string; main: boolean };
/** いま出るボタン。bookingUrl：空いている時間から選ぶ予約のページ（その形の予約の節があるときは、節ではなく、予約のページへ直接） */
export function barLinks(settings: unknown, pages: Pages, bookingUrl = '#booking'): BarLink[] {
  const bar = readBar(settings);
  if (!bar.on) return [];
  const blocks = blocksOf(pages), facts = barFacts(settings, pages), booking = blocks.filter((b) => b.type === 'booking');
  const to: Record<BarKind, string | null> = {
    tel: telHref(facts.phone), line: lineUrl(bar.line), map: facts.place ? mapSearchUrl(facts.place) : null,
    contact: blocks.some((b) => b.type === 'contact') ? '#contact' : null,
    booking: booking.length ? (booking.some((b) => rec(b.data).mode === 'schedule') ? bookingUrl : '#booking') : null,
  };
  const live = bar.items.filter((k) => to[k]);
  const main = FIRST.find((k) => live.includes(k));   // 色の付いたボタンは 1 つだけ
  return live.map((k) => ({ kind: k, label: BAR_LABEL[k], href: to[k]!, main: k === main }));
}
/** 選んであるのに、まだ出ないもの（足りないもの） */
export function barMissing(settings: unknown, pages: Pages): BarKind[] {
  const bar = readBar(settings), live = new Set(barLinks({ ...rec(settings), quickBar: { ...bar, on: true } }, pages).map((x) => x.kind));
  return bar.items.filter((k) => !live.has(k));
}
/** 新しいサイトのはじめの形：電話番号があれば電話、予約か問い合わせの節があれば、そのボタン */
export function firstBar(pages: Pages, phone: string): QuickBar {
  const blocks = blocksOf(pages), items: BarKind[] = [...(telHref(phone) ? ['tel' as const] : []), ...(blocks.some((b) => b.type === 'booking') ? ['booking' as const] : blocks.some((b) => b.type === 'contact') ? ['contact' as const] : [])];
  return { on: items.length > 0, items: barItems(items), line: '' };
}
/** 新しいサイトの、はじめの設定：スマホの下に出すボタンと、店の情報（本人が入れた電話番号だけ） */
export function firstSettings(pages: Pages, phone: string | undefined): { quickBar?: QuickBar; businessInfo?: { phone: string } } {
  const tel = (phone ?? '').trim(), bar = firstBar(pages, tel);
  return { ...(bar.on ? { quickBar: bar } : {}), ...(telHref(tel) ? { businessInfo: { phone: tel } } : {}) };
}

const ICON: Record<BarKind, string> = {
  tel: '<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>',
  line: '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/>',
  map: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  contact: '<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/>',
  booking: '<path d="M8 2v4M16 2v4M3 10h18"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="m9 16 2 2 4-4"/>',
};
/** 帯（公開した HTML に入れる）。color：色の付いたボタンの地と文字（サイトの差し色）。LINE と地図は、アプリや別の画面で開く */
export function barHtml(links: BarLink[], color: { main: string; on: string }): string {
  if (!links.length) return '';
  const one = (x: BarLink) => `<a class="lhp-bar-btn${x.main ? ' lhp-bar-main' : ''}" data-bar="${x.kind}" href="${escapeHtml(x.href)}"${x.kind === 'line' || x.kind === 'map' ? ' target="_blank" rel="noopener"' : ''}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[x.kind]}</svg><span>${escapeHtml(x.label)}</span></a>`;
  return `<nav class="lhp-bar" data-count="${links.length}" aria-label="すぐに使えるボタン" style="--lhp-bar-main:${escapeHtml(color.main)};--lhp-bar-on:${escapeHtml(color.on)}">${links.map(one).join('')}</nav>`;
}

/** 帯の高さ（下の余白とチャットの丸いボタンの位置を、これに合わせる） */
export const BAR_HEIGHT = 69;
export const BAR_CSS = `
.lhp-bar{display:none}
@media(max-width:640px){
  .lhp-bar{position:fixed;left:0;right:0;bottom:var(--lhp-cookie-h,0px);z-index:60;display:flex;gap:8px;box-sizing:border-box;padding:8px 12px calc(8px + env(safe-area-inset-bottom));background:color-mix(in srgb,var(--lhp-d-bg,#fff) 95%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-top:1px solid var(--lhp-d-line,#e2e6ea);transition:transform .25s,opacity .25s,bottom .2s}
  .lhp-bar-btn{flex:1 1 0;min-width:0;min-height:52px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:8px;padding:0 6px;border:1px solid var(--lhp-d-line,#d5dbe1);border-radius:min(var(--lhp-btn-r,10px),14px);background:var(--lhp-d-bg,#fff);color:var(--lhp-d-ink,#1f2937);font-size:15px;font-weight:700;line-height:1.2;letter-spacing:.02em;white-space:nowrap;text-decoration:none}
  .lhp-bar-main{background:var(--lhp-bar-main);border-color:var(--lhp-bar-main);color:var(--lhp-bar-on)}
  .lhp-bar-btn svg{flex:none}
  .lhp-bar[data-count="3"] .lhp-bar-btn{flex-direction:column;gap:3px;font-size:12px}
  .lhp-bar-off{transform:translateY(130%);opacity:0;pointer-events:none}
  /* 帯の分だけ、いちばん下を空ける。サイトの下の帯（フッター）があるときは、その中を（引っ込んだときに、白い帯が残らないように） */
  body:has(.lhp-bar){padding-bottom:calc(${BAR_HEIGHT}px + env(safe-area-inset-bottom))}
  body:has(.lhp-bar):has(footer>.lhp-foot){padding-bottom:0}
  body:has(.lhp-bar) footer:has(>.lhp-foot){padding-bottom:calc(${BAR_HEIGHT}px + env(safe-area-inset-bottom))}
  /* カートに商品が入っているときは、下の帯はカートだけにする */
  body:has([id^="lhp-shopbar-"][style*="display: block"]) .lhp-bar{display:none}
}
@media(prefers-reduced-motion:reduce){.lhp-bar{transition:none}}
@media print{.lhp-bar{display:none}}`;
/** フォームが見えている間・文字を入れている間は、引っ込める */
export const BAR_JS = `(function(){var b=document.querySelector('.lhp-bar');if(!b)return;var seen=new Set(),typing=false;
function set(){var off=typing||seen.size>0;b.classList.toggle('lhp-bar-off',off);if(off)b.setAttribute('inert','');else b.removeAttribute('inert')}
if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)seen.add(e.target);else seen.delete(e.target)});set()},{threshold:.12});
document.querySelectorAll('#booking form,#contact form,#contact laru-form,[data-lhp-meeting]').forEach(function(f){io.observe(f)})}
document.addEventListener('focusin',function(e){var t=e.target;if(t&&t.matches&&t.matches('input:not([type=checkbox]):not([type=radio]),textarea,select')){typing=true;set()}});
document.addEventListener('focusout',function(){typing=false;setTimeout(set,120)})})();`;

/** 公開した HTML に、帯が入っているか（チャットの丸いボタンを、その上に置くため） */
export const hasBar = (html: string | null | undefined): boolean => !!html && html.includes('<nav class="lhp-bar"');
/**
 * 公開した HTML の帯を、記事のページにも出す（検索から記事に直接来た人が、いちばん多い）。リンクは、サイトの本物の URL にする。
 * 帯の中身は、公開したときに作ったもの（文字はエスケープ済み）。色は、公開したサイトの見た目（lib/public-look.ts）から
 */
export function siteBar(html: string | null | undefined, base: string): string {
  const own = /<nav class="lhp-bar"[^>]*>[\s\S]*?<\/nav>/.exec(html ?? '')?.[0];
  if (!own) return '';
  const served = publicPages(html!).length ? servePage(html!, { page: '', base }) : null;
  const link = served && served !== 'none' ? served.link : () => null;
  // ボタンの角の丸みも、公開したサイトのもの（記事のページには、サイトの見た目の設定が入っていないため）
  const round = [...html!.matchAll(/--lhp-btn-r:\s*(\d{1,4})px/g)].pop()?.[1];
  return own.replace(/ style="/, (m) => (round ? `${m}--lhp-btn-r:${round}px;` : m)).replace(/\shref="#([a-z]+)"/g, (_m, id: string) => ` href="${escapeHtml(link(id) ?? `${siteUrl(base, '/')}#${id}`)}"`);
}
