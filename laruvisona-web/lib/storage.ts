// 画像・動画の置き場。今は Supabase Storage、移し替えのあとは AWS S3（東京・HP 用の入れ物）。
//
// LARUHP_STORAGE=s3 で S3 に切り替わる。既定は supabase（今の本番の動きは変えない）。
// LARU アカウントの形では、Supabase Storage を使うときも LARUHP_STORAGE=supabase の明示が要る（storageFrom の説明）。
// 呼び出し側は、supabase-js の storage.from(bucket) と同じ形で使う（今のコードが使っているものだけ）：
//   storageFrom(admin, 'site-images').upload / getPublicUrl / list / remove / download / copy
// それに加えて urlFor(path)：公開のものは公開の URL、非公開のものは期限つきの URL（7 日）を返す。
//
// S3 の形（larubot 側と決めたこと：4 回目の返事の追記）
// - 入れ物は HP 用に 1 つ。鍵はその入れ物だけを読み書きできるもの
// - site-images（公開）と ai-command-images（非公開）は、入れ物の中の場所（キーの頭）で分ける
// - 公開の画像は前に CDN を置く（LARUHP_STORAGE_PUBLIC_BASE_URL。Cloudflare か CloudFront かは未定）
//
// 環境変数（S3 のとき）：LARUHP_S3_BUCKET・LARUHP_S3_REGION（既定 ap-northeast-1）・
//   LARUHP_S3_ACCESS_KEY_ID・LARUHP_S3_SECRET_ACCESS_KEY・LARUHP_STORAGE_PUBLIC_BASE_URL（任意）・
//   LARUHP_S3_ENDPOINT と LARUHP_S3_FORCE_PATH_STYLE=1（隔離環境の S3 の代わりに向けるときだけ）
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { accountModeOrInvalid } from './hp-account/mode';
import {
  S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand, CopyObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export type BucketName = 'site-images' | 'ai-command-images';
const PRIVATE_BUCKETS: ReadonlySet<BucketName> = new Set(['ai-command-images']);
const SIGNED_URL_SECONDS = 7 * 24 * 60 * 60; // 署名 v4 の上限

type StorageError = { message: string } | null;
type Body = Buffer | Uint8Array | ArrayBuffer | Blob;
export type ListedObject = { name: string; id: string | null; metadata?: { size?: number } | null };

export interface BucketApi {
  upload(path: string, body: Body, opts?: { contentType?: string; upsert?: boolean; cacheControl?: string }): Promise<{ data: { path: string } | null; error: StorageError }>;
  getPublicUrl(path: string): { data: { publicUrl: string } };
  list(prefix?: string, opts?: { limit?: number; offset?: number }): Promise<{ data: ListedObject[] | null; error: StorageError }>;
  remove(paths: string[]): Promise<{ data: { name: string }[] | null; error: StorageError }>;
  download(path: string): Promise<{ data: Blob | null; error: StorageError }>;
  copy(from: string, to: string): Promise<{ data: { path: string } | null; error: StorageError }>;
  urlFor(path: string): Promise<string>;
}

/** 会社（LARU アカウント）の写真を置く場所。会社が消えたときは、ここをまとめて消す（lib/hp-account/company-gone.ts） */
export function companyImageFolder(cid: string): string {
  const safe = cid.replace(/[^A-Za-z0-9_-]/g, '_');
  if (!/[A-Za-z0-9]/.test(safe)) throw new Error('storage_company_invalid');
  return `company/${safe}`;
}

export const storageProvider = (env: NodeJS.ProcessEnv = process.env) => (env.LARUHP_STORAGE === 's3' ? 's3' : 'supabase');

// ── Supabase（今の形） ─────────────────────────────────────────────────────────
function supabaseBucket(admin: SupabaseClient, bucket: BucketName): BucketApi {
  const b = admin.storage.from(bucket);
  return {
    upload: (path, body, opts) => b.upload(path, body as never, opts) as never,
    getPublicUrl: (path) => b.getPublicUrl(path),
    list: (prefix, opts) => b.list(prefix, opts) as never,
    remove: (paths) => b.remove(paths) as never,
    download: (path) => b.download(path) as never,
    copy: (from, to) => b.copy(from, to) as never,
    // 今の Supabase では、ai-command-images も公開の入れ物
    urlFor: async (path) => b.getPublicUrl(path).data.publicUrl,
  };
}

// ── S3 ─────────────────────────────────────────────────────────────────────────
type S3Config = { bucket: string; region: string; endpoint?: string; forcePathStyle: boolean; accessKeyId: string; secretAccessKey: string; publicBaseUrl?: string };

export function s3ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): S3Config {
  const bucket = env.LARUHP_S3_BUCKET;
  const accessKeyId = env.LARUHP_S3_ACCESS_KEY_ID;
  const secretAccessKey = env.LARUHP_S3_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) throw new Error('storage_s3_not_configured');
  return {
    bucket, accessKeyId, secretAccessKey,
    region: env.LARUHP_S3_REGION || 'ap-northeast-1',
    endpoint: env.LARUHP_S3_ENDPOINT || undefined,
    forcePathStyle: env.LARUHP_S3_FORCE_PATH_STYLE === '1',
    publicBaseUrl: env.LARUHP_STORAGE_PUBLIC_BASE_URL?.replace(/\/$/, '') || undefined,
  };
}

const encodePath = (key: string) => key.split('/').map(encodeURIComponent).join('/');
const errorOf = (e: unknown): StorageError => ({ message: e instanceof Error ? e.message : String(e) });

// 置き場所（キー）の確かめ：空・頭の「/」・「.」「..」の段を断る
function safeKey(bucket: BucketName, path: string): string {
  const clean = String(path).replace(/^\/+/, '');
  if (!clean || clean.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) throw new Error('storage_bad_path');
  return `${bucket}/${clean}`;
}

export function s3PublicBase(cfg: S3Config): string {
  if (cfg.publicBaseUrl) return cfg.publicBaseUrl;
  if (cfg.endpoint) return `${cfg.endpoint.replace(/\/$/, '')}/${cfg.bucket}`;
  return `https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com`;
}

let cachedClient: { key: string; client: S3Client } | null = null;
function clientFor(cfg: S3Config): S3Client {
  const key = JSON.stringify([cfg.region, cfg.endpoint, cfg.forcePathStyle, cfg.accessKeyId]);
  if (cachedClient?.key === key) return cachedClient.client;
  const client = new S3Client({
    region: cfg.region, endpoint: cfg.endpoint, forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  cachedClient = { key, client };
  return client;
}

async function toBytes(body: Body): Promise<Uint8Array> {
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return body as Uint8Array;
}

function s3Bucket(bucket: BucketName, cfg: S3Config): BucketApi {
  const s3 = clientFor(cfg);
  const publicUrl = (path: string) => `${s3PublicBase(cfg)}/${encodePath(safeKey(bucket, path))}`;
  const api: BucketApi = {
    async upload(path, body, opts = {}) {
      try {
        await s3.send(new PutObjectCommand({
          Bucket: cfg.bucket, Key: safeKey(bucket, path), Body: await toBytes(body),
          // 何も言わないと、ブラウザが毎回取りに来る。写真は名前が時刻なので中身は変わらない（業種の見本だけ、同じ名前で作り直すことがある）
          ContentType: opts.contentType, CacheControl: `max-age=${opts.cacheControl ?? '86400'}`,
          // upsert しないときは、同じ場所に既にあれば失敗させる（Supabase と同じ動き）
          ...(opts.upsert ? {} : { IfNoneMatch: '*' }),
        }));
        return { data: { path }, error: null };
      } catch (e) {
        return { data: null, error: errorOf(e) };
      }
    },
    getPublicUrl(path) {
      if (PRIVATE_BUCKETS.has(bucket)) throw new Error('storage_private_bucket_has_no_public_url');
      return { data: { publicUrl: publicUrl(path) } };
    },
    async list(prefix = '', opts = {}) {
      try {
        const head = prefix ? `${safeKey(bucket, prefix)}/` : `${bucket}/`;
        const out: ListedObject[] = [];
        let token: string | undefined;
        do {
          const r = await s3.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: head, Delimiter: '/', ContinuationToken: token }));
          for (const p of r.CommonPrefixes || []) out.push({ name: (p.Prefix || '').slice(head.length).replace(/\/$/, ''), id: null });
          for (const o of r.Contents || []) out.push({ name: (o.Key || '').slice(head.length), id: o.Key || null, metadata: { size: o.Size } });
          token = r.IsTruncated ? r.NextContinuationToken : undefined;
        } while (token);
        out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        const offset = opts.offset ?? 0;
        return { data: out.slice(offset, offset + (opts.limit ?? 100)), error: null };
      } catch (e) {
        return { data: null, error: errorOf(e) };
      }
    },
    async remove(paths) {
      try {
        for (const p of paths) await s3.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: safeKey(bucket, p) }));
        return { data: paths.map((name) => ({ name })), error: null };
      } catch (e) {
        return { data: null, error: errorOf(e) };
      }
    },
    async download(path) {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: safeKey(bucket, path) }));
        const bytes = await r.Body!.transformToByteArray();
        return { data: new Blob([Buffer.from(bytes)], { type: r.ContentType || 'application/octet-stream' }), error: null };
      } catch (e) {
        return { data: null, error: errorOf(e) };
      }
    },
    async copy(from, to) {
      try {
        await s3.send(new CopyObjectCommand({
          Bucket: cfg.bucket, Key: safeKey(bucket, to), CopySource: `${cfg.bucket}/${encodePath(safeKey(bucket, from))}`,
        }));
        return { data: { path: to }, error: null };
      } catch (e) {
        return { data: null, error: errorOf(e) };
      }
    },
    async urlFor(path) {
      if (!PRIVATE_BUCKETS.has(bucket)) return publicUrl(path);
      return getSignedUrl(s3, new GetObjectCommand({ Bucket: cfg.bucket, Key: safeKey(bucket, path) }), { expiresIn: SIGNED_URL_SECONDS });
    },
  };
  return api;
}

// 呼び出しの入口。admin は今の形（Supabase のログインと DB）のときだけ使う（S3 のときは要らない）
//
// LARU アカウントの形（LARUHP_ACCOUNTS=larubot）では、admin は新しい DB のクライアントで、画像の置き場所を持たない。
// S3 を用意するまでは、LARUHP_STORAGE=supabase と明示したときだけ、今の画像の置き場所（Supabase Storage）を
// Supabase の service role で直に使う（2026-12-17）。明示が無ければ例外にする（黙って Supabase に戻さない。lib/hp-account/mode.ts と同じ決まり）
export function storageFrom(admin: SupabaseClient | null, bucket: BucketName, env: NodeJS.ProcessEnv = process.env): BucketApi {
  if (storageProvider(env) === 's3') return s3Bucket(bucket, s3ConfigFromEnv(env));
  if (accountModeOrInvalid(env) !== 'supabase') return supabaseBucket(supabaseStorageAdmin(env), bucket);
  if (!admin) throw new Error('storage_supabase_client_required');
  return supabaseBucket(admin, bucket);
}

/** S3 に移したあとの、前の置き場所（Supabase）。元の写真は残してあるので、会社が消えたときは、こちらからも消す。無い・やめた（LARUHP_OLD_STORAGE=off）ときは null */
export function previousStorage(bucket: BucketName, env: NodeJS.ProcessEnv = process.env): BucketApi | null {
  if (storageProvider(env) !== 's3' || env.LARUHP_OLD_STORAGE === 'off' || !env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return supabaseBucket(supabaseStorageAdmin({ ...env, LARUHP_STORAGE: 'supabase' }), bucket);
}

let storageAdmin: { key: string; client: SupabaseClient } | null = null;
function supabaseStorageAdmin(env: NodeJS.ProcessEnv): SupabaseClient {
  if ((env.LARUHP_STORAGE || '').trim() !== 'supabase') throw new Error('storage_not_configured');
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('storage_supabase_not_configured');
  const id = `${url}\n${key}`;
  if (storageAdmin?.key !== id) {
    storageAdmin = { key: id, client: createSupabaseClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) };
  }
  return storageAdmin.client;
}

// 置き場所の URL か（AI への指示に付けた画像の URL を確かめるとき：lib/ai-command-contract.ts）
export function isStorageObjectUrl(value: string, bucket: BucketName, env: NodeJS.ProcessEnv = process.env): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (storageProvider(env) === 's3') {
    let base: URL;
    try { base = new URL(s3PublicBase(s3ConfigFromEnv(env))); } catch { return false; }
    const head = `${base.pathname.replace(/\/$/, '')}/${bucket}/`;
    // 非公開の入れ物の URL は、期限つき（S3 の直の URL）。公開のものは CDN の URL も受け付ける
    const s3Direct = new URL(s3PublicBase({ ...s3ConfigFromEnv(env), publicBaseUrl: undefined }));
    const directHead = `${s3Direct.pathname.replace(/\/$/, '')}/${bucket}/`;
    return (url.origin === base.origin && url.pathname.startsWith(head)) || (url.origin === s3Direct.origin && url.pathname.startsWith(directHead));
  }
  const supa = env.NEXT_PUBLIC_SUPABASE_URL || '';
  try {
    return url.origin === new URL(supa).origin && url.pathname.startsWith(`/storage/v1/object/public/${bucket}/`);
  } catch {
    return false;
  }
}

/**
 * 写真の置き場所を、本当に使えるか（鍵が古い・容量がいっぱい・止まっている、などは、設定を見ただけでは分からない）。
 * いちばん小さい WebP を、いつも同じ場所（health/check.webp）に上書きして、読み返すだけ。1 回失敗しても、間をあけてもう一度だけ試す。
 * ok：置けて読める・read_only：読めるが置けない・error：読めもしない
 */
const PROBE_PATH = 'health/check.webp';
const PROBE_WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
export async function probeStorage(bucket: Pick<BucketApi, 'upload' | 'download' | 'list'>, waitMs = 2000): Promise<{ state: 'ok' | 'read_only' | 'error'; why: string }> {
  const say = (e: StorageError) => { const x = e as { message?: string; status?: number; statusCode?: string } | null; return `${x?.status ?? x?.statusCode ?? ''} ${x?.message ?? ''}`.trim().slice(0, 200); };
  let why = '';
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    const up = await bucket.upload(PROBE_PATH, PROBE_WEBP, { contentType: 'image/webp', upsert: true });
    if (up.error) { why = `upload: ${say(up.error)}`; continue; }
    const back = await bucket.download(PROBE_PATH);
    if (back.data && back.data.size === PROBE_WEBP.length) return { state: 'ok', why: '' };
    why = `download: ${back.error ? say(back.error) : `size ${back.data?.size ?? 0}`}`;
  }
  const seen = await bucket.list('library', { limit: 1 });
  return { state: seen.error ? 'error' : 'read_only', why };
}
