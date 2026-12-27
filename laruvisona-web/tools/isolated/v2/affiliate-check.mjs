#!/usr/bin/env node
// 隔離環境 v2 で、アフィリエイトを通す：貼る → 記事に入る → 独自ドメインのサイトに出る（PR の表示つき）→ 押された数 → リンク切れ → 下書きの箱（HTTP・MCP）→ WordPress から移す。2026-12-28
//   LARUHP_V2_FAKE_WEB=1 で HP サービスを起動してから：
//   node tools/isolated/v2/affiliate-check.mjs --state <v2 の置き場所> [--keep] [--shots <置き場所>]
// 本番・本物の広告の会社には、一切つながない（広告のリンクは押しても開かないように、ブラウザの通信を止めている）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), SHOTS = opt('shots', '');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let okCount = 0; const failures = [];
async function check(name, fn) { try { await fn(); okCount++; console.log(`OK｜${name}`); } catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function until(fn, what, ms = 20_000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`${what}：${JSON.stringify(last)}`); await new Promise((r) => setTimeout(r, 250)); } }

const RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_aff_${RUN}`, UID = 741;
const token = (perm = 'admin') => mintToken(STATE, { lbUid: UID, email: `u${UID}@example.com`, cid: CO, perm, port: 9810 });
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
async function api(p, { method = 'GET', body, perm } = {}) {
  const res = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token(perm)}`, 'X-LARUHP-Client': 'app; screens=7', ...(method !== 'GET' ? { 'x-laru-cid': CO, 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* JSON でない */ }
  return { status: res.status, json, text };
}
await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(UID), p_larubot_user_id: UID, p_email: `u${UID}@example.com`, p_company_public_id: CO }) });
await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(UID) }) });
const PIC = '/studio/samples/daidokoro', seo = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const slug = `aff-${RUN}`, domain = `hitori-${RUN}.example`;
const design = { ink: '#2f2822', bg: '#fffefb', accent: '#8a5a2b', onAccent: '#ffffff', surface: '#faf5ec', line: '#e8dfd2', bodyScale: 1, bodyLeading: 1.95, bodyTracking: 0.015, headingScale: 1, headingTracking: 0.03, headingWeight: 600, space: 'normal', radius: 12, buttonShape: 'soft', titleRule: 'none', photoRatio: '4:3' };
const made = await svc('/rpc/laruhp_create_site', { method: 'POST', body: JSON.stringify({ p_company: CO, p_user: subFor(UID), p_limit: 5, p_name: 'ひとりの台所', p_slug: slug, p_industry: 'retail', p_seo: { ...seo, title: 'ひとりの台所', description: '一人暮らしの台所道具を、自分で使って確かめて書いています。' }, p_settings: { fontFamily: 'mincho', design },
  p_blocks: { v: 2, pages: [
    { id: 'home', name: 'トップ', path: '/', seo: { ...seo, title: 'ひとりの台所', description: '一人暮らしの台所道具の話' }, blocks: [
      { id: 'h', type: 'hero', data: { heading: '一人の台所は、\n狭いくらいがいい。', subheading: '使って半年たった道具だけを、書いています。', ctaText: '', ctaLink: '', bgImage: `${PIC}/room.t93.w1200.webp`, bgColor: '#ffffff', textColor: '#ffffff', compositionStyle: 'immersive' } },
      { id: 'n', type: 'news', data: { heading: '新しい記事', limit: '10', look: 'cards' } }] },
    { id: 'tools', name: '使っている物', path: '/tools', seo: { ...seo, title: '使っている物' }, blocks: [{ id: 'hd', type: 'heading', data: { text: '使っている物', subtext: '半年より長く使った物だけです。', align: 'center' } }, { id: 'c', type: 'aff-cards', data: { heading: '台所', items: [] } }, { id: 't', type: 'aff-table', data: { heading: '', table: '' } }] },
    { id: 'about', name: '書いている人', path: '/about', seo: { ...seo, title: '書いている人' }, blocks: [{ id: 'p', type: 'paragraph', data: { text: '一人暮らし 6 年目。台所の道具は、必ず半年使ってから書きます。', align: 'left' } }] },
  ] } }) });
const site = made.site; assert(site?.id, `サイトを作れない ${JSON.stringify(made).slice(0, 200)}`);
const A = `/api/sites/${site.id}/affiliate`;
const op = async (name, body = {}, perm) => { const r = await api(A, { method: 'POST', body: { op: name, ...body }, perm }); return r; };
const must = async (name, body) => { const r = await op(name, body); assert(r.status === 200, `${name} ${r.status} ${r.text.slice(0, 300)}`); return r.json; };
const post = async (title, content, o = {}) => { const r = await api(`/api/sites/${site.id}/posts`, { method: 'POST', body: { title, content, category: o.category ?? 'うつわ', published: o.published ?? true, published_at: o.date ?? '2026-12-20', image_url: o.image ?? null } }); assert(r.status === 200, `記事 ${r.status} ${r.text.slice(0, 200)}`); return r.json.post.id; };

const BODY = `引っ越した日に、つなぎのつもりで買った鉢を、もう 3 年使っています。いちばん出番が多いのは、ごはんでもサラダでもなく、**めん類**でした。

## 選ぶときに、大きさだけは間違えない

はじめに買った 21cm は、一人には大きすぎました。一人分なら 15cm。重ねてしまえるかどうかも、毎日のことなので効いてきます。粉引きの鉢 15cm は、うどんがちょうど一玉入ります。

## 洗いやすさは、高台で決まる

底の輪（高台）が高いと、伏せたときに水がたまりません。毎日洗う物なので、ここは見てから買いたい所です。内側に細かい線の入った鉢は、ごまや味噌が残りやすく、わたしは手放しました。

## まとめ

一枚目に買うなら、15cm の鉢。それで足りなくなってから、次を買えば十分です。`;
let hachi = '', P1 = '';

await check('はじめる：テーマと書いている人を入れると、道しるべが進む', async () => {
  const v0 = (await api(A)).json; eq([v0.started, v0.road.now], [false, 'theme'], '始める前');
  await must('profile', { theme: '一人暮らしの台所道具', reader: '一人暮らしの人', about: '一人暮らしの台所道具を、自分で使って確かめて書いています。', author: { name: 'mio', text: '一人暮らし 6 年目。台所の道具は、必ず半年使ってから書きます。', photo: `${PIC}/desk.t92.w1200.webp` } });
  P1 = await post('一人分の鉢を、3 年使って分かったこと', BODY, { image: `${PIC}/noodle.t89.w1200.webp` });
  await post('小さい台所の、まな板の置き場所', `流しの上に渡せる大きさが、いちばん使いやすかったです。\n\n${'毎日使う物なので、しまう場所から考えました。'.repeat(20)}`, { category: '包丁とまな板', date: '2026-12-12', image: `${PIC}/board.t88.w1200.webp` });
  await post('鉄のフライパンは、18cm から始める', `目玉焼き一つに、26cm は大きすぎました。\n\n${'油をなじませるのは、はじめの一回だけです。'.repeat(20)}`, { category: '鍋とフライパン', date: '2026-12-05', image: `${PIC}/pan.t89.w1200.webp` });
  const v = (await api(A)).json; eq([v.started, v.road.steps.map((s) => s.done).join()], [true, 'true,true,true,false,false,false,false'], 'テーマ・サイト・記事 3 本');
});
await check('貼る：読み取り（保存しない）→ 足す → 書いてある段落の下に、カードが入る', async () => {
  const code = '<a href="https://px.a8.net/svt/ejp?a8mat=3XK+1+2+3&a8ejpredirect=https%3A%2F%2Fitem.fake-shop.example%2Fbowl15" rel="nofollow">粉引きの鉢 15cm</a>\n<img border="0" width="1" height="1" src="https://www19.a8.net/0.gif?a8mat=3XK+1+2+3" alt="">';
  const read = await must('read', { text: code }); eq([read.ads[0].aspName, read.ads[0].name, read.ads[0].pixel], ['A8.net', '粉引きの鉢 15cm', true], '読み取り');
  const r = await must('add', { text: code, note: '3 年使って、週に 4 回は出しています。欠けは 1 回もありません。電子レンジには使えません。', photo: `${PIC}/bowls.t87.w1200.webp`, post: P1 });
  hachi = r.made[0]; assert(/粉引きの鉢 15cm は、うどんが/.test(r.placed.near), `入った所 ${r.placed.near}`);
  await must('add', { text: 'https://a.r10.to/hTest', into: hachi });
  const bad = await op('add', { text: 'https://www.amazon.co.jp/dp/B0ABCDEFGH' }); eq(bad.status, 400, 'ID の無い Amazon'); assert(/tag=/.test(bad.json.error), bad.json.error);
  const table = await must('table', { title: '一人分の鉢、2 つを比べた', cols: ['向いている料理', 'しまいやすさ', '3 年後'], rows: [{ item: hachi, name: '鉢 15cm', cells: ['めん・丼・サラダ', '重ねてしまえる', '欠けなし'] }, { name: '鉢 21cm', cells: ['大皿の料理', '棚に入らない', 'ふちが欠けた'] }] });
  await must('place', { post: P1, id: table.id, kind: 'table' });
  const s = (await svc(`/sites?id=eq.${site.id}&select=blocks_json`))[0].blocks_json;
  s.pages[1].blocks[1].data.items = [hachi]; s.pages[1].blocks[2].data.table = table.id;
  const put = await api(`/api/sites/${site.id}`, { method: 'PUT', body: { blocks_json: s } }); assert(put.status === 200, `節の保存 ${put.status} ${put.text.slice(0, 200)}`);
});
await check('権限：公開中の記事に出ている商品は、メンバーには直せない', async () => {
  const r = await op('item', { id: hachi, name: 'x' }, 'member'); eq(r.status, 403, 'メンバー');
  const ro = await op('profile', { theme: 'x' }, 'readonly'); eq(ro.status, 403, '閲覧のみ');
});
await check('独自ドメインが無いあいだは、公開しても広告を出さない', async () => {
  const pub = await api(`/api/sites/${site.id}/publish`, { method: 'POST', body: {} }); assert(pub.status === 200, `公開 ${pub.status} ${pub.text.slice(0, 300)}`);
  const h = await (await fetch(`${API}/hp/${slug}/post/${P1}`)).text();
  assert(h.includes('高台'), '記事が出ていない'); assert(!/px\.a8\.net|aff-card"|aff-notice"/.test(h), '広告が出ている');
  const t = await (await fetch(`${API}/hp/${slug}/tools`)).text(); assert(!/px\.a8\.net|class="aff-card/.test(t), '節の広告が出ている');
});
await svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ custom_domain: domain }) });

const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP *.example 127.0.0.1`] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', deviceScaleFactor: SHOTS ? 2 : 1 });
await ctx.route(/a8\.net|r10\.to|rakuten|amazon|googleapis|gstatic|larubot\.tokyo/, (r) => r.abort());
const base = `http://${domain}:3330`;
await check('独自ドメインで開く：PR の文・カード・表・書いている人・メニュー・サイトの下の文', async () => {
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const r = await p.goto(`${base}/post/${P1}`); eq(r.status(), 200, '記事');
  eq(await p.locator('.aff-notice').innerText(), 'この記事には、広告（PR）のリンクがあります。', 'はじめの文');
  const before = await p.evaluate(() => { const n = document.querySelector('.aff-notice').getBoundingClientRect().top, h = document.querySelector('h1').getBoundingClientRect().top; return n < h; }); assert(before, '題より上に出ていない');
  eq(await p.locator('.aff-card .aff-btn').allInnerTexts(), ['お店で見る', '楽天で見る'], 'ボタン');
  const a = p.locator('.aff-card .aff-btn').first(); eq([await a.getAttribute('rel'), await a.getAttribute('target')], ['sponsored nofollow noopener', '_blank'], 'リンクの属性');
  eq(await p.locator('.aff-px').count(), 2, '計測の画像（カードと表）');
  eq(await p.locator('.aff-table tbody tr').count(), 2, '表の行');
  assert((await p.locator('aside').innerText()).includes('mio'), '書いている人');
  assert((await p.locator('aside').innerText()).includes('このサイトは、広告のリンクから商品が売れると、報酬を受け取ることがあります。'), 'サイトの文');
  eq(await p.locator('header nav').first().locator('a').allInnerTexts(), ['トップ', '使っている物', '書いている人'], 'メニュー');
  eq(errs, [], '画面の誤り');
  if (SHOTS) { await p.waitForTimeout(500); eq(await p.evaluate(() => [...document.images].filter((x) => x.src.includes('/studio/') && x.complete && !x.naturalWidth).length), 0, '出ない写真'); await p.screenshot({ path: path.join(SHOTS, 'post-pc.png'), fullPage: true }); }
  await p.close();
  const q = await ctx.newPage(); await q.goto(`${base}/tools`); eq(await q.locator('.aff-notice').innerText(), 'このページには、広告（PR）のリンクがあります。', 'ページの文'); eq(await q.locator('.aff-card').count(), 1, 'ページのカード'); eq(await q.locator('.aff-page-foot').count(), 1, 'サイトの下');
  if (SHOTS) { await q.waitForTimeout(600); await q.screenshot({ path: path.join(SHOTS, 'tools-pc.png'), fullPage: true }); }
  // 開発サーバーは、独自ドメインの名前では画面の部品を配らない（本番では配る）ので、記事の一覧はパスの形で見る
  await q.goto(`${API}/hp/${slug}`); eq([await q.locator('.aff-notice').count(), await q.locator('.aff-page-foot').count()], [0, 1], 'トップ：はじめの文は無し・下の文だけ');
  if (SHOTS) { eq(await q.locator('.lhp-news-card').count(), 3, '記事の一覧'); await q.waitForTimeout(900); await q.screenshot({ path: path.join(SHOTS, 'top-pc.png'), fullPage: true }); }
  await q.close();
});
await check('スマホ：横にはみ出さない・押す所の大きさ', async () => {
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP', deviceScaleFactor: 2 }); await m.route(/a8\.net|r10\.to|googleapis|gstatic|larubot\.tokyo/, (r) => r.abort());
  const p = await m.newPage();
  for (const [u, n] of [[`/post/${P1}`, 'post-sp'], ['/tools', 'tools-sp']]) {
    await p.goto(`${base}${u}`);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - 390); assert(over <= 0, `${u} が ${over}px はみ出している`);
    const small = await p.evaluate(() => [...document.querySelectorAll('.aff-btn')].map((x) => x.getBoundingClientRect().height).filter((h) => h < 44)); eq(small, [], '小さいボタン');
    if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); }
  }
  await m.close();
});
await check('押された数：押すと数えられて、画面に出る', async () => {
  const p = await ctx.newPage(); await p.goto(`${base}/post/${P1}`);
  await p.evaluate(() => { document.querySelectorAll('a[data-aff]').forEach((a) => a.addEventListener('click', (e) => e.preventDefault())); });
  await p.locator('.aff-card .aff-btn').first().click(); await p.locator('.aff-card .aff-btn').nth(1).click();
  const v = await until(async () => { const x = (await api(A)).json; return x.stats.clicks >= 2 ? x : null; }, '押された数');
  eq([v.stats.byItem[hachi], v.stats.byPost[P1].clicks, v.used[hachi].posts.length, v.used[hachi].pages], [2, 2, 1, 1], '数と、使っている所');
  assert(v.stats.byPost[P1].views >= 1, '読まれた数');
  const bad = await fetch(`${API}/api/hp/aff-click`, { method: 'POST', body: JSON.stringify({ slug, token: '0'.repeat(64), ref: `${hachi}.0`, page: '/' }) }); eq(bad.status, 400, '印の無い知らせは数えない');
  await p.close();
});
await check('1 回直すと、公開し直さなくても、使っている所が全部替わる', async () => {
  await must('item', { id: hachi, name: '粉引きの鉢（15cm）', note: '直したひとこと' });
  for (const u of [`/post/${P1}`, '/tools']) { const h = await (await fetch(`${API}/hp/${slug}${u}`)).text(); assert(h.includes('直したひとこと') && h.includes('粉引きの鉢（15cm）'), `${u} が替わっていない`); }
  await must('item', { id: hachi, name: '粉引きの鉢 15cm', note: '3 年使って、週に 4 回は出しています。欠けは 1 回もありません。電子レンジには使えません。' });
});
await check('リンク切れ：お店のページが無くなった商品が分かる', async () => {
  await must('add', { text: '<a href="https://px.a8.net/svt/ejp?a8mat=G&a8ejpredirect=https%3A%2F%2Fitem.fake-shop.example%2Fgone1">無くなった商品</a>' });
  const r = await must('check'); eq(r.gone, ['無くなった商品'], '無い商品');
  const v = (await api(A)).json; eq(v.aff.items.map((x) => x.check?.state ?? null), ['gone', 'ok'], '様子');
});
await check('記事の本文にコードをそのまま貼っても、カードになる（Web・アプリの保存）', async () => {
  const id = await post('貼っただけの記事', '前の文です。\n\n<a href="https://a.r10.to/hPaste">ひのきのまな板 S</a>\n\n後の文です。', { published: false });
  const c = (await svc(`/news_posts?id=eq.${id}&select=content`))[0].content; assert(/^前の文です。\n\n\[商品カード：ひのきのまな板 S\]\(#card-[a-z0-9]{8}\)\n\n後の文です。$/.test(c), c);
});
await check('下書きの箱：合言葉で入る・公開されない・MCP でも入る・違う合言葉は断る', async () => {
  const k = await must('inbox', { on: true });
  const h = { Authorization: `Bearer ${k.key}`, 'Content-Type': 'application/json' };
  const g = await fetch(`${API}/api/hp/drafts`, { headers: h }); eq(g.status, 200, '見る'); const info = await g.json(); assert(info.products.some((p) => p.mark.includes(hachi)), '商品の印');
  const r = await fetch(`${API}/api/hp/drafts`, { method: 'POST', headers: h, body: JSON.stringify({ title: '小さい台所の、ごみ箱の置き方', content: `## 置く場所\n\n流しの下・棚の横・玄関の 3 つです。\n\n${info.products[0].mark}`, from: 'Muse', category: '台所' }) }); eq(r.status, 201, `入れる`);
  const d = await r.json(); eq(d.published, false, '公開されない');
  const mcp = async (msg, extra = {}) => { const x = await fetch(`${API}/api/hp/mcp/${k.key}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...extra }, body: JSON.stringify(msg) }); return { status: x.status, json: x.status === 202 ? null : await x.json() }; };
  eq((await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json.result.protocolVersion, '2025-06-18', 'MCP のはじめ');
  const c = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'create_draft', arguments: { title: 'まな板は、何枚いるか', content: '2 枚あれば足ります。肉と野菜で分けて、毎日洗っています。', from: 'ChatGPT' } } }); assert(/下書きに入れました/.test(c.json.result.content[0].text), JSON.stringify(c.json));
  eq((await fetch(`${API}/api/hp/mcp/${k.key}`)).status, 405, 'GET');
  const v = (await api(A)).json; eq(v.posts.filter((p) => p.from).map((p) => [p.title, p.from, p.published]).sort(), [['まな板は、何枚いるか', 'ChatGPT', false], ['小さい台所の、ごみ箱の置き方', 'Muse', false]].sort(), '届いた下書き');
  await must('inbox', { on: false }); eq((await fetch(`${API}/api/hp/drafts`, { headers: h })).status, 401, '止めたあと');
});
await check('WordPress：読める → 移す（下書き・写真・商品）→ まとめて公開 → 前の URL から新しい記事へ', async () => {
  const look = await must('wordpress', { url: 'https://blog.fake-shop.example/' }); eq([look.total, look.titles.length], [12, 10], '読める');
  await must('wordpress', { do: 'start', url: 'https://blog.fake-shop.example/' });
  const v = await until(async () => { const x = (await api(A)).json; return x.aff.wp?.state === 'done' ? x : null; }, '移し終わる', 90_000); eq([v.aff.wp.done, v.aff.wp.failed], [12, 0], '本数');
  const mine = v.posts.filter((p) => p.from === 'WordPress'); eq([mine.length, mine.filter((p) => p.published).length], [12, 0], '下書き'); assert(v.aff.items.some((x) => x.name === '前から使っている道具 12'), '本文の広告が、商品になっていない');
  const one = (await svc(`/news_posts?site_id=eq.${site.id}&title=eq.${encodeURIComponent('台所の話 3 & つづき')}&select=id,content,image_url,published_at`))[0];
  assert(/!\[写真 3\]\(/.test(one.content) && !one.content.includes('blog.fake-shop.example'), `写真 ${one.content}`); assert(one.published_at.startsWith('2025-03-10'), one.published_at);
  eq((await must('wordpress', { do: 'publish' })).published, 12, 'まとめて公開');
  const go = await fetch(`${API}/hp/${slug}/kitchen/post-3`, { redirect: 'manual' }); assert([301, 308].includes(go.status) && go.headers.get('location').endsWith(`/post/${one.id}`), `前の URL ${go.status} ${go.headers.get('location')}`);
});
await browser.close();
if (!argv.includes('--keep')) await svc(`/sites?id=eq.${site.id}`, { method: 'DELETE' }); else console.log(`残しました：${slug} ${domain} ${site.id} ${CO} post ${P1}`);
console.log(`\n${okCount} OK／${failures.length} NG`); process.exit(failures.length ? 1 : 0);
