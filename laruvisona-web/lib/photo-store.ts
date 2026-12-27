/*
  写真を、公開ページで使う形にして置く。長い辺 2000px までの WebP と、スマホ用の小さい版（lib/photo-sizes.ts）。2026-12-23
  小さい版を置けなかったときは、名前に幅を書かずに 1 枚だけ置く（無い版を、公開ページが読みに行かないように）。
*/
import sharp from 'sharp';
import type { BucketApi } from './storage';
import { smallerWidths } from './photo-sizes';
import { measureTone } from './photo-tone';

export type StoredPhoto = { url: string; paths: string[] };
/** stem：置き場所と名前（拡張子なし。company/<cid>/1766… など） */
export async function storePhoto(bucket: BucketApi, stem: string, input: Buffer): Promise<StoredPhoto | { error: string }> {
  // rotate()：写真の向き（EXIF Orientation）を画素に反映してから縮める。WebP にすると向きの情報は残らない
  const full = await sharp(input).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
  const put = (path: string, body: Buffer) => bucket.upload(path, body, { contentType: 'image/webp', upsert: false });
  const width = full.info.width;
  const small = width >= 100 ? smallerWidths(width) : [];
  const done: string[] = [];
  let name = stem;
  if (small.length) {
    const tone = await measureTone(full.data);   // 上に文字を置くときの、膜の濃さのもと
    const marked = `${stem}${tone === null ? '' : `.t${String(tone).padStart(2, '0')}`}.w${width}`;
    const results = await Promise.all(small.map(async (w) => {
      const path = `${marked}-${w}.webp`;
      const body = await sharp(full.data).resize({ width: w }).webp({ quality: 80 }).toBuffer();
      const r = await put(path, body);
      if (!r.error) done.push(path);
      return !r.error;
    })).catch(() => [false]);
    if (results.every(Boolean)) name = marked;
    else console.error('[photo-store] 小さい版を置けませんでした（1 枚だけ置きます）', stem.split('/').pop());
  }
  const path = `${name}.webp`;
  const { error } = await put(path, full.data);
  if (error) { if (done.length) await bucket.remove(done).catch(() => undefined); return { error: error.message }; }
  return { url: bucket.getPublicUrl(path).data.publicUrl, paths: [path, ...done] };
}
