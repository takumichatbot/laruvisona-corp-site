import test from 'node:test';
import assert from 'node:assert/strict';
import { copyBucket, kindOf, moveToS3 } from '../lib/storage-move.ts';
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
