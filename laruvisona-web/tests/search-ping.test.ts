import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { memDb, type MemRow } from './_mem-db.ts';
import { AGAIN_MS, MAX_URLS, forgetPings, pingPages, pingUrls, searchable, sweepPosts } from '../lib/search-ping.ts';

/* 検索エンジンへの知らせ（IndexNow）：独自ドメインのサイトと、ブログの記事も。2026-12-31（larubot の「Web の返事 23」の 6 章） */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SITE = { id: 's1', slug: 'のぞみ整体院-a1', custom_domain: null, published: true, settings_json: {} };
type Send = NonNullable<Parameters<typeof pingUrls>[1]>['send'];
function mouth(ok = true) {
  forgetPings(); const calls: Array<{ host: string; urls: string[] }> = [];
  const send: Send = async (host, urls) => { calls.push({ host, urls }); return ok ? { ok: true, status: 202, count: urls.length } : { ok: false, reason: 'unreachable' }; };
  return { calls, send };
}

test('どのサイトも、そのサイトの正規の住所で送る。独自ドメインは、そのドメインで', async () => {
  const m = mouth(); assert.equal((await pingPages(SITE, ['/', '/menu'], { send: m.send })).ok, true);
  assert.deepEqual(m.calls[0], { host: 'laruvisona.jp', urls: [new URL('https://laruvisona.jp/hp/のぞみ整体院-a1').href, new URL('https://laruvisona.jp/hp/のぞみ整体院-a1/menu').href] }); assert.ok(m.calls[0].urls[0].includes('%E3%81%AE'), '日本語の住所は、百分率の形で');
  await pingPages({ ...SITE, custom_domain: 'shop.example.com' }, ['/', '/post/p1'], { send: m.send }); assert.deepEqual(m.calls[1], { host: 'shop.example.com', urls: ['https://shop.example.com/', 'https://shop.example.com/post/p1'] });
});
test('出さないサイトは送らない：非公開・「検索結果に出さない」・閲覧パスワード', async () => {
  const m = mouth(); for (const s of [{ ...SITE, published: false }, { ...SITE, settings_json: { noIndex: true } }, { ...SITE, settings_json: { sitePassword: ' x ' } }]) { assert.equal(searchable(s), false); assert.deepEqual(await pingPages(s, ['/'], { send: m.send }), { ok: false, reason: 'hidden' }); }
  assert.equal(m.calls.length, 0); assert.equal(searchable({ ...SITE, settings_json: { sitePassword: '  ' } }), true);
});
test('同じページは 10 分に 1 回まで。届かなかったものは、次にまた送る。1 回に送る数にも上限', async () => {
  const m = mouth(), at = 1_000_000; await pingPages(SITE, ['/'], { send: m.send, now: at });
  assert.deepEqual(await pingPages(SITE, ['/'], { send: m.send, now: at + AGAIN_MS - 1 }), { ok: false, reason: 'recent' }); assert.equal((await pingPages(SITE, ['/'], { send: m.send, now: at + AGAIN_MS })).ok, true); assert.equal(m.calls.length, 2);
  const down = mouth(false); assert.equal((await pingPages(SITE, ['/'], { send: down.send, now: at })).ok, false); await pingPages(SITE, ['/'], { send: down.send, now: at + 1 }); assert.equal(down.calls.length, 2);
  const many = mouth(); await pingPages(SITE, Array.from({ length: 300 }, (_, i) => `/post/${i}`), { send: many.send }); assert.equal(many.calls[0].urls.length, MAX_URLS);
});
test('ブログの記事：前の見回りのあとで出た・直ったものを、サイトごとにまとめて送る。下書き・出さないサイトは送らない', async () => {
  const since = new Date('2027-01-05T00:00:00Z'), new_ = '2027-01-05T00:05:00Z', old = '2027-01-04T23:00:00Z';
  const t: Record<string, MemRow[]> = {
    news_posts: [{ id: 'a', site_id: 's1', published: true, updated_at: new_ }, { id: 'b', site_id: 's1', published: true, updated_at: new_ }, { id: 'c', site_id: 's1', published: false, updated_at: new_ }, { id: 'd', site_id: 's1', published: true, updated_at: old }, { id: 'e', site_id: 's2', published: true, updated_at: new_ }],
    sites: [SITE, { ...SITE, id: 's2', slug: 'hidden', settings_json: { noIndex: true } }],
  };
  const m = mouth(), r = await sweepPosts(memDb(t), since, { send: m.send }); assert.deepEqual(r, { posts: 3, sites: 2, sent: 2, failed: 0 }); assert.equal(m.calls.length, 1);
  assert.deepEqual(m.calls[0].urls.map((u) => u.split('/post/')[1]).sort(), ['a', 'b']);
  assert.deepEqual(await sweepPosts(memDb({ news_posts: [], sites: [] }), since, { send: m.send }), { posts: 0, sites: 0, sent: 0, failed: 0 });
});
test('鍵のファイル：お客さまの独自ドメインでも返す（会社のサーバーのファイル。書き換えない）', async () => {
  const { proxy } = await import('../proxy.ts');
  const r = await proxy(new NextRequest('https://shop.example.com/indexnow-key.txt', { headers: { host: 'shop.example.com' } })); assert.equal(r.headers.get('x-middleware-rewrite'), null); assert.notEqual(r.status, 404); assert.notEqual(r.status, 308);
  const server = read('server.js'); assert.match(server, /\/api\/cron\/search-ping/); assert.match(server, /setInterval\(triggerSearchPing, 10 \* 60 \* 1000\)/); assert.match(read('app/api/cron/search-ping/route.ts'), /requireBearer\(req, process\.env\.ADMIN_SECRET\)/);
  const ev = read('app/api/laru/events/route.ts'); assert.match(ev, /pingPages\(site, \[`\/articles\/\$\{slug\}`\]\)/); assert.match(ev, /pingUrls\(\[`\$\{appOrigin\(\)\}\/blog\/\$\{slug\}`\]\)/);
});
