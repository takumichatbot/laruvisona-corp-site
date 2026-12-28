#!/usr/bin/env node
// 隔離環境 v2：担当者の予定表（Google・Outlook。larubot の偽物）と、お店の予約をつなぐ。2026-12-28（larubot の「Web の返事 20」）
//   isolated-v2.sh api-start のあと：node tools/isolated/v2/staff-calendar-check.mjs --state <v2 の置き場所>
// 確かめること：予定のある時間は出ない・ほかの担当者が空いていれば出る・決める直前に予定が入っていたら断る・入った予約が予定表に入る/直る/消える・
//   larubot が止まっていても予約できる・つないだときに、これからの予約が入る・アプリと Web の担当者の画面で選べる（同じ人を 2 人につなげない）
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), BOT = opt('larubot', 'http://127.0.0.1:9810'), PORT = Number(new URL(BOT).port), OUT = process.env.OUT ?? '/tmp/laru-web-check/staff-calendar';
fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_sc_${RUN}`, SITE = crypto.randomUUID();
let ok = 0; const bad = [];
const check = async (name, fn) => { try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { bad.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 700)}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
const until = async (fn, w, ms = 15_000) => { const end = Date.now() + ms; let v; for (;;) { v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${w}：まだ来ません`); await new Promise((r) => setTimeout(r, 300)); } };
const bot = (b) => fetch(`${BOT}/__test/calendar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }), events = async () => (await (await fetch(`${BOT}/__test/calendar`)).json()).events.filter((e) => e.cid === CO);
let ip = 20; const pub = async (q, body, key) => { const r = await fetch(`${API}/api/hp/scheduling${q}`, { method: body ? 'POST' : 'GET', headers: { 'x-forwarded-for': `203.0.113.${ip++ % 250}`, ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json() }; };
const shop = async (p, method = 'GET', body) => { const r = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${mintToken(STATE, { lbUid: 731, email: 'u731@example.com', cid: CO, perm: 'admin', port: PORT })}`, 'X-LARUHP-Client': 'app; screens=7', 'x-laru-cid': CO, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json() }; };
const day = new Date(Date.now() + 9 * 3_600_000 + 3 * 86_400_000).toISOString().slice(0, 10), at = (hm, d = day) => `${d}T${hm}:00+09:00`;
const slots = async (staff = '', q = '') => { const r = await pub(`?siteId=${SITE}&from=${day}&days=1&serviceId=cut${staff ? `&staffId=${staff}` : ''}${q}`); assert(r.status === 200, JSON.stringify(r)); return r.json.days[0].slots.map((s) => new Date(Date.parse(s.startsAt) + 9 * 3_600_000).toISOString().slice(11, 16)); };
const book = (hm, staff = '', name = '山田 花子') => { const token = crypto.randomBytes(32).toString('hex'); return pub('', { action: 'reserve', siteId: SITE, clientKey: crypto.randomUUID(), token, configVersion: version, serviceId: 'cut', staffId: staff, startsAt: at(hm), name, email: 'hanako@example.com', phone: '090-1111-2222' }).then((r) => ({ ...r, token })); };
let version = 1;

await bot({ reset: true }); await fetch(`${BOT}/__test/hp/company`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO }) });
await bot({ cid: CO, members: [{ id: 12, name: '佐藤 太郎', state: 'ok' }, { id: 13, name: '鈴木 花子', state: 'ok' }, { id: 14, name: '早坂 三郎', state: 'not_connected' }] });
await bot({ cid: CO, member: 12, plans: [[at('10:30'), at('11:30')]] });
await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(731), p_larubot_user_id: 731, p_email: 'u731@example.com', p_company_public_id: CO }) });
const week = Array.from({ length: 7 }, () => [{ start: 600, end: 1020 }]);
await svc('/sites', { method: 'POST', body: JSON.stringify({ id: SITE, company_public_id: CO, name: '結い庵', slug: `sc-${RUN}`, published: true, blocks_json: [], settings_json: { notifyEmail: `owner-${RUN}@example.com` } }) });
const config = { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], step: 60, leadMinutes: 60, advanceDays: 60, cancelHours: 24, resources: [], staff: [{ id: 'a', name: '佐藤', weekly: week, daysOff: [], member: 12, memberName: '佐藤 太郎' }, { id: 'b', name: '鈴木', weekly: week.map(() => [{ start: 600, end: 720 }]), daysOff: [] }], services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 0, price: 5500, staffIds: ['a', 'b'], resourceIds: [] }] };
await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: SITE, version, config }) });

await check('予定のある時間は出ない。ほかの担当者が空いていれば出る', async () => {
  eq(await slots('a'), ['12:00', '13:00', '14:00', '15:00', '16:00'], '佐藤（10:30〜11:30 に予定）'); eq(await slots('b'), ['10:00', '11:00'], '鈴木'); eq(await slots(), ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'], 'おまかせ');
});
let mine;
await check('おまかせで予約：予定のない担当者に入る。佐藤を選んだ予定の時間は断る', async () => {
  const no = await book('10:00', 'a'); eq([no.status, /埋まりました/.test(no.json.error)], [409, true], '予定の時間'); const r = await book('10:00'); eq([r.status, r.json.appointment.staff_name], [200, '鈴木'], '空いている人'); eq((await events()).length, 0, 'つないでいない鈴木の予約は、予定表に入れない');
});
await check('佐藤の予約：予定表に入る（題・時刻・連絡先・管理画面）。その時間は、もう出ない', async () => {
  mine = await book('13:00', 'a'); eq([mine.status, mine.json.appointment.staff_name], [200, '佐藤'], '予約'); const id = mine.json.appointment.id, e = await until(async () => (await events()).find((x) => x.ref === `booking-${id}`), '予定表');
  eq([e.member, e.title, e.start, e.end, e.location], [12, '山田 花子 様（カット）', at('13:00'), at('14:00'), '結い庵'], '中身'); assert(e.description.includes('090-1111-2222') && e.description.includes(`id=${id}`), e.description); assert(!(await slots('a')).includes('13:00'), 'まだ出ている');
});
await check('日時を変えるとき：その予約の分は、予定に数えない。変えたら予定表も変わる。取り消したら消える', async () => {
  const id = mine.json.appointment.id, auth = (o) => pub('', { siteId: SITE, id, ...o }, mine.token); const r = await auth({ action: 'reschedule', revision: 1, startsAt: at('14:00'), staffId: 'a' }); eq(r.status, 200, `変更 ${JSON.stringify(r.json).slice(0, 200)}`);
  await until(async () => (await events()).find((x) => x.ref === `booking-${id}`)?.start === at('14:00'), '予定表の時刻'); const c = await auth({ action: 'cancel', revision: r.json.appointment.revision }); eq(c.status, 200, '取り消し'); await until(async () => !(await events()).some((x) => x.ref === `booking-${id}`), '消える');
});
await check('空きを見たあとで予定が入った：決める直前に読むので、断る。larubot が止まっていても、予約は受ける', async () => {
  assert((await slots('a')).includes('15:00'), '見たとき'); await bot({ cid: CO, member: 12, plans: [[at('10:30'), at('11:30')], [at('15:00'), at('15:30')]] }); eq((await book('15:00', 'a')).status, 409, 'あとから入った予定');
  await bot({ down: true }); const r = await book('16:00', 'a', '鈴木 一郎'); eq(r.status, 200, '止まっているとき'); assert((await slots()).length > 0, '空きの表'); await bot({ down: false });
});
await check('アプリ：担当者の画面で選ぶ。つないでいない人は、そうと分かる。同じ人を 2 人につなげない。つなぐと、これからの予約が入る', async () => {
  const sc = await shop(`/api/app/screens/hp.booking.person?site=${SITE}&id=b`), blocks = sc.json.screen?.blocks ?? sc.json.blocks; assert(Array.isArray(blocks), `画面 ${sc.status} ${JSON.stringify(sc.json).slice(0, 300)}`); const f = blocks.find((b) => b.type === 'form').fields.find((x) => x.key === 'member'); assert(f, '予定表の欄');
  eq(f.options.map((o) => o.label), ['つながない', '佐藤 太郎', '鈴木 花子', '早坂 三郎（予定表を、まだつないでいません）'], '選び先'); const values = { name: '鈴木', kana: '', member: '12' };
  const dup = await shop(`/api/app/do/booking.person?site=${SITE}&id=b`, 'PUT', { values }); assert(dup.status === 400 && /もう「佐藤」につないでいます/.test(JSON.stringify(dup.json)), JSON.stringify(dup.json)); const r = await shop(`/api/app/do/booking.person?site=${SITE}&id=b`, 'PUT', { values: { ...values, member: '13' } }); eq(r.status, 200, `保存 ${JSON.stringify(r.json).slice(0, 200)}`);
  await until(async () => (await events()).some((e) => e.member === 13 && e.start === at('10:00')), '鈴木の、もう入っている予約'); version = (await svc(`/hp_booking_calendars?site_id=eq.${SITE}&select=version,config`))[0].version;
  const again = await shop(`/api/app/do/booking.person?site=${SITE}&id=b`, 'PUT', { values: { ...values, member: '14' } }); eq(again.status, 200, 'つないでいない人'); const s2 = await shop(`/api/app/screens/hp.booking.person?site=${SITE}&id=b`); assert(/まだ予定表をつないでいません/.test(JSON.stringify(s2.json)) && /bot\.meetings/.test(JSON.stringify(s2.json)), '知らせと、日程調整の画面へのボタン');
});
await check('お店の人が、予定のある時間に入れる：入れたうえで、知らせる。「おまかせ」は避ける', async () => {
  version = (await svc(`/hp_booking_calendars?site_id=eq.${SITE}&select=version`))[0].version; const add = (o) => shop(`/api/sites/${SITE}/schedule`, 'POST', { action: 'create', serviceId: 'cut', name: '電話の方', phone: '0312345678', email: '', ...o });
  const r = await add({ staffId: 'a', startsAt: at('10:30', day) }); eq([r.status, r.json.busy, r.json.appointment?.staff_name], [200, true, '佐藤'], '選んだ人'); const any = await add({ staffId: '', startsAt: at('11:00', day) }); eq([any.status, any.json.busy, any.json.appointment?.staff_name], [200, false, '鈴木'], 'おまかせ');
});
await check('Web の予約管理：担当者の欄で選べる', async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(40_000); p.on('pageerror', (e) => errors.push(e.message)); await p.route(/google|clarity|fonts/, (r) => r.abort());
  // 見本の会社のサイトは、ほかの検査が片付けていることがあるので、ここで 1 つ置く
  const web = crypto.randomUUID(); await svc('/sites', { method: 'POST', body: JSON.stringify({ id: web, company_public_id: 'cmp_test', name: `予定表の見本 ${RUN}`, slug: `sw-${RUN}`, published: true, blocks_json: [], settings_json: {} }) });
  await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: web, version: 1, config: { ...config, staff: config.staff.map(({ member, memberName, ...p }) => p) } }) });
  try {
    await bot({ cid: 'cmp_test', members: [{ id: 12, name: '佐藤 太郎', state: 'ok' }, { id: 14, name: '早坂 三郎', state: 'not_connected' }] });
    await p.goto(`${API}/api/laru/auth/login?next=${encodeURIComponent(`/laruHP/booking/schedule?siteId=${web}`)}`); await p.waitForTimeout(1500); if (await p.locator('input[type="password"]').count()) { await p.locator('input[name="email"], input[type="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"], input[type="submit"]').first().click(); }
    await p.waitForURL(/\/laruHP\/booking\/schedule/, { timeout: 60_000 }); await p.getByRole('button', { name: /設定/ }).first().click(); const pick = p.locator('[data-calendar-pick]').first(); await pick.waitFor(); eq(await pick.locator('option').allInnerTexts(), ['つながない', '佐藤 太郎', '早坂 三郎（予定表を、まだつないでいません）'], '選び先');
    await pick.selectOption('14'); await p.getByText(/早坂 三郎さんは、まだ予定表をつないでいません/).waitFor(); await pick.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/web.png` }); eq(errors, [], '画面の例外');
  } finally { await p.screenshot({ path: `${OUT}/last.png` }).catch(() => null); await b.close(); await svc(`/sites?id=eq.${web}`, { method: 'DELETE' }).catch(() => null); }
});
await svc(`/sites?id=eq.${SITE}`, { method: 'DELETE' }).catch(() => null); await bot({ reset: true });
console.log(`\n${ok} OK／${bad.length} NG${bad.length ? `：\n  ${bad.join('\n  ')}` : ''}`);
process.exit(bad.length ? 1 : 0);
