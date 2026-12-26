import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { outsideAlive, outsideTrouble } from '../lib/outside-watch.ts';
import { watchPrices } from '../lib/price-watch.ts';
import { SHOWN_AMOUNT } from '../lib/price-integrity.ts';
import { speedKey } from '../lib/pagespeed.ts';

/* 外のサービスの見張り：鍵が「ある」だけでなく、本当に答えるか。お金のかからない聞き方で確かめる */
const KEYS = { GOOGLE_PLACES_API_KEY: 'PLACES-SECRET', UNSPLASH_ACCESS_KEY: 'PHOTO-SECRET', GOOGLE_CLIENT_ID: 'cid.apps', GOOGLE_CLIENT_SECRET: 'CLIENT-SECRET', RENDER_API_KEY: 'RENDER-SECRET', RENDER_SERVICE_ID: 'srv-x' };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
type Asked = { url: URL; init: RequestInit };
function world(over: Partial<Record<string, Reply | 'down'>> = {}) {
  const asked: Asked[] = [];
  const base: Record<string, Reply | 'down'> = {
    'www.googleapis.com': { status: 400, body: { error: { code: 400, message: 'Required parameter is missing: url' } } },
    'places.googleapis.com': { status: 403, body: { error: { status: 'PERMISSION_DENIED', details: [{ reason: 'API_KEY_SERVICE_BLOCKED' }] } } },
    'maps.googleapis.com': { status: 200, body: { status: 'OK', result: { place_id: 'x' } } },
    'api.unsplash.com': { status: 200, body: { results: [] }, headers: { 'x-ratelimit-limit': '50' } },
    'oauth2.googleapis.com': { status: 400, body: { error: 'invalid_grant' } },
    'api.render.com': { status: 200, body: [] },
    ...over,
  };
  const get = (async (u: string, init: RequestInit = {}) => {
    const url = new URL(u); asked.push({ url, init });
    const r = base[url.hostname];
    if (!r || r === 'down') throw new Error('down');
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  return { asked, get };
}

test('全部つながる：お店さがしは新しい口で断られても、以前の口で答えれば使える。写真は 1 時間の回数も返す', async () => {
  const w = world();
  const r = await outsideAlive(KEYS, w.get);
  assert.deepEqual(r, { speed: 'ok', places: 'ok', photos: 'ok', photosPerHour: 50, google: 'ok', domains: 'ok' });
  assert.equal(outsideTrouble(r), null);
  // お金のかからない聞き方：速さはページを渡さない・お店は ID だけ・Google のつなぎは使えない更新の鍵・ドメインは読むだけ
  const at = (h: string) => w.asked.find((x) => x.url.hostname === h)!;
  assert.equal(at('www.googleapis.com').url.searchParams.has('url'), false);
  assert.equal(at('maps.googleapis.com').url.searchParams.get('fields'), 'place_id');
  assert.equal((at('places.googleapis.com').init.headers as Record<string, string>)['x-goog-fieldmask'], 'id');
  assert.equal(new URLSearchParams(String(at('oauth2.googleapis.com').init.body)).get('refresh_token'), 'laru-check');
  assert.equal(at('api.render.com').init.method ?? 'GET', 'GET');
  // 鍵は、答えに出さない
  assert.doesNotMatch(JSON.stringify(r), /SECRET|cid\.apps|srv-x/);
});

test('断られたとき・枠を使い切ったとき・つながらないときを分ける。運営へ知らせるのは、断られたものだけ', async () => {
  const w = world({
    'www.googleapis.com': { status: 400, body: { error: { message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } } },
    'maps.googleapis.com': { status: 200, body: { status: 'REQUEST_DENIED', error_message: 'x' } },
    'api.unsplash.com': { status: 403, body: 'Rate Limit Exceeded' },
    'oauth2.googleapis.com': { status: 401, body: { error: 'invalid_client' } },
    'api.render.com': 'down',
  });
  const r = await outsideAlive(KEYS, w.get);
  assert.deepEqual(r, { speed: 'refused', places: 'refused', photos: 'limited', photosPerHour: null, google: 'refused', domains: 'unknown' });
  const t = outsideTrouble(r)!;
  assert.equal(t.key, 'outside-places-google');
  assert.match(t.lines[0], /お店さがし.*Search Console/);
  assert.doesNotMatch(t.lines.join(''), /速さ|写真素材|独自ドメイン|SECRET/);
  // 鍵なしの枠は 0（2026-12-27 に確かめた答えの形）
  assert.equal((await outsideAlive(KEYS, world({ 'www.googleapis.com': { status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED' } } } }).get)).speed, 'limited');
  assert.equal((await outsideAlive(KEYS, world({ 'www.googleapis.com': { status: 403, body: { error: { status: 'PERMISSION_DENIED' } } } }).get)).speed, 'refused');
  // 新しい口が使えれば、以前の口へは聞かない
  const n = world({ 'places.googleapis.com': { status: 200, body: { id: 'x' } } });
  assert.equal((await outsideAlive(KEYS, n.get)).places, 'ok');
  assert.equal(n.asked.some((x) => x.url.hostname === 'maps.googleapis.com'), false);
});

test('鍵が無いものは聞かない。速さの点数は、専用の鍵が無ければお店さがしの鍵で聞く', async () => {
  const w = world();
  assert.deepEqual(await outsideAlive({}, w.get), { speed: 'off', places: 'off', photos: 'off', photosPerHour: null, google: 'off', domains: 'off' });
  assert.equal(w.asked.length, 0);
  assert.equal(speedKey({ PAGESPEED_API_KEY: 'A', GOOGLE_PLACES_API_KEY: 'B' }), 'A');
  assert.equal(speedKey({ GOOGLE_PLACES_API_KEY: 'B' }), 'B');
  assert.equal(speedKey({}), '');
  assert.match(readFileSync(new URL('../app/api/sites/[id]/pagespeed/route.ts', import.meta.url), 'utf8'), /measureSpeed\(targetUrl, speedKey\(\)\)/);
});

/* Web の料金の見張り：売れないままにしない */
const ids = (plan: string, billing: string) => `price_${plan}_${billing}`;
const good = (id: string) => {
  const [, plan, billing] = /^price_(.+)_(monthly|annual)$/.exec(id)!;
  return { unit_amount: SHOWN_AMOUNT[plan][billing as 'monthly' | 'annual'], currency: 'jpy', recurring: { interval: billing === 'monthly' ? 'month' : 'year' }, active: true, livemode: true };
};
const free = { valid: true, percent_off: 100, duration: 'once' };

test('料金：全部のプランの月払い・年払いと、初月無料を見る', async () => {
  const read: string[] = [];
  const r = await watchPrices(ids, 'cp', { price: async (id) => { read.push(id); return good(id); }, coupon: async () => free });
  assert.deepEqual(r, { prices: 'ok', live: true, wrong: [] });
  assert.equal(read.length, Object.keys(SHOWN_AMOUNT).length * 2);
});

test('料金：金額が違う・止まっている・見つからない・ID が無い・クーポンが使えない、を名前つきで返す。通信の失敗は「分からない」', async () => {
  const r = await watchPrices((p, b) => (p === 'agency' && b === 'annual' ? undefined : ids(p, b)), 'cp', {
    price: async (id) => {
      if (id === 'price_hp_annual') return { ...good(id), unit_amount: 9999 };
      if (id === 'price_lite_monthly') return { ...good(id), active: false };
      if (id === 'price_hp-bot_monthly') throw Object.assign(new Error('No such price'), { statusCode: 404 });
      return { ...good(id), livemode: false };
    },
    coupon: async () => ({ valid: false }),
  });
  assert.equal(r.prices, 'wrong');
  assert.equal(r.live, false);
  const all = r.wrong.join('／');
  assert.match(all, /hp（年払い）：画面は\d+円、Stripeは9999円/);
  assert.match(all, /lite（月払い）：価格が止まっている/);
  assert.match(all, /hp-bot（月払い）：価格が見つからない/);
  assert.match(all, /agency（年払い）：価格の ID が無い/);
  assert.match(all, /初月無料（hp）：クーポンが無効/);
  assert.doesNotMatch(all, /price_|cp/);
  const down = await watchPrices(ids, 'cp', { price: async () => { throw new Error('ETIMEDOUT'); }, coupon: async () => free });
  assert.deepEqual(down, { prices: 'unknown', live: null, wrong: [] });
  assert.match((await watchPrices(ids, undefined, { price: async (id) => good(id), coupon: async () => free })).wrong[0], /クーポンの ID が無い/);
});

test('見張りは、読むだけ。運営への知らせは、断られたとき・料金が合わないときだけ', () => {
  const route = readFileSync(new URL('../app/api/cron/config-check/route.ts', import.meta.url), 'utf8');
  assert.match(route, /requireBearer\(req, process\.env\.ADMIN_SECRET\)/);
  assert.match(route, /if \(trouble\)[\s\S]*tellOperator\(db, \{ key: trouble\.key/);
  assert.match(route, /if \(prices\?\.prices === 'wrong'\)[\s\S]*tellOperator\(db, \{ key: 'prices'/);
  for (const f of ['../lib/price-watch.ts', '../lib/outside-watch.ts', '../app/api/cron/config-check/route.ts']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /\.(?:create|update|del)\(/, f);
  }
});
