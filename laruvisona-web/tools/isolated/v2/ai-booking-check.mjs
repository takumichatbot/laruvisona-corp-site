#!/usr/bin/env node
// 隔離環境 v2：AI の電話とチャットからの、お店の予約（larubot への文書 034 の 3 章の口）を、本物の DB で通す。2026-12-28
//   isolated-v2.sh api-start（LARUHP_V2_FAKE_RESEND=1）のあと：node tools/isolated/v2/ai-booking-check.mjs --state <v2 の置き場所>
// 確かめること：名乗り（人の札・知らせ・違う会社は通さない）・受けているか・空き・入れる・同じ ref は 1 つ・同時に来ても 1 つ・埋まったら近い空き・
//   お店とお客さまへのメール・さがす・変える・取り消す・自動の確認の電話は知らせない・期限・前払い・非公開・管理画面とアプリに「AI の電話が受けました」・DB の段 20 の列が無くても動く
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mintSecurityEvent, mintServiceToken, mintToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), PORT = Number(new URL(opt('larubot', 'http://127.0.0.1:9810')).port), MAIL = 'http://127.0.0.1:9850';
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_ai_${RUN}`, OTHER = `cmp_aj_${RUN}`;
let ok = 0; const bad = [];
const check = async (name, fn) => { try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { bad.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 700)}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
const until = async (fn, w, ms = 25_000) => { const end = Date.now() + ms; let v; for (;;) { v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${w}：まだ来ません`); await new Promise((r) => setTimeout(r, 400)); } };
/** larubot として呼ぶ */
async function call(p, { method = 'GET', body, cid = CO, token } = {}) {
  const res = await fetch(`${API}/api/laru/v1/companies/${cid}/booking${p}`, { method, headers: { Authorization: `Bearer ${token ?? mintServiceToken(STATE, { cid, port: PORT })}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* 下で分かる */ } return { status: res.status, json };
}
/** お店の人として呼ぶ */
const shop = async (p) => { const r = await fetch(`${API}${p}`, { headers: { Authorization: `Bearer ${mintToken(STATE, { lbUid: 731, email: 'u731@example.com', cid: CO, perm: 'admin', port: PORT })}`, 'X-LARUHP-Client': 'app; screens=7' } }); return r.json(); };
const mails = async () => (await (await fetch(`${MAIL}/__test`)).json()).mails;

const week = Array.from({ length: 7 }, () => [{ start: 600, end: 1080 }]);
const config = { enabled: true, paymentMode: 'onsite', cancelNote: '当日の取り消しは、料金の全額をいただきます。', afterCancel: 'fee', weekly: week, daysOff: [], step: 30, leadMinutes: 120, advanceDays: 60, cancelHours: 24, resources: [],
  staff: [{ id: 's1', name: '佐藤', kana: 'さとう', weekly: week, daysOff: [] }, { id: 's2', name: '鈴木', weekly: week, daysOff: [] }],
  services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 0, price: 5500, staffIds: ['s1', 's2'], resourceIds: [] }, { id: 'spa', name: '頭皮のお手入れ', duration: 30, buffer: 0, price: 3300, staffIds: ['s1'], resourceIds: [] }] };
const jst = (days, hm) => `${new Date(Date.now() + 9 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)}T${hm}:00+09:00`, day = (n) => jst(n, '00:00').slice(0, 10);
const ask = (o = {}) => ({ ref: `call:${crypto.randomUUID()}`, service: 'cut', start: jst(3, '11:00'), staff: 's1', name: '山田 花子', phone: '090-1111-2222', email: null, via: 'call', ...o });

await fetch(`${MAIL}/__test`, { method: 'DELETE' });
await svc('/profiles?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ id: crypto.randomUUID(), email: `owner-${RUN}@example.com` }) }).catch(() => null);
const SITE = crypto.randomUUID();

await check('名乗り：札なし・人の札・知らせ・違う会社・違う宛先・期限切れ・scope が無い札は通さない', async () => {
  const T = (o) => mintServiceToken(STATE, { cid: CO, port: PORT, ...o }), st = async (token, cid = CO) => { const r = await call('', { token, cid }); return [r.status, r.json?.code]; };
  eq(await st('x'), [401, 'invalid_token'], '形'); eq(await st(mintToken(STATE, { lbUid: 731, cid: CO, perm: 'admin', port: PORT, aud: API, extra: { scope: 'hp.booking' } })), [401, 'invalid_token'], '人の札'); eq(await st(mintSecurityEvent(STATE, { type: 'x', port: PORT, aud: API })), [401, 'invalid_token'], '知らせ');
  eq(await st(T({ cid: OTHER })), [403, 'company_mismatch'], '違う会社'); eq(await st(T({ aud: 'https://evil.example' })), [401, 'invalid_audience'], '宛先'); eq(await st(T({ iatOffset: -900 })), [401, 'token_expired'], '期限'); eq(await st(T({ ttl: 86400 })), [401, 'invalid_token'], '長すぎる札'); eq(await st(T({ scope: 'openid' })), [403, 'insufficient_scope'], 'scope');
});
await check('用意していない会社：not_set。入れようとしても 404', async () => { eq((await call('')).json, { state: 'not_set' }, '様子'); const r = await call('/appointments', { method: 'POST', body: ask() }); eq([r.status, r.json.code], [404, 'not_set'], '入れる'); eq((await call('/appointments?phone=09011112222')).json, { items: [] }, 'さがす'); });
await svc('/sites', { method: 'POST', body: JSON.stringify({ id: SITE, company_public_id: CO, name: '結い庵', slug: `yuian-${RUN}`, published: true, blocks_json: [], settings_json: { notifyEmail: `owner-${RUN}@example.com` } }) });
await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: SITE, config, version: 1 }) });
await check('受けているか：メニュー・担当者・決まり。読み込みの速さ', async () => {
  const at = Date.now(), r = await call(''); eq([r.status, r.json.state, r.json.site_id, r.json.name], [200, 'ok', SITE, '結い庵'], '様子'); eq([r.json.staff, r.json.after_cancel, r.json.cancel_note], [[{ id: 's1', name: '佐藤', kana: 'さとう' }, { id: 's2', name: '鈴木' }], 'fee', '当日の取り消しは、料金の全額をいただきます。'], '読みと、取り消しの決まり'); eq(r.json.services[1], { id: 'spa', name: '頭皮のお手入れ', minutes: 30, price: 3300, staff: ['s1'] }, 'メニュー'); eq([r.json.lead_minutes, r.json.advance_days, r.json.cancel_hours], [120, 60, 24], '決まり'); console.log(`   （${Date.now() - at} ミリ秒）`);
});
await check('空いている時間：日ごと・担当者をしぼる・過ぎた日・14 日まで', async () => {
  const r = await call(`/slots?service=cut&from=${day(3)}&days=2&staff=s1`); eq(r.json.slots.length, 30, '2 日分'); eq([r.json.slots[0].start, r.json.slots[0].end, r.json.next_open_day], [jst(3, '10:00'), jst(3, '11:00'), null], '最初の枠');
  const past = await call(`/slots?service=cut&from=${day(-5)}&days=2`); eq(past.json.slots, [], '過ぎた日'); assert(past.json.next_open_day, '次に空いている日'); const no = await call('/slots?service=cut&days=30'); eq([no.status, no.json.field], [400, 'days'], '日数'); eq((await call('/slots?service=nai')).json.field, 'service', 'メニュー');
});
let first;
await check('入れる：予約になる。同じ ref は 1 つ・違う中身なら断る', async () => {
  const b = ask({ email: 'hanako@example.com' }), r = await call('/appointments', { method: 'POST', body: b }); eq([r.status, r.json.status, r.json.service.name, r.json.staff.name, r.json.start, r.json.via, r.json.replayed], [201, 'booked', 'カット', '佐藤', b.start, 'call', false], '答え'); first = r.json;
  const again = await call('/appointments', { method: 'POST', body: { ...b, phone: '09011112222' } }); eq([again.status, again.json.id, again.json.replayed], [200, first.id, true], '送り直し'); const other = await call('/appointments', { method: 'POST', body: { ...b, name: '別の人' } }); eq([other.status, other.json.code], [409, 'ref_used'], '違う中身');
  eq((await svc(`/hp_appointments?site_id=eq.${SITE}&select=id,via`)), [{ id: first.id, via: 'call' }], '表には 1 件');
});
await check('メール：お店へ「AI の電話で」・お客さまへ確認（リンクつき）', async () => {
  const list = await until(async () => { const m = await mails(); return m.length >= 2 ? m : null; }, 'メール'); const to = (a) => list.find((m) => [m.to].flat().includes(a)), own = to(`owner-${RUN}@example.com`), cus = to('hanako@example.com');
  assert(own && /AI の電話で、新しい予約が入りました。/.test(own.text) && /受けた所/.test(own.text) && /090-1111-2222/.test(own.text), `お店：${own?.text?.slice(0, 200)}`); assert(cus && /ご予約が決まりました/.test(cus.text) && /reserve#booking=/.test(cus.text) && !/AI の電話/.test(cus.text), `お客さま：${cus?.text?.slice(0, 200)}`);
});
await check('埋まっていたら：近い空きを 3 つ。担当者を決めなければ、空いている人に入る', async () => {
  const r = await call('/appointments', { method: 'POST', body: ask({ name: '鈴木 一郎', phone: '08033334444' }) }); eq([r.status, r.json.code], [409, 'taken'], '埋まり'); eq(r.json.slots.map((s) => s.start.slice(11, 16)), ['10:00', '12:00', '12:30'], '近い空き');
  const any = await call('/appointments', { method: 'POST', body: ask({ name: '鈴木 一郎', phone: '08033334444', staff: null, via: 'chat' }) }); eq([any.status, any.json.staff.name, any.json.via], [201, '鈴木', 'chat'], '空いている人');
});
await check('同時に来ても：同じ ref は 1 つ・同じ時間は 1 組', async () => {
  const b = ask({ start: jst(4, '15:00'), staff: 's1' }), five = await Promise.all(Array.from({ length: 5 }, () => call('/appointments', { method: 'POST', body: b }))); eq(new Set(five.map((r) => r.json.id)).size, 1, `同じ ref（${five.map((r) => r.status)}）`); eq(five.filter((r) => r.status === 201).length, 1, '新しく入ったのは 1 回');
  const race = await Promise.all(Array.from({ length: 5 }, () => call('/appointments', { method: 'POST', body: ask({ start: jst(4, '16:30'), staff: 's1' }) }))); eq(race.filter((r) => r.status === 201).length, 1, `同じ時間（${race.map((r) => r.status)}）`); assert(race.filter((r) => r.status === 409).every((r) => r.json.code === 'taken'), '残りは taken');
});
await check('さがす：電話番号の書き方が違っても見つかる・期間', async () => {
  const r = await call(`/appointments?phone=${encodeURIComponent('+81 90 1111 2222')}`); assert(r.json.items.some((x) => x.id === first.id) && r.json.items.every((x) => x.phone.replace(/\D/g, '') === '09011112222'), JSON.stringify(r.json).slice(0, 300)); eq((await call('/appointments?phone=07099998888')).json.items, [], '知らない番号');
  const d = await call(`/appointments?from=${day(3)}&to=${day(3)}`); eq(d.json.items.map((x) => x.name), ['山田 花子', '鈴木 一郎'], 'その日');
});
await check('変える：同じ担当者のまま・埋まっていたら近い空き・"any" なら空いている人。取り消す：二度目も同じ答え', async () => {
  const m = await call(`/appointments/${first.id}`, { method: 'PATCH', body: { start: jst(5, '13:00') } }); eq([m.status, m.json.start, m.json.staff.name], [200, jst(5, '13:00'), '佐藤'], '変えた');
  await call('/appointments', { method: 'POST', body: ask({ start: jst(6, '13:00'), staff: 's1', phone: '07011112222' }) }); const t = await call(`/appointments/${first.id}`, { method: 'PATCH', body: { start: jst(6, '13:00') } }); eq([t.status, t.json.code, t.json.slots.length], [409, 'taken', 3], '埋まり');
  const a = await call(`/appointments/${first.id}`, { method: 'PATCH', body: { start: jst(6, '13:00'), staff: 'any' } }); eq([a.status, a.json.staff.name], [200, '鈴木'], '空いている人'); await until(async () => (await mails()).some((x) => /予約の日時変更/.test(x.subject)), '変更のメール');
  const c = await call(`/appointments/${first.id}`, { method: 'PATCH', body: { cancel: true } }); eq([c.status, c.json.status], [200, 'canceled'], '取り消し'); eq((await call(`/appointments/${first.id}`, { method: 'PATCH', body: { cancel: true } })).json.status, 'canceled', '二度目'); eq((await call(`/appointments/${first.id}`, { method: 'PATCH', body: { start: jst(7, '13:00') } })).json.code, 'canceled', '取り消したあと');
  eq((await call(`/appointments/${crypto.randomUUID()}`, { method: 'PATCH', body: { cancel: true } })).status, 404, '知らない番号');
});
await check('期限のあと・営業時間の外・早すぎる時間は、受けない', async () => {
  const soon = await svc('/hp_appointments?select=id', { method: 'POST', body: JSON.stringify({ site_id: SITE, client_key: crypto.randomUUID(), request_hash: 'a'.repeat(64), token_hash: 'b'.repeat(64), service_id: 'cut', service_name: 'カット', staff_id: 's2', staff_name: '鈴木', starts_at: new Date(Date.now() + 5 * 3_600_000).toISOString(), ends_at: new Date(Date.now() + 6 * 3_600_000).toISOString(), occupied_until: new Date(Date.now() + 6 * 3_600_000).toISOString(), price: 5500, name: 'もうすぐ', email: '', phone: '09000001111' }) });
  eq((await call(`/appointments/${soon[0].id}`, { method: 'PATCH', body: { cancel: true } })).json.code, 'closed', '期限'); for (const start of [jst(3, '05:00'), jst(0, '00:30'), jst(90, '11:00')]) eq((await call('/appointments', { method: 'POST', body: ask({ start }) })).json.code, 'taken', start);
});
await check('管理画面とアプリ：「AI の電話が受けました」', async () => {
  const d = await shop(`/api/sites/${SITE}/schedule?day=${day(4)}`); eq(d.appointments.map((a) => a.via), ['call', 'call'], '管理の口'); const s = JSON.stringify(await shop(`/api/app/screens/hp.booking?site=${SITE}&date=${day(4)}`)); assert(/AI の電話が受けました/.test(s), s.slice(0, 300)); const one = JSON.stringify(await shop(`/api/app/screens/hp.appointment?site=${SITE}&id=${d.appointments[0].id}`)); assert(/受けた所/.test(one), one.slice(0, 300));
});
await check('空きの無い日の理由：お休み・締め切り・満席・まだ先', async () => {
  // 3 日先を休みにし、4 日先の担当者 1 人のメニュー（30 分・18:00 まで）を、まるごと埋める
  await svc(`/hp_booking_calendars?site_id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ config: { ...config, daysOff: [day(12)] }, version: 1 }) });
  const full = await svc('/hp_appointments?select=id', { method: 'POST', body: JSON.stringify({ site_id: SITE, client_key: crypto.randomUUID(), request_hash: 'c'.repeat(64), token_hash: 'd'.repeat(64), service_id: 'laru-block', service_name: '受け付けない時間', staff_id: 's1', staff_name: '佐藤', starts_at: jst(13, '00:00'), ends_at: jst(13, '23:59'), occupied_until: jst(13, '23:59'), price: 0, name: '', email: '', status: 'expired' }) });
  await svc('/hp_booking_allocations', { method: 'POST', body: JSON.stringify({ site_id: SITE, appointment_id: full[0].id, kind: 'staff', unit_id: 's1', span: `[${jst(13, '00:00')},${jst(13, '23:59')})` }) });
  const r = await call(`/slots?service=spa&from=${day(11)}&days=4`); eq(r.json.days, [{ date: day(12), why: 'closed' }, { date: day(13), why: 'full' }], '理由'); assert(r.json.slots.some((x) => x.start.startsWith(day(11))) && r.json.slots.some((x) => x.start.startsWith(day(14))), 'ほかの日は空いている');
  const far = await call(`/slots?service=cut&from=${day(60)}&days=3`); eq(far.json.days, [{ date: day(61), why: 'too_far' }, { date: day(62), why: 'too_far' }], '60 日より先'); await svc(`/hp_booking_calendars?site_id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ config, version: 1 }) });
});
await check('番号（ref）と電話番号で、URL に入れずにさがす（POST search）。答えは、入れたときと同じ形', async () => {
  const b = ask({ start: jst(9, '11:00') }), made = await call('/appointments', { method: 'POST', body: b }), same = ({ replayed, ...x }) => x, r = await call('/appointments/search', { method: 'POST', body: { ref: b.ref } }); eq(r.json.items, [same(made.json)], '番号で'); eq([r.json.items[0].ref, r.json.items[0].status], [b.ref, 'booked'], '番号');
  const p = await call('/appointments/search', { method: 'POST', body: { phone: '+81 90-1111-2222' } }); assert(p.json.items.some((x) => JSON.stringify(x) === JSON.stringify(same(made.json))), '電話番号で'); eq((await call('/appointments/search', { method: 'POST', body: { ref: 'call:nai' } })).json, { items: [] }, '知らない番号'); const none = await call('/appointments/search', { method: 'POST', body: {} }); eq([none.status, none.json.code], [400, 'invalid'], '空');
  // 短い URL：60 字まで。押すと、お客さまの確認のページへ（鍵つき）
  const url = made.json.manage_url; assert(url && url.replace(/^https?:\/\/[^/]+/, 'https://laruvisona.jp').length <= 60, url); const hop = await fetch(`${API}${new URL(url).pathname}`, { redirect: 'manual' }); eq(hop.status, 302, '移る'); const to = hop.headers.get('location'); assert(to.includes(`/reserve#booking=${made.json.id}&key=`) && /noindex/.test(hop.headers.get('x-robots-tag')) && hop.headers.get('cache-control') === 'no-store', to);
  const key = new URLSearchParams(new URL(to).hash.slice(1)).get('key'), seen = await fetch(`${API}/api/hp/scheduling`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ siteId: SITE, action: 'lookup', id: made.json.id }) }); eq((await seen.json()).appointment?.id, made.json.id, '鍵で、その予約が開く'); eq((await fetch(`${API}/y/${'A'.repeat(34)}`, { redirect: 'manual' })).status, 404, 'でたらめな文字');
  assert(made.json.open_url.endsWith(`/laruHP/booking/schedule?siteId=${SITE}&date=${day(9)}&id=${made.json.id}`), made.json.open_url);
});
await check('仮のお名前：お店への知らせは待つ。お名前とご用件が入ったら、すぐ出る。あとからメールを伺ったら、お客さまへ確認', async () => {
  await fetch(`${MAIL}/__test`, { method: 'DELETE' }); const r = await call('/appointments', { method: 'POST', body: ask({ start: jst(9, '14:00'), name: 'お電話のお客様', phone: '07055556666' }) }); eq(r.status, 201, '入れる'); await new Promise((x) => setTimeout(x, 2500)); eq((await mails()).length, 0, 'まだ知らせない');
  const p = await call(`/appointments/${r.json.id}`, { method: 'PATCH', body: { name: '高橋 三郎', answers: { ご用件: '結婚式の前のお手入れ' } } }); eq([p.status, p.json.name, p.json.start], [200, '高橋 三郎', r.json.start], '直した'); const own = await until(async () => (await mails()).find((m) => [m.to].flat().includes(`owner-${RUN}@example.com`)), 'お店への知らせ'); assert(/高橋 三郎 様/.test(own.text) && /結婚式の前のお手入れ/.test(own.text) && !/お電話のお客様/.test(own.text + own.subject), own.text.slice(0, 300));
  await call(`/appointments/${r.json.id}`, { method: 'PATCH', body: { email: 'saburo@example.com' } }); const cus = await until(async () => (await mails()).find((m) => [m.to].flat().includes('saburo@example.com')), 'お客さまへの確認'); assert(/料金の全額をいただきます/.test(cus.text), '取り消しの決まり'); eq((await mails()).filter((m) => [m.to].flat().includes(`owner-${RUN}@example.com`)).length, 1, 'お店へは 1 通だけ');
  const d = await shop(`/api/sites/${SITE}/schedule?day=${day(9)}`); eq(d.appointments.find((a) => a.id === r.json.id).answers, [{ label: 'ご用件', value: '結婚式の前のお手入れ' }], '管理画面に、伺ったこと'); assert(JSON.stringify(await shop(`/api/app/screens/hp.appointment?site=${SITE}&id=${r.json.id}`)).includes('結婚式の前のお手入れ'), 'アプリの 1 件');
});
await check('自動の確認の電話（ref が check: で始まる）：入れる・取り消すは、いつもどおり。お店にもお客さまにも、1 通も知らせない。ふつうの予約は、いままでどおり知らせる', async () => {
  await fetch(`${MAIL}/__test`, { method: 'DELETE' }); const ref = `check:call:${crypto.randomUUID()}`, r = await call('/appointments', { method: 'POST', body: ask({ ref, start: jst(10, '11:00'), name: 'ヤマダ', phone: '05000000000' }) }); eq([r.status, r.json.status, r.json.ref], [201, 'booked', ref], '入れる');
  const c = await call(`/appointments/${r.json.id}`, { method: 'PATCH', body: { cancel: true } }); eq([c.status, c.json.status], [200, 'canceled'], '取り消す');
  const rows = await until(async () => { const e = await svc(`/hp_booking_events?appointment_id=eq.${r.json.id}&select=revision,action,notified,owner_notified,customer_notified&order=revision`); return e.length === 2 && e.every((x) => x.notified) ? e : null; }, '済みの印'); eq(rows.map((x) => x.action), ['created', 'cancel'], '2 つの控え');
  await new Promise((x) => setTimeout(x, 1500)); eq((await mails()).length, 0, 'メール'); eq((await call(`/slots?service=cut&from=${day(10)}&days=1&staff=s1`)).json.slots.some((x) => x.start === jst(10, '11:00')), true, 'その時間は、また空く');
  const n = await call('/appointments', { method: 'POST', body: ask({ start: jst(10, '11:00') }) }); eq(n.status, 201, 'ふつうの予約'); await until(async () => (await mails()).some((m) => [m.to].flat().includes(`owner-${RUN}@example.com`)), 'お店への知らせ');
});
await check('期限のあとの取り消し：料金がかかる店は、承知のうえ（late）なら受ける。文は、そのまま読み上げられる', async () => {
  const at = new Date(Math.ceil((Date.now() + 5 * 3_600_000) / 60_000) * 60_000), soon = await svc('/hp_appointments?select=id', { method: 'POST', body: JSON.stringify({ site_id: SITE, client_key: crypto.randomUUID(), request_hash: 'e'.repeat(64), token_hash: 'f'.repeat(64), service_id: 'spa', service_name: '頭皮のお手入れ', staff_id: 's2', staff_name: '鈴木', starts_at: at.toISOString(), ends_at: new Date(at.getTime() + 1_800_000).toISOString(), occupied_until: new Date(at.getTime() + 1_800_000).toISOString(), price: 3300, name: '伊藤', email: '', phone: '07077778888' }) });
  const no = await call(`/appointments/${soon[0].id}`, { method: 'PATCH', body: { cancel: true } }); eq([no.status, no.json.code, no.json.after_cancel, no.json.message], [409, 'closed', 'fee', '変更と取り消しは、開始の 24 時間前までです。それより後の取り消しには、料金がかかります。当日の取り消しは、料金の全額をいただきます。'], '断り');
  const yes = await call(`/appointments/${soon[0].id}`, { method: 'PATCH', body: { cancel: true, late: true } }); eq([yes.status, yes.json.status], [200, 'canceled'], '承知のうえ'); await until(async () => (await mails()).some((m) => /期限（開始の 24 時間前）を過ぎてからです/.test(m.text)), 'お店への知らせ');
});
await check('前払いのお店は、予約のページの URL を返す・非公開と休みは off', async () => {
  await svc(`/hp_booking_calendars?site_id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ config: { ...config, paymentMode: 'prepay' }, version: 2 }) }); const r = await call('/appointments', { method: 'POST', body: ask({ start: jst(8, '11:00') }) }); eq([r.status, r.json.code], [409, 'prepay'], '前払い'); assert(/reserve/.test(r.json.url), r.json.url); assert((await call('')).json.services[0].prepay, '印');
  await svc(`/hp_booking_calendars?site_id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ config: { ...config, enabled: false }, version: 3 }) }); eq((await call('')).json.state, 'off', '休み'); eq((await call('/appointments', { method: 'POST', body: ask({ start: jst(8, '11:00') }) })).json.code, 'off', '休みに入れる');
  await svc(`/hp_booking_calendars?site_id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ config, version: 4 }) }); await svc(`/sites?id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ published: false }) }); eq((await call('')).json.state, 'off', '非公開'); eq((await call(`/slots?service=cut&from=${day(8)}`)).json, { slots: [], days: [], next_open_day: null }, '非公開の空き');
});
await svc(`/sites?id=eq.${SITE}`, { method: 'DELETE' });
console.log(`\n${ok} OK／${bad.length} NG${bad.length ? `\n  ${bad.join('\n  ')}` : ''}`); process.exit(bad.length ? 1 : 0);
