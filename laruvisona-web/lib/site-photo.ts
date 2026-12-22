// AI が作った写真などを、サイトの写真の置き場所に置いて URL を返す（/api/images/upload と同じ場所・同じ形：WebP・長い辺 2000px まで）。2026-12-22
// 前は、作った写真を data: の URL のまま返していた（サイトの中身に、写真がまるごと入って重くなる）
import sharp from 'sharp';
import { IMAGE_BUCKET } from '@/lib/account-deletion';
import { getAdminStorage } from '@/lib/imagen';
import type { HpContext } from '@/lib/hp-account/context';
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
