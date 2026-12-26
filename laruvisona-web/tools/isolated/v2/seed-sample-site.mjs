#!/usr/bin/env node
/*
  隔離環境 v2：見本の会社（cmp_test）に、アプリの確かめが使うものを、足りない分だけ置く。2026-12-27
  ・公開中のサイト「さくら住まい工房」（独自ドメイン sakura-sumai.example.jp）。作り方は、アプリの「サイトを作る」と同じ（lib/studio-start.ts）
  ・まだ見ていない問い合わせ 5 件・1 週間の訪問の数・2 つ目のサイト（下書き）
    node --import ./tests/_resolve-ts.mjs tools/isolated/v2/seed-sample-site.mjs
  本番には一切つながない。
*/
import fs from 'node:fs';
import path from 'node:path';
import { makeStarterSite } from '../../../lib/studio-start.ts';
import { mintInternalToken } from './token-bridge.mjs';
import { mintToken, subFor } from './fake-larubot.mjs';
const STATE = process.env.LARUHP_ISOLATED_V2_STATE, API = 'http://127.0.0.1:3330', PG = 'http://127.0.0.1:55443';
const NAME = 'さくら住まい工房', DOMAIN = 'sakura-sumai.example.jp';
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, method = 'GET', body) => {
  const r = await fetch(PG + p, { method, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation,resolution=merge-duplicates' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
const api = async (p, method, body) => {
  const r = await fetch(API + p, { method, headers: { authorization: `Bearer ${mintToken(STATE, { lbUid: 101, email: 'owner@example.com', cid: 'cmp_test', perm: 'admin' })}`, 'content-type': 'application/json', 'x-laru-cid': 'cmp_test' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${p} ${r.status} ${JSON.stringify(j)?.slice(0, 200)}`); return j;
};
let [site] = await svc(`/sites?custom_domain=eq.${DOMAIN}&select=id,published,company_public_id`);
if (site && site.company_public_id !== 'cmp_test') throw new Error('見本のサイトが、別の会社にあります');
if (!site?.published) {
  await svc('/rpc/laruhp_ensure_profile', 'POST', { p_id: subFor(101), p_larubot_user_id: 101, p_email: 'owner@example.com', p_company_public_id: 'cmp_test' });
  await svc('/laruhp_company_plans', 'POST', [{ cid: 'cmp_test', plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(101) }]);
  if (!site) {
    const made = makeStarterSite({ industry: 'construction', name: NAME, area: '神奈川県横浜市', audience: '家を長く使いたい方', description: '木の家のリフォームと、小さな修理を、地元の職人が続けています。', photo: '', goal: 'contact' }, 'trust');
    site = (await api('/api/sites', 'POST', { name: NAME, industry: 'construction', blocks_json: { v: 2, pages: made.pages }, seo_json: made.pages[0]?.seo, settings_json: made.settings })).site;
  }
  await svc(`/sites?id=eq.${site.id}`, 'PATCH', { custom_domain: DOMAIN });
  await api(`/api/sites/${site.id}/publish`, 'POST', {});
  console.log('見本のサイトを作りました', site.id);
} else console.log('見本のサイトは、もうあります', site.id);
// まだ見ていない問い合わせ：5 件に満たなければ、足りない分を足す（ホームの「ほか N 件を見る」は 6 件目から）
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const PEOPLE = [['田中 一郎', 'booking', '土曜日の見学を予約したいです。', 2], ['佐藤 花', 'contact', '外壁の塗り替えの見積もりをお願いします。', 26], ['鈴木 健', 'contact', 'キッチンの交換について相談できますか。', 50], ['高橋 道子', 'contact', '雨どいの修理をお願いしたいです。', 74], ['伊藤 誠', 'contact', '来月、下見に来てもらえますか。', 98]];
const unread = (await svc(`/contacts?site_id=eq.${site.id}&read=eq.false&select=id`)).length;
if (unread < PEOPLE.length) await svc('/contacts', 'POST', PEOPLE.slice(unread).map(([name, type, message, h], i) => ({ site_id: site.id, type, name, email: `sample${i + 1}@example.invalid`, message, read: false, created_at: ago(h) })));
if (!(await svc(`/daily_views?site_id=eq.${site.id}&select=date&limit=1`)).length) await svc('/daily_views', 'POST', [32, 41, 28, 55, 47, 61, 52].map((views, i) => ({ site_id: site.id, date: new Date(Date.now() + 9 * 3600e3 - (6 - i) * 86400e3).toISOString().slice(0, 10), views })));
if ((await svc('/sites?company_public_id=eq.cmp_test&select=id&limit=2')).length < 2) {
  const made = makeStarterSite({ industry: 'cafe', name: 'さくらカフェ', area: '神奈川県横浜市', audience: '近所の方', description: '住まいの相談もできる、小さなカフェです。', photo: '', goal: 'contact' }, 'trust');
  await api('/api/sites', 'POST', { name: 'さくらカフェ', industry: 'cafe', blocks_json: { v: 2, pages: made.pages }, seo_json: made.pages[0]?.seo, settings_json: made.settings });
  await svc(`/sites?id=eq.${site.id}`, 'PATCH', { view_count: 1284 });   // 公開中のサイトが、いちばん新しい（一覧の先頭）ように
}
