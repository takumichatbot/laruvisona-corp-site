#!/usr/bin/env node
/*
  「使い方」（laruhp.com/help）の写真のための見本を置く。隔離環境（127.0.0.1）だけ。2026-12-31
    node --import ./tests/_resolve-ts.mjs tools/guide/seed.mjs --state <v2 の置き場所>
  お店は、案内の見本と同じ「喫茶 余白」（lib/samples/kissa.ts。実在のお店ではない）。人の名前は作ったもので、メールは example.com
*/
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mintToken, subFor } from '../isolated/v2/fake-larubot.mjs';
import { mintInternalToken } from '../isolated/v2/token-bridge.mjs';
import { kissa } from '../../lib/samples/kissa.ts';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
for (const u of [API, PGRST, LARUBOT]) if (new URL(u).hostname !== '127.0.0.1') throw new Error('127.0.0.1 だけ');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), CID = 'cmp_test';
const svc = async (p, init = {}) => { const r = await fetch(PGRST + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 300)}`); return t ? JSON.parse(t) : null; };
const put = (table, rows) => svc(`/${table}`, { method: 'POST', body: JSON.stringify(rows) });

await fetch(`${LARUBOT}/__test/reset`, { method: 'POST' });
const H = { Authorization: `Bearer ${mintToken(STATE, { lbUid: 101, email: 'owner@example.com', cid: CID, perm: 'admin', port: Number(new URL(LARUBOT).port) })}`, 'X-LARUHP-Client': 'app; screens=2', 'x-laru-cid': CID, 'Content-Type': 'application/json' };
const api = async (method, p, body) => { const r = await fetch(API + p, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) }); const t = await r.text(); if (!r.ok) throw new Error(`${method} ${p} ${r.status} ${t.slice(0, 240)}`); return t ? JSON.parse(t) : null; };
const DAY = 86_400_000, ago = (h) => new Date(Date.now() - h * 3600_000).toISOString(), jst = (n) => new Date(Date.now() + 9 * 3600_000 + n * DAY).toISOString().slice(0, 10);

// サイト
await svc(`/sites?company_public_id=eq.${CID}`, { method: 'DELETE' });
await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(101), p_larubot_user_id: 101, p_email: 'owner@example.com', p_company_public_id: CID }) });
await svc('/laruhp_company_plans', { method: 'POST', headers: { Prefer: 'return=minimal,resolution=merge-duplicates' }, body: JSON.stringify({ cid: CID, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(101), stripe_customer_id: null, stripe_subscription_id: null }) });
const settings = { ...kissa.settings, larubot: true, laruseo: true, replyTemplates: [
  { label: '席をご用意します', body: 'ご連絡ありがとうございます。お席をご用意しました。お気をつけてお越しください。' },
  { label: '取り置きしました', body: 'ご連絡ありがとうございます。豆を取り置きました。お会計は、受け取りのときにお願いします。' },
  { label: '満席のとき', body: 'ご連絡ありがとうございます。あいにく、その時間は席が埋まっております。15 時からでしたら、ご用意できます。' },
] };
const made = await svc('/rpc/laruhp_create_site', { method: 'POST', body: JSON.stringify({ p_company: CID, p_user: subFor(101), p_limit: 100, p_name: kissa.name, p_slug: 'kissa-yohaku', p_industry: kissa.industry, p_blocks: { v: 2, pages: kissa.pages }, p_seo: { title: '喫茶 余白｜席が九つの、静かな喫茶店', phone: '', address: '東京都台東区○○ 1-2-3', hours: '' }, p_settings: settings }) });
if (!made?.ok) throw new Error(JSON.stringify(made).slice(0, 200));
const id = made.site.id, at = (o) => ({ site_id: id, ...o });

// 記事
await put('news_posts', [
  ...kissa.posts.map((x, i) => at({ title: x.title, category: x.category, content: x.content, image_url: `${API}${x.image_url}`, published: true, view_count: 0, created_at: ago(24 * (4 + i * 13)), published_at: ago(24 * (4 + i * 13)) })),
  at({ title: '1 月の一種類は、グアテマラです', category: '珈琲', content: '1 月は、グアテマラの豆を中深煎りにしています。\n\nはじめに来るのは、焼いた木の実のような香りです。', published: false, created_at: ago(5), published_at: null }),
].map((x) => { const { view_count, ...rest } = x; void view_count; return { image_url: null, ...rest }; }));

// 公開（2 回：保存の履歴に、日の違う控えを残す）
await api('POST', `/api/sites/${id}/publish`, {}); await api('POST', `/api/sites/${id}/publish`, {});

// 問い合わせ
await put('contacts', [
  at({ type: 'contact', name: '佐々木 葵', email: 'aoi.sasaki@example.com', phone: '090-0000-0001', message: '土曜日の 14 時ごろに、2 人で席をとっておいてもらえますか。窓のそばの席だと、うれしいです。', read: false, extra_fields: {}, created_at: ago(2) }),
  at({ type: 'contact', name: '田中 実', email: 'tanaka@example.com', phone: '', message: '余白ブレンドを 200 グラム、豆のまま取り置きをお願いします。日曜の朝に、受け取りに行きます。', read: false, extra_fields: {}, created_at: ago(20) }),
  at({ type: 'contact', name: '小林 由美', email: 'kobayashi@example.com', phone: '', message: 'チーズケーキは、何時ごろまでありますか？ 仕事の帰りに寄りたいです。', read: true, extra_fields: {}, created_at: ago(50) }),
  at({ type: 'contact', name: '森 直樹', email: 'mori@example.com', phone: '090-0000-0004', message: '貸し切りにできる日はありますか。6 人で、2 時間くらいを考えています。', read: true, extra_fields: {}, created_at: ago(76) }),
]);

// 予約（席の数だけ受ける形）
const open = [{ start: 480, end: 1080 }], week = [[{ start: 480, end: 1200 }], open, open, [], open, open, [{ start: 480, end: 1200 }]];
const cfg = { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], step: 30, leadMinutes: 120, advanceDays: 60, cancelHours: 12, staff: [],
  resources: [{ id: 'seat-1', name: 'カウンター', weekly: week, daysOff: [], seats: 1, count: 5 }, { id: 'seat-2', name: '窓のそば', weekly: week, daysOff: [], seats: 2 }, { id: 'seat-3', name: '奥の机', weekly: week, daysOff: [], seats: 2 }],
  services: [{ id: 'service-1', name: 'お席のご予約', duration: 90, buffer: 0, price: 0, later: true, staffIds: [], resourceIds: ['seat-1', 'seat-2', 'seat-3'], party: 2, seat: { by: 'resource' } }] };
await svc(`/hp_appointments?site_id=eq.${id}`, { method: 'DELETE' }); await svc(`/hp_booking_calendars?site_id=eq.${id}`, { method: 'DELETE' });
await api('PUT', `/api/sites/${id}/schedule`, { config: cfg, version: 0 });

// 商品・注文
for (const [name, price, stock, description, img] of [['余白ブレンド 200g', 1960, 12, '深煎り。牛乳を入れても、おいしい豆です。', 'pour.t73.w1200'], ['朝のブレンド 200g', 1900, 8, '中煎り。パンに合います。', 'counter.t92.w730'], ['飲みくらべ 50g × 3', 1900, 5, '今月の一種類も入ります。', 'mado.t87.w800']]) await api('POST', '/api/products', { siteId: id, name, price, stock, description, category: '豆' }).then(() => img);
await put('hp_orders', [
  at({ customer_name: '森 直樹', customer_email: 'mori@example.com', customer_phone: '090-0000-0004', amount: 3860, items: [{ name: '余白ブレンド 200g', quantity: 1, amount: 1960 }, { name: '朝のブレンド 200g', quantity: 1, amount: 1900 }], shipping: { name: '森 直樹', address: { postal_code: '150-0001', state: '東京都', city: '渋谷区', line1: '神宮前 0-0-0', line2: '' } }, status: 'paid', created_at: ago(6), notified_at: ago(6) }),
  at({ customer_name: '伊藤 春香', customer_email: 'ito@example.com', customer_phone: null, amount: 1900, items: [{ name: '飲みくらべ 50g × 3', quantity: 1, amount: 1900 }], shipping: null, status: 'completed', created_at: ago(90), notified_at: ago(90) }),
]);

// メール・カード
await put('newsletter_subscribers', [['mori@example.com', '森 直樹', 12], ['ito@example.com', '伊藤 春香', 41], ['kato@example.com', '加藤 美咲', 66], ['yoshida@example.com', '', 100]].map(([email, name, d]) => at({ email, name, subscribed_at: ago(24 * d) })));
await put('newsletter_campaigns', [at({ request_id: crypto.randomUUID(), subject: '12 月の一種類は、エチオピアです', sent_count: 4, open_count: 3, click_count: 2, created_at: ago(24 * 20) })]);
await put('loyalty_cards', [at({ customer_name: '森 直樹', customer_phone: '090-0000-0004', stamps: 6, reward: '珈琲を 1 杯', completed_at: null, last_stamped_at: ago(50) }), at({ customer_name: '加藤 美咲', customer_phone: null, stamps: 3, reward: '珈琲を 1 杯', completed_at: null, last_stamped_at: ago(80) })]);

// 訪問・押された所（日ごとの数と、電話・LINE・地図。ページの中の押された所は、shots.mjs が本物のページを押して記録する）
const V = [21, 18, 24, 19, 26, 38, 41, 23, 27, 25, 31, 29, 46, 52];
for (let i = 0; i < V.length; i++) await svc('/daily_views', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ site_id: id, date: jst(i - V.length + 1), views: V[i] }) });
await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ view_count: V.reduce((a, b) => a + b, 0) }) });
await put('heatmap_events', [['map', 9], ['line', 4]].flatMap(([k, n]) => Array.from({ length: n }, (_, i) => at({ event_type: 'click', path: `act:${k}`, x: null, y: null, viewport_w: 390, viewport_h: 844, created_at: ago(8 + i * 11) }))));
process.stdout.write(JSON.stringify({ id, slug: 'kissa-yohaku', name: kissa.name }) + '\n');
