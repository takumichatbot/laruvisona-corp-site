/*
  写真の置き場所を移す：今の置き場所（Supabase Storage）にあるものを、新しい置き場所（AWS S3）へ写す。2026-12-22
  ・写すだけ（元は消さない）。同じ名前・同じ大きさのものがもうあれば飛ばすので、何度動かしてもよい
  ・動かし方：LARUHP_STORAGE_COPY=1 で起動すると、起動の確かめのあとに 1 回動く（server.js）。運営の鍵で /api/cron/storage-copy を呼んでもよい
  ・LARUHP_STORAGE は、写し終わってから s3 に替える（この処理は、LARUHP_STORAGE の値に関係なく、Supabase から S3 へ写す）
  ・s3 に替えたあとにもう一度動かすと、残りを写してから、保存してあるサイトや記事の中の写真の URL も、新しい置き場所へ書き替える（moveImageUrls）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { s3ConfigFromEnv, s3PublicBase, storageFrom, storageProvider, type BucketApi, type BucketName } from '@/lib/storage';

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

/* ── 保存してある写真の URL ──
   写真の URL は、サイトの中身・公開した HTML・記事・会社のロゴに、そのまま入っている。置き場所を替えても古い URL は残るので、書き替える。
   書き替えるのは、公開の入れ物（site-images）の頭の部分だけ。そのあとの名前は、写したときと同じ */
const URL_COLUMNS: Array<{ table: string; key: string; columns: string[]; stamp?: string }> = [
  { table: 'sites', key: 'id', columns: ['blocks_json', 'seo_json', 'settings_json', 'data', 'published_html'], stamp: 'updated_at' },
  { table: 'site_versions', key: 'id', columns: ['blocks_json', 'seo_json', 'settings_json'] },
  { table: 'news_posts', key: 'id', columns: ['content', 'image_url'], stamp: 'updated_at' },
  { table: 'laruhp_company_brand', key: 'cid', columns: ['logo_url', 'builder_logo_url'], stamp: 'updated_at' },
];
export type UrlResult = { seen: number; changed: number; urls: number; skipped: number; failed: number; why: string };

/** 中身の中の URL を書き替える（文字は、そのままと、URL の中に入れた形の両方）。変わらなければ null */
export function rewriteUrls<T>(value: T, from: string, to: string): { value: T; urls: number } | null {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (!text) return null;
  let urls = 0;
  const swap = (s: string, a: string, b: string) => { const parts = s.split(a); urls += parts.length - 1; return parts.join(b); };
  const next = swap(swap(text, from, to), encodeURIComponent(from), encodeURIComponent(to));
  return urls ? { value: (typeof value === 'string' ? next : JSON.parse(next)) as T, urls } : null;
}

export async function moveImageUrls(db: Pick<SupabaseClient, 'from'>, from: string, to: string, o: { dry?: boolean } = {}): Promise<Record<string, UrlResult>> {
  const out: Record<string, UrlResult> = {};
  for (const t of URL_COLUMNS) {
    const r: UrlResult = { seen: 0, changed: 0, urls: 0, skipped: 0, failed: 0, why: '' };
    out[t.table] = r;
    for (let after = ''; ;) {
      let q = db.from(t.table).select([t.key, ...(t.stamp ? [t.stamp] : []), ...t.columns].join(',')).order(t.key).limit(20);
      if (after) q = q.gt(t.key, after);
      const { data, error } = await q;
      if (error) { r.why = error.message.slice(0, 200); r.failed++; break; }
      const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
      for (const row of rows) {
        r.seen++;
        const patch: Record<string, unknown> = {}; let urls = 0;
        for (const c of t.columns) { const x = row[c] == null ? null : rewriteUrls(row[c], from, to); if (x) { patch[c] = x.value; urls += x.urls; } }
        if (!urls) continue;
        r.urls += urls;
        if (o.dry) continue;
        // 読んでから書くまでの間に、ほかの人が保存していたら、書かない（次に動かしたときに直す）
        let u = db.from(t.table).update(patch).eq(t.key, row[t.key] as string);
        if (t.stamp && row[t.stamp]) u = u.eq(t.stamp, row[t.stamp] as string);
        const done = await u.select(t.key);
        if (done.error) { r.failed++; r.why ||= done.error.message.slice(0, 200); } else if (done.data?.length) r.changed++; else r.skipped++;
      }
      if (rows.length < 20) break;
      after = String(rows[rows.length - 1][t.key]);
    }
  }
  return out;
}

/** いまの環境の、前の置き場所と新しい置き場所の URL の頭。S3 に替えていない・前の置き場所の設定が無いときは null */
export function imageUrlHeads(env: NodeJS.ProcessEnv = process.env): { from: string; to: string } | null {
  const old = env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  if (storageProvider(env) !== 's3' || !old) return null;
  return { from: `${old}/storage/v1/object/public/site-images/`, to: `${s3PublicBase(s3ConfigFromEnv(env))}/site-images/` };
}
