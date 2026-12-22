import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
// 隔離環境 v2 の S3 の代わり（署名 v4 を確かめる）を、この試験の中で動かす
import { init, serve } from '../tools/isolated/v2/s3-stub.mjs';
import { probeStorage, storageFrom, storageProvider, isStorageObjectUrl } from '../lib/storage.ts';

let server: Server;
let env: NodeJS.ProcessEnv;
let stateDir: string;

before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'laruhp-storage-test-'));
  const cfg = init(stateDir) as { region: string; keys: Record<string, { secret: string; label: string }> };
  const [accessKeyId, k] = Object.entries(cfg.keys).find(([, v]) => v.label === 'hp')!;
  server = serve(stateDir, 0) as Server;
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as AddressInfo).port;
  env = {
    LARUHP_STORAGE: 's3', LARUHP_S3_BUCKET: 'laru-hp-local', LARUHP_S3_REGION: cfg.region,
    LARUHP_S3_ENDPOINT: `http://127.0.0.1:${port}`, LARUHP_S3_FORCE_PATH_STYLE: '1',
    LARUHP_S3_ACCESS_KEY_ID: accessKeyId, LARUHP_S3_SECRET_ACCESS_KEY: k.secret,
  } as unknown as NodeJS.ProcessEnv;
});

after(() => {
  server?.close();
  fs.rmSync(stateDir, { recursive: true, force: true });
});

test('置き場所：既定は今の Supabase、LARUHP_STORAGE=s3 で S3', () => {
  assert.equal(storageProvider({} as NodeJS.ProcessEnv), 'supabase');
  assert.equal(storageProvider(env), 's3');
  assert.throws(() => storageFrom(null, 'site-images', {} as NodeJS.ProcessEnv), /storage_supabase_client_required/);
  const calls: string[] = [];
  const fakeAdmin = { storage: { from: (b: string) => ({ getPublicUrl: (p: string) => { calls.push(`${b}/${p}`); return { data: { publicUrl: `x/${p}` } }; } }) } };
  assert.equal(storageFrom(fakeAdmin as never, 'site-images', {} as NodeJS.ProcessEnv).getPublicUrl('a.webp').data.publicUrl, 'x/a.webp');
  assert.deepEqual(calls, ['site-images/a.webp']);
});

test('LARU アカウントの形：Supabase Storage は LARUHP_STORAGE=supabase の明示があるときだけ。新しい DB のクライアントは使わない', () => {
  const laru = {
    LARUHP_ACCOUNTS: 'larubot', LARUBOT_ISSUER: 'https://larubot.example', LARUHP_PGRST_URL: 'http://127.0.0.1:1', LARUHP_PGRST_JWT_SECRET: 'x'.repeat(32),
  } as unknown as NodeJS.ProcessEnv;
  const touched: string[] = [];
  const newDbClient = { storage: { from: () => { touched.push('new-db'); throw new Error('unsupported'); } } };
  // 明示が無い：黙って Supabase に戻さない
  assert.throws(() => storageFrom(newDbClient as never, 'site-images', laru), /storage_not_configured/);
  // 明示はあるが Supabase の接続先が無い
  assert.throws(() => storageFrom(newDbClient as never, 'site-images', { ...laru, LARUHP_STORAGE: 'supabase' }), /storage_supabase_not_configured/);
  // 明示あり：Supabase の service role の Storage（今の画像の置き場所と同じ公開の URL）
  const ok = { ...laru, LARUHP_STORAGE: 'supabase', NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role-test' } as NodeJS.ProcessEnv;
  const url = storageFrom(newDbClient as never, 'site-images', ok).getPublicUrl('u/a.webp').data.publicUrl;
  assert.equal(url, 'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/site-images/u/a.webp');
  assert.ok(isStorageObjectUrl(url, 'site-images', ok));
  assert.deepEqual(touched, [], '新しい DB のクライアントの storage は呼ばない');
  // S3 の指定があれば、LARU アカウントの形でも S3
  assert.equal(storageProvider({ ...laru, LARUHP_STORAGE: 's3' } as NodeJS.ProcessEnv), 's3');
});

test('S3：site-images は置けて、署名なしの公開の URL で読める', async () => {
  const s = storageFrom(null, 'site-images', env);
  assert.deepEqual(await probeStorage(s, 1), { state: 'ok', why: '' }, '置き場所の確かめ（置いて読む）');
  assert.deepEqual(await probeStorage(s, 1), { state: 'ok', why: '' }, '同じ場所に、何度でも');
  const up = await s.upload('user-1/写真 1.webp', Buffer.from('公開の写真'), { contentType: 'image/webp' });
  assert.equal(up.error, null);
  const url = s.getPublicUrl('user-1/写真 1.webp').data.publicUrl;
  const r = await fetch(url);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '公開の写真');
  assert.equal(await s.urlFor('user-1/写真 1.webp'), url);
});

test('S3：upsert しないときは上書きしない（Supabase と同じ）', async () => {
  const s = storageFrom(null, 'site-images', env);
  await s.upload('user-1/a.webp', Buffer.from('1'), { contentType: 'image/webp' });
  const again = await s.upload('user-1/a.webp', Buffer.from('2'), { contentType: 'image/webp' });
  assert.ok(again.error, '同じ場所に重ねて置けてしまった');
  const upsert = await s.upload('user-1/a.webp', Buffer.from('3'), { contentType: 'image/webp', upsert: true });
  assert.equal(upsert.error, null);
  assert.equal(await (await s.download('user-1/a.webp')).data!.text(), '3');
});

test('S3：一覧はその場所の直下だけ（下の階層はフォルダとして出る）・写す・消す', async () => {
  const s = storageFrom(null, 'site-images', env);
  await s.upload('library/salon/hero/0.webp', Buffer.from('h0'), { upsert: true });
  await s.upload('library/salon/hero/1.webp', Buffer.from('h1'), { upsert: true });
  await s.upload('library/salon/hero/old/9.webp', Buffer.from('h9'), { upsert: true });
  const listed = await s.list('library/salon/hero');
  assert.equal(listed.error, null);
  assert.deepEqual(listed.data!.map((o) => [o.name, o.id === null]), [['0.webp', false], ['1.webp', false], ['old', true]]);
  assert.equal((await s.copy('library/salon/hero/0.webp', 'videos/hero.webp')).error, null);
  assert.equal(await (await s.download('videos/hero.webp')).data!.text(), 'h0');
  const removed = await s.remove(['library/salon/hero/0.webp', 'library/salon/hero/1.webp']);
  assert.equal(removed.data!.length, 2);
  assert.deepEqual((await s.list('library/salon/hero')).data!.map((o) => o.name), ['old']);
});

test('S3：ai-command-images は非公開。公開の URL は無く、期限つきの URL で読める', async () => {
  const s = storageFrom(null, 'ai-command-images', env);
  assert.equal((await s.upload('2026/12/x.webp', Buffer.from('非公開'), { contentType: 'image/webp' })).error, null);
  assert.throws(() => s.getPublicUrl('2026/12/x.webp'), /storage_private_bucket_has_no_public_url/);
  const signed = await s.urlFor('2026/12/x.webp');
  assert.match(signed, /X-Amz-Signature=/);
  const r = await fetch(signed);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '非公開');
  assert.equal((await fetch(signed.split('?')[0])).status, 403, '署名なしでは読めない');
  assert.equal(isStorageObjectUrl(signed, 'ai-command-images', env), true);
  assert.equal(isStorageObjectUrl('https://evil.example/ai-command-images/x.webp', 'ai-command-images', env), false);
});

test('S3：「..」や空の段を含む置き場所を断る', async () => {
  const s = storageFrom(null, 'site-images', env);
  assert.ok((await s.upload('../ai-command-images/x.webp', Buffer.from('x'))).error);
  assert.ok((await s.upload('user-1//x.webp', Buffer.from('x'))).error);
  assert.throws(() => s.getPublicUrl('a/../b.webp'), /storage_bad_path/);
});

test('Supabase のとき：AI の画像の URL は今の公開の URL だけを受け付ける', () => {
  const supa = { NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co' } as unknown as NodeJS.ProcessEnv;
  assert.equal(isStorageObjectUrl('https://project.supabase.co/storage/v1/object/public/ai-command-images/a.webp', 'ai-command-images', supa), true);
  assert.equal(isStorageObjectUrl('https://project.supabase.co/storage/v1/object/public/site-images/a.webp', 'ai-command-images', supa), false);
});
