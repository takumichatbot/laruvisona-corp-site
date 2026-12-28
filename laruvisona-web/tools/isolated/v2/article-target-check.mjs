#!/usr/bin/env node
// 隔離環境 v2 で、LARU SEO の記事の公開先（会社で 1 つのサイト）を、公開から削除まで通す。2026-12-23
// （larubot.tokyo 側の 41 回目の返事の 2 章。決まりは lib/hp-account/article-target.ts）
//
//   HP を LARUHP_V2_ARTICLES=1 で立てる（isolated-v2.sh api-start。偽物の larubot は fake-larubot-seo.mjs つき）：
//   node tools/isolated/v2/article-target-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
//
// 流れ：会社を 1 つ作り、サイトを 2 つ。アプリと同じ口（/api/app/do）で公開 → 偽物の larubot に、会社の ID で登録が届く →
// larubot の側で LARU SEO が付く → larubot の記事の URL が HP の記事のページへ 301 され、HP は 200 で出す（行ったり来たりしない）→
// サイトを替える・非公開・記事を切る・larubot が落ちている・削除・1 日 1 回の合わせ直し。本番には一切つながない。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const ORIGIN = opt('origin', 'https://hp.test');   // HP の NEXT_PUBLIC_APP_URL（isolated-v2.sh の LARUHP_V2_ARTICLES=1）
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const ADMIN_SECRET = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();

let okCount = 0; const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function until(fn, what, ms = 15_000) { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`${what}（${JSON.stringify(last)?.slice(0, 300)}）`); await new Promise((r) => setTimeout(r, 300)); } }

const RUN = crypto.randomBytes(3).toString('hex');
const CO = `cmp_art_${RUN}`;
const UID = 731;
const token = mintToken(STATE, { lbUid: UID, email: `u${UID}@example.com`, cid: CO, perm: 'admin', port: Number(new URL(LARUBOT).port) });
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
async function api(p, { method = 'GET', body } = {}) {
  const res = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, 'X-LARUHP-Client': 'app; screens=4', ...(method !== 'GET' ? { 'x-laru-cid': CO, 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* JSON でない */ }
  return { status: res.status, json, text };
}
const screen = async (name, params) => { const r = await api(`/api/app/screens/${name}?${new URLSearchParams(params)}`); assert(r.status === 200, `${name} ${r.status} ${r.text.slice(0, 200)}`); return r.json; };
const run = (name, params, method = 'POST', values = {}) => api(`/api/app/do/${name}?${new URLSearchParams(params)}`, { method, body: { values } });
const act = async (name, params, method = 'POST', values = {}) => { const r = await run(name, params, method, values); assert(r.status === 200, `${name} ${r.status} ${r.text.slice(0, 300)}`); return r.json; };
const notes = (sc) => (sc.blocks ?? []).flatMap((b) => (b.type === 'note' ? [b.text] : []));
const buttons = (sc) => [...(sc.actions ?? []), ...(sc.blocks ?? []).flatMap((b) => (b.type === 'buttons' ? b.items : []))];
const seoTest = async (body) => { const r = await fetch(`${LARUBOT}/__test/seo`, { method: 'POST', body: JSON.stringify(body) }); assert(r.status === 200, `偽物の larubot の用意 ${r.status}`); };
const seoState = async () => (await fetch(`${LARUBOT}/__test/seo?cid=${CO}`)).json();
const row = async (id) => (await svc(`/sites?id=eq.${id}&select=published,settings_json,slug`))[0];
const markOf = async (id) => (await row(id))?.settings_json?.laruseoTarget ?? null;
const page = (p) => fetch(`${API}${p}`, { redirect: 'manual' });
/** larubot の側の記事の URL を開いた人が、どこへ行き着くか（HP の住所は、手元のサーバーで開く）。たどった道を返す */
async function follow(start, max = 5) {
  const hops = []; let url = start;
  for (let i = 0; i < max; i++) {
    const res = await fetch(url.startsWith(ORIGIN) ? `${API}${url.slice(ORIGIN.length)}` : url, { redirect: 'manual' });
    hops.push(`${res.status} ${url}`);
    const to = res.headers.get('location');
    // 見出しの、折り返しの印（lib/phrase.ts）は外して見る
    if (res.status < 300 || res.status >= 400 || !to) return { hops, status: res.status, url, text: (await res.text()).replaceAll('\u200b', '').replaceAll(' data-ph', '') };
    if (to.startsWith('https://larubot.test')) return { hops: [...hops, `→ ${to}`], status: res.status, url: to, text: '' };
    url = to;
  }
  throw new Error(`転送が終わらない：${hops.join(' ／ ')}`);
}

// ── 見本：会社を 1 つ（LARU HP のプランに LARU SEO は含まない・サイトは 2 つまで）。サイトを 2 つ ──
await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(UID), p_larubot_user_id: UID, p_email: `u${UID}@example.com`, p_company_public_id: CO }) });
await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot', subscription_status: 'active', billing_sub: subFor(UID) }) });
const mk = async (name, slug) => {
  const made = await svc('/rpc/laruhp_create_site', { method: 'POST', body: JSON.stringify({ p_company: CO, p_user: subFor(UID), p_limit: 3, p_name: name, p_slug: slug, p_industry: 'reform', p_seo: { title: name, description: `${name}のサイト` }, p_settings: {},
    p_blocks: [{ id: 'b-hero', type: 'hero', data: { heading: name, subheading: '住まいの相談', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111' } }, { id: 'b-contact', type: 'contact', data: { heading: 'お問い合わせ', subtext: '', fields: ['name', 'email', 'message'], buttonText: '送信する' } }] }) });
  assert(made.site?.id, `サイトを作れない ${JSON.stringify(made).slice(0, 200)}`);
  return { id: made.site.id, slug, name, base: `${ORIGIN}/hp/${slug}` };
};
const A = await mk('さくら工務店', `art-a-${RUN}`);
await new Promise((r) => setTimeout(r, 1100));   // 作った順を、はっきりさせる
const B = await mk('さくら工務店 駅前店', `art-b-${RUN}`);
await seoTest({ cid: CO, seo: false });
// 開発サーバーは、はじめて開くページを組み立てるのに時間がかかる（公開のあとの「サイトが開けるか」の確かめが、時間切れにならないように先に開いておく）
for (const p of [`/hp/${A.slug}`, `/hp/${A.slug}/articles`, `/hp/${A.slug}/articles/first-article`, `/hp/${A.slug}/sitemap.xml`]) await fetch(`${API}${p}`, { redirect: 'manual' }).catch(() => undefined);
const publish = async (s) => {
  const pub = await screen('hp.publish', { site: s.id });
  const a = buttons(pub).find((x) => /site\.publish/.test(x.path ?? ''));
  assert(a, '公開のボタンが無い');
  const r = await api(a.path, { method: a.method, body: { ...(a.body ?? {}), values: {} } });
  assert(r.status === 200, `公開 ${r.status} ${r.text.slice(0, 300)}`);
};
const reg = (s) => ({ site_id: s.id, canonical_base: s.base, article_path: '/articles/{slug}', state: 'active' });

await check('公開：LARU SEO がまだ無い会社でも、会社の ID で登録しておく。サイトの見え方は変えない', async () => {
  const before = (await seoState()).calls.length;
  await publish(A);
  const st = await until(async () => { const s = await seoState(); return s.calls.length > before && s; }, '公開のあと、登録が届かない');
  const call = st.calls.at(-1);
  eq([call.auth, call.status, call.body], [true, 200, { cid: CO, site_id: A.id, canonical_base: A.base, article_path: '/articles/{slug}', replace: true }], '登録の本文（会社の ID・サイト・住所。action なし・public_id なし）');
  eq(st.registration, { ...reg(A), redirects_to_hp: false }, 'larubot の側の登録');
  const mark = await until(() => markOf(A.id), 'サイトに印が付かない');
  eq([mark.base, mark.redirects, mark.seo], [A.base, false, false], '印');
  const html = await (await page(`/hp/${A.slug}`)).text();
  assert(!html.includes('laru-seo-articles') && !html.includes('embed/blog.js'), 'LARU SEO の無い会社のサイトに、記事の一覧が出ている');
  eq((await page(`/hp/${A.slug}/articles`)).status, 404, '記事の一覧のページ');
  eq((await page(`/hp/${A.slug}/articles/first-article`)).status, 404, '記事のページ');
  const sc = await screen('hp.laru', { site: A.id });
  assert(!notes(sc).some((t) => /ページとして公開/.test(t)), `まだ公開していないのに、公開先の案内が出ている ${JSON.stringify(notes(sc))}`);
});

await check('larubot で LARU SEO が付いた：larubot の記事の URL は HP のページへ 301。HP は、そのまま 200 で出す（送り返さない）', async () => {
  await seoTest({ cid: CO, seo: true });
  const end = await follow(`${LARUBOT}/blog/${CO}/first-article`);
  eq(end.hops, [`301 ${LARUBOT}/blog/${CO}/first-article`, `200 ${A.base}/articles/first-article`], 'たどった道');
  assert(end.text.includes('<h1>はじめての外壁塗装で知っておきたいこと</h1>') && end.text.includes('築 10 年がひとつの目安です'), '記事の本文が HTML に入っていない');
  assert(end.text.includes(`<link rel="canonical" href="${A.base}/articles/first-article">`), `canonical がこのサイトの記事の住所でない ${end.text.match(/<link rel="canonical"[^>]*>/)?.[0]}`);
  // 記事の部品（2026-12-23）：class つきで読み、札は文字にしない。本文が絵から始まる記事は、上の絵（縮小版）を出さない。部品の見た目は、ページの中に入れる
  assert(end.text.includes('<ul class="laru-cards">') && end.text.includes('<details class="laru-faq"><summary><h3 class="laru-q">') && end.text.includes('<nav class="laru-toc" aria-label="目次">'), '記事の部品（カード・よくある質問・目次）が、本文に無い');
  assert(!/&lt;\/?(?:h1|h2|div|p|ul)\b/.test(end.text), `本文に、札が文字で出ている ${end.text.match(/&lt;[^&]{0,40}/)?.[0]}`);
  assert(!end.text.includes('class="thumb"') && !end.text.includes('first_thumb.webp') && end.text.includes('<meta property="og:image" content="https://img.larubot.test/first.webp">'), '本文が絵から始まるのに、上の絵（縮小版）を出している／SNS の絵が縮小版');
  assert(end.text.includes('ul.laru-cards[class]>li{') && end.text.includes('.body{--laru-accent:var(--accent);'), '記事の部品の見た目（CSS）が、ページに入っていない');
  assert(/<meta name="robots" content="index,follow/.test(end.text), `検索に出す印が無い ${end.text.match(/<meta name="robots"[^>]*>/)?.[0]}`);
  assert(end.text.includes('"path":"/articles/first-article"') && end.text.includes('/api/pageview'), '検索から記事に直接来た人が、サイトの訪問に数えられない');
  const list = await page(`/hp/${A.slug}/articles`);
  const listHtml = await list.text();
  eq(list.status, 200, '記事の一覧のページ');
  assert(listHtml.includes(`href="${A.base}/articles/second-article"`), '一覧から、記事のページへつながっていない');
});

await check('気づいて合わせる：記事のページが開かれたら、印を合わせ、サイトに記事の一覧（コラム）と一覧のページへのつなぎを出す', async () => {
  const mark = await until(async () => { const m = await markOf(A.id); return m?.redirects === true && m; }, '印が、LARU SEO の付いた様子にならない');
  eq([mark.seo, (await row(A.id)).settings_json.laruseoOwn], [true, true], '印と、記事の一覧を出す入切');
  const html = await until(async () => { const t = await (await page(`/hp/${A.slug}`)).text(); return t.includes('laru-seo-articles') && t; }, 'サイトに、記事の一覧の置き場が出ない');
  assert(html.includes(`<a href="${A.base}/articles">コラムの一覧へ</a>`), '記事の一覧のページへのつなぎが無い');
  const map = await (await page(`/hp/${A.slug}/sitemap.xml`)).text();
  assert(map.includes(`<loc>${A.base}/articles/first-article</loc>`) && map.includes(`<loc>${A.base}/articles</loc>`), 'サイトマップに、記事が載っていない');
  const sc = await screen('hp.laru', { site: A.id });
  assert(notes(sc).includes('LARU SEO の記事は、このサイトのページとして公開しています。'), `画面の案内 ${JSON.stringify(notes(sc))}`);
  const toggle = (sc.blocks ?? []).find((b) => b.type === 'form')?.fields.find((f) => f.key === 'articles');
  eq(toggle?.value, true, '「記事の一覧を出す」の入切');
});

await check('2 つ目のサイトを公開しても、公開先は先に登録したサイトのまま。2 つ目のサイトの画面に、どのサイトかと「このサイトに替える」が出る', async () => {
  const before = (await seoState()).calls.length;
  await publish(B);
  const st = await until(async () => { const s = await seoState(); return s.calls.length > before && s; }, '公開のあと、登録が届かない');
  eq([st.calls.at(-1).body.site_id, st.registration.site_id], [A.id, A.id], '登録は 1 つ目のサイトのまま');
  eq(await markOf(B.id), null, '2 つ目のサイトに印が付いている');
  eq((await page(`/hp/${B.slug}/articles/first-article`)).status, 404, '公開先でないサイトの記事のページ');
  const sc = await screen('hp.laru', { site: B.id });
  assert(notes(sc).some((t) => t.startsWith(`LARU SEO の記事は、いま「${A.name}」のページとして公開しています`)), `画面の案内 ${JSON.stringify(notes(sc))}`);
  assert(buttons(sc).some((b) => b.label === 'このサイトに替える' && b.confirm), '替えるボタン（確かめつき）が無い');
});

await check('「このサイトに替える」：登録が替わり、前のサイトの記事の URL を開いた人は、新しい URL へ送られる（途中に残さない転送）', async () => {
  const sc = await screen('hp.laru', { site: B.id });
  const b = buttons(sc).find((x) => x.label === 'このサイトに替える');
  const r = await api(b.path, { method: b.method, body: { values: {} } });
  assert(r.status === 200 && r.json.message === '記事を公開するサイトを替えました。', `替える ${r.status} ${r.text.slice(0, 300)}`);
  assert(notes(r.json.screen).includes('LARU SEO の記事は、このサイトのページとして公開しています。'), '替えたあとの画面');
  const st = await seoState();
  eq([st.calls.at(-1).body, st.registration], [{ cid: CO, site_id: B.id, canonical_base: B.base, article_path: '/articles/{slug}', replace: true }, { ...reg(B), redirects_to_hp: true }], '登録');
  eq([await markOf(A.id), (await markOf(B.id))?.redirects], [null, true], '印は新しいサイトだけ');
  // 前のサイト（手元には、前の答えの控えがあった）
  const old = await page(`/hp/${A.slug}/articles/first-article`);
  eq([old.status, old.headers.get('location'), old.headers.get('cache-control')], [301, `${B.base}/articles/first-article`, 'no-store'], '前のサイトの記事の URL');
  const oldList = await page(`/hp/${A.slug}/articles`);
  eq([oldList.status, oldList.headers.get('location')], [301, `${B.base}/articles`], '前のサイトの一覧の URL');
  const end = await follow(`${LARUBOT}/blog/${CO}/second-article`);
  eq(end.hops, [`301 ${LARUBOT}/blog/${CO}/second-article`, `200 ${B.base}/articles/second-article`], 'larubot の URL からたどった道');
  const home = await until(async () => { const t = await (await page(`/hp/${A.slug}`)).text(); return !t.includes('コラムの一覧へ') && t; }, '前のサイトに、一覧のページへのつなぎが残っている');
  assert(home.includes('laru-seo-articles'), '前のサイトの記事の一覧（コラム）まで消えた');
});

await check('公開先のサイトを非公開にする：ページが消える前に、会社のほかの公開中のサイトへ移す', async () => {
  const before = (await seoState()).calls.length;
  await act('site.unpublish', { site: B.id });
  const st = await seoState();
  eq(st.calls.slice(before).map((c) => [c.body.site_id, c.body.action ?? 'register', c.status]), [[A.id, 'register', 200]], '非公開の前に送ったもの');
  eq([st.registration.site_id, (await row(B.id)).published, await markOf(B.id), (await markOf(A.id))?.base], [A.id, false, null, A.base], '登録と印');
  const end = await follow(`${LARUBOT}/blog/${CO}/first-article`);
  eq(end.hops.at(-1), `200 ${A.base}/articles/first-article`, 'larubot の URL の行き先');
});

await check('「記事の一覧を出す」を切る：保存の前に公開先を止める。larubot の URL は larubot のページのまま開ける。入れ直すと戻る', async () => {
  const before = (await seoState()).calls.length;
  const off = await act('site.laru', { site: A.id }, 'PATCH', { articles: false });
  assert(/保存しました/.test(off.message), `保存 ${JSON.stringify(off).slice(0, 200)}`);
  const st = await seoState();
  eq(st.calls.slice(before).map((c) => [c.body.site_id, c.body.action, c.body.reason]), [[A.id, 'deactivate', 'seo_disabled']], '保存の前に送ったもの');
  eq([st.registration.state, st.registration.redirects_to_hp, await markOf(A.id)], ['inactive', false, null], '登録と印');
  eq((await fetch(`${LARUBOT}/blog/${CO}/first-article`, { redirect: 'manual' })).status, 200, 'larubot の側の記事のページ');
  eq((await page(`/hp/${A.slug}/articles/first-article`)).status, 404, 'HP の記事のページ');
  const html = await until(async () => { const t = await (await page(`/hp/${A.slug}`)).text(); return !t.includes('laru-seo-articles') && t; }, 'サイトに、記事の一覧が残っている');
  assert(html, 'サイトのページ');
  await act('site.laru', { site: A.id }, 'PATCH', { articles: true });
  await until(async () => (await seoState()).registration.redirects_to_hp === true, '入れ直しても、公開先に戻らない');
  await until(async () => (await markOf(A.id))?.redirects === true, '印が戻らない');
  eq((await follow(`${LARUBOT}/blog/${CO}/first-article`)).hops.at(-1), `200 ${A.base}/articles/first-article`, '入れ直したあとの行き先');
});

await check('larubot に届かないとき：LARU SEO を使っている会社は、非公開を待ってもらう（わけを言う。サイトは公開のまま）。直ったら、できる', async () => {
  await seoTest({ down: true });
  const held = await run('site.unpublish', { site: A.id });
  assert(held.status === 503 && /記事の公開先の切り替えができなかったため、非公開を保留しました/.test(held.text), `待ってもらう答え ${held.status} ${held.text.slice(0, 200)}`);
  eq([(await row(A.id)).published, (await page(`/hp/${A.slug}/articles/first-article`)).status], [true, 200], '公開のまま・記事も開ける');
  await seoTest({ down: false });
  const before = (await seoState()).calls.length;
  await act('site.unpublish', { site: A.id });
  const st = await seoState();
  eq(st.calls.slice(before).map((c) => [c.body.action, c.body.reason]), [['deactivate', 'site_unpublished']], '非公開の前に送ったもの');
  eq([(await row(A.id)).published, await markOf(A.id), st.registration.redirects_to_hp], [false, null, false], '非公開・印なし');
});

await check('削除：公開し直して公開先に戻ったサイトを消すと、その前に登録をしまう（retire）', async () => {
  await publish(A);
  await until(async () => (await markOf(A.id))?.redirects === true, '公開し直しても、公開先に戻らない');
  const before = (await seoState()).calls.length;
  const gone = await act('site.remove', { site: A.id }, 'POST', { word: '削除' });
  assert(gone, '削除');
  const st = await seoState();
  eq(st.calls.slice(before).map((c) => [c.body.site_id, c.body.action, c.body.reason, c.status]), [[A.id, 'retire', 'site_deleted', 200]], '削除の前に送ったもの');
  eq([(await svc(`/sites?id=eq.${A.id}&select=id`)).length, st.registration.state], [0, 'retired'], 'サイトは消え、登録はしまわれた');
});

await check('1 日 1 回の合わせ直し：公開中のサイトのある会社を、登録し直す（そのとき届かなかった分を拾う）', async () => {
  // 登録の届かない間に公開した
  await seoTest({ down: true });
  await publish(B);
  await new Promise((r) => setTimeout(r, 6000));
  eq(await markOf(B.id), null, '届いていないのに、印が付いた');
  await seoTest({ down: false });
  const r = await fetch(`${API}/api/cron/company-sites`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN_SECRET}` } });
  const n = await r.json();
  // （この置き場所には、ほかの確かめの会社も残っている。偽物の larubot が知らない会社は 404＝failed に数える）
  assert(r.status === 200 && n.companies >= 1 && n.done >= 1 && n.redirects >= 1 && typeof n.failed === 'number', `合わせ直しの答え ${r.status} ${JSON.stringify(n)}`);
  const st = await seoState();
  eq([st.registration.site_id, st.registration.redirects_to_hp, (await markOf(B.id))?.redirects], [B.id, true, true], '登録と印');
  eq((await follow(`${LARUBOT}/blog/${CO}/first-article`)).hops.at(-1), `200 ${B.base}/articles/first-article`, 'larubot の URL の行き先');
  eq((await fetch(`${API}/api/cron/company-sites`, { method: 'POST' })).status, 401, '鍵の無い呼び出し');
});

await check('larubot で LARU SEO が外れた：記事の一覧が開かれたら気づいて、サイトから一覧へのつなぎを消す。付け直したら、送り直さなくても戻る', async () => {
  assert((await (await page(`/hp/${B.slug}`)).text()).includes('コラムの一覧へ'), '外れる前：サイトに、一覧へのつなぎがある');
  await seoTest({ cid: CO, seo: false });
  // （記事は、手元の控えのある 5 分のあいだは出ることがある。控えの無い道で確かめる）
  eq((await page(`/hp/${B.slug}/articles?page=2`)).status, 404, 'LARU SEO の無くなった会社の記事の一覧');
  // （気づいて合わせ直すのは、同じ会社で 1 分に 1 回まで。開かれるたびに確かめる）
  const mark = await until(async () => { await page(`/hp/${B.slug}/articles?page=2`); const m = await markOf(B.id); return m?.redirects === false && m; }, '印が、外れた様子にならない', 80_000);
  eq(mark.seo, false, '印');
  await until(async () => !(await (await page(`/hp/${B.slug}`)).text()).includes('コラムの一覧へ'), 'サイトに、一覧へのつなぎが残っている');
  eq((await seoState()).registration.site_id, B.id, '登録はそのまま（付いたら、また公開先になる）');
  await seoTest({ cid: CO, seo: true });
  eq((await follow(`${LARUBOT}/blog/${CO}/first-article`)).hops.at(-1), `200 ${B.base}/articles/first-article`, '付け直したあとの行き先');
  await until(async () => { await page(`/hp/${B.slug}/articles/first-article`); return (await markOf(B.id))?.redirects === true; }, '付け直したあと、印が戻らない', 80_000);
});

await check('印はサーバーだけが書く：複製したサイトには写さない。画面からの保存では変えられない', async () => {
  const copy = await act('site.duplicate', { site: B.id });
  const copyId = copy.open?.params?.site;
  assert(copyId, `複製 ${JSON.stringify(copy).slice(0, 200)}`);
  const copied = await row(copyId);
  eq([copied.settings_json.laruseoTarget ?? null, copied.published, copied.settings_json.laruseoOwn], [null, false, true], '複製したサイト（印なし・非公開・ほかの設定はそのまま）');
  const evil = await api(`/api/sites/${B.id}`, { method: 'PUT', body: { settings_json_patch: { laruseoTarget: { base: 'https://evil.example', redirects: true, seo: true, at: '' } } } });
  eq([evil.status, (await markOf(B.id)).base], [200, B.base], '保存しても、印は前のまま');
  eq((await seoState()).registration.site_id, B.id, '登録も前のまま');
});

// 片づけ：作ったサイト・会社の契約を消す（ほかの確かめの数に入らないように）
await svc(`/sites?company_public_id=eq.${CO}`, { method: 'DELETE' }).catch(() => undefined);
await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'DELETE' }).catch(() => undefined);

console.log(`\n${okCount} 件 OK・${failures.length} 件 NG`);
if (failures.length) { console.log(failures.map((f) => `NG：${f}`).join('\n')); process.exit(1); }
console.log('すべて OK');
