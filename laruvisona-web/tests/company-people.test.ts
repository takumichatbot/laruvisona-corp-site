import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { companyPeople, contactPerson, leaveCompany, personDeleted } from '../lib/hp-account/company-people';
import { sendSiteAppPush, sendSiteWebPush, siteNotifyEmail, notifySiteColumns } from '../lib/site-notify';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002', C = 'cccccccc-0000-4000-8000-000000000003', D = 'dddddddd-0000-4000-8000-000000000004';
const seed = () => memDb({
  profiles: [
    { id: A, email: 'a@example.com', larubot_company_public_id: 'cmp_1', last_login_at: '2026-12-01' },
    { id: B, email: 'b@example.com', larubot_company_public_id: 'cmp_1', last_login_at: '2026-12-20' },
    { id: C, email: null, larubot_company_public_id: 'cmp_1', last_login_at: '2026-12-21' },
    { id: D, email: 'd@example.com', larubot_company_public_id: 'cmp_2', last_login_at: '2026-12-22' },
  ],
  laruhp_company_plans: [{ cid: 'cmp_1', plan: 'hp', subscription_status: 'active', billing_sub: null }],
  sites: [{ id: 's1', name: 'さくら', user_id: A, company_public_id: 'cmp_1' }, { id: 's2', name: 'もも', user_id: B, company_public_id: 'cmp_1' }, { id: 's3', name: '別の会社', user_id: A, company_public_id: 'cmp_2' }],
  laruhp_push_companies: [
    { token_id: 't1', user_id: A, cid: 'cmp_1' }, { token_id: 't2', user_id: B, cid: 'cmp_1' }, { token_id: 't3', user_id: D, cid: 'cmp_2' }, { token_id: 't4', user_id: C, cid: 'cmp_1' },
  ],
  laruhp_push_prefs: [{ user_id: C, muted: ['hp_order'] }],
  hp_app_push_tokens: [
    { id: 't1', user_id: A, token: 'tok-a', platform: 'ios' }, { id: 't2', user_id: B, token: 'tok-b', platform: 'ios' },
    { id: 't3', user_id: D, token: 'tok-d', platform: 'ios' }, { id: 't4', user_id: C, token: 'tok-c', platform: 'android' },
  ],
  hp_push_subscriptions: [{ id: 'w1', user_id: A, subscription: 'sub-a' }, { id: 'w2', user_id: B, subscription: 'sub-b' }, { id: 'w3', user_id: D, subscription: 'sub-d' }],
});
const as = (d: ReturnType<typeof memDb>) => d as unknown as SupabaseClient;

test('会社の人：最後に使った順。メールの届け先は、作った人 → 契約をした人 → 最後に使った人（メールの無い人は飛ばす）', async () => {
  const d = seed();
  assert.deepEqual((await companyPeople(as(d), 'cmp_1') as Array<{ id: string }>).map((p) => p.id), [C, B, A]);
  assert.equal((await contactPerson(as(d), 'cmp_1', [A]))?.email, 'a@example.com');
  assert.equal((await contactPerson(as(d), 'cmp_1', [C]))?.email, 'b@example.com', '作った人にメールが無ければ、最後に使った人');
  d.tables.laruhp_company_plans[0].billing_sub = A;
  assert.equal((await contactPerson(as(d), 'cmp_1', [null]))?.email, 'a@example.com', '契約をした人');
  assert.equal((await contactPerson(as(d), 'cmp_1', [A], A))?.email, 'b@example.com', '外れた人は選ばない');
  assert.equal(await contactPerson(as(d), 'cmp_none'), null);
});

test('会社から外れた人：最後に使った会社の印を外し、作ったサイトを残っている人へ。ほかの会社のサイトは変えない・2 回目も同じ', async () => {
  const d = seed();
  for (let i = 0; i < 2; i++) assert.deepEqual(await leaveCompany(as(d), 'cmp_1', A), { ok: true });
  assert.equal(d.tables.profiles.find((p) => p.id === A)!.larubot_company_public_id, null);
  assert.deepEqual(d.tables.sites.map((s) => s.user_id), [B, B, A]);
  // 別の会社を使っている人が外れても、いまの会社の印は消さない
  assert.deepEqual(await leaveCompany(as(d), 'cmp_1', D), { ok: true });
  assert.equal(d.tables.profiles.find((p) => p.id === D)!.larubot_company_public_id, 'cmp_2');
});

test('利用者が削除された：作ったサイトを会社ごとに引き継ぐ。だれも残っていなければ空にする', async () => {
  const d = seed();
  d.tables.profiles = d.tables.profiles.filter((p) => p.id !== A && p.id !== D);
  assert.deepEqual(await personDeleted(as(d), A), { ok: true });
  assert.deepEqual(d.tables.sites.map((s) => s.user_id), [B, B, null]);
  assert.deepEqual(await leaveCompany(as(memDb({ profiles: [], sites: [] }, { fail: (t, op) => t === 'sites' && op === 'update' })), 'cmp_1', A), { error: 'update_failed' });
});

test('サイトの知らせのメール：設定の届け先が先。無ければ作った人、居なければ会社の人（LARU アカウントの形）', () => withEnv(LARU_ENV, async () => {
  const d = seed(); const site = d.tables.sites[0] as never as Parameters<typeof siteNotifyEmail>[1];
  assert.equal(await siteNotifyEmail(as(d), { ...site, settings_json: { notifyEmail: ' shop@example.com ' } }), 'shop@example.com');
  assert.equal(await siteNotifyEmail(as(d), site), 'a@example.com');
  assert.equal(await siteNotifyEmail(as(d), { ...site, user_id: null }), 'b@example.com');
  assert.match(notifySiteColumns(), /company_public_id/);
}));

test('アプリの通知：会社の人みんなの端末へ。その種類を止めた人には出さない。会社の ID を付ける（違う会社なら切り替えて開く）', () => withEnv(LARU_ENV, async () => {
  const d = seed(); const site = d.tables.sites[0] as never as Parameters<typeof sendSiteAppPush>[1];
  const got: Array<[string, string]> = [];
  const sender = async (t: { token: string }, p: { url: string }) => { got.push([t.token, p.url]); return 'sent' as const; };
  assert.deepEqual(await sendSiteAppPush(as(d), site, { title: 't', body: 'b', url: '/laruHP/contacts?site=s1' }, 'hp_contact', sender), { sent: 3, failed: 0, skipped: 0 });
  assert.deepEqual(got.map((x) => x[0]).sort(), ['tok-a', 'tok-b', 'tok-c']);
  assert.ok(got.every((x) => x[1] === '/laruHP/contacts?site=s1&cid=cmp_1'));
  got.length = 0;
  await sendSiteAppPush(as(d), site, { title: 't', body: 'b', url: '/laruHP/orders?siteId=s1' }, 'hp_order', sender);
  assert.deepEqual(got.map((x) => x[0]).sort(), ['tok-a', 'tok-b'], '注文の通知を止めた人は除く');
}));

test('アプリの通知（今の形）：作った人の端末だけ・会社の ID は付けない', () => withEnv({ LARUHP_ACCOUNTS: undefined }, async () => {
  const d = seed(); const got: Array<[string, string]> = [];
  await sendSiteAppPush(as(d), d.tables.sites[0] as never, { title: 't', body: 'b', url: '/laruHP/contacts?site=s1' }, 'hp_contact', async (t, p) => { got.push([t.token, p.url]); return 'sent'; });
  assert.deepEqual(got, [['tok-a', '/laruHP/contacts?site=s1']]);
  assert.doesNotMatch(notifySiteColumns(), /company_public_id/, '今の形の DB には無い列');
}));

test('ブラウザの通知：LARU アカウントの形は、その会社を使っている人。今の形は作った人だけ', async () => {
  const run = async () => { const d = seed(); const got: unknown[] = []; await sendSiteWebPush(as(d), d.tables.sites[0] as never, { title: 't', body: 'b', url: '/', tag: 'x' }, async (s) => { got.push(s); }); return got.sort(); };
  assert.deepEqual(await withEnv(LARU_ENV, run), ['sub-a', 'sub-b']);
  assert.deepEqual(await withEnv({ LARUHP_ACCOUNTS: undefined }, run), ['sub-a']);
});

test('知らせの受け口：外れた・消えた人のサイトの引き継ぎができないときは 503（larubot が送り直す）', () => {
  const s = readFileSync(new URL('../app/api/laru/events/route.ts', import.meta.url), 'utf8');
  assert.match(s, /event\.perm === null \? await leaveCompany\(pushDb, event\.cid, event\.sub\)/);
  assert.match(s, /event\.kind === 'user-deleted' \? await personDeleted\(pushDb, event\.sub\)/);
  assert.match(s, /if \(\(left && 'error' in left\) \|\| \(leftClients && 'error' in leftClients\)\) \{[\s\S]{0,260}status: 503/);
  // エージェンシーの会社の所属の変更は、クライアントの会社にも効かせる（反映できなければ 503）
  assert.match(s, /clientLinksOf\(service, event\.cid\)[\s\S]*if \(failed\) \{[\s\S]{0,200}status: 503/);
});
