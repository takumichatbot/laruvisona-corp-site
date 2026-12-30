#!/usr/bin/env node
/*
  隔離環境 v2：LARU HP が出すメールを、本物の HP のサーバーで全部通す（2026-12-22）。メールは偽物の Resend（:9850）に届くだけで、1 通も外へ出ない。
    node tools/isolated/v2/fake-resend.mjs &            … 先に立てる
    LARUHP_V2_FAKE_RESEND=1 isolated-v2.sh api-start     … HP のサーバーを、偽物の Resend 向きで立てる
    node tools/isolated/v2/mail-check.mjs --state <v2 の置き場所>
  確かめること：問い合わせ（店・お客さま）と届いた／戻ってきたの知らせ・CRM の返信・予約（確定・リマインダー）・注文・ニュースレター（リンク・開封・クリック・配信停止）・
  ステップ配信・公開のお知らせ・会員のパスワード再設定・データの書き出し・お問い合わせ・週次レポート・契約が終わったとき・Resend の設定の確かめ
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330'); const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810'); const RESEND = opt('resend', 'http://127.0.0.1:9850');
const OUT = opt('out', '');
for (const u of [API, PGRST, LARUBOT, RESEND]) if (new URL(u).hostname !== '127.0.0.1') throw new Error('手元（127.0.0.1）だけ');
const read = (f) => fs.readFileSync(path.join(STATE, f), 'utf8').trim();
const SECRET = read('internal-jwt-secret'), ADMIN = read('admin-secret'), CRON = read('retention-secret');

let okCount = 0; const failures = [];
async function check(name, fn) { try { await fn(); okCount++; console.log(`OK｜${name}`); } catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const RUN = crypto.randomBytes(3).toString('hex');
const CO = `cmp_mail_${RUN}`;
const UID = 700_000 + crypto.randomInt(100_000) * 2;   // 週次レポートは人ごと・週ごとに 1 通なので、毎回ちがう人にする
const P = { admin: { uid: UID, cid: CO, perm: 'admin' }, staff: { uid: UID + 1, cid: CO, perm: 'member' } };
const mailOf = (who) => `u${who.uid}@example.com`;
const token = (who) => mintToken(STATE, { lbUid: who.uid, email: mailOf(who), cid: who.cid, perm: who.perm, port: Number(new URL(LARUBOT).port) });
async function svc(p, init = {}) {
  const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
}
const row = (p, b) => svc(p, { method: 'POST', body: JSON.stringify(b) }).then((r) => r[0]);
async function api(p, { who, method = 'GET', body, headers = {}, app = false } = {}) {
  const h = { ...headers }; if (app) h['X-LARUHP-Client'] = 'app; screens=2';
  if (who) h.Authorization = `Bearer ${token(who)}`; if (who && method !== 'GET') h['x-laru-cid'] = who.cid;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(p.startsWith('http') ? p : `${API}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* HTML など */ }
  return { status: r.status, json, text, headers: r.headers };
}
const cron = (p, key = ADMIN, body) => api(p, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body });
const inbox = async () => (await (await fetch(`${RESEND}/__test`)).json()).mails;
const clear = () => fetch(`${RESEND}/__test`, { method: 'DELETE' });
const event = (id, type) => fetch(`${RESEND}/__test/event`, { method: 'POST', body: JSON.stringify({ id, type }) }).then((r) => r.json());
const to = (list, addr) => list.filter((m) => m.to.includes(addr));
const kept = [];
const keep = (name, m) => { if (m) kept.push([name, m]); return m; };
const hrefs = (html) => [...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1].replaceAll('&amp;', '&'), m[2]]);
const press = (a, who, values = {}) => api(a.path, { who, method: a.method, app: true, body: { ...(a.body ?? {}), values } });
const formOf = (sc, id) => (sc.json?.blocks ?? []).find((b) => b.type === 'form' && (!id || b.id === id));

// ── 見本の会社：管理者（作った人）と担当者。有料のプラン・公開中のサイト ──
await clear();
await cron('/api/cron/mail-setup?apply=1');   // 受け口を動かしておく（前の回が途中で終わると、止まったままのことがある）
await fetch(`${LARUBOT}/__test/hp/company`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO }) });
for (const who of Object.values(P)) await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(who.uid), p_larubot_user_id: who.uid, p_email: mailOf(who), p_company_public_id: CO }) });
await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(P.admin.uid) }) });
const block = (type, data) => ({ id: crypto.randomUUID(), type, data });
const made = await svc('/rpc/laruhp_create_site', { method: 'POST', body: JSON.stringify({ p_company: CO, p_user: subFor(P.admin.uid), p_limit: 5, p_name: 'さくら珈琲店', p_slug: `mail-${RUN}`, p_industry: 'cafe',
  p_blocks: { v: 2, pages: [{ id: 'p', name: 'トップページ', path: '/', blocks: [block('hero', { title: 'さくら珈琲店', subtitle: '駅前の珈琲店' }), block('contact', { heading: 'お問い合わせ', fields: ['name', 'email', 'message'] })] }] },
  p_seo: { title: 'さくら珈琲店', description: '駅前の珈琲店' }, p_settings: { larubot: true, laruseo: true } }) });
const SITE = made.site.id;

await check('公開：はじめての公開で、公開した人へ URL のお知らせが届く。公開し直しでは送らない', async () => {
  const p = await api(`/api/sites/${SITE}/publish`, { who: P.admin, method: 'POST', body: {} });
  eq(p.status, 200, `公開 ${p.text.slice(0, 200)}`);
  const m = to(await inbox(), mailOf(P.admin));
  eq(m.length, 1, '通数'); keep('公開のお知らせ', m[0]);
  assert(m[0].html.includes(`/hp/mail-${RUN}`), 'URL が無い');
  await api(`/api/sites/${SITE}/publish`, { who: P.admin, method: 'POST', body: {} });
  eq(to(await inbox(), mailOf(P.admin)).length, 1, '公開し直しのあと');
});

const page = async () => (await fetch(`${API}/hp/mail-${RUN}`)).text();
await check('公開サイト：LARUbot・LARU SEO の付いたプランの会社なら、会社の ID でチャットの窓と記事の一覧が出る', async () => {
  const html = await page();
  assert(html.includes('https://larubot.tokyo/static/embed.js') && html.includes(`data-public-id="${CO}"`), 'チャットの窓が無い');
  assert(html.includes('https://larubot.tokyo/embed/blog.js') && html.includes(`data-id="${CO}"`), '記事の一覧が無い');
  assert(html.includes('id="laru-seo-articles"'), '記事の置き場が無い');   // 一覧へのリンクは https の URL のときだけ付く（手元は http。tests/hp-seo-articles.test.ts）
});
await check('アプリの「チャットと SEO の記事」：切ると、公開し直さなくても消える・入れると出る。プランに無い会社は、自分の物を出すと決めたときだけ', async () => {
  const sc = await api(`/api/app/screens/hp.laru?site=${SITE}`, { who: P.admin, app: true });
  eq(formOf(sc)?.fields.map((f) => f.value), [true, true], `入切 ${sc.text.slice(0, 200)}`);
  const off = await press(formOf(sc).submit, P.admin, { chat: false, articles: false });
  eq(off.status, 200, off.text.slice(0, 200));
  let html = await page(); assert(!html.includes('embed.js') && !html.includes('blog.js'), '切っても出ている');
  await press(formOf(sc).submit, P.admin, { chat: true, articles: true });
  html = await page(); assert(html.includes('embed.js') && html.includes('blog.js'), '入れても出ない');
  await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'hp' }) });
  html = await page(); assert(!html.includes('embed.js') && !html.includes('blog.js'), 'プランに無いのに出ている');
  const own = await api(`/api/app/screens/hp.laru?site=${SITE}`, { who: P.admin, app: true });
  if (formOf(own)) {   // この会社が LARUbot を使っているか分からない（偽物の larubot に契約が無ければ、案内だけ）
    await press(formOf(own).submit, P.admin, { chat: true });
    html = await page(); assert(html.includes('embed.js') && !html.includes('blog.js'), '自分の LARUbot を出せない');
    await press(formOf(own).submit, P.admin, { chat: false });
  } else {
    assert((own.json?.blocks ?? []).some((b) => b.type === 'note' && b.action?.open?.plans), 'プランの案内が無い');
  }
  await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo' }) });
});

await check('サイトを作る：LARUbot・LARU SEO の付いたプランの会社なら、初めから入っている（アプリ・制作スタジオは「切」で送ってくる）', async () => {
  const make = async () => { const r = await api('/api/sites', { who: P.admin, method: 'POST', body: { name: `新しい店 ${crypto.randomBytes(2).toString('hex')}`, industry: 'cafe', blocks_json: { v: 2, pages: [] }, seo_json: {}, settings_json: { larubot: false, laruseo: false } } }); assert(r.status < 300, r.text.slice(0, 200)); const s = r.json.site.settings_json; await api(`/api/sites/${r.json.site.id}`, { who: P.admin, method: 'DELETE' }); return [s.larubot, s.laruseo]; };
  eq(await make(), [true, true], 'hp-bot-seo');
});

let contactId = null;
await check('問い合わせ：店（作った人）とお客さまに 1 通ずつ。届いた・戻ってきたの知らせが、問い合わせの画面に出る', async () => {
  await clear();
  const r = await api('/api/contact', { method: 'POST', body: { siteId: SITE, name: '山田 花子', email: 'hanako@example.net', phone: '090-0000-0001', message: '席の予約はできますか？', type: 'contact' } });
  eq([r.status, r.json?.notified], [200, true], `送信 ${r.text.slice(0, 200)}`);
  const list = await inbox(); eq(list.length, 2, '通数');
  const shop = keep('店への通知', to(list, mailOf(P.admin))[0]), guest = keep('お客さまへの自動返信', to(list, 'hanako@example.net')[0]);
  assert(shop?.subject.includes('山田 花子') && [shop.reply_to].flat()[0] === 'hanako@example.net', `店への通知 ${shop?.subject} ${shop?.reply_to}`);
  assert(guest?.subject.includes('受付完了'), `自動返信 ${guest?.subject}`);
  contactId = (await svc(`/contacts?site_id=eq.${SITE}&select=id,extra_fields`))[0].id;
  eq((await event(shop.id, 'email.delivered')).status, 200, '届いたの知らせ');
  eq((await event(guest.id, 'email.bounced')).status, 200, '戻ってきたの知らせ');
  const x = (await svc(`/contacts?id=eq.${contactId}&select=extra_fields`))[0].extra_fields;
  eq([x.owner_email_status, x.customer_email_status], ['delivered', 'bounced'], '控え');
  eq((await fetch(`${RESEND}/__test/event`, { method: 'POST', body: JSON.stringify({ id: shop.id, type: 'email.bounced', badSecret: true }) }).then((v) => v.json())).status, 401, '署名の違う知らせ');
  const sc = await api(`/api/app/screens/hp.contact?site=${SITE}&id=${contactId}`, { who: P.admin, app: true });
  assert(/戻|届かな/.test(sc.text), `画面に出ない ${sc.text.slice(0, 300)}`);
});
await check('問い合わせの届け先：設定した届け先が先。作った人が会社から居なくなったら、残っている人へ', async () => {
  const set = async (v) => { const s = (await svc(`/sites?id=eq.${SITE}&select=settings_json`))[0].settings_json; await svc(`/sites?id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ settings_json: { ...s, notifyEmail: v } }) }); };
  let nth = 0; const send = async () => { await clear(); const r = await api('/api/contact', { method: 'POST', body: { siteId: SITE, name: '佐藤', email: 'sato@example.net', message: `テスト ${++nth}` } });   // 同じ文を続けて送ると、送り直しとして 1 件にまとまる
  return [r.status, (await inbox()).filter((m) => m.subject.includes('お問い合わせ】')).map((m) => m.to[0])]; };
  await set('shop@example.net'); eq(await send(), [200, ['shop@example.net']], '設定した届け先');
  await set(''); eq(await send(), [200, [mailOf(P.admin)]], '作った人');
  await svc(`/sites?id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ user_id: null }) }); await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ billing_sub: subFor(P.staff.uid) }) });
  eq(await send(), [200, [mailOf(P.staff)]], '作った人が居ないとき');
  await svc(`/sites?id=eq.${SITE}`, { method: 'PATCH', body: JSON.stringify({ user_id: subFor(P.admin.uid) }) });
});
await check('CRM の返信：お客さまへ届き、返信先は送った人', async () => {
  await clear();
  const r = await api('/api/crm/reply', { who: P.staff, method: 'POST', body: { contactId, message: 'お席をご用意できます。\n<b>12/24</b> 18:00 でお待ちしています。' } });
  eq(r.status, 200, r.text.slice(0, 200));
  const m = keep('CRM の返信', to(await inbox(), 'hanako@example.net')[0]);
  assert([m?.reply_to].flat()[0] === mailOf(P.staff) && m.html.includes('&lt;b&gt;12/24&lt;/b&gt;'), `返信 ${m?.reply_to}`);
  // 送った中身が残る・新規は対応中へ・届いたかの知らせが、その返信に付く・アプリの画面に出る
  await event(m.id, 'email.delivered');
  const saved = (await svc(`/contacts?id=eq.${contactId}&select=crm_status,extra_fields`))[0];
  eq([saved.crm_status, saved.extra_fields.replies.length, saved.extra_fields.replies[0].status, saved.extra_fields.replies[0].by], ['in_progress', 1, 'delivered', mailOf(P.staff)], '返信の控え');
  const sc = await api(`/api/app/screens/hp.contact?site=${SITE}&id=${contactId}`, { who: P.staff, app: true }); const talk = sc.json.blocks.find((b) => b.type === 'talk');
  assert(talk?.messages[0].text.includes('お席をご用意できます') && /届きました/.test(talk.messages[0].by), `画面 ${JSON.stringify(talk).slice(0, 200)}`);
});

await check('ニュースレター：リンクは押せる形・配信停止は出さない人に送らない。開封とクリックを自分で数え、結果の画面に出る', async () => {
  await clear();
  const subs = [];
  for (const [email, name] of [['aki@example.net', '秋山'], ['haru@example.net', null], ['gone@example.net', '解除の人']]) subs.push(await row('/newsletter_subscribers', { site_id: SITE, email, name, subscribed_at: new Date(Date.now() - 3 * 86400_000).toISOString(), ...(email.startsWith('gone') ? { unsubscribed_at: new Date().toISOString() } : {}) }));
  const compose = await api(`/api/app/screens/hp.newsletter.compose?site=${SITE}`, { who: P.admin, app: true });
  const sent = await press(formOf(compose).submit, P.admin, { segment: 'all', subject: '12 月のお知らせ', ab: false, body: '今月のおすすめです。\n詳しくは https://example.com/menu?m=12&t=a をご覧ください。\n<script>alert(1)</script>' });
  eq(sent.status, 200, sent.text.slice(0, 300));
  const list = await inbox(); eq(list.map((m) => m.to[0]).sort(), ['aki@example.net', 'haru@example.net'], '届いた人');
  const m = keep('ニュースレター', to(list, 'aki@example.net')[0]);
  assert(!m.html.includes('<script>') && m.html.includes('&lt;script&gt;'), '入力した HTML がそのまま入っている');
  const link = hrefs(m.html).find((x) => x[1].startsWith('https://example.com/menu'));
  assert(link && new URL(link[0]).pathname.startsWith('/api/newsletter/click/'), `リンク ${JSON.stringify(link)}`);
  const pixel = /<img src="([^"]+\/api\/newsletter\/open\/[^"]+)"/.exec(m.html)?.[1];
  assert(pixel, '開封の画像が無い'); assert(m.headers?.['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click', '配信停止のヘッダー');
  const counts = async () => { const c = (await svc(`/newsletter_campaigns?site_id=eq.${SITE}&select=open_count,click_count,sent_count`))[0]; return [c.sent_count, c.open_count, c.click_count]; };
  eq(await counts(), [2, 0, 0], '送った直後');
  await fetch(pixel, { method: 'HEAD' }); eq(await counts(), [2, 0, 0], '確かめだけ（HEAD）は数えない');
  const img = await fetch(pixel); eq([img.status, img.headers.get('content-type'), /no-store/.test(img.headers.get('cache-control'))], [200, 'image/gif', true], '画像');
  await fetch(pixel); eq(await counts(), [2, 1, 0], '同じ人の 2 回目は数えない');
  const go = await api(link[0]); eq([go.status, go.headers.get('location')], [302, 'https://example.com/menu?m=12&t=a'], 'リンクの行き先');
  eq(await counts(), [2, 1, 1], 'クリック');
  const bad = new URL(link[0]); bad.searchParams.set('u', 'https://evil.example/'); const no = await api(bad.href);
  eq([no.status, no.headers.get('location')], [400, null], '書き換えた行き先');
  const other = to(list, 'haru@example.net')[0]; await api(hrefs(other.html).find((x) => x[1].startsWith('https://example.com/'))[0]);
  eq(await counts(), [2, 2, 2], '画像を出さない人のクリックは、開封にも数える');
  eq((await event(m.id, 'email.opened')).status, 200, 'Resend からの開封の知らせ'); eq(await counts(), [2, 2, 2], '重ねて数えない');
  const home = await api(`/api/app/screens/hp.newsletter?site=${SITE}`, { who: P.admin, app: true });
  assert(home.text.includes('開封 100%'), `一覧 ${home.text.slice(0, 300)}`);
  const stop = hrefs(m.html).find((x) => x[1] === '配信を停止する')[0];
  assert((await api(stop)).text.includes('配信を停止しました'), '配信停止');
  assert((await svc(`/newsletter_subscribers?id=eq.${subs[0].id}&select=unsubscribed_at`))[0].unsubscribed_at, '配信停止の保存');
});

const bot = (b) => fetch(`${LARUBOT}/__test/customers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const people = async () => (await (await fetch(`${LARUBOT}/__test/customers`)).json()).people.filter((p) => p.cid === CO);
const until = async (fn, what, ms = 15_000) => { const end = Date.now() + ms; let v; for (;;) { v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what}：まだです`); await new Promise((r) => setTimeout(r, 300)); } };
await check('配信を止めた方：LARUbot のメールで止めた方には、お知らせを送らない（数を知らせる）。HP で止めた・もう一度登録したは、LARU の名簿にも伝わる。確かめられないときは、1 通も送らない', async () => {
  await fetch(`${LARUBOT}/__test/hp/company`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid: CO }) }); await clear();
  let ip = 60; const pub = (p, body) => api(p, { method: 'POST', headers: { 'x-forwarded-for': `203.0.113.${ip++}` }, body });
  for (const [name, email] of [['名簿の止めた人', 'tometa@example.net'], ['名簿の人', 'haru@example.net']]) eq((await pub('/api/contact', { siteId: SITE, type: 'contact', name, email, message: 'こんにちは' })).status, 200, '問い合わせ');
  await row('/newsletter_subscribers', { site_id: SITE, email: 'tometa@example.net', name: null, subscribed_at: new Date(Date.now() - 86400_000).toISOString() });
  await until(async () => { const l = await people(); return ['tometa@example.net', 'haru@example.net'].every((x) => l.some((p) => p.emails.includes(x))); }, '名簿に入る'); eq(await bot({ stop: [CO, 'tometa@example.net'] }), { ok: true }, 'LARUbot のメールで止めた'); await clear();
  const send = async () => { const c = await api(`/api/app/screens/hp.newsletter.compose?site=${SITE}`, { who: P.admin, app: true }); return press(formOf(c).submit, P.admin, { segment: 'all', subject: '年末のお知らせ', ab: false, body: '本文です' }); };
  await bot({ down: true }); const no = await send(); eq([no.status, (await inbox()).length], [503, 0], '確かめられないとき'); assert(/まだ 1 通も送っていません/.test(no.text), no.text.slice(0, 200)); await bot({ down: false });
  const sent = await send(); eq(sent.status, 200, sent.text.slice(0, 200)); eq((await inbox()).map((m) => m.to[0]).sort(), ['haru@example.net'], '届いた人'); assert(/配信を止めた方 1人には、送っていません/.test(sent.text), sent.text.slice(0, 300));
  assert((await svc(`/newsletter_subscribers?site_id=eq.${SITE}&email=eq.tometa@example.net&select=unsubscribed_at`))[0].unsubscribed_at, '登録者の表にも、印が付く');
  // HP のメールの「配信を停止する」→ 名簿でも止まる → サイトでもう一度登録すると、戻る
  const mine = async () => (await people()).find((p) => p.emails.includes('haru@example.net'))?.mail; eq(await mine(), true, 'はじめ');
  const stop = hrefs((await inbox())[0].html).find((x) => x[1] === '配信を停止する')[0]; assert((await api(stop)).text.includes('配信を停止しました'), '配信停止'); await until(async () => (await mine()) === false, '名簿でも止まる');
  eq((await pub('/api/newsletter/subscribe', { siteId: SITE, email: 'haru@example.net', name: '春' })).status, 200, 'もう一度登録'); await until(async () => (await mine()) === true, '名簿でも戻る');
  // LARUbot のメールで止めた方も、サイトでもう一度登録すると、また届く
  const tometa = async () => (await people()).find((p) => p.emails.includes('tometa@example.net'))?.mail; eq(await tometa(), false, '止めたまま'); eq((await pub('/api/newsletter/subscribe', { siteId: SITE, email: 'tometa@example.net', name: '' })).status, 200, 'もう一度登録'); await until(async () => (await tometa()) === true, 'LARUbot のメールで止めた方も戻る');
  // ニュースレターに登録しただけの方（名簿にいない）：止めると、LARUbot にも伝わる。名簿には入らない
  const alone = async () => ((await (await fetch(`${LARUBOT}/__test/customers`)).json()).alone ?? []).filter((x) => x.cid === CO).map((x) => x.email); eq((await pub('/api/newsletter/subscribe', { siteId: SITE, email: 'dake@example.net', name: '' })).status, 200, '登録だけ'); await clear();
  eq((await send()).status, 200, '送る'); const his = (await inbox()).find((m) => m.to[0] === 'dake@example.net'); assert(his, 'ニュースレターだけの方に届く'); assert((await api(hrefs(his.html).find((x) => x[1] === '配信を停止する')[0])).text.includes('配信を停止しました'), '配信停止'); await until(async () => (await alone()).includes('dake@example.net'), 'LARUbot にも伝わる'); assert(!(await people()).some((p) => p.emails.includes('dake@example.net')), '名簿には入らない');
  // 伝えられなかったとき：控えておいて、毎日の処理で送り直す
  await bot({ down: true }); eq((await pub('/api/newsletter/subscribe', { siteId: SITE, email: 'dake@example.net', name: '' })).status, 200, 'LARUbot が答えなくても、登録はできる'); const left = async () => (await svc(`/sites?id=eq.${SITE}&select=settings_json`))[0].settings_json.laruMailLeft?.length ?? 0; await until(async () => (await left()) === 1, '控え'); await bot({ down: false });
  eq((await cron('/api/cron/customers', ADMIN)).json?.mail, { sent: 1, left: 0 }, '送り直し'); eq([(await alone()).includes('dake@example.net'), await left()], [false, 0], '戻って、控えは消える');
  await svc(`/newsletter_subscribers?site_id=eq.${SITE}&email=in.(dake@example.net,tometa@example.net)`, { method: 'DELETE' });
  await svc(`/newsletter_subscribers?site_id=eq.${SITE}&email=eq.haru@example.net`, { method: 'DELETE' }); await svc(`/contacts?site_id=eq.${SITE}&email=in.(tometa@example.net,haru@example.net)`, { method: 'DELETE' }); await bot({ reset: true }); await clear();
});

await check('ステップ配信：問い合わせのあと、1 通目がすぐに届く。2 回動かしても 1 通', async () => {
  // ほかの確かめが残した分を、先に送り終えておく（数を、この会社の分だけにする）
  for (let i = 0; i < 10 && ((await cron('/api/sequences/execute', CRON)).json?.claimed ?? 0) > 0; i++);
  await clear();
  const mk = await api('/api/sequences', { who: P.admin, method: 'POST', body: { siteId: SITE, name: 'お礼', trigger: 'contact_form', steps: [{ delay: 0, subject: 'お問い合わせありがとうございます', body: '{{name}}様\n\nありがとうございます。' }, { delay: 24, subject: '確認のご連絡', body: 'いかがでしょうか。' }] } });
  assert([200, 201].includes(mk.status), `作成 ${mk.status} ${mk.text.slice(0, 200)}`);
  const on = await api(`/api/sequences?siteId=${SITE}&sequenceId=${mk.json.sequence.id}`, { who: P.admin, method: 'PATCH', body: { active: true } });
  eq(on.status, 200, `有効に ${on.text.slice(0, 200)}`);
  await api('/api/contact', { method: 'POST', body: { siteId: SITE, name: '高橋', email: 'takahashi@example.net', message: 'はじめまして' } });
  await clear();
  const r = await cron('/api/sequences/execute', CRON); eq([r.status, r.json?.sent, r.json?.failed], [200, 1, 0], r.text.slice(0, 200));
  await cron('/api/sequences/execute', CRON);
  const m = to(await inbox(), 'takahashi@example.net'); eq(m.length, 1, '通数'); keep('ステップ配信', m[0]);
  assert(m[0].html.includes('高橋様'), '名前が入っていない');
  eq((await cron('/api/sequences/execute', 'x')).status, 401, '鍵の違う呼び出し');
});

await check('予約：確定のお知らせが、店とお客さまへ。前の日のリマインダーが、お客さまへ 1 通', async () => {
  await clear();
  const week = () => Array.from({ length: 7 }, () => [{ start: 0, end: 1440 }]);
  const config = { enabled: true, paymentMode: 'onsite', weekly: week(), daysOff: [], staff: [{ id: 'st1', name: '担当', weekly: week(), daysOff: [] }], resources: [], services: [{ id: 'sv1', name: 'カット', duration: 60, buffer: 0, price: 5000, staffIds: ['st1'], resourceIds: [] }], step: 60, leadMinutes: 0, advanceDays: 30, cancelHours: 0 };
  const save = await api(`/api/sites/${SITE}/schedule`, { who: P.admin, method: 'PUT', body: { config, version: 0 } }); eq(save.status, 200, save.text.slice(0, 200));
  // リマインダーは 24 時間前と 2 時間前。いまから 23 時間ほど先の枠を取る
  const at = Date.now() + 23 * 3600_000; const day = new Date(at + 9 * 3600_000).toISOString().slice(0, 10);
  const slots = (await api(`/api/hp/scheduling?siteId=${SITE}&day=${day}&serviceId=sv1&staffId=st1`)).json?.slots ?? [];
  const slot = slots.map((s) => s.startsAt).filter((s) => Date.parse(s) <= at).at(-1) ?? slots[0]?.startsAt; assert(slot, '空き枠が無い');
  const r = await api('/api/hp/scheduling', { method: 'POST', body: { action: 'reserve', siteId: SITE, clientKey: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex'), name: '予約 太郎', email: 'yoyaku@example.net', phone: '090-1111-2222', serviceId: 'sv1', staffId: 'st1', startsAt: slot, configVersion: save.json.version } });
  assert([200, 201].includes(r.status), `予約 ${r.status} ${r.text.slice(0, 200)}`);
  await cron('/api/cron/booking-notifications');
  let list = await inbox();
  const shop = keep('予約の確定（店）', to(list, mailOf(P.admin))[0]), guest = keep('予約の確定（お客さま）', to(list, 'yoyaku@example.net')[0]);
  assert(shop?.subject.startsWith('【新しい予約】') && guest?.subject.startsWith('【ご予約の確定】'), `届いた題 ${list.map((m) => m.subject)}`);
  assert(guest.from.includes('さくら珈琲店') && [shop.reply_to].flat()[0] === 'yoyaku@example.net' && shop.html.includes('090-1111-2222'), `差出人・返信先 ${guest.from}／${shop.reply_to}`);
  // お客さまのメールのリンク：その予約だけを、見る・変える・キャンセルできる
  const link = new URL(hrefs(guest.html).find((x) => x[0].includes('#booking='))[0]); const h = new URLSearchParams(link.hash.slice(1));
  const id = r.json.appointment.id, key = h.get('key'); eq(h.get('booking'), id, 'リンクの予約');
  const use = (body, k = key) => api('/api/hp/scheduling', { method: 'POST', headers: { Authorization: `Bearer ${k}` }, body: { siteId: SITE, id, ...body } });
  const seen = await use({ action: 'lookup' }); eq([seen.status, seen.json?.appointment?.name], [200, '予約 太郎'], 'メールの鍵で見る');
  eq((await use({ action: 'lookup' }, 'a'.repeat(64))).status, 404, 'でたらめな鍵'); assert(!shop.html.includes(key), 'お店のメールに、お客さまの鍵がある');
  const next = await api(`/api/hp/scheduling?siteId=${SITE}&day=${day}&serviceId=sv1&appointmentId=${id}`, { headers: { Authorization: `Bearer ${key}` } }); assert(next.json?.slots?.length, `変更先の空き ${next.text.slice(0, 120)}`);
  await clear(); const c = await cron('/api/cron/booking-reminders'); eq(c.status, 200, c.text.slice(0, 200));
  await cron('/api/cron/booking-reminders');
  list = to(await inbox(), 'yoyaku@example.net').filter((m) => m.text.includes(id)); eq(list.length, 1, `リマインダーの通数（${c.text.slice(0, 120)}）`); keep('予約のリマインダー', list[0]);
  assert(list[0].subject.startsWith('【明日のご予約】') || list[0].subject.startsWith('【本日のご予約】'), list[0].subject);
  // メールの鍵でキャンセル → 店とお客さまへ
  await clear(); const gone = await use({ action: 'cancel', revision: 1 }); eq([gone.status, gone.json?.appointment?.status], [200, 'canceled'], `キャンセル ${gone.text.slice(0, 160)}`);
  list = await inbox(); eq(list.map((m) => m.subject.split('】')[0]).sort(), ['【ご予約のキャンセル', '【予約のキャンセル'], 'キャンセルの知らせ'); keep('予約のキャンセル（お客さま）', to(list, 'yoyaku@example.net')[0]);
});

await check('自動で送るメール（予約）：予約表に入った予約で始まる・取り消すと止まる／来店の次の日にお礼／「このお知らせを止める」で、もう送らない', async () => {
  await clear(); const hex = () => crypto.randomBytes(32).toString('hex'), jstDay = (n) => new Date(Date.now() + 9 * 3600_000 + n * 86400_000).toISOString().slice(0, 10), at = (n, t) => new Date(`${jstDay(n)}T${t}:00+09:00`).toISOString();
  const mk = async (name, trigger, steps) => { const r = await api('/api/sequences', { who: P.admin, method: 'POST', body: { siteId: SITE, name, trigger, steps } }); eq(r.status, 200, r.text.slice(0, 200)); const on = await api(`/api/sequences?siteId=${SITE}&sequenceId=${r.json.sequence.id}`, { who: P.admin, method: 'PATCH', body: { active: true } }); eq([on.status, on.json.sequence.trigger], [200, trigger], on.text.slice(0, 200)); return r.json.sequence.id; };
  const before = await mk('予約のご案内', 'booking', [{ delay: 0, subject: 'ご来店の前に', body: '{{name}}様\n\n行き方：https://example.com/map' }, { delay: 24, subject: '2 通め', body: 'x' }]), after = await mk('来店のお礼', 'visit', [{ delay: 0, subject: 'ご来店ありがとうございました', body: '{{name}}様\n\n昨日は、ありがとうございました。' }, { delay: 1080, subject: 'その後', body: 'x' }]);
  const rename = await api(`/api/sequences?siteId=${SITE}&sequenceId=${after}`, { who: P.admin, method: 'PATCH', body: { steps: [{ delay: 0, subject: 'ご来店ありがとうございました', body: '{{name}}様\n\n昨日は、ありがとうございました。またお待ちしています。' }, { delay: 1080, subject: 'その後', body: 'x' }] } }); eq(rename.json.sequence.trigger, 'visit', '文だけを直しても、いつ送るかは変わらない');
  // 予約が入る → 確認のメールとは別に、すぐ 1 通
  const version = (await api(`/api/sites/${SITE}/schedule`, { who: P.admin })).json.version, slot = (await api(`/api/hp/scheduling?siteId=${SITE}&day=${jstDay(4)}&serviceId=sv1&staffId=st1`)).json.slots[3].startsAt;
  const r = await api('/api/hp/scheduling', { method: 'POST', body: { action: 'reserve', siteId: SITE, clientKey: crypto.randomUUID(), token: hex(), name: '自動 花子', email: 'jidou@example.net', phone: '', serviceId: 'sv1', staffId: 'st1', startsAt: slot, configVersion: version } }); assert([200, 201].includes(r.status), r.text.slice(0, 200));
  await cron('/api/cron/booking-notifications'); const id = r.json.appointment.id, state = async () => (await svc(`/hp_sequence_enrollments?contact_id=eq.${id}&select=state,sequence_id,step_index`)); eq(await state(), [{ state: 'queued', sequence_id: before, step_index: 0 }], '始まった');
  const run = async () => { const x = await cron('/api/sequences/execute', CRON); eq(x.status, 200, x.text.slice(0, 200)); return x.json; }; await run();
  const m = to(await inbox(), 'jidou@example.net').filter((x) => x.subject === 'ご来店の前に'); eq(m.length, 1, '通数'); keep('自動で送るメール（予約）', m[0]); assert(m[0].from.includes('さくら珈琲店') && m[0].html.includes('自動 花子様') && m[0].html.includes('<a href="https://example.com/map"'), m[0].html.slice(0, 400));
  const c = (await svc(`/contacts?id=eq.${id}&select=type,read,extra_fields`))[0]; eq([c.type, c.read, c.extra_fields.appointment_id], ['booking', true, id], 'お客さまの行'); const seen = async (n, q = '') => (await api(`/api/app/screens/${n}?site=${SITE}&id=${id}${q}`, { who: P.admin, app: true })).status; eq([await seen('hp.appointment'), await seen('hp.contact')], [200, 404], '予約の画面にあり、問い合わせの一覧には混ぜない');
  // 取り消す → 2 通めは止まる
  const gone = await api(`/api/sites/${SITE}/schedule`, { who: P.admin, method: 'PATCH', body: { id, action: 'cancel', revision: r.json.appointment.revision } }); eq(gone.status, 200, gone.text.slice(0, 200)); await cron('/api/cron/booking-notifications'); eq((await state())[0].state, 'cancelled', '取り消したら止まる');
  // きのう来店した方：朝 10 時から。取り消した予約の方には送らない
  const past = (email, status = 'confirmed') => row('/hp_appointments', { site_id: SITE, client_key: crypto.randomUUID(), request_hash: hex(), token_hash: hex(), service_id: 'sv1', service_name: 'カット', staff_id: 'st1', staff_name: '担当', starts_at: at(-1, '13:00'), ends_at: at(-1, '14:00'), occupied_until: at(-1, '14:00'), price: 0, name: '来店 太郎', email, status });
  const mine = await past('kinou@example.net'); await past('yameta@example.net', 'canceled'); await clear(); const open = new Date(Date.now() + 9 * 3600_000).getUTCHours() >= 10, x = await run(); eq(x.visits, open ? 1 : 0, '来店の次の日');
  if (open) {
    const list = await inbox(); eq(list.map((y) => [y.to[0], y.subject]), [['kinou@example.net', 'ご来店ありがとうございました']], '届いた人'); keep('来店のお礼', list[0]); eq((await run()).visits, 0, '2 回めは送らない');
    // 30 日以内にまた来た方：お礼は送らず、次のご案内だけを、新しい来店から数えて送る
    const again = await past('kinou@example.net'); await clear(); eq([(await run()).visits, (await inbox()).length], [0, 0], 'また来た方へのお礼'); const e2 = (await svc(`/hp_sequence_enrollments?contact_id=eq.${again.id}&select=state,step_index,next_send_at`))[0]; eq([e2.state, e2.step_index, Math.round((Date.parse(e2.next_send_at) - Date.now()) / 86400_000)], ['queued', 1, 45], '次のご案内');
    const stop = hrefs(list[0].html).find((y) => y[1] === 'このお知らせを止める')[0]; assert(!/kinou|%40|@/.test(stop), `URL に、お客さまのメールアドレスが入っている ${stop}`); const page = await api(new URL(stop).pathname + new URL(stop).search); assert(page.status === 200 && page.text.includes('お知らせを止めました'), page.text.slice(0, 200));
    eq((await svc(`/hp_sequence_enrollments?contact_id=eq.${mine.id}&select=state`))[0].state, 'cancelled', '残り'); eq((await api('/api/sequences/stop?e=x&k=y')).status, 400, '壊れたリンク');
    await svc(`/hp_sequence_enrollments?contact_id=eq.${mine.id}`, { method: 'PATCH', body: JSON.stringify({ state: 'queued', step_index: 1, next_send_at: new Date(Date.now() - 1000).toISOString() }) }); await clear(); const y = await run(); eq([y.stopped, (await inbox()).length], [1, 0], '止めた方には、もう送らない');
  }
  for (const q of [before, after]) await api(`/api/sequences?siteId=${SITE}&sequenceId=${q}`, { who: P.admin, method: 'DELETE' });
});

await check('お店が入れる：電話の予約（重なる時間は断る・メールがあれば確認を送る・お店には知らせない）と、受け付けない時間（空きから消える・消すと戻る）', async () => {
  await clear();
  const at = (d, t) => new Date(`${d}T${t}:00+09:00`).toISOString(); const day = new Date(Date.now() + 9 * 3600_000 + 3 * 86400_000).toISOString().slice(0, 10);
  const free = async () => ((await api(`/api/hp/scheduling?siteId=${SITE}&day=${day}&serviceId=sv1`)).json?.slots ?? []).map((s) => new Date(s.startsAt).toISOString());
  const post = (who, body) => api(`/api/sites/${SITE}/schedule`, { who, method: 'POST', body });
  const before = await free(); assert(before.includes(at(day, '10:00')) && before.includes(at(day, '12:00')), `もとの空き ${before.length}`);
  const a = await post(P.staff, { action: 'create', serviceId: 'sv1', staffId: '', startsAt: at(day, '10:00'), name: '電話 花子', phone: '090', email: 'denwa@example.net' });
  eq([a.status, a.json?.notified, a.json?.appointment?.staff_name, a.json?.outside], [200, true, '担当', false], `電話の予約 ${a.text.slice(0, 200)}`);
  let list = await inbox(); eq(list.map((m) => m.to[0]), ['denwa@example.net'], '届いた人（お店には送らない）'); keep('電話の予約の確認（お客さま）', list[0]);
  const over = await post(P.staff, { action: 'create', serviceId: 'sv1', staffId: 'st1', startsAt: at(day, '10:30'), name: 'x', phone: '', email: '' }); eq([over.status, over.json?.field], [409, 'time'], '重なり');
  const quiet = await post(P.staff, { action: 'create', serviceId: 'sv1', staffId: '', startsAt: at(day, '15:00'), name: 'メール無し', phone: '090', email: '' }); eq([quiet.status, quiet.json?.notified], [200, true], 'メールの無い予約');
  eq((await inbox()).length, 1, 'メールの無い予約では送らない');
  const b = await post(P.staff, { action: 'block', staffId: '', startsAt: at(day, '12:00'), endsAt: at(day, '13:00'), note: '昼休み' }); eq(b.status, 200, b.text.slice(0, 200));
  const now = await free(); assert(!now.includes(at(day, '10:00')) && !now.includes(at(day, '12:00')) && !now.includes(at(day, '15:00')) && now.includes(at(day, '13:00')), `埋まった時間 ${now.length}`);
  const got = await api(`/api/sites/${SITE}/schedule?day=${day}&month=${day.slice(0, 7)}`, { who: P.staff });
  eq([got.json.appointments.map((x) => x.name), got.json.blocks.map((x) => x.note), got.json.month.days[day]], [['電話 花子', 'メール無し'], ['昼休み'], 2], '一覧（受け付けない時間は、予約に数えない）');
  // 受け付けない時間があっても、受付の設定は保存できる
  const cal = await api(`/api/sites/${SITE}/schedule`, { who: P.admin }); eq((await api(`/api/sites/${SITE}/schedule`, { who: P.admin, method: 'PUT', body: { config: { ...cal.json.config, services: cal.json.config.services }, version: cal.json.version } })).status, 200, '設定の保存');
  eq((await api(`/api/sites/${SITE}/schedule?block=${b.json.block.id}`, { who: P.staff, method: 'DELETE' })).status, 200, '消す'); assert((await free()).includes(at(day, '12:00')), '戻った');
  eq((await api(`/api/sites/${SITE}/schedule?block=${a.json.appointment.id}`, { who: P.staff, method: 'DELETE' })).status, 404, '予約は、この口では消せない');
  // 知らせから 1 件を開く・アプリの画面
  const one = await api(`/api/app/screens/hp.appointment?site=${SITE}&id=${a.json.appointment.id}`, { who: P.staff, app: true }); eq([one.status, one.json?.title], [200, '電話 花子 様'], one.text.slice(0, 160));
  const add = await api(`/api/app/screens/hp.booking.add?site=${SITE}&date=${day}`, { who: P.staff, app: true }); const done = await press(formOf(add).submit, P.staff, { date: day, time: '17:00', serviceId: 'sv1', staffId: '', name: 'アプリから', phone: '', email: '' });
  eq([done.status, done.json?.back], [200, true], done.text.slice(0, 200));
  // メールアドレスの無い予約の、前日のお知らせ：送らずに済みにする（送り直しを続けない）
  await clear(); const rem = await cron('/api/cron/booking-reminders'); eq(rem.status, 200, rem.text.slice(0, 160));
});

await check('次に空いている日：空きの無い日には、次の空いている日が付く', async () => {
  const cal = await api(`/api/sites/${SITE}/schedule`, { who: P.admin }); const jst = (n) => new Date(Date.now() + 9 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
  const saved = await api(`/api/sites/${SITE}/schedule`, { who: P.admin, method: 'PUT', body: { config: { ...cal.json.config, daysOff: [jst(5), jst(6)] }, version: cal.json.version } }); eq(saved.status, 200, saved.text.slice(0, 200));
  const r = await api(`/api/hp/scheduling?siteId=${SITE}&day=${jst(5)}&serviceId=sv1`); eq([r.json?.slots?.length, r.json?.nextDay], [0, jst(7)], r.text.slice(0, 200));
  const open = await api(`/api/hp/scheduling?siteId=${SITE}&day=${jst(7)}&serviceId=sv1`); assert(open.json?.slots?.length && !('nextDay' in open.json), '空きのある日には付けない');
});

await check('注文：買った人へ控え・店へ 1 通（送れなかった分は、5 分ごとの処理が送る）。発送済にすると、追跡番号と一緒に買った人へ', async () => {
  // ほかの確かめ（ショップの決済など）が残した注文を、先に送り終えておく（1 回に 20 件・古い順なので、残っていると、この注文が次の回になる）
  for (let i = 0; i < 10 && ((await cron('/api/cron/shop-notifications')).json?.claimed ?? 0) >= 20; i++);
  await clear();
  const order = await row('/hp_orders', { site_id: SITE, stripe_session_id: `cs_test_${RUN}`, customer_email: 'buyer@example.net', amount: 3200, items: [{ name: 'コーヒー豆 200g', quantity: 2 }], status: 'paid', next_notification_at: new Date(Date.now() - 1000).toISOString() });
  const r = await cron('/api/cron/shop-notifications'); assert(r.status === 200 && r.json?.sent >= 1, r.text.slice(0, 200));
  const all = await inbox(); const m = to(all, mailOf(P.admin)); eq(m.length, 1, '通数'); keep('注文のお知らせ', m[0]);
  assert(m[0].html.includes('コーヒー豆 200g × 2') && m[0].html.includes('3,200円') && [m[0].reply_to].flat()[0] === 'buyer@example.net', '中身');
  const buyer = to(all, 'buyer@example.net'); eq(buyer.map((x) => x.subject.split('】')[0]), ['【ご注文の控え'], '買った人'); assert(buyer[0].from.includes('さくら珈琲店'), buyer[0].from); keep('注文の控え（買った人）', buyer[0]);
  await clear(); const ship = await api('/api/orders', { who: P.staff, method: 'PATCH', body: { id: order.id, status: 'shipped', tracking: 'ヤマト運輸 1234-5678' } }); eq([ship.status, ship.json?.mailed], [200, true], ship.text.slice(0, 200));
  const sent = to(await inbox(), 'buyer@example.net'); assert(sent.length === 1 && sent[0].html.includes('ヤマト運輸 1234-5678'), '発送のお知らせ'); keep('発送のお知らせ（買った人）', sent[0]);
  eq((await svc(`/hp_orders?id=eq.${order.id}&select=note,status`))[0], { note: '発送：ヤマト運輸 1234-5678', status: 'shipped' }, '控え');
});

await check('会員：パスワードの再設定のメール。居ない人には送らず、同じ答えを返す', async () => {
  await clear();
  await row('/hp_members', { site_id: SITE, email: 'member@example.net', password_hash: 'x'.repeat(60), name: '会員の人' });
  const a = await api('/api/hp/members/request-reset', { method: 'POST', body: { siteId: SITE, email: 'member@example.net' } });
  const b = await api('/api/hp/members/request-reset', { method: 'POST', body: { siteId: SITE, email: 'nobody@example.net' } });
  eq([a.status, a.text, b.status, b.text], [200, '{"ok":true}', 200, '{"ok":true}'], '答え');
  const list = await inbox(); eq(list.map((m) => m.to[0]), ['member@example.net'], '届いた人'); keep('会員のパスワード再設定', list[0]);
  assert(/\/hp\/member-reset\?site=/.test(list[0].html), '再設定のリンク');
});

await check('アプリから：お問い合わせ・報告は会社へ・返信先は送った人。データの書き出しは、本人へ添付で', async () => {
  await clear();
  const sc = await api('/api/app/screens/hp.support', { who: P.staff, app: true });
  const f = formOf(sc); const kind = f.fields.find((x) => x.key === 'kind').options[0].value;
  eq((await press(f.submit, P.staff, { kind, text: '使い方を教えてください。' })).status, 200, 'お問い合わせ');
  let list = await inbox(); eq(list.length, 1, '通数'); keep('お問い合わせ・報告', list[0]);
  eq([list[0].reply_to].flat()[0], mailOf(P.staff), '返信先'); assert(list[0].text.includes('使い方を教えてください。'), '本文');
  await clear();
  const ex = await api(`/api/app/screens/hp.export?site=${SITE}`, { who: P.admin, app: true });
  const run = await press(formOf(ex, 'export').submit, P.admin, { kind: 'contacts' }); eq(run.status, 200, run.text.slice(0, 200));
  list = await inbox(); eq([list.length, list[0]?.to[0], list[0]?.attachments?.length], [1, mailOf(P.admin), 1], '書き出しのメール'); keep('データの書き出し', list[0]);
});

await check('週次レポート：有料の会社の、止めていない人へ 1 通ずつ。同じ週は 2 通送らない。無料・ほかの会社の人には送らない', async () => {
  await clear();
  // きのう（日本の日付）の訪問。今日の途中の数・電話が押された数も、画面と同じ数え方で
  const jst = (ms) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10), day1 = Date.now() - 86400_000;
  await svc('/daily_views', { method: 'POST', body: JSON.stringify([{ site_id: SITE, date: jst(day1), views: 42 }, { site_id: SITE, date: jst(Date.now()), views: 900 }]) });
  await svc('/heatmap_events', { method: 'POST', body: JSON.stringify(['act:tel:/', 'act:line:/', 'act:tel:/menu'].map((path) => ({ site_id: SITE, event_type: 'click', path, viewport_w: 390, viewport_h: 800, created_at: new Date(day1).toISOString() }))) });
  eq((await api('/api/digest/settings', { who: P.staff, method: 'PATCH', body: { enabled: false } })).status, 200, '担当者は止める');
  const r = await cron('/api/digest/send', CRON); eq(r.status, 200, r.text.slice(0, 300));
  const mine = (list) => list.filter((m) => m.to[0] === mailOf(P.admin) || m.to[0] === mailOf(P.staff));
  let list = mine(await inbox()); eq(list.map((m) => m.to[0]), [mailOf(P.admin)], '届いた人'); keep('週次レポート', list[0]);
  assert(list[0].subject.includes('訪問42回') && list[0].html.includes('>42<') && !list[0].html.includes('942'), `題 ${list[0].subject}`);
  assert(/電話・LINE・地図が押された<\/span><br><strong[^>]*>3</.test(list[0].html), '押された数');
  await cron('/api/digest/send', CRON); list = mine(await inbox()); eq(list.length, 1, '同じ週の 2 回目');
  await svc(`/daily_views?site_id=eq.${SITE}&date=eq.${jst(Date.now())}`, { method: 'DELETE' }); await svc(`/heatmap_events?site_id=eq.${SITE}&path=like.act:*`, { method: 'DELETE' });
});

await check('契約が終わったら：サイトを非公開にして、会社の人へ 1 通（アプリ内課金の期限切れ）。もう一度契約すれば、同じ内容で公開できる', async () => {
  await clear();
  // Stripe の知らせの代わりに、毎日の読み直しと同じ道で「終わった」を写す（偽物の Stripe の契約）
  const before = await svc(`/sites?id=eq.${SITE}&select=published,blocks_json`); eq(before[0].published, true, '終わる前');
  const r = await fetch(`${API}/api/stripe/webhook`, { method: 'POST', body: '{}' }); assert(r.status >= 400, '署名の無い知らせは受けない');
  await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ stripe_customer_id: `cus_${RUN}`, stripe_subscription_id: `sub_${RUN}`, billing_source: 'stripe' }) });
  const STRIPE = opt('stripe', 'http://127.0.0.1:9830');
  await fetch(`${STRIPE}/__test/subscription/sub_${RUN}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'canceled', customer: `cus_${RUN}`, metadata: { cid: CO, plan: 'hp-bot-seo', billing: 'monthly' } }) });
  // ほかの確かめが残した会社の契約は、偽物の Stripe に無くて失敗に数えられることがある（503）。見るのは、この会社だけ
  const sync = await cron('/api/cron/subscription-sync', ADMIN, {}); assert([200, 503].includes(sync.status) && sync.json?.companies > 0, `読み直し ${sync.status} ${sync.text.slice(0, 200)}`);
  for (let i = 0; i < 20 && (await svc(`/sites?id=eq.${SITE}&select=published`))[0].published; i++) await new Promise((v) => setTimeout(v, 300));
  const plan = (await svc(`/laruhp_company_plans?cid=eq.${CO}&select=subscription_status`))[0]; eq(plan.subscription_status, 'canceled', '契約');
  const now = await svc(`/sites?id=eq.${SITE}&select=published,published_html,blocks_json`);
  eq([now[0].published, now[0].published_html, JSON.stringify(now[0].blocks_json) === JSON.stringify(before[0].blocks_json)], [false, null, true], 'サイト');
  await new Promise((v) => setTimeout(v, 600));
  const mine = new Set([mailOf(P.admin), mailOf(P.staff)]);
  const m = (await inbox()).filter((x) => mine.has(x.to[0]) && x.subject.includes('サイトを非公開にしました')); eq(m.length, 1, `通数 ${(await inbox()).map((x) => x.subject)}`); keep('契約が終わったとき', m[0]);
  eq((await fetch(`${API}/hp/mail-${RUN}`)).status, 404, '公開の URL');
  await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ subscription_status: 'active' }) });
  eq((await api(`/api/sites/${SITE}/publish`, { who: P.admin, method: 'POST', body: {} })).status, 200, 'もう一度公開');
});

await check('Resend の設定の確かめ：読むだけ・止まっている受け口は、直すと言ったときだけ直す', async () => {
  const state = async () => (await (await fetch(`${RESEND}/__test`)).json()).hooks[0].status;
  await fetch(`${RESEND}/webhooks/wh_1`, { method: 'PATCH', headers: { Authorization: 'Bearer re_x' }, body: JSON.stringify({ status: 'disabled' }) });
  const dry = await cron('/api/cron/mail-setup'); eq([dry.status, dry.json?.webhook, dry.json?.newsletter, await state()], [200, 'disabled', true, 'disabled'], '読むだけ');
  const fix = await cron('/api/cron/mail-setup?apply=1'); eq([fix.json?.webhook, await state()], ['updated', 'enabled'], '直す');
});

// 見本の契約を残さない（毎日の読み直しの確かめが、次の回で数えないように）
await svc(`/laruhp_company_plans?cid=like.cmp_mail_*`, { method: 'DELETE' });
if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'mails.json'), JSON.stringify(kept.map(([name, m]) => ({ name, from: m.from, to: m.to, subject: m.subject, html: m.html, text: m.text })), null, 1)); }
console.log(failures.length ? `\n${okCount} 件 OK・${failures.length} 件 NG：${failures.join('／')}` : `\nすべて OK（${okCount} 件・見たメール ${kept.length} 通）`);
process.exit(failures.length ? 1 : 0);
