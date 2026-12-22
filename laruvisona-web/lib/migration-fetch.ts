/*
  お客さまの「いまのホームページ」を読む（文章の読み取り app/api/ai/scan-url ・写真の取り込み app/api/images/from-site）。2026-12-22
  取りに行くのは、必ず safeFetch（社内・localhost・クラウドのメタデータへ飛ばされるのを防ぐ）。1 ページ 1MB・7 秒まで
*/
import { BlockedUrlError, readCappedBytes, safeFetch } from '@/lib/safe-fetch';
import { crawlMigrationPages, migrationUrl, type MigrationPage } from '@/lib/migration-scan';

export const SITE_FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
  'Cache-Control': 'no-cache',
};

/**
 * ページの文字の種類（Shift_JIS・EUC-JP など）を見て読む。古いホームページは UTF-8 でないものが多く、決め打ちだと文字が化ける。
 * 見出し（Content-Type）→ ページの中の meta → UTF-8 の順。知らない種類は UTF-8
 */
export function decodeHtml(bytes: Uint8Array, contentType = ''): string {
  const said = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1]
    ?? /<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(Buffer.from(bytes.subarray(0, 4096)).toString('latin1'))?.[1]
    ?? 'utf-8';
  const name = /^(?:x-sjis|shift[-_]?jis|sjis|windows-31j|ms932|cp932)$/i.test(said) ? 'shift_jis' : /^(?:x-)?euc[-_]?jp$/i.test(said) ? 'euc-jp' : said;
  try { return new TextDecoder(name).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

async function fetchPage(url: string): Promise<{ html: string; url: string }> {
  const res = await safeFetch(url, { headers: SITE_FETCH_HEADERS }, { timeoutMs: 7000, maxRedirects: 3 });
  const drop = async () => { if (res.body && !res.bodyUsed) await res.body.cancel().catch(() => undefined); };
  if (!res.ok) { await drop(); throw new Error(`HTTP ${res.status}`); }
  const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) { await drop(); throw new Error('not_html'); }
  return { html: decodeHtml(await readCappedBytes(res, 1_000_000), contentType), url: res.url || url };
}

/** 入れた URL を、読み始める URL にする（https:// は、無ければ付ける）。URL でなければ null */
export function siteStartUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2000) return null;
  try { return migrationUrl(raw).toString(); } catch { return null; }
}

/** そのホームページの、同じ所のページを順に読む（8 ページまで）。https でつながらないときだけ、http でもう一度 */
export async function readSitePages(start: string, load = fetchPage): Promise<{ ok: true; pages: MigrationPage[] } | { ok: false; reason: 'blocked_url' | 'fetch_failed' }> {
  try { return { ok: true, pages: await crawlMigrationPages(start, load) }; }
  catch (e) {
    // 社内のアドレスなどで止めたときは、http でも試さない
    if (e instanceof BlockedUrlError) return { ok: false, reason: 'blocked_url' };
    if (!start.startsWith('https://')) return { ok: false, reason: 'fetch_failed' };
  }
  try { return { ok: true, pages: await crawlMigrationPages(start.replace('https://', 'http://'), load) }; }
  catch { return { ok: false, reason: 'fetch_failed' }; }
}
