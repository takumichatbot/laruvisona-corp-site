#!/usr/bin/env node
/*
  App Store の写真のための、隔離環境の見本を整える（2026-12-23）。本番には一切つながない（127.0.0.1 だけ）。
    node tools/isolated/native/store-sample.mjs --state <v2 の置き場所>
  ・見本の会社（cmp_test）の公開しているサイト：最初の画面に写真（public/company/concepts/architecture.webp＝会社のサイトで使っている絵）を置き、【例】の文を外す
  ・予約：受付の設定と、今月の予約の見本（実在しない人。メールは example.com）
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mintToken } from '../v2/fake-larubot.mjs';
import { mintInternalToken } from '../v2/token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443');
for (const u of [API, PGRST]) if (new URL(u).hostname !== '127.0.0.1') throw new Error('127.0.0.1 だけ');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const token = mintToken(STATE, { lbUid: 101, email: 'owner@example.com', cid: 'cmp_test', perm: 'admin', port: 9810 });
const H = { Authorization: `Bearer ${token}`, 'X-LARUHP-Client': 'app; screens=2', 'x-laru-cid': 'cmp_test' };
const api = async (p, init = {}) => { const r = await fetch(API + p, { ...init, headers: { ...H, ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}) } }); const t = await r.text(); if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const svc = async (p, init = {}) => { const r = await fetch(PGRST + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }); const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };

const site = (await svc('/sites?company_public_id=eq.cmp_test&published=eq.true&select=id,name&order=created_at.desc&limit=1'))[0];
if (!site) throw new Error('公開しているサイトがありません（seed-app.mjs を先に）');
// 写真
const photo = path.join(HERE, '../../../public/company/concepts/architecture.webp');
const form = new FormData(); form.append('file', new Blob([fs.readFileSync(photo)], { type: 'image/webp' }), 'sumai.webp');
const up = await api('/api/images/upload', { method: 'POST', body: form });
const url = up.url ?? up.publicUrl; if (!url) throw new Error(`写真を置けませんでした ${JSON.stringify(up).slice(0, 200)}`);
// サイト（見本の人の持ち物。版を気にせず、DB で直に直す）
const row = (await svc(`/sites?id=eq.${site.id}&select=blocks_json`))[0];
/** 例文の印を外す。「ここに書きます」のように、書き方を教える文は、書き終わった文に替える（残ると、編集の画面に「例文のままの所」と出る） */
const DONE = { '工事内容によって異なります。目安を載せられる場合はここに書きます': '工事の内容によって変わります。見積もりのときに、目安をお伝えします。' };
const clean = (v) => (typeof v === 'string' ? DONE[v.replaceAll('【例】', '')] ?? v.replaceAll('【例】', '') : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v);
const doc = clean(row.blocks_json); const blocks = Array.isArray(doc) ? doc : doc.pages[0].blocks;
const hero = blocks.find((b) => b.type === 'hero');
Object.assign(hero.data, { heading: '暮らしを聞く。\nそこから、つくる。', subheading: '暮らしの話からはじめる、住まいづくり。', ctaText: '相談する', bgImage: url, bgImageAlt: '庭と水面のある、平屋の住まい' });
await svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: doc }) });
// 公開し直す（2026-12-25）：DB で直に直したので、公開中のページ（公開したときの写し）にも入れる。
// 入れないと、アプリの「HP」の画面に「保存した変更が、まだ公開されていません」と出て、写真に写る
await api(`/api/sites/${site.id}/publish`, { method: 'POST', body: JSON.stringify({}) });
// 予約の受付
const jst = (d) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const day = (n) => jst(new Date(Date.now() + n * 86_400_000));
const off = [0, (new Date(`${day(0)}T00:00:00Z`).getUTCDay() + 6) % 7];   // 日曜と、きのうの曜日はお休み（撮る日は開いている）
const week = Array.from({ length: 7 }, (_, i) => (off.includes(i) ? [] : [{ start: 540, end: 720 }, { start: 780, end: 1080 }]));
const cfg = { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], step: 30, leadMinutes: 120, advanceDays: 60, cancelHours: 24, resources: [],
  staff: [{ id: 'staff-1', name: '山田', weekly: week, daysOff: [] }, { id: 'staff-2', name: '佐藤', weekly: week, daysOff: [] }],
  services: [{ id: 'service-1', name: '現地の下見', duration: 60, buffer: 30, price: 0, staffIds: ['staff-1', 'staff-2'], resourceIds: [] }, { id: 'service-2', name: 'ご相談', duration: 60, buffer: 15, price: 0, staffIds: ['staff-1', 'staff-2'], resourceIds: [] }] };
await svc(`/hp_appointments?site_id=eq.${site.id}`, { method: 'DELETE' }); await svc(`/hp_booking_events?site_id=eq.${site.id}`, { method: 'DELETE' }).catch(() => null); await svc(`/hp_booking_calendars?site_id=eq.${site.id}`, { method: 'DELETE' });
const first = await api(`/api/sites/${site.id}/schedule`, { method: 'PUT', body: JSON.stringify({ config: cfg, version: 0 }) });
const people = ['田中 実', '小林 由美', '鈴木 太郎', '高橋 春香', '伊藤 直樹', '渡辺 恵', '中村 剛', '加藤 美咲', '吉田 学', '松本 陽子'];
const times = ['10:00', '14:00', '16:00', '09:30', '13:30', '15:00'];
let k = 0; const rows = [];
for (let n = -9; n <= 16; n++) {
  const d = day(n); const dow = new Date(`${d}T00:00:00Z`).getUTCDay(); if (!week[dow].length && n !== 0) continue;
  for (let j = 0; j < (n === 0 ? 3 : [1, 2, 0, 3, 1, 2][(n + 12) % 6]); j++) {
    const at = new Date(`${d}T${times[j]}:00+09:00`); const s = cfg.services[(k + j) % 2]; const p = cfg.staff[(k + j) % 2];
    rows.push({ site_id: site.id, client_key: crypto.randomUUID(), request_hash: crypto.randomBytes(32).toString('hex'), token_hash: crypto.randomBytes(32).toString('hex'), service_id: s.id, service_name: s.name, staff_id: p.id, staff_name: p.name,
      starts_at: at.toISOString(), ends_at: new Date(at.getTime() + s.duration * 60_000).toISOString(), occupied_until: new Date(at.getTime() + (s.duration + s.buffer) * 60_000).toISOString(), price: 0, name: people[k % people.length], email: `sample${k}@example.com`, phone: '090-0000-0000' });
    k++;
  }
}
await svc('/hp_appointments', { method: 'POST', body: JSON.stringify(rows) });
console.log(`見本：${site.name}（${site.id}）写真 ${url.split('/').pop()}・予約 ${rows.length} 件・受付の設定 版 ${first.version}`);
