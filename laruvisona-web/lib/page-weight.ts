/*
  公開ページの重さと、最初の画面が出るまでのめやす。2026-12-23
  Google の PageSpeed は、鍵が無いか混んでいると断られる（429）。断られると「測れませんでした」としか言えなかったので、自分でも測る。
  ・ページを 1 回開いて、返事の速さ・文の量・使っている写真の大きさ（スマホが選ぶ版。lib/photo-sizes.ts）を調べる
  ・重い写真は 1 枚ずつ挙げる（何を直せば速くなるかが分かるように）
  時間は、Google が「遅めの携帯の電波」として使う条件（1.6Mbps・往復 0.15 秒）で計算した、めやす。
*/
import { gzipSync } from 'node:zlib';
import { readCappedBytes, safeFetch } from './safe-fetch';

export type PhotoWeight = { url: string; bytes: number; first: boolean };
export type PageWeight = {
  /** 返事が返るまで（ミリ秒） */ ms: number; htmlBytes: number; photos: PhotoWeight[]; /** 大きさの分からなかった写真 */ unknown: number;
  /** 最初の画面に要る分・全部 */ firstBytes: number; totalBytes: number; /** 最初の画面が出るまでのめやす（秒） */ seconds: number;
};
const MAX_PHOTOS = 40;
export const HEAVY = 500_000;
const BYTES_PER_SEC = 1_600_000 / 8;
const decode = (t: string) => t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const attr = (tag: string, name: string) => decode(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ?? '');

/** 画面の幅 390・3 倍の画素のスマホが選ぶ版（足りる中で、いちばん小さいもの） */
function pick(tag: string): string {
  const set = attr(tag, 'srcset').split(/,\s+/).flatMap((p) => { const m = /^(\S+)\s+(\d+)w$/.exec(p.trim()); return m ? [{ url: m[1], w: Number(m[2]) }] : []; }).sort((a, b) => a.w - b.w);
  if (!set.length) return attr(tag, 'src');
  const vw = /(\d+)vw/.exec(attr(tag, 'sizes'))?.[1];
  const need = (390 * 3 * (vw ? Number(vw) : 100)) / 100;
  return (set.find((x) => x.w >= need) ?? set[set.length - 1]).url;
}
/** ページの HTML の中の写真（スマホで読むもの）。first：最初から読むもの（あとから読む印が無い）。base：「/」から始まる URL（見本の写真など）の元になる、そのページの URL */
export function photosIn(html: string, base?: string): Array<{ url: string; first: boolean }> {
  const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '');
  const out = new Map<string, boolean>();
  const add = (raw: string, first: boolean) => {
    let url = raw;
    if (raw && base && !/^[a-z][a-z0-9+.-]*:/i.test(raw)) { try { url = new URL(raw, base).toString(); } catch { return; } }
    if (/^https?:\/\//i.test(url)) out.set(url, (out.get(url) ?? false) || first);
  };
  for (const [tag] of body.matchAll(/<img\s[^>]*>/gi)) add(pick(tag), !/\sloading="lazy"/i.test(tag));
  for (const [, style] of body.matchAll(/\sstyle="([^"]*)"/gi)) {
    const s = decode(style);
    const small = /--lhp-bg-sp:\s*url\(\s*['"]?([^'")]+)/i.exec(s)?.[1];
    const bg = small ?? /background(?:-image)?:[^;]*?url\(\s*['"]?([^'")]+)/i.exec(s)?.[1];
    if (bg) add(bg.trim(), true);
  }
  return [...out].map(([url, first]) => ({ url, first })).slice(0, MAX_PHOTOS);
}

type Get = (url: string, init: RequestInit) => Promise<Response>;
const outside: Get = (url, init) => safeFetch(url, init, { timeoutMs: 8_000, maxRedirects: 3 });
async function sizeOf(url: string, get: Get): Promise<number | null> {
  try {
    const h = await get(url, { method: 'HEAD' });
    const n = Number(h.headers.get('content-length'));
    if (h.ok && Number.isFinite(n) && n > 0) return n;
    const r = await get(url, { method: 'GET' });
    if (!r.ok) return null;
    return (await readCappedBytes(r, 8_000_000)).length;
  } catch { return null; }
}

/** target：公開している URL（自分のサーバー）。開けなければ null */
export async function measurePage(target: string, page: typeof fetch = fetch, photo: Get = outside): Promise<PageWeight | null> {
  let html = ''; let ms = 0;
  try {
    const at = Date.now();
    const r = await page(target, { headers: { 'user-agent': 'LARU-HP-SpeedCheck/1.0', accept: 'text/html' }, signal: AbortSignal.timeout(20_000), cache: 'no-store' });
    ms = Date.now() - at;
    if (!r.ok) return null;
    html = await r.text();
  } catch { return null; }
  const list = photosIn(html, target);
  const photos: PhotoWeight[] = []; let unknown = 0;
  for (let i = 0; i < list.length; i += 6) {
    await Promise.all(list.slice(i, i + 6).map(async (p) => { const bytes = await sizeOf(p.url, photo); if (bytes === null) unknown++; else photos.push({ ...p, bytes }); }));
  }
  const htmlBytes = gzipSync(html).length;
  const sum = (l: PhotoWeight[]) => l.reduce((n, p) => n + p.bytes, 0);
  const firstBytes = htmlBytes + sum(photos.filter((p) => p.first));
  return { ms, htmlBytes, photos: photos.sort((a, b) => b.bytes - a.bytes), unknown, firstBytes, totalBytes: htmlBytes + sum(photos), seconds: Math.round((ms / 1000 + 0.45 + firstBytes / BYTES_PER_SEC) * 10) / 10 };
}

/** 「1.2MB」「340KB」 */
export const sizeText = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1000))}KB`);
