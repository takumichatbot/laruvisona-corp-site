#!/usr/bin/env node
// 隔離環境 v2 で、HP サービス（Next の API）を LARU アカウントの形（LARUHP_ACCOUNTS=larubot）で動かし、
// アプリが使う API を本物の流れで確かめる（つなぎ替え・2026-12-15）。
//
//   isolated-v2.sh api   … PostgREST・偽物の larubot・S3 の代わりを起動したうえで、Next を立てて、これを流す
//   node api-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
//
// 見本の会社：cmp_api（admin 501・member 502・readonly 503）と cmp_other（admin 504）。会社なしの人 505。
// 本番には一切つながない（Next は no-external-fetch.cjs で外への fetch を止めて動かす）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mintToken, mintSecurityEvent, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
import { roomy } from './roomy.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const STRIPE = opt('stripe', 'http://127.0.0.1:9830');
const larubotPort = Number(new URL(LARUBOT).port);
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();

let okCount = 0;
const failures = [];
async function check(name, fn) {
  await roomy(STATE);
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(a === b, `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

// ── 見本の人と会社 ──
const RUN = crypto.randomBytes(3).toString('hex');
const CO = `cmp_api_${RUN}`;
const OTHER = `cmp_other_${RUN}`;
const P = {
  admin: { uid: 501, cid: CO, perm: 'admin' },
  member: { uid: 502, cid: CO, perm: 'member' },
  readonly: { uid: 503, cid: CO, perm: 'readonly' },
  other: { uid: 504, cid: OTHER, perm: 'admin' },
  solo: { uid: 505, cid: undefined, perm: undefined },
};
const token = (who, extra = {}) => mintToken(STATE, { lbUid: who.uid, email: `u${who.uid}@example.com`, cid: who.cid, perm: who.perm, port: larubotPort, ...extra });

// ── PostgREST（service_role の内部トークン）で見本を用意する ──
async function svc(pathname, init = {}) {
  const res = await fetch(`${PGRST}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${pathname} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const rpc = (fn, args) => svc(`/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });

// ── HP の API ──
async function api(pathname, { who, method = 'GET', body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (who) h.Authorization = `Bearer ${typeof who === 'string' ? who : token(who)}`;
  if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${pathname}`, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* JSON でない */ }
  return { status: res.status, json, text };
}

for (const who of Object.values(P)) {
  await rpc('laruhp_ensure_profile', { p_id: subFor(who.uid), p_larubot_user_id: who.uid, p_email: `u${who.uid}@example.com`, p_company_public_id: who.cid ?? null });
}
const mk = async (company, uid, name) => {
  const r = await rpc('laruhp_create_site', {
    p_company: company, p_user: subFor(uid), p_limit: 5, p_name: name, p_slug: `api-${RUN}-${crypto.randomBytes(2).toString('hex')}`,
    p_industry: 'cafe', p_blocks: [], p_seo: {}, p_settings: {},
  });
  assert(r?.ok && r.site?.id, `サイトを作れない ${JSON.stringify(r).slice(0, 200)}`);
  return r.site;
};
const site = await mk(CO, P.admin.uid, '会社のサイト');
const otherSite = await mk(OTHER, P.other.uid, '別の会社のサイト');
const [contact] = await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: site.id, name: '問い合わせの人', email: 'c@example.com', message: 'こんにちは' }) });

console.log(`見本：会社 ${CO}（サイト ${site.id.slice(0, 8)}）・${OTHER}`);

await check('ログインなし・形の違うトークン・偽のトークンは 401', async () => {
  eq((await api('/api/sites')).status, 401, 'トークンなし');
  eq((await api('/api/sites', { who: 'a.b.c' })).status, 401, '形だけのトークン');
  const forged = token(P.admin).split('.');
  forged[1] = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(forged[1], 'base64url')), cid: OTHER })).toString('base64url');
  const r = await api('/api/sites', { who: forged.join('.') });
  eq(r.status, 401, '書き換えたトークン');
  eq(r.json?.code, 'token_invalid', '理由');
});

await check('ID トークンの形（typ=JWT）・別の宛先（aud）のトークンは受けない', async () => {
  eq((await api('/api/sites', { who: token(P.admin, { typ: 'JWT' }) })).status, 401, 'typ=JWT');
  eq((await api('/api/sites', { who: token(P.admin, { aud: ['larubot'] }) })).status, 401, 'aud に laru-hp が無い');
});

await check('サイトの一覧：いま開いている会社のサイトだけ（会社の人はだれでも。ほかの会社のものは出ない）', async () => {
  for (const who of [P.admin, P.member, P.readonly]) {
    const r = await api('/api/sites', { who });
    eq(r.status, 200, `${who.perm} の状態`);
    const ids = r.json.sites.map((s) => s.id);
    assert(ids.includes(site.id) && !ids.includes(otherSite.id), `${who.perm}：一覧が違う ${JSON.stringify(ids)}`);
  }
  const o = await api('/api/sites', { who: P.other });
  assert(o.json.sites.some((s) => s.id === otherSite.id) && !o.json.sites.some((s) => s.id === site.id), '別の会社の一覧が違う');
});

await check('会社を開いていない人（cid なし）は、サイトの API を使えない（403・company_required）', async () => {
  const r = await api('/api/sites', { who: P.solo });
  eq(r.status, 403, '状態');
  eq(r.json?.code, 'company_required', '理由');
});

let version;
await check('サイトを読む：会社の人は読める（版つき）。ほかの会社の人には「見つからない」', async () => {
  const r = await api(`/api/sites/${site.id}`, { who: P.readonly });
  eq(r.status, 200, '状態');
  eq(r.json.site.company_public_id, CO, '会社');
  assert(typeof r.json.content_version === 'string', '版が無い');
  version = r.json.content_version;
  eq((await api(`/api/sites/${site.id}`, { who: P.other })).status, 404, 'ほかの会社');
});

await check('保存：member は保存できる（画面の会社 x-laru-cid と版つき）。readonly は 403', async () => {
  const body = { name: '会社のサイト（保存）', expected_version: version };
  const ro = await api(`/api/sites/${site.id}`, { who: P.readonly, method: 'PUT', body, headers: { 'x-laru-cid': CO } });
  eq(ro.status, 403, 'readonly');
  eq(ro.json?.code, 'perm_readonly', 'readonly の理由');
  const r = await api(`/api/sites/${site.id}`, { who: P.member, method: 'PUT', body, headers: { 'x-laru-cid': CO } });
  eq(r.status, 200, `member の状態 ${r.text.slice(0, 120)}`);
  eq(r.json.site.name, '会社のサイト（保存）', '保存した名前');
  version = r.json.content_version;
});

await check('保存：画面の会社が無い・違うと 409（company_changed）。古い版は 409（version_conflict）', async () => {
  const none = await api(`/api/sites/${site.id}`, { who: P.member, method: 'PUT', body: { name: 'x', expected_version: version } });
  eq(none.status, 409, '会社なし');
  eq(none.json?.code, 'company_changed', '会社なしの理由');
  const other = await api(`/api/sites/${site.id}`, { who: P.member, method: 'PUT', body: { name: 'x', expected_version: version }, headers: { 'x-laru-cid': OTHER } });
  eq(other.json?.code, 'company_changed', '違う会社の理由');
  const stale = await api(`/api/sites/${site.id}`, { who: P.member, method: 'PUT', body: { name: 'y', expected_version: '0'.repeat(32) }, headers: { 'x-laru-cid': CO } });
  eq(stale.status, 409, '古い版');
});

await check('ほかの会社のサイトは、admin でも保存できない（見つからない）', async () => {
  const r = await api(`/api/sites/${otherSite.id}`, { who: P.admin, method: 'PUT', body: { name: '乗っ取り' }, headers: { 'x-laru-cid': CO } });
  eq(r.status, 404, '状態');
});

await check('公開：member は 403（admin だけ）。会社に契約が無ければ admin でも 403（subscription_required）', async () => {
  const m = await api(`/api/sites/${site.id}/publish`, { who: P.member, method: 'POST', headers: { 'x-laru-cid': CO } });
  eq(m.status, 403, 'member');
  eq(m.json?.code, 'perm_admin_required', 'member の理由');
  const a = await api(`/api/sites/${site.id}/publish`, { who: P.admin, method: 'POST', headers: { 'x-laru-cid': CO } });
  eq(a.status, 403, '契約なし');
  eq(a.json?.error, 'subscription_required', '契約なしの理由');
});

await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(P.admin.uid) }) });

await check('公開：会社の契約があれば admin が公開できる（版を指定。HTML ができ、公開の印が付く）', async () => {
  const r = await api(`/api/sites/${site.id}/publish`, { who: P.admin, method: 'POST', body: { expected_version: version }, headers: { 'x-laru-cid': CO } });
  eq(r.status, 200, `状態 ${r.text.slice(0, 160)}`);
  eq(r.json.success, true, 'success');
  const [row] = await svc(`/sites?id=eq.${site.id}&select=published,published_html`);
  assert(row.published === true && typeof row.published_html === 'string' && row.published_html.length > 100, '公開の印・HTML が無い');
});

await check('公開サイト：公開したサイトが /hp/<slug> で見え、問い合わせのフォームが新しい DB に入る（持ち主のメールは profiles から）', async () => {
  const page = await fetch(`${API}/hp/${site.slug}`);
  eq(page.status, 200, '公開サイトの状態');
  assert((await page.text()).includes('会社のサイト'), '公開サイトにサイトの名前が無い');
  const before = (await svc(`/contacts?site_id=eq.${site.id}&select=id`)).length;
  const r = await api('/api/contact', { method: 'POST', body: { siteId: site.id, name: '公開フォームの人', email: 'visitor@example.com', message: '見積もりをお願いします' } });
  eq(r.status, 200, `問い合わせ ${r.text.slice(0, 160)}`);
  eq(r.json?.ok, true, 'ok');
  eq((await svc(`/contacts?site_id=eq.${site.id}&select=id`)).length, before + 1, '問い合わせが入っていない');
  eq((await api('/api/contact', { method: 'POST', body: { siteId: otherSite.id, name: 'x', email: 'x@example.com', message: 'x' } })).status, 404, '公開していないサイト');
});

await check('契約の状態：会社の契約と、いまの会社・権限が出る（削除は larubot の画面なので null）', async () => {
  const r = await api('/api/account/status', { who: P.readonly });
  eq(r.status, 200, '状態');
  eq(r.json.plan, 'hp-bot-seo', 'プラン');
  eq(r.json.subscription_status, 'active', '契約の状態');
  eq(r.json.company?.cid, CO, '会社');
  eq(r.json.company?.perm, 'readonly', '権限');
  eq(r.json.deletion, null, '削除');
  eq(r.json.effective_plan, 'hp-bot-seo', '使えるプラン');
  eq(JSON.stringify(r.json.usage_limits?.ai), '{"reached":false}', '有料の会社にも月の AI の上限（達したかだけ）');
  eq(r.json.usage_limits?.upload, null, '有料の会社の写真は月の枚数を数えない');
  const o = await api('/api/account/status', { who: P.other });
  eq(o.json.plan, null, 'ほかの会社には契約が無い');
  eq(o.json.effective_plan, 'free', '契約の無い会社は無料');
  eq(JSON.stringify([o.json.usage_limits?.ai, o.json.usage_limits?.upload]), '[{"reached":false},{"reached":false}]', '無料の会社の上限（達したかだけ。回数や額は出さない）');
});

await check('問い合わせ：会社の人は読める。readonly は更新できない・member は消せない・admin は消せる', async () => {
  const r = await api(`/api/contacts?siteId=${site.id}`, { who: P.readonly });
  eq(r.status, 200, '読む');
  assert(r.json.contacts.some((c) => c.id === contact.id), '問い合わせが無い');
  eq((await api(`/api/contacts?siteId=${site.id}`, { who: P.other })).json.contacts.length, 0, 'ほかの会社には見えない');
  const patch = { id: contact.id, crm_status: 'in_progress' };
  eq((await api('/api/contacts', { who: P.readonly, method: 'PATCH', body: patch, headers: { 'x-laru-cid': CO } })).status, 403, 'readonly の更新');
  eq((await api(`/api/contacts?id=${contact.id}`, { who: P.member, method: 'DELETE', headers: { 'x-laru-cid': CO } })).status, 403, 'member の削除');
  const del = await api(`/api/contacts?id=${contact.id}`, { who: P.admin, method: 'DELETE', headers: { 'x-laru-cid': CO } });
  eq(del.status, 200, `admin の削除 ${del.text.slice(0, 120)}`);
});

await check('写真：member が置ける（S3 の会社ごとの場所。署名なしで読める）。readonly は 403', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const form = () => { const f = new FormData(); f.append('file', new Blob([png], { type: 'image/png' }), 'a.png'); return f; };
  const ro = await api('/api/images/upload', { who: P.readonly, method: 'POST', raw: form() });
  eq(ro.status, 403, 'readonly');
  const r = await api('/api/images/upload', { who: P.member, method: 'POST', raw: form() });
  eq(r.status, 200, `状態 ${r.text.slice(0, 160)}`);
  assert(r.json.url.includes(`/site-images/company/${CO}/`), `置き場所が会社ごとでない ${r.json.url}`);
  const got = await fetch(r.json.url);
  eq(got.status, 200, '置いた写真を読む');
});

await check('通知の端末：結び付け・確かめ・外す（人ごと）', async () => {
  const t = `apns-${crypto.randomBytes(12).toString('hex')}`;
  eq((await api('/api/app-push', { who: P.member, method: 'POST', body: { token: t, platform: 'ios' } })).status, 200, '結び付け');
  eq((await api('/api/app-push', { who: P.member, method: 'PATCH', body: { token: t } })).json.owned, true, '自分の端末');
  eq((await api('/api/app-push', { who: P.admin, method: 'PATCH', body: { token: t } })).json.owned, false, 'ほかの人の端末');
  eq((await api('/api/app-push', { who: P.member, method: 'DELETE', body: { token: t } })).status, 200, '外す');
});

// larubot の知らせ（会社で起きたこと・28 回目の 4 章）：端末を結び付けると、そのときの会社を控える（90 の 18）。
// 知らせは 202 で受け、同じ jti の 2 回目も 202。会社から外れた知らせで、その人のその会社の控えを外す
await check('知らせ（会社で起きたこと）：端末の会社を控える・202 で受ける・会社から外れたら控えを外す', async () => {
  // この確かめだけの人（会社から外れる知らせを送るため、ほかの確かめの人は使わない）
  const pushy = { uid: 506, cid: CO, perm: 'member' };
  await rpc('laruhp_ensure_profile', { p_id: subFor(pushy.uid), p_larubot_user_id: pushy.uid, p_email: `u${pushy.uid}@example.com`, p_company_public_id: CO });
  const t = `apns-${crypto.randomBytes(12).toString('hex')}`;
  eq((await api('/api/app-push', { who: pushy, method: 'POST', body: { token: t, platform: 'ios' } })).status, 200, '結び付け');
  const noted = await svc(`/laruhp_push_companies?cid=eq.${CO}&user_id=eq.${subFor(pushy.uid)}&select=cid`);
  eq(noted.length, 1, '会社の控え');
  // ほかの会社の人の結び付けは、その人の会社だけを控える
  const t2 = `apns-${crypto.randomBytes(12).toString('hex')}`;
  eq((await api('/api/app-push', { who: P.other, method: 'POST', body: { token: t2, platform: 'ios' } })).status, 200, 'ほかの会社の結び付け');
  eq((await svc(`/laruhp_push_companies?cid=eq.${CO}&user_id=eq.${subFor(P.other.uid)}&select=cid`)).length, 0, 'ほかの会社の人は控えない');
  const send = async (type, body, extra = {}) => {
    const set = mintSecurityEvent(STATE, { port: larubotPort, type, body, ...extra });
    return api('/api/laru/events', { method: 'POST', raw: set, headers: { 'Content-Type': 'application/secevent+jwt' } });
  };
  const jti = crypto.randomUUID();
  const act = { cid: CO, service: 'call', type: 'reception', id: '101', audience: 'all' };
  eq((await send('https://larubot.tokyo/events/activity', act, { jti })).status, 202, '受付の知らせ');
  eq((await send('https://larubot.tokyo/events/activity', act, { jti })).status, 202, '同じ知らせの 2 回目');
  eq((await send('https://larubot.tokyo/events/activity', { ...act, audience: [subFor(pushy.uid)] })).status, 202, '人の並びの知らせ');
  eq((await send('https://larubot.tokyo/events/activity', { ...act, type: 'voicemail' })).status, 202, '知らない種類は受けるだけ');
  eq((await send('https://larubot.tokyo/events/activity', { ...act, id: '../x' })).status, 400, '形の違う ID');
  // 会社から外れた（perm が null）：その人のその会社の控えを外す
  // 外れた人が作ったサイトの「作った人」は、会社に残っている人へ（知らせの届け先が無くならないように。lib/hp-account/company-people.ts）
  const left = (await svc('/sites', { method: 'POST', body: JSON.stringify({ name: '引き継ぐサイト', slug: `left-${RUN}`, company_public_id: CO, user_id: subFor(pushy.uid), blocks_json: [], settings_json: {} }) }))[0];
  eq((await send('https://larubot.tokyo/events/membership-changed', { cid: CO, sub: subFor(pushy.uid), perm: null })).status, 202, '会社から外れた知らせ');
  const heir = (await svc(`/sites?id=eq.${left.id}&select=user_id`))[0].user_id;
  assert(heir && heir !== subFor(pushy.uid), `引き継いだ人 ${heir}`);
  eq((await svc(`/profiles?id=eq.${subFor(pushy.uid)}&select=larubot_company_public_id`))[0].larubot_company_public_id, null, '最後に使った会社の印');
  await svc(`/sites?id=eq.${left.id}`, { method: 'DELETE' });
  eq((await svc(`/laruhp_push_companies?cid=eq.${CO}&user_id=eq.${subFor(pushy.uid)}&select=cid`)).length, 0, '控えを外した');
  await api('/api/app-push', { who: P.other, method: 'DELETE', body: { token: t2 } });
});

// 会社が消えた知らせ（署名つき）：サイトのほかに、写真・会社ごとの控えも片付ける（lib/hp-account/company-gone.ts。202 を返したあと）
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const photoOf = async (who) => {
  const f = new FormData(); f.append('file', new Blob([PNG], { type: 'image/png' }), 'a.png');
  const r = await api('/api/images/upload', { who, method: 'POST', raw: f });
  eq(r.status, 200, `写真を置く ${r.text.slice(0, 120)}`);
  return r.json.url;
};
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return true; if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 300)); } };
await check('会社が消えた知らせ（署名つき）：サイトといっしょに、写真・会社ごとの控えも消える。ほかの会社の写真は残る', async () => {
  const goneCo = `cmp_del_${RUN}`, boss = { uid: 506, cid: goneCo, perm: 'admin' };
  const s1 = await mk(goneCo, 506, '消す会社のサイト');
  const mine = await photoOf(boss), other = await photoOf(P.member);
  await svc('/laruhp_company_brand', { method: 'POST', body: JSON.stringify({ cid: goneCo }) });
  eq((await svc(`/laruhp_usage_budget?cid=eq.${goneCo}&select=cid`)).length > 0, true, '利用量の控え');
  const set = mintSecurityEvent(STATE, { port: larubotPort, type: 'https://larubot.tokyo/events/company-deleted', body: { cid: goneCo } });
  eq((await api('/api/laru/events', { method: 'POST', raw: set, headers: { 'Content-Type': 'application/secevent+jwt' } })).status, 202, '知らせ');
  eq((await svc(`/sites?id=eq.${s1.id}&select=id`)).length, 0, 'サイト');
  assert(await until(async () => (await fetch(mine)).status === 404), '写真が残っている');
  assert(await until(async () => (await svc(`/laruhp_company_brand?cid=eq.${goneCo}&select=cid`)).length === 0 && (await svc(`/laruhp_usage_budget?cid=eq.${goneCo}&select=cid`)).length === 0), '会社ごとの控えが残っている');
  eq((await fetch(other)).status, 200, 'ほかの会社の写真');
});

// 通知を試す（自分の端末へ 1 通。隔離環境には APNs・FCM の鍵が無いので 503。続けて押すと 429）
await check('通知を試す：ログインなしは 401・送り手が無いと 503・続けて押すと 429', async () => {
  eq((await api('/api/app-push/test', { method: 'POST', body: {} })).status, 401, 'ログインなし');
  const first = await api('/api/app-push/test', { who: P.readonly, method: 'POST', body: {} });
  eq(first.status, 503, '送り手が無い');
  eq(first.json.error, '通知の仕組みの準備ができていません。', '断りの文');
  eq((await api('/api/app-push/test', { who: P.readonly, method: 'POST', body: {} })).status, 429, '続けて押す');
  eq((await api('/api/app-push/test', { who: P.admin, method: 'POST', raw: 'x', headers: { 'Content-Type': 'application/json' } })).status, 400, '形の違う本文');
});

// 通知の種類ごとの受け取り（人ごと。90 の 18：laruhp_push_prefs）
await check('通知の種類ごとの受け取り：読む・止める・知らない種類は 400・人ごと', async () => {
  const first = await api('/api/app-push/prefs', { who: P.readonly });
  eq(first.status, 200, '読む');
  eq(first.json.available, true, '選べる');
  eq(first.json.kinds.length, 8, '種類の数');
  const put = await api('/api/app-push/prefs', { who: P.readonly, method: 'PUT', body: { muted: ['booking', 'hp_order', 'booking'] } });
  eq(put.status, 200, `止める ${put.text.slice(0, 120)}`);
  eq(JSON.stringify(put.json.muted), JSON.stringify(['booking', 'hp_order']), '止めた種類（重なりなし）');
  eq(JSON.stringify((await api('/api/app-push/prefs', { who: P.readonly })).json.muted), JSON.stringify(['booking', 'hp_order']), '読み直し');
  eq(JSON.stringify((await api('/api/app-push/prefs', { who: P.admin })).json.muted), '[]', 'ほかの人は別');
  eq((await api('/api/app-push/prefs', { who: P.readonly, method: 'PUT', body: { muted: ['everything'] } })).status, 400, '知らない種類');
  eq((await api('/api/app-push/prefs', { who: P.readonly, method: 'PUT', body: { muted: [], extra: 1 } })).status, 400, '知らない項目');
  eq((await api('/api/app-push/prefs', { who: P.readonly, method: 'PUT', body: { muted: [] } })).status, 200, '元に戻す');
  eq((await api('/api/app-push/prefs')).status, 401, 'ログインなし');
});

await check('サイトを作る・複製する：会社の admin だけ（member は 403）。上限と契約は会社ごと', async () => {
  const body = { name: 'API で作ったサイト', industry: 'cafe' };
  const m = await api('/api/sites', { who: P.member, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(m.status, 403, 'member'); eq(m.json?.code, 'perm_admin_required', 'member の理由');
  const r = await api('/api/sites', { who: P.admin, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(r.status, 201, `作る ${r.text.slice(0, 160)}`);
  eq(r.json.site.company_public_id, CO, '会社のもの');
  const d = await api(`/api/sites/${site.id}/duplicate`, { who: P.admin, method: 'POST', headers: { 'x-laru-cid': CO } });
  eq(d.status, 201, `複製 ${d.text.slice(0, 160)}`);
  eq(d.json.site.company_public_id, CO, '複製も会社のもの');
  eq((await api(`/api/sites/${site.id}/duplicate`, { who: P.member, method: 'POST', headers: { 'x-laru-cid': CO } })).status, 403, 'member の複製');
});

await check('商品：member が足せる・readonly は読めるが消せない・ほかの会社には見えない', async () => {
  const add = await api('/api/products', { who: P.member, method: 'POST', body: { siteId: site.id, name: 'コーヒー豆', price: 1200 }, headers: { 'x-laru-cid': CO } });
  eq(add.status, 200, `足す ${add.text.slice(0, 160)}`);
  const pid = add.json.product.id;
  const list = await api(`/api/products?siteId=${site.id}`, { who: P.readonly });
  assert(list.json.products.some((x) => x.id === pid), 'readonly に見えない');
  eq((await api(`/api/products?siteId=${site.id}&productId=${pid}`, { who: P.readonly, method: 'DELETE', headers: { 'x-laru-cid': CO } })).status, 403, 'readonly の削除');
  eq((await api(`/api/products?siteId=${site.id}`, { who: P.other })).status, 404, 'ほかの会社');
});

await check('スタンプカード：設定と発行と押印（新しい DB の関数は会社で持ち主を確かめる：p_company）', async () => {
  const conf = await api('/api/loyalty', { who: P.member, method: 'POST', body: { action: 'configure', siteId: site.id, maxStamps: 5, reward: 'コーヒー1杯', cardName: '見本のカード' }, headers: { 'x-laru-cid': CO } });
  eq(conf.status, 200, `設定 ${conf.text.slice(0, 160)}`);
  const issue = await api('/api/loyalty', { who: P.member, method: 'POST', body: { action: 'issue', siteId: site.id, customerName: '見本 花子' }, headers: { 'x-laru-cid': CO } });
  eq(issue.status, 200, `発行 ${issue.text.slice(0, 160)}`);
  const stamp = await api(`/api/loyalty?cardId=${issue.json.cardId}`, { who: P.member, method: 'PATCH', headers: { 'x-laru-cid': CO } });
  eq(stamp.status, 200, `押印 ${stamp.text.slice(0, 160)}`);
  eq(stamp.json.stamps, 1, 'スタンプの数');
  eq((await api(`/api/loyalty?cardId=${issue.json.cardId}`, { who: P.other, method: 'PATCH', headers: { 'x-laru-cid': OTHER } })).status >= 400, true, 'ほかの会社は押せない');
  const view = await api(`/api/loyalty?siteId=${site.id}`, { who: P.readonly });
  eq(view.status, 200, '一覧');
  eq(view.json.config?.maxStamps, 5, '設定が残っている');
});

await check('ステップ配信：member が作る・有効にする・消す（新しい DB の関数は会社で持ち主を確かめる）。readonly は読めるが作れない', async () => {
  const body = { siteId: site.id, name: '見本のステップ配信', trigger: 'manual', steps: [{ delay: 0, subject: 'ようこそ', body: 'はじめまして' }] };
  const ro = await api('/api/sequences', { who: P.readonly, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(ro.status, 403, 'readonly'); eq(ro.json?.code, 'perm_readonly', 'readonly の理由');
  eq((await api('/api/sequences', { who: P.member, method: 'POST', body })).status, 409, '画面の会社なし');
  const add = await api('/api/sequences', { who: P.member, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(add.status, 200, `作る ${add.text.slice(0, 160)}`);
  const id = add.json.sequence.id;
  const list = await api(`/api/sequences?siteId=${site.id}`, { who: P.readonly });
  eq(list.status, 200, '一覧');
  assert(list.json.sequences.some((x) => x.id === id), 'readonly に見えない');
  const on = await api(`/api/sequences?siteId=${site.id}&sequenceId=${id}`, { who: P.member, method: 'PATCH', body: { active: true }, headers: { 'x-laru-cid': CO } });
  eq(on.status, 200, `有効にする ${on.text.slice(0, 160)}`);
  eq(on.json.sequence.active, true, '有効');
  // 作った人（member）と違う admin も直せる（会社のもの）
  const rename = await api(`/api/sequences?siteId=${site.id}&sequenceId=${id}`, { who: P.admin, method: 'PATCH', body: { name: '名前を変えた' }, headers: { 'x-laru-cid': CO } });
  eq(rename.status, 200, `名前 ${rename.text.slice(0, 160)}`);
  eq(rename.json.sequence.name, '名前を変えた', '名前');
  eq((await api(`/api/sequences?siteId=${site.id}`, { who: P.other })).status, 404, 'ほかの会社');
  const del = await api(`/api/sequences?siteId=${site.id}&sequenceId=${id}`, { who: P.member, method: 'DELETE', headers: { 'x-laru-cid': CO } });
  eq(del.status, 200, `消す ${del.text.slice(0, 160)}`);
  const after = await api(`/api/sequences?siteId=${site.id}`, { who: P.member });
  assert(!after.json.sequences.some((x) => x.id === id), '消えていない');
});

await check('メール配信の一時停止：member が止める・readonly は読めるが変えられない・ほかの会社は 404', async () => {
  const stop = await api('/api/newsletter/settings', { who: P.member, method: 'POST', body: { siteId: site.id, paused: true }, headers: { 'x-laru-cid': CO } });
  eq(stop.status, 200, `止める ${stop.text.slice(0, 160)}`);
  const read = await api(`/api/newsletter/settings?siteId=${site.id}`, { who: P.readonly });
  eq(read.json?.paused, true, '止まっている');
  eq((await api('/api/newsletter/settings', { who: P.readonly, method: 'POST', body: { siteId: site.id, paused: false }, headers: { 'x-laru-cid': CO } })).status, 403, 'readonly');
  eq((await api(`/api/newsletter/settings?siteId=${site.id}`, { who: P.other })).status, 404, 'ほかの会社');
  const resume = await api('/api/newsletter/settings', { who: P.member, method: 'POST', body: { siteId: site.id, paused: false }, headers: { 'x-laru-cid': CO } });
  eq(resume.status, 200, '再開');
});

await check('AI：会社の契約で使える（member）。readonly は 403、画面の会社なしは 409、契約の無い会社は無料。回数は使う人ごとに、月の AI の上限は会社ごとに見る', async () => {
  const body = { siteId: site.id };
  const ro = await api('/api/ai/chat-analysis', { who: P.readonly, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(ro.status, 403, 'readonly'); eq(ro.json?.code, 'perm_readonly', 'readonly の理由');
  eq((await api('/api/ai/chat-analysis', { who: P.member, method: 'POST', body })).status, 409, '画面の会社なし');
  const r = await api('/api/ai/chat-analysis', { who: P.member, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(r.status, 200, `会話が無いときの答え ${r.text.slice(0, 160)}`);
  eq(r.json?.analysis, null, '会話が無い');
  const used = await svc(`/hp_ai_usage?user_id=eq.${subFor(P.member.uid)}&select=scope,used`);
  assert(used.some((u) => u.scope === 'assistant') && used.some((u) => u.scope === 'chat-analysis'), `回数が数えられていない ${JSON.stringify(used)}`);
  eq(JSON.stringify(await svc(`/laruhp_usage_budget?cid=eq.${CO}&select=kind,used`)), JSON.stringify([{ kind: 'ai', used: 0 }]), '有料の会社も月の上限を見る（会話が無いので AI は呼ばず、額は足さない）');
  const noPlan = await api('/api/ai/chat-analysis', { who: P.other, method: 'POST', body: { siteId: otherSite.id }, headers: { 'x-laru-cid': OTHER } });
  eq(noPlan.status, 200, `契約の無い会社は無料で使える ${noPlan.text.slice(0, 120)}`);
  eq(JSON.stringify(await svc(`/laruhp_usage_budget?cid=eq.${OTHER}&select=kind,used`)), JSON.stringify([{ kind: 'ai', used: 0 }]), '無料の会社も、AI を呼ばなければ額は足さない');
  const lead = await api('/api/ai/lead-score', { who: P.member, method: 'POST', body: { siteId: otherSite.id }, headers: { 'x-laru-cid': CO } });
  eq(lead.status, 403, 'ほかの会社のサイト');
  // 押す前の表示：契約の無い会社は contract、ログインなしは login
  eq((await api('/api/ai/section-proposal', { who: P.other })).json?.reason, 'not-ready', '契約の無い会社も無料で出す（この環境は AI の鍵が無いので準備中）');
  eq((await api('/api/ai/design-intent', {})).json?.reason, 'login', 'ログインなしの表示');
});

await check('月の上限：決まった額の AI は使う前に足す。上限に達したら 429（usage_limit・回数や額は出さない）。AI を呼ばない機能は止めない。無料の写真は枚数。独自ドメインは有料プランから', async () => {
  const h = { 'x-laru-cid': OTHER };
  const usage = async (kind) => (await svc(`/laruhp_usage_budget?cid=eq.${OTHER}&kind=eq.${kind}&select=used`))[0]?.used ?? 0;
  // 短い判定（1 円）は、使う前に決まった額を足す（この環境は AI の鍵が無いので、その先は 503）
  const intent = await api('/api/ai/design-intent', { who: P.other, method: 'POST', body: { text: '明るく' }, headers: h });
  eq(intent.status, 503, `AI の鍵が無いので 503 ${intent.text.slice(0, 120)}`);
  eq(await usage('ai'), 100, '1 円＝100');
  // 無料の上限（100 円＝10000）に達した会社は、AI を断る。画面に出すのは「達したか」だけ
  await svc(`/laruhp_usage_budget?cid=eq.${OTHER}&kind=eq.ai`, { method: 'PATCH', body: JSON.stringify({ used: 10000 }) });
  const over = await api('/api/ai/copy', { who: P.other, method: 'POST', body: { blockType: 'hero', businessName: '試験', industry: 'other' }, headers: h });
  eq(over.status, 429, `上限に達した ${over.text.slice(0, 160)}`);
  eq(over.json?.code, 'usage_limit', '理由');
  assert(/上限に達しました/.test(over.json?.error || '') && !/\d+\s*(円|回|%)/.test(over.json?.error || ''), `回数や額を出さない ${over.json?.error}`);
  assert(/T15:00:00\.000Z$/.test(over.json?.resets_at || ''), `数え直す日時 ${over.json?.resets_at}`);
  eq(await usage('ai'), 10000, '断った回は足さない');
  eq(JSON.stringify((await api('/api/account/status', { who: P.other })).json.usage_limits?.ai), '{"reached":true}', '画面の表示');
  // AI を呼ばない機能（用意した写真を選ぶ）は止めない
  const lib = await api('/api/ai/site-images', { who: P.other, method: 'POST', body: { industry: 'other' }, headers: h });
  assert(lib.status !== 429, `AI の上限で写真の一覧まで止まった ${lib.status} ${lib.text.slice(0, 120)}`);
  // 写真の追加は枚数（AI の上限とは別）。100 枚に達したら 429
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const upload = () => { const f = new FormData(); f.append('file', new Blob([png], { type: 'image/png' }), 'a.png'); return api('/api/images/upload', { who: P.other, method: 'POST', raw: f }); };
  const up = await upload();
  eq(up.status, 200, `無料の会社の写真 ${up.text.slice(0, 120)}`);
  eq(await usage('upload'), 1, '写真の枚数');
  await svc(`/laruhp_usage_budget?cid=eq.${OTHER}&kind=eq.upload`, { method: 'PATCH', body: JSON.stringify({ used: 100 }) });
  const upOver = await upload();
  eq(upOver.status, 429, '写真の上限'); eq(upOver.json?.kind, 'upload', '写真の上限の種類');
  // 有料の会社の写真は月の枚数を数えない
  await svc(`/laruhp_usage_budget?cid=eq.${CO}&kind=eq.upload`, { method: 'DELETE' });
  const paidUp = await (() => { const f = new FormData(); f.append('file', new Blob([png], { type: 'image/png' }), 'a.png'); return api('/api/images/upload', { who: P.member, method: 'POST', raw: f }); })();
  eq(paidUp.status, 200, '有料の会社の写真');
  eq((await svc(`/laruhp_usage_budget?cid=eq.${CO}&kind=eq.upload&select=used`)).length, 0, '有料の会社の写真は数えない');
  // 独自ドメインは有料プランから（無料の会社の admin でも足せない）
  const dom = await api(`/api/sites/${otherSite.id}/domain`, { who: P.other, method: 'PUT', body: { customDomain: 'free.example.com' }, headers: h });
  eq(dom.status, 403, '無料の会社の独自ドメイン'); eq(dom.json?.code, 'paid_plan_required', '理由');
});

await check('CRM の返信：member は送るところまで進む（メールの鍵が無いので 503）。readonly は 403。ほかの会社の問い合わせは 403', async () => {
  // 見本の問い合わせ（contact）は、上の「問い合わせ」で admin が消したので、新しく置く
  const [fresh] = await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: site.id, name: '返信を待つ人', email: 'r@example.com', message: '質問です' }) });
  const body = { contactId: fresh.id, message: 'お問い合わせありがとうございます' };
  eq((await api('/api/crm/reply', { who: P.readonly, method: 'POST', body, headers: { 'x-laru-cid': CO } })).status, 403, 'readonly');
  const m = await api('/api/crm/reply', { who: P.member, method: 'POST', body, headers: { 'x-laru-cid': CO } });
  eq(m.status, 503, `member ${m.text.slice(0, 160)}`);
  eq(m.json?.error, 'いまは、メールを送れません。時間をおいて、もう一度お試しください', '送る手前まで進んだ');
  eq((await api('/api/crm/reply', { who: P.other, method: 'POST', body, headers: { 'x-laru-cid': OTHER } })).status, 403, 'ほかの会社');
  // 無い問い合わせは 404（DB の不調の 503 と分ける）
  eq((await api('/api/crm/reply', { who: P.member, method: 'POST', body: { ...body, contactId: crypto.randomUUID() }, headers: { 'x-laru-cid': CO } })).status, 404, '無い問い合わせ');
});

await check('サイトの会員を消す：会社の admin だけ（member は 403）。ほかの会社は 403', async () => {
  const [mem] = await svc('/hp_members', { method: 'POST', body: JSON.stringify({ site_id: site.id, email: `member-${RUN}@example.com`, password_hash: 'x', name: '会員の人' }) });
  const q = `/api/hp/members/manage?memberId=${mem.id}&siteId=${site.id}`;
  const m = await api(q, { who: P.member, method: 'DELETE', headers: { 'x-laru-cid': CO } });
  eq(m.status, 403, 'member'); eq(m.json?.code, 'perm_admin_required', 'member の理由');
  eq((await api(q, { who: P.other, method: 'DELETE', headers: { 'x-laru-cid': OTHER } })).status, 403, 'ほかの会社');
  eq((await api(q, { who: P.admin, method: 'DELETE', headers: { 'x-laru-cid': CO } })).status, 200, 'admin');
  eq((await svc(`/hp_members?id=eq.${mem.id}&select=id`)).length, 0, '消えている');
});

await check('記事：member は下書きだけ（公開して足す・公開中を直す・消すは admin）。readonly は読めるが直せない', async () => {
  const draft = await api(`/api/sites/${site.id}/posts`, { who: P.member, method: 'POST', body: { title: '下書きの記事', content: '本文' }, headers: { 'x-laru-cid': CO } });
  eq(draft.status, 200, `下書き ${draft.text.slice(0, 160)}`);
  const pub = await api(`/api/sites/${site.id}/posts`, { who: P.member, method: 'POST', body: { title: '公開の記事', published: true }, headers: { 'x-laru-cid': CO } });
  eq(pub.status, 403, 'member の公開'); eq(pub.json?.code, 'perm_admin_required', 'member の公開の理由');
  const id = draft.json.post.id;
  eq((await api(`/api/posts/${id}`, { who: P.readonly })).status, 200, 'readonly が読む');
  eq((await api(`/api/posts/${id}`, { who: P.readonly, method: 'PATCH', body: { title: 'x' }, headers: { 'x-laru-cid': CO } })).status, 403, 'readonly が直す');
  eq((await api(`/api/posts/${id}`, { who: P.member, method: 'PATCH', body: { title: '直した下書き' }, headers: { 'x-laru-cid': CO } })).status, 200, 'member が下書きを直す');
  eq((await api(`/api/posts/${id}`, { who: P.member, method: 'PATCH', body: { published: true }, headers: { 'x-laru-cid': CO } })).status, 403, 'member が公開する');
  eq((await api(`/api/posts/${id}`, { who: P.admin, method: 'PATCH', body: { published: true }, headers: { 'x-laru-cid': CO } })).status, 200, 'admin が公開する');
  eq((await api(`/api/posts/${id}`, { who: P.member, method: 'PATCH', body: { title: '公開中を直す' }, headers: { 'x-laru-cid': CO } })).status, 403, 'member が公開中を直す');
  eq((await api(`/api/posts/${id}`, { who: P.other })).status, 404, 'ほかの会社');
  eq((await api(`/api/posts/${id}`, { who: P.member, method: 'DELETE', headers: { 'x-laru-cid': CO } })).status, 403, 'member が消す');
  eq((await api(`/api/posts/${id}`, { who: P.admin, method: 'DELETE', headers: { 'x-laru-cid': CO } })).status, 200, 'admin が消す');
});

await check('独自ドメイン・会話・LARUbot の会社づくり：読むのは会社の人、ドメインの追加は admin だけ。LARUbot の会社づくりは 410（larubot の画面で）', async () => {
  const dom = await api(`/api/sites/${site.id}/domain`, { who: P.readonly });
  eq(dom.status, 200, `ドメインの状態 ${dom.text.slice(0, 160)}`);
  assert(Array.isArray(dom.json?.domains), 'ドメインの一覧が無い');
  eq((await api(`/api/sites/${site.id}/domain`, { who: P.other })).status, 404, 'ほかの会社のドメイン');
  const add = await api(`/api/sites/${site.id}/domain`, { who: P.member, method: 'PUT', body: { customDomain: 'shop.example.com' }, headers: { 'x-laru-cid': CO } });
  eq(add.status, 403, 'member のドメインの追加'); eq(add.json?.code, 'perm_admin_required', 'member の理由');
  const conv = await api('/api/larubot/conversations', { who: P.readonly });
  eq(conv.status, 200, '会話のサイトの一覧');
  assert(conv.json.sites.some((x) => x.id === site.id && x.access === 'viewer'), `readonly は viewer ${JSON.stringify(conv.json).slice(0, 160)}`);
  eq((await api(`/api/larubot/conversations?siteId=${otherSite.id}`, { who: P.member })).status, 403, 'ほかの会社の会話');
  const setup = await api('/api/larubot/setup', { who: P.admin, method: 'POST', body: { site_id: site.id, plan: 'lite' }, headers: { 'x-laru-cid': CO } });
  eq(setup.status, 410, 'LARUbot の会社づくり'); eq(setup.json?.code, 'use_larubot_companies', '理由');
});

await check('サイトの削除：会社の admin だけ（member は 403）。消すと一覧から消える', async () => {
  const extra = await mk(CO, P.admin.uid, '消すサイト');
  const m = await api(`/api/sites/${extra.id}`, { who: P.member, method: 'DELETE', headers: { 'x-laru-cid': CO } });
  eq(m.status, 403, 'member'); eq(m.json?.code, 'perm_admin_required', 'member の理由');
  eq((await api(`/api/sites/${extra.id}`, { who: P.other, method: 'DELETE', headers: { 'x-laru-cid': OTHER } })).status, 404, 'ほかの会社');
  const a = await api(`/api/sites/${extra.id}`, { who: P.admin, method: 'DELETE', headers: { 'x-laru-cid': CO } });
  eq(a.status, 200, `admin ${a.text.slice(0, 160)}`);
  eq((await svc(`/sites?id=eq.${extra.id}&select=id`)).length, 0, '消えていない');
});

await check('版の一覧（公開のときに残る）は会社の人が読める。ほかの会社は 404', async () => {
  const r = await api(`/api/sites/${site.id}/versions`, { who: P.readonly });
  eq(r.status, 200, '状態');
  assert(r.json.versions.length >= 1, '版が無い');
  eq((await api(`/api/sites/${site.id}/versions`, { who: P.other })).status, 404, 'ほかの会社');
});

await check('larubot からの取り消し：所属が変わったあと、その前に出たトークンは 401（token_revoked）', async () => {
  const old = token(P.member, { iatOffset: -30 });
  eq((await api('/api/sites', { who: old })).status, 200, '取り消し前');
  await rpc('laruhp_security_event', { p_jti: `jti-${RUN}-m`, p_kind: 'membership-changed', p_toe: new Date(Date.now() - 5000).toISOString(), p_cid: CO, p_sub: subFor(P.member.uid), p_perm: 'readonly' });
  const late = token(P.member, { iatOffset: -20 });
  const r = await api('/api/sites', { who: late });
  eq(r.status, 401, '取り消し後');
  eq(r.json?.code, 'token_revoked', '理由');
  eq((await api('/api/sites', { who: token(P.member, { perm: 'readonly' }) })).status, 200, '新しいトークンは通る');
});

await check('会社の削除の知らせのあと、その会社のトークンは受けない（サイトも消える）', async () => {
  await rpc('laruhp_security_event', { p_jti: `jti-${RUN}-c`, p_kind: 'company-deleted', p_toe: new Date().toISOString(), p_cid: OTHER });
  // 取り消しの確かめは、通った結果を同じトークン（同じ発行の時刻）について 10 秒だけ覚える（lib/hp-account/identity.ts）。
  // 直前（10 秒以内）に使ったどのトークンとも発行の時刻が重ならないものにする（1 分前の発行。有効期限は今から）
  const r = await api('/api/sites', { who: token(P.other, { iatOffset: -60 }) });
  eq(r.status, 401, '状態');
  const rows = await svc(`/sites?id=eq.${otherSite.id}&select=id`);
  eq(rows.length, 0, 'サイトが消えていない');
});

// ── 段階 1 の C（larubot 側の 10 回目の返事）：サーバー同士の API・口座をつなぐ口・消えた会社の確かめ ──
const fake = async (pathname, init = {}) => {
  const res = await fetch(`${LARUBOT}${pathname}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* JSON でない */ }
  return { status: res.status, json, text, location: res.headers.get('location') };
};
// この回の会社を、偽物の larubot に「有る会社」として足す（larubot に無い会社は、消えた会社として扱われる）
await fake('/__test/hp/company', { method: 'POST', body: JSON.stringify({ cid: CO }) });
const opsAdmin = { uid: 509, cid: undefined, perm: undefined }; // 運営は isolated-v2.sh の api で ADMIN_EMAIL にした u509（ほかの確かめでは使わない人）
const sameOrigin = { Origin: new URL(API).origin };
const withCid = { 'x-laru-cid': CO };

await check('サーバーの名乗りの確かめ（/api/laru/server-check）：運営だけ・同じサイトからだけ。client_credentials が通り、新しい DB に届き、知らせの控えの数を返す（トークンは出さない）', async () => {
  await rpc('laruhp_ensure_profile', { p_id: subFor(opsAdmin.uid), p_larubot_user_id: opsAdmin.uid, p_email: `u${opsAdmin.uid}@example.com`, p_company_public_id: null });
  eq((await api('/api/laru/server-check', { who: P.admin, method: 'POST', headers: sameOrigin })).status, 403, '運営でない会社の admin');
  eq((await api('/api/laru/server-check', { who: opsAdmin, method: 'POST' })).status, 403, 'Origin なし');
  eq((await api('/api/laru/server-check', { who: opsAdmin, method: 'POST', headers: { Origin: 'https://evil.example' } })).status, 403, 'ほかのサイトから');
  const before = (await fake('/__test/hp/state')).json.server_tokens;
  const r = await api('/api/laru/server-check', { who: opsAdmin, method: 'POST', headers: sameOrigin });
  eq(r.status, 200, '状態');
  eq((await fake('/__test/hp/state')).json.server_tokens - before, 1, '札の口を呼んだ回数');
  eq(r.json?.ok, true, 'ok');
  eq(r.json?.db, 'ok', '新しい DB');
  eq(r.json?.client_id, 'laru-hp-server', 'client_id');
  eq(r.json?.kid, 'hp-v2-1', 'kid');
  eq(r.json?.scope, 'hp.companies.read hp.payments.read hp.entitlement.write hp.store.write', 'scope');
  assert(Number.isInteger(r.json?.events) && r.json.events >= 2, `知らせの控えの数：${r.json?.events}`);
  assert(!/eyJ/.test(r.text), 'トークンらしい値が答えに出た');
});

await check('サーバー同士の API を 1 回ずつ（server-check の probe_cid）：有る会社は gone に入らない・口座は none・権利の連携は状態を変えずに invalid_state。無い会社は gone・口座は not_found', async () => {
  const before = (await fake('/__test/hp/state')).json.server_tokens;
  const r = await api('/api/laru/server-check', { who: opsAdmin, method: 'POST', headers: { ...sameOrigin, 'content-type': 'application/json' }, raw: JSON.stringify({ probe_cid: CO }) });
  eq(r.status, 200, '状態');
  eq((await fake('/__test/hp/state')).json.server_tokens - before, 1, '札の口を呼んだ回数（3 つの API も同じ札）');
  eq(JSON.stringify(r.json?.probe), JSON.stringify({ status: { gone: false }, payments: { state: 'none', charges_enabled: false, can_continue: true, has_account: false }, entitlement: { check: 'invalid_state' } }), 'probe');
  const gone = await api('/api/laru/server-check', { who: opsAdmin, method: 'POST', headers: { ...sameOrigin, 'content-type': 'application/json' }, raw: JSON.stringify({ probe_cid: `cmp_none_${RUN}` }) });
  eq(JSON.stringify(gone.json?.probe), JSON.stringify({ status: { gone: true }, payments: { error: 'not_found' }, entitlement: { check: 'invalid_state' } }), '無い会社');
  eq((await api('/api/laru/server-check', { who: opsAdmin, method: 'POST', headers: { ...sameOrigin, 'content-type': 'application/json' }, raw: JSON.stringify({ probe_cid: 'a b' }) })).status, 400, '形の違う cid');
  const st = await fake('/__test/hp/state');
  eq(JSON.stringify(st.json?.entitlements?.[CO] ?? null), 'null', '権利の連携が反映されてしまった');
});

await check('権利の連携の本当の試し（server-check の send_cancelled）：HP の契約の無い会社にだけ cancelled を 1 回（plan なし）。契約のある会社（この回の会社）には送らない', async () => {
  const post = (body) => api('/api/laru/server-check', { who: opsAdmin, method: 'POST', headers: { ...sameOrigin, 'content-type': 'application/json' }, raw: JSON.stringify(body) });
  eq((await post({ send_cancelled: true })).status, 400, 'probe_cid なし');
  eq((await post({ probe_cid: CO, send_cancelled: 'yes' })).status, 400, 'true でない');
  const noPlan = `cmp_noplan_${RUN}`; // larubot に有り、HP の契約は無い会社（審査用の会社と同じ形）
  await fake('/__test/hp/company', { method: 'POST', body: JSON.stringify({ cid: noPlan }) });
  const r = await post({ probe_cid: noPlan, send_cancelled: true });
  eq(r.status, 200, '状態');
  const e = r.json?.probe?.entitlement;
  eq(e?.sent, 'cancelled', '送ったもの');
  eq(e?.applied, true, 'applied');
  eq(e?.reason, 'applied', 'reason');
  assert(typeof e?.event_at === 'string' && Math.abs(Date.parse(e.event_at) - Date.now()) < 60_000, `event_at：${e?.event_at}`);
  const ent = (await fake('/__test/hp/state')).json.entitlements?.[noPlan];
  eq(ent?.state, 'cancelled', 'larubot 側の控え');
  eq(ent?.plan, null, 'plan は送らない');
  // この回の会社 CO には HP の契約（hp-bot-seo）がある
  const refused = await post({ probe_cid: CO, send_cancelled: true });
  eq(JSON.stringify(refused.json?.probe?.entitlement), JSON.stringify({ error: 'has_plan' }), '契約のある会社');
  eq((await fake('/__test/hp/state')).json.entitlements?.[CO], undefined, '契約のある会社には何も送っていない');
});

await check('口座の状態（/api/laru/payments）：会社の人は読める（admin だけ can_connect）。会社なしは 403。口座の ID は出さない', async () => {
  const ro = await api('/api/laru/payments', { who: P.readonly });
  eq(ro.status, 200, 'readonly');
  eq(JSON.stringify(ro.json), JSON.stringify({ state: 'none', charges_enabled: false, can_continue: true, can_connect: false }), 'readonly の答え');
  eq((await api('/api/laru/payments', { who: P.admin })).json?.can_connect, true, 'admin');
  eq((await api('/api/laru/payments', { who: P.solo })).status, 403, '会社なし');
});

await check('口座をつなぐ（/api/laru/payments/connect）：admin だけ（member は 403）・画面の会社が違えば 409。偽物の Stripe の画面 → larubot の戻り口 → アプリの戻り先 → アプリへ戻すページ。戻ったら ready', async () => {
  eq((await api('/api/laru/payments/connect', { who: P.member, method: 'POST', headers: withCid })).status, 403, 'member');
  eq((await api('/api/laru/payments/connect', { who: P.admin, method: 'POST' })).status, 409, '画面の会社なし');
  const r = await api('/api/laru/payments/connect', { who: P.admin, method: 'POST', headers: withCid });
  eq(r.status, 200, '状態');
  assert(typeof r.json?.url === 'string' && r.json.url.startsWith(`${LARUBOT}/__stripe/onboard?link=`), `URL：${r.json?.url}`);
  assert(Number.isInteger(r.json?.expires_at), '期限');
  const pending = await api('/api/laru/payments?fresh=1', { who: P.admin });
  eq(pending.json?.state, 'pending', '登録の途中');
  eq(pending.json?.can_continue, true, '登録を続ける');
  const onboard = await fetch(`${r.json.url}&complete=1`, { redirect: 'manual' });
  eq(onboard.status, 302, '偽物の Stripe');
  const back = await fetch(onboard.headers.get('location'), { redirect: 'manual' });
  eq(back.status, 303, 'larubot の戻り口');
  eq(back.headers.get('location'), `${new URL(API).origin}/api/laru/payments/return/app`, 'アプリの戻り先（登録した値）');
  const page = await fetch(back.headers.get('location'), { redirect: 'manual' });
  eq(page.status, 200, 'アプリの戻り先');
  const html = await page.text();
  assert(html.includes('jp.laruvisona.laru://payments/return') && html.includes('アプリに戻る'), 'アプリへ戻すページ');
  const ready = await api('/api/laru/payments?fresh=1', { who: P.admin });
  eq(JSON.stringify(ready.json), JSON.stringify({ state: 'ready', charges_enabled: true, can_continue: false, can_connect: true }), '戻ったあと');
  const used = await fetch(`${r.json.url}&complete=1`, { redirect: 'manual' });
  eq(used.status, 400, '同じリンクの 2 回目');
  const web = await fetch(`${API}/api/laru/payments/return`, { redirect: 'manual' });
  eq(web.status, 303, 'Web の戻り先');
  eq(web.headers.get('location'), '/laruHP/shop?connect=returned', 'Web の戻り先の行き先');
});

await check('消えた会社の確かめ（/api/cron/laru-companies・1 日 1 回）：ADMIN_SECRET だけ。larubot に無い会社は、知らせの company-deleted と同じに消える。有る会社は残る', async () => {
  eq((await fetch(`${API}/api/cron/laru-companies`, { method: 'POST' })).status, 401, '鍵なし');
  const goneCo = `cmp_gone_${RUN}`;
  const goneSite = await mk(goneCo, 501, '消える会社のサイト');
  const keepSite = await mk(CO, 501, '残る会社のサイト');
  const gonePhoto = await photoOf({ uid: 501, cid: goneCo, perm: 'admin' });
  // この DB にある、ほかの会社（前の回の分も）は larubot に有ることにする
  const rows = await svc('/sites?select=company_public_id');
  const plans = await svc('/laruhp_company_plans?select=cid');
  const known = new Set([...rows.map((x) => x.company_public_id), ...plans.map((x) => x.cid)]);
  for (const cid of known) if (cid !== goneCo) await fake('/__test/hp/company', { method: 'POST', body: JSON.stringify({ cid }) });
  const secret = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
  const dry = await (await fetch(`${API}/api/cron/laru-companies?dry=1`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })).json();
  eq(JSON.stringify([dry.dry, dry.gone]), JSON.stringify([true, 1]), `数えるだけ ${JSON.stringify(dry)}`);
  eq((await svc(`/sites?id=eq.${goneSite.id}&select=id`)).length, 1, '数えるだけのときは消えない');
  const res = await fetch(`${API}/api/cron/laru-companies`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } });
  const j = await res.json();
  eq(res.status, 200, `状態 ${JSON.stringify(j)}`);
  eq(j.gone, 1, 'gone');
  eq(j.deleted, 1, 'deleted');
  eq((await svc(`/sites?id=eq.${goneSite.id}&select=id`)).length, 0, '消える会社のサイト');
  eq((await svc(`/sites?id=eq.${keepSite.id}&select=id`)).length, 1, '有る会社のサイト');
  eq((await fetch(gonePhoto)).status, 404, '消えた会社の写真');
  eq([j.cleaned?.left, j.cleaned?.companies > 0].join(), '0,true', `片付けの残り ${JSON.stringify(j.cleaned)}`);
  const again = await (await fetch(`${API}/api/cron/laru-companies`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })).json();
  eq(again.deleted, 0, '2 回目（同じ日）は何もしない');
});

await check('アプリ内課金（Xcode の試験の取引）：買う前の確かめと札・LARU HP のプランは会社の契約へ・larubot のプランと追加の件数は larubot へ・札の無い購入は管理者の会社へ・LARU CALL のオプション・通知で期限切れ・会社の取り違え・毎日の読み直し', async () => {
  // 上の確かめでほかの会社は消えた会社になったので、新しい無料の会社と admin で試す
  const IAP = `cmp_iap_${RUN}`;
  const buyer = { uid: 506, cid: IAP, perm: 'admin' };
  await fake('/__test/hp/company', { method: 'POST', body: JSON.stringify({ cid: IAP }) });
  const h = { 'x-laru-cid': IAP };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jws = (payload) => `${b64({ alg: 'ES256', x5c: ['xcode'] })}.${b64(payload)}.c2ln`;
  const now = Date.now();
  const tx = (o) => ({ bundleId: 'jp.laruvisona.laru', environment: 'Xcode', type: 'Auto-Renewable Subscription', purchaseDate: now - 1000,
    originalPurchaseDate: now - 1000, expiresDate: now + 30 * 86400_000, signedDate: now, quantity: 1, inAppOwnershipType: 'PURCHASED', ...o });
  const intent = (who, body, headers = h) => api('/api/laru/store/intent', { who, method: 'POST', body, headers });
  const submit = (who, transaction, headers = h, renewal = null) => api('/api/laru/store/apple', { who, method: 'POST', body: renewal ? { transaction, renewal } : { transaction }, headers });
  const storeCalls = async () => (await fake('/__test/hp/state')).json.store;

  // 1. 買う前：admin だけ・Web の契約がある会社は LARU HP を買えない・年払いは売らない・同じ会社×人なら同じ札
  eq((await intent(P.member, { store: 'apple', product_id: 'jp.laruvisona.laru.hp.hp.monthly' }, { 'x-laru-cid': CO })).json?.reason, 'not_admin', 'member');
  eq((await intent(P.admin, { store: 'apple', product_id: 'jp.laruvisona.laru.hp.hp.monthly' }, { 'x-laru-cid': CO })).json?.reason, 'web_active', 'Web の契約がある会社');
  eq((await intent(buyer, { store: 'apple', product_id: 'jp.laruvisona.laru.hp.hp.annual' })).status, 400, '年払いは売らない');
  const hpIntent = await intent(buyer, { store: 'apple', product_id: 'jp.laruvisona.laru.hp.hp.monthly' });
  eq(hpIntent.json?.allowed, true, `無料の会社の admin は買える ${hpIntent.text.slice(0, 120)}`);
  const acct = hpIntent.json.account_token;
  assert(/^[0-9a-f-]{36}$/.test(acct || ''), `札 ${acct}`);
  eq((await intent(buyer, { store: 'google', product_id: 'bot_starter' })).json?.account_token, acct, '同じ会社×人なら同じ札（larubot の確かめも通る）');

  // 2. LARU HP のプラン（App Store）：会社の契約に写し、larubot へ権利の連携
  const hpOrig = `hp-${RUN}`;
  const hp = await submit(buyer, jws(tx({ productId: 'jp.laruvisona.laru.hp.hp.monthly', transactionId: hpOrig, originalTransactionId: hpOrig, appAccountToken: acct })));
  eq(hp.status, 200, `LARU HP のプランの購入 ${hp.text.slice(0, 160)}`);
  eq(JSON.stringify([hp.json.kind, hp.json.state, hp.json.sent]), JSON.stringify(['subscription', 'active', true]), '答え');
  eq(JSON.stringify(await svc(`/laruhp_company_plans?cid=eq.${IAP}&select=plan,subscription_status,billing_source`)), JSON.stringify([{ plan: 'hp', subscription_status: 'active', billing_source: 'app_store' }]), '会社の契約');
  const st2 = (await api('/api/account/status', { who: buyer })).json;
  eq(JSON.stringify([st2.effective_plan, st2.billing_source]), JSON.stringify(['hp', 'app_store']), '無料から LARU HP へ（払われている所は App Store）');
  eq(JSON.stringify((await fake('/__test/hp/state')).json.entitlements?.[IAP]?.state), '"active"', 'larubot への権利の連携');
  // 2-2. 自動更新：買った直後は入っている → 管理の画面で止めた（アプリが取引と更新の情報を送る）→ 取引だけが届いても、止まったまま → 戻した
  const hpTx = (at) => jws(tx({ productId: 'jp.laruvisona.laru.hp.hp.monthly', transactionId: hpOrig, originalTransactionId: hpOrig, appAccountToken: acct, signedDate: at }));
  const hpRenew = (on, at) => jws({ originalTransactionId: hpOrig, productId: 'jp.laruvisona.laru.hp.hp.monthly', autoRenewStatus: on, environment: 'Xcode', signedDate: at });
  const renewNow = async () => { const r = (await api('/api/account/status', { who: buyer })).json; return JSON.stringify([r.effective_plan, r.auto_renew]); };
  eq(await renewNow(), JSON.stringify(['hp', true]), '買った直後は、自動更新が入っている');
  eq((await submit(buyer, hpTx(now + 10), h, hpRenew(0, now + 10))).status, 200, '自動更新を止めた');
  eq(await renewNow(), JSON.stringify(['hp', false]), '止めても、今の期間は使える');
  eq((await submit(buyer, hpTx(now + 20))).status, 200, '取引だけが届く（購入の復元）');
  eq(await renewNow(), JSON.stringify(['hp', false]), '更新の情報が無いときは、控えの印を残す');
  eq((await submit(buyer, hpTx(now + 30), h, hpRenew(1, now + 30))).status, 200, '自動更新を戻した');
  eq(await renewNow(), JSON.stringify(['hp', true]), '戻した');
  // 会社の取り違え：ほかの会社の画面から、この会社の取引を送っても受けない
  eq((await submit(P.admin, jws(tx({ productId: 'jp.laruvisona.laru.hp.hp.monthly', transactionId: hpOrig, originalTransactionId: hpOrig, appAccountToken: acct })), { 'x-laru-cid': CO })).status, 409, '会社の取り違え');

  // 3. LARUbot のプラン：larubot の口へ（商品の名前・Sandbox・store_ref は SHA-256）
  const bot = await submit(buyer, jws(tx({ productId: 'jp.laruvisona.laru.bot.starter.monthly', transactionId: `bot-${RUN}`, originalTransactionId: `bot-${RUN}`, appAccountToken: acct })));
  eq(bot.json?.sent, true, `LARUbot のプラン ${bot.text.slice(0, 160)}`);
  const sentBot = (await storeCalls()).find((c) => c.kind === 'subscriptions' && c.cid === IAP);
  eq(JSON.stringify([sentBot?.product, sentBot?.store, sentBot?.state, sentBot?.environment, /^[0-9a-f]{64}$/.test(sentBot?.store_ref || ''), !!sentBot?.period_end]),
    JSON.stringify(['bot.starter.monthly', 'apple', 'active', 'sandbox', true, true]), 'larubot へ送った本文');

  // 4. LARU CALL の追加の件数（消耗型）
  eq((await intent(buyer, { store: 'apple', product_id: 'jp.laruvisona.laru.call.extra_10' })).json?.allowed, true, '追加の件数の確かめ');
  const cr = await submit(buyer, jws({ bundleId: 'jp.laruvisona.laru', environment: 'Xcode', type: 'Consumable', productId: 'jp.laruvisona.laru.call.extra_10',
    transactionId: `cr-${RUN}`, originalTransactionId: `cr-${RUN}`, purchaseDate: now, signedDate: now, quantity: 1, appAccountToken: acct, inAppOwnershipType: 'PURCHASED' }));
  eq(JSON.stringify([cr.json?.kind, cr.json?.sent]), JSON.stringify(['credits', true]), `追加の件数 ${cr.text.slice(0, 160)}`);
  const sentCr = (await storeCalls()).find((c) => c.kind === 'credits' && c.cid === IAP);
  eq(JSON.stringify([sentCr?.product, sentCr?.quantity, sentCr?.state]), JSON.stringify(['call.extra_10', 1, 'purchased']), 'larubot へ送った件数');

  // 4-2. 札の無い購入（App Store の画面で買われた定期購入）：開いている会社の管理者なら、その会社のものとして受け取る。
  //      管理者でなければ受けない。一度付いた購入は、ほかの会社へ付け替えない
  const seoTx = (id) => jws(tx({ productId: 'jp.laruvisona.laru.seo.lite.monthly', transactionId: id, originalTransactionId: id }));
  eq((await submit({ uid: 507, cid: IAP, perm: 'member' }, seoTx(`seo-m-${RUN}`))).status, 400, '札の無い購入を、管理者でない人が送る');
  const seo = await submit(buyer, seoTx(`seo-${RUN}`));
  eq(JSON.stringify([seo.json?.kind, seo.json?.state, seo.json?.sent]), JSON.stringify(['subscription', 'active', true]), `札の無い購入 ${seo.text.slice(0, 160)}`);
  const sentSeo = (await storeCalls()).find((c) => c.kind === 'subscriptions' && c.cid === IAP && c.product === 'seo.lite.monthly');
  eq(sentSeo?.state, 'active', 'larubot へ送った（LARU SEO Lite）');
  eq((await submit(P.admin, seoTx(`seo-${RUN}`), { 'x-laru-cid': CO })).status, 409, '一度付いた購入は、ほかの会社へ付け替えない');

  // 4-3. LARU CALL のオプション（18 回目の 3 章）：アプリの基本プランが無いうちは買えない（オプションの文で断る）→ 基本プランのあとは買える
  const opt = 'jp.laruvisona.laru.call_option.smart_transfer.monthly';
  const noBase = await intent(buyer, { store: 'apple', product_id: opt });
  eq(JSON.stringify([noBase.json?.allowed, noBase.json?.reason, /基本プラン/.test(noBase.json?.message || '')]), JSON.stringify([false, 'no_call_plan', true]), `基本プランの無い会社 ${noBase.text.slice(0, 160)}`);
  const callBase = await submit(buyer, jws(tx({ productId: 'jp.laruvisona.laru.call.entry.monthly', transactionId: `call-${RUN}`, originalTransactionId: `call-${RUN}`, appAccountToken: acct })));
  eq(callBase.json?.sent, true, `LARU CALL の基本プラン ${callBase.text.slice(0, 160)}`);
  eq((await intent(buyer, { store: 'apple', product_id: opt })).json?.allowed, true, '基本プランのあとはオプションを買える');
  eq((await intent(buyer, { store: 'google', product_id: 'call_option_followcall' })).json?.allowed, true, 'Google の商品の名前（フォローコール）');
  const op = await submit(buyer, jws(tx({ productId: opt, transactionId: `opt-${RUN}`, originalTransactionId: `opt-${RUN}`, appAccountToken: acct })));
  eq(JSON.stringify([op.json?.kind, op.json?.state, op.json?.sent]), JSON.stringify(['subscription', 'active', true]), `オプションの購入 ${op.text.slice(0, 160)}`);
  const sentOpt = (await storeCalls()).find((c) => c.kind === 'subscriptions' && c.cid === IAP && c.product === 'call_option.smart_transfer.monthly');
  eq(JSON.stringify([sentOpt?.store, sentOpt?.state, sentOpt?.environment]), JSON.stringify(['apple', 'active', 'sandbox']), 'larubot へ送った（Smart Transfer）');

  // 5. 通知（App Store Server Notifications V2）：LARU HP のプランが期限切れ → 会社は無料にもどり、権利の連携は cancelled
  const later = now + 5000;
  const payload = jws({ notificationType: 'EXPIRED', subtype: 'VOLUNTARY', notificationUUID: crypto.randomUUID(), version: '2.0', signedDate: later,
    data: { bundleId: 'jp.laruvisona.laru', environment: 'Xcode',
      signedTransactionInfo: jws(tx({ productId: 'jp.laruvisona.laru.hp.hp.monthly', transactionId: hpOrig, originalTransactionId: hpOrig, appAccountToken: acct, expiresDate: now - 1000, signedDate: later })),
      signedRenewalInfo: jws({ originalTransactionId: hpOrig, productId: 'jp.laruvisona.laru.hp.hp.monthly', autoRenewStatus: 0, environment: 'Xcode', signedDate: later }) } });
  const note = await fetch(`${API}/api/store/apple/notifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signedPayload: payload }) });
  eq(note.status, 200, `通知 ${await note.clone().text()}`);
  eq(JSON.stringify(await svc(`/laruhp_company_plans?cid=eq.${IAP}&select=subscription_status`)), JSON.stringify([{ subscription_status: 'canceled' }]), '期限切れ');
  eq((await api('/api/account/status', { who: buyer })).json.effective_plan, 'free', '無料にもどる');
  eq(JSON.stringify((await fake('/__test/hp/state')).json.entitlements?.[IAP]?.state), '"cancelled"', 'larubot への権利の連携（解約）');
  eq((await fetch(`${API}/api/store/apple/notifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signedPayload: 'a.b.c' }) })).status, 400, '形の違う通知');

  // 6. 毎日の読み直し（ADMIN_SECRET だけ）
  eq((await fetch(`${API}/api/cron/store-reconcile`, { method: 'POST' })).status, 401, '鍵なし');
  const secret = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
  const rec = await fetch(`${API}/api/cron/store-reconcile`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } });
  const rj = await rec.json();
  eq(rec.status, 200, `読み直し ${JSON.stringify(rj)}`);
  eq(rj.failed, 0, '読み直しの失敗');

  // 7. larubot が止まっているあいだの購入：受け取りは済ませて（アプリは終えてよい）、5 分ごとの送り直し（?unsent=1）で届く
  const retry = async () => (await fetch(`${API}/api/cron/store-reconcile?unsent=1`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })).json();
  eq((await retry()).checked, 0, '渡せなかったものが無いときは、何もしない');
  await fake('/__test/hp/store-down', { method: 'POST', body: JSON.stringify({ down: true }) });
  const late = await submit(buyer, jws(tx({ productId: 'jp.laruvisona.laru.bot.professional.monthly', transactionId: `late-${RUN}`, originalTransactionId: `late-${RUN}`, appAccountToken: acct })));
  eq(JSON.stringify([late.status, late.json?.kind, late.json?.sent, !!late.json?.error]), JSON.stringify([200, 'subscription', false, true]), `止まっているあいだの購入 ${late.text.slice(0, 160)}`);
  const still = await retry();
  eq(JSON.stringify([still.resent, still.failed]), JSON.stringify([1, 1]), `まだ止まっている ${JSON.stringify(still)}`);
  await fake('/__test/hp/store-down', { method: 'POST', body: JSON.stringify({ down: false }) });
  const sentLate = await retry();
  eq(JSON.stringify([sentLate.resent, sentLate.failed]), JSON.stringify([1, 0]), `戻ったあとの送り直し ${JSON.stringify(sentLate)}`);
  eq((await storeCalls()).some((c) => c.kind === 'subscriptions' && c.cid === IAP && c.product === 'bot.professional.monthly' && c.state === 'active'), true, 'larubot に届いた');
  eq((await retry()).checked, 0, '届いたあとは、もう送らない');
});

await check('Web の申し込み（Stripe・会社ごと）：admin だけ・申し込みの中身（会社・プラン・初月無料）・知らせで会社の契約へ・larubot へ権利・アプリでは買えない・プランの変更は確認してから・お支払いの管理・解約・アプリで契約中の会社は Web で申し込めない・署名の違う知らせ', async () => {
  const WEB = `cmp_web_${RUN}`;
  const admin = { uid: 510, cid: WEB, perm: 'admin' };
  await fake('/__test/hp/company', { method: 'POST', body: JSON.stringify({ cid: WEB }) });
  const h = { 'x-laru-cid': WEB };
  const stripeState = async () => (await fetch(`${STRIPE}/__test/state`)).json();
  const secret = fs.readFileSync(path.join(STATE, 'stripe-webhook-secret'), 'utf8').trim();
  const hook = async (type, object, key = secret) => {
    const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: 'event', type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object } });
    const t = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', key).update(`${t}.${payload}`).digest('hex');
    const r = await fetch(`${API}/api/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const plans = async (cid, cols) => svc(`/laruhp_company_plans?cid=eq.${cid}&select=${cols}`);

  // 1. 申し込めるのは admin だけ・画面の会社の印が要る
  eq((await api('/api/stripe/checkout', { who: { uid: 511, cid: WEB, perm: 'member' }, method: 'POST', body: { plan: 'hp' }, headers: h })).status, 403, 'member');
  eq((await api('/api/stripe/checkout', { who: admin, method: 'POST', body: { plan: 'hp' } })).status, 409, '会社の印が無い');
  // 2. 申し込みの画面（Stripe の顧客は会社・定期購入に会社とプラン・月払いは初月無料）
  const co = await api('/api/stripe/checkout', { who: admin, method: 'POST', body: { plan: 'hp', billing: 'monthly' }, headers: h });
  eq(co.status, 200, `申し込み ${co.text.slice(0, 160)}`);
  assert(/checkout\.stripe\.test/.test(co.json?.url || ''), `申し込みの画面 ${co.json?.url}`);
  const st = await stripeState();
  const sess = Object.values(st.sessions).find((x) => x.metadata.cid === WEB);
  eq(JSON.stringify([sess?.price, sess?.coupon, sess?.subscription_metadata?.cid, sess?.subscription_metadata?.plan, sess?.subscription_metadata?.buyer, sess?.client_reference_id]),
    JSON.stringify(['price_hp', 'coupon_first', WEB, 'hp', subFor(510), WEB]), '申し込みの中身');
  eq(st.customers[sess.customer]?.metadata?.cid, WEB, 'Stripe の顧客は会社');
  // 消費税（lib/consumption-tax.ts）：10%・外税の税率が 1 つ、契約に付く。何度申し込んでも、税率は増えない
  const rates = Object.values(st.taxRates).filter((r) => r.metadata?.laru === 'laru-hp-consumption-tax');
  eq(JSON.stringify(rates.map((r) => [r.percentage, r.inclusive, r.country, r.tax_type])), JSON.stringify([[10, false, 'JP', 'jct']]), '消費税の税率');
  eq(JSON.stringify(sess.subscription_tax_rates), JSON.stringify([rates[0].id]), '契約に付く税率');
  // 3. 申し込みを終える → 知らせ（署名つき）→ 会社の契約・larubot への権利
  const done = await (await fetch(`${STRIPE}/__test/complete`, { method: 'POST', body: JSON.stringify({ session: sess.id }) })).json();
  eq((await hook('checkout.session.completed', done.session, 'whsec_wrong')).status, 400, '署名の違う知らせ');
  const wh = await hook('checkout.session.completed', done.session);
  eq(JSON.stringify([wh.status, wh.json?.company]), JSON.stringify([200, 'active']), `知らせ ${JSON.stringify(wh.json)}`);
  eq(JSON.stringify(await plans(WEB, 'plan,subscription_status,billing_source,stripe_subscription_id,billing_sub')),
    JSON.stringify([{ plan: 'hp', subscription_status: 'active', billing_source: 'stripe', stripe_subscription_id: done.subscription.id, billing_sub: subFor(510) }]), '会社の契約');
  eq((await fake('/__test/hp/state')).json.entitlements?.[WEB]?.state, 'active', 'larubot への権利の連携');
  eq((await api('/api/account/status', { who: admin })).json?.billing_source, 'stripe', '払われている所');
  // 4. Web で契約中の会社は、アプリで LARU HP を買えない
  eq((await api('/api/laru/store/intent', { who: admin, method: 'POST', body: { store: 'apple', product_id: 'jp.laruvisona.laru.hp.hp.monthly' }, headers: h })).json?.reason, 'web_active', 'アプリの買う前の確かめ');
  // 5. プランの変更：確認なしは 409（何も変えない）、確認ありで差し替え（日割り）
  const ask = await api('/api/stripe/checkout', { who: admin, method: 'POST', body: { plan: 'hp-bot' }, headers: h });
  eq(JSON.stringify([ask.status, ask.json?.needsConfirm]), JSON.stringify([409, true]), '確認');
  await svc('/hp_public_rate_limits?scope=eq.plan-billing', { method: 'DELETE' });   // 1 分に 1 回の決まりを、確かめのために空ける
  const sw = await api('/api/stripe/checkout', { who: admin, method: 'POST', body: { plan: 'hp-bot', confirmed: true }, headers: h });
  eq(JSON.stringify([sw.status, sw.json?.upgraded]), JSON.stringify([200, true]), `差し替え ${sw.text.slice(0, 160)}`);
  eq((await plans(WEB, 'plan'))[0]?.plan, 'hp-bot', '新しいプラン');
  eq((await stripeState()).subs[done.subscription.id].items.data[0].price.id, 'price_hp_bot', 'Stripe の価格');
  eq((await stripeState()).subs[done.subscription.id].default_tax_rates?.[0]?.percentage, 10, 'プランを変えても、消費税は付いたまま');
  // 6. お支払いの管理
  const pt = await api('/api/stripe/portal', { who: admin, method: 'POST', body: {}, headers: h });
  eq(pt.status, 200, `お支払いの管理 ${pt.text.slice(0, 120)}`);
  assert(/billing\.stripe\.test/.test(pt.json?.url || ''), 'お支払いの管理の URL');
  // 7. 解約 → 知らせ → 会社の契約は canceled・larubot へ cancelled
  await fetch(`${STRIPE}/__test/subscription/${done.subscription.id}`, { method: 'POST', body: JSON.stringify({ status: 'canceled' }) });
  const del = await hook('customer.subscription.deleted', { ...done.subscription, status: 'canceled' });
  eq(JSON.stringify([del.status, del.json?.company]), JSON.stringify([200, 'canceled']), `解約の知らせ ${JSON.stringify(del.json)}`);
  eq((await plans(WEB, 'subscription_status'))[0]?.subscription_status, 'canceled', '会社の契約（解約）');
  eq((await fake('/__test/hp/state')).json.entitlements?.[WEB]?.state, 'cancelled', 'larubot への権利の連携（解約）');
  // 8. アプリ（ストア）で契約中の会社は、Web で申し込めない・お支払いの管理も開かない
  const APP = `cmp_app_${RUN}`;
  await fake('/__test/hp/company', { method: 'POST', body: JSON.stringify({ cid: APP }) });
  await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: APP, plan: 'hp', subscription_status: 'active', billing_source: 'app_store', store_ref: 'a'.repeat(64) }) });
  const appAdmin = { uid: 512, cid: APP, perm: 'admin' };
  const sb = await api('/api/stripe/checkout', { who: appAdmin, method: 'POST', body: { plan: 'hp' }, headers: { 'x-laru-cid': APP } });
  eq(JSON.stringify([sb.status, sb.json?.code]), JSON.stringify([409, 'store_billed']), 'アプリで契約中の会社の申し込み');
  eq((await api('/api/stripe/portal', { who: appAdmin, method: 'POST', body: {}, headers: { 'x-laru-cid': APP } })).json?.code, 'store_billed', 'アプリで契約中の会社のお支払いの管理');
  // 9. 毎日の読み直し（会社）：鍵が要る。読み直しは失敗なし
  //    前の回の見本の会社（偽物の Stripe を立て直すと、その定期購入は消えている）は、読み直しの前に片付ける
  await svc(`/laruhp_company_plans?cid=like.cmp_web_*&cid=neq.${WEB}`, { method: 'DELETE' });
  const adminSecret = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
  const sync = await fetch(`${API}/api/cron/subscription-sync`, { method: 'POST', headers: { Authorization: `Bearer ${adminSecret}`, 'content-type': 'application/json' }, body: JSON.stringify({ dryRun: true }) });
  const sj = await sync.json();
  eq(JSON.stringify([sync.status, sj.failed]), JSON.stringify([200, 0]), `読み直し ${JSON.stringify(sj)}`);
});

await check('運営の画面（2026-12-17・会社ごと）：運営（ADMIN_EMAIL のトークン・ADMIN_SECRET）だけ。会社の契約・サイト・メモ。変えられるのはメモだけ', async () => {
  await rpc('laruhp_ensure_profile', { p_id: subFor(opsAdmin.uid), p_larubot_user_id: opsAdmin.uid, p_email: `u${opsAdmin.uid}@example.com`, p_company_public_id: null });
  eq((await api('/api/admin/users', { who: P.admin })).status, 403, '会社の admin は入れない');
  eq((await api('/api/admin/stats', { who: P.admin })).status, 403, '会社の admin は数も見られない');
  const users = await api('/api/admin/users', { who: opsAdmin });
  eq(users.status, 200, `運営 ${users.text.slice(0, 200)}`);
  eq(users.json.mode, 'larubot', '形');
  const co = users.json.companies.find((c) => c.cid === CO);
  assert(co, 'この回の会社が並ぶ');
  eq(JSON.stringify([co.plan, co.status, co.billing]), JSON.stringify(['hp-bot-seo', 'active', 'stripe']), '会社の契約');
  assert(co.sites.total >= 1, 'サイトの数');
  const secret = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim();
  const bearer = await fetch(`${API}/api/admin/stats`, { headers: { Authorization: `Bearer ${secret}` } });
  eq(bearer.status, 200, 'ADMIN_SECRET の Bearer');
  const stats = await bearer.json();
  assert(stats.mode === 'larubot' && stats.companies >= 1 && stats.paid >= 1 && typeof stats.byBilling.stripe === 'number', `数 ${JSON.stringify(stats).slice(0, 200)}`);
  // メモ（会社の人には見せない）
  const noted = await api(`/api/admin/users/${encodeURIComponent(CO)}`, { who: opsAdmin, method: 'PATCH', body: { admin_notes: '請求の相談あり（12/17）' } });
  eq(noted.status, 200, `メモ ${noted.text.slice(0, 200)}`);
  eq((await svc(`/laruhp_company_admin_notes?cid=eq.${CO}&select=notes`))[0]?.notes, '請求の相談あり（12/17）', 'メモの行');
  eq((await api(`/api/admin/users/${encodeURIComponent(CO)}`, { who: opsAdmin, method: 'PATCH', body: { is_suspended: true } })).json?.code, 'notes_only', 'メモのほかは変えない');
  eq((await api(`/api/admin/users/${encodeURIComponent(CO)}`, { who: P.admin, method: 'PATCH', body: { admin_notes: 'x' } })).status, 403, '会社の admin はメモを書けない');
  eq((await api('/api/admin/users', { who: opsAdmin })).json.companies.find((c) => c.cid === CO).notes, '請求の相談あり（12/17）', '一覧にメモ');
});

console.log(`== API（LARU アカウントの形）：${okCount} 通過／${failures.length} 失敗`);
process.exit(failures.length ? 1 : 0);
