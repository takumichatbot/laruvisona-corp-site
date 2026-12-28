#!/usr/bin/env node
// 隔離環境 v2：予約の人数・席の数・聞くことと、ホームページを公開しない会社の予約のページを、本物の DB と画面で通す。2026-12-28
//   isolated-v2.sh api-start（LARUHP_V2_FAKE_RESEND=1）のあと：node tools/isolated/v2/seats-check.mjs --state <v2 の置き場所>
// 確かめること：サイトの無い会社が「予約だけ使う」で始める・受け方を選ぶ・契約が無ければ出せない・出したら予約のページだけが開く（トップは予約のページへ・独自ドメインも）・
//   人数と席・聞くこと・満席・同時に来たとき・人数を変える・お店の人が入れる・AI の電話の口・定員・組の数・お店全体の休み・ホームページを公開したら印が外れる・契約が終わったら閉じて知らせる
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mintServiceToken, mintToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), BOT = opt('larubot', 'http://127.0.0.1:9810'), PORT = Number(new URL(BOT).port), MAIL = 'http://127.0.0.1:9850';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'seats'); fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), ADMIN = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
const RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_st_${RUN}`, UID = 74000 + crypto.randomInt(900), EMAIL = `yohaku-${RUN}@example.com`, PASS = 'Passw0rd-740';
let ok = 0; const bad = [];
const check = async (name, fn) => { try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { bad.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 700)}`); await p?.screenshot({ path: `${OUT}/ng-${bad.length}.png`, fullPage: true }).catch(() => null); } };
/** あとの検査が、これの続きのもの：だめなら、ここで終わる */
const must = async (name, fn) => { await check(name, fn); if (bad.length) { console.log('\n途中で終わりました'); process.exit(1); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(q, init = {}) {
  const res = await fetch(`${PGRST}${q}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${q} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
const until = async (fn, w, ms = 20_000) => { const end = Date.now() + ms; let v; for (;;) { v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${w}：まだ来ません`); await new Promise((r) => setTimeout(r, 300)); } };
const json = async (r) => ({ status: r.status, json: await r.json().catch(() => null) });
/** お店の人として（アプリと同じ札）・larubot として・お客さまとして */
const shop = (q, method = 'GET', body) => fetch(`${API}${q}`, { method, headers: { Authorization: `Bearer ${mintToken(STATE, { lbUid: UID, email: EMAIL, cid: CO, perm: 'admin', port: PORT })}`, 'X-LARUHP-Client': 'app; screens=7', 'X-LARU-CID': CO, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(json);
const ai = (q, method = 'GET', body) => fetch(`${API}/api/laru/v1/companies/${CO}/booking${q}`, { method, headers: { Authorization: `Bearer ${mintServiceToken(STATE, { cid: CO, port: PORT })}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(json);
let ip = 10; const pub = (q, body, key) => fetch(`${API}/api/hp/scheduling${q}`, { method: body ? 'POST' : 'GET', headers: { 'x-forwarded-for': `198.51.100.${ip++ % 250}`, ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { 'content-type': 'application/json', origin: API } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(json);
/** 独自ドメインの Host で開く（fetch は Host を変えられない） */
const byHost = (host, q) => new Promise((done, fail) => { const u = new URL(API); http.get({ host: u.hostname, port: u.port, path: q, headers: { host } }, (r) => { let t = ''; r.on('data', (x) => { t += x; }); r.on('end', () => done({ status: r.statusCode, location: r.headers.location ?? null, text: t })); }).on('error', fail); });
const day = (n) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10), at = (n, hm) => `${day(n)}T${hm}:00+09:00`, hm = (v) => new Date(Date.parse(v) + 9 * 3_600_000).toISOString().slice(11, 16);
const mails = async () => (await (await fetch(`${MAIL}/__test`)).json()).mails, mailTo = (a, re) => until(async () => (await mails()).find((m) => [m.to].flat().includes(a) && re.test(m.subject + m.text)), `${a} へのメール（${re}）`);
const cron = async () => json(await fetch(`${API}/api/cron/booking-pages`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` } }));
let site = '', slug = '', version = 0;
const calendar = async () => (await svc(`/hp_booking_calendars?site_id=eq.${site}&select=version,config`))[0];
/** 設定を、お店の人の口で替える（決まりを通る） */
const put = async (change) => { const c = await calendar(), r = await shop(`/api/sites/${site}/schedule`, 'PUT', { config: { ...c.config, ...change }, version: c.version }); assert(r.status === 200, `設定 ${r.status} ${JSON.stringify(r.json)}`); version = (await calendar()).version; return r; };
const slots = async (n, service, party, extra = '') => { const r = await pub(`?siteId=${site}&from=${day(n)}&days=1&serviceId=${service}${party ? `&party=${party}` : ''}${extra}`); assert(r.status === 200, JSON.stringify(r)); return r.json.days[0].slots.map((x) => hm(x.startsAt)); };
const book = async (n, t, service, o = {}) => { const token = crypto.randomBytes(32).toString('hex'), r = await pub('', { action: 'reserve', siteId: site, clientKey: crypto.randomUUID(), token, configVersion: version, serviceId: service, staffId: '', startsAt: at(n, t), name: '席の人', email: 'seat@example.com', phone: '', ...o }); return { ...r, token }; };

await fetch(`${MAIL}/__test`, { method: 'DELETE' });
await fetch(`${BOT}/__test/member`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO, name: '喫茶 余白', lbUid: UID, email: EMAIL, password: PASS, person: '余白 店主', perm: 'admin' }) });
await fetch(`${BOT}/__test/schedules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO, items: [], max: 1 }) });
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1200, height: 1000 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(20_000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => d.accept());
const wide = async (q, name) => { for (const w of [320, 375, 440, 600, 834, 1280]) { await q.setViewportSize({ width: w, height: 900 }); await q.waitForTimeout(120); const over = await q.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); await q.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: true }); assert(over <= 0, `${name}：幅 ${w} で ${over}px はみ出す`); } await q.setViewportSize({ width: 1200, height: 1000 }); };
const login = async (next) => { await p.goto(`${API}/api/laru/auth/login?next=${encodeURIComponent(next)}`); await p.waitForTimeout(1200); if (await p.locator('input[type="password"]').count()) { await p.locator('input[name="email"], input[type="email"]').first().fill(EMAIL); await p.locator('input[type="password"]').first().fill(PASS); await p.locator('button[type="submit"]').first().click(); } await p.waitForURL((u) => u.pathname === next.split('?')[0], { timeout: 60_000 }); };

await must('サイトの無い会社：「予約だけ使う」で、お店の名前と連絡先から始める。飲食店なら、席の受け方が入っている', async () => {
  await login('/laruHP/booking/schedule'); await p.getByRole('heading', { name: '予約だけ使う' }).waitFor(); await wide(p, '1-start');
  await p.getByLabel('お店の名前（お客さまに見えます）').fill('喫茶 余白'); await p.getByLabel('業種').selectOption({ label: '飲食店・カフェ' }).catch(async () => p.getByLabel('業種').selectOption('restaurant')); await p.getByLabel(/^電話番号/).fill('03-0000-1111'); await p.getByLabel('住所').fill('東京都台東区 0-0-0');
  await p.getByRole('button', { name: '受付の設定へ進む' }).click(); await p.getByRole('heading', { name: 'どんな受け方のお店ですか' }).waitFor(); eq(await p.locator('button[aria-pressed="true"]', { hasText: '席や部屋で受ける' }).count(), 1, '選ばれている受け方');
  const [row] = await svc(`/sites?company_public_id=eq.${CO}&select=id,slug,published,industry,settings_json`); site = row.id; slug = row.slug; eq([row.published, row.industry, row.settings_json.businessInfo], [false, 'restaurant', { phone: '03-0000-1111', address: '東京都台東区 0-0-0' }], '作ったサイト'); await wide(p, '2-preset');
});
await must('順番に設定する：担当者の段は飛ぶ・席の数・人数・聞くことを入れて、保存する', async () => {
  const next = () => p.getByRole('button', { name: '次へ', exact: true }).click(); await next(); await p.getByRole('heading', { name: '席・部屋・設備' }).waitFor(); assert(!(await p.getByRole('heading', { name: '担当者', exact: true }).isVisible().catch(() => false)), '担当者の段が出ている'); await wide(p, '3-seats');
  await next(); await p.getByRole('heading', { name: 'メニュー', exact: true }).waitFor(); eq(await p.getByLabel('席・部屋の数だけ').isChecked().catch(async () => p.locator('fieldset input[type=radio]').nth(1).isChecked()), true, '受け方'); await p.getByRole('button', { name: '聞くことを追加' }).click(); await p.getByLabel('聞くこと', { exact: true }).last().fill('アレルギーはありますか'); await p.getByLabel('必ず答えてもらう').last().check();
  await p.getByRole('button', { name: '聞くことを追加' }).click(); await p.getByLabel('聞くこと', { exact: true }).last().fill('お席のご希望'); await p.getByLabel(/^選ぶ答え/).last().fill('テーブル、カウンター'); await wide(p, '4-menu');
  await next(); await p.getByLabel('オンライン予約を受け付ける').check(); await p.getByRole('button', { name: '設定を保存' }).click(); await p.getByText('予約設定を保存しました').waitFor(); await p.getByRole('button', { name: '予約のページを出す' }).waitFor(); const c = (await calendar()).config;
  eq([c.enabled, c.staff, c.resources.map((r) => [r.name, r.seats, r.count]), c.services[0].seat, c.services[0].party, c.services[0].ask], [true, [], [['2 名席', 2, 4], ['4 名席', 4, 3]], { by: 'resource' }, 4, [{ key: 'q1', label: 'アレルギーはありますか', required: true }, { key: 'q2', label: 'お席のご希望', options: ['テーブル', 'カウンター'] }]], '保存した形');
});
await must('まだ出していないあいだ：予約のページもトップも 404・AI の口は「受けていない」・一覧の文も正しい', async () => {
  eq([(await fetch(`${API}/hp/${slug}/reserve`)).status, (await fetch(`${API}/hp/${slug}`, { redirect: 'manual' })).status, (await pub(`?siteId=${site}`)).status], [404, 404, 404], '公開の入口'); eq((await ai('')).json.state !== 'ok', true, 'AI の口'); eq(await svc('/rpc/hp_takes_bookings', { method: 'POST', body: JSON.stringify({ p_site: site }) }), false, 'DB の決まり');
  await p.getByRole('button', { name: '予約一覧' }).click(); await p.getByText('お客さまが予約できるのは、「設置・共有」で、ページを公開してからです。').waitFor();
});
await must('予約のページを出す：無料だけの会社は断る。有料プランになったら出せる。ホームページは非公開のまま', async () => {
  await p.getByRole('button', { name: '設置・共有', exact: true }).click(); await p.getByRole('button', { name: '予約のページを出す' }).click(); await p.getByText(/どれかの有料プランで出せます/).waitFor(); await p.getByRole('link', { name: 'プランを見る' }).waitFor(); await wide(p, '5-share');
  // larubot で契約した会社（LARU CALL だけなど）：日程調整のリンクを、2 本以上作れる
  await fetch(`${BOT}/__test/schedules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO, items: [], max: 10 }) });
  await p.getByRole('button', { name: '予約のページを出す' }).click(); await p.getByText(/予約のページを出しました/).waitFor(); await p.getByRole('button', { name: '予約のページを閉じる' }).waitFor(); await wide(p, '6-open'); const [row] = await svc(`/sites?id=eq.${site}&select=published,settings_json,custom_domain`); eq([row.published, row.settings_json.bookingOnly], [false, true], '印'); eq(await svc('/rpc/hp_takes_bookings', { method: 'POST', body: JSON.stringify({ p_site: site }) }), true, 'DB の決まり');
});
await check('開いた入口：予約のページは出る・トップは予約のページへ・ほかのページと記事は 404・アイコンが出る・独自ドメインでも同じ', async () => {
  const top = await fetch(`${API}/hp/${slug}`, { redirect: 'manual' }); assert([307, 308].includes(top.status) && /\/reserve$/.test(top.headers.get('location') ?? ''), `トップ ${top.status} ${top.headers.get('location')}`);
  eq([(await fetch(`${API}/hp/${slug}/reserve`)).status, (await fetch(`${API}/hp/${slug}/shop`)).status, (await fetch(`${API}/hp/${slug}/menu`)).status, (await fetch(`${API}/hp/${slug}/post/${crypto.randomUUID()}`)).status, (await fetch(`${API}/hp/${slug}/site-icon.png`)).status], [200, 404, 404, 404, 200], '入口');
  const host = `yohaku-${RUN}.example`; eq((await byHost(host, '/')).status, 404, 'まだつないでいない'); await svc(`/sites?id=eq.${site}`, { method: 'PATCH', body: JSON.stringify({ custom_domain: host }) });
  const root = await byHost(host, '/'); assert([307, 308].includes(root.status) && root.location === `https://${host}/reserve`, `独自ドメインのトップ ${root.status} ${root.location}`); const page = await byHost(host, '/reserve'); assert(page.status === 200 && page.text.includes('喫茶 余白'), `独自ドメインの予約 ${page.status}`); await svc(`/sites?id=eq.${site}`, { method: 'PATCH', body: JSON.stringify({ custom_domain: null }) });
});
// 今日が何曜日でも同じに試せるように、毎日 9〜21 時にする
await put({ weekly: Array.from({ length: 7 }, () => [{ start: 540, end: 1260 }]) });
const q = await ctx.newPage(); q.setDefaultTimeout(20_000); q.on('pageerror', (e) => errors.push(e.message)); q.on('dialog', (d) => d.accept()); let mine;
await check('お客さまの画面：人数を選ぶ・聞くことに答える・下にお店の連絡先・予約が決まる。どの幅でもはみ出さない', async () => {
  version = (await calendar()).version; await q.goto(`${API}/hp/${slug}/reserve`); await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); eq(await q.locator('main select').first().inputValue(), '2', 'はじめの人数'); const foot = await q.locator('footer').innerText(); assert(/喫茶 余白/.test(foot) && /東京都台東区/.test(foot) && /03-0000-1111/.test(foot) && !/トップへ/.test(foot), foot);
  await q.locator('main select').first().selectOption('4'); await q.waitForTimeout(300); await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); await q.locator(`button[data-day="${day(2)}"]`).click(); await q.locator('main form button', { hasText: /^12:00$/ }).click(); await q.locator('main input[autocomplete=name]').fill('山田 花子'); await q.locator('main input[type=email]').fill('hanako@example.com');
  await q.getByLabel(/アレルギーはありますか/).fill('えび'); await q.getByLabel(/お席のご希望/).selectOption('カウンター'); assert((await q.locator('aside').innerText()).includes('4 名'), await q.locator('aside').innerText()); await wide(q, '7-public'); await q.getByRole('button', { name: 'この内容で予約を確定' }).click(); await q.getByText('ご予約が確定しています').waitFor(); await wide(q, '8-done'); assert(/4 名/.test(await q.locator('main').innerText()), '人数');
  [mine] = await svc(`/hp_appointments?site_id=eq.${site}&select=id,party,answers,staff_id,resource_name,revision`); eq([mine.party, mine.answers, mine.resource_name], [4, [{ label: 'アレルギーはありますか', value: 'えび' }, { label: 'お席のご希望', value: 'カウンター' }], '4 名席'], '控え');
});
await check('メール：お客さまへ人数と答え・お店へも。担当者の行は出ない', async () => { const c = await mailTo('hanako@example.com', /ご予約が決まりました/), o = await mailTo(EMAIL, /新しい予約/); for (const [m, w] of [[c, 'お客さま'], [o, 'お店']]) assert(/人数/.test(m.text) && /4 名/.test(m.text) && /えび/.test(m.text) && /お代は当日/.test(m.text) && !/無料/.test(m.text) && !/担当/.test(m.text.split('予約管理')[0]), `${w}：${m.text.slice(0, 500)}`); });
await check('お客さまが人数を変える：減らすと、小さい席に移る。自分の席は空いている扱い', async () => {
  await q.getByRole('button', { name: '日時・人数を変更する' }).click(); await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); await q.locator('main select').first().selectOption('2'); await q.waitForTimeout(300); await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); await q.locator('main form button', { hasText: /^12:00$/ }).click(); await q.getByRole('button', { name: 'この日時に変更する' }).click(); await q.getByText('ご予約が確定しています').waitFor();
  const [a] = await svc(`/hp_appointments?id=eq.${mine.id}&select=party,resource_name,revision`); eq([a.party, a.resource_name], [2, '2 名席'], '変えたあと'); mine.revision = a.revision;
});
await check('席の数だけ入る：4 名は 4 名席 3 つまで・2 名は、2 名席が埋まると 4 名席へ。埋まった時間は消えて、断る。終われば、また入る', async () => {
  const no = await book(3, '12:00', 'service-1', { party: 4, answers: {} }); eq([no.status, /アレルギーはありますか/.test(no.json.error)], [400, true], '必ず答えてもらう'); const a = { q1: 'なし' };
  for (let i = 0; i < 3; i++) eq((await book(3, '12:00', 'service-1', { party: 4, answers: a })).status, 200, `4 名 ${i + 1} 組目`); eq((await book(3, '12:00', 'service-1', { party: 3, answers: a })).status, 409, '4 組目'); assert(!(await slots(3, 'service-1', 4)).includes('12:00') && !(await slots(3, 'service-1', 3)).includes('13:30') && (await slots(3, 'service-1', 4)).includes('14:00') && (await slots(3, 'service-1', 2)).includes('12:00'), JSON.stringify([await slots(3, 'service-1', 4), await slots(3, 'service-1', 2)]));
  for (let i = 0; i < 4; i++) eq((await book(3, '12:00', 'service-1', { party: 2, answers: a })).status, 200, `2 名 ${i + 1} 組目`); eq((await book(3, '12:00', 'service-1', { party: 1, answers: a })).status, 409, 'お店が満席'); eq((await svc(`/hp_appointments?site_id=eq.${site}&starts_at=eq.${encodeURIComponent(at(3, '12:00'))}&select=resource_name`)).map((x) => x.resource_name).sort(), ['2 名席', '2 名席', '2 名席', '2 名席', '4 名席', '4 名席', '4 名席'], '席の割り当て');
  eq((await book(3, '15:00', 'service-1', { party: 5, answers: a })).status, 400, '決めた人数より多い');
});
await check('同時に来ても、席の数を超えない', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, () => book(4, '18:00', 'service-1', { party: 4, answers: { q1: 'なし' } }))); eq(all.filter((r) => r.status === 200).length, 3, `入った数（${all.map((r) => r.status)}）`); assert(all.every((r) => [200, 409].includes(r.status)), `${all.map((r) => r.status)}`);
});
await check('お店の人：電話の予約を人数つきで入れる・答えは空でもよい・人数だけを変える・満席なら断る', async () => {
  await p.goto(`${API}/laruHP/booking/schedule?siteId=${site}&date=${day(4)}`); await p.getByRole('button', { name: '予約を入れる（電話・店頭）' }).click(); await p.getByLabel('始まりの時刻').fill('12:00'); await p.getByRole('region', { name: 'お店で入れる' }).getByLabel(/^人数/).selectOption('3'); await p.getByLabel('お客さまのお名前').fill('電話の方'); await wide(p, '9-shop'); await p.getByRole('button', { name: '予約を入れる', exact: true }).click(); await p.getByText('電話の方 様の予約を入れました。').first().waitFor();
  const card = p.locator('article', { hasText: '電話の方' }); assert(/3 名/.test(await card.innerText()), await card.innerText()); await card.getByRole('button', { name: '日時・人数の変更' }).click(); const box = p.getByRole('region', { name: '予約日時を変更' }); await box.getByLabel(/^人数/).selectOption('2'); await box.getByRole('button', { name: '人数だけを変える' }).click(); await until(async () => (await svc(`/hp_appointments?site_id=eq.${site}&name=eq.${encodeURIComponent('電話の方')}&select=party,resource_name`))[0]?.party === 2, '人数'); await wide(p, '10-list');
  const full = await shop(`/api/sites/${site}/schedule`, 'POST', { action: 'create', serviceId: 'service-1', staffId: '', startsAt: at(4, '18:00'), name: '満席の方', phone: '', email: '', party: 4 }); eq([full.status, full.json.field], [409, 'time'], '満席');
});
await check('AI の電話の口：人数と聞くことが分かる・人数で空きを聞く・入れる・まだの問い・人数を変える・満席なら近い空き', async () => {
  const s = (await ai('')).json; eq([s.state, s.services[0].price_later, s.services[0].party, s.services[0].ask.map((x) => [x.key, x.label, x.required, x.options ?? null]), s.staff], ['ok', true, { max: 4 }, [['q1', 'アレルギーはありますか', true, null], ['q2', 'お席のご希望', false, ['テーブル', 'カウンター']]], []], '様子');
  const free = (await ai(`/slots?service=service-1&from=${day(4)}&days=1&party=4`)).json.slots.map((x) => x.start.slice(11, 16)); assert(!free.includes('18:00') && free.includes('12:00'), JSON.stringify(free));
  const ref = `call:${crypto.randomUUID()}`, base = { ref, service: 'service-1', start: at(5, '12:00'), staff: null, name: '電話 太郎', phone: '090-1234-5678', email: null, via: 'call', party: 3 }; const r = await ai('/appointments', 'POST', base); eq([r.status, r.json.party, r.json.answers, r.json.missing], [201, 3, undefined, ['q1']], '入れる'); eq((await ai('/appointments', 'POST', base)).status, 200, '送り直し');
  const m = await ai(`/appointments/${r.json.id}`, 'PATCH', { party: 2 }); eq([m.status, m.json.party, m.json.start], [200, 2, base.start], '人数を変える'); const f = await ai('/appointments', 'POST', { ...base, ref: `call:${crypto.randomUUID()}`, start: at(4, '18:00'), party: 4, answers: { アレルギーはありますか: 'なし' } }); eq([f.status, f.json.code, f.json.slots.length > 0], [409, 'taken', true], '満席'); assert(!/party|parties/.test(f.json.message ?? ''), f.json.message);
});
await check('教室（定員）・組の数・人数あたりの料金：合わせて定員まで・別のメニューの席には、かからない・お店全体の休みは全部にかかる', async () => {
  const c = (await calendar()).config; await put({ services: [...c.services, { id: 'yoga', name: '朝のヨガ', duration: 60, buffer: 0, price: 2200, per: 'person', staffIds: [], resourceIds: [], party: 3, seat: { by: 'people', max: 5 } }, { id: 'tour', name: '焙煎の見学', duration: 60, buffer: 0, price: 0, staffIds: [], resourceIds: [], seat: { by: 'group', max: 2 } }] });
  const a = await book(6, '10:00', 'yoga', { party: 3 }); eq([a.status, a.json.appointment?.price], [200, 6600], '3 名の料金'); eq((await book(6, '10:00', 'yoga', { party: 3 })).status, 409, '定員 5 名に、あと 2 名'); eq([(await slots(6, 'yoga', 2)).includes('10:00'), (await slots(6, 'yoga', 3)).includes('10:00')], [true, false], '残り'); eq((await book(6, '10:00', 'yoga', { party: 2 })).status, 200, 'ちょうど定員');
  eq([(await book(6, '10:00', 'tour')).status, (await book(6, '10:00', 'tour')).status, (await book(6, '10:00', 'tour')).status], [200, 200, 409], '2 組まで'); eq((await book(6, '10:00', 'service-1', { party: 4, answers: { q1: 'なし' } })).status, 200, '席のメニューは、別');
  const off = await shop(`/api/sites/${site}/schedule`, 'POST', { action: 'block', startsAt: at(6, '13:00'), endsAt: at(6, '15:00'), staffId: '', note: '貸し切り' }); eq(off.status, 200, `休み ${JSON.stringify(off.json)}`); for (const s of ['yoga', 'tour', 'service-1']) { const t = await slots(6, s, s === 'tour' ? 0 : 2); assert(!t.includes('13:00') && !t.includes('14:00') && t.includes('16:00'), `${s} ${t}`); }
});
await check('アプリの画面：受け方・席・メニューの項目・人数の変更・設置と共有', async () => {
  const get = async (n, more = '') => { const r = await shop(`/api/app/screens/${n}?site=${site}${more}`); assert(r.status === 200, `${n} ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`); return r.json.screen?.blocks ? r.json.screen : r.json; }, txt = (s) => JSON.stringify(s.blocks);
  assert(/席 7/.test(txt(await get('hp.booking.services'))), 'メニューの短い文'); const sv = await get('hp.booking.service', '&id=service-1'), f = sv.blocks.find((x) => x.type === 'form').fields.map((x) => x.key); for (const k of ['party']) assert(f.includes(k), `${k} が無い：${f}`); assert(/予約のページを閉じる/.test(txt(await get('hp.booking', '&tab=share'))), '共有'); assert(/予約のページだけ公開中/.test(JSON.stringify(await get('hp.home'))), 'HP の画面');
  const r = await shop(`/api/app/do/booking.page?site=${site}&open=0`, 'POST', {}); eq(r.status, 200, `閉じる ${JSON.stringify(r.json).slice(0, 200)}`); eq((await fetch(`${API}/hp/${slug}/reserve`)).status, 404, '閉じたあと'); eq((await shop(`/api/app/do/booking.page?site=${site}&open=1`, 'POST', {})).status, 200, 'また出す');
});
await check('英語で開く：人数・聞くことの前後の言葉も英語（予約のページだけの会社でも、訳したサイトなら）', async () => {
  const [row] = await svc(`/sites?id=eq.${site}&select=settings_json`); await svc(`/sites?id=eq.${site}`, { method: 'PATCH', body: JSON.stringify({ settings_json: { ...row.settings_json, translations: { en: { map: { 'アレルギーはありますか': 'Any allergies?', 'お席の予約': 'Table reservation' } } } } }) });
  await q.goto('about:blank'); await q.goto(`${API}/hp/${slug}/reserve?lang=en`); await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); await q.waitForTimeout(800); await q.locator(`button[data-day="${day(7)}"]`).click().catch(async () => { await q.locator('button[data-day]:not([disabled])').first().click(); }); await q.waitForTimeout(400); const t = await q.locator('main').innerText(); assert(/Guests|People|Party/i.test(t) && !/人数/.test(t), t.slice(0, 600)); await wide(q, '11-en');
});
await check('契約が終わったら：毎晩の確かめで閉じて、会社の人へメール。ホームページを公開したら、印が外れる', async () => {
  let r = await cron(); eq([r.status, r.json.closed], [200, 0], '契約のあるあいだ'); await fetch(`${BOT}/__test/schedules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO, items: [], max: 1 }) }); r = await cron(); eq([r.status, r.json.closed], [200, 1], '契約が終わったあと'); eq((await fetch(`${API}/hp/${slug}/reserve`)).status, 404, '閉じた'); const m = await mailTo(EMAIL, /予約のページを閉じました/); assert(/喫茶 余白/.test(m.html ?? m.text), 'メール');
  await svc('/laruhp_company_plans?on_conflict=cid', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ cid: CO, plan: 'hp', subscription_status: 'active' }) }); eq((await shop(`/api/sites/${site}/schedule/page`, 'POST', { open: true })).status, 200, 'LARU HP の契約で出す');
  const pubd = await shop(`/api/sites/${site}/publish`, 'POST', {}); eq(pubd.status, 200, `公開 ${JSON.stringify(pubd.json).slice(0, 200)}`); const [row] = await svc(`/sites?id=eq.${site}&select=published,settings_json`); eq([row.published, 'bookingOnly' in row.settings_json], [true, false], '公開のあとの印'); eq((await shop(`/api/sites/${site}/schedule/page`, 'POST', { open: true })).status, 409, '公開中は、もう開いている'); eq((await fetch(`${API}/hp/${slug}`, { redirect: 'manual' })).status, 200, 'トップ');
  eq((await shop(`/api/sites/${site}/publish`, 'DELETE')).status, 200, '非公開'); eq((await fetch(`${API}/hp/${slug}/reserve`)).status, 404, '非公開にしたら、予約のページも閉じる');
});
await check('画面の例外が無い・片付け', async () => { eq(errors, [], '例外'); await svc(`/sites?id=eq.${site}`, { method: 'DELETE' }); await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'DELETE' }); });
await b.close(); await fetch(`${BOT}/__test/schedules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true }) });
console.log(`\n${ok} OK／${bad.length} NG${bad.length ? `：\n  ${bad.join('\n  ')}` : ''}`);
process.exit(bad.length ? 1 : 0);
