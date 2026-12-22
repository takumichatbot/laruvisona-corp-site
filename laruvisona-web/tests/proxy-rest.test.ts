import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyRestFromEnv, proxyRestGet } from '../lib/proxy-rest.ts';
import { decodeJwt } from '../lib/laru-auth/jwt.ts';

const SECRET = 'x'.repeat(48);
const LARU = {
  LARUHP_ACCOUNTS: 'larubot', LARUBOT_ISSUER: 'https://larubot.tokyo',
  LARUHP_PGRST_URL: 'http://pgrst.internal:3000/', LARUHP_PGRST_JWT_SECRET: SECRET,
  NEXT_PUBLIC_SUPABASE_URL: 'https://old.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'old-service-key',
} as unknown as NodeJS.ProcessEnv;
const SUPA = { NEXT_PUBLIC_SUPABASE_URL: 'https://old.supabase.co/', SUPABASE_SERVICE_ROLE_KEY: 'old-service-key' } as unknown as NodeJS.ProcessEnv;

test('入口の読み先：LARU アカウントの形では新しい DB（PostgREST・service_role の内部トークン）。Supabase は見ない', () => {
  const r = proxyRestFromEnv(LARU);
  assert.ok(r);
  assert.equal(r.base, 'http://pgrst.internal:3000');
  assert.equal(r.headers.apikey, undefined);
  const token = r.headers.Authorization.replace(/^Bearer /, '');
  const { payload } = decodeJwt(token) as { payload: Record<string, unknown> };
  assert.equal(payload.role, 'service_role');
  assert.equal(payload.aud, 'laru-hp-internal');
  assert.equal(payload.cid, undefined);
});

test('入口の読み先：今の形（Supabase）と設定の誤り（invalid）は、今までどおり Supabase の REST', () => {
  for (const env of [SUPA, { ...SUPA, LARUHP_ACCOUNTS: 'larubot' } as unknown as NodeJS.ProcessEnv]) {
    const r = proxyRestFromEnv(env);
    assert.ok(r);
    assert.equal(r.base, 'https://old.supabase.co/rest/v1');
    assert.equal(r.headers.apikey, 'old-service-key');
    assert.equal(r.headers.Authorization, 'Bearer old-service-key');
  }
});

test('入口の読み先：設定が無ければ null（呼ぶ側は「引けなかった」として扱う）', () => {
  assert.equal(proxyRestFromEnv({} as unknown as NodeJS.ProcessEnv), null);
  assert.equal(proxyRestFromEnv({ ...LARU, LARUHP_PGRST_JWT_SECRET: 'short' } as unknown as NodeJS.ProcessEnv), null);
});

test('proxyRestGet：表?条件をそのまま付けて読み、200 以外・通信の失敗・設定なしは null', async () => {
  const seen: Array<{ url: string; auth: string | null }> = [];
  const ok = (async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
    return new Response(JSON.stringify([{ slug: 'cafe' }]), { status: 200 });
  }) as unknown as typeof fetch;
  assert.deepEqual(await proxyRestGet('sites?custom_domain=eq.example.jp&select=slug&limit=1', { env: LARU, fetchImpl: ok }), [{ slug: 'cafe' }]);
  assert.equal(seen[0].url, 'http://pgrst.internal:3000/sites?custom_domain=eq.example.jp&select=slug&limit=1');
  assert.match(seen[0].auth ?? '', /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

  const notOk = (async () => new Response('{"code":"PGRST205"}', { status: 404 })) as unknown as typeof fetch;
  assert.equal(await proxyRestGet('sites?select=slug', { env: LARU, fetchImpl: notOk }), null);
  const broken = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
  assert.equal(await proxyRestGet('sites?select=slug', { env: LARU, fetchImpl: broken }), null);
  assert.equal(await proxyRestGet('sites?select=slug', { env: {} as unknown as NodeJS.ProcessEnv, fetchImpl: ok }), null);
});
