import test from 'node:test';
import assert from 'node:assert/strict';

// Web の管理画面（LARU アカウントの形）：どの画面の書き換えにも、画面の会社（X-LARU-CID）を付ける。2026-12-17
// それまでは、セッションを読む画面（createClient を使う画面）だけで付いていて、ショップ・注文・予約の受付の設定などの
// 書き換えが、本番で 409（会社が切り替わっています）になっていた
test('書き換えには画面の会社を付ける（会社が分からなければ、送る前にセッションを 1 回だけ読む）。読むだけ・ほかのサイトには付けない', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const before = { window: g.window, location: g.location, fetch: g.fetch, mode: process.env.NEXT_PUBLIC_LARUHP_ACCOUNTS };
  const sent: Array<{ url: string; method: string; cid: string | null }> = [];
  let sessionReads = 0;
  g.window = globalThis;
  g.location = { href: 'https://laruvisona.jp/laruHP/shop', origin: 'https://laruvisona.jp' };
  g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/api/laru/auth/session') { sessionReads++; return Response.json({ signedIn: true, cid: 'cmp_a', perm: 'admin' }); }
    sent.push({ url, method: (init?.method || 'GET').toUpperCase(), cid: new Headers(init?.headers).get('X-LARU-CID') });
    return Response.json({ ok: true });
  };
  process.env.NEXT_PUBLIC_LARUHP_ACCOUNTS = 'larubot';
  try {
    const { installCompanyOnWrites } = await import('../lib/hp-account/web-client.ts');
    installCompanyOnWrites();
    installCompanyOnWrites();   // 2 回呼んでも 1 回だけ
    const f = g.fetch as typeof fetch;
    await f('/api/products', { method: 'POST', body: '{}' });
    await f('/api/products?productId=x&siteId=y', { method: 'PATCH', headers: { 'Content-Type': 'application/json' } });
    await f('/api/products?siteId=y');
    await f('https://other.example/api/x', { method: 'POST' });
    await f('/api/products', { method: 'DELETE', headers: { 'X-LARU-CID': 'cmp_given' } });
    assert.deepEqual(sent, [
      { url: '/api/products', method: 'POST', cid: 'cmp_a' },
      { url: '/api/products?productId=x&siteId=y', method: 'PATCH', cid: 'cmp_a' },
      { url: '/api/products?siteId=y', method: 'GET', cid: null },
      { url: 'https://other.example/api/x', method: 'POST', cid: null },
      { url: '/api/products', method: 'DELETE', cid: 'cmp_given' },
    ]);
    assert.equal(sessionReads, 1, 'セッションは 1 回だけ読む');
  } finally {
    g.window = before.window; g.location = before.location; g.fetch = before.fetch;
    if (before.mode === undefined) delete process.env.NEXT_PUBLIC_LARUHP_ACCOUNTS; else process.env.NEXT_PUBLIC_LARUHP_ACCOUNTS = before.mode;
  }
});
