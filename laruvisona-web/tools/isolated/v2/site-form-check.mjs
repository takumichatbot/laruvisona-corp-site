#!/usr/bin/env node
/*
  隔離環境 v2：お客さまのサイトの問い合わせの欄の「届け方」の通し（2026-12-27。larubot の「Web の返事 13」）。
  ・ふつうのフォーム（メールで受け取る）：項目を自分で決めて公開 → 本物のブラウザで送る → 「問い合わせ」とメールに、見出しのまま届く・送り直しは 2 件にしない
  ・LARUbot とつなぐ：アプリの編集の画面で選ぶ → フォームができる → 公開すると、公開ページが替わる → 送ると LARUbot に入る → 戻すと、LARUbot で直した項目が HP の欄に入る
  部品が読み込めない・larubot が止まっている・訳したページ・公開をやめる・消す、も見る。
    LARUHP_V2_FAKE_RESEND=1 で api-start → node tools/isolated/v2/site-form-check.mjs
    LARU_FORM_JS=<本物の form.js の写し> を付けて偽物の larubot を起動すると、本物の部品で見る
  https://larubot.tokyo への通信は、ブラウザの中で偽物の larubot へ振り替える。本番には一切つながない。写真は OUT（既定：/tmp/laru-site-form）
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const STATE = process.env.LARUHP_ISOLATED_V2_STATE, API = 'http://127.0.0.1:3330', PG = 'http://127.0.0.1:55443', BOT = 'http://127.0.0.1:9810', MAIL = 'http://127.0.0.1:9850', OUT = process.env.OUT ?? '/tmp/laru-site-form';
fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), ADMIN = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
const svc = async (p, method = 'GET', body) => { const r = await fetch(PG + p, { method, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation,resolution=merge-duplicates' }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_sf_${RUN}`, UID = 800_000 + (parseInt(RUN, 16) % 90_000), MAILTO = `mise-${RUN}@example.com`;
const token = mintToken(STATE, { lbUid: UID, email: `u${UID}@example.com`, cid: CO, perm: 'admin' });
const api = async (p, method = 'GET', body) => { const r = await fetch(API + p, { method, headers: { authorization: `Bearer ${token}`, 'x-laruhp-client': 'app; screens=6', 'x-laru-cid': CO, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${method} ${p} ${r.status} ${JSON.stringify(j)?.slice(0, 300)}`); return j; };
const bot = async (body) => { const r = await fetch(`${BOT}/__test/site-forms`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); if (!r.ok) throw new Error(`site-forms ${r.status}`); return r.json(); };
const wait = async (what, fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what} を待っても来ない`); await new Promise((r) => setTimeout(r, 300)); } };
const fails = []; let good = 0;
const ok = (name, cond, extra = '') => { if (cond) { good++; console.log(`OK｜${name}`); } else { fails.push(name); console.log(`NG｜${name}｜${typeof extra === 'string' ? extra : JSON.stringify(extra)}`); } };
const step = async (name, fn) => { try { await fn(); } catch (e) { fails.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); } };

await bot({ reset: true });
await fetch(`${BOT}/__test/hp/company`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO }) });
await svc('/rpc/laruhp_ensure_profile', 'POST', { p_id: subFor(UID), p_larubot_user_id: UID, p_email: `u${UID}@example.com`, p_company_public_id: CO });
await svc('/laruhp_company_plans', 'POST', [{ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(UID) }]);
const doc = (contact = {}, more = []) => ({ v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', seo: { title: '見本の工務店', description: '見本', keywords: '', ogImage: '' }, blocks: [
  { id: 'h', type: 'hero', data: { heading: '見本の工務店', subheading: '試し', ctaText: '相談する', ctaLink: '#contact' } },
  { id: 'c', type: 'contact', data: { heading: 'お問い合わせ', subtext: 'お気軽にどうぞ', buttonText: '相談する', buttonColor: '#b45309', bgColor: '#ffffff', ...contact } }, ...more] }] });
const { site } = await svc('/rpc/laruhp_create_site', 'POST', { p_company: CO, p_user: subFor(UID), p_limit: 5, p_name: '見本の工務店', p_slug: `sf-${RUN}`, p_industry: 'construction', p_seo: { title: '見本の工務店', description: '見本' }, p_settings: { notifyEmail: MAILTO }, p_blocks: doc() });
const PAGE = `${API}/hp/sf-${RUN}`, q = `site=${site.id}&page=p1&block=c`;
const row = async () => (await svc(`/sites?id=eq.${site.id}&select=settings_json,blocks_json,published_html`))[0];
const marks = async () => (await row()).settings_json.laruForms ?? {};
const block = async (id = 'c') => (await row()).blocks_json.pages[0].blocks.find((x) => x.id === id).data;
const contacts = () => svc(`/contacts?site_id=eq.${site.id}&order=created_at.asc`);
const forms = async () => (await bot()).forms.filter((f) => f.cid === CO), formNow = async () => (await forms())[0];
const puts = async () => (await bot()).calls.filter((c) => c.method === 'PUT').map((c) => c.body);
const mails = async () => (await fetch(`${MAIL}/__test`).then((r) => r.json()).catch(() => ({ mails: [] }))).mails;
const screen = async (name, qs) => { const j = await api(`/api/app/screens/${name}?${qs}`); return j.screen?.blocks ? j.screen : j; };
const act = (op, qs, method = 'POST', body = {}) => api(`/api/app/do/${op}?${qs}`, method, body);
/** 節の画面の、いまの値（アプリが送る形） */
const values = async (patch = {}) => { const f = (await screen('hp.edit.block', q)).blocks.find((x) => x.type === 'form'); return { values: { ...Object.fromEntries(f.fields.map((x) => [x.key, x.value ?? null])), ...patch } }; };
const publish = () => api(`/api/sites/${site.id}/publish`, 'POST', {});

const b = await chromium.launch();
const open = async (url = PAGE, { size = { width: 1100, height: 900 }, before } = {}) => {
  const ctx = await b.newContext({ viewport: size, locale: 'ja-JP' }); const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await p.route('https://larubot.tokyo/**', async (r) => { const q = r.request(), u = new URL(q.url()); const x = await fetch(BOT + u.pathname + u.search, { method: q.method(), headers: q.headers()['content-type'] ? { 'content-type': q.headers()['content-type'] } : {}, body: q.postDataBuffer() ?? undefined }).catch(() => null); return x ? r.fulfill({ status: x.status, headers: Object.fromEntries(x.headers), body: Buffer.from(await x.arrayBuffer()) }) : r.abort(); });
  await p.route(/googletagmanager|cdnjs|fonts\.g|unsplash|clarity/, (r) => r.abort());
  if (before) await p.addInitScript(before, site.id);
  await p.goto(url, { waitUntil: 'load', timeout: 120_000 });
  return { p, errors, close: () => ctx.close() };
};
/** LARUbot のフォームの中の欄（中に包んである、HP の欄は除く） */
const field = (p, name) => p.locator(`laru-form [name="${name}"]:not([data-ct]):not([id^="lhp-"])`);
const send = (p) => p.locator('laru-form button[type="submit"]:not(#lhp-btn-contact)');
const shown = (p) => p.waitForFunction(() => document.querySelector('laru-form')?.shadowRoot?.querySelector('form'), null, { timeout: 20_000 });
const item = (label, type, o = {}) => ({ label, type, required: false, choices: '', placeholder: '', url: '', ...o });
const shot = (p, name) => p.locator('#contact').first().screenshot({ path: `${OUT}/${name}.png` });

await step('ふつうのフォーム（いままでの欄）', async () => {
  await publish(); const { p, errors, close } = await open();
  ok('選んでいないサイト：公開ページは、いままでと同じ欄。larubot は呼ばない', (await p.locator('laru-form').count()) === 0 && await p.locator('#lhp-form-contact').isVisible() && !(await p.content()).includes('data-lhp-laru') && (await bot()).calls.length === 0);
  await p.locator('[data-ct="name"]').fill('見本 零'); await p.locator('[data-ct="email"]').fill('zero@example.com'); await p.locator('[data-ct="message"]').fill('いままでの欄です。'); await p.locator('#lhp-btn-contact').click();
  await p.getByText('送信が完了しました').waitFor(); ok('送れる・画面のエラーは無い', errors.length === 0 && (await contacts()).length === 1, errors); await close();
});

await step('項目を自分で決める', async () => {
  const s = await screen('hp.edit.block', q), f = s.blocks.find((x) => x.type === 'form'), via = f.fields[0], items = f.fields.find((x) => x.key === 'items');
  ok('アプリの編集の画面：いちばん上に「届け方」（はじめは、メールで受け取る）。いまの 4 つの項目が並ぶ。届け先も出る', via.key === 'via' && via.type === 'radio' && via.value === 'mail' && via.options.length === 2 && via.options.every((o) => o.help) && items.value.map((r) => r.label).join() === 'お名前,メールアドレス,電話番号,お問い合わせ内容' && !items.show_if && s.blocks.some((x) => x.type === 'kv' && x.rows.some((r) => r.label === '届け先' && r.value === MAILTO)), { via, items: items?.value, top: s.blocks.slice(0, 2) });
  // 何も直さずに保存しても、節に書き足さない
  const before = JSON.stringify(await block()); await act('edit.block.save', q, 'PUT', await values()); ok('何も直さずに保存しても、中身は変わらない', JSON.stringify(await block()) === before, { before, after: JSON.stringify(await block()) });
  const rows = [...items.value, { ...item('希望の工事', 'radio', { choices: '外壁\n屋根\nその他', required: true }) }, item('気になっていること', 'checkbox', { choices: '雨漏り\nひび割れ' }), item('現地調査の希望', 'datetime'), item('個人情報の取り扱い', 'consent', { required: true, url: '/privacy' }), item('お急ぎの方は、お電話ください。', 'notice')];
  const bad = await fetch(`${API}/api/app/do/edit.block.save?${q}`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'x-laruhp-client': 'app; screens=6', 'x-laru-cid': CO, 'content-type': 'application/json' }, body: JSON.stringify(await values({ items: [...items.value, item('', 'text', { choices: 'x' }), item('選ぶ', 'select')] })) }), bj = await bad.json();
  ok('見出しの無い項目は、その項目の所で断る', bad.status === 400 && Object.keys(bj.error?.fields ?? bj.fields ?? {}).some((k) => k === 'items.4.label'), bj);
  await act('edit.block.save', q, 'PUT', await values({ items: rows })); ok('項目を足して保存できる', (await block()).items.length === 9, await block()); await publish();
  const { p, errors, close } = await open(PAGE, { size: { width: 1100, height: 1400 } }); await shot(p, '1-own-pc');
  await p.locator('#lhp-btn-contact').click();
  const wrong = await p.locator('.lhp-form-err:not([hidden])').allInnerTexts(); ok('入れていない必須の欄の下に、それぞれ理由が出る。送らない', wrong.length === 5 && wrong.includes('選んでください。') && wrong.includes('確かめて、印を付けてください。') && (await contacts()).length === 1, wrong); await shot(p, '2-own-errors');
  const inp = (k) => p.locator(`[data-l="${k}"] input, [data-l="${k}"] textarea, [data-l="${k}"] select`);
  await inp('お名前').fill('見本 太郎'); await inp('メールアドレス').fill('まちがい'); await inp('お問い合わせ内容').fill('外壁の塗り替えを考えています。\n2 行目'); await p.getByText('屋根', { exact: true }).click(); await p.getByText('雨漏り').click(); await p.getByText('ひび割れ').click(); await inp('現地調査の希望').fill('2027-01-12T10:30'); await p.getByText('同意する').click();
  await p.locator('#lhp-btn-contact').click(); ok('メールアドレスの形の違いも、その欄の下に', (await p.locator('.lhp-form-err:not([hidden])').allInnerTexts()).join() === 'メールアドレスの形を確かめてください。'); await inp('メールアドレス').fill('taro@example.com');
  const n = (await mails()).length; await p.locator('#lhp-btn-contact').click(); await p.getByText('送信が完了しました').waitFor(); await shot(p, '3-own-sent');
  const c = (await contacts()).at(-1), m = (await mails()).slice(n);
  ok('「問い合わせ」に、見出しのまま入る（日時は空白で区切る・いくつでも選ぶものは「、」でつなぐ）', c.name === '見本 太郎' && c.message.includes('2 行目') && c.extra_fields.希望の工事 === '屋根' && c.extra_fields.気になっていること === '雨漏り、ひび割れ' && c.extra_fields.現地調査の希望 === '2027-01-12 10:30' && c.extra_fields.個人情報の取り扱い === '同意する', c);
  const shop = m.find((x) => JSON.stringify(x).includes(MAILTO)), guest = m.find((x) => !JSON.stringify(x.to ?? '').includes(MAILTO));
  ok('お店へのメール：返信先はお客さま・題でどのサイトの誰からか分かる・決めた項目も入る', !!shop && JSON.stringify(shop).includes('taro@example.com') && /見本の工務店/.test(shop.subject) && /見本 太郎 様/.test(shop.subject) && /希望の工事/.test(shop.html) && /屋根/.test(shop.html), shop && { subject: shop.subject, to: shop.to, reply: shop.reply_to ?? shop.replyTo });
  ok('お客さまへのメール：LARU の名前は出ない。選んだ内容の控えが入る', !!guest && !/LARU|Powered/.test(guest.html) && /希望の工事/.test(guest.html), guest?.subject); ok('画面のエラーは無い', errors.length === 0, errors); await close();
  // 同じ内容の送り直し
  const again = await fetch(`${API}/api/contact`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ siteId: site.id, name: '見本 太郎', email: 'taro@example.com', phone: '', message: '外壁の塗り替えを考えています。\n2 行目', items: [{ label: '希望の工事', value: '屋根' }, { label: '気になっていること', value: '雨漏り、ひび割れ' }, { label: '現地調査の希望', value: '2027-01-12 10:30' }, { label: '個人情報の取り扱い', value: '同意する' }] }) }).then((r) => r.json());
  ok('同じ内容の送り直しは、2 件にしない・メールも送り直さない', again.ok === true && again.again === true && (await contacts()).length === 2 && (await mails()).length === n + 2, again);
  const list = await screen('hp.contacts', `site=${site.id}&q=${encodeURIComponent('雨漏り')}`), l = list.blocks.find((x) => x.type === 'list'); ok('アプリの「問い合わせ」：決めた項目の中身でも、さがせる', l.items.length === 1 && l.items[0].title === '見本 太郎', l.items);
  const sp = await open(PAGE, { size: { width: 390, height: 1500 } }); await shot(sp.p, '4-own-sp'); ok('スマホで横にはみ出さない', await sp.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await sp.close();
});

await step('LARUbot とつなぐ', async () => {
  const r = await act('edit.block.save', q, 'PUT', await values({ via: 'larubot' }));
  ok('アプリで選んで保存すると、そのままつながる', /^LARUbot とつなぎました。公開し直すと/.test(r.message ?? ''), r); const f = await formNow();
  ok('いまの項目・届け先・自動のお返事を渡す。受け付けは、公開し直すまで始めない', f && f.active === false && f.def.fields.map((x) => x.label).join() === 'お名前,メールアドレス,電話番号,お問い合わせ内容,希望の工事,気になっていること,現地調査の希望,個人情報の取り扱い,お急ぎの方は、お電話ください。' && f.def.notify.emails.join() === MAILTO && f.def.reply.on === true && f.def.title === 'お問い合わせ（見本の工務店）' && !f.def.hide_credit, f?.def);
  const old = await open(); ok('公開し直すまでは、公開ページは前のまま（HP の欄）', (await old.p.locator('laru-form').count()) === 0); await old.close();
  await publish(); await wait('受け付け', async () => (await formNow()).active === true); const mark = Object.values(await marks())[0]; ok('公開すると、受け付けが始まる', mark.active === true && mark.id === f.id, mark);
  ok('印が付いただけで「まだ公開されていない変更があります」にならない', (await api(`/api/sites/${site.id}?changes=1`)).unpublished_changes === false);
  const s = await screen('hp.edit.block', q), kv = s.blocks.find((x) => x.title === 'LARUbot とのつながり'), bt = s.blocks.find((x) => x.type === 'buttons' && x.items.some((i) => i.open?.laru));
  ok('アプリの編集の画面：受け付けの様子と、LARUbot の画面を開くボタンが出る', kv?.rows[0].value === '受け付けています' && kv.rows[1].value === '0 件' && bt.items.map((i) => i.label).join() === 'フォームの受付を見る,項目・自動のお返事などを直す' && bt.items[0].open.laru.screen === 'bot.crm.forms' && bt.items[1].open.laru.screen === 'bot.crm.form' && bt.items[1].open.laru.params.ref === f.ref, { kv, bt });
  const { p, errors, close } = await open(PAGE, { before: (id) => { try { sessionStorage.setItem(`laru_ab_${id}`, 'b'); } catch { /* */ } } }); await shown(p);
  const look = await p.evaluate(() => { const el = document.querySelector('laru-form'), st = getComputedStyle(el), n = document.getElementById('lhp-form-contact'); return { accent: st.getPropertyValue('--laru-accent'), radius: st.getPropertyValue('--laru-radius'), native: n.getBoundingClientRect().height, over: document.documentElement.scrollWidth - innerWidth, heading: document.querySelector('#contact h2').textContent, credit: el.shadowRoot.querySelector('.c')?.textContent ?? '' }; });
  ok('公開ページに、LARUbot のフォームが出る。HP の欄は出ない。ボタンの色と角の丸みは、サイトのもの。下に LARU の名前', look.accent.replace(/\s/g, '') === 'rgb(180,83,9)' && /px/.test(look.radius) && look.native === 0 && look.over <= 0 && look.heading === 'お問い合わせ' && /LARU/.test(look.credit), look); await shot(p, '5-laru-pc');
  await field(p, 'name').fill('見本 花子'); await field(p, 'email').fill('hanako@example.com'); await field(p, 'message').fill('LARUbot のフォームから。'); await p.locator('laru-form').getByText('外壁', { exact: true }).last().click().catch(() => undefined);
  if (await p.evaluate(() => !document.querySelector('laru-form').shadowRoot.querySelector('input[type=radio]:checked'))) await p.evaluate(() => { const r = document.querySelector('laru-form').shadowRoot; for (const n of r.querySelectorAll('input[type=radio],input[type=checkbox]')) if (/外壁|同意/.test(n.value)) n.click(); const t = [...r.querySelectorAll('[name]')].filter((n) => !n.value && n.name.startsWith('x')); for (const n of t) n.value = '外壁'; });
  await p.evaluate(() => { const n = document.querySelector('laru-form').shadowRoot.querySelector('input[value="同意する"]'); if (n && !n.checked) n.click(); });
  const n = (await mails()).length, had = (await contacts()).length; await send(p).click(); await p.waitForFunction(() => /送信が完了しました/.test(document.querySelector('laru-form')?.shadowRoot?.textContent ?? ''), null, { timeout: 15_000 }); await shot(p, '6-laru-sent');
  await wait('受付', async () => (await bot()).receipts.length === 1); await new Promise((r2) => setTimeout(r2, 1500));
  ok('届いた分は、LARUbot に入る。HP の「問い合わせ」には入らず、HP からはメールも送らない', (await contacts()).length === had && (await mails()).length === n && (await bot()).events.at(-1)?.status === 202, { had, now: (await contacts()).length, ev: (await bot()).events }); ok('画面のエラーは無い（つないだ欄）', errors.length === 0, errors); await close();
  // 「アクセス」の問い合わせの数には入る（lib/site-numbers.ts。受け付けた知らせを、公開ページから数える）
  const acts = await svc(`/heatmap_events?site_id=eq.${site.id}&path=like.act:*&select=path`), an = await screen('hp.analytics', `site=${site.id}`), num = an.blocks.find((x) => x.type === 'stats')?.items.find((x) => x.label === '問い合わせ')?.value; ok('「アクセス」の問い合わせの数に、LARUbot で受けた分も入る', acts.map((x) => x.path).join() === 'act:form:/' && num === String((await contacts()).length + 1), { acts, num, had });
  const list = await screen('hp.contacts', `site=${site.id}`); ok('アプリの「問い合わせ」：いちばん上に、LARUbot の受付への案内が出る', list.blocks[0].type === 'note' && /LARUbot とつながっています/.test(list.blocks[0].text) && list.blocks[0].action?.open?.laru?.screen === 'bot.crm.forms', list.blocks[0]);
});

await step('LARUbot の画面で直す', async () => {
  const f = await formNow(), fields = [...f.def.fields.filter((x) => x.type !== 'notice').map((x) => (x.key === 'message' ? { ...x, label: 'ご相談の内容' } : x)), { key: 'zumen', type: 'file', label: '図面' }, { key: 'n1', type: 'select', label: '築年数', options: ['10 年まで', '20 年まで'] }, { key: 'n2', type: 'text', label: '屋根の材料', required: true, show_when: { key: f.def.fields.find((x) => x.label === '希望の工事').key, values: ['屋根'] } }]; await bot({ edit: { cid: CO, ref: f.ref, fields } });
  const n = (await puts()).length; await publish(); await new Promise((r) => setTimeout(r, 2500)); ok('公開し直しても、直した項目はそのまま（替わったものが無ければ、larubot に送らない）', (await formNow()).def.fields.length === fields.length && (await puts()).length === n);
  await act('edit.block.save', q, 'PUT', await values({ buttonText: '見積もりを頼む', hideCredit: true })); await new Promise((r) => setTimeout(r, 1500)); ok('保存しただけでは、公開中のフォームは変わらない', (await puts()).length === n);
  await publish(); await wait('ボタンの文字', async () => (await formNow()).def.button === '見積もりを頼む'); ok('公開し直すと、ボタンの文字と「by LARU を消す」だけを送る', JSON.stringify((await puts()).at(-1)) === JSON.stringify({ button: '見積もりを頼む', hide_credit: true }), (await puts()).at(-1));
  const { p, close } = await open(PAGE, { size: { width: 390, height: 1600 } }); await shown(p); ok('公開ページから、LARU の名前が消える', await p.evaluate(() => !document.querySelector('laru-form').shadowRoot.querySelector('.c'))); await shot(p, '7-laru-edited-sp'); await close();
});

await step('読み込めないとき', async () => {
  await bot({ scriptDown: true }); const { p, close } = await open(); await p.locator('#lhp-form-contact').waitFor({ state: 'visible', timeout: 10_000 }); ok('部品のファイルを読み込めないとき：HP の欄が、すぐに出る', (await p.locator('laru-form').count()) === 0);
  await p.locator('[data-l="お名前"] input').fill('見本 三郎'); await p.locator('[data-l="メールアドレス"] input').fill('saburo@example.com'); await p.locator('[data-l="お問い合わせ内容"] textarea').fill('HP の欄から送ります。'); await p.getByText('屋根', { exact: true }).click(); await p.getByText('同意する').click(); await p.locator('#lhp-btn-contact').click(); await p.getByText('送信が完了しました').waitFor({ timeout: 15_000 });
  ok('HP の欄から送った分は、HP の「問い合わせ」に入る', !!(await contacts()).find((x) => x.name === '見本 三郎')); await close(); await bot({ scriptDown: false, embedDown: true });
  const w = await open(); await w.p.locator('#lhp-form-contact').waitFor({ state: 'visible', timeout: 15_000 }); ok('フォームの中身を読み込めないとき：8 秒で、HP の欄に戻る', (await w.p.locator('laru-form').count()) === 0); await w.close(); await bot({ embedDown: false });
  // お店の人が LARUbot の画面で止めた：部品の案内のまま（HP の欄は出さない）
  await bot({ stop: { cid: CO, ref: (await formNow()).ref } }); const g = await open(); await g.p.waitForFunction(() => /受け付けていません/.test(document.querySelector('laru-form')?.shadowRoot?.textContent ?? ''), null, { timeout: 15_000 }); await g.p.waitForTimeout(8500);
  ok('LARUbot の画面で止めたとき：部品の案内のまま（HP の欄は出さない）', (await g.p.locator('laru-form').count()) === 1 && !(await g.p.locator('#lhp-form-contact').isVisible())); await g.close();
  await fetch(`${BOT}/__test/site-forms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ start: { cid: CO, ref: (await formNow()).ref } }) });
});

await step('訳したページ', async () => {
  // はじめ：larubot が訳を受け取れない → 訳した HP の欄のまま
  await bot({ noTranslations: true }); const s = (await row()).settings_json;
  await svc(`/sites?id=eq.${site.id}`, 'PATCH', { settings_json: { ...s, translations: { en: { v: 2, map: { お問い合わせ: 'Contact us', 希望の工事: 'Type of work', 外壁: 'Exterior walls', 屋根: 'Roof', その他: 'Other', 見積もりを頼む: 'Get a quote', 現地調査の希望: 'Preferred visit' }, at: new Date().toISOString() } } } });
  await publish(); await new Promise((r) => setTimeout(r, 1500)); const t = await open(`${PAGE}?lang=en`); await t.p.waitForTimeout(800);
  ok('訳をまだ渡せていないとき：訳した HP の欄を出す', (await t.p.locator('laru-form').count()) === 0 && await t.p.locator('#lhp-form-contact').isVisible() && await t.p.getByText('Type of work').count() > 0); await t.close();
  const ja = await open(); await shown(ja.p); ok('日本語のページは、つないだ欄のまま', (await ja.p.locator('laru-form').count()) === 1); await ja.close(); await bot({ noTranslations: false });
  // 1 日 1 回の合わせ直しで渡す
  await fetch(`${API}/api/cron/company-sites`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN}` } }); await wait('訳', async () => (await formNow()).tr?.en);
  const f = await formNow(); ok('訳を渡す（部品の決まった言葉・お店の文・選ぶもの）。版も付ける', f.tr.en['fields.name.label'].to === 'Name' && f.tr.en.button.to === 'Get a quote' && Object.entries(f.tr.en).some(([k, v]) => /options\.屋根$/.test(k) && v.to === 'Roof') && (await puts()).at(-1).fields_rev === String(f.rev), f.tr.en);
  const e = await open(`${PAGE}?lang=en`, { size: { width: 1100, height: 1500 } }); await shown(e.p);
  const text = await e.p.evaluate(() => document.querySelector('laru-form').shadowRoot.querySelector('.f').textContent); ok('訳したページにも、LARUbot のフォームが、その言葉で出る', /Name/.test(text) && /Type of work/.test(text) && /Roof/.test(text) && /Get a quote/.test(text), text.slice(0, 400)); await shot(e.p, '9-laru-en');
  await field(e.p, 'name').fill('John Smith'); await field(e.p, 'email').fill('john@example.com'); await field(e.p, 'message').fill('Hello from the English page.');
  await e.p.evaluate(() => { const r = document.querySelector('laru-form').shadowRoot; for (const n of r.querySelectorAll('input[type=radio],input[type=checkbox]')) if (/屋根|同意/.test(n.value) && !n.checked) n.click(); for (const n of r.querySelectorAll('select')) if (!n.value) { n.selectedIndex = 1; n.dispatchEvent(new Event('change', { bubbles: true })); } for (const n of r.querySelectorAll('input[type=datetime-local]')) n.value = '2027-01-12T10:30'; });
  await send(e.p).click(); ok('選んだときだけ出る項目：出ているあいだは、必須（まちがいの文も、その言葉）', await e.p.evaluate(() => [...document.querySelector('laru-form').shadowRoot.querySelectorAll('.bad')].map((x) => x.querySelector('.e').textContent).join()) === 'Please fill this in.');
  await field(e.p, 'n2').fill('Kawara');
  const before = (await bot()).receipts.length; await send(e.p).click(); await wait('英語のページからの受付', async () => (await bot()).receipts.length === before + 1); const got = (await bot()).receipts.at(-1);
  ok('受付には、日本語の選択肢と、日付と時刻が 1 つで残る', got.fields.some((x) => x.value === '屋根' || (Array.isArray(x.value) && x.value.includes('屋根'))) && got.fields.some((x) => x.value === '2027-01-12（火）10:30'), got.fields);
  await e.p.waitForFunction(() => /Your message has been sent/.test(document.querySelector('laru-form')?.shadowRoot?.textContent ?? ''), null, { timeout: 15_000 }); ok('送ったあとの文も、その言葉', true); ok('画面のエラーは無い（英語のページ）', e.errors.length === 0, e.errors); await e.close();
  // LARUbot の画面で足した項目は、「多言語翻訳」の「まだ訳していない文」に入る。訳すと、その言葉で出る
  const now = await formNow(); await bot({ edit: { cid: CO, ref: now.ref, fields: [...now.def.fields, { key: 'n9', type: 'text', label: 'ご予算の目安' }] } });
  const left = (await api(`/api/ai/translate?siteId=${site.id}`)).left.en; await api('/api/ai/translate', 'POST', { siteId: site.id, targetLocale: 'en' }); await wait('足した項目の訳', async () => (await formNow()).tr?.en?.['fields.n9.label']);
  ok('LARUbot の画面で足した項目も、「多言語翻訳」で訳せる', left > 0 && /ご予算の目安/.test((await formNow()).tr.en['fields.n9.label'].to), { left, tr: (await formNow()).tr.en['fields.n9.label'] });
});

await step('メールで受け取る形に戻す', async () => {
  const r = await act('edit.block.save', q, 'PUT', await values({ via: 'mail' })), d = await block(); ok('LARUbot で直した項目が、HP の欄に入る。入れられない「図面」は、そのことを言う', /^メールで受け取る形に戻しました。「図面」は/.test(r.message ?? '') && d.items.some((x) => x.label === 'ご相談の内容') && d.items.some((x) => x.label === '築年数' && x.choices === '10 年まで\n20 年まで') && d.items.some((x) => x.label === '屋根の材料' && x.when?.value === '屋根') && d.items.some((x) => x.label === '現地調査の希望' && x.type === 'datetime') && !('via' in d), { r, items: d.items });
  await publish(); await wait('受け付けを止める', async () => (await formNow()).active === false); const { p, close } = await open(PAGE, { size: { width: 1100, height: 1500 } }); ok('公開し直すと、HP の欄に戻る。LARUbot の受け付けは止まる', (await p.locator('laru-form').count()) === 0 && await p.locator('[data-l="築年数"]').isVisible());
  const hid = await p.locator('[data-l="屋根の材料"]').isVisible(); await p.getByText('屋根', { exact: true }).click(); ok('その選択のときだけ出す項目も、HP の欄で同じに動く', !hid && await p.locator('[data-l="屋根の材料"]').isVisible()); await shot(p, '8-back'); await close();
  const n = (await puts()).length; await act('edit.block.save', q, 'PUT', await values({ via: 'larubot' })); await publish(); await wait('また受け付ける', async () => (await formNow()).active === true); ok('直さずにつなぎ直すと、LARUbot の項目（図面も）はそのまま', (await formNow()).def.fields.some((x) => x.type === 'file') && (await puts()).slice(n).every((x) => !x.fields), (await puts()).slice(n));
});

await step('止まっている・やめる・消す', async () => {
  await bot({ down: true }); const s = await screen('hp.edit.block', q); ok('larubot が止まっている：編集の画面は開ける。確かめられないと言う', s.blocks.some((x) => x.type === 'note' && /いま確かめられません/.test(x.text)));
  await act('edit.block.copy', q); const two = (await row()).blocks_json.pages[0].blocks.filter((x) => x.type === 'contact'); ok('節を複製できる（つないだまま）', two.length === 2 && two[1].data.via === 'larubot'); const pub = await publish(); ok('larubot が止まっていても、公開できる', pub.success === true);
  const first = (await formNow()).ref; await wait('断られる', async () => (await bot()).calls.some((c) => c.method === 'PUT' && c.ref !== first)); await new Promise((r) => setTimeout(r, 800)); await bot({ down: false });
  const { p, close } = await open(); await p.locator('#lhp-form-contact').last().waitFor({ state: 'visible' }); ok('まだフォームの無い節は、HP の欄で受け付ける（もう片方は LARUbot）', (await p.locator('laru-form').count()) === 1 && (await p.locator('form.lhp-form').count()) === 2); await close();
  const cron = await fetch(`${API}/api/cron/company-sites`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN}` } }).then((x) => x.json()); ok('1 日 1 回の合わせ直しで、つながっていなかった節もつながる（節ごとに別のフォーム）', (await forms()).length === 2 && (await forms()).every((f) => f.active), cron.forms);
  await api(`/api/sites/${site.id}/publish`, 'DELETE'); await wait('受け付けを止める', async () => (await forms()).every((f) => !f.active)); ok('公開をやめると、受け付けも止まる', Object.values(await marks()).every((m) => m.active === false));
  await api(`/api/sites/${site.id}`, 'DELETE'); await wait('片付け', async () => (await forms()).length === 0); ok('サイトを消すと、フォームも片付く', true);
});
await b.close();
await svc(`/laruhp_company_plans?cid=eq.${CO}`, 'DELETE');
console.log(`== ${good} OK / ${fails.length} NG`);
process.exit(fails.length ? 1 : 0);
