#!/usr/bin/env node
// 隔離環境 v2 で、公開したサイトの機能を、お客さまの目線（本物のブラウザ）で通す。2026-12-22
//
//   isolated-v2.sh start → api-start のあと：
//   node tools/isolated/v2/public-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
//
// 流れ：アプリの画面と同じ口（/api/app/do）で、商品・記事・機能の節（メールの登録・会員限定・お知らせ・商品・ビフォーアフター・動画）・
// ポップアップ・合言葉などを用意して公開 → ブラウザで、登録・会員・買い物かご・記事・問い合わせ・予約・ポップアップ・計測を使う →
// アプリの画面（登録者・会員・問い合わせ・アクセス）に出るかを見る。本番には一切つながない。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const OUT = opt('out', '/tmp/laru-public-check');
const larubotPort = Number(new URL(opt('larubot', 'http://127.0.0.1:9810')).port);
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
fs.mkdirSync(OUT, { recursive: true });

let okCount = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 400)}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function until(fn, what, ms = 12_000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`${what}（${JSON.stringify(last)?.slice(0, 200)}）`); await new Promise((r) => setTimeout(r, 250)); } }

const RUN = crypto.randomBytes(3).toString('hex');
const CO = `cmp_pub_${RUN}`;
const ADMIN = { uid: 701, cid: CO, perm: 'admin' };
const token = mintToken(STATE, { lbUid: ADMIN.uid, email: `u${ADMIN.uid}@example.com`, cid: CO, perm: 'admin', port: larubotPort });
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
async function api(p, { method = 'GET', body } = {}) {
  const res = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, 'X-LARUHP-Client': 'app; screens=5', ...(method !== 'GET' ? { 'x-laru-cid': CO, 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* JSON でない */ }
  return { status: res.status, json, text };
}
const screen = async (name, params) => { const r = await api(`/api/app/screens/${name}?${new URLSearchParams(params)}`); assert(r.status === 200, `${name} ${r.status} ${r.text.slice(0, 200)}`); return r.json; };
const act = async (name, params, method = 'POST', values = {}) => { const r = await api(`/api/app/do/${name}?${new URLSearchParams(params)}`, { method, body: { values } }); assert(r.status === 200, `${name} ${r.status} ${r.text.slice(0, 300)}`); return r.json; };
const blockOf = (sc, type, pick = () => true) => (sc.blocks ?? []).find((b) => b.type === type && pick(b));

// ── 見本 ──
await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(ADMIN.uid), p_larubot_user_id: ADMIN.uid, p_email: `u${ADMIN.uid}@example.com`, p_company_public_id: CO }) });
const slug = `pub-${RUN}`;
const made = await svc('/rpc/laruhp_create_site', { method: 'POST', body: JSON.stringify({
  p_company: CO, p_user: subFor(ADMIN.uid), p_limit: 5, p_name: 'さくら珈琲店', p_slug: slug, p_industry: 'cafe', p_seo: { title: 'さくら珈琲店', description: '毎日の一杯' }, p_settings: {},
  p_blocks: [
    { id: 'b-hero', type: 'hero', data: { heading: '毎日に、\nいつもの一杯を。', subheading: 'さくら珈琲店', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111' } },
    { id: 'b-booking', type: 'booking', data: { mode: 'simple', heading: 'ご予約', subtext: '', serviceTypes: ['お席のみ', 'コース'], timeSlots: ['11:00', '13:00'], buttonText: 'この内容で予約を申し込む', stickyCta: false } },
    { id: 'b-contact', type: 'contact', data: { heading: 'お問い合わせ', subtext: '', fields: ['name', 'email', 'phone', 'message'], buttonText: '送信する' } },
  ] }) });
const site = made.site; assert(site?.id, `サイトを作れない ${JSON.stringify(made).slice(0, 200)}`);
const S = { site: site.id };
await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(ADMIN.uid) }) });

await check('用意：商品・記事・ポップアップを、アプリの操作で作る。機能の画面から、節をサイトに足す', async () => {
  const pr = await screen('hp.product', { ...S, id: 'new' });
  const form = blockOf(pr, 'form');
  const r = await api(form.submit.path, { method: form.submit.method, body: { values: { name: 'さくらブレンド 200g', description: '毎日飲める、まろやかな味', price: 1200, stock: 3, category: '豆', active: true } } });
  assert(r.status === 200, `商品 ${r.status} ${r.text.slice(0, 300)}`);
  assert(blockOf(await screen('hp.shop', S), 'note', (b) => b.action?.path?.includes('edit.block.place')), 'ショップの画面に、商品の一覧を足す案内が無い');
  const po = blockOf(await screen('hp.post', { ...S, id: 'new' }), 'form');
  const p = await api(po.submit.path, { method: po.submit.method, body: { values: { title: '年末年始の営業時間', category: 'お知らせ', content: '12/31 から 1/3 まで、お休みをいただきます。\n\n## 年始の営業\n1/4 の 10 時からです。', published_at: '2026-12-20', published: true } } });
  assert(p.status === 200, `記事 ${p.status} ${p.text.slice(0, 300)}`);
  for (const [scr, type] of [['hp.blog', 'news'], ['hp.shop', 'shop-grid'], ['hp.newsletter', 'newsletter'], ['hp.members', 'member-gate']]) {
    const note = blockOf(await screen(scr, S), 'note', (b) => b.action?.path?.includes(`type=${type}`));
    assert(note, `${scr} に、節を足す案内が無い`);
    const done = await api(note.action.path, { method: 'POST', body: { values: {} } });
    assert(done.status === 200 && done.json.open?.screen === 'hp.edit.block', `${type} を足す ${done.status} ${done.text.slice(0, 200)}`);
    assert(!blockOf(await screen(scr, S), 'note', (b) => b.action?.path?.includes(`type=${type}`)), `${scr}：足したあとも案内が残る`);
  }
  // 会員だけの文章・動画・ビフォーアフター
  const page = (await api(`/api/sites/${site.id}`)).json.site.blocks_json.pages[0];
  const gate = page.blocks.find((b) => b.type === 'member-gate');
  await act('edit.block.save', { ...S, page: page.id, block: gate.id }, 'PUT', { teaser: '会員の方だけに、今月の豆をご案内しています。', content: '## 今月の豆\n- 会員だけの合言葉：さくら' });
  // 2026-12-23 に足した部品：スライド・写真つきカード・ご利用の流れ・会社概要（内容の無い項目は、公開のページに出ない）
  const parts = [
    ['slides', { heading: '店内の様子', items: [{ photo: 'https://img.example.com/s1.jpg', alt: '店内', title: 'カウンター', text: '', link: '' }, { photo: 'https://img.example.com/s2.jpg', alt: '', title: '', text: '', link: '' }, { photo: '', alt: '', title: '写真の無い行', text: '', link: '' }] }],
    ['cards', { heading: 'メニュー', columns: '2', items: [{ photo: '', title: 'ブレンド', text: '深煎りです', linkText: '', link: '#contact' }] }],
    ['steps', { items: [{ title: 'ご来店', text: '' }, { title: 'ご注文', text: 'カウンターでどうぞ' }] }],
    ['info-table', { items: [{ label: '店名', value: 'さくら珈琲店' }, { label: '電話番号', value: '03-0000-0000' }, { label: '代表者', value: '' }] }],
  ];
  for (const [type, values] of [['video', { heading: 'お店の様子', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' }], ['before-after', { beforeImage: 'https://img.example.com/a.jpg', afterImage: 'https://img.example.com/b.jpg' }], ...parts]) {
    const added = await act('edit.block.add', { ...S, page: page.id }, 'POST', { type });
    await act('edit.block.save', { ...S, page: page.id, block: added.open.params.block }, 'PUT', values);
  }
  const pop = await screen('hp.popups', S);
  assert(pop, 'ポップアップの画面');
});

let url = '';
await check('公開：アプリの「公開する」で公開できて、公開の URL で開ける', async () => {
  const pub = await screen('hp.publish', S);
  const a = [...(pub.actions ?? []), ...(pub.blocks ?? []).flatMap((b) => (b.type === 'buttons' ? b.items : []))].find((x) => /site\.publish/.test(x.path ?? ''));
  assert(a, `公開のボタンが無い ${JSON.stringify(pub).slice(0, 300)}`);
  const r = await api(a.path, { method: a.method, body: { ...(a.body ?? {}), values: {} } });
  assert(r.status === 200, `公開 ${r.status} ${r.text.slice(0, 300)}`);
  url = `${API}/hp/${slug}`;
  const h = await fetch(url); const text = await h.text();
  eq(h.status, 200, '公開のページ');
  assert(!text.includes('会員だけの合言葉'), '会員だけの文章が、公開の HTML に入っている');
  assert(text.includes('年末') || text.includes('lhp-news-list'), 'お知らせの置き場が無い');
});

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const errors = [];
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => { errors.push(`dialog:${d.message()}`); void d.dismiss(); });
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
await page.getByRole('button', { name: '同意する' }).click({ timeout: 4000 }).catch(() => undefined);

await check('お知らせ：公開した記事が並び、押すと記事のページが開いて、戻れる', async () => {
  await page.locator('.lhp-news-item').first().waitFor({ timeout: 8000 });
  // 見出しには、折り返しの印（幅の無い空白）が入る（lib/phrase.ts）。文字は同じ
  eq((await page.locator('.lhp-news-title').first().innerText()).replaceAll('\u200b', ''), '年末年始の営業時間', '記事の題');
  await page.locator('.lhp-news-item').first().click();
  await page.waitForURL(/\/post\//);
  await page.getByText('お休みをいただきます').first().waitFor();
  assert(await page.getByRole('heading', { name: '年始の営業' }).count() > 0, '見出しが、見出しになっていない');
  await page.screenshot({ path: `${OUT}/post.png` });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
});

await check('足した部品：スライド・写真つきカード・ご利用の流れ・会社概要が、公開のページに出る。スライドは、下の点で送れる', async () => {
  eq(await page.locator('.lhp-slide').count(), 2, 'スライドの枚数（写真の無い行は出さない）');
  await page.locator('[data-lhp-dot]').nth(1).click();
  await page.waitForTimeout(900);
  eq(await page.locator('[data-lhp-track]').evaluate((t) => Math.round(t.scrollLeft / t.clientWidth)), 1, '点を押したあとの位置');
  eq(await page.locator('[data-lhp-dot]').nth(1).getAttribute('aria-current'), 'true', '2 つ目の点の印');
  eq(await page.locator('.lhp-pcard', { hasText: 'ブレンド' }).locator('a.lhp-pcard-link').getAttribute('href'), '#contact', 'カードのリンク');
  eq(await page.locator('.lhp-step').count(), 2, '流れの数');
  eq(await page.locator('.lhp-info tr').count(), 2, '会社概要の行（内容のある項目だけ）');
  eq(await page.locator('.lhp-info a').getAttribute('href'), 'tel:0300000000', '電話番号は、押せる形');
  eq(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, '横にはみ出していない');
  await page.locator('.lhp-slides').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/parts.png` });
});

await check('商品：一覧に出て、かごに入れられる（かごの合計・在庫まで）', async () => {
  const add = page.getByRole('button', { name: 'カートに追加' }).first();
  await add.waitFor({ timeout: 8000 });
  assert(await page.getByText('残り3件').count() > 0, '在庫の数');
  await add.click();
  await page.getByText('カート 1点').waitFor();
  const plus = page.locator('[data-p]').first();
  for (let i = 0; i < 4; i++) await plus.click();
  await page.getByText('カート 3点').waitFor();
  await page.screenshot({ path: `${OUT}/shop.png` });
  for (let i = 0; i < 3; i++) await page.locator('[data-m]').first().click();
  await page.getByText('カート 3点').waitFor({ state: 'hidden' });
});

await check('お客さま向けのショップのページ（/shop）・予約のページ（/reserve）・サイトマップ・robots が開ける', async () => {
  for (const [p, want] of [['/shop', 'さくらブレンド'], ['/sitemap.xml', '<urlset'], ['/robots.txt', 'Sitemap']]) {
    const r = await fetch(url + p); const t = await r.text();
    assert(r.status === 200 && t.includes(want), `${p} ${r.status} ${t.slice(0, 120)}`);
  }
  const r = await fetch(`${url}/reserve`); assert(r.status < 500, `/reserve ${r.status}`);
});

const MAIL = `guest-${RUN}@example.com`;
await check('メールの登録：違う形は断る・登録できる・アプリの「登録者」に出る', async () => {
  const f = page.locator('.lhp-nl-form');
  await f.scrollIntoViewIfNeeded();
  await f.locator('input[type="email"]').fill(MAIL);
  await f.getByRole('button').click();
  await page.getByText('登録しました。ありがとうございます。').waitFor();
  await until(async () => blockOf(await screen('hp.newsletter', { ...S, view: 'subs' }), 'list', (b) => b.id === 'subs')?.items.some((x) => x.title === MAIL), 'アプリの登録者に出ない');
});

await check('会員限定：登録すると会員だけの文章が出る・ログアウト・違うパスワードは断る・もう一度ログインできる・アプリの「会員管理」に出る', async () => {
  const g = page.locator('.lhp-mg'); await g.scrollIntoViewIfNeeded();
  await g.getByText('会員の方だけに、今月の豆をご案内しています。').waitFor();
  await g.getByRole('button', { name: '無料登録' }).click();
  await g.getByRole('textbox', { name: 'お名前' }).fill('春山 さくら');
  await g.getByRole('textbox', { name: 'メールアドレス' }).fill(MAIL);
  await g.locator('input[type="password"]').fill('Guest-pass-01');
  await page.screenshot({ path: `${OUT}/member-form.png` });
  await g.getByRole('button', { name: '登録する' }).click();
  await g.getByText('会員だけの合言葉：さくら').waitFor();
  assert(await g.getByRole('heading', { name: '今月の豆' }).count() > 0, '見出しになっていない');
  await page.screenshot({ path: `${OUT}/member.png` });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await g.getByText('会員だけの合言葉：さくら').waitFor();   // 開き直しても、ログインしたまま
  await g.getByRole('button', { name: 'ログアウト' }).click();
  await g.getByText('会員だけの合言葉：さくら').waitFor({ state: 'hidden' });
  await g.getByRole('textbox', { name: 'メールアドレス' }).fill(MAIL);
  await g.locator('input[type="password"]').fill('wrong-pass-01');
  await g.locator('form button[type="submit"]').click();
  await until(async () => (await g.locator('.lhp-mg-note').innerText()).trim().length > 3, '断りの文が出ない');
  await g.locator('input[type="password"]').fill('Guest-pass-01');
  await g.locator('form button[type="submit"]').click();
  await g.getByText('会員だけの合言葉：さくら').waitFor({ timeout: 12_000 }).catch(async () => { throw new Error(`もう一度ログインできない：${await g.locator('.lhp-mg-note').innerText()}`); });
  assert((await screen('hp.members', S)).blocks.some((b) => b.type === 'list' && b.items.some((x) => x.title === MAIL)), 'アプリの会員管理に出ない');
});

await check('問い合わせ・予約：送ると、アプリの「問い合わせ」に出る', async () => {
  const c = page.locator('#contact'); await c.scrollIntoViewIfNeeded();
  await c.locator('[name="name"]').fill('問い合わせ 太郎');
  await c.locator('[name="email"]').fill(MAIL);
  await c.locator('[name="message"]').fill('席の予約はできますか');
  await c.locator('button[type="submit"]').click();
  await c.locator('.lhp-form-success').waitFor({ timeout: 15000 });
  const b = page.locator('#booking'); await b.scrollIntoViewIfNeeded();
  for (const [n, v] of [['customerName', '予約 花子'], ['email', MAIL]]) await b.locator(`[name="${n}"]`).fill(v);
  await b.locator('button[type="submit"]').click();
  await b.locator('.lhp-form-success').waitFor({ timeout: 15000 });
  await until(async () => { const t = JSON.stringify(await screen('hp.contacts', S)); return t.includes('問い合わせ 太郎') && t.includes('予約 花子'); }, 'アプリの問い合わせに出ない');
});

await check('React のコードを読めない端末（iOS 16.3 までの iPhone など）でも、フォームが届く・メニューが開く。読める端末では、中の動きは 1 回だけ', async () => {
  const visit = async (broken) => {
    const cx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
    // 読めない書き方が入っているのと同じ（その端末では、ファイルごと読めない）
    if (broken) await cx.route('**/_next/static/**/*.js', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: 'class A{static{@}}' }));
    await cx.addInitScript(() => { window.__woke = 0; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeName === 'SCRIPT' && n.getAttribute('type') !== 'text/lhp-inert' && n.closest('.laru-published')) window.__woke++; }).observe(document, { childList: true, subtree: true }); });
    const p = await cx.newPage(); await p.goto(url, { waitUntil: 'load' }); return { cx, p };
  };
  const old = await visit(true);
  await old.p.waitForFunction(() => !document.querySelector('script[type="text/lhp-inert"]'), null, { timeout: 8000 });
  const c = old.p.locator('#contact'); await c.scrollIntoViewIfNeeded();
  await c.locator('[name="name"]').fill('古い端末の 三郎'); await c.locator('[name="email"]').fill(MAIL); await c.locator('[name="message"]').fill('古い iPhone から送ります');
  await c.locator('button[type="submit"]').click(); await c.locator('.lhp-form-success').waitFor({ timeout: 15000 });
  assert(!/[?&](?:name|email|message)=/.test(old.p.url()), '入れた内容が URL に出た');
  await until(async () => JSON.stringify(await screen('hp.contacts', S)).includes('古い端末の 三郎'), 'アプリの問い合わせに出ない'); await old.cx.close();
  const now = await visit(false); await now.p.waitForTimeout(4000);
  const seen = await now.p.evaluate(() => ({ woke: window.__woke, all: document.querySelectorAll('.laru-published script').length, asleep: document.querySelectorAll('.laru-published script[type="text/lhp-inert"]').length }));
  assert(seen.all > 0 && seen.asleep === 0 && seen.woke === seen.all, `起こした回数 ${JSON.stringify(seen)}`); await now.cx.close();
});

await check('ポップアップ：アプリで作ると、公開のページに出て、閉じられる', async () => {
  const pop = await screen('hp.popups', S);
  const add = [...(pop.actions ?? []), ...(pop.blocks ?? []).flatMap((b) => (b.type === 'list' && b.add ? [b.add] : b.type === 'buttons' ? b.items : []))].find((a) => a.open || a.path);
  assert(add, `足すボタンが無い ${JSON.stringify(pop).slice(0, 300)}`);
  const ed = add.open ? await screen(add.open.screen, add.open.params) : null;
  const form = ed && blockOf(ed, 'form'); assert(form, 'ポップアップの入力の画面');
  const values = Object.fromEntries(form.fields.map((f) => [f.key, f.value]));
  Object.assign(values, { trigger: 'timer', timerValue: 1, enabled: true });
  for (const f of form.fields) if (f.type === 'text' || f.type === 'textarea') values[f.key] = f.key === 'title' ? '冬のご案内' : values[f.key] || (/(url|link)/i.test(f.key) ? '#contact' : '冬のご案内です');
  const r = await api(form.submit.path, { method: form.submit.method, body: { values } });
  assert(r.status === 200, `ポップアップ ${r.status} ${r.text.slice(0, 300)}`);
  const p2 = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })).newPage();
  await until(async () => { await p2.goto(url, { waitUntil: 'load' }); await p2.waitForTimeout(2500); return await p2.getByText('冬のご案内').count() > 0; }, 'ポップアップが出ない', 25_000);
  await p2.screenshot({ path: `${OUT}/popup.png` });
  await p2.context().close();
});

await check('計測：見た・押したが、アプリの「アクセス」と「ヒートマップ」に入る', async () => {
  await page.locator('.lhp-hero').click({ position: { x: 60, y: 60 } }).catch(() => undefined);
  await page.mouse.wheel(0, 3000); await page.waitForTimeout(1200);
  await page.goto('about:blank');
  await until(async () => { const rows = await svc(`/page_views?site_id=eq.${site.id}&select=*`).catch(() => null); const v = (await svc(`/sites?id=eq.${site.id}&select=view_count`))[0].view_count; return (rows && rows.length > 0) || v > 0; }, '見た数が入らない');
  const hm = await screen('hp.heatmap', S);
  assert(hm.blocks?.length, 'ヒートマップの画面');
});

await check('くわしい設定：閲覧パスワードを付けると、公開のページの前に聞く（本文は配らない）。違えば入れない・合えば開く・外せる', async () => {
  const f = blockOf(await screen('hp.site.more', S), 'form', (b) => b.id === 'lock');
  const save = (values) => api(f.submit.path, { method: f.submit.method, body: { values } });
  eq((await save({ locked: true, sitePassword: 'himitsu-1' })).status, 200, '付ける');
  const h = await (await fetch(url)).text();
  assert(h.includes('閲覧制限') && !h.replaceAll('\u200b', '').includes('いつもの一杯を'), '合っていない人に、本文を配っている');
  const c3 = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' }); const p3 = await c3.newPage();
  await p3.goto(url, { waitUntil: 'domcontentloaded' });
  await p3.locator('input[type="password"]').fill('chigau'); await p3.keyboard.press('Enter');
  await p3.getByText('パスワードが違います').waitFor();
  await p3.screenshot({ path: `${OUT}/lock.png` });
  await p3.locator('input[type="password"]').fill('himitsu-1'); await p3.keyboard.press('Enter');
  await p3.getByText('いつもの一杯を').first().waitFor({ timeout: 10_000 });
  await c3.close();
  eq((await save({ locked: false })).status, 200, '外す');
  assert((await (await fetch(url)).text()).replaceAll('\u200b', '').includes('いつもの一杯を'), '外しても開けない');
});

await check('くわしい設定：いちばん下の帯が、公開し直すと出る。リンクが効く', async () => {
  const f = blockOf(await screen('hp.site.more', S), 'form', (b) => b.id === 'footer');
  const values = Object.fromEntries(f.fields.map((x) => [x.key, x.value]));
  const r = await api(f.submit.path, { method: f.submit.method, body: { values: { ...values, enabled: true, tagline: '東京都渋谷区 1-1\n03-0000-0000', links: [{ label: 'お問い合わせ', href: '#contact' }] } } });
  eq(r.status, 200, `保存 ${r.text.slice(0, 200)}`);
  await act('site.publish', S);
  const p4 = await ctx.newPage();
  await until(async () => { await p4.goto(url, { waitUntil: 'domcontentloaded' }); return await p4.locator('footer').getByText('東京都渋谷区 1-1').count() > 0; }, 'フッターが出ない', 20_000);
  await p4.locator('footer').scrollIntoViewIfNeeded(); await p4.waitForTimeout(400);
  await p4.screenshot({ path: `${OUT}/footer.png` });
  await p4.close();
});

await check('ページを足したサイト：ページごとの URL（題・正規 URL・サイトマップ・無いページは 404）・ボタンの行き先・戻るボタン', async () => {
  await act('edit.page.add', S, 'POST', { name: '会社案内', path: 'about' });
  const bad = await api(`/api/app/do/edit.page.add?${new URLSearchParams(S)}`, { method: 'POST', body: { values: { name: 'お店', path: 'shop' } } });
  assert(bad.status === 400 && bad.json.fields?.path, `ショップと同じ URL は断る ${bad.text.slice(0, 200)}`);
  const doc = (await api(`/api/sites/${site.id}`)).json.site.blocks_json;
  const [top, about] = doc.pages; const hero = top.blocks.find((b) => b.type === 'hero');
  const added = await act('edit.block.add', { ...S, page: about.id }, 'POST', { type: 'cta' }); const cta = added.open.params.block;
  // 選び先は、この会社のサイトにあるものだけ
  const f = blockOf(await screen('hp.edit.block', { ...S, page: about.id, block: cta }), 'form').fields.find((x) => x.key === 'buttonLink__to');
  eq(f.options.map((o) => o.value), ['#contact', '#booking', `#${top.id}`, 'tel', 'url'], '選び先');
  await act('edit.block.save', { ...S, page: about.id, block: cta }, 'PUT', { heading: 'ご相談ください', buttonText: '相談する', buttonLink__to: '#contact' });
  await act('edit.block.save', { ...S, page: top.id, block: hero.id }, 'PUT', { ctaText: '会社案内を見る', ctaLink__to: `#${about.id}` });
  await act('edit.page.save', { ...S, page: about.id }, 'PUT', { seoTitle: '会社案内 & 地図｜さくら珈琲店', seoDescription: '会社の説明です' });
  await act('site.publish', S);
  await until(async () => (await (await fetch(url)).text()).includes('lhp-navbar'), '公開のページに、メニューが出ない', 20_000);
  const p5 = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', reducedMotion: 'reduce' })).newPage(); p5.on('pageerror', (e) => errors.push(e.message));
  const near = () => p5.evaluate(() => { const c = document.getElementById('contact'); return c ? Math.abs(c.getBoundingClientRect().top) : 9999; });
  await p5.goto('about:blank'); await p5.goto(url, { waitUntil: 'load' });
  eq(await p5.evaluate(() => [...document.querySelectorAll('.lhp-page')].map((x) => [x.id, x.hidden])), [[top.id, false]], '開いたページだけが入っている');
  await p5.locator('.lhp-nav-toggle').first().click(); eq(await p5.locator('.lhp-nav-menu .lhp-nav-link').allInnerTexts(), [top.name, '会社案内'], 'メニュー'); await p5.screenshot({ path: `${OUT}/pages-menu.png` });
  await p5.locator('.lhp-nav-menu .lhp-nav-link', { hasText: '会社案内' }).click(); await p5.waitForURL(`${url}/about`);
  eq(await p5.title(), '会社案内 & 地図｜さくら珈琲店', '題');
  eq(await p5.evaluate(() => [document.querySelector('link[rel=canonical]')?.href, document.querySelector('meta[name=description]')?.content, document.querySelectorAll('meta[property="og:image"]').length]), [`${url}/about`, '会社の説明です', 1], '正規 URL・説明・カードの絵');
  await p5.screenshot({ path: `${OUT}/pages-about.png` });
  await p5.locator('.lhp-btn-cta:visible').first().click(); await p5.waitForURL(`${url}#contact`);
  await until(async () => (await near()) < 140, `お問い合わせの所まで動かない（${await near()}）`, 6000);
  await p5.goBack(); eq(p5.url(), `${url}/about`, '戻る'); await p5.waitForTimeout(500); await p5.goBack(); eq(p5.url(), url, 'もう一度戻る'); await p5.waitForTimeout(500); await p5.goBack(); eq(p5.url(), 'about:blank', '前のサイトへ帰れる');
  await p5.goto(url, { waitUntil: 'load' }); await p5.locator('.lhp-btn-primary:visible').first().click(); await p5.waitForURL(`${url}/about`);
  eq([(await fetch(`${url}/about`)).status, (await fetch(`${url}/ABOUT`)).status, (await fetch(`${url}/nai`)).status, (await fetch(`${url}/shop`)).status], [200, 200, 404, 200], '開ける・無いページは 404・ショップは今までどおり');
  const map = await (await fetch(`${url}/sitemap.xml`)).text(); assert(map.includes(`<loc>${url}/about</loc>`), 'サイトマップに、2 ページ目が無い');
  await p5.close();
});

await check('ポップアップのボタン：同じページの欄なら閉じて動く・ほかのページにある欄なら、そのページを開く', async () => {
  const open = async (at) => { const p = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', reducedMotion: 'reduce' })).newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(at, { waitUntil: 'load' }); await p.waitForSelector('#laruhp-popup-overlay a', { timeout: 15_000 }); return p; };
  const top = await open(url);
  await top.locator('#laruhp-popup-overlay a').click(); await top.waitForTimeout(600);
  eq(await top.locator('#laruhp-popup-overlay').count(), 0, '押したのに、窓が閉じない');
  assert(top.url().endsWith('#contact') && await top.evaluate(() => Math.abs(document.getElementById('contact').getBoundingClientRect().top) < 200), `お問い合わせの所まで動かない ${top.url()}`);
  await top.context().close();
  const about = await open(`${url}/about`);
  eq(await about.evaluate(() => !!document.getElementById('contact')), false, '（準備）このページには、お問い合わせが無い');
  await about.locator('#laruhp-popup-overlay a').click(); await about.waitForURL(`${url}#contact`);
  await about.context().close();
});

await check('持ち主の確認コード：アプリで貼り付けると、公開のページの head にすぐ入る', async () => {
  const code = 'AbCd_1234567890-efGHijklmnopqrstuvwxyz1234';
  await act('gsc.verify', S, 'PATCH', { code: `<meta name="google-site-verification" content="${code}" />` });
  const html = await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Google-Site-Verification/1.0)' } })).text();
  const head = html.slice(0, html.indexOf('</head>'));
  assert(head.includes(`name="google-site-verification" content="${code}"`), `head に無い ${head.match(/<meta[^>]*verification[^>]*>/)?.[0] ?? ''}`);
  await act('gsc.verify', S, 'PATCH', { code: '' });
  assert(!(await (await fetch(url)).text()).includes('google-site-verification'), '消えていない');
});

await check('お店の情報：曜日と時刻で入れた営業時間が、公開し直すと Google の読む形で入る', async () => {
  await act('seo.update', S, 'PATCH', { description: '駅前で豆を焼いている、小さな珈琲店です。', phone: '03-1234-5678', place: { postalCode: '154-0004', city: '東京都世田谷区', address: '太子堂1-1-1' }, openingHours: [{ days: ['Tu', 'We', 'Th', 'Fr', 'Sa'], opens: '10:00', closes: '19:00' }] });
  await act('site.publish', S);
  await until(async () => (await (await fetch(url)).text()).includes('OpeningHoursSpecification'), '営業時間が入らない', 20_000);
  const html = await (await fetch(url)).text();
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((x) => x.openingHoursSpecification);
  eq(ld.openingHoursSpecification, [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], opens: '10:00', closes: '19:00' }], '営業時間');
  eq([ld.telephone, ld.address.addressRegion, ld.address.addressLocality], ['+81-3-1234-5678', '東京都', '世田谷区'], '電話と住所');
});

await check('写真：置くと小さい版もでき、公開のページは、スマホに小さい版・パソコンに大きい版を渡す。表示の速さは、Google に断られても測れる', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp');
  const noise = crypto.randomBytes(600 * 400 * 3);
  const jpg = await sharp(noise, { raw: { width: 600, height: 400, channels: 3 } }).resize(3000, 2000).jpeg({ quality: 90 }).toBuffer();
  const form = new FormData(); form.append('file', new Blob([jpg], { type: 'image/jpeg' }), 'tennai.jpg');
  const up = await fetch(`${API}/api/images/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-LARUHP-Client': 'app; screens=3', 'x-laru-cid': CO }, body: form });
  const photo = (await up.json()).url; assert(up.status === 200 && /\.w2000\.webp$/.test(photo), `置けない ${up.status} ${photo}`);
  const size = async (u) => Number((await fetch(u, { method: 'HEAD' })).headers.get('content-length')) || (await (await fetch(u)).arrayBuffer()).byteLength;
  const [full, mid, small] = [await size(photo), await size(photo.replace('.webp', '-1320.webp')), await size(photo.replace('.webp', '-640.webp'))];
  assert(full > mid && mid > small && small > 0, `大きさ ${full}/${mid}/${small}`); console.log(`    2000px ${Math.round(full / 1000)}KB → 1320px ${Math.round(mid / 1000)}KB → 640px ${Math.round(small / 1000)}KB`);
  const doc = (await api(`/api/sites/${site.id}`)).json.site.blocks_json; const top = doc.pages[0]; const hero = top.blocks.find((b) => b.type === 'hero');
  // 手元の置き場所は http なので、節の画面（https の写真だけを受ける）は通さずに入れる
  Object.assign(hero.data, { bgImage: photo, heroLayout: 'center' }); await svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: doc }) });
  await act('site.publish', S); await until(async () => (await (await fetch(url)).text()).includes('--lhp-bg-sp'), '公開のページに、小さい版が入らない', 20_000);
  const asked = async (viewport, scale) => { const p = await (await browser.newContext({ viewport, deviceScaleFactor: scale, locale: 'ja-JP', reducedMotion: 'reduce' })).newPage(); const got = []; p.on('request', (r) => { if (r.url().includes(photo.split('/').pop().replace('.webp', ''))) got.push(r.url().split('.').slice(-2)[0]); }); await p.goto(url, { waitUntil: 'networkidle' }); await p.context().close(); return [...new Set(got)]; };
  eq(await asked({ width: 390, height: 844 }, 3), ['w2000-1320'], 'スマホが読んだ版');
  eq(await asked({ width: 1440, height: 900 }, 1), ['w2000'], 'パソコンが読んだ版');
  const w = (await api(`/api/sites/${site.id}/pagespeed`)).json?.weight;
  // 手元の置き場所（127.0.0.1）の大きさは、安全のための決まり（lib/safe-fetch）で読めないので「分からない写真」に入る。数え方は tests/page-weight.test.ts
  assert(w && w.seconds > 0 && w.count >= 1 && w.unknown === w.count, `測り方 ${JSON.stringify(w).slice(0, 300)}`);
});

await check('以前の形で公開した HTML（ページの URL を持たない）：ボタンで画面が消えない・メニュー・戻る', async () => {
  const { published_html: now, blocks_json: doc } = (await svc(`/sites?id=eq.${site.id}&select=published_html,blocks_json`))[0]; const [top, about] = doc.pages;
  const OLD = `function lhpPage(e,id){\n  if(e)e.preventDefault();\n  document.querySelectorAll('.lhp-page').forEach(function(el){el.hidden=true;});\n  var pg=document.getElementById(id);if(pg)pg.hidden=false;\n  window.history.pushState({},'','#'+id);\n}\nwindow.addEventListener('DOMContentLoaded',function(){\n  var hash=window.location.hash.slice(1);\n  var startId=hash||'${top.id}';\n  lhpPage(null,startId);\n});\nwindow.addEventListener('popstate',function(){\n  var hash=window.location.hash.slice(1)||'${top.id}';\n  lhpPage(null,hash);\n});`;
  const a = now.indexOf('var LHP_FIRST='), end = "window.addEventListener('hashchange',lhpHash);", z = now.indexOf(end) + end.length;
  assert(a > 0 && z > a, '公開の HTML に、いまの切り替えが無い');
  const before = (now.slice(0, a) + OLD + now.slice(z)).replace(/<!--\/?lhp-page:\d+-->/g, '').replace(/,"path":"[^"]*"/g, '')
    .replace(/<a class="(lhp-nav[^"]*)" data-page="([^"]*)" href="[^"]*" onclick="lhpPage\(event,this\)">([^<]*)<\/a>/g, (_m, c, id, t) => `<button class="${c}" data-page="${id}" onclick="lhpPage(event,'${id}')">${t}</button>`);
  await svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ published_html: before }) });
  const p = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', reducedMotion: 'reduce' })).newPage(); p.on('pageerror', (e) => errors.push(e.message));
  const on = () => p.evaluate(() => [...document.querySelectorAll('.lhp-page')].filter((x) => !x.hidden).map((x) => x.id));
  const at = (id, what) => until(async () => JSON.stringify(await on()) === JSON.stringify([id]), `${what}`, 4000);
  await p.goto('about:blank'); await p.goto(url, { waitUntil: 'load' }); await at(top.id, '開いたとき'); await p.goBack(); eq(p.url(), 'about:blank', '戻るボタン 1 回で、前のページへ');
  await p.goto(url, { waitUntil: 'load' }); await p.locator('.lhp-btn-primary:visible').first().click(); await at(about.id, 'ボタンで、会社案内のページへ');
  await p.locator('.lhp-btn-cta:visible').first().click(); await at(top.id, 'ボタンで、トップのお問い合わせへ（画面が消えない）'); await p.goBack(); await at(about.id, '戻る');
  await p.goto('about:blank'); await p.goto(`${url}#${about.id}`, { waitUntil: 'load' }); await at(about.id, '# つきの URL で、2 ページ目を開く');
  eq((await fetch(`${url}/about`)).status, 404, 'ページの URL は、公開し直してから');
  await svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ published_html: now }) }); await p.close();
});

await check('画面のエラー（JavaScript の例外・小窓）が出ていない', async () => {
  eq(errors.filter((e) => !/ResizeObserver/.test(e)), [], '例外');
});
await browser.close();
console.log(`\n${okCount} OK${failures.length ? `／NG ${failures.length}：${failures.join('・')}` : ''}`);
process.exit(failures.length ? 1 : 0);
