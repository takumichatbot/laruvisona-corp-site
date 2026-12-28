#!/usr/bin/env node
/*
  自動で送るメール（/laruHP/sequences）：よく使う形から作る → 直す → 動かす → 選んだ人に送る → 消す。2026-12-28
    isolated-v2.sh api-start（LARUHP_V2_FAKE_RESEND=1）のあと：node tools/isolated/v2/web-automail-check.mjs --state <v2 の置き場所>
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'automail'); fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), NAME = '結い庵（自動メールの確かめ）';
async function svc(p, init = {}) {
  const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
}
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png`, fullPage: true }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, m) => is(JSON.stringify(a) === JSON.stringify(b), `${m}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(); p.setDefaultTimeout(20000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1000);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"], button').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const H = { 'Content-Type': 'application/json', 'X-LARU-CID': 'cmp_test' };
const api = (url, method = 'GET', body) => p.evaluate(async ([url, method, body, H]) => { const r = await fetch(url, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; }, [url, method, body, H]);
for (const x of (await api('/api/sites')).json.sites) if (x.name === NAME) await api(`/api/sites/${x.id}`, 'DELETE');
const site = (await api('/api/sites', 'POST', { name: NAME, industry: 'beauty', blocks_json: [{ id: 'h', type: 'hero', data: { heading: '結い庵' } }], seo_json: {}, settings_json: { businessInfo: { phone: '042-555-1234' } } })).json.site, ID = site.id;
await svc('/contacts', { method: 'POST', body: JSON.stringify([{ site_id: ID, type: 'contact', name: '山田 花', email: 'hana@example.com' }]) });
const text = () => p.locator('main, .shell-main').first().innerText(), list = async () => (await api(`/api/sequences?siteId=${ID}`)).json;
const open = async () => { await p.goto(`${API}/laruHP/sequences?siteId=${ID}`); await p.getByText('よく使う形から作る').waitFor(); };

await check('はじめての画面：よく使う形が 3 つ。専門の言葉を使わない', async () => {
  await open(); const t = await text(); for (const w of ['来店のお礼と、次のご案内', '予約した方へのご案内', '問い合わせのお礼', '何も無いところから作る']) is(t.includes(w), w); is(!/シーケンス|トリガー|ステップ|フォローアップ/.test(t), t.slice(0, 300)); await p.screenshot({ path: `${OUT}/1-start.png`, fullPage: true });
});
await check('来店のお礼：お店の名前の入った文で開く。まだ予約を受け付けていないことを知らせる', async () => {
  await p.getByRole('button', { name: /来店のお礼と、次のご案内/ }).click(); const ed = p.locator('[data-editor]'); await ed.waitFor(); is((await ed.getByLabel('1 通めの本文').inputValue()).includes(`昨日は、${NAME}へお越しいただき`), 'お店の名前'); eq(await ed.locator('#seq-when').inputValue(), 'visit', 'いつ'); eq([await ed.getByLabel('前のメールの何日後・何時間後か').inputValue(), await ed.getByLabel('単位').inputValue()], ['45', 'day'], '45 日後');
  is((await ed.innerText()).includes('受け付けを始めると、動きます'), '予約の受け付け'); await p.screenshot({ path: `${OUT}/2-edit.png`, fullPage: true });
  await ed.getByLabel('2 通めの件名').fill(''); await ed.getByRole('button', { name: '作る', exact: true }).click(); await ed.getByText('2 通めの件名と本文を入れてください。').waitFor(); await ed.getByLabel('2 通めの件名').fill('そろそろ、いかがですか'); await ed.getByLabel('前のメールの何日後・何時間後か').fill('60'); await ed.getByRole('button', { name: '作る', exact: true }).click(); await p.getByText('作りました。').waitFor();
  const s = (await list()).sequences[0]; eq([s.trigger, s.active, s.steps.map((x) => x.delay), s.steps[1].subject], ['visit', false, [0, 1440], 'そろそろ、いかがですか'], '保存'); eq((await svc(`/hp_sequences?site_id=eq.${ID}&select=trigger,steps`))[0].steps[0].after, 'visit', '印');
});
await check('動かす → 直す → 選んだ人に送る。同じ人に 2 回は送らない', async () => {
  await p.getByRole('button', { name: /来店のお礼と、次のご案内/ }).first().click(); await p.getByRole('button', { name: '動かす' }).click(); await p.getByText('動かしました。').waitFor(); await p.getByRole('button', { name: '直す' }).click(); await p.locator('#seq-name').fill('お礼'); await p.getByRole('button', { name: '保存する' }).click(); await p.getByText('保存しました。').waitFor(); const s = (await list()).sequences[0]; eq([s.name, s.trigger, s.active], ['お礼', 'visit', true], '直したあと');
  if (!await p.getByLabel('送る相手').count()) await p.getByRole('button', { name: /^お礼/ }).first().click(); const go = async () => { await p.getByLabel('送る相手').selectOption({ label: '山田 花（hana@example.com）' }); await p.getByRole('button', { name: 'この方に送り始める' }).click(); }; await go(); await p.getByText('送り始めました。').waitFor(); await p.screenshot({ path: `${OUT}/3-list.png`, fullPage: true }); await go(); await p.getByText('この方には、もう送り始めています。').waitFor(); eq((await list()).sequences[0].enrolledCount, 1, '送っている人');
});
await check('LARUbot とつないだ欄のサイト・予約を受け付けているサイトで、案内が替わる', async () => {
  await svc('/hp_booking_calendars', { method: 'POST', body: JSON.stringify({ site_id: ID, config: { enabled: true }, version: 1 }) }); const v = await list(); eq([v.schedule, v.linked, v.templates[0].steps[1].body.includes(`/hp/${site.slug}/reserve`)], [true, false, true], '予約のページの URL'); await open(); await p.getByRole('button', { name: /来店のお礼と、次のご案内/ }).last().click(); is(!(await p.locator('[data-editor]').innerText()).includes('受け付けを始めると'), '予約を受け付けているのに、始めると動くと書いてある'); await p.getByRole('button', { name: '閉じる' }).click();
});
await check('スマホの幅で、はみ出さない。消すときは確かめる', async () => {
  await p.setViewportSize({ width: 390, height: 844 }); await open(); await p.getByRole('button', { name: /^お礼/ }).first().click(); await p.waitForTimeout(300); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '一覧がはみ出す'); await p.screenshot({ path: `${OUT}/4-phone.png`, fullPage: true }); await p.getByRole('button', { name: '直す' }).click(); await p.locator('[data-editor]').waitFor(); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '直す画面がはみ出す'); await p.screenshot({ path: `${OUT}/5-phone-edit.png`, fullPage: true }); await p.getByRole('button', { name: 'やめる' }).click();
  if (!await p.getByRole('button', { name: '消す', exact: true }).count()) await p.getByRole('button', { name: /^お礼/ }).first().click(); await p.getByRole('button', { name: '消す', exact: true }).click(); await p.getByRole('dialog').getByRole('button', { name: '消す' }).click(); await p.getByText('消しました。').waitFor(); eq((await list()).sequences.length, 0, '残り');
});
await check('画面の例外なし', async () => eq(errors, [], '例外'));
await api(`/api/sites/${ID}`, 'DELETE'); await b.close();
console.log(`\n${good} OK / ${ng.length} NG｜${OUT}`); process.exit(ng.length ? 1 : 0);
