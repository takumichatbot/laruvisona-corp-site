// AI が作った写真などを、サイトの写真の置き場所に置いて URL を返す（/api/images/upload と同じ場所・同じ形：WebP・長い辺 2000px まで）。2026-12-22
// 前は、作った写真を data: の URL のまま返していた（サイトの中身に、写真がまるごと入って重くなる）
import sharp from 'sharp';
import { IMAGE_BUCKET } from '@/lib/account-deletion';
import { getAdminStorage } from '@/lib/imagen';
import type { HpContext } from '@/lib/hp-account/context';
import { SITE_FETCH_HEADERS } from '@/lib/migration-fetch';
import { BlockedUrlError, readCappedBytes, safeFetch } from '@/lib/safe-fetch';
import { companyImageFolder, storageFrom } from '@/lib/storage';

export async function storeSitePhoto(ctx: HpContext, bytes: Buffer, tag: string): Promise<{ url: string } | { error: string }> {
  try {
    const webp = await sharp(bytes).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    const { scope } = ctx;
    const bucket = storageFrom(scope.mode === 'larubot' ? null : getAdminStorage(), IMAGE_BUCKET);
    const path = `${scope.mode === 'larubot' ? companyImageFolder(scope.cid ?? '') : ctx.user.id}/${Date.now()}-${tag}.webp`;
    const { error } = await bucket.upload(path, webp, { contentType: 'image/webp', upsert: false });
    return error ? { error: error.message } : { url: bucket.getPublicUrl(path).data.publicUrl };
  } catch (e) { return { error: (e as Error)?.message ?? 'error' }; }
}

const MAX_PHOTO = 10 * 1024 * 1024;
/** よその場所の写真（お客さまの、いまのホームページ）を持ってきて、こちらの置き場所に置く。10MB・写真として読めるものだけ */
export async function bringSitePhoto(ctx: HpContext, url: string, from?: string | null): Promise<{ url: string } | { error: 'blocked' | 'fetch' | 'big' | 'not_photo' | 'small' | 'store' }> {
  let bytes: Buffer;
  try {
    const headers: Record<string, string> = { 'User-Agent': SITE_FETCH_HEADERS['User-Agent'], Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' };
    if (from && /^https?:\/\//.test(from)) headers.Referer = from;   // ほかのサイトからの読み込みを断るサーバーのため
    const res = await safeFetch(url, { headers }, { timeoutMs: 15_000, maxRedirects: 3 });
    if (!res.ok) { if (res.body && !res.bodyUsed) await res.body.cancel().catch(() => undefined); return { error: 'fetch' }; }
    bytes = await readCappedBytes(res, MAX_PHOTO + 1);
  } catch (e) { return { error: e instanceof BlockedUrlError ? 'blocked' : 'fetch' }; }
  if (bytes.length > MAX_PHOTO) return { error: 'big' };
  try {
    const m = await sharp(bytes).metadata();
    if (m.format === 'svg' || !m.width || !m.height) return { error: 'not_photo' };
    if (m.width < 200 && m.height < 200) return { error: 'small' };
  } catch { return { error: 'not_photo' }; }
  const stored = await storeSitePhoto(ctx, bytes, 'site');
  if ('url' in stored) return stored;
  console.error('[site-photo] 取り込んだ写真を置けませんでした', stored.error.slice(0, 160));
  return { error: 'store' };
}
