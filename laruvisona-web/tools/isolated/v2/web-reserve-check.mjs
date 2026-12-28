#!/usr/bin/env node
/*
  お客さまの予約のページ（/hp/<slug>/reserve）：1 週間の空きを見て、選ぶ → 予約する → 変える → 取り消す。2026-12-28
    isolated-v2.sh api-start（LARUHP_V2_FAKE_RESEND=1）のあと：node tools/isolated/v2/web-reserve-check.mjs --state <v2 の置き場所>
  ○△×とお休み・空いている日から始まる・週を動かす・日付で飛ぶ・担当者・埋まったら読み直す・一人のお店・スマホ・英語
*/
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'reserve'); fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), NAME = '結い庵（予約の確かめ）';
async function svc(p, init = {}) {
  const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
}
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png`, fullPage: true }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, m) => is(JSON.stringify(a) === JSON.stringify(b), `${m}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const day = (n) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10), dow = (n) => new Date(`${day(n)}T00:00:00Z`).getUTCDay(), at = (n, hm) => new Date(`${day(n)}T${hm}:00+09:00`).toISOString();

const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1200, height: 1000 }, locale: 'ja-JP' }), p = await ctx.newPage(); p.setDefaultTimeout(20000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1000);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const H = { 'Content-Type': 'application/json', 'X-LARU-CID': 'cmp_test' };
const api = (url, method, body) => p.evaluate(async ([url, method, body, H]) => { const r = await fetch(url, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; }, [url, method, body, H]);
for (const x of (await api('/api/sites', 'GET')).json.sites) if (x.name === NAME) await api(`/api/sites/${x.id}`, 'DELETE');
const design = { ink: '#33292c', bg: '#faf8f7', accent: '#8a4a5e', onAccent: '#ffffff', surface: '#efe9e7', line: '#ddd3d0', bodyScale: 1, bodyLeading: 2, bodyTracking: 0.02, headingScale: 1, headingTracking: 0.05, headingWeight: 500, space: 'roomy', radius: 6, buttonShape: 'soft', readWidth: 38, photoRatio: '4:3', titleRule: 'none' };
const made = (await api('/api/sites', 'POST', { name: NAME, industry: 'beauty', blocks_json: { v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', blocks: [{ id: 'h1', type: 'hero', data: { heading: '結い庵', subheading: '席が二つの美容室です。' } }, { id: 'k1', type: 'booking', data: { mode: 'schedule', heading: 'ご予約', buttonColor: '#8a4a5e', bgColor: '#efe9e7' } }] }] }, seo_json: {}, settings_json: { design, fontFamily: 'noto' } })).json.site;
const pub = (await api(`/api/sites/${made.id}/publish`, 'POST', {})).json, slug = pub.slug ?? made.slug, URL_ = `${API}/hp/${slug}/reserve`;
// 明日：10〜18 時・あさって：お休み・3 日後：10:00 と 10:30 だけ・4 日後：10:00 だけ（埋める）・5〜13 日後：10〜18 時
const weekly = Array.from({ length: 7 }, () => [{ start: 600, end: 1080 }]);
const own = weekly.map((x, d) => (d === dow(3) ? [{ start: 600, end: 690 }] : d === dow(4) ? [{ start: 600, end: 660 }] : x));
const config = { enabled: true, paymentMode: 'onsite', weekly, daysOff: [day(2)], step: 30, leadMinutes: 60, advanceDays: 30, cancelHours: 12, resources: [],
  staff: [{ id: 's1', name: '志野', weekly: own, daysOff: [] }, { id: 's2', name: '早坂', weekly: own, daysOff: [day(1)] }],
  services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 0, price: 6600, staffIds: ['s1', 's2'], resourceIds: [] }, { id: 'spa', name: '頭皮のお手入れ', duration: 30, buffer: 0, price: 3300, staffIds: ['s1'], resourceIds: [] }] };
await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: made.id, config, version: 1 }) });
const reserve = (n, hm, staffId, name = '埋める 人') => fetch(`${API}/api/hp/scheduling`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: API }, body: JSON.stringify({ siteId: made.id, action: 'reserve', name, email: 'fill@example.com', phone: '', serviceId: 'cut', staffId, startsAt: at(n, hm), configVersion: 1, clientKey: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex') }) }).then((r) => r.status);
eq([await reserve(4, '10:00', 's1'), await reserve(4, '10:00', 's2')], [200, 200], '4 日後を埋める');

const cells = () => p.locator('button[data-day]').evaluateAll((xs) => xs.map((x) => `${x.dataset.day} ${x.dataset.mark}${x.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
const settled = async () => { await p.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); await p.waitForTimeout(80); };
const times = () => p.locator('main form button').evaluateAll((xs) => xs.map((x) => x.textContent.trim()).filter((t) => /^\d+:\d\d$/.test(t)));
const time = (t) => p.locator('main form button', { hasText: new RegExp(`^${t}$`) });
const pressed = async () => (await cells()).find((x) => x.endsWith('*'))?.slice(0, 10);
await check('1 週間の空き：○△×とお休み。空いている、いちばん早い日の時間が、はじめから出ている', async () => {
  await p.goto(URL_); await settled(); const c = await cells(); eq(c.length, 7, '日の数'); eq(c.slice(1, 6).map((x) => x.replace('*', '')), [`${day(1)} ○`, `${day(2)} 休`, `${day(3)} △`, `${day(4)} ×`, `${day(5)} ○`], '印');
  is([day(0), day(1)].includes(await pressed()), `はじめの日 ${await pressed()}`); is((await times()).length > 0, '時間が出ていない'); eq(await p.locator('button[data-day]:disabled').count() >= 2, true, 'お休みと埋まった日は押せない'); await p.screenshot({ path: `${OUT}/1-week.png`, fullPage: true });
});
await check('日を押すと、すぐ時間が替わる。時間を選ぶと、右の「ご予約内容」に出る', async () => {
  let asked = 0; const on = (r) => { if (/\/api\/hp\/scheduling\?/.test(r.url())) asked++; }; p.on('request', on);
  await p.locator(`button[data-day="${day(3)}"]`).click(); eq(await times(), ['10:00', '10:30'], '3 日後の時間'); await time('10:30').click(); is((await p.locator('aside').innerText()).includes('10:30'), await p.locator('aside').innerText()); p.off('request', on); eq(asked, 0, '日を押すたびに問い合わせている');
});
await check('週を動かす・戻す・日付で飛ぶ。担当者をしぼると、その人の空きに替わる', async () => {
  await p.getByRole('button', { name: '次の週' }).click(); await p.locator(`button[data-day="${day(7)}"]`).waitFor(); await settled(); eq((await cells())[0].slice(0, 10), day(7), '次の週のはじめ'); is(await pressed(), '空いている日が選ばれる'); eq(await p.locator('aside').innerText().then((t) => t.includes('空き時間を選んでください')), true, '選んだ時間は外れる');
  await p.getByRole('button', { name: '前の週' }).click(); await p.locator(`button[data-day="${day(0)}"]`).waitFor(); await settled(); is(await p.getByRole('button', { name: '前の週' }).isDisabled(), '今週より前へは動かない');
  await p.locator('input[type=date]').fill(day(16)); await p.locator(`button[data-day="${day(16)}"]`).waitFor(); await settled(); eq(await pressed(), day(16), '飛んだ日'); eq((await cells())[0].slice(0, 10), day(14), 'その週');
  await p.locator('input[type=date]').fill(day(1)); await p.locator(`button[data-day="${day(1)}"]`).waitFor(); await settled(); await p.locator('main select').selectOption('s2'); await p.waitForTimeout(100); await settled(); is((await cells())[1].startsWith(`${day(1)} 休`), `早坂さんのお休み：${(await cells())[1]}`); await p.locator('main select').selectOption(''); await p.waitForTimeout(100); await settled();
});
await check('同じ時間を、ほかの人が先に取ったとき：わけが出て、その時間は消える。入れた名前は残る', async () => {
  await p.locator(`button[data-day="${day(3)}"]`).click(); await time('10:00').click(); await p.locator('main input[autocomplete=name]').fill('山田 花子'); await p.locator('main input[type=email]').fill('hanako@example.com');
  eq([await reserve(3, '10:00', 's1', '先の人'), await reserve(3, '10:00', 's2', '先の人')], [200, 200], '先に取る'); await p.getByRole('button', { name: 'この内容で予約を確定' }).click(); await p.locator('main [role=alert]', { hasText: '埋まりました' }).waitFor(); await settled(); is(!(await times()).includes('10:00'), `消えていない：${await times()}`); eq(await p.locator('main input[autocomplete=name]').inputValue(), '山田 花子', '名前'); await p.screenshot({ path: `${OUT}/2-taken.png`, fullPage: true });
});
await check('予約する → 変える → 取り消す', async () => {
  await p.locator(`button[data-day="${day(5)}"]`).click(); await time('14:00').click(); await p.getByRole('button', { name: 'この内容で予約を確定' }).click(); await p.getByText('ご予約が確定しています').waitFor(); await p.screenshot({ path: `${OUT}/3-done.png`, fullPage: true });
  await p.getByRole('button', { name: '日時を変更する' }).click(); await settled(); eq(await pressed(), day(5), 'いまの予約の日から始まる'); is((await times()).includes('14:00'), '自分の時間は、空いている'); await time('15:30').click(); await p.getByRole('button', { name: 'この日時に変更する' }).click(); await p.getByText(/15:30/).first().waitFor();
  await p.getByRole('button', { name: 'キャンセルする' }).click(); await p.getByRole('button', { name: 'キャンセルする' }).click(); await p.getByText('キャンセルしました').waitFor();
});
await check('担当者が一人のメニュー・一人のお店では、担当者の欄を出さない', async () => {
  await p.goto('about:blank'); await p.goto(URL_); await settled(); await p.locator('button', { hasText: '頭皮のお手入れ' }).click(); await p.waitForTimeout(150); await settled(); eq(await p.locator('main select').count(), 0, '担当者の欄'); is((await p.locator('main h2').allInnerTexts()).includes('2. 日時'), '見出し');
});
await check('スマホ：はみ出さない。押す所の大きさ', async () => {
  const q = await (await b.newContext({ viewport: { width: 360, height: 760 }, locale: 'ja-JP', isMobile: true, hasTouch: true })).newPage(); await q.goto(URL_); await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); is(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'はみ出し');
  const box = await q.locator('button[data-day]').first().boundingBox(); is(box.width >= 36 && box.height >= 60, JSON.stringify(box)); await q.screenshot({ path: `${OUT}/4-phone.png`, fullPage: true });
  // 埋まっていたとき：わけは、押したボタンのそばに出る（上に出ても、スマホでは見えない）。「時間を選び直す」で、空きの所へ
  await q.locator(`button[data-day="${day(6)}"]`).click(); await q.locator('main form button', { hasText: /^11:00$/ }).click(); await q.locator('main input[autocomplete=name]').fill('山田 花子'); await q.locator('main input[type=email]').fill('hanako@example.com'); eq([await reserve(6, '11:00', 's1'), await reserve(6, '11:00', 's2')], [200, 200], '先に取る');
  await q.getByRole('button', { name: 'この内容で予約を確定' }).click(); const told = q.locator('main [role=alert]', { hasText: '埋まりました' }); await told.waitFor(); const seen = async (l) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }); is(await seen(told), 'わけが、画面の外に出ている'); await q.screenshot({ path: `${OUT}/5-phone-taken.png` });
  await q.getByRole('button', { name: '時間を選び直す' }).click(); await q.waitForTimeout(900); is(await seen(q.locator(`button[data-day="${day(6)}"]`)), '空きの所へ動かない'); await q.close();
});
await check('空きがまったく無い週から始まるときは、次に空いている週へ進む。自分で動かした週では、動かさない', async () => {
  const off = Array.from({ length: 9 }, (_, i) => day(i)); await svc(`/hp_booking_calendars?site_id=eq.${made.id}`, { method: 'PATCH', body: JSON.stringify({ config: { ...config, daysOff: off }, version: 2 }) });
  await p.goto('about:blank'); await p.goto(URL_); await p.locator(`button[data-day="${day(7)}"]`).waitFor(); await settled(); eq([(await cells())[0].slice(0, 10), await pressed()], [day(7), day(9)], '進んだ週');
  await p.getByRole('button', { name: '前の週' }).click(); await p.getByText('この週の空き枠はありません。').waitFor(); await p.getByRole('button', { name: /次に空いている日/ }).click(); await settled(); eq(await pressed(), day(9), 'ボタンで進む');
});
await check('画面のエラーが出ていない。片付け', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); await p.goto(`${API}/laruHP/dashboard`); await api(`/api/sites/${made.id}`, 'DELETE'); });
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
