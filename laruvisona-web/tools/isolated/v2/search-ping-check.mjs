#!/usr/bin/env node
// 隔離環境 v2：検索エンジンへの知らせ（IndexNow。lib/search-ping.ts）。2026-12-31
//   公開 → トップと 2 ページ目から先を知らせる → 続けて公開しても、同じページは送らない → 独自ドメインのサイトの記事は、そのドメインで → 鍵のファイルは、独自ドメインでも読める → 記事が変わった知らせ（larubot）で /articles も
//   node tools/isolated/v2/search-ping-check.mjs --state <v2 の置き場所>（LARUHP_V2_FAKE_WEB=1 で立てた環境。外へは出ない）
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { mintSecurityEvent, mintToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), WEB = opt('web', 'http://127.0.0.1:9860');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), ADMIN = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); } };
const eq = (a, b, w) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
const svc = async (p, init = {}) => { const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const got = async () => { const l = (await (await fetch(`${WEB}/__test`)).json()).indexnow ?? []; await fetch(`${WEB}/__test`, { method: 'POST' }); return l; };
const RUN = Date.now().toString(36), CO = `cmp_ping_${RUN}`, id = crypto.randomUUID(), hidden = crypto.randomUUID(), DOMAIN = `shop-${RUN}.example.com`, slug = `ping-${RUN}`;
const page = (n, p) => ({ id: `p${n}`, name: n === 1 ? 'トップ' : 'お品書き', path: p, seo: { title: '見本', description: '見本', keywords: '', ogImage: '' }, blocks: [{ id: `t${n}`, type: 'text', data: { heading: '見本', body: '本文です。' } }] });
await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_source: 'manual' }) });
await svc('/sites', { method: 'POST', body: JSON.stringify([{ id, company_public_id: CO, name: '見本', slug, published: false, blocks_json: { v: 2, pages: [page(1, '/'), page(2, '/menu')] }, settings_json: {} }, { id: hidden, company_public_id: CO, name: '見せないサイト', slug: `${slug}-h`, published: true, blocks_json: [], settings_json: { noIndex: true } }]) });
const publish = async () => { const r = await fetch(`${API}/api/sites/${id}/publish`, { method: 'POST', headers: { Authorization: `Bearer ${mintToken(STATE, { lbUid: 101, cid: CO, perm: 'admin' })}`, 'x-laru-cid': CO, 'Content-Type': 'application/json' }, body: '{}' }); return { status: r.status, json: await r.json() }; };
const sweep = async () => { const r = await fetch(`${API}/api/cron/search-ping`, { method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` } }); return { status: r.status, json: await r.json() }; };
await got();
await check('はじめての公開：トップと、2 ページ目から先を、まとめて 1 回で知らせる。続けて公開しても、同じページは送らない', async () => {
  const a = await publish(); eq([a.status, a.json.indexnow], [200, 'sent'], JSON.stringify(a.json).slice(0, 300)); const l = await got(), base = new URL(API);
  eq(l.map((x) => [x.host, x.urls, x.key]), [[base.host, [`${API}/hp/${slug}`, `${API}/hp/${slug}/menu`], true]], '送ったもの'); const b = await publish(); eq([b.json.indexnow, (await got()).length], ['skipped_recent', 0], '続けて公開');
});
await check('独自ドメインのサイトの記事は、そのドメインで知らせる。下書きと、検索に出さないサイトの記事は送らない', async () => {
  await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ custom_domain: DOMAIN }) }); await sweep(); await got(); const at = new Date().toISOString();
  const posts = await svc('/news_posts', { method: 'POST', body: JSON.stringify([{ site_id: id, title: '出した記事', content: '本文', published: true, updated_at: at }, { site_id: id, title: '下書き', content: '本文', published: false, updated_at: at }, { site_id: hidden, title: '見せない', content: '本文', published: true, updated_at: at }]) });
  const r = await sweep(); eq([r.status, r.json.posts >= 2, r.json.sent, r.json.failed], [200, true, 1, 0], JSON.stringify(r.json)); const l = await got(); eq(l.map((x) => [x.host, x.urls, x.keyLocation]), [[DOMAIN, [`https://${DOMAIN}/post/${posts[0].id}`], `https://${DOMAIN}/indexnow-key.txt`]], '送ったもの');
  eq((await sweep()).json.sent, 0, '同じ記事は、もう送らない');
});
await check('鍵のファイルは、独自ドメインでも読める（中身は、会社のサーバーのものと同じ）', async () => {
  const read = (host) => new Promise((ok, no) => http.get(`${API}/indexnow-key.txt`, { headers: { host } }, (r) => { let t = ''; r.on('data', (c) => { t += c; }); r.on('end', () => ok([r.statusCode, t.trim()])); }).on('error', no));
  const key = fs.readFileSync(new URL('../../../public/indexnow-key.txt', import.meta.url), 'utf8').trim(), a = await read(DOMAIN); eq([a[0], a[1] === key, (await read(new URL(API).host))[1] === key], [200, true, true], '鍵');
});
await check('LARU SEO の記事が変わった知らせ（larubot）：いま記事を出しているサイトの住所で知らせる', async () => {
  const s = (await svc(`/sites?id=eq.${id}&select=settings_json`))[0].settings_json; await svc(`/sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ settings_json: { ...s, laruseoTarget: { base: `https://${DOMAIN}`, redirects: true, seo: true, at: new Date().toISOString() } } }) }); await got();
  const r = await fetch(`${API}/api/laru/events`, { method: 'POST', headers: { 'content-type': 'application/secevent+jwt' }, body: mintSecurityEvent(STATE, { port: 9810, type: 'https://larubot.tokyo/events/content-changed', body: { cid: CO, service: 'seo', slug: 'gaiheki-tosou' } }) }); eq(r.status, 202, '知らせ');
  let l = []; for (let i = 0; i < 20 && !l.length; i++) { await new Promise((x) => setTimeout(x, 300)); l = await got(); } eq(l.map((x) => x.urls), [[`https://${DOMAIN}/articles/gaiheki-tosou`]], '送ったもの');
});
await svc(`/news_posts?site_id=in.(${id},${hidden})`, { method: 'DELETE' }); await svc(`/sites?id=in.(${id},${hidden})`, { method: 'DELETE' }); await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'DELETE' });
console.log(ng.length ? `NG ${ng.length} 件（OK ${good} 件）` : `すべて OK（${good} 件）`); process.exit(ng.length ? 1 : 0);
