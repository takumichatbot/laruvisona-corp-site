#!/usr/bin/env node
/*
  隔離環境 v2：「打ち合わせの予約」の節（LARUbot の日程調整をサイトに置く）の通し（2026-12-28。larubot の「Web の返事 15」の 5 章）。
    api-start → node tools/isolated/v2/meeting-check.mjs
  ・アプリの口：足す → リンクが無いときの案内 → 選んで保存 → 公開 → 公開ページに部品が出て、日時を選んで予約できる（部品は偽物。fake-larubot-schedules.mjs）
  ・部品が読み込めない・答えない・larubot で止めた・訳したページ・前のアプリ
  ・Web の制作スタジオ：足す → 選ぶ → プレビューに見本が出る → 保存
  https://larubot.tokyo への通信は、ブラウザの中で偽物の larubot へ振り替える。本番には一切つながない。写真は OUT（既定：/tmp/laru-meeting）
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { sampleLinks } from './fake-larubot-schedules.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const STATE = process.env.LARUHP_ISOLATED_V2_STATE, API = 'http://127.0.0.1:3330', PG = 'http://127.0.0.1:55443', BOT = 'http://127.0.0.1:9810', OUT = process.env.OUT ?? '/tmp/laru-meeting';
fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, method = 'GET', body) => { const r = await fetch(PG + p, { method, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation,resolution=merge-duplicates' }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_mt_${RUN}`, UID = 900_000 + (parseInt(RUN, 16) % 90_000);
const token = mintToken(STATE, { lbUid: UID, email: `u${UID}@example.com`, cid: CO, perm: 'admin' });
const api = async (p, method = 'GET', body, ver = 7) => { const r = await fetch(API + p, { method, headers: { authorization: `Bearer ${token}`, 'x-laruhp-client': `app; screens=${ver}`, 'x-laru-cid': CO, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const post = (p, b) => fetch(BOT + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const bot = (b) => post('/__test/schedules', b);
const fails = []; let good = 0;
const ok = (name, cond, extra = '') => { if (cond) { good++; console.log(`OK｜${name}`); } else { fails.push(name); console.log(`NG｜${name}｜${(typeof extra === 'string' ? extra : JSON.stringify(extra) ?? '').slice(0, 600)}`); } };
const step = async (name, fn) => { try { await fn(); } catch (e) { fails.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); } };

await bot({ reset: true }); await post('/__test/hp/company', { cid: CO });
await svc('/rpc/laruhp_ensure_profile', 'POST', { p_id: subFor(UID), p_larubot_user_id: UID, p_email: `u${UID}@example.com`, p_company_public_id: CO });
await svc('/laruhp_company_plans', 'POST', [{ cid: CO, plan: 'hp', subscription_status: 'active', billing_sub: subFor(UID) }]);
const { site } = await svc('/rpc/laruhp_create_site', 'POST', { p_company: CO, p_user: subFor(UID), p_limit: 5, p_name: '見本の税理士事務所', p_slug: `mt-${RUN}`, p_industry: 'legal', p_seo: { title: '見本の税理士事務所', description: '見本' }, p_settings: { accentColor: '#0f766e' },
  p_blocks: { v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', seo: { title: '見本の税理士事務所', description: '見本', keywords: '', ogImage: '' }, blocks: [{ id: 'h', type: 'hero', data: { heading: '見本の税理士事務所', subheading: '試し', ctaText: '無料相談を予約する', ctaLink: '#contact' } }, { id: 'c', type: 'contact', data: { heading: 'お問い合わせ', subtext: '', buttonText: '送る' } }] }] } });
const PAGE = `${API}/hp/mt-${RUN}`, q = `site=${site.id}&page=p1`;
const screen = async (name, qs, ver) => { const j = await api(`/api/app/screens/${name}?${qs}`, 'GET', undefined, ver); return j.screen?.blocks ? j.screen : j; };
const act = (op, qs, method = 'POST', values = {}, ver = 7) => api(`/api/app/do/${op}?${qs}`, method, { values }, ver);
const blockOf = async () => (await svc(`/sites?id=eq.${site.id}&select=blocks_json`))[0].blocks_json.pages[0].blocks.find((x) => x.type === 'meeting');
const publish = () => api(`/api/sites/${site.id}/publish`, 'POST', {});
const text = (sc) => JSON.stringify(sc.blocks ?? sc);

const b = await chromium.launch();
const reroute = (p) => p.route('https://larubot.tokyo/**', async (r) => { const u = new URL(r.request().url()); const x = await fetch(BOT + u.pathname + u.search).catch(() => null); if (!x) return r.abort(); await r.fulfill({ status: x.status, headers: { 'content-type': x.headers.get('content-type') ?? 'text/plain', 'access-control-allow-origin': '*' }, body: Buffer.from(await x.arrayBuffer()) }); });
const open = async (url = PAGE, { size = { width: 1100, height: 900 }, scripts = true } = {}) => {
  const ctx = await b.newContext({ viewport: size, locale: 'ja-JP', javaScriptEnabled: scripts }), p = await ctx.newPage(), errors = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await reroute(p); await p.route(/googletagmanager|cdnjs|fonts\.g|unsplash|clarity/, (r) => r.abort());
  await p.goto(url, { waitUntil: 'load', timeout: 120_000 }); return { p, errors, close: () => ctx.close() };
};
const part = (p) => p.locator('laru-schedule').first();

let block = '';
await step('アプリ：足して、選んで、公開する', async () => {
  const types = async (ver) => JSON.stringify((await screen('hp.edit.page', q, ver)).blocks[0].add.input[0].options.map((o) => o.value));
  ok('足せる節に出る（版 7 から。前の版のアプリには出さない）', (await types(7)).includes('"meeting"') && !(await types(6)).includes('"meeting"'));
  const added = await act('edit.block.add', q, 'POST', { type: 'meeting' }); block = (await blockOf())?.id ?? ''; ok('足すと、その節の画面が開く', added.open?.screen === 'hp.edit.block' && !!block, added);
  const none = await screen('hp.edit.block', `${q}&block=${block}`); ok('リンクが 1 本も無い会社：作り方の案内', /日程調整のリンクが、まだありません/.test(text(none)), text(none));
  await publish(); const bare = await open(); ok('選ぶ前に公開しても、サイトには何も出ない', (await bare.p.locator('laru-schedule, #meeting, [data-lhp-meet]').count()) === 0 && !bare.errors.length, bare.errors); await bare.close();
  await bot({ cid: CO, items: sampleLinks('mihon') }); const f = (await screen('hp.edit.block', `${q}&block=${block}`)).blocks.find((x) => x.type === 'form').fields.find((x) => x.key === 'link');
  ok('リンクから選べる（だれの・何分の・どこで会う）', f.options.length === 3 && f.options[0].label === '30 分の打ち合わせ（山田 太郎・Google Meet）' && /受付を止めています/.test(f.options[2].label), f);
  await act('edit.block.save', `${q}&block=${block}`, 'PUT', { heading: '無料相談のご予約', subtext: 'ご都合のよい日時をどうぞ', link: 'lnk_Mihon30min' }); const d = (await blockOf()).data; ok('保存：番号・URL・名前が節に入る', d.link === 'lnk_Mihon30min' && d.linkUrl === 'https://larubot.tokyo/meet/mihon/30min' && d.linkName === '30 分の打ち合わせ', d);
  await publish();
});
await step('公開ページ', async () => {
  const { p, errors, close } = await open(); await p.waitForFunction(() => document.querySelector('laru-schedule')?.shadowRoot?.querySelector('.b'), null, { timeout: 20_000 });
  ok('部品が出る。リンクの番号・見出しは HP のもの・見本の時間は残らない', (await part(p).getAttribute('link-id')) === 'lnk_Mihon30min' && (await part(p).getAttribute('heading')) === 'off' && await p.getByText('無料相談のご予約').first().isVisible() && !(await p.content()).includes('data-lhp-meet=') && !(await p.content()).includes('見本です'));
  const look = await p.evaluate(() => { const s = getComputedStyle(document.querySelector('laru-schedule')); return [s.getPropertyValue('--laru-accent'), s.getPropertyValue('--laru-on-accent'), s.getPropertyValue('--laru-radius')]; }); ok('色はサイトのボタンから、角の丸みはサイトのカードから', look[0] === 'rgb(15, 118, 110)' && !!look[1] && look[2] === '16px', look);
  await p.locator('#meeting').scrollIntoViewIfNeeded(); await p.waitForTimeout(1500); await p.locator('#meeting').screenshot({ path: `${OUT}/public.png` });
  await part(p).getByRole('button', { name: '10:30' }).click(); await part(p).getByRole('button', { name: 'この時間で予約する' }).click(); ok('日時を選んで、予約できる', /予約を受け付けました/.test(await p.evaluate(() => document.querySelector('laru-schedule').shadowRoot.textContent)));
  await p.waitForTimeout(8500); ok('8 秒たっても、部品のまま。画面の例外なし', (await p.locator('laru-schedule').count()) === 1 && !errors.length, errors); await close();
  const acts = await svc(`/heatmap_events?site_id=eq.${site.id}&path=like.act:*&select=path`); ok('「アクセス」の予約の数に入る（受け付けた知らせを 1 回だけ数える）', acts.map((x) => x.path).join() === 'act:meet:/', acts);
  const n = await open(PAGE, { scripts: false }); ok('スクリプトの動かない端末：日程調整のページへの行き先が出る', (await n.p.locator('noscript').count()) > 0 && (await n.p.content()).includes('https://larubot.tokyo/meet/mihon/30min')); await n.close();
});
await step('うまくいかないとき', async () => {
  const back = (p, ms = 12_000) => p.locator('.lhp-meet-open a').first().waitFor({ state: 'visible', timeout: ms });
  await bot({ scriptDown: true }); const a = await open(); await back(a.p); ok('部品のファイルを読み込めない：日程調整のページを開くボタンに替わる', (await a.p.locator('laru-schedule').count()) === 0 && (await a.p.locator('.lhp-meet-open a').first().getAttribute('href')) === 'https://larubot.tokyo/meet/mihon/30min'); await a.p.locator('#meeting').scrollIntoViewIfNeeded(); await a.p.waitForTimeout(1500); await a.p.locator('#meeting').screenshot({ path: `${OUT}/fallback.png` }); await a.close();
  await bot({ scriptDown: false, mode: 'network' }); const n = await open(); await back(n.p); ok('中身を読み込めない（network）：同じくボタンに', (await n.p.locator('laru-schedule').count()) === 0); await n.close();
  await bot({ mode: 'silent' }); const s = await open(); await back(s.p, 15_000); ok('答えが何も来ない：8 秒でボタンに', (await s.p.locator('laru-schedule').count()) === 0); await s.close();
  await bot({ mode: 'stopped' }); const t = await open(); await t.p.waitForFunction(() => /受付を止めています/.test(document.querySelector('laru-schedule')?.shadowRoot?.textContent ?? '')); await t.p.waitForTimeout(8500); ok('larubot で止めたとき：部品の案内のまま', (await t.p.locator('laru-schedule').count()) === 1); await t.close(); await bot({ mode: 'ok' });
  await bot({ down: true }); const down = await screen('hp.edit.block', `${q}&block=${block}`); ok('一覧を読めないとき：選んである分は残して、そのことを書く', /読めませんでした/.test(text(down)) && down.blocks.find((x) => x.type === 'form').fields.find((x) => x.key === 'link').value === 'lnk_Mihon30min'); await bot({ down: false });
});
// 問い合わせの欄（LARUbot とつないだ形）の、送ってもらったあと：続けて日時を選んでもらう（「Web の返事 21」）
const FORM = '/__test/site-forms', formNow = async () => { const f = (await (await fetch(BOT + FORM)).json()).forms.find((x) => x.cid === CO); return f ? { active: f.active, after: f.def.after } : null; };
await step('フォームのあとに、続けて日時を選んでもらう', async () => {
  await bot({ down: false, mode: 'ok', cid: CO, items: sampleLinks('mihon') });
  await act('edit.block.add', q, 'POST', { type: 'contact' }); const c = (await svc(`/sites?id=eq.${site.id}&select=blocks_json`))[0].blocks_json.pages[0].blocks.find((x) => x.type === 'contact').id, at = `${q}&block=${c}`;
  const field = async () => (await screen('hp.edit.block', at)).blocks.find((x) => x.type === 'form').fields.find((x) => x.key === 'afterMeet');
  ok('メールで受け取るあいだは、選ぶ欄を出さない', (await field()) === undefined);
  await act('edit.block.save', at, 'PUT', { via: 'larubot' }); const f = await field(); ok('つなぐと、「送ってもらったあと」を選べる（はじめは、お礼の文だけ）', f?.label === '送ってもらったあと' && f.value === '' && f.options.length === 4 && f.options[1].label === '続けて、日時を選んでもらう：30 分の打ち合わせ（山田 太郎・Google Meet）', f);
  await publish(); await new Promise((r) => setTimeout(r, 1200)); ok('選ばないうちは、larubot に足さない', !!(await formNow())?.active && !(await formNow()).after?.schedule, await formNow());
  await act('edit.block.save', at, 'PUT', { afterMeet: 'lnk_Mihon60min' }); await new Promise((r) => setTimeout(r, 1200)); ok('保存しただけでは、出ている欄は変わらない', !(await formNow()).after?.schedule);
  await publish(); await new Promise((r) => setTimeout(r, 1200)); const on = await formNow(); ok('公開し直すと、larubot のフォームに日程調整のリンクが付く（お礼の文はそのまま）', on.after?.schedule === 'lnk_Mihon60min' && on.after.type === 'message' && on.after.message.length > 5, on.after);
  const { p, errors, close } = await open(); await p.waitForFunction(() => document.querySelector('laru-form')?.shadowRoot?.querySelector('form'), null, { timeout: 20_000 }); ok('公開ページ：フォームは部品のまま。画面の例外なし', !errors.length, errors); await close();
  await act('edit.block.save', at, 'PUT', { afterMeet: '' }); await publish(); await new Promise((r) => setTimeout(r, 1200)); ok('お礼の文だけに戻すと、外れる', (await formNow()).after?.schedule === null && (await formNow()).after.message === on.after.message, (await formNow()).after);
});
await step('Web の制作スタジオ', async () => {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(), errors = []; p.setDefaultTimeout(60_000); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept()); await reroute(p);
  await bot({ cid: 'cmp_test', items: sampleLinks('mihon') });
  await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
  if (await p.locator('input[name="email"], input[type="email"]').count()) { await p.locator('input[name="email"], input[type="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"], input[type="submit"]').first().click(); }
  await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90_000 }); const NAME = '見本の相談室', own = () => p.evaluate(async () => (await (await fetch('/api/sites')).json()).sites);
  for (const x of await own()) if (x.name === NAME) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id);
  // お店の予約のカレンダーに、その日の打ち合わせも出る（読むだけ。larubot が答えないときは、予約だけ）
  const DAY = new Date(Date.now() + 9 * 3_600_000 + 2 * 86_400_000).toISOString().slice(0, 10), shop = crypto.randomUUID(), week = Array.from({ length: 7 }, () => [{ start: 600, end: 1080 }]);
  await svc('/sites', 'POST', [{ id: shop, company_public_id: 'cmp_test', name: '予約の見本', slug: `mtb-${RUN}`, published: true, blocks_json: [], settings_json: {} }]); await svc('/hp_booking_calendars', 'POST', [{ site_id: shop, version: 1, config: { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], step: 30, leadMinutes: 60, advanceDays: 60, cancelHours: 24, resources: [], staff: [{ id: 's1', name: '佐藤', weekly: week, daysOff: [] }], services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 0, price: 5500, staffIds: ['s1'], resourceIds: [] }] } }]);
  await bot({ meet: { cid: 'cmp_test', items: [{ id: 'mt_1', title: '30 分の打ち合わせ', start: `${DAY}T05:00:00Z`, end: `${DAY}T05:30:00Z`, guest: '山田 花子', member: { id: 1, name: '齋藤' }, where: 'Google Meet', url: 'https://meet.example/abc', by_ai: true }, { id: 'mt_2', title: '別の日', start: '2027-06-01T05:00:00Z', end: '2027-06-01T05:30:00Z', guest: 'x' }] } });
  await p.goto(`${API}/laruHP/booking/schedule?siteId=${shop}&date=${DAY}`); const met = p.locator('[data-meetings]'); await met.waitFor(); const said = (await met.innerText()).replace(/\s+/g, ' ');
  ok('予約のカレンダー：その日の打ち合わせも出る（時刻・お客さま・会い方・担当）。会議を開くリンク', /14:00/.test(said) && /山田 花子 様/.test(said) && /14:00〜14:30・Google Meet/.test(said) && /齋藤/.test(said) && /AI が受けました/.test(said) && !/別の日/.test(said) && (await met.getByRole('link', { name: '会議を開く' }).getAttribute('href')) === 'https://meet.example/abc', said);
  await p.screenshot({ path: `${OUT}/calendar.png` }); await svc(`/sites?id=eq.${shop}`, 'DELETE');
  await p.goto(`${API}/laruHP/studio?new=1`); await p.locator('.ls-industry-pills button', { hasText: '工事' }).first().click(); await p.locator('input[autocomplete="organization"], .ls-field input').first().fill(NAME); await p.locator('button', { hasText: '雰囲気を選ぶ' }).click();
  await p.locator('.ls-mood-controls button[type="button"]', { hasText: /この|見せ方で|はじめる|編集/ }).last().click(); await p.locator('.se-add-block').waitFor();
  await p.locator('.se-add-block').click(); await p.locator('.se-add-option', { hasText: '打ち合わせの予約' }).first().click(); const pick = p.locator('[data-meeting-pick] select'); await pick.waitFor();
  ok('スタジオ：足すと、LARUbot のリンクから選べる', (await pick.locator('option').allInnerTexts()).some((t) => t.includes('山田 太郎・Google Meet')));
  await pick.selectOption('lnk_Mihon30min'); const frame = p.locator('iframe').first().contentFrame(); await frame.locator('[data-lhp-meet] laru-schedule').waitFor(); ok('プレビュー：部品の見た目で、見本の時間が出る', /30 分の打ち合わせ/.test(await frame.locator('[data-lhp-meet] laru-schedule').evaluate((x) => x.shadowRoot.textContent)));
  await p.screenshot({ path: `${OUT}/studio.png` }); await p.locator('button', { hasText: /^保存$/ }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); await p.waitForTimeout(600);
  const id = (await own()).find((x) => x.name === NAME)?.id; const saved = await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i}`)).json()).site, id); ok('保存：番号と URL が入る', JSON.stringify(saved.blocks_json).includes('"link":"lnk_Mihon30min"') && JSON.stringify(saved.blocks_json).includes('https://larubot.tokyo/meet/mihon/30min'));
  if (id) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, id); ok('スタジオ：画面の例外なし', !errors.length, errors.slice(0, 3)); await ctx.close();
});
await api(`/api/sites/${site.id}`, 'DELETE').catch(() => null); await bot({ reset: true });
await b.close();
console.log(`\n${good} OK／${fails.length} NG${fails.length ? `：\n  ${fails.join('\n  ')}` : ''}`);
process.exit(fails.length ? 1 : 0);
