import test from 'node:test';
import assert from 'node:assert/strict';
import { copyBucket, imageUrlHeads, kindOf, moveImageUrls, moveToS3, rewriteUrls } from '../lib/storage-move.ts';
import type { BucketApi, ListedObject } from '../lib/storage.ts';

// 写真の置き場所を移す（Supabase → AWS S3）。lib/storage-move.ts。2026-12-22

function memory(files: Record<string, string>, fail: string[] = []) {
  const store = new Map(Object.entries(files)); const kinds: Record<string, string | undefined> = {}; const reads: string[] = [];
  const api = {
    async list(prefix = '', o: { limit?: number; offset?: number } = {}) {
      const head = prefix ? `${prefix}/` : ''; const seen = new Map<string, ListedObject>();
      for (const [k, v] of store) if (k.startsWith(head)) { const rest = k.slice(head.length); const i = rest.indexOf('/'); if (i < 0) seen.set(rest, { name: rest, id: k, metadata: { size: v.length } }); else seen.set(rest.slice(0, i), { name: rest.slice(0, i), id: null }); }
      const all = [...seen.values()]; return { data: all.slice(o.offset ?? 0, (o.offset ?? 0) + (o.limit ?? 100)), error: null };
    },
    async download(p: string) { reads.push(p); return fail.includes(p) ? { data: null, error: { message: 'gone' } } : { data: new Blob([store.get(p)!]), error: null }; },
    async upload(p: string, body: Blob, o?: { contentType?: string }) { store.set(p, await body.text()); kinds[p] = o?.contentType; return { data: { path: p }, error: null }; },
  };
  return { api: api as unknown as BucketApi, store, kinds, reads };
}

test('写す：下の階まで全部・同じものは飛ばす・大きさが違えば写し直す・元は残す', async () => {
  const many = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`company/a/${i}.webp`, `x${i}`]));
  const from = memory({ ...many, 'library/beauty/hero/0.webp': 'hero', 'health/check.webp': 'ok', 'u1/9.gif': 'gif' });
  const to = memory({ 'library/beauty/hero/0.webp': 'hero', 'health/check.webp': 'long-old' });
  const dry = await copyBucket(from.api, to.api, { dry: true });
  assert.deepEqual([dry.found, dry.copied, dry.already, dry.done], [233, 0, 1, true]);
  const r = await copyBucket(from.api, to.api);
  assert.deepEqual([r.found, r.copied, r.already, r.failed, r.done, r.why], [233, 232, 1, 0, true, '']);
  assert.deepEqual([...to.store.keys()].sort(), [...from.store.keys()].sort());
  assert.equal(to.store.get('health/check.webp'), 'ok');
  assert.equal(to.kinds['u1/9.gif'], 'image/gif');
  const again = await copyBucket(from.api, to.api);
  assert.deepEqual([again.copied, again.already], [0, 233], 'もう一度動かしても、写し直さない');
});

test('写す：読めないものは数えて続ける・時間切れなら途中で止まり、続きから動かせる', async () => {
  const from = memory({ 'a/1.webp': '1', 'a/2.webp': '2', 'a/3.webp': '3' }, ['a/2.webp']); const to = memory({});
  const r = await copyBucket(from.api, to.api);
  assert.deepEqual([r.copied, r.failed, r.done], [2, 1, true]);
  assert.match(r.why, /a\/2\.webp：gone/);
  let t = 0; const slow = memory({});
  const cut = await copyBucket(memory({ 'a/1.webp': '1', 'a/2.webp': '2', 'a/3.webp': '3' }).api, slow.api, { waitMs: 25, now: () => (t += 10) });
  assert.equal(cut.done, false); assert.match(cut.why, /時間切れ/);
});

test('種類：名前の終わりから・設定が足りないときは、何もしない', async () => {
  assert.deepEqual(['a.webp', 'b.JPG', 'c.mp4', 'd'].map(kindOf), ['image/webp', 'image/jpeg', 'video/mp4', 'application/octet-stream']);
  const env = { LARUHP_ACCOUNTS: 'larubot', NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' } as unknown as NodeJS.ProcessEnv;
  assert.deepEqual(await moveToS3({}, env), { state: 'not_ready', why: 'storage_s3_not_configured' });
});

const OLD = 'https://x.supabase.co/storage/v1/object/public/site-images/', NEW = 'https://laru-img.s3.ap-northeast-1.amazonaws.com/site-images/';
/** PostgREST の代わり：並べて 20 件ずつ・読んだあとに変わっていたら書けない */
function table(rows: Record<string, Array<Record<string, unknown>>>, onRead?: (name: string) => void) {
  return { from: (name: string) => ({
    select: (cols: string) => { let list = [...(rows[name] ?? [])]; const q = {
      order: (k: string) => { list.sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : 1)); return q; }, limit: (n: number) => { q.n = n; return q; }, n: 0,
      gt: (k: string, v: string) => { list = list.filter((r) => String(r[k]) > v); return q; },
      then: (done: (r: unknown) => void) => { const data = list.slice(0, q.n).map((r) => Object.fromEntries(cols.split(',').map((c) => [c, structuredClone(r[c])]))); onRead?.(name); done({ data, error: null }); } }; return q; },
    update: (patch: Record<string, unknown>) => { let list = rows[name] ?? []; const u = { eq: (k: string, v: unknown) => { list = list.filter((r) => r[k] === v); return u; }, select: async () => { for (const r of list) Object.assign(r, patch, 'updated_at' in r ? { updated_at: 'after' } : {}); return { data: list.map(() => ({})), error: null }; } }; return u; },
  }) } as never;
}

test('URL：サイトの中身・公開した HTML・記事・ロゴの中の、前の置き場所の URL を書き替える。ほかの URL と中身は変えない', async () => {
  const site = (id: string, more: Record<string, unknown> = {}) => ({ id, updated_at: 't0', blocks_json: { v: 2, pages: [{ blocks: [{ data: { bgImage: `${OLD}company/a/1.webp`, images: [`${OLD}u/2.webp`, 'https://cdn.example.com/3.webp'], text: '「引用」と\n改行' } }] }] }, seo_json: { ogImage: '' }, settings_json: null, data: {}, published_html: `<img src="${OLD}company/a/1.webp"><a href="/api/og?i=${encodeURIComponent(`${OLD}u/2.webp`)}">`, ...more });
  const rows = {
    sites: [...Array.from({ length: 45 }, (_, i) => site(`s${String(i).padStart(3, '0')}`)), site('z-clean', { blocks_json: [], published_html: null })],
    site_versions: [{ id: 'v1', blocks_json: [{ data: { src: `${OLD}u/2.webp` } }], seo_json: {}, settings_json: {} }],
    news_posts: [{ id: 'n1', updated_at: 't0', content: `<p><img src="${OLD}post/1.webp"></p>`, image_url: `${OLD}post/1.webp` }],
    laruhp_company_brand: [{ cid: 'c1', updated_at: 't0', logo_url: `${OLD}logo.png`, builder_logo_url: null }],
  };
  const before = structuredClone(rows);
  const dry = await moveImageUrls(table(rows), OLD, NEW, { dry: true });
  assert.deepEqual([dry.sites.seen, dry.sites.changed, dry.sites.urls], [46, 0, 45 * 4]);
  assert.deepEqual(rows, before, '数えるだけのときは、書かない');
  const r = await moveImageUrls(table(rows), OLD, NEW);
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, [v.seen, v.changed, v.urls, v.failed]])), { sites: [46, 45, 180, 0], site_versions: [1, 1, 1, 0], news_posts: [1, 1, 2, 0], laruhp_company_brand: [1, 1, 1, 0] });
  assert.ok(!JSON.stringify(rows).includes('supabase.co'));
  assert.deepEqual(rows.sites[0].blocks_json, { v: 2, pages: [{ blocks: [{ data: { bgImage: `${NEW}company/a/1.webp`, images: [`${NEW}u/2.webp`, 'https://cdn.example.com/3.webp'], text: '「引用」と\n改行' } }] }] });
  assert.match(String(rows.sites[0].published_html), new RegExp(encodeURIComponent(`${NEW}u/2.webp`).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(rows.sites[45].updated_at, 't0', '前の URL が無いものは、触らない');
  assert.equal((await moveImageUrls(table(rows), OLD, NEW)).sites.urls, 0, 'もう一度動かしても、何もしない');
});

test('URL：読んだあとに、ほかの人が保存していたら、書かない（上書きしない）', async () => {
  const rows = { sites: [{ id: 's1', updated_at: 't0', blocks_json: [{ data: { src: `${OLD}1.webp` } }], seo_json: {}, settings_json: {}, data: {}, published_html: null as string | null }] };
  const r = await moveImageUrls(table(rows, (name) => { if (name === 'sites') rows.sites[0].updated_at = 't1'; }), OLD, NEW);
  assert.deepEqual([r.sites.changed, r.sites.skipped], [0, 1]);
  assert.match(JSON.stringify(rows.sites[0].blocks_json), /supabase/);
});

test('URL の頭：S3 に替えたあとだけ。前の置き場所の設定が無ければ、何もしない', () => {
  const env = (more: Record<string, string>) => ({ LARUHP_S3_BUCKET: 'laru-img', LARUHP_S3_ACCESS_KEY_ID: 'a', LARUHP_S3_SECRET_ACCESS_KEY: 'b', NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co/', ...more }) as unknown as NodeJS.ProcessEnv;
  assert.equal(imageUrlHeads(env({ LARUHP_STORAGE: 'supabase' })), null);
  assert.deepEqual(imageUrlHeads(env({ LARUHP_STORAGE: 's3' })), { from: OLD, to: NEW });
  assert.equal(imageUrlHeads(env({ LARUHP_STORAGE: 's3', NEXT_PUBLIC_SUPABASE_URL: '' })), null);
  assert.equal(rewriteUrls('写真なし', OLD, NEW), null);
  assert.equal(rewriteUrls(null, OLD, NEW), null);
});
