import test from 'node:test';
import assert from 'node:assert/strict';

// Web の管理画面：代理店の会社でログインしたまま、このタブだけでクライアントの会社を開く（?laru_co=・X-LARU-CLIENT）。2026-12-27
// lib/hp-account/web-client.ts は、タブに 1 つの状態を持つので、このファイルだけで読み込む
type Sent = { url: string; client: string | null; cid: string | null };
function browser(search: string, saved: string | null = null) {
  const g = globalThis as unknown as Record<string, unknown>;
  const keep = new Map<string, string>(saved ? [['laru_client', saved]] : []);
  const sent: Sent[] = []; const gone: string[] = [];
  let session: () => Response = () => Response.json({ signedIn: true, cid: 'cl_1', perm: 'admin', client: { name: '見本設備', agency: 'cmp_agency', acting: true } });
  g.window = globalThis;
  g.location = { href: `https://laruvisona.jp/laruHP/dashboard${search}`, origin: 'https://laruvisona.jp', search, pathname: '/laruHP/dashboard', replace: (u: string) => { gone.push(u); } };
  g.sessionStorage = { getItem: (k: string) => keep.get(k) ?? null, setItem: (k: string, v: string) => { keep.set(k, v); }, removeItem: (k: string) => { keep.delete(k); } };
  g.document = { addEventListener: () => {} };
  g.open = () => null;
  g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const h = new Headers(init?.headers);
    sent.push({ url, client: h.get('X-LARU-CLIENT'), cid: h.get('X-LARU-CID') });
    return url === '/api/laru/auth/session' ? session() : Response.json({ ok: true });
  };
  return { keep, sent, gone, setSession: (f: () => Response) => { session = f; } };
}

test('?laru_co= で開いたタブ：/api/ への要求の全部（読むだけのものも）に会社を付ける。ほかのサイトには付けない。同じタブの次の画面でも続く', async () => {
  process.env.NEXT_PUBLIC_LARUHP_ACCOUNTS = 'larubot';
  const b = browser('?laru_co=cl_1');
  const m = await import(new URL('../lib/hp-account/web-client.ts?a', import.meta.url).href) as typeof import('../lib/hp-account/web-client.ts');
  m.installCompanyOnWrites();
  const f = (globalThis as unknown as { fetch: typeof fetch }).fetch;
  await f('/api/sites');
  await f('/api/sites', { method: 'POST', body: '{}' });
  await f('https://other.example/api/x');
  assert.equal(m.actingClient(), 'cl_1');
  assert.equal(b.keep.get('laru_client'), 'cl_1', 'タブの控えに置く（画面を移っても続く）');
  assert.deepEqual(b.sent, [
    { url: '/api/sites', client: 'cl_1', cid: null },
    { url: '/api/laru/auth/session', client: 'cl_1', cid: null },
    { url: '/api/sites', client: 'cl_1', cid: 'cl_1' },
    { url: 'https://other.example/api/x', client: null, cid: null },
  ]);
  assert.equal(m.clientHref('/laruHP/dashboard?x=1#a', 'cl 2'), '/laruHP/dashboard?x=1&laru_co=cl+2#a');
  assert.equal(m.clientHref('/laruHP/agency', null), '/laruHP/agency?laru_co=', '空の値で、代理店の会社に戻る');
});

test('控えのあるタブ・空の値で戻る・形の違う値は使わない。もう開けない会社なら、控えを消してふつうの画面へ', async () => {
  const load = async (tag: string) => await import(new URL(`../lib/hp-account/web-client.ts?${tag}`, import.meta.url).href) as typeof import('../lib/hp-account/web-client.ts');
  browser('', 'cl_1');
  assert.equal((await load('b')).actingClient(), 'cl_1');
  const back = browser('?laru_co=', 'cl_1');
  assert.equal((await load('c')).actingClient(), null);
  assert.equal(back.keep.has('laru_client'), false);
  const odd = browser(`?laru_co=${encodeURIComponent('x y')}`, 'cl_1');
  assert.equal((await load('d')).actingClient(), null);
  assert.equal(odd.keep.has('laru_client'), false);

  const lost = browser('?laru_co=cl_9');
  lost.setSession(() => Response.json({ error: 'x', code: 'client_not_found' }, { status: 403 }));
  const m = await load('e');
  m.installCompanyOnWrites();
  void m.readWebSession();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(lost.gone, ['/laruHP/dashboard']);
  assert.equal(lost.keep.has('laru_client'), false);
  assert.equal(m.actingClient(), null, '次の要求には付けない');
});
