/*
  貼られた広告のリンク（HTML のコード・URL だけ・いくつもまとめて）を読む。2026-12-28
  ・HTML は、そのままは残さない・出さない。行き先・文字・計測の画像・広告の絵の 4 つを取り出して、公開ページでは LARU が組み立て直す（lib/affiliate/render.ts）
  ・計測の画像は、その広告の会社の住所のものだけを残す（これが無いと、押された数が合わなくなる会社がある）
  ・読めないとき（動く広告・ID の無い Amazon など）は、何をすればよいかを返す
*/
import { aspOfUrl, aspById, destOf, goLabel, httpsUrl, type AspId } from './asp';

export type Banner = { src: string; w: number; h: number };
export type ShopLink = {
  asp: AspId;
  /** 広告の会社がくれた URL のまま */
  url: string;
  /** 押す所の文字 */
  label: string;
  /** もらった文字のまま使う決まり（画面では直せない） */
  keep?: boolean;
  /** 計測の画像（1×1） */
  pixel?: string;
  /** 行き先のお店のページ（分かるときだけ） */
  dest?: string;
  /** 広告の絵（バナー・楽天の商品の絵）。大きさは、もらったまま */
  banner?: Banner;
};
export type ParsedAd = { name: string; shop: ShopLink };
export type ParseIssue = 'empty' | 'script' | 'amazon_tag' | 'not_ad' | 'iframe';
export type Parsed = { ads: ParsedAd[]; issues: ParseIssue[] };
export const ISSUE_TEXT: Record<ParseIssue, string> = {
  empty: 'リンクが見つかりませんでした。広告の会社の画面で、リンクのコード（または URL）を全部コピーして、貼ってください。',
  script: '動く広告（script の入ったコード）は使えません。広告の会社の画面で「テキスト」か「画像」の形を選んで、コピーし直してください。',
  iframe: 'この形（iframe）は、いまは配られていません。広告の会社の画面で、リンクを作り直してください。',
  amazon_tag: 'Amazon のリンクに、あなたの ID（tag=…-22）が入っていません。このままだと、売れても報酬になりません。アソシエイトの画面（商品のページの上のバー）で「テキスト」を押して、出てきた URL を貼ってください。',
  not_ad: '広告の会社のリンクではないようです。ふつうのリンクなら、記事の本文にそのまま書けます。',
};

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', yen: '¥' };
export const decodeEntities = (s: string): string => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
  if (e[0] !== '#') return ENTITY[e.toLowerCase()] ?? all;
  const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
});
const tidy = (s: string, max = 120) => Array.from(decodeEntities(s).replace(/[\u200b\ufeff]/g, '').replace(/[\u0000-\u001f\u007f\u200c-\u200f\u2028-\u202e]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');

type Tag = { name: string; close: boolean; attrs: Record<string, string> };
type Node = Tag | string;
/** タグと文字に分ける（正しい HTML でなくてもよい。属性の値は、実体参照を戻す） */
function nodes(html: string): Node[] {
  const out: Node[] = [];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+|<)/g;
  for (const m of html.matchAll(re)) {
    if (m[4] !== undefined) { out.push(m[4]); continue; }
    if (!m[2]) continue;
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1].toLowerCase()] ??= decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    out.push({ name: m[2].toLowerCase(), close: m[1] === '/', attrs });
  }
  return out;
}
const px = (v: string | undefined): number => { const n = Number(String(v ?? '').replace(/px$/, '')); return Number.isFinite(n) && n > 0 ? Math.min(2000, Math.round(n)) : 0; };
/** 絵の大きさ：属性・style・楽天の URL（s=240x240）から */
function sizeOf(attrs: Record<string, string>, src: URL): { w: number; h: number; known: boolean } {
  const st = attrs.style ?? '', from = (k: string) => px(new RegExp(`(?:^|[;\\s])${k}\\s*:\\s*([0-9.]+px)`, 'i').exec(st)?.[1]);
  const both = /^(\d{1,4})x(\d{1,4})$/.exec(src.searchParams.get('s') ?? '');
  const w = px(attrs.width) || from('width') || Number(both?.[1] ?? 0), h = px(attrs.height) || from('height') || Number(both?.[2] ?? 0);
  return { w, h, known: 'width' in attrs || 'height' in attrs || w > 0 || h > 0 };
}
const isDot = (z: { w: number; h: number; known: boolean }, attrs: Record<string, string>) => z.known && z.w <= 2 && z.h <= 2 && !(both(attrs) && (px(attrs.width) > 2 || px(attrs.height) > 2));
const both = (a: Record<string, string>) => 'width' in a && 'height' in a;

type Open = { url: URL; asp: AspId; text: string; imgs: Array<{ src: URL; attrs: Record<string, string> }>; after: Array<{ src: URL; attrs: Record<string, string> }> };

/** 広告の会社の画面からコピーしたものを読む。1 回で 60 本まで */
export function parseAds(input: unknown): Parsed {
  const raw = typeof input === 'string' ? input.slice(0, 200_000).trim() : '';
  if (!raw) return { ads: [], issues: ['empty'] };
  const issues = new Set<ParseIssue>();
  const html = /<a\b/i.test(raw);
  const list = html ? fromHtml(raw, issues) : fromLines(raw, issues);
  if (/<script\b/i.test(raw) && !list.length) issues.add('script');
  if (/<iframe\b/i.test(raw) && !list.length) issues.add('iframe');
  if (!list.length && !issues.size) issues.add(/https?:\/\/|^\/\//i.test(raw) ? 'not_ad' : 'empty');
  const seen = new Set<string>();
  const ads = list.filter((x) => { const k = x.shop.url; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 60);
  return { ads, issues: [...issues] };
}

function fromHtml(raw: string, issues: Set<ParseIssue>): ParsedAd[] {
  const found: Open[] = [];
  let open: Open | null = null, last: Open | null = null, skip = '';
  for (const n of nodes(raw)) {
    if (typeof n === 'string') { if (open && !skip) open.text += n; continue; }
    if (n.name === 'script' || n.name === 'style') { skip = n.close ? '' : n.name; continue; }
    if (skip) continue;
    if (n.name === 'a') {
      if (n.close) { if (open) { last = open; open = null; } continue; }
      const u = httpsUrl(n.attrs.href), a = u ? aspOfUrl(u) : null;
      if (u && a) { open = { url: u, asp: a.id, text: '', imgs: [], after: [] }; found.push(open); }
      else { open = null; last = null; if (u && /(^|\.)amazon\.co\.jp$/.test(u.hostname)) issues.add('amazon_tag'); }
      continue;
    }
    if (n.name === 'img' && !n.close) {
      const src = httpsUrl(n.attrs.src);
      if (!src) continue;
      if (open) open.imgs.push({ src, attrs: n.attrs }); else last?.after.push({ src, attrs: n.attrs });
    }
    if ((n.name === 'br' || n.name === 'p' || n.name === 'div') && open) open.text += ' ';
  }
  // 楽天の「画像＋テキスト」は、同じ商品のリンクが 2 つ（絵と文字）並ぶ：1 つにまとめる
  const out: ParsedAd[] = [];
  for (const f of found) {
    const ad = build(f, true);
    const prev = out.at(-1);
    if (prev && prev.shop.asp === ad.shop.asp && sameTarget(prev.shop, ad.shop) && (!prev.name || !ad.name || !prev.shop.banner !== !ad.shop.banner)) {
      out[out.length - 1] = { name: prev.name || ad.name, shop: { ...prev.shop, ...(ad.name && !prev.name ? { url: ad.shop.url, label: ad.shop.label, keep: ad.shop.keep } : {}), banner: prev.shop.banner ?? ad.shop.banner, pixel: prev.shop.pixel ?? ad.shop.pixel } };
      continue;
    }
    out.push(ad);
  }
  return out;
}
const strip = (u: string) => u.replace(/([?&])(?:ut|t|scid)=[^&]*/g, '$1');
const sameTarget = (a: ShopLink, b: ShopLink) => (!!a.dest && a.dest === b.dest) || strip(a.url) === strip(b.url);

function build(f: Open, html: boolean): ParsedAd {
  const asp = aspById(f.asp), text = tidy(f.text);
  let pixel = '', banner: Banner | undefined;
  const mine = (u: URL) => asp.image.test(u.hostname.toLowerCase());
  for (const { src, attrs } of [...f.imgs, ...f.after]) {
    if (!mine(src)) continue;
    const z = sizeOf(attrs, src), inside = f.imgs.some((x) => x.src === src);
    // 1×1 と書いてある・大きさの書いていない絵で、リンクの外にあるか、文字のリンクの中にある：計測の画像
    if (isDot(z, attrs) || (!z.known && (!inside || !!text)) || (z.known && (z.w <= 2 || z.h <= 2))) { pixel ||= src.toString(); continue; }
    if (inside && !banner) banner = { src: src.toString(), w: z.w, h: z.h };
  }
  const dest = destOf(f.url), keep = asp.keepText(f.url, html) && !!text;
  // 絵の説明を名前にする（楽天の絵の説明は、価格についての決まり文句なので使わない）
  const alt = f.asp === 'rakuten' ? '' : tidy(f.imgs.find((x) => !isDot(sizeOf(x.attrs, x.src), x.attrs))?.attrs.alt ?? '');
  return {
    name: text || alt || nameFromDest(f.url.toString()),
    shop: { asp: f.asp, url: f.url.toString(), label: keep ? text : goLabel(f.asp, dest), ...(keep ? { keep: true } : {}), ...(pixel ? { pixel } : {}), ...(dest ? { dest } : {}), ...(banner ? { banner } : {}) },
  };
}

/** HTML でないとき：1 行に 1 つ。「商品の名前　URL」の形でも、URL だけでも読む。名前だけの行は、次の行の URL の名前にする */
function fromLines(raw: string, issues: Set<ParseIssue>): ParsedAd[] {
  const out: ParsedAd[] = [];
  let title = '';
  for (const line of raw.split(/\r?\n/)) {
    const urls = line.match(/(?:https?:)?\/\/[^\s"'<>、。」）)]+/gi) ?? [];
    if (!urls.length) { title = tidy(line) || title; continue; }
    const words = tidy(urls.reduce((s, u) => s.replace(u, ' '), line).replace(/[\t|｜,:：]+/g, ' ')).replace(/^(?:[-・*●]\s*)+/, '');
    for (const x of urls) {
      const u = httpsUrl(decodeEntities(x));
      const a = u ? aspOfUrl(u) : null;
      if (!u || !a) { if (u && /(^|\.)(amazon\.co\.jp|amzn\.asia)$/.test(u.hostname)) issues.add('amazon_tag'); continue; }
      const ad = build({ url: u, asp: a.id, text: '', imgs: [], after: [] }, false);
      out.push({ ...ad, name: words || title || ad.name });
    }
    title = '';
  }
  return out;
}
/** Amazon の URL には、商品の名前が入っていることがある（/商品の名前/dp/…）。LARU の紹介リンクは、いつも LARU HP */
function nameFromDest(url: string): string {
  const u = httpsUrl(url);
  if (u && aspOfUrl(u)?.id === 'laru') return 'LARU HP';
  const m = u && /(^|\.)amazon\.co\.jp$/.test(u.hostname) ? /^\/([^/]{3,})\/dp\//.exec(u.pathname)?.[1] : null;
  if (!m) return '';
  try { return tidy(decodeURIComponent(m).replace(/-/g, ' '), 80); } catch { return ''; }
}

/** 記事の本文に、広告のコードがそのまま貼られているか（保存のときに、商品カードに替える） */
export const pastedCode = /<a\b[^>]*href=[^>]*>[\s\S]*?<\/a>(?:\s*(?:<br\s*\/?>\s*)?<img\b[^>]*>)*/gi;
