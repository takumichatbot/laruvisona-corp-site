import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memDb } from './_mem-db.ts';
import { clearInstagramCache, instagramMedia, renewInstagramTokens, siteInstagram } from '../lib/instagram-feed.ts';
import { linkInstagram } from '../lib/instagram-link.ts';
import { leaveCompany } from '../lib/hp-account/company-people.ts';
import { keepServerOwnedSettings } from '../lib/laru-entitlement.ts';
import type { HpScope } from '../lib/hp-account/context.ts';

// サイトの「Instagram」の節に出す投稿（lib/instagram-feed.ts・instagram-link.ts）。2026-12-22

const TOKEN = 'IGAA_token_of_the_shop_0001';
const photo = (n: number) => `https://scontent-nrt1-1.cdninstagram.com/v/t51/${n}.jpg?stp=x&oe=ABC`;
const MEDIA = [
  { id: '1', media_type: 'IMAGE', media_url: photo(1), permalink: 'https://www.instagram.com/p/AAA/', timestamp: '2026-12-20T01:00:00+0000' },
  { id: '2', media_type: 'VIDEO', media_url: 'https://video.cdninstagram.com/v.mp4', thumbnail_url: photo(2), permalink: 'https://www.instagram.com/reel/BBB/', timestamp: '2026-12-19T01:00:00+0000' },
  { id: '3', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/CCC/' },                                       // 権利の都合で、写真が返らない投稿
  { id: '4', media_type: 'IMAGE', media_url: 'https://evil.example/x.jpg', permalink: 'https://www.instagram.com/p/DDD/' }, // Instagram でない写真
  { id: '5', media_type: 'IMAGE', media_url: photo(5), permalink: 'javascript:alert(1)' },
];
const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
function graph(answer: (u: URL) => Response) {
  const calls: URL[] = [];
  const f = (async (input: string | URL | Request) => { const u = new URL(String(input)); calls.push(u); return answer(u); }) as typeof fetch;
  return { f, calls };
}
const NOW = Date.parse('2026-12-22T09:00:00Z');
const SITE_A = '11111111-1111-4111-8111-111111111111', SITE_B = '22222222-2222-4222-8222-222222222222';
const base = () => memDb({
  sites: [
    { id: SITE_A, user_id: 'u1', company_public_id: 'cmp_a', published: true, settings_json: { style: 'x' }, updated_at: 't1' },
    { id: SITE_B, user_id: 'u3', company_public_id: 'cmp_b', published: true, settings_json: {}, updated_at: 't1' },
  ],
  profiles: [
    { id: 'u1', email: 'a@example.com', larubot_company_public_id: 'cmp_a', last_login_at: '2026-12-20T00:00:00Z', instagram_access_token: null, instagram_username: null },
    { id: 'u2', email: 'b@example.com', larubot_company_public_id: 'cmp_a', last_login_at: '2026-12-21T00:00:00Z', instagram_access_token: TOKEN, instagram_username: 'Sakura_Coffee' },
    { id: 'u3', email: 'c@example.com', larubot_company_public_id: 'cmp_b', last_login_at: '2026-12-21T00:00:00Z', instagram_access_token: null, instagram_username: null },
  ],
});
const db = (m: ReturnType<typeof memDb>) => m as unknown as SupabaseClient;
const scope = (cid: string): HpScope => ({ mode: 'larubot', userId: 'u2', cid, perm: 'admin' }) as HpScope;

test('投稿：写真のあるものだけ・動画は静止画・よその写真や変な行き先は外す。caption は頼まない（Instagram ログインの鍵では読めない）', async () => {
  const g = graph(() => json(200, { data: MEDIA }));
  const r = await instagramMedia(TOKEN, g.f);
  assert.deepEqual(r.ok && r.media.map((m) => [m.id, m.media_url]), [['1', photo(1)], ['2', photo(2)]]);
  assert.equal(g.calls[0].pathname, '/me/media');
  assert.doesNotMatch(g.calls[0].searchParams.get('fields') ?? '', /caption/);
  assert.deepEqual(await instagramMedia(TOKEN, graph(() => json(400, { error: { code: 190 } })).f), { ok: false, expired: true });
  assert.deepEqual(await instagramMedia(TOKEN, graph(() => json(500, {})).f), { ok: false, expired: false });
  assert.deepEqual(await instagramMedia(TOKEN, (async () => { throw new Error('offline'); }) as typeof fetch), { ok: false, expired: false });
});

test('公開中のサイトに出す：会社の人のつないだものを探す・30 分は読み直さない・写真は縮めた形・鍵や人のことは答えない', async () => {
  clearInstagramCache();
  const m = base();
  const g = graph(() => json(200, { data: MEDIA }));
  const feed = await siteInstagram(db(m), SITE_A, { company: true, now: NOW, fetchImpl: g.f });
  assert.equal(feed?.username, 'Sakura_Coffee');
  assert.deepEqual(feed?.posts.map((p) => [p.link, p.video]), [['https://www.instagram.com/p/AAA/', false], ['https://www.instagram.com/reel/BBB/', true]]);
  assert.equal(feed?.posts[0].image, `/_next/image?url=${encodeURIComponent(photo(1))}&w=640&q=75`);
  assert.doesNotMatch(JSON.stringify(feed), /IGAA|u2|example\.com/);
  await siteInstagram(db(m), SITE_A, { company: true, now: NOW + 29 * 60_000, fetchImpl: g.f });
  assert.equal(g.calls.length, 1);
  // 読めないとき（Instagram が止まっている）は、前の投稿のまま
  const down = await siteInstagram(db(m), SITE_A, { company: true, now: NOW + 31 * 60_000, fetchImpl: graph(() => json(500, {})).f });
  assert.equal(down?.posts.length, 2);
  // 別の会社・未公開・知らないサイトには出さない
  assert.equal(await siteInstagram(db(m), SITE_B, { company: true, now: NOW, fetchImpl: g.f }), null);
  m.tables.sites[0].published = false;
  assert.equal(await siteInstagram(db(m), SITE_A, { company: true, now: NOW, fetchImpl: g.f }), null);
});

test('節に書いたユーザー名と違うアカウントは出さない（大文字・@ は見ない）', async () => {
  clearInstagramCache();
  const m = base();
  const g = graph(() => json(200, { data: MEDIA }));
  assert.ok(await siteInstagram(db(m), SITE_A, { company: true, want: '@sakura_coffee', now: NOW, fetchImpl: g.f }));
  assert.equal(await siteInstagram(db(m), SITE_A, { company: true, want: 'other_shop', now: NOW, fetchImpl: g.f }), null);
});

test('結び付き：つないだ会社のサイトだけに書く・つなぎ替えたら前の会社には出さない・外すと消える', async () => {
  clearInstagramCache();
  const m = base();
  const g = graph(() => json(200, { data: MEDIA }));
  assert.deepEqual(await linkInstagram(db(m), scope('cmp_a'), 'u2', { by: 'u2', username: 'Sakura_Coffee' }), { ok: true });
  assert.deepEqual(m.tables.sites.map((s) => (s.settings_json as Record<string, unknown>).instagramLink ?? null), [{ by: 'u2', username: 'Sakura_Coffee' }, null]);
  assert.equal((m.tables.sites[0].settings_json as Record<string, unknown>).style, 'x', 'ほかの設定はそのまま');
  // つないだ人が、別の会社を開いていても（最後に使った会社が替わっても）、前のサイトには出し続ける
  m.tables.profiles[1].larubot_company_public_id = 'cmp_b';
  assert.ok(await siteInstagram(db(m), SITE_A, { company: true, now: NOW, fetchImpl: g.f }));
  // 別の会社で、別の Instagram につなぎ替えた：前の会社のサイトには出さない
  m.tables.profiles[1].instagram_username = 'other_shop';
  clearInstagramCache();
  assert.equal(await siteInstagram(db(m), SITE_A, { company: true, now: NOW, fetchImpl: g.f }), null);
  assert.deepEqual(await linkInstagram(db(m), scope('cmp_a'), 'u2', null), { ok: true });
  assert.equal((m.tables.sites[0].settings_json as Record<string, unknown>).instagramLink, undefined);
});

test('会社から外れた人の Instagram は、その会社のサイトに出し続けない', async () => {
  const m = base();
  await linkInstagram(db(m), scope('cmp_a'), 'u2', { by: 'u2', username: 'Sakura_Coffee' });
  await linkInstagram(db(m), scope('cmp_b'), 'u2', { by: 'u2', username: 'Sakura_Coffee' });
  assert.deepEqual(await leaveCompany(db(m), 'cmp_a', 'u2'), { ok: true });
  assert.deepEqual(m.tables.sites.map((s) => !!(s.settings_json as Record<string, unknown>).instagramLink), [false, true]);
});

test('画面からの保存では、結び付きを変えられない', () => {
  const saved = { instagramLink: { by: 'u2', username: 'a' }, style: 'x' };
  assert.deepEqual(keepServerOwnedSettings(saved, { style: 'y', instagramLink: { by: 'someone', username: 'b' } }), { style: 'y', instagramLink: { by: 'u2', username: 'a' } });
  assert.deepEqual(keepServerOwnedSettings({}, { instagramLink: { by: 'someone', username: 'b' } }), {});
});

test('鍵が切れていたら消す（ユーザー名は残す）。毎晩、鍵をのばす：できたら入れ替え・新しすぎる鍵はそのまま・切れた鍵は消す', async () => {
  clearInstagramCache();
  const m = base();
  assert.equal(await siteInstagram(db(m), SITE_A, { company: true, now: NOW, fetchImpl: graph(() => json(400, { error: { code: 190 } })).f }), null);
  assert.deepEqual([m.tables.profiles[1].instagram_access_token, m.tables.profiles[1].instagram_username], [null, 'Sakura_Coffee']);

  const n = memDb({ profiles: [
    { id: 'ok', instagram_access_token: 'token-old-aaaaaaaaaaaa' }, { id: 'new', instagram_access_token: 'token-new-bbbbbbbbbbbb' },
    { id: 'dead', instagram_access_token: 'token-dead-cccccccccc', instagram_username: 'x' }, { id: 'none', instagram_access_token: null },
  ] });
  const g = graph((u) => {
    const t = u.searchParams.get('access_token');
    if (u.pathname === '/refresh_access_token') { assert.equal(u.searchParams.get('grant_type'), 'ig_refresh_token'); return t === 'token-old-aaaaaaaaaaaa' ? json(200, { access_token: 'token-next-dddddddddd', expires_in: 5183944 }) : json(400, { error: { code: 10 } }); }
    return t === 'token-dead-cccccccccc' ? json(400, { error: { code: 190 } }) : json(200, { data: [] });
  });
  assert.deepEqual(await renewInstagramTokens(db(n), g.f), { checked: 3, renewed: 1, expired: 1, failed: 0 });
  assert.deepEqual(n.tables.profiles.map((p) => p.instagram_access_token), ['token-next-dddddddddd', 'token-new-bbbbbbbbbbbb', null, null]);
});
