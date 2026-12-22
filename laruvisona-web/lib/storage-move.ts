/*
  写真の置き場所を移す：今の置き場所（Supabase Storage）にあるものを、新しい置き場所（AWS S3）へ写す。2026-12-22
  ・写すだけ（元は消さない）。同じ名前・同じ大きさのものがもうあれば飛ばすので、何度動かしてもよい
  ・動かし方：LARUHP_STORAGE_COPY=1 で起動すると、起動の確かめのあとに 1 回動く（server.js）。運営の鍵で /api/cron/storage-copy を呼んでもよい
  ・LARUHP_STORAGE は、写し終わってから s3 に替える（この処理は、LARUHP_STORAGE の値に関係なく、Supabase から S3 へ写す）
*/
import { storageFrom, type BucketApi, type BucketName } from '@/lib/storage';

export type MoveResult = { found: number; copied: number; already: number; failed: number; bytes: number; done: boolean; why: string };
const PAGE = 100;
const KIND: Record<string, string> = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm' };
export const kindOf = (path: string): string => KIND[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

export async function copyBucket(from: Pick<BucketApi, 'list' | 'download'>, to: Pick<BucketApi, 'list' | 'upload'>, o: { dry?: boolean; waitMs?: number; now?: () => number } = {}): Promise<MoveResult> {
  const now = o.now ?? Date.now, end = now() + (o.waitMs ?? 8 * 60_000);
  const r: MoveResult = { found: 0, copied: 0, already: 0, failed: 0, bytes: 0, done: false, why: '' };
  const folders = [''];
  while (folders.length) {
    const folder = folders.shift()!;
    const have = new Map<string, number>();
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await to.list(folder, { limit: PAGE, offset });
      if (error) return { ...r, why: `新しい置き場所を読めない：${error.message}`.slice(0, 200) };
      for (const x of data ?? []) if (x.id !== null) have.set(x.name, x.metadata?.size ?? -1);
      if ((data ?? []).length < PAGE) break;
    }
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await from.list(folder, { limit: PAGE, offset });
      if (error) return { ...r, why: `今の置き場所を読めない：${error.message}`.slice(0, 200) };
      for (const x of data ?? []) {
        const path = folder ? `${folder}/${x.name}` : x.name;
        if (x.id === null) { folders.push(path); continue; }
        r.found++;
        const size = x.metadata?.size ?? 0;
        if (have.has(x.name) && (!size || have.get(x.name) === size)) { r.already++; continue; }
        if (o.dry) continue;
        if (now() > end) return { ...r, why: '時間切れ（もう一度動かすと、続きから）' };
        const got = await from.download(path);
        const put = got.data ? await to.upload(path, got.data, { contentType: kindOf(path), upsert: true }) : null;
        if (put && !put.error) { r.copied++; r.bytes += got.data!.size; continue; }
        r.failed++;
        r.why ||= `${path}：${(put?.error ?? got.error)?.message ?? ''}`.slice(0, 200);
      }
      if ((data ?? []).length < PAGE) break;
    }
  }
  return { ...r, done: true };
}

/** いまの環境の、Supabase → S3。どちらかの設定が足りないときは not_ready */
export async function moveToS3(o: { dry?: boolean } = {}, env: NodeJS.ProcessEnv = process.env): Promise<Record<string, MoveResult> | { state: 'not_ready'; why: string }> {
  const out: Record<string, MoveResult> = {};
  for (const bucket of ['site-images', 'ai-command-images'] as BucketName[]) {
    let from: BucketApi, to: BucketApi;
    try {
      from = storageFrom(null, bucket, { ...env, LARUHP_STORAGE: 'supabase' });
      to = storageFrom(null, bucket, { ...env, LARUHP_STORAGE: 's3' });
    } catch (e) { return { state: 'not_ready', why: (e as Error).message }; }
    out[bucket] = await copyBucket(from, to, o);
  }
  return out;
}
