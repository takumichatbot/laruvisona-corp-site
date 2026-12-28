#!/usr/bin/env node
// 隔離環境 v2：LARU HP に来た方が、LARU の「お客さま」の名簿（larubot の偽物）に入る。2026-12-28（larubot の「Web の返事 20・21」）
//   isolated-v2.sh api-start のあと：node tools/isolated/v2/customers-check.mjs --state <v2 の置き場所>
// 確かめること：問い合わせ・会員の登録・予約が入った/取り消された・注文 → すぐ入る。同じ 1 件は増えない。larubot が止まっていても受付は続き、あとの送り直しで入る。
//   はじめてのサイトは前からの分も入る。連絡先の無い方・受け付けない時間は入らない。会社ごとに分かれる
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mintServiceToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), BOT = opt('larubot', 'http://127.0.0.1:9810'), PORT = Number(new URL(BOT).port);
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), ADMIN = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim(), RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_cu_${RUN}`, CO2 = `cmp_cv_${RUN}`;
let ok = 0; const bad = [];
const check = async (name, fn) => { try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { bad.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 700)}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
const until = async (fn, w, ms = 15_000) => { const end = Date.now() + ms; let v; for (;;) { v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${w}：まだ来ません`); await new Promise((r) => setTimeout(r, 300)); } };
const test = (b) => fetch(`${BOT}/__test/customers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const list = async (cid = CO) => (await (await fetch(`${BOT}/__test/customers`)).json()).items.filter((x) => x.cid === cid);
const one = (ref, cid) => until(async () => (await list(cid)).find((x) => x.ref === ref) ?? null, ref);
const sweep = async () => { const r = await fetch(`${API}/api/cron/customers`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` } }); return [r.status, await r.json()]; };
let ip = 10; const pub = (p, body) => fetch(`${API}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ip++}` }, body: JSON.stringify(body) });

await test({ reset: true });
for (const cid of [CO, CO2]) await fetch(`${BOT}/__test/hp/company`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid }) });
const week = Array.from({ length: 7 }, () => [{ start: 600, end: 1080 }]), SITE = crypto.randomUUID(), OLD = crypto.randomUUID();
const site = (id, cid, slug) => svc('/sites', { method: 'POST', body: JSON.stringify({ id, company_public_id: cid, name: '結い庵', slug, published: true, blocks_json: [], settings_json: { notifyEmail: `owner-${RUN}@example.com` } }) });
await site(SITE, CO, `cu-${RUN}`);
await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: SITE, version: 1, config: { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], step: 30, leadMinutes: 60, advanceDays: 60, cancelHours: 24, resources: [], staff: [{ id: 's1', name: '佐藤', weekly: week, daysOff: [] }], services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 0, price: 5500, staffIds: ['s1'], resourceIds: [] }] } }) });

await check('問い合わせ：すぐ名簿に入る（会社名・はじめの 60 字・HP の画面のその 1 件）', async () => {
  const r = await pub('/api/contact', { siteId: SITE, type: 'contact', name: '山田 花子', email: 'hanako@example.com', phone: '090-1111-2222', message: '見積もりをお願いします' }); eq(r.status, 200, '受付');
  const row = (await svc(`/contacts?site_id=eq.${SITE}&select=id`))[0], x = await one(`contact:${row.id}`); eq([x.kind, x.name, x.email, x.phone, x.title], ['inquiry', '山田 花子', 'hanako@example.com', '090-1111-2222', 'お問い合わせ：見積もりをお願いします'], '中身'); assert(x.url.endsWith(`/laruHP/contacts?site=${SITE}&id=${row.id}`), x.url);
});
await check('会員の登録：入る。合言葉は送らない', async () => {
  const r = await pub('/api/hp/members/signup', { siteId: SITE, email: 'kaiin@example.com', password: 'Passw0rd-777', name: '会員 太郎' }); assert(r.status === 200, `登録 ${r.status} ${(await r.text()).slice(0, 160)}`);
  const row = (await svc(`/hp_members?site_id=eq.${SITE}&select=id`))[0], x = await one(`member:${row.id}`); eq([x.kind, x.name, x.email, x.title], ['member', '会員 太郎', 'kaiin@example.com', '会員登録'], '中身'); assert(!/Passw0rd|password/.test(JSON.stringify(x)), '合言葉');
});
let booked;
await check('予約：入ったら入る。取り消すと、同じ 1 件が「取り消し」に変わる（larubot が取った予約と同じ番号）', async () => {
  const start = `${new Date(Date.now() + 9 * 3_600_000 + 3 * 86_400_000).toISOString().slice(0, 10)}T11:00:00+09:00`, call = (p, method, body) => fetch(`${API}/api/laru/v1/companies/${CO}/booking${p}`, { method, headers: { Authorization: `Bearer ${mintServiceToken(STATE, { cid: CO, port: PORT })}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  booked = await call('/appointments', 'POST', { ref: `call:${RUN}`, service: 'cut', start, staff: 's1', name: '佐々木 次郎', phone: '080-3333-4444', email: null, via: 'call' }); assert(booked.id, JSON.stringify(booked));
  const x = await one(`booking:${booked.id}`); eq([x.kind, x.name, x.phone, x.amount, 'cancelled' in x], ['booking', '佐々木 次郎', '080-3333-4444', 5500, false], '中身'); assert(/^カット（.*11:00・佐藤）$/.test(x.title), x.title);
  const c = await call(`/appointments/${booked.id}`, 'PATCH', { action: 'cancel' }); assert(c.status === 'canceled' || c.appointment?.status === 'canceled', JSON.stringify(c)); await until(async () => (await list()).find((y) => y.ref === `booking:${booked.id}`)?.cancelled === true, '取り消し'); eq((await list()).filter((y) => y.ref === `booking:${booked.id}`).length, 1, '1 件のまま');
});
await check('larubot が止まっていても、受付は続く。あとの送り直しで入る', async () => {
  await test({ down: true }); const r = await pub('/api/contact', { siteId: SITE, type: 'contact', name: '鈴木 一郎', email: 'ichiro@example.com', message: '営業時間は？' }); eq(r.status, 200, '受付'); await new Promise((x) => setTimeout(x, 1500));
  const row = (await svc(`/contacts?site_id=eq.${SITE}&email=eq.ichiro@example.com&select=id`))[0]; assert(!(await list()).some((x) => x.ref === `contact:${row.id}`), 'まだ入らない'); await test({ down: false });
  const [status, n] = await sweep(); eq([status, n.failed], [200, 0], '送り直し'); assert((await list()).some((x) => x.ref === `contact:${row.id}`), '入る');
});
await check('はじめてのサイト：前からの問い合わせ・注文も入る。連絡先の無い方・受け付けない時間は入らない。2 回めは、この数日の分だけ', async () => {
  await site(OLD, CO2, `cv-${RUN}`); const old = '2026-03-01T00:00:00Z', mk = (t, rows) => svc(`/${t}`, { method: 'POST', body: JSON.stringify(rows) });
  const c = await mk('contacts', [{ site_id: OLD, type: 'contact', name: '前の人', email: 'mae@example.com', message: 'x', created_at: old }, { site_id: OLD, type: 'contact', name: '名無し', email: '', message: 'y', created_at: old }]), o = await mk('hp_orders', [{ site_id: OLD, customer_name: '買った人', customer_email: 'kau@example.com', amount: 3300, items: [{ name: '焼き菓子' }], status: 'paid', created_at: old }]);
  const h = 'a'.repeat(64), t = (d) => new Date(Date.now() + d * 3_600_000).toISOString(); await mk('hp_appointments', [{ site_id: OLD, client_key: crypto.randomUUID(), request_hash: h, token_hash: h, service_id: 'laru-block', service_name: '受け付けない時間', staff_id: 's1', staff_name: '全員', starts_at: t(24), ends_at: t(25), occupied_until: t(25), price: 0, name: '受け付けない時間', email: '', phone: '' }]);
  const [status, n] = await sweep(); eq(status, 200, '送り直し'); assert(n.first >= 1 && n.refused === 0, JSON.stringify(n)); eq((await list(CO2)).map((x) => x.ref).sort(), [`contact:${c[0].id}`, `order:${o[0].id}`].sort(), '入ったもの');
  eq((await svc(`/sites?id=eq.${OLD}&select=settings_json`))[0].settings_json.laruCustomers?.cid, CO2, '印'); await test({ reset: true }); await sweep(); eq(await list(CO2), [], '2 回めは、古い分を送らない');
});
await check('会社ごとに分かれる。答えに、名前や連絡先は出ない', async () => {
  assert((await list(CO)).length > 0, 'こちらの会社'); assert(!(await list(CO2)).some((x) => /hanako|ichiro/.test(x.email ?? '')), 'ほかの会社に入らない'); const [, n] = await sweep(); eq(Object.keys(n).sort(), ['failed', 'first', 'refused', 'sent'], '数だけ'); eq((await fetch(`${API}/api/cron/customers`, { method: 'POST' })).status, 401, '鍵なし');
});
for (const id of [SITE, OLD]) await svc(`/sites?id=eq.${id}`, { method: 'DELETE' }).catch(() => null);
await test({ reset: true });
console.log(`\n${ok} OK／${bad.length} NG${bad.length ? `：\n  ${bad.join('\n  ')}` : ''}`);
process.exit(bad.length ? 1 : 0);
