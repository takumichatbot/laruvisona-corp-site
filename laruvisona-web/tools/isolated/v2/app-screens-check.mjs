#!/usr/bin/env node
// 隔離環境 v2 で、アプリの画面の記述（HP：/api/app/screens・/api/app/do）を、本物の流れで確かめる（2026-12-17）。
//
//   isolated-v2.sh start → api-start のあと：
//   node tools/isolated/v2/app-screens-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
//
// 見本の会社：cmp_scr（admin 601・member 602・readonly 603）と cmp_scr_other（admin 604）。
// 本番には一切つながない。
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
const ONLY = opt('only', '');
const larubotPort = Number(new URL(LARUBOT).port);
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();

let okCount = 0;
const failures = [];
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const same = (a, b, what) => eq(JSON.stringify(a), JSON.stringify(b), what);
const eq = (a, b, what) => assert(a === b, `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

const RUN = crypto.randomBytes(3).toString('hex');
const CO = `cmp_scr_${RUN}`;
const OTHER = `cmp_scr_other_${RUN}`;
const P = {
  admin: { uid: 601, cid: CO, perm: 'admin' },
  member: { uid: 602, cid: CO, perm: 'member' },
  readonly: { uid: 603, cid: CO, perm: 'readonly' },
  other: { uid: 604, cid: OTHER, perm: 'admin' },
};
const token = (who) => mintToken(STATE, { lbUid: who.uid, email: `u${who.uid}@example.com`, cid: who.cid, perm: who.perm, port: larubotPort });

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

async function api(pathname, { who, method = 'GET', body, cid, client = 'app; screens=2' } = {}) {
  const h = { 'X-LARUHP-Client': client };   // アプリと同じ（画面の記述の版 2）
  if (who) h.Authorization = `Bearer ${token(who)}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (method !== 'GET') h['x-laru-cid'] = cid === undefined ? (who?.cid ?? '') : cid;
  const res = await fetch(`${API}${pathname}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* JSON でない */ }
  return { status: res.status, json, text };
}
const screen = (name, params = {}, who = P.admin) => api(`/api/app/screens/${name}?${new URLSearchParams(params)}`, { who });
const block = (sc, type, pick = () => true) => (sc.blocks ?? []).find((b) => b.type === type && pick(b));
const blocksOf = (sc, type) => (sc.blocks ?? []).filter((b) => b.type === type);
/** 画面に書いてある押せるものを、そのまま押す（アプリと同じ：書いてある method・path へ、body と values を送る） */
const press = (action, { who = P.admin, values, ids, cid } = {}) => {
  assert(action?.path?.startsWith('/api/app/'), `呼べる口が /api/app/ の下でない：${action?.path}`);
  return api(action.path, { who, method: action.method, cid, body: { ...(action.body ?? {}), ...(ids ? { ids } : {}), ...(values ? { values } : {}) } });
};
const actionsIn = (sc) => [...(sc.actions ?? []), ...blocksOf(sc, 'buttons').flatMap((b) => b.items), ...(sc.blocks ?? []).flatMap((b) => (b.action ? [b.action] : []))];
const actionOf = (sc, label) => actionsIn(sc).find((a) => a.label === label);

// ── 見本 ──
for (const who of Object.values(P)) {
  await rpc('laruhp_ensure_profile', { p_id: subFor(who.uid), p_larubot_user_id: who.uid, p_email: `u${who.uid}@example.com`, p_company_public_id: who.cid ?? null });
}
const mk = async (company, uid, name, blocks = []) => {
  const r = await rpc('laruhp_create_site', {
    p_company: company, p_user: subFor(uid), p_limit: 5, p_name: name, p_slug: `scr-${RUN}-${crypto.randomBytes(2).toString('hex')}`,
    p_industry: 'cafe', p_blocks: blocks, p_seo: {}, p_settings: {},
  });
  assert(r?.ok && r.site?.id, `サイトを作れない ${JSON.stringify(r).slice(0, 200)}`);
  return r.site;
};
const site = await mk(CO, P.admin.uid, 'さくら珈琲店');
const second = await mk(CO, P.admin.uid, 'さくら珈琲店 2 号店');
const otherSite = await mk(OTHER, P.other.uid, '別の会社のサイト');
await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(P.admin.uid) }) });
const mkContact = async (o) => (await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: site.id, ...o }) }))[0];
const c1 = await mkContact({ name: '山田 花子', email: 'hanako@example.com', phone: '090-0000-0001', message: '来週の土曜日に 4 名で伺いたいのですが、席の予約はできますか？' });
const c2 = await mkContact({ name: '佐藤 一郎', email: 'ichiro@example.com', message: 'コーヒー豆の通販はありますか。', read: true, crm_status: 'in_progress', crm_followup_at: new Date(Date.now() - 3600_000).toISOString() });
const c3 = await mkContact({ name: '予約の人', email: 'yoyaku@example.com', message: '12/24 18:00 2 名', type: 'booking' });
const otherContact = (await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: otherSite.id, name: '別の会社の問い合わせ', email: 'x@example.com', message: '見えてはいけない' }) }))[0];
console.log(`見本：会社 ${CO}（サイト ${site.id.slice(0, 8)}）`);

await check('ログインなしは 401。知らない画面・知らない操作は 404（アプリが読む形）', async () => {
  eq((await api('/api/app/screens/hp.home')).status, 401, 'トークンなし');
  const r = await screen('hp.nothing');
  eq(r.status, 404, '知らない画面');
  assert(typeof r.json?.error_description === 'string' && r.json.error_description, '断りの文が無い');
  eq((await api('/api/app/do/nothing.here', { who: P.admin, method: 'POST', body: {} })).status, 404, '知らない操作');
  eq((await api('/api/app/do/contacts.update?site=' + site.id + '&id=' + c1.id, { who: P.admin, method: 'POST', body: {} })).status, 404, '方法の違う操作');
});

await check('ホーム：サイトを選ばなければ、いちばん新しいサイト。数字・アドバイス・メニュー・ほかのサイト', async () => {
  const r = await screen('hp.home', { site: site.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  eq(r.json.title, 'さくら珈琲店', '題');
  assert(r.json.sub.includes('非公開'), `副題 ${r.json.sub}`);
  eq(actionOf(r.json, '編集する')?.open?.native, 'hp.editor', '編集');
  eq(actionOf(r.json, '編集する')?.open?.id, site.id, '編集のサイト');
  assert(!actionOf(r.json, 'サイトを見る'), '非公開なのに「サイトを見る」がある');
  // 公開とプランは、いちばん上の分かりやすい所に（2026-12-25）
  eq(r.json.actions[0].label, '公開する', 'まだ公開していないサイトは、いちばん上が「公開する」');
  eq(r.json.actions[0].open.screen, 'hp.publish', '「公開する」の行き先');
  eq(r.json.actions.length, 1, '画面のボタンは 1 つ（残りは、すぐ下のまとまり。アプリは画面のボタンを 4 つまでしか出さない）');
  eq(r.json.blocks[0].type, 'buttons', 'すぐ下に、ボタンのまとまり');
  assert(['note', 'list'].includes(r.json.blocks[1].type) && JSON.stringify(r.json.blocks[1]).includes('"plans":"hp"'), `ボタンのすぐ下に、プランの入口が無い：${JSON.stringify(r.json.blocks[1]).slice(0, 160)}`);
  const stats = block(r.json, 'stats');
  eq(stats.items.find((x) => x.label === '未読').value, '2', '未読の数');
  const steps = block(r.json, 'steps');
  eq(steps?.title, '公開までにすること', '公開までの手順');
  eq(steps.items.at(-1).action.open.screen, 'hp.publish', '最後は公開');
  const menu = blocksOf(r.json, 'list').flatMap((b) => b.items);
  const contacts = menu.find((x) => x.id === 'contacts');
  eq(contacts.open.screen, 'hp.contacts', '問い合わせの行き先');
  eq(contacts.open.params.site, site.id, '問い合わせのサイト');
  eq(contacts.badge.text, '2', '未読の札');
  const others = block(r.json, 'list', (b) => b.id === 'sites');
  eq(others.items.length, 1, 'ほかのサイトの数');
  eq(others.items[0].open.screen, 'hp.home', 'ほかのサイトの行き先');
  assert(!JSON.stringify(r.json).includes('別の会社'), 'ほかの会社のサイトが出ている');
  const first = await screen('hp.home');
  eq(first.status, 200, 'サイトを選ばないとき');
  assert([site.id, second.id].includes(actionOf(first.json, '編集する').open.id), '選ばれたサイトが、この会社のものでない');
});

await check('ホーム：ほかの会社のサイトを指しても、自分の会社のサイトが出る（中身は見えない）', async () => {
  const r = await screen('hp.home', { site: otherSite.id });
  eq(r.status, 200, '状態');
  assert(!JSON.stringify(r.json).includes(otherSite.id), 'ほかの会社のサイトの id が出ている');
});

await check('問い合わせの一覧：未読・札・さがす・しぼり込み。ほかの会社のものは出ない', async () => {
  const r = await screen('hp.contacts', { site: site.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const list = block(r.json, 'list');
  eq(list.items.length, 3, '件数');
  const row = list.items.find((x) => x.id === c1.id);
  eq(row.title, '山田 花子', '名前');
  eq(row.unread, true, '未読');
  eq(row.badge.text, '新規', '札');
  eq(row.open.screen, 'hp.contact', '行き先');
  eq(list.items.find((x) => x.id === c2.id).badge.text, 'フォロー期限', 'フォロー期限の札');
  assert(list.items.find((x) => x.id === c3.id).sub.startsWith('予約'), '予約の印');
  assert(!JSON.stringify(r.json).includes('見えてはいけない'), 'ほかの会社の問い合わせが出ている');
  const q = await screen('hp.contacts', { site: site.id, q: '通販' });
  eq(block(q.json, 'list').items.length, 1, 'さがす');
  const st = await screen('hp.contacts', { site: site.id, status: 'in_progress' });
  eq(block(st.json, 'list').items[0].id, c2.id, '対応中でしぼる');
  const ty = await screen('hp.contacts', { site: site.id, type: 'booking' });
  eq(block(ty.json, 'list').items[0].id, c3.id, '予約でしぼる');
  const due = await screen('hp.contacts', { site: site.id, follow: 'due' });
  eq(block(due.json, 'list').items.length, 1, 'フォロー期限でしぼる');
  eq((await screen('hp.contacts', { site: otherSite.id })).status, 200, 'ほかの会社のサイトを指したとき（空の一覧）');
  eq(block((await screen('hp.contacts', { site: otherSite.id })).json, 'list').items.length, 0, 'ほかの会社のサイトの問い合わせは出ない');
});

await check('問い合わせの 1 件：開くと既読になる。対応の記録を保存できる（送った項目だけ変わる）', async () => {
  const r = await screen('hp.contact', { site: site.id, id: c1.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  eq(r.json.title, '山田 花子', '題');
  const kv = block(r.json, 'kv');
  eq(kv.rows.find((x) => x.label === 'メールアドレス').kind, 'email', 'メール');
  eq(kv.rows.find((x) => x.label === '電話番号').kind, 'tel', '電話');
  eq(block(r.json, 'text').text.includes('席の予約'), true, '内容');
  eq((await svc(`/contacts?id=eq.${c1.id}&select=read`))[0].read, true, '既読になっていない');
  const form = block(r.json, 'form');
  eq(form.submit.method, 'PATCH', '保存の方法');
  const saved = await press(form.submit, { values: { crm_status: 'in_progress', crm_tags: ['VIP', '見込み客'], crm_note: '土曜の席を確認する' } });
  eq(saved.status, 200, `保存 ${saved.text.slice(0, 200)}`);
  eq(saved.json.message, '保存しました。', '知らせ');
  const row = (await svc(`/contacts?id=eq.${c1.id}&select=crm_status,crm_tags,crm_note,crm_followup_at,name`))[0];
  eq(row.crm_status, 'in_progress', '対応状態');
  eq(JSON.stringify(row.crm_tags), JSON.stringify(['VIP', '見込み客']), 'タグ');
  eq(row.crm_note, '土曜の席を確認する', 'メモ');
  eq(row.name, '山田 花子', '送っていない項目');
  const when = new Date(Date.now() + 86_400_000).toISOString();
  eq((await press(form.submit, { values: { crm_followup_at: when } })).status, 200, 'フォロー日時だけ');
  const row2 = (await svc(`/contacts?id=eq.${c1.id}&select=crm_status,crm_note,crm_followup_at`))[0];
  eq(new Date(row2.crm_followup_at).toISOString(), when, 'フォロー日時');
  eq(row2.crm_note, '土曜の席を確認する', 'フォロー日時だけ送ったときのメモ');
  const bad = await press(form.submit, { values: { crm_status: 'nothing' } });
  eq(bad.status, 400, '知らない状態');
  assert(bad.json.fields?.crm_status, '項目ごとの文が無い');
});

await check('問い合わせ：閲覧のみの人には、保存・返信・削除を出さない。押しても断る', async () => {
  const r = await screen('hp.contact', { site: site.id, id: c2.id }, P.readonly);
  eq(r.status, 200, '状態');
  assert(!block(r.json, 'form'), '入力のまとまりが出ている');
  assert(!actionOf(r.json, 'メールで返信する') && !actionOf(r.json, '削除する'), '押せるものが出ている');
  const x = await api(`/api/app/do/contacts.update?site=${site.id}&id=${c2.id}`, { who: P.readonly, method: 'PATCH', body: { values: { crm_note: 'x' } } });
  eq(x.status, 403, '閲覧のみの保存');
  assert(/閲覧のみ/.test(x.json.error_description), `断りの文 ${x.json.error_description}`);
  const m = await screen('hp.contact', { site: site.id, id: c2.id }, P.member);
  assert(block(m.json, 'form') && !actionOf(m.json, '削除する'), 'member：保存は出す・削除は出さない');
});

await check('問い合わせ：会社が切り替わっていたら（画面の会社が違う）書き込まない。ほかの会社の問い合わせは見つからない', async () => {
  const x = await api(`/api/app/do/contacts.update?site=${site.id}&id=${c2.id}`, { who: P.admin, method: 'PATCH', cid: OTHER, body: { values: { crm_note: 'x' } } });
  eq(x.status, 409, '画面の会社が違う');
  eq(x.json.error, 'company_changed', '理由');
  eq((await screen('hp.contact', { site: site.id, id: otherContact.id })).status, 404, 'ほかの会社の問い合わせ');
  eq((await api(`/api/app/do/contacts.update?site=${site.id}&id=${otherContact.id}`, { who: P.admin, method: 'PATCH', body: { values: { crm_note: 'x' } } })).status, 404, 'ほかの会社の問い合わせへの保存');
  eq((await svc(`/contacts?id=eq.${otherContact.id}&select=crm_note`))[0].crm_note ?? null, null, 'ほかの会社の問い合わせが変わっている');
});

await check('問い合わせ：まとめて状態を変える・削除する（管理者）', async () => {
  const list = block((await screen('hp.contacts', { site: site.id })).json, 'list');
  const done = list.bulk.find((a) => a.label === '完了にする');
  const r = await press(done, { ids: [c2.id, c3.id, otherContact.id] });
  eq(r.status, 200, `まとめて ${r.text.slice(0, 200)}`);
  eq((await svc(`/contacts?id=eq.${c3.id}&select=crm_status`))[0].crm_status, 'done', '状態');
  eq((await svc(`/contacts?id=eq.${otherContact.id}&select=crm_status`))[0].crm_status ?? 'new', 'new', 'ほかの会社の問い合わせ');
  const one = await screen('hp.contact', { site: site.id, id: c3.id });
  const del = actionOf(one.json, '削除する');
  eq(del.method, 'DELETE', '削除の方法');
  eq(del.then, 'back', '削除のあと');
  eq((await press(del, { who: P.member })).status, 403, 'member の削除');
  eq((await press(del)).status, 200, '削除');
  eq((await svc(`/contacts?id=eq.${c3.id}&select=id`)).length, 0, '消えていない');
});

await check('サイトの設定：名前・説明文・届け先・測定 ID・検索に出さない。URL は管理者だけ', async () => {
  const r = await screen('hp.site', { site: site.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const basic = block(r.json, 'form', (b) => b.id === 'basic');
  eq(basic.fields.find((f) => f.key === 'name').value, 'さくら珈琲店', '名前');
  const saved = await press(basic.submit, { values: { name: 'さくら珈琲店 本店', description: '駅前の自家焙煎の珈琲店です。', notifyEmail: 'shop@example.com', gaTrackingId: 'G-ABCD1234' } });
  eq(saved.status, 200, `保存 ${saved.text.slice(0, 200)}`);
  const row = (await svc(`/sites?id=eq.${site.id}&select=name,seo_json,settings_json`))[0];
  eq(row.name, 'さくら珈琲店 本店', '名前');
  eq(row.seo_json.description, '駅前の自家焙煎の珈琲店です。', '説明文');
  eq(row.settings_json.notifyEmail, 'shop@example.com', '届け先');
  eq(row.settings_json.gaTrackingId, 'G-ABCD1234', '測定 ID');
  const bad = await press(basic.submit, { values: { notifyEmail: 'not-mail' } });
  eq(bad.status, 400, '届け先の形');
  assert(bad.json.fields?.notifyEmail, '項目ごとの文');
  const one = await press(basic.submit, { values: { gaTrackingId: '' } });
  eq(one.status, 200, '1 項目だけ');
  const row2 = (await svc(`/sites?id=eq.${site.id}&select=name,settings_json`))[0];
  eq(row2.settings_json.gaTrackingId, '', '測定 ID（消す）');
  eq(row2.settings_json.notifyEmail, 'shop@example.com', '送っていない項目');
  const slug = block(r.json, 'form', (b) => b.id === 'slug');
  const newSlug = `sakura-${RUN}`;
  eq((await press(slug.submit, { values: { slug: newSlug } })).status, 200, 'URL を変える');
  eq((await svc(`/sites?id=eq.${site.id}&select=slug`))[0].slug, newSlug, 'URL');
  const dup = await press(slug.submit, { values: { slug: (await svc(`/sites?id=eq.${second.id}&select=slug`))[0].slug } });
  eq(dup.status, 400, '使われている URL');
  assert(dup.json.fields?.slug, 'URL の項目の文');
  eq((await press(slug.submit, { values: { slug: 'あいう' } })).status, 400, '使えない文字');
  const m = await screen('hp.site', { site: site.id }, P.member);
  assert(!block(m.json, 'form', (b) => b.id === 'slug').submit, 'member に URL の保存が出ている');
  assert(!blocksOf(m.json, 'buttons').length, 'member に複製・削除が出ている');
  eq((await press(slug.submit, { who: P.member, values: { slug: `m-${RUN}` } })).status, 403, 'member の URL の変更');
});

await check('公開：準備の確かめ → 公開 → URL・「サイトを見る」→ 非公開', async () => {
  const r = await screen('hp.publish', { site: site.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  eq(block(r.json, 'kv').rows[0].value, '非公開', '状態');
  assert(blocksOf(r.json, 'steps').length >= 1, '準備の確かめが無い');
  const pub = actionOf(r.json, '公開する');
  assert(pub, '公開するが無い');
  assert(!actionOf(r.json, '非公開にする'), '非公開なのに「非公開にする」がある');
  eq((await press(pub, { who: P.member })).status, 403, 'member の公開');
  const done = await press(pub);
  eq(done.status, 200, `公開 ${done.text.slice(0, 300)}`);
  eq((await svc(`/sites?id=eq.${site.id}&select=published`))[0].published, true, '公開の状態');
  const after = done.json.screen;
  eq(block(after, 'kv').rows[0].value, '公開中', '公開のあとの画面');
  assert(/^https?:\/\//.test(actionOf(after, 'サイトを見る')?.open?.url ?? ''), 'サイトを見る');
  const home = await screen('hp.home', { site: site.id });
  assert(home.json.sub.startsWith('公開中'), `ホームの副題 ${home.json.sub}`);
  const versions = await screen('hp.versions', { site: site.id });
  eq(versions.status, 200, '履歴');
  assert(block(versions.json, 'list').items.length >= 1, '公開したときの履歴が無い');

  // 保存した変更が、まだ公開されていない（2026-12-25）：公開した直後は「同じ」。文を直して保存すると知らせが出て、公開し直すと消える
  const rowOf = (sc) => block(sc, 'kv').rows.find((x) => x.label === '公開中の内容')?.value;
  const noteOf = (sc) => blocksOf(sc, 'note').find((b) => b.title === '保存した変更が、まだ公開されていません');
  eq(rowOf(after), '保存した内容と同じです', '公開した直後の、公開の画面');
  assert(!noteOf(home.json), '公開した直後なのに、ホームに知らせがある');
  assert(actionsIn(home.json).filter((a) => a.label === '公開し直す').length === 1, 'ホームの「公開し直す」');
  const got = await api(`/api/sites/${site.id}?changes=1`, { who: P.admin });
  eq(got.json.unpublished_changes, false, 'API：公開した直後');
  assert(!('unpublished_changes' in (await api(`/api/sites/${site.id}`, { who: P.admin })).json), '頼まれていないのに、確かめている');

  const un = actionOf(after, '非公開にする');
  eq((await press(un)).status, 200, '非公開');
  eq((await svc(`/sites?id=eq.${site.id}&select=published`))[0].published, false, '非公開の状態');
  eq((await api(`/api/sites/${site.id}?changes=1`, { who: P.admin })).json.unpublished_changes, null, 'API：公開していないサイト');
});

await check('公開：保存した変更が、まだ公開されていないときは知らせる。元に戻す・公開し直すと消える。ページに出ない設定では出さない', async () => {
  // ほかの確かめの中身を変えないように、使い捨てのサイトで通す（終わったら消す）
  const tmp = await mk(CO, P.admin.uid, `変更の確かめ ${RUN}`, [{ id: 'h1', type: 'hero', data: { heading: '最初の見出し', subheading: 'ひとこと' } }, { id: 't1', type: 'paragraph', data: { text: '最初の文' } }]);
  const rowOf = (sc) => block(sc, 'kv').rows.find((x) => x.label === '公開中の内容')?.value;
  const noteOf = (sc) => blocksOf(sc, 'note').find((b) => b.title === '保存した変更が、まだ公開されていません');
  const changes = async (who = P.admin) => (await api(`/api/sites/${tmp.id}?changes=1`, { who })).json;
  const save = async (blocks) => {
    const now = await changes();
    const r = await api(`/api/sites/${tmp.id}`, { who: P.admin, method: 'PUT', body: { blocks_json: blocks, expected_version: now.content_version } });
    eq(r.status, 200, `保存 ${r.text.slice(0, 200)}`);
  };
  try {
    eq((await changes()).unpublished_changes, null, 'まだ公開していないサイト');
    const first = await press(actionOf((await screen('hp.publish', { site: tmp.id })).json, '公開する'));
    eq(first.status, 200, `公開 ${first.text.slice(0, 200)}`);
    const original = (await changes()).site.blocks_json;
    const edited = (text) => { const d = structuredClone(original); const pages = Array.isArray(d) ? [{ blocks: d }] : d.pages; pages[0].blocks.find((b) => b.id === 't1').data.text = text; return d; };

    // 文を直して保存 → 知らせる（ホームのいちばん上・公開の画面）
    await save(edited('公開のあとで直した文'));
    eq((await changes(P.readonly)).unpublished_changes, true, 'API：保存のあと（見るだけの人にも分かる）');
    const home = await screen('hp.home', { site: tmp.id });
    eq(home.json.blocks[0].title, '保存した変更が、まだ公開されていません', 'ホームのいちばん上');
    eq(home.json.blocks[0].tone, 'warn', '知らせの色');
    eq(home.json.blocks[0].action?.open?.screen, 'hp.publish', '知らせのボタンの行き先');
    eq(actionsIn(home.json).filter((a) => a.label === '公開し直す').length, 1, '「公開し直す」は 1 つだけ');
    const pub = await screen('hp.publish', { site: tmp.id });
    eq(rowOf(pub.json), '未公開の変更があります', '公開の画面の行');
    assert(noteOf(pub.json), '公開の画面に、知らせが無い');
    // 公開のページは、まだ前のまま
    const slug = (await svc(`/sites?id=eq.${tmp.id}&select=slug,published_html`))[0];
    assert(slug.published_html.includes('最初の文') && !slug.published_html.includes('公開のあとで直した文'), '公開HTML が、保存だけで変わっている');

    // 元の文に戻して保存 → 公開し直さなくても、知らせは消える（公開中の内容と同じになった）
    await save(original);
    eq((await changes()).unpublished_changes, false, 'API：元に戻したあと');
    assert(!noteOf((await screen('hp.home', { site: tmp.id })).json), '元に戻したのに、ホームに知らせが残っている');

    // もう一度直して、公開し直す → 消える
    await save(edited('もう一度直した文'));
    const pub2 = await screen('hp.publish', { site: tmp.id });
    assert(noteOf(pub2.json), '2 回目の知らせが無い');
    const again = await press(actionOf(pub2.json, 'この内容で公開し直す'));
    eq(again.status, 200, `公開し直す ${again.text.slice(0, 200)}`);
    eq(rowOf(again.json.screen), '保存した内容と同じです', '公開し直したあとの行');
    assert(!noteOf(again.json.screen), '公開し直したのに、知らせが残っている');
    const home3 = await screen('hp.home', { site: tmp.id });
    assert(!noteOf(home3.json), '公開し直したのに、ホームに知らせが残っている');
    eq(actionsIn(home3.json).filter((a) => a.label === '公開し直す').length, 1, 'ふだんの「公開し直す」');
    assert((await svc(`/sites?id=eq.${tmp.id}&select=published_html`))[0].published_html.includes('もう一度直した文'), '公開し直した内容が、公開HTML に無い');

    // 公開のページに出ない設定（問い合わせの届け先）だけを変えても、知らせは出ない
    const st = await api(`/api/sites/${tmp.id}`, { who: P.admin, method: 'PUT', body: { settings_json_patch: { notifyEmail: `changes-${RUN}@example.com` } } });
    eq(st.status, 200, `設定の保存 ${st.text.slice(0, 200)}`);
    eq((await changes()).unpublished_changes, false, 'API：届け先だけを変えたあと');
    // 色を変える（文は同じ）→ 知らせる
    const color = await api(`/api/sites/${tmp.id}`, { who: P.admin, method: 'PUT', body: { settings_json_patch: { primaryColor: '#b91c1c' } } });
    eq(color.status, 200, `色の保存 ${color.text.slice(0, 200)}`);
    eq((await changes()).unpublished_changes, true, 'API：色だけを変えたあと');
    // ほかの会社の人には、サイトごと見えない
    eq((await api(`/api/sites/${tmp.id}?changes=1`, { who: P.other })).status, 404, 'ほかの会社');
  } finally {
    await svc(`/site_versions?site_id=eq.${tmp.id}`, { method: 'DELETE' }).catch(() => null);
    await svc(`/sites?id=eq.${tmp.id}`, { method: 'DELETE' });
  }
});

await check('公開：有料の契約が無い会社には、公開を出さずに、プランへの入口を出す', async () => {
  const r = await screen('hp.publish', { site: otherSite.id }, P.other);
  eq(r.status, 200, '状態');
  assert(!actionOf(r.json, '公開する'), '公開するが出ている');
  eq(actionOf(r.json, 'プランを見る')?.open?.plans, 'hp', 'プランへの入口');
  const x = await api(`/api/app/do/site.publish?site=${otherSite.id}`, { who: P.other, method: 'POST', body: {} });
  eq(x.status, 403, '押しても断る');
});

await check('保存の履歴：戻せる。QR コード・共有：URL と QR', async () => {
  const v = await screen('hp.versions', { site: site.id });
  const row = block(v.json, 'list').items[0];
  const restore = row.actions[0];
  eq(restore.label, 'この内容に戻す', '戻す');
  eq((await press(restore)).status, 200, '復元');
  eq((await press(restore, { who: P.readonly })).status, 403, '閲覧のみの復元');
  const s = await screen('hp.share', { site: site.id });
  eq(s.status, 200, '共有');
  const qr = block(s.json, 'qr');
  assert(/^https?:\/\//.test(qr.text) && qr.text.includes(`sakura-${RUN}`), `QR の中身 ${qr.text}`);
  eq(block(s.json, 'copy').text, qr.text, 'URL');
});

await check('アクセス：期間の切り替え・数字・グラフ', async () => {
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);   // 日本の日付（数える側も、読む側も）
  await svc('/daily_views', { method: 'POST', body: JSON.stringify({ site_id: site.id, date: today, views: 12 }) });
  const r = await screen('hp.analytics', { site: site.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  eq(block(r.json, 'tabs').value, '7', '期間');
  eq(block(r.json, 'stats').items[0].value, '12', '訪問数');
  const chart = block(r.json, 'chart');
  eq(chart.labels.length, 7, '7 日の棒');
  eq(chart.series[0].values.at(-1), 12, 'きょうの棒');
  const m = await screen('hp.analytics', { site: site.id, period: '90' });
  eq(block(m.json, 'tabs').value, '90', '90 日');
  assert(block(m.json, 'chart').labels.length <= 14, '90 日は週ごとにまとめる');
});

await check('独自ドメイン：追加 → DNS のレコード（名前と値をコピー）→ 解除。管理者だけ・有料プランだけ', async () => {
  const r = await screen('hp.domain', { site: second.id });
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  eq(block(r.json, 'kv').rows[0].value, 'まだ独自ドメインではありません', '主な公開URL');
  const add = block(r.json, 'form', (b) => b.id === 'add');
  assert(add?.submit, '追加の入力が無い');
  const bad = await press(add.submit, { values: { customDomain: 'not a domain' } });
  eq(bad.status, 400, '形の違うドメイン');
  assert(bad.json.fields?.customDomain, '項目ごとの文');
  eq((await press(add.submit, { who: P.member, values: { customDomain: `m-${RUN}.example.com` } })).status, 403, 'member の追加');
  const host = `www.scr-${RUN}.example.com`;
  const made = await press(add.submit, { values: { customDomain: `https://${host}/` } });
  eq(made.status, 200, `追加 ${made.text.slice(0, 300)}`);
  const after = made.json.screen;
  assert(blocksOf(after, 'note').some((b) => b.text.includes(`${host} を追加しました`)), '追加の知らせ');
  const kv = block(after, 'kv', (b) => b.title === host);
  eq(kv.rows[0].value, '持ち主の確認待ち', '状態');
  const copies = blocksOf(after, 'copy');
  assert(copies.some((c) => c.label === '名前' && c.text.startsWith('_laruhp-challenge.')), 'TXT の名前');
  assert(copies.some((c) => c.label === '値' && c.text.startsWith('laruhp-site-verification=')), 'TXT の値');
  // 配信先（CNAME・A）：値が決まっているものだけ出す（この環境では、CNAME の先が決まっていないことがある）
  assert(blocksOf(after, 'copy').filter((c) => /サイトの場所/.test(c.title ?? '')).length >= 1, 'サイトの場所（CNAME・A）');
  eq((await svc(`/sites?id=eq.${second.id}&select=custom_domain`))[0].custom_domain ?? null, null, '追加しただけでは、公開の URL は変わらない');
  const m = await screen('hp.domain', { site: second.id }, P.member);
  assert(!blocksOf(m.json, 'buttons').length && !block(m.json, 'form'), 'member に押せるものが出ている');
  const release = actionOf(after, '解除');
  eq(release.method, 'DELETE', '解除の方法');
  eq((await press(release, { who: P.member })).status, 403, 'member の解除');
  const gone = await press(release);
  eq(gone.status, 200, `解除 ${gone.text.slice(0, 300)}`);
  assert(!block(gone.json.screen, 'kv', (b) => b.title === host), '解除したドメインが残っている');
  // 有料の契約が無い会社：追加の入力の代わりに、プランへの入口
  const free = await screen('hp.domain', { site: otherSite.id }, P.other);
  assert(!block(free.json, 'form'), '無料の会社に追加の入力が出ている');
  eq(actionOf(free.json, 'プランを見る')?.open?.plans, 'hp', 'プランへの入口');
  eq((await api(`/api/app/do/domain.add?site=${otherSite.id}`, { who: P.other, method: 'PUT', body: { values: { customDomain: `free-${RUN}.example.com` } } })).status, 403, '無料の会社の追加');
});

await check('ブログ：下書き（member）→ 直す → 公開（管理者）→ 一覧の札と操作 → 削除。AI記事生成はプランで出し分け', async () => {
  const empty = await screen('hp.blog', { site: second.id });
  eq(empty.status, 200, `状態 ${empty.text.slice(0, 200)}`);
  eq(block(empty.json, 'list').items.length, 0, 'はじめは空');
  assert(block(empty.json, 'list').empty.includes('投稿がありません'), '空の文');
  eq(actionOf(empty.json, '新規投稿').open.params.id, 'new', '新規投稿の行き先');
  assert(actionOf(empty.json, 'AI記事生成'), 'HP + Bot + SEO の会社に、AI記事生成が無い');
  const blank = await screen('hp.post', { site: second.id, id: 'new' }, P.member);
  eq(blank.status, 200, '新規の画面');
  const create = block(blank.json, 'form').submit;
  eq(create.method, 'POST', '作る方法');
  eq(block(blank.json, 'form').fields.find((f) => f.key === 'published').readonly, true, 'member は「公開する」を変えられない');
  const noTitle = await press(create, { who: P.member, values: { title: ' ', content: 'x' } });
  eq(noTitle.status, 400, 'タイトルなし');
  assert(noTitle.json.fields?.title, 'タイトルの項目の文');
  eq((await press(create, { who: P.member, values: { title: '年末年始の営業', content: '本文', published: true } })).status, 403, 'member が公開して足す');
  const made = await press(create, { who: P.member, values: { title: '年末年始の営業について', category: 'お知らせ', published_at: '2026-12-20', content: '12/30 から 1/3 までお休みします。', image_url: null } });
  eq(made.status, 200, `作る ${made.text.slice(0, 300)}`);
  eq(made.json.message, '下書きを保存しました。', '知らせ');
  const id = made.json.open.params.id;
  eq(made.json.open.screen, 'hp.post', '作ったあとの行き先');
  const row = (await svc(`/news_posts?id=eq.${id}&select=title,category,content,published,published_at,site_id`))[0];
  eq(row.site_id, second.id, 'サイト');
  eq(row.published, false, '下書き');
  eq(row.published_at.slice(0, 10), '2026-12-20', '公開日');
  const edit = await screen('hp.post', { site: second.id, id });
  eq(edit.json.title, '投稿の編集', '題');
  eq(block(edit.json, 'form').fields.find((f) => f.key === 'published_at').value, '2026-12-20', '公開日の値');
  assert(blocksOf(edit.json, 'note').some((b) => /300字以上/.test(b.text)), '短い本文の知らせ');
  const update = block(edit.json, 'form').submit;
  eq((await press(update, { values: { content: 'あ'.repeat(320) } })).status, 200, '本文だけ直す');
  eq((await svc(`/news_posts?id=eq.${id}&select=title`))[0].title, '年末年始の営業について', '送っていない項目');
  eq((await press(update, { who: P.member, values: { published: true } })).status, 403, 'member の公開');
  const pub = await press(update, { values: { published: true } });
  eq(pub.status, 200, '公開');
  eq(pub.json.message, '公開しました。', '公開の知らせ');
  const m = await screen('hp.post', { site: second.id, id }, P.member);
  assert(!block(m.json, 'form').submit && blocksOf(m.json, 'note').some((b) => /管理者だけ/.test(b.text)), '公開中の記事は、member には読むだけ');
  const list = block((await screen('hp.blog', { site: second.id })).json, 'list');
  eq(list.items[0].badge.text, '公開中', '札');
  const back = list.items[0].actions.find((a) => a.label === '未公開に戻す');
  eq((await press(back)).status, 200, '未公開に戻す');
  eq((await svc(`/news_posts?id=eq.${id}&select=published`))[0].published, false, '未公開');
  eq(block((await screen('hp.blog', { site: second.id, status: 'published' })).json, 'list').items.length, 0, '公開中でしぼる');
  eq((await screen('hp.post', { site: site.id, id })).status, 404, '別のサイトの記事として開く');
  eq((await screen('hp.post', { site: otherSite.id, id }, P.other)).status, 404, 'ほかの会社から開く');
  const del = list.items[0].actions.find((a) => a.label === '削除');
  eq((await press(del, { who: P.member })).status, 403, 'member の削除');
  eq((await press(del)).status, 200, '削除');
  eq((await svc(`/news_posts?id=eq.${id}&select=id`)).length, 0, '消えていない');
  const free = await screen('hp.blog', { site: otherSite.id }, P.other);
  assert(!actionOf(free.json, 'AI記事生成') && blocksOf(free.json, 'note').some((b) => /AI記事生成は/.test(b.text)), '無料の会社：AI記事生成の代わりに、プランの案内');
});

await check('SEO設定：ビジネス基本情報を保存（今ある値に重ねる）・検索に出す／出さない・再公開は管理者', async () => {
  const r = await screen('hp.seo', { site: site.id }, P.member);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const form = block(r.json, 'form');
  const saved = await press(form.submit, { who: P.member, values: { type: 'Restaurant', name: '', description: '駅前の自家焙煎の珈琲店です。朝 7 時から開けています。豆の量り売り・テイクアウトもできます。お子さま連れも歓迎です。', phone: '03-1234-5678', priceRange: '¥¥',
    place: { postalCode: '150-0041', city: '東京都渋谷区', address: '神南1-2-3' }, openingHours: [{ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '07:00', closes: '19:00' }], sameAs: [{ url: 'https://www.instagram.com/sakura' }] } });
  eq(saved.status, 200, `保存 ${saved.text.slice(0, 300)}`);
  const b = (await svc(`/sites?id=eq.${site.id}&select=settings_json`))[0].settings_json;
  eq(b.businessInfo.type, 'Restaurant', '業種');
  eq(b.businessInfo.city, '東京都渋谷区', '市区町村');
  eq(JSON.stringify(b.businessInfo.openingHours), JSON.stringify(['Mo-Fr 07:00-19:00']), '営業時間');
  eq(b.notifyEmail, 'shop@example.com', 'ほかの設定は、そのまま');
  const bad = await press(form.submit, { who: P.member, values: { openingHours: [{ days: [], opens: '09:00', closes: '18:00' }] } });
  eq(bad.status, 400, '営業時間の形');
  assert(bad.json.fields?.['openingHours.0.days'], '項目ごとの文');
  const after = await screen('hp.seo', { site: site.id });
  eq(block(after.json, 'steps').title, '5項目すべて入っています', '設定の状況');
  const off = blocksOf(after.json, 'note').find((x) => x.title === '検索結果に出す').action;
  eq(off.label, '検索に出さない', '切り替えの名前');
  eq((await press(off)).status, 200, '検索に出さない');
  eq((await svc(`/sites?id=eq.${site.id}&select=settings_json`))[0].settings_json.noIndex, true, 'noIndex');
  const on = blocksOf((await screen('hp.seo', { site: site.id })).json, 'note').find((x) => x.title === '検索結果に出す').action;
  eq(on.label, '検索に出す', '戻す名前');
  eq((await press(on)).status, 200, '検索に出す');
  eq((await svc(`/sites?id=eq.${site.id}&select=settings_json`))[0].settings_json.noIndex, false, 'noIndex（戻す）');
  eq((await api(`/api/app/do/seo.update?site=${site.id}`, { who: P.readonly, method: 'PATCH', body: { values: { phone: '1' } } })).status, 403, '閲覧のみの保存');
  eq((await api(`/api/app/do/seo.republish?site=${site.id}`, { who: P.member, method: 'POST', body: {} })).status, 403, 'member の再公開');
});

await check('予約管理：受付の設定（営業時間・担当者・設備・メニュー・受付ルール）→ 設置 → お客さまの予約 → 一覧 → 日時変更 → キャンセル', async () => {
  const bs = second;                             // サイトの数の上限（プランで 3 つ）に当たらないよう、2 つめのサイトで確かめる
  const S = { site: bs.id };
  const first = await screen('hp.booking', S);
  eq(first.status, 200, `状態 ${first.text.slice(0, 300)}`);
  eq(block(first.json, 'tabs').value, 'agenda', 'はじめは予約一覧');
  assert(blocksOf(first.json, 'note').some((b) => b.title === '予約の受け付けを準備しましょう'), '準備の知らせ');
  // はじめの営業時間：サイトの営業時間（検索向けの情報）があれば、それを入れておく
  const cfg0 = (await svc(`/sites?id=eq.${bs.id}&select=settings_json`))[0].settings_json ?? {};
  await svc(`/sites?id=eq.${bs.id}`, { method: 'PATCH', body: JSON.stringify({ settings_json: { ...cfg0, businessInfo: { ...(cfg0.businessInfo ?? {}), openingHours: ['Tu-Su 11:00-20:00'] } } }) });
  const h0 = await screen('hp.booking.hours', S);
  assert(blocksOf(h0.json, 'note').some((b) => b.text.includes('サイトに書いてある営業時間を')), '最初の営業時間の知らせ');
  const f0 = (k) => block(h0.json, 'form').fields.find((f) => f.key === k).value;
  same([f0('d1').length, f0('d0')[0]?.start, f0('d0')[0]?.end], [0, '11:00', '20:00'], 'サイトの営業時間が入っている（月曜は休み）');
  await svc(`/sites?id=eq.${bs.id}`, { method: 'PATCH', body: JSON.stringify({ settings_json: cfg0 }) });
  // 曜日をまとめて入れる：選んだ曜日だけが変わる。同じ時間のままの担当者も、そろう
  const h1 = await screen('hp.booking.hours', S);
  assert(!blocksOf(h1.json, 'note').some((b) => b.text.includes('サイトに書いてある営業時間を')), 'サイトに営業時間が無いのに、知らせが出ている');
  const fill = actionOf(h1.json, '曜日をまとめて入れる');
  eq(fill.input.map((f) => f.key).join(','), 'days,start,end,restStart,restEnd', 'まとめて入れる項目');
  eq((await press(fill, { who: P.readonly, values: { days: ['1'], start: '10:00', end: '19:00' } })).status, 403, '閲覧のみのまとめて入れる');
  eq((await press(fill, { values: { days: [], start: '10:00', end: '19:00' } })).json.fields?.days, '曜日を選んでください。', '曜日を選んでいない');
  assert((await press(fill, { values: { days: ['1'], start: '10:00', end: '19:00', restStart: '13:00', restEnd: '' } })).json.fields?.restEnd, '昼休みの終わりが無い');
  const filled = await press(fill, { who: P.member, values: { days: ['1', '2', '3', '4', '5'], start: '10:00', end: '19:00', restStart: '13:00', restEnd: '14:00' } });
  eq(filled.status, 200, `まとめて入れる ${filled.text.slice(0, 300)}`);
  assert(/月・火・水・木・金を 10:00〜19:00 にしました。担当者の勤務時間も、同じ時間にしました。/.test(filled.json.message), `知らせ ${filled.json.message}`);
  const cal0 = (await svc(`/hp_booking_calendars?site_id=eq.${bs.id}&select=config`))[0].config;
  same([1, 6].map((i) => cal0.weekly[i].map((h) => `${h.start}-${h.end}`).join(',')), ['600-780,840-1140', '540-1080'], '選んだ曜日だけが変わる');
  same(cal0.staff[0].weekly, cal0.weekly, '同じ時間のままの担当者も、そろう');
  // 営業時間：月〜金 10:00-19:00（昼休みつき）・土 10:00-17:00・休業日
  const hours = block((await screen('hp.booking.hours', S)).json, 'form');
  const wk = { d0: [], d1: [{ start: '10:00', end: '13:00' }, { start: '14:00', end: '19:00' }], d2: [{ start: '10:00', end: '19:00' }], d3: [{ start: '10:00', end: '19:00' }], d4: [{ start: '10:00', end: '19:00' }], d5: [{ start: '10:00', end: '19:00' }], d6: [{ start: '10:00', end: '00:00' }] };
  eq((await press(hours.submit, { who: P.readonly, values: { ...wk, daysOff: [] } })).status, 403, '閲覧のみの保存');
  const saved = await press(hours.submit, { who: P.member, values: { ...wk, daysOff: [{ day: '2026-12-31' }, { day: '2027-01-01' }] } });
  eq(saved.status, 200, `営業時間 ${saved.text.slice(0, 300)}`);
  const cal = (await svc(`/hp_booking_calendars?site_id=eq.${bs.id}&select=config,version`))[0];
  eq(cal.config.weekly[1].map((h) => `${h.start}-${h.end}`).join(','), '600-780,840-1140', '月曜（昼休みつき）');
  eq(cal.config.weekly[6][0].end, 1440, '終了 00:00 は翌日 0 時');
  eq(JSON.stringify(cal.config.daysOff), JSON.stringify(['2026-12-31', '2027-01-01']), '休業日');
  const overlap = await press(hours.submit, { values: { ...wk, d2: [{ start: '10:00', end: '15:00' }, { start: '14:00', end: '19:00' }], daysOff: [] } });
  eq(overlap.status, 400, '重なる時間帯');
  assert(overlap.json.fields?.d2, '重なりの項目の文');
  const badEnd = await press(hours.submit, { values: { ...wk, d3: [{ start: '12:00', end: '11:00' }], daysOff: [] } });
  assert(badEnd.json.fields?.['d3.0.end'], '終了が開始より前');
  // 担当者：名前を直す・足す
  const staffList = block((await screen('hp.booking.staff', S)).json, 'list');
  eq(staffList.items.length, 1, 'はじめの担当者');
  const p1 = staffList.items[0].id;
  const person = block((await screen('hp.booking.person', { ...S, id: p1 })).json, 'form');
  eq((await press(person.submit, { values: { name: '山田', weekly: wk, daysOff: [] } })).status, 200, '担当者の保存');
  // 担当者だけの時間も、まとめて入れられる。別の時間にした担当者は、お店の時間を変えても変わらない
  const own = await press(actionOf((await screen('hp.booking.person', { ...S, id: p1 })).json, '曜日をまとめて入れる'), { values: { days: ['3'], start: '11:00', end: '15:00' } });
  same([own.status, own.json.message], [200, '水を 11:00〜15:00 にしました。'], '担当者の時間をまとめて入れる');
  const shop = await press(hours.submit, { values: { ...wk, daysOff: [{ day: '2026-12-31' }, { day: '2027-01-01' }], d6: [] } });
  same([shop.status, shop.json.message], [200, '保存しました。'], '別の時間の担当者は、そのまま');
  eq((await press(hours.submit, { values: { ...wk, daysOff: [{ day: '2026-12-31' }, { day: '2027-01-01' }] } })).status, 200, 'お店の時間を戻す');
  eq((await press(person.submit, { values: { name: '山田', weekly: wk, daysOff: [] } })).status, 200, '担当者の時間を戻す');
  const addP = block((await screen('hp.booking.person', { ...S, id: 'new' })).json, 'form');
  const madeP = await press(addP.submit, { values: { name: '佐藤', weekly: { ...wk, d1: [] }, daysOff: [{ day: '2026-12-24' }] } });
  eq(madeP.status, 200, `担当者の追加 ${madeP.text.slice(0, 200)}`);
  const p2 = madeP.json.open.params.id;
  // 部屋・設備：足す・名前を変える・削除
  const resList = block((await screen('hp.booking.resources', S)).json, 'list');
  eq((await press(resList.add, { values: { name: '相談室' } })).status, 200, '設備の追加');
  eq((await press(resList.add, { values: { name: '   ' } })).status, 400, '名前なしの設備');
  const res2 = block((await screen('hp.booking.resources', S)).json, 'list').items[0];
  eq((await press(res2.actions[0], { values: { name: '相談室 A' } })).status, 200, '設備の名前');
  // メニュー：直す・足す
  const svcList = block((await screen('hp.booking.services', S)).json, 'list');
  const s1 = svcList.items[0].id;
  const service = block((await screen('hp.booking.service', { ...S, id: s1 })).json, 'form');
  assert(service.fields.some((f) => f.key === 'resourceIds'), '設備があるときは、設備候補を出す');
  eq((await press(service.submit, { values: { name: 'カット', duration: 60, buffer: 15, price: 5500, staffIds: [p1, p2], resourceIds: [res2.id] } })).status, 200, 'メニューの保存');
  const noStaff = await press(service.submit, { values: { name: 'カット', duration: 60, buffer: 15, price: 5500, staffIds: [], resourceIds: [] } });
  assert(noStaff.json.fields?.staffIds, '担当者なしのメニュー');
  const badDur = await press(service.submit, { values: { name: 'カット', duration: 3, buffer: 15, price: 0, staffIds: [p1] } });
  assert(badDur.json.fields?.duration, '短すぎる所要時間');
  // 受付ルール：受け付ける
  const rules = block((await screen('hp.booking.rules', S)).json, 'form');
  eq(rules.fields.find((f) => f.key === 'paymentMode').options.length, 1, '事前決済は、まだ選べない');
  eq((await press(rules.submit, { values: { enabled: true, paymentMode: 'onsite', step: '30', leadMinutes: 0, advanceDays: 60, cancelHours: 0 } })).status, 200, '受付ルール');
  const cfg = (await svc(`/hp_booking_calendars?site_id=eq.${bs.id}&select=config`))[0].config;
  eq(cfg.enabled, true, '受付中');
  eq(cfg.step, 30, '間隔');
  eq(cfg.staff.length, 2, '担当者の数');
  eq(cfg.services[0].price, 5500, '料金');
  // 設置・共有：予約欄を置く → 公開 → URL と QR
  const share = await screen('hp.booking', { ...S, tab: 'share' });
  const install = block(share.json, 'steps').items[2].action;
  eq(install.label, '予約の欄を置く', '設置の押せるもの');
  const placed = await press(install);
  eq(placed.status, 200, `設置 ${placed.text.slice(0, 300)}`);
  const blocksNow = (await svc(`/sites?id=eq.${bs.id}&select=blocks_json`))[0].blocks_json;
  const all = Array.isArray(blocksNow) ? blocksNow : blocksNow.pages[0].blocks;
  assert(all.some((b) => b.type === 'booking' && b.data.mode === 'schedule'), '予約欄がサイトに無い');
  eq((await api(`/api/app/do/site.publish?site=${bs.id}`, { who: P.admin, method: 'POST', body: {} })).status, 200, '公開');
  const ready = await screen('hp.booking', { ...S, tab: 'share' });
  assert(block(ready.json, 'steps').items.every((i) => i.done), `準備の 3 つが済み ${JSON.stringify(block(ready.json, 'steps').items.map((i) => i.done))}`);
  assert(block(ready.json, 'qr').text.endsWith('/reserve'), `予約の URL ${block(ready.json, 'qr').text}`);
  // お客さまが予約する（公開の口）
  const jst = (d) => new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  let day = null, slot = null;
  for (let i = 1; i < 14 && !slot; i += 1) {
    const d = jst(new Date(Date.now() + i * 86400000));
    const r = await fetch(`${API}/api/hp/scheduling?siteId=${bs.id}&day=${d}&serviceId=${s1}`).then((x) => x.json());
    if (r.slots?.length) { day = d; slot = r.slots[0]; }
  }
  assert(slot, '空き時間が出ない');
  const pub = await fetch(`${API}/api/hp/scheduling?siteId=${bs.id}`).then((x) => x.json());
  const bookRes = await fetch(`${API}/api/hp/scheduling`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    action: 'reserve', siteId: bs.id, clientKey: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex'), name: '鈴木 太郎', email: 'taro@example.com', phone: '090-1111-2222',
    serviceId: s1, staffId: '', startsAt: slot.startsAt, configVersion: pub.config.version }) });
  const booked = await bookRes.json();
  eq(bookRes.status, 200, `予約 ${JSON.stringify(booked).slice(0, 300)}`);
  const apId = booked.appointment.id;
  // 一覧：カレンダーの数・その日の予約
  const agenda = await screen('hp.booking', { ...S, date: day });
  const dayCell = block(agenda.json, 'calendar').days.find((x) => x.date === day);
  eq(dayCell?.count, 1, 'カレンダーの数');
  const row = block(agenda.json, 'list', (b) => b.id === 'appointments').items[0];
  eq(row.title, '鈴木 太郎 様', '予約の行');
  eq(row.badge.text, '確定', '札');
  assert(block(agenda.json, 'list', (b) => b.id === 'events')?.items.some((x) => x.title === '予約が入りました'), '最近の変更');
  const one = await screen('hp.appointment', { ...S, id: apId, date: day });
  eq(one.status, 200, '1 件');
  eq(block(one.json, 'kv').rows.find((x) => x.label === '電話番号').kind, 'tel', '電話');
  eq((await screen('hp.appointment', { site: site.id, id: apId, date: day })).status, 404, '別のサイトの予約として開く');
  // 日時変更：空き時間を選ぶ
  const move = actionOf(one.json, '日時変更').open;
  const mv = await screen('hp.appointment.move', move.params);
  eq(mv.status, 200, `日時変更 ${mv.text.slice(0, 200)}`);
  const slots = block(mv.json, 'list').items;
  assert(slots.length > 1 && slots[0].press?.method === 'POST', '空き時間（押して確定）');
  const target = slots.find((x) => x.id !== booked.appointment.starts_at && x.id !== slot.startsAt) ?? slots[1];
  eq((await press(target.press, { who: P.readonly })).status, 403, '閲覧のみの日時変更');
  const moved = await press(target.press, { who: P.member });
  eq(moved.status, 200, `変更 ${moved.text.slice(0, 300)}`);
  eq(moved.json.message, '日時を変えました。', '知らせ');
  eq(new Date((await svc(`/hp_appointments?id=eq.${apId}&select=starts_at`))[0].starts_at).toISOString(), new Date(target.id).toISOString(), '変わった日時');
  // キャンセル
  const day2 = jst(new Date(target.id));
  const again = await screen('hp.appointment', { ...S, id: apId, date: day2 });
  const cancel = actionOf(again.json, 'キャンセル');
  assert(/鈴木 太郎様の予約をキャンセル/.test(cancel.confirm.title), '確かめの文');
  eq((await press(cancel)).status, 200, 'キャンセル');
  eq((await svc(`/hp_appointments?id=eq.${apId}&select=status`))[0].status, 'canceled', '状態');
  const after = await screen('hp.appointment', { ...S, id: apId, date: day2 });
  assert(!actionOf(after.json, 'キャンセル') && !actionOf(after.json, '日時変更'), 'キャンセル済みに、操作が出ている');
  // 今後の予約がある担当者は消せない…はキャンセル済みなので、消せる。メニューを 1 人だけにしている担当者は消せない
  const onlyOne = await press(service.submit, { values: { name: 'カット', duration: 60, buffer: 15, price: 5500, staffIds: [p2] } });
  eq(onlyOne.status, 200, '担当者を 1 人に');
  const delP = actionOf((await screen('hp.booking.person', { ...S, id: p2 })).json, '担当者を削除');
  const refused = await press(delP);
  eq(refused.status, 400, 'メニューを 1 人で受けている担当者の削除');
  // ほかの会社からは見えない
  eq((await screen('hp.booking', S, P.other)).status, 404, 'ほかの会社');
});

await check('ショップ：URL・入金先・配送先の設定・商品の追加と編集（選択肢の id は引き継ぐ・画像）・停止と再開・削除', async () => {
  const S = { site: site.id };
  const products = async () => (await svc(`/sites?id=eq.${site.id}&select=settings_json`))[0].settings_json.products ?? [];
  const r = await screen('hp.shop', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  assert(/\/hp\/[a-z0-9-]+\/shop$/.test(block(r.json, 'copy').text), `ショップの URL ${block(r.json, 'copy').text}`);
  const pay = block(r.json, 'note', (b) => b.title === '売上の入金先');
  assert(pay && typeof pay.text === 'string' && pay.text, '入金先の知らせが無い');
  assert(blocksOf(r.json, 'note').some((b) => b.text.includes('カードの支払いは、まだ使えません')) || pay.tone === 'ok' || pay.tone === 'warn' || !!pay.action, '入金先の状態が出ていない');
  // 配送先住所を集める
  const ship = block(r.json, 'form', (b) => b.id === 'shipping');
  eq(ship.fields[0].value, false, '配送先の初めの値');
  eq((await press(ship.submit, { values: { collectShipping: true } })).status, 200, '配送先を集める');
  eq((await svc(`/sites?id=eq.${site.id}&select=settings_json`))[0].settings_json.shopCollectShipping, true, '配送先の保存');
  // 追加
  const list = block(r.json, 'list', (b) => b.id === 'products');
  eq(list.items.length, 0, '初めの商品の数');
  eq(list.add.open.screen, 'hp.product', '追加の行き先');
  const form = block((await screen('hp.product', { ...S, id: 'new' })).json, 'form');
  const noName = await press(form.submit, { values: { name: ' ', price: 5000 } });
  eq(noName.status, 400, '名前なし');
  assert(noName.json.fields?.name, `名前の断りが無い ${noName.text.slice(0, 200)}`);
  const low = await press(form.submit, { values: { name: 'x', price: 10 } });
  assert(low.status === 400 && low.json.fields?.price, `価格の断りが無い ${low.text.slice(0, 200)}`);
  const noLabel = await press(form.submit, { values: { name: 'x', price: 500, variants: [{ name: 'M' }] } });
  assert(noLabel.status === 400 && noLabel.json.fields?.variantLabel, `バリエーション名の断りが無い ${noLabel.text.slice(0, 200)}`);
  const made = await press(form.submit, { who: P.member, values: { name: 'コーヒー豆 200g', description: '深煎り', price: 1500, stock: 12, category: '商品', variantLabel: '挽き方',
    variants: [{ name: '豆のまま', priceDelta: 0, stock: 5 }, { name: '中挽き', priceDelta: 100, stock: null }] } });
  eq(made.status, 200, `追加 ${made.text.slice(0, 200)}`);
  eq(made.json.back, true, '追加のあとは、一覧へ戻る');
  const first = await products();
  eq(first.length, 1, '商品の数');
  const pid = first[0].id;
  eq(first[0].variants.length, 2, '選択肢の数');
  eq(first[0].active, true, '販売中');
  // 一覧
  const after = await screen('hp.shop', S);
  const row = block(after.json, 'list', (b) => b.id === 'products').items[0];
  eq(row.meta, '¥1,500', '値段');
  eq(row.badge.text, '販売中', '札');
  eq(row.sub, '在庫: 12件・挽き方 2つ', '小さな文');
  eq(row.open.params.id, pid, '商品の行き先');
  // 編集：選択肢の id は同じ名前から引き継ぐ。画像を付ける。id・登録日・販売中はそのまま
  const ef = block((await screen('hp.product', { ...S, id: pid })).json, 'form');
  eq(ef.fields.find((f) => f.key === 'name').value, 'コーヒー豆 200g', '編集の初めの値');
  eq(ef.fields.find((f) => f.key === 'variants').value.length, 2, '編集の選択肢');
  const base = { name: 'コーヒー豆 200g', description: '深煎り', price: 1600, stock: null, category: '商品', variantLabel: '挽き方',
    variants: [{ name: '豆のまま', priceDelta: 0, stock: 5 }, { name: '細挽き', priceDelta: 0, stock: 3 }] };
  const saved = await press(ef.submit, { values: { ...base, image: 'https://img.example.com/beans.jpg' } });
  eq(saved.status, 200, `編集 ${saved.text.slice(0, 200)}`);
  const now = (await products())[0];
  eq(now.id, pid, 'id'); eq(now.createdAt, first[0].createdAt, '登録日'); eq(now.price, 1600, '価格'); eq(now.stock, null, '在庫');
  eq(now.variants[0].id, first[0].variants[0].id, '同じ名前の選択肢の id');
  assert(now.variants[1].id && now.variants[1].id !== first[0].variants[1].id, '新しい選択肢の id');
  eq(now.images[0], 'https://img.example.com/beans.jpg', '画像');
  // 画像を送らなければ、そのまま。http の画像は断る
  eq((await press(ef.submit, { values: base })).status, 200, '画像なしの保存');
  eq((await products())[0].images[0], 'https://img.example.com/beans.jpg', '画像が消えた');
  const badImg = await press(ef.submit, { values: { ...base, image: 'http://img.example.com/a.jpg' } });
  assert(badImg.status === 400 && badImg.json.fields?.image, `http の画像 ${badImg.text.slice(0, 200)}`);
  // 停止 → 再開
  const stop = row.actions.find((a) => a.label === '販売を止める');
  eq((await press(stop, { who: P.member })).status, 200, '停止');
  eq((await products())[0].active, false, '停止の保存');
  const stopped = block((await screen('hp.shop', S)).json, 'list', (b) => b.id === 'products').items[0];
  eq(stopped.badge.text, '止めています', '停止の札');
  eq((await press(stopped.actions.find((a) => a.label === 'また販売する'))).status, 200, '再開');
  eq((await products())[0].active, true, '再開の保存');
  // readonly：読むだけ（追加・操作・保存が出ない。古い画面の操作は 403）
  const ro = await screen('hp.shop', S, P.readonly);
  const roList = block(ro.json, 'list', (b) => b.id === 'products');
  assert(!roList.add && !roList.items[0].actions && !block(ro.json, 'form', (b) => b.id === 'shipping').submit, 'readonly に、変える操作が出ている');
  eq((await press(stop, { who: P.readonly })).status, 403, 'readonly の停止');
  assert(!block((await screen('hp.product', { ...S, id: pid }, P.readonly)).json, 'form').submit, 'readonly に保存が出ている');
  // ほかの会社：見えない・変えられない
  eq((await screen('hp.shop', S, P.other)).status, 404, 'ほかの会社');
  eq((await press(stop, { who: P.other })).status, 404, 'ほかの会社の停止');
  // 削除
  const del = stopped.actions.find((a) => a.label === '削除');
  assert(del.confirm?.title === '商品を削除しますか？', '削除の確かめ');
  eq((await press(del)).status, 200, '削除');
  eq((await products()).length, 0, '消えていない');
  eq((await screen('hp.product', { ...S, id: pid })).status, 404, '消した商品');
});

await check('注文管理：一覧（札・しぼり込み）・1 件（商品・購入者・配送先）・発送済と完了・返金は管理者だけ', async () => {
  const S = { site: site.id };
  const mkOrder = async (o) => (await svc('/hp_orders', { method: 'POST', body: JSON.stringify({ site_id: site.id, ...o }) }))[0];
  const o1 = await mkOrder({ customer_name: '田中 実', customer_email: 'minoru@example.com', customer_phone: '090-2222-3333', amount: 3100, status: 'paid',
    items: [{ name: 'コーヒー豆 200g', variant: '中挽き', quantity: 2, unit: 1500 }, { name: 'ドリップバッグ', quantity: 1, unit: 100 }],
    shipping: { name: '田中 実', postal_code: '150-0001', state: '東京都', city: '渋谷区', line1: '神宮前 1-2-3', line2: '101' } });
  const o2 = await mkOrder({ customer_name: '完了の人', amount: 800, status: 'completed', items: [{ name: 'ドリップバッグ', quantity: 8, unit: 100 }], created_at: new Date(Date.now() - 86400_000).toISOString() });
  await svc('/hp_orders', { method: 'POST', body: JSON.stringify({ site_id: otherSite.id, customer_name: '別の会社の注文', amount: 999, status: 'paid', items: [] }) });
  const r = await screen('hp.orders', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const list = block(r.json, 'list');
  eq(list.items.length, 2, '注文の数');
  eq(list.items[0].id, o1.id, '新しい順');
  eq(list.items[0].title, 'コーヒー豆 200g（中挽き） × 2 ほか1点', '題');
  eq(list.items[0].meta, '¥3,100', '金額');
  eq(list.items[0].badge.text, '入金済', '札');
  eq(list.items[0].unread, true, '対応が必要のしるし');
  eq(block(r.json, 'stats').items[0].value, '1', '対応が必要の数');
  assert(!JSON.stringify(r.json).includes('別の会社'), 'ほかの会社の注文が出ている');
  eq(block((await screen('hp.orders', { ...S, status: 'todo' })).json, 'list').items.length, 1, '対応が必要のしぼり込み');
  eq(block((await screen('hp.orders', { ...S, status: 'done' })).json, 'list').items[0].id, o2.id, '完了のしぼり込み');
  // 1 件
  const d = await screen('hp.order', { ...S, id: o1.id });
  eq(d.status, 200, `1 件 ${d.text.slice(0, 200)}`);
  const kvs = blocksOf(d.json, 'kv');
  eq(kvs[0].rows[0].value, '入金済', '状態');
  const lines = block(d.json, 'list', (b) => b.id === 'items').items;
  eq(lines[0].title, 'コーヒー豆 200g（中挽き） × 2', '商品の行');
  eq(lines[0].meta, '¥3,000', '商品の小計');
  assert(!lines[0].open && !lines[0].press, '商品の行は押せない');
  const buyer = kvs[1].rows;
  eq(buyer.find((x) => x.label === 'メール').kind, 'email', 'メールの種類');
  eq(buyer.find((x) => x.label === '電話').kind, 'tel', '電話の種類');
  assert(buyer.find((x) => x.label === '配送先').value.includes('〒150-0001 東京都 渋谷区 神宮前 1-2-3 101'), '配送先');
  assert(block(d.json, 'copy').text.includes('田中 実\n〒150-0001'), 'コピー用の配送先');
  // 権限：readonly は操作なし、member は状態だけ、admin は返金も
  assert(blocksOf((await screen('hp.order', { ...S, id: o1.id }, P.readonly)).json, 'buttons').length === 0, 'readonly に操作が出ている');
  const m = await screen('hp.order', { ...S, id: o1.id }, P.member);
  assert(actionOf(m.json, '発送済にする') && !actionOf(m.json, '全額返金'), 'member の操作');
  const refund = actionOf(d.json, '全額返金');
  eq(refund.confirm.title, '全額返金しますか？', '返金の確かめ');
  eq((await press(refund, { who: P.member })).status, 403, 'member の返金');
  // 状態：入金済 → 発送済 → 完了（戻せない）
  eq((await press(actionOf(m.json, '発送済にする'), { who: P.member })).status, 200, '発送済にする');
  eq((await svc(`/hp_orders?id=eq.${o1.id}&select=status`))[0].status, 'shipped', '発送済の保存');
  const shipped = await screen('hp.order', { ...S, id: o1.id });
  assert(!actionOf(shipped.json, '発送済にする') && actionOf(shipped.json, '完了にする'), '発送済のあとの操作');
  eq((await press(actionOf(m.json, '発送済にする'))).status, 409, '古い画面からの、もう一度の発送済');
  eq((await press(actionOf(shipped.json, '完了にする'))).status, 200, '完了にする');
  const doneSc = await screen('hp.order', { ...S, id: o1.id });
  assert(!actionOf(doneSc.json, '完了にする') && actionOf(doneSc.json, '全額返金'), '完了のあとの操作');
  // ほかの会社・ほかのサイトの注文は見えない
  eq((await screen('hp.order', { ...S, id: o1.id }, P.other)).status, 404, 'ほかの会社');
  eq((await screen('hp.order', { site: second.id, id: o1.id })).status, 404, 'ほかのサイトの注文');
  // 決済の記録が無い注文の返金は、断りの文が返る（お金は動かない）
  const noPay = await press(actionOf(doneSc.json, '全額返金'));
  assert(noPay.status >= 400 && /[ぁ-ん]/.test(noPay.json?.error_description ?? ''), `返金の断り ${noPay.status} ${noPay.text.slice(0, 200)}`);
});

await check('ポイントカード：カード設定・発行（QR コードはそのときだけ）・スタンプ・達成・さがす', async () => {
  const S = { site: second.id };
  const r = await screen('hp.loyalty', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  assert(blocksOf(r.json, 'note').some((b) => b.text.includes('カードの内容')), '初めの知らせが無い');
  const config = block(r.json, 'form', (b) => b.id === 'config');
  eq(config.fields.find((f) => f.key === 'maxStamps').value, 10, '初めの必要スタンプ数');
  const bad = await press(config.submit, { values: { cardName: 'さくらカード', maxStamps: 99, reward: 'コーヒー 1 杯' } });
  assert(bad.status === 400 && bad.json.fields?.maxStamps, `必要スタンプ数の断り ${bad.text.slice(0, 200)}`);
  eq((await press(config.submit, { values: { cardName: 'さくらカード', maxStamps: 3, reward: 'コーヒー 1 杯' } })).status, 200, '設定の保存');
  const cfg = (await svc(`/sites?id=eq.${second.id}&select=settings_json`))[0].settings_json.loyalty_config;
  eq(cfg.maxStamps, 3, '保存した必要スタンプ数'); eq(cfg.cardName, 'さくらカード', '保存したカード名');
  // 発行：特典を決めて保存するまでは、出さない
  assert(!block(r.json, 'list', (b) => b.id === 'cards').add, '特典を決める前に、発行が出ている');
  const add = block((await screen('hp.loyalty', S)).json, 'list', (b) => b.id === 'cards').add;
  eq(add.input.length, 2, '発行で聞く項目');
  const noName = await press(add, { values: { customerName: '' } });
  assert(noName.status === 400 && noName.json.fields?.customerName, `名前の断り ${noName.text.slice(0, 200)}`);
  const issued = await press(add, { who: P.member, values: { customerName: '山田 太郎', customerPhone: '090-1111-2222' } });
  eq(issued.status, 200, `発行 ${issued.text.slice(0, 200)}`);
  eq(issued.json.screen.screen, 'hp.loyalty.card', '発行のあとの画面');
  const qr = block(issued.json.screen, 'qr');
  assert(/\/hp\/card\/[0-9a-f-]{36}\?token=/.test(qr.text), `QR の中身 ${qr.text.slice(0, 80)}`);
  eq(block(issued.json.screen, 'copy').text, qr.text, 'コピーの URL');
  await press(add, { values: { customerName: '佐々木 次郎' } });
  // 一覧・さがす
  const l = block((await screen('hp.loyalty', S)).json, 'list', (b) => b.id === 'cards');
  eq(l.items.length, 2, 'カードの数');
  const card = l.items.find((x) => x.title === '山田 太郎');
  eq(card.meta, '0/3', 'スタンプの数');
  assert(card.press?.confirm?.text.includes('0/3枚 → 1/3枚'), `押す前の確かめ ${card.press?.confirm?.text}`);
  eq(block((await screen('hp.loyalty', { ...S, q: '090-1111' })).json, 'list', (b) => b.id === 'cards').items.length, 1, '電話でさがす');
  eq(block((await screen('hp.loyalty', { ...S, q: 'いない人' })).json, 'list', (b) => b.id === 'cards').items.length, 0, '見つからない');
  // 公開のカード（お客様が QR で開く）が読める
  const pub = await fetch(qr.text.replace(/^https?:\/\/[^/]+/, API).replace('/hp/card/', '/api/loyalty?cardId=').replace('?token=', '&token='));
  eq(pub.status, 200, 'お客様のカード');
  eq((await pub.json()).card.card_name, 'さくらカード', 'カード名');
  // スタンプ：3 つで達成
  const s1 = await press(card.press, { who: P.member });
  eq(s1.status, 200, `スタンプ ${s1.text.slice(0, 200)}`);
  assert(s1.json.message.includes('1/3'), `1 つめの知らせ ${s1.json.message}`);
  await press(card.press);
  const s3 = await press(card.press);
  assert(s3.json.message.includes('スタンプがたまりました') && s3.json.message.includes('コーヒー 1 杯'), `達成の知らせ ${s3.json.message}`);
  const full = block((await screen('hp.loyalty', S)).json, 'list', (b) => b.id === 'cards').items.find((x) => x.title === '山田 太郎');
  eq(full.badge.text, 'たまりました', '達成の札');
  eq(full.press.label, '特典を渡した', '達成したカードを押したとき');
  eq((await press(card.press)).status, 409, '達成したカードへのスタンプ');
  // お客さまのカードのページ（管理画面の外）：名前・数・達成。前の URL は移る。鍵が違えば見えない
  const pageOf = async (u) => { const x = await fetch(u.replace(/^https?:\/\/[^/]+/, API)); return { status: x.status, url: x.url, text: await x.text() }; };
  const mine = await pageOf(qr.text);
  assert(mine.text.includes('山田 太郎') && mine.text.includes('スタンプがたまりました') && !mine.text.includes('laruhp-manifest') && !mine.text.includes('googletagmanager'), 'お客さまのカードのページ');
  assert((await pageOf(qr.text.replace('/hp/card/', '/laruHP/loyalty/card/'))).url.includes('/hp/card/'), '前の URL から移る');
  assert((await pageOf(qr.text.replace(/token=.{5}/, 'token=xxxxx'))).text.includes('カードが見つかりません'), '鍵が違うとき');
  // 発行したあとの操作：1 つ取り消す → 押し直す → 特典を渡した（0 から・いまの内容で）→ 直す → QR の出し直し → 消す
  const row = async () => block((await screen('hp.loyalty', S)).json, 'list', (b) => b.id === 'cards').items.find((x) => x.id === card.id);
  const act = async (label, o = {}) => { const r2 = await row(); return press(label === 'press' ? r2.press : r2.actions.find((x) => x.label === label), { who: P.member, ...o }); };
  eq((await act('スタンプを 1 つ取り消す')).status, 200, '取り消し'); eq((await row()).meta, '2/3', '取り消したあと'); eq((await row()).press.label, 'スタンプ', '達成でなくなる');
  await act('press'); eq((await press(config.submit, { values: { cardName: 'さくらカード', maxStamps: 5, reward: 'ケーキ' } })).status, 200, '内容を変える'); eq((await row()).meta, '3/3', 'もう発行したカードは変わらない');
  const gave = await act('press'); eq(gave.status, 200, `特典を渡した ${gave.text.slice(0, 200)}`); eq((await row()).meta, '0/5', '0 から、いまの内容で'); assert((await pageOf(qr.text)).text.includes('ケーキ'), 'お客さまのカードも、次の特典になる');
  eq((await act('お名前・電話番号を直す', { values: { customerName: '山田 太朗', customerPhone: '090-3333-4444' } })).status, 200, '直す'); eq((await row()).title, '山田 太朗', '直したあと');
  const re = await act('QR コードを出し直す'); const qr2 = block(re.json.screen, 'qr'); assert(qr2.text !== qr.text && (await pageOf(qr2.text)).text.includes('山田 太朗') && (await pageOf(qr.text)).text.includes('カードが見つかりません'), '新しい QR だけが開ける');
  const gone = (await row()).actions.find((x) => x.label === 'カードを消す'); eq((await press(gone, { who: P.readonly })).status, 403, 'readonly は消せない'); eq((await press(gone, { who: P.other })).status, 404, 'ほかの会社は消せない');
  eq((await press(gone, { who: P.member })).status, 200, '消す'); assert(!(await row()) && (await pageOf(qr2.text)).text.includes('カードが見つかりません'), '消したあと');
  // readonly：読むだけ。ほかの会社・ほかのサイトのカードには押せない
  const ro = await screen('hp.loyalty', S, P.readonly);
  const roList = block(ro.json, 'list', (b) => b.id === 'cards');
  assert(!roList.add && roList.items.every((x) => !x.press && !x.actions?.length) && !block(ro.json, 'form', (b) => b.id === 'config').submit, 'readonly に、変える操作が出ている');
  const other = l.items.find((x) => x.title === '佐々木 次郎');
  eq((await press(other.press, { who: P.readonly })).status, 403, 'readonly のスタンプ');
  eq((await press(other.press, { who: P.other })).status, 404, 'ほかの会社のスタンプ');
  eq((await api(`/api/app/do/loyalty.stamp?site=${site.id}&id=${other.id}`, { who: P.admin, method: 'PATCH', body: {} })).status, 404, 'ほかのサイトのカードへのスタンプ');
});

await check('CRM：今月の数字・段階ごとの一覧・段階を進める（成約は確かめてから）。1 件は、問い合わせの画面で開く', async () => {
  const S = { site: site.id };
  const fresh = await mkContact({ name: 'CRM の人', email: 'crm@example.com', message: '見積もりをお願いします。' });
  const r = await screen('hp.crm', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const stats = block(r.json, 'stats').items;
  eq(stats[0].label, '今月の問い合わせ', '数字の名前');
  assert(/^\d+件$/.test(stats[0].value) && /%$/.test(stats[2].value), `数字 ${JSON.stringify(stats.map((x) => x.value))}`);
  const tabs = block(r.json, 'tabs');
  eq(tabs.key, 'stage', '切り替えの鍵');
  assert(tabs.options.map((o) => o.label.replace(/（\d+）/, '')).join('/') === '未対応/対応中/成約', `段階 ${JSON.stringify(tabs.options)}`);
  const rows = block(r.json, 'list').items;
  assert(rows.length >= 1 && rows.every((x) => x.open.screen === 'hp.contact'), '行の行き先');
  const target = rows.find((x) => x.id === fresh.id);
  assert(target, '新しい問い合わせが、未対応に出ない');
  assert(target.actions.map((a) => a.label).join('/') === '対応中にする/成約にする', `行の操作 ${target.actions.map((a) => a.label)}`);
  eq(target.actions[1].confirm.title, '成約にしますか？', '成約の確かめ');
  eq((await press(target.actions[1], { who: P.readonly })).status, 403, 'readonly は進められない');
  eq((await press(target.actions[1], { who: P.member })).status, 200, '成約にする');
  eq((await svc(`/contacts?id=eq.${target.id}&select=crm_status`))[0].crm_status, 'done', '保存');
  const won = await screen('hp.crm', { ...S, stage: 'done' });
  assert(block(won.json, 'list').items.some((x) => x.id === target.id), '成約の一覧に出ない');
  assert(!block((await screen('hp.crm', S, P.readonly)).json, 'list').items.some((x) => x.actions), 'readonly に操作が出ている');
  eq((await screen('hp.crm', S, P.other)).status, 404, 'ほかの会社');
  eq((await api(`/api/app/do/crm.move?site=${site.id}&id=${otherContact.id}&to=done`, { who: P.admin, method: 'POST', body: {} })).status, 404, 'ほかの会社の問い合わせ');
});

await check('メール：登録者（有効・解除済み・さがす・解除）・送信履歴と結果・一時停止と再開・送信は管理者だけ（確かめ付き）', async () => {
  const pub = await mk(CO, P.admin.uid, 'メールのサイト');
  const S = { site: pub.id };
  const days = (n) => new Date(Date.now() - n * 86400_000).toISOString();
  const mkSub = async (o) => (await svc('/newsletter_subscribers', { method: 'POST', body: JSON.stringify({ site_id: pub.id, ...o }) }))[0];
  const s1 = await mkSub({ email: 'aki@example.com', name: '秋山', subscribed_at: days(3) });
  await mkSub({ email: 'haru@example.com', name: null, subscribed_at: days(45) });
  await mkSub({ email: 'fuyu@example.com', name: '冬木', subscribed_at: days(200) });
  await mkSub({ email: 'gone@example.com', name: '解除の人', subscribed_at: days(100), unsubscribed_at: days(10) });
  const camp = (await svc('/newsletter_campaigns', { method: 'POST', body: JSON.stringify({ site_id: pub.id, request_id: crypto.randomUUID(), variant: 'A', subject: '12 月のお知らせ', sent_count: 40, failed_count: 10, open_count: 20, click_count: 4 }) }))[0];
  // 送信・履歴
  const r = await screen('hp.newsletter', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  eq(block(r.json, 'stats').items[0].value, '3', '有効な登録者');
  eq(block(r.json, 'stats').items[1].value, '1', '解除済み');
  const hist = block(r.json, 'list', (b) => b.id === 'campaigns').items;
  eq(hist[0].title, '12 月のお知らせ', '履歴の題');
  eq(hist[0].meta, '開封 50%', '開封率');
  assert(hist[0].sub.includes('40件に送信・失敗 10件'), `履歴の小さな文 ${hist[0].sub}`);
  const result = await screen('hp.newsletter.campaign', { ...S, id: camp.id });
  eq(result.status, 200, '送信の結果');
  assert(block(result.json, 'stats').items.map((x) => `${x.label}${x.value}`).join(' ') === '開いた人50% リンクを押した人10% 届いた割合80%', `率 ${JSON.stringify(block(result.json, 'stats').items)}`);
  eq(actionOf(r.json, 'メールを書く').open.screen, 'hp.newsletter.compose', '書く入口');
  assert(!actionOf((await screen('hp.newsletter', S, P.member)).json, 'メールを書く'), 'member に「メールを書く」が出ている');
  // 登録者
  const subs = await screen('hp.newsletter', { ...S, view: 'subs' });
  const list = block(subs.json, 'list', (b) => b.id === 'subs');
  eq(list.items.length, 3, '有効だけ');
  eq(list.filters[0].options.map((o) => o.label).join('/'), '届く人（3）/解除した人（1）/全員（4）', 'しぼり込みの数');
  eq(block((await screen('hp.newsletter', { ...S, view: 'subs', state: 'all', q: '解除' })).json, 'list', (b) => b.id === 'subs').items[0].badge.text, '解除済み', 'さがす');
  assert(!list.add, '非公開のサイトには、登録者の追加を出さない（公開の受付の口を使うため）');
  const off = list.items.find((x) => x.title === 'aki@example.com').actions[0];
  eq((await press(off, { who: P.readonly })).status, 403, 'readonly の解除');
  eq((await press(off, { who: P.member })).status, 200, '解除');
  assert((await svc(`/newsletter_subscribers?id=eq.${s1.id}&select=unsubscribed_at`))[0].unsubscribed_at, '解除の保存');
  // 書く：セグメントの数・確かめ・送信のしるし
  const c = await screen('hp.newsletter.compose', S);
  const form = block(c.json, 'form');
  eq(form.fields.find((f) => f.key === 'segment').options.map((o) => o.label).join('/'), '全員（2件）/この 30 日に登録した人（0件）/登録から 30〜90 日の人（1件）/登録から 90 日より長い人（1件）/自分だけ（送る前の確かめ）', 'セグメントの数');
  eq(form.submit.confirm.ok, '送る', '送る前の確かめ');
  assert(/[?&]rid=[0-9a-f-]{36}/.test(form.submit.path), '送信のしるしが無い');
  eq(form.fields.find((f) => f.key === 'subjectB').show_if.key, 'ab', '件名 B は、A/B のときだけ');
  assert(!block((await screen('hp.newsletter.compose', S, P.member)).json, 'form').submit, 'member に送信が出ている');
  // 古いアプリ（送る前の確かめを出せない版）には、送信を出さない。押されても送らない
  const oldApp = await api(`/api/app/screens/hp.newsletter.compose?site=${pub.id}`, { who: P.admin, client: 'app' });
  assert(!block(oldApp.json, 'form').submit && blocksOf(oldApp.json, 'note').some((b) => b.text.includes('最新の版')), '古いアプリに送信が出ている');
  eq((await api(form.submit.path, { who: P.admin, method: 'POST', client: 'app', body: { values: { segment: 'all', subject: 'x', body: 'y' } } })).status, 400, '古いアプリからの送信');
  const noSubject = await press(form.submit, { values: { segment: 'all', subject: '', body: '本文' } });
  assert(noSubject.status === 400 && noSubject.json.fields?.subject, `件名の断り ${noSubject.text.slice(0, 200)}`);
  const noB = await press(form.submit, { values: { segment: 'all', subject: 'A', ab: true, body: '本文' } });
  assert(noB.status === 400 && noB.json.fields?.subjectB, `件名 B の断り ${noB.text.slice(0, 200)}`);
  eq((await press(form.submit, { who: P.member, values: { segment: 'all', subject: 'A', body: '本文' } })).status, 403, 'member の送信');
  // 対象が 0 人のセグメント：送らずに、そう知らせて戻る
  const none = await press(form.submit, { values: { segment: 'new', subject: 'お知らせ', body: '本文' } });
  if (none.status === 200) { assert(none.json.message.includes('0件') && none.json.back === true, `0 人の知らせ ${none.text.slice(0, 200)}`); }
  else assert(none.status === 503 && /[ぁ-ん]/.test(none.json.error_description), `メールの設定が無い環境の断り ${none.text.slice(0, 200)}`);
  // 一時停止 → 書けない → 再開
  eq((await press(actionOf(r.json, '配信を一時停止する'), { who: P.member })).status, 200, '一時停止');
  const paused = await screen('hp.newsletter', S);
  const resume = blocksOf(paused.json, 'note').find((b) => b.text.includes('一時停止中'))?.action;
  assert(resume?.label === '配信を再開する' && !actionOf(paused.json, 'メールを書く'), '一時停止中の画面');
  assert(!block((await screen('hp.newsletter.compose', S)).json, 'form').submit, '一時停止中に送信が出ている');
  eq((await press(resume)).status, 200, '再開');
  assert(actionOf((await screen('hp.newsletter', S)).json, 'メールを書く'), '再開のあと');
  eq((await screen('hp.newsletter', S, P.other)).status, 404, 'ほかの会社');
  await api(`/api/app/do/site.delete?site=${pub.id}`, { who: P.admin, method: 'DELETE', body: {} });
});

await check('シーケンス：作成（初めの 2 通）→ 有効 → 顧客を登録 → 保存 → 停止 → 削除。会員管理：一覧・さがす・削除は管理者だけ', async () => {
  const S = { site: site.id };
  const r = await screen('hp.sequences', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const add = block(r.json, 'list', (b) => b.id === 'sequences').add;
  eq(add.open.params.id, 'new', '作成の入口');
  // よく使う形：問い合わせのお礼・予約した方へ・来店のお礼。何も無いところからも作れる
  eq(block(r.json, 'list', (b) => b.id === 'templates').items.map((x) => x.open.params.from).join(), 'visit,booking,contact_form', 'よく使う形');
  eq(block((await screen('hp.sequence', { ...S, id: 'new' })).json, 'form').fields.find((f) => f.key === 'steps').value.length, 1, '何も無いところから');
  const form = block((await screen('hp.sequence', { ...S, id: 'new', from: 'contact_form' })).json, 'form');
  const steps = form.fields.find((f) => f.key === 'steps');
  eq(steps.value.length, 2, '初めのメール 2 通');
  eq([steps.value[1].delay, steps.value[1].unit].join(), '3,day', '2 通目の間隔');
  const noName = await press(form.submit, { values: { name: '', trigger: 'manual', steps: steps.value } });
  assert(noName.status === 400 && noName.json.fields?.name, `名前の断り ${noName.text.slice(0, 200)}`);
  const badStep = await press(form.submit, { values: { name: 'x', trigger: 'manual', steps: [{ delay: 0, subject: '', body: 'b' }] } });
  assert(badStep.status === 400 && /1 通目の件名/.test(badStep.json.fields?.steps ?? ''), `件名の断り ${badStep.text.slice(0, 200)}`);
  // 1 通目に時間が入っていても、即時にする
  const made = await press(form.submit, { who: P.member, values: { name: '問い合わせフォロー', trigger: 'manual', steps: [{ delay: 5, subject: 'ありがとうございます', body: '{{name}}様' }, { delay: 48, subject: 'その後いかがですか', body: '本文' }] } });
  eq(made.status, 200, `作成 ${made.text.slice(0, 200)}`);
  const id = made.json.open.params.id;
  const row = (await svc(`/hp_sequences?id=eq.${id}&select=name,trigger,steps,active`))[0];
  eq(row.steps[0].delay, 0, '1 通目は即時'); eq(row.steps[1].delay, 48, '2 通目'); eq(row.active, false, '作ったときは停止中');
  // 有効にする → 顧客を登録
  const d = await screen('hp.sequence', { ...S, id });
  assert(blocksOf(d.json, 'note').some((b) => b.text.startsWith('「動かす」を押すと')) && !actionOf(d.json, 'お客さまを選んで送る'), '停止中の画面');
  eq((await press(actionOf(d.json, '動かす'))).status, 200, '有効にする');
  const on = await screen('hp.sequence', { ...S, id });
  const enroll = actionOf(on.json, 'お客さまを選んで送る');
  assert(enroll?.input?.[0]?.options?.some((o) => o.value === c1.id), '登録できる顧客に、問い合わせの人が出ない');
  eq((await press(enroll, { values: { contact: c1.id } })).status, 200, '登録');
  const twice = await press(enroll, { values: { contact: c1.id } });
  assert(twice.status === 400 && twice.json.fields?.contact === 'この方には、もう送り始めています。', `2 度目の登録 ${twice.text.slice(0, 200)}`);
  eq((await press(enroll, { values: { contact: otherContact.id } })).status, 400, 'ほかの会社の問い合わせの人');
  const listed = block((await screen('hp.sequences', S)).json, 'list', (b) => b.id === 'sequences').items[0];
  assert(listed.badge.text === '動いています' && listed.sub.includes('自分で選んだ人に送る') && listed.sub.includes('すぐ → 2日後') && listed.sub.includes('送っている途中 1人'), `一覧の行 ${JSON.stringify(listed)}`);
  // 保存・停止・削除
  const ef = block(on.json, 'form');
  eq((await press(ef.submit, { values: { name: '問い合わせフォロー（改）', trigger: 'contact_form', steps: [{ delay: 0, subject: '件名', body: '本文' }] } })).status, 200, '保存');
  eq((await svc(`/hp_sequences?id=eq.${id}&select=name,trigger`))[0].trigger, 'contact_form', '保存した開始トリガー');
  eq((await press(actionOf(on.json, '止める'), { who: P.readonly })).status, 403, 'readonly の停止');
  eq((await press(actionOf(on.json, '止める'))).status, 200, '停止');
  assert(!block((await screen('hp.sequence', { ...S, id }, P.readonly)).json, 'form').submit, 'readonly に保存が出ている');
  eq((await screen('hp.sequence', { ...S, id }, P.other)).status, 404, 'ほかの会社');
  eq((await press(actionOf(on.json, '削除'))).status, 200, '削除');
  eq((await screen('hp.sequence', { ...S, id })).status, 404, '消したシーケンス');

  // 会員管理
  const mkMember = async (o) => (await svc('/hp_members', { method: 'POST', body: JSON.stringify({ site_id: site.id, password_hash: 'x', ...o }) }))[0];
  const m1 = await mkMember({ email: 'kaiin1@example.com', name: '会員 一郎', plan: 'paid' });
  await mkMember({ email: 'kaiin2@example.com', name: null });
  const ms = await screen('hp.members', S);
  eq(ms.status, 200, `会員 ${ms.text.slice(0, 200)}`);
  eq(block(ms.json, 'stats').items.map((x) => x.value).join('/'), '2/1', '会員数・有料会員');
  const mrow = block(ms.json, 'list').items.find((x) => x.title === 'kaiin1@example.com');
  eq(mrow.badge.text, '有料', '札');
  eq(block((await screen('hp.members', { ...S, q: 'kaiin2' })).json, 'list').items.length, 1, 'さがす');
  assert(!block((await screen('hp.members', S, P.member)).json, 'list').items[0].actions, 'member に削除が出ている');
  eq((await press(mrow.actions[0], { who: P.member })).status, 403, 'member の削除');
  eq((await press(mrow.actions[0])).status, 200, '削除');
  eq((await svc(`/hp_members?id=eq.${m1.id}&select=id`)).length, 0, '消えていない');
  eq((await screen('hp.members', S, P.other)).status, 404, 'ほかの会社');
});

await check('ポップアップ：作成（入力の確かめ）→ 編集 → 無効化と有効化 → 削除。保存先は、サイトの設定の popups だけ', async () => {
  const S = { site: second.id };
  const stored = async () => (await svc(`/sites?id=eq.${second.id}&select=settings_json`))[0].settings_json;
  const before = await stored();
  const r = await screen('hp.popups', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const add = block(r.json, 'list').add;
  eq(add.open.params.id, 'new', '作成の入口');
  const form = block((await screen('hp.popup', { ...S, id: 'new' })).json, 'form');
  eq(form.fields.find((f) => f.key === 'title').value, '', '見本の文を入れておかない');
  eq(form.fields.find((f) => f.key === 'buttonUrl__to').type, 'select', '行き先は選ぶ');
  eq(form.fields.find((f) => f.key === 'timerValue').show_if.in[0], 'timer', '秒は、タイマーのときだけ');
  const base = { title: '年末のご相談会', body: '12/28 まで受付中です。', buttonText: '予約する', buttonUrl: '#contact', trigger: 'scroll', scrollValue: 60, timerValue: 10, maxShows: 3, hideForDays: 7, bgColor: '#0c1a3a', textColor: '#ffffff' };
  const fieldOf = async (v) => Object.keys((await press(form.submit, { values: { ...base, ...v } })).json?.fields ?? {})[0];
  eq(await fieldOf({ title: ' ' }), 'title', 'タイトルなし');
  eq(await fieldOf({ scrollValue: 0 }), 'scrollValue', 'スクロール率 0');
  eq(await fieldOf({ trigger: 'timer', timerValue: 500 }), 'timerValue', '秒が大きすぎる');
  eq(await fieldOf({ buttonUrl: 'javascript:alert(1)' }), 'buttonUrl', '危ないリンク先');
  eq(await fieldOf({ bgColor: 'red' }), 'bgColor', '色の形');
  eq((await press(form.submit, { who: P.readonly, values: base })).status, 403, 'readonly の作成');
  const made = await press(form.submit, { who: P.member, values: base });
  eq(made.status, 200, `作成 ${made.text.slice(0, 200)}`);
  eq(made.json.back, true, '作成のあとは一覧へ戻る');
  const after = await stored();
  eq(after.popups.length, 1, 'ポップアップの数');
  const p = after.popups[0];
  assert(p.enabled === true && p.trigger === 'scroll' && p.triggerValue === 60 && p.maxShows === 3 && p.title === '年末のご相談会', `保存した中身 ${JSON.stringify(p)}`);
  eq(JSON.stringify({ ...after, popups: undefined }), JSON.stringify({ ...before, popups: undefined }), 'ほかの設定が変わっている');
  // 編集（トリガーを離脱に。値は 0）
  const ef = block((await screen('hp.popup', { ...S, id: p.id })).json, 'form');
  eq((await press(ef.submit, { values: { ...base, title: '年末のご相談会（延長）', trigger: 'exit' } })).status, 200, '編集');
  const edited = (await stored()).popups[0];
  assert(edited.id === p.id && edited.createdAt === p.createdAt && edited.trigger === 'exit' && edited.triggerValue === 0 && edited.title.endsWith('（延長）'), `編集した中身 ${JSON.stringify(edited)}`);
  // 無効化 → 有効化 → 削除
  const row = block((await screen('hp.popups', S)).json, 'list').items[0];
  eq(row.badge.text, '出しています', '札');
  eq(row.sub, 'ページを離れようとしたら出す（パソコンだけ）', '小さな文');
  eq((await press(row.actions[0])).status, 200, '無効化');
  eq((await stored()).popups[0].enabled, false, '無効の保存');
  const off = block((await screen('hp.popups', S)).json, 'list').items[0];
  eq(off.actions[0].label, '出す', '止めているときの操作');
  eq((await press(off.actions[0])).status, 200, '有効化');
  assert(!block((await screen('hp.popups', S, P.readonly)).json, 'list').add, 'readonly に作成が出ている');
  eq((await screen('hp.popups', S, P.other)).status, 404, 'ほかの会社');
  eq((await press(off.actions[1])).status, 200, '削除');
  eq((await stored()).popups.length, 0, '消えていない');
});

await check('ヒートマップ（クリックの点・スクロール到達率）・カレンダー（公開日の予約）・会話ログ・多言語翻訳（プランで出し分け）', async () => {
  const S = { site: site.id };
  // ヒートマップ
  const empty = await screen('hp.heatmap', S);
  eq(empty.status, 200, `状態 ${empty.text.slice(0, 200)}`);
  assert(blocksOf(empty.json, 'note').some((b) => b.title === 'まだ記録がありません'), '空の知らせ');
  const sid = () => crypto.randomUUID();
  const ev = (o) => svc('/heatmap_events', { method: 'POST', body: JSON.stringify({ site_id: site.id, path: '/', viewport_w: 400, viewport_h: 800, ...o }) });
  await ev({ event_type: 'click', x: 200, y: 400, session_id: sid() });
  await ev({ event_type: 'click', x: 100, y: 80, session_id: sid() });
  await ev({ event_type: 'click', x: 900, y: 300, viewport_w: 1200, session_id: sid() });
  for (const depth of [100, 60, 20, 10]) await ev({ event_type: 'scroll', scroll_depth: depth, session_id: sid() });
  const click = await screen('hp.heatmap', S);
  const heat = block(click.json, 'heat');
  eq(heat.points.length, 3, 'クリックの点');
  assert(heat.points.some((p) => p[0] === 50 && p[1] === 50), `点の位置（割合） ${JSON.stringify(heat.points)}`);
  eq(block((await screen('hp.heatmap', { ...S, device: 'desktop' })).json, 'heat').points.length, 1, 'PC だけ');
  const scroll = await screen('hp.heatmap', { ...S, type: 'scroll' });
  const chart = block(scroll.json, 'chart');
  eq(chart.labels.join('/'), '最初/25%/50%/75%/最後', '深さ');
  eq(chart.series[0].values.join('/'), '100/50/50/25/25', '到達率');
  assert(blocksOf(scroll.json, 'note').some((b) => b.text.startsWith('ページの半分まで読んだ人は 50%')), '読まれ方の知らせ');
  eq((await screen('hp.heatmap', S, P.other)).status, 404, 'ほかの会社');

  // カレンダー：下書きに公開日を設定（管理者）→ その日の 9 時（日本）→ 予約をやめる
  const draft = await press(block((await screen('hp.post', { ...S, id: 'new' })).json, 'form').submit, { values: { title: '年始の営業について', category: 'お知らせ', content: '本文' } });
  eq(draft.status, 200, `下書き ${draft.text.slice(0, 200)}`);
  const postId = draft.json.open.params.id;
  const cal = await screen('hp.calendar', S);
  eq(cal.status, 200, `カレンダー ${cal.text.slice(0, 200)}`);
  const d0 = block(cal.json, 'list', (b) => b.id === 'drafts').items.find((x) => x.id === postId);
  assert(d0?.actions?.[0]?.label === '公開する日を決める', `下書きの操作 ${JSON.stringify(d0?.actions)}`);
  assert(!block((await screen('hp.calendar', S, P.member)).json, 'list', (b) => b.id === 'drafts').items.find((x) => x.id === postId).actions, 'member に予約が出ている');
  const far = new Date(Date.now() + 40 * 86400_000).toISOString().slice(0, 10);
  eq((await press(d0.actions[0], { who: P.member, values: { date: far } })).status, 403, 'member の予約');
  const past = await press(d0.actions[0], { values: { date: '2020-01-01' } });
  assert(past.status === 400 && past.json.fields?.date, `過去の日 ${past.text.slice(0, 200)}`);
  eq((await press(d0.actions[0], { values: { date: far } })).status, 200, '予約');
  eq((await svc(`/news_posts?id=eq.${postId}&select=scheduled_at,published`))[0].scheduled_at.slice(0, 19), `${far}T00:00:00`, 'その日の 9 時（日本）＝0 時（UTC）');
  const planned = await screen('hp.calendar', { ...S, month: far.slice(0, 7), date: far });
  const cell = block(planned.json, 'calendar').days.find((x) => x.date === far);
  assert(cell?.count === 1 && cell.label === '予約', `カレンダーの印 ${JSON.stringify(cell)}`);
  const dayRow = block(planned.json, 'list', (b) => b.id === 'day').items[0];
  eq(dayRow.badge.text, '予約', 'その日の一覧');
  eq(block((await screen('hp.blog', S)).json, 'list').items.find((x) => x.id === postId).badge.text, '予約', 'ブログの一覧の札');
  eq((await press(dayRow.actions.find((a) => a.label === '予約をやめる'))).status, 200, '予約をやめる');
  eq((await svc(`/news_posts?id=eq.${postId}&select=scheduled_at`))[0].scheduled_at, null, '予約が残っている');

  // 会話ログ
  const conv = (await svc('/larubot_conversations', { method: 'POST', body: JSON.stringify({ site_id: site.id, session_id: 's1', summary: '駐車場の質問', messages: [{ role: 'user', content: '駐車場はありますか？' }, { role: 'assistant', content: '店の裏に 3 台分ございます。' }, { role: 'user', content: 'ありがとう' }] }) }))[0];
  await svc('/larubot_conversations', { method: 'POST', body: JSON.stringify({ site_id: otherSite.id, messages: [{ role: 'user', content: '別の会社の会話' }] }) });
  const logs = await screen('hp.chatlogs', S);
  eq(logs.status, 200, `会話ログ ${logs.text.slice(0, 200)}`);
  eq(block(logs.json, 'stats').items.map((x) => x.value).join('/'), '1件/2回/2件', '数字');
  const lrow = block(logs.json, 'list', (b) => b.id === 'conversations').items[0];
  eq(lrow.title, '駐車場はありますか？', '会話の題');
  assert(!JSON.stringify(logs.json).includes('別の会社'), 'ほかの会社の会話が出ている');
  const one = await screen('hp.chatlog', { ...S, id: conv.id });
  eq(block(one.json, 'talk').messages.map((m) => m.who).join('/'), 'them/ai/them', '会話の向き');
  assert(actionOf(logs.json, 'よくある質問と困りごとを、AI でまとめる') && !actionOf((await screen('hp.chatlogs', S, P.readonly)).json, 'よくある質問と困りごとを、AI でまとめる'), 'AI分析は、書ける人だけ');
  eq((await screen('hp.chatlog', { ...S, id: conv.id }, P.other)).status, 404, 'ほかの会社');

  // 多言語翻訳：使えるプランには実行を出す。無料の会社には、プランへの入口
  const tr = await screen('hp.translate', S);
  eq(tr.status, 200, `翻訳 ${tr.text.slice(0, 200)}`);
  const locales = block(tr.json, 'list').items;
  eq(locales.map((x) => x.title).join('/'), '英語/中国語/韓国語', '言語');
  eq(locales[0].press.label, 'AI で訳す', '実行（行を押す）');
  assert(!block((await screen('hp.translate', S, P.readonly)).json, 'list').items[0].press, 'readonly に実行が出ている');
  const free = await screen('hp.translate', { site: otherSite.id }, P.other);
  assert(!block(free.json, 'list').items[0].press && actionsIn(free.json).some((a) => a.open?.plans === 'hp'), '無料の会社の画面');
});

await check('設定（週次レポート・Google のお店の ID・Instagram）・サイト診断・データの書き出し（本人のメールへ。ほかの会社のサイトは選べない）', async () => {
  const S = { site: site.id };
  const me = async () => (await svc(`/profiles?id=eq.${subFor(P.admin.uid)}&select=digest_enabled,gmb_place_id`))[0];
  const r = await screen('hp.settings', S);
  eq(r.status, 200, `状態 ${r.text.slice(0, 200)}`);
  const digest = block(r.json, 'form', (b) => b.id === 'digest');
  eq(digest.fields[0].label, 'メールで受け取る', '週次レポートの項目');
  eq((await press(digest.submit, { values: { enabled: false } })).status, 200, '週次レポートを止める');
  eq((await me()).digest_enabled, false, '保存');
  eq(block((await screen('hp.settings', S)).json, 'form', (b) => b.id === 'digest').fields[0].value, false, '読み直した値');
  await press(digest.submit, { values: { enabled: true } });
  const rows = block(r.json, 'list', (b) => b.id === 'integrations').items;
  eq(rows.map((x) => x.open.screen).join('/'), 'hp.settings.instagram/hp.settings.gmb/hp.gsc', '外部連携の行き先');
  // Google のお店：名前でさがして選ぶ（手元では Google につながないので、さがせない知らせが出る。選んだお店の保存と、やめる所を見る）
  const gmb = await screen('hp.settings.gmb', S);
  const gf = block(gmb.json, 'form');
  assert(gf.fields[0].key === 'q' && gf.fields[0].value.includes(site.name), `さがす言葉の初め ${JSON.stringify(gf.fields)}`);
  const short = await press(gf.submit, { values: { q: 'x' } });
  assert(short.status === 400 && short.json.fields?.q, `短い言葉の断り ${short.text.slice(0, 200)}`);
  assert((await press(gf.submit, { values: { q: 'さくら珈琲店' } })).status >= 400, 'つながらないときの知らせ');
  eq((await api(`/api/app/do/settings.gmb?site=${site.id}&place=ChIJ%20abc!`, { who: P.admin, method: 'PATCH', body: {} })).status, 400, '形の違う ID');
  eq((await api(`/api/app/do/settings.gmb?site=${site.id}&place=ChIJtest_123-abc`, { who: P.admin, method: 'PATCH', body: {} })).status, 200, '選んだお店を保存');
  eq((await me()).gmb_place_id, 'ChIJtest_123-abc', '保存した ID');
  const withId = await screen('hp.settings.gmb', S);
  eq(withId.status, 200, '選んだあとの画面（口コミが読めなくても、画面は出る）');
  const stop = actionOf((await screen('hp.settings.gmb', { ...S, change: '1' })).json, '口コミを出すのをやめる');
  eq((await press(stop)).status, 200, 'やめる');
  eq((await me()).gmb_place_id, null, '消えていない');
  // Instagram：つないでいない会社には、連携のまとまり（値は secret）
  const ig = await screen('hp.settings.instagram', S);
  eq(ig.status, 200, `Instagram ${ig.text.slice(0, 200)}`);
  eq(block(ig.json, 'form').fields[0].type, 'secret', 'トークンの項目');
  assert(!block((await screen('hp.settings.instagram', S, P.readonly)).json, 'form'), 'readonly に連携が出ている');
  // サイト診断：非公開のサイトでは、速さを測る入口を出さない
  const audit = await screen('hp.audit', S);
  eq(audit.status, 200, `サイト診断 ${audit.text.slice(0, 200)}`);
  assert(!actionOf(audit.json, '表示の速さを測る') && actionOf(audit.json, 'AI のサイト診断'), '非公開のサイトの入口');
  eq((await screen('hp.audit', S, P.other)).status, 404, 'ほかの会社');
  // 書き出し：送り先は本人。この環境にはメールの送り手が無いので、送る所で断られる（ファイルは作られない）
  const ex = await screen('hp.export', S);
  eq(ex.status, 200, `書き出し ${ex.text.slice(0, 200)}`);
  eq(block(ex.json, 'kv').rows[0].value, `u${P.admin.uid}@example.com`, '送り先');
  const ef = block(ex.json, 'form');
  assert(ef.submit.confirm.text.includes(`u${P.admin.uid}@example.com`), '送る前の確かめに、送り先が出ない');
  const noKind = await press(ef.submit, { values: { kind: 'all-the-things', site: site.id } });
  assert(noKind.status === 400 && noKind.json.fields?.kind, `種類の断り ${noKind.text.slice(0, 200)}`);
  const foreign = await press(ef.submit, { values: { kind: 'contacts', site: otherSite.id } });
  assert(foreign.status === 400 && foreign.json.fields?.site, `ほかの会社のサイト ${foreign.text.slice(0, 200)}`);
  const send = await press(ef.submit, { values: { kind: 'contacts', site: site.id } });
  assert(send.status === 200 ? send.json.back === true : send.status === 503 && /[ぁ-ん]/.test(send.json.error_description), `送信の答え ${send.status} ${send.text.slice(0, 200)}`);
});

await check('サイトの複製・削除（管理者）', async () => {
  // 入口は、HP の一覧・「サイトの設定」・「ほかのサービス」の 3 か所
  for (const name of ['hp.home', 'hp.site', 'hp.settings']) assert((await screen(name, { site: second.id })).json.blocks.some((b) => b.type === 'list' && b.items.some((x) => x.open?.screen === 'hp.site.manage')), `${name} からの入口`);
  const r = await screen('hp.site.manage', { site: second.id });
  const dup = actionOf(r.json, 'このサイトを複製する');
  const made = await press(dup);
  eq(made.status, 200, `複製 ${made.text.slice(0, 200)}`);
  const copyId = made.json.open?.params?.site;
  assert(copyId && copyId !== second.id, '複製したサイトの行き先が無い');
  const del = actionOf((await screen('hp.site.manage', { site: copyId })).json, 'このサイトを削除する');
  eq((await press(del, { who: P.member })).status, 403, 'member の削除');
  const gone = await press(del);
  eq(gone.status, 200, `削除 ${gone.text.slice(0, 200)}`);
  eq(gone.json.open.screen, 'hp.home', '削除のあとの行き先');
  eq((await svc(`/sites?id=eq.${copyId}&select=id`)).length, 0, '消えていない');
  // 問い合わせの届いたサイト：「削除」と打ってから。問い合わせも一緒に消える
  const again = (await press(actionOf((await screen('hp.site.manage', { site: second.id })).json, 'このサイトを複製する'))).json.open.params.site;
  await svc('/contacts', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ site_id: again, name: '消す確かめ', email: 'gone@example.com', message: 'x', type: 'contact' }) });
  const typed = actionOf((await screen('hp.site.manage', { site: again })).json, 'このサイトを削除する');
  eq(typed.input?.[0]?.key, 'word', '打ってから');
  eq((await press(typed, { values: { word: 'はい' } })).status, 400, '違う言葉');
  eq((await svc(`/sites?id=eq.${again}&select=id`)).length, 1, 'まだ残っている');
  const done = await press(typed, { values: { word: '削除' } }); eq(done.status, 200, `削除 ${done.text.slice(0, 200)}`);
  eq((await svc(`/sites?id=eq.${again}&select=id`)).length, 0, 'サイトが消えた'); eq((await svc(`/contacts?site_id=eq.${again}&select=id`)).length, 0, '問い合わせも消えた');
});

await check('ページとデザイン（2026-12-17）：ページを足す・節を足して直す（繰り返しの項目）・並べ替え・消す・デザイン（見本）。閲覧のみは直せない・ほかの会社のサイトは開けない', async () => {
  const sc = (await screen('hp.edit', { site: second.id })).json;
  const pages = block(sc, 'list', (b) => b.id === 'pages');
  assert(pages?.items?.length >= 1, `ページの一覧 ${JSON.stringify(sc).slice(0, 200)}`);
  const added = await press(pages.add, { values: { name: 'メニュー', path: `menu-${RUN}` } });
  eq(added.status, 200, `ページを足す ${added.text.slice(0, 200)}`);
  const sc2 = (await screen('hp.edit', { site: second.id })).json;
  const menu = block(sc2, 'list', (b) => b.id === 'pages').items.find((r) => r.title === 'メニュー');
  assert(menu, '足したページが無い');
  const pg = (await screen('hp.edit.page', menu.open.params)).json;
  const blocksList = block(pg, 'list', (b) => b.id === 'blocks');
  const addFaq = await press(blocksList.add, { values: { type: 'faq' } });
  eq(addFaq.status, 200, `節を足す ${addFaq.text.slice(0, 200)}`);
  eq(addFaq.json.open?.screen, 'hp.edit.block', '足した節の画面へ');
  const bl = (await screen('hp.edit.block', addFaq.json.open.params)).json;
  const form = block(bl, 'form');
  const saved = await press(form.submit, { values: { heading: 'よくある質問', items: [{ q: '駐車場は？', a: '2 台あります' }] } });
  eq(saved.status, 200, `節の保存 ${saved.text.slice(0, 200)}`);
  const row = (await svc(`/sites?id=eq.${second.id}&select=blocks_json`))[0].blocks_json;
  const menuPage = row.pages.find((p) => p.name === 'メニュー');
  eq(JSON.stringify(menuPage.blocks.map((b) => b.type)), JSON.stringify(['heading', 'faq']), '節の並び');
  eq(JSON.stringify(menuPage.blocks[1].data.items.map((x) => [x.q, x.a])), JSON.stringify([['駐車場は？', '2 台あります']]), '繰り返しの項目');
  // 閲覧のみ：画面は読むだけ・保存は 403
  eq((await press(form.submit, { who: P.readonly, values: { heading: 'x' } })).status, 403, '閲覧のみの保存');
  // 上へ・消す
  const bl2 = (await screen('hp.edit.block', addFaq.json.open.params)).json;
  eq((await press(actionOf(bl2, '上へ'))).status, 200, '上へ');
  const order = (await svc(`/sites?id=eq.${second.id}&select=blocks_json`))[0].blocks_json.pages.find((p) => p.name === 'メニュー').blocks.map((b) => b.type);
  eq(JSON.stringify(order), JSON.stringify(['faq', 'heading']), '上へのあとの並び');
  eq((await press(actionOf((await screen('hp.edit.block', addFaq.json.open.params)).json, 'この節を消す'))).status, 200, '節を消す');
  // デザイン（見本）
  const ds = (await screen('hp.edit.design', { site: second.id })).json;
  const dz = await press(block(ds, 'form').submit, { values: { preset: 'calm' } });
  eq(dz.status, 200, `デザインの保存 ${dz.text.slice(0, 200)}`);
  eq((await svc(`/sites?id=eq.${second.id}&select=settings_json`))[0].settings_json.designPreset, 'calm', '見本の保存');
  // ページを消す・ほかの会社のサイト
  eq((await press(actionOf((await screen('hp.edit.page', menu.open.params)).json, 'このページを消す'))).status, 200, 'ページを消す');
  eq((await screen('hp.edit', { site: otherSite.id })).status, 404, 'ほかの会社のサイト');
});

await check('AI で文章をまとめて作る（2026-12-23）：例文の場所 → 書いたことだけで文章に → 直してサイトに入れる → 残った例文を外す', async () => {
  const ex = (t) => `【例】${t}`;
  const blocks = [
    { id: 'b-hero', type: 'hero', data: { heading: 'みなと整骨院', subheading: '横浜市中区', ctaText: 'ご予約フォームへ', ctaLink: '#booking', bgImage: '/studio/references/clinic-v1.webp', bgImageAlt: 'サンプル写真。公開前にご自身の写真へ差し替えてください。' } },
    { id: 'b-h', type: 'heading', data: { text: 'こんなお悩みありませんか？' } },
    { id: 'b-3', type: 'three-col', data: { col1Title: ex('肩・首のこり'), col1Text: ex('同じ姿勢が続く方に。'), col2Title: ex('腰の重さ'), col2Text: ex('立ち仕事の方に。'), col3Title: ex('姿勢のくせ'), col3Text: ex('見直したい方に。') } },
    { id: 'b-s', type: 'services', data: { heading: '対応内容', columns: '3', items: [{ title: ex('全身'), description: ex('内容を書きます'), price: '' }, { title: ex('初回'), description: ex('流れを書きます'), price: '' }] } },
    { id: 'b-t', type: 'tabs', data: { heading: 'ご相談からの流れ', items: [{ label: '1. ご相談', body: ex('お知らせください。') }, { label: '2. ご案内', body: ex('ご説明します。') }] } },
    { id: 'b-o', type: 'hours', data: { heading: '営業時間', schedule: ['月', '火', '水', '木', '金', '土', '日'].map((day) => ({ day, hours: '', closed: false })), note: ex('定休日を書きます') } },
    { id: 'b-m', type: 'map', data: { heading: 'アクセス', embedUrl: '', height: 400 } },
    { id: 'b-b', type: 'booking', data: { heading: 'ご予約のご相談', mode: 'simple', timeSlots: ['10:00'], buttonText: '希望日時を送る' } },
    { id: 'b-c', type: 'contact', data: { heading: 'お問い合わせ', fields: ['name', 'email', 'message'], buttonText: '送信する' } },
  ];
  const row = await mk(CO, P.admin.uid, 'みなと整骨院', { v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks }] });
  const home = await screen('hp.home', { site: row.id });
  const steps = block(home.json, 'steps');
  eq(steps.items[1].done, false, '例文が残っている');
  eq(steps.items[1].action.open.screen, 'hp.fill', '行き先');
  const sc = await screen('hp.fill', { site: row.id });
  await fetch('http://127.0.0.1:9840/__test', { method: 'POST', body: '{}' }).catch(() => undefined);   // 偽物の AI：前の確かめの「断る」などを戻す
  const form = block(sc.json, 'form', (b) => b.id === 'answers');
  eq(form.fields.length, 6, '欄の数');
  eq(form.submit.ai, true, 'AI の印');
  const none = await press(form.submit, { values: { services: '' } });
  eq(none.status, 400, '何も書いていない');
  assert(none.json.fields?.services, '欄の下の文');
  eq((await press(form.submit, { who: P.readonly, values: { services: 'x' } })).status, 403, '閲覧のみ');
  const r = await press(form.submit, { values: { services: '肩・首の施術 40分 4,500円、腰の施術 60分 6,500円', strength: 'はじめから終わりまで同じ人が担当します', hours: '平日は10時から19時、土曜は17時まで。日曜と祝日は休み', place: '横浜市中区本町1-2-3。電話は 045-123-4567' } });
  if (/AIの準備ができていません/.test(r.text)) { console.log('    （AI の鍵が無いので、文章を作る所は確かめていません。LARUHP_V2_FAKE_ANTHROPIC=1 で通せます）'); } else {
    eq(r.status, 200, `作る ${r.text.slice(0, 300)}`);
    const out = block(r.json.screen, 'form', (b) => b.id === 'fill');
    const before = (await svc(`/sites?id=eq.${row.id}&select=blocks_json`))[0];
    assert(JSON.stringify(before).includes('【例】肩・首のこり'), '作っただけでは、サイトは変わらない');
    const values = Object.fromEntries(out.fields.map((f) => [f.key, f.type === 'group' ? Object.fromEntries(f.fields.map((x) => [x.key, x.value])) : f.value]));
    const put = await press(out.submit, { values });
    eq(put.status, 200, `入れる ${put.text.slice(0, 300)}`);
    const after = (await svc(`/sites?id=eq.${row.id}&select=blocks_json,settings_json`))[0];
    const list = after.blocks_json.pages[0].blocks;
    same(list.find((b) => b.type === 'services').data.items.map((x) => [x.title, x.price]), [['肩・首の施術', '4,500円'], ['腰の施術', '6,500円']], 'サービス');
    same(after.settings_json.businessInfo.openingHours, ['Mo-Fr 10:00-19:00', 'Sa 10:00-17:00'], '検索に出す営業時間');
    assert(JSON.stringify(list).includes('ご相談からの流れ') && JSON.stringify(list).includes('【例】'), '書いていない所は、例文のまま');
    const again = await press(out.submit, { values });
    eq(again.status, 409, '読んだときから変わったサイトには入れない');
  }
  const pub = await screen('hp.publish', { site: row.id });
  const cut = actionOf(pub.json, '使わない所を外す');
  assert(cut?.confirm, '外す前に確かめる');
  const gone = await press(cut);
  eq(gone.status, 200, `外す ${gone.text.slice(0, 300)}`);
  const last = (await svc(`/sites?id=eq.${row.id}&select=blocks_json`))[0];
  assert(!JSON.stringify(last).includes('【例】'), '例文が残っている');
  assert(!actionOf((await screen('hp.publish', { site: row.id })).json, '使わない所を外す'), '例文が無ければ出さない');
  await svc(`/sites?id=eq.${row.id}`, { method: 'DELETE' });
});

await check('A/Bテスト（2026-12-17）：B 案を作る → 見た数と問い合わせ（見せた案つき）で結果と判断 → B 案に決める（A 案を消し、B 案をふつうの節に）', async () => {
  const abSite = await mk(CO, P.admin.uid, 'A/B の見本の店', [{ id: 'h-a', type: 'hero', data: { heading: 'A の見出し' } }, { id: 'c-1', type: 'contact', data: { heading: 'お問い合わせ' } }]);
  await svc(`/sites?id=eq.${abSite.id}`, { method: 'PATCH', body: JSON.stringify({ published: true }) });
  // 何も無いとき：作り方
  const none = (await screen('hp.abtest', { site: abSite.id })).json;
  assert(/まだ B 案がありません/.test(block(none, 'note')?.text ?? ''), `作り方の案内 ${JSON.stringify(none).slice(0, 200)}`);
  // ページとデザイン：最初の画面の B 案を作る
  const page = block((await screen('hp.edit', { site: abSite.id })).json, 'list', (b) => b.id === 'pages').items[0];
  const heroRow = block((await screen('hp.edit.page', page.open.params)).json, 'list', (b) => b.id === 'blocks').items.find((r) => r.id === 'h-a');
  const heroScreen = (await screen('hp.edit.block', heroRow.open.params)).json;
  const made = await press(actionOf(heroScreen, 'B 案を作る（A/Bテスト）'));
  eq(made.status, 200, `B 案を作る ${made.text.slice(0, 200)}`);
  const bScreen = (await screen('hp.edit.block', made.json.open.params)).json;
  eq(bScreen.title, '最初の画面（B 案）', 'B 案の画面');
  eq((await press(block(bScreen, 'form').submit, { values: { heading: 'B の見出し' } })).status, 200, 'B 案の保存');
  // 見た数（公開のページが数える分）と、見せた案つきの問い合わせ
  await svc(`/sites?id=eq.${abSite.id}`, { method: 'PATCH', body: JSON.stringify({ settings_json: { abStats: { a: 1000, b: 1000 } } }) });
  for (const [v, n] of [['a', 4], ['b', 8]]) {
    for (let i = 0; i < n; i++) {
      const r = await fetch(`${API}/api/contact`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.${v === 'a' ? 1 : 2}.${i}` }, body: JSON.stringify({ siteId: abSite.id, name: `訪問者 ${v}${i}`, email: `v${v}${i}@example.com`, message: '相談したいです', abVariant: v }) });
      assert(r.ok, `問い合わせ ${r.status} ${(await r.text()).slice(0, 120)}`);
    }
  }
  const tagged = await svc(`/contacts?site_id=eq.${abSite.id}&select=extra_fields`);
  eq(tagged.filter((c) => c.extra_fields?.ab_variant === 'b').length, 8, '見せた案（B）の印');
  const sc = (await screen('hp.abtest', { site: abSite.id })).json;
  eq(JSON.stringify(block(sc, 'stats').items.map((i) => i.value)), JSON.stringify(['1,000', '1,000', '4（0.4%）', '8（0.8%）']), '結果');
  assert(/偶然の範囲/.test(block(sc, 'note')?.text ?? ''), `判断（差が小さい） ${block(sc, 'note')?.text}`);
  // B 案に決める
  const decide = actionOf(sc, 'B 案に決める');
  eq((await press(decide, { who: P.readonly })).status, 403, '閲覧のみは決められない');
  eq((await press(decide)).status, 200, 'B 案に決める');
  const after = (await svc(`/sites?id=eq.${abSite.id}&select=blocks_json,settings_json`))[0];
  const blocks = after.blocks_json.pages[0].blocks;
  eq(JSON.stringify(blocks.map((b) => [b.type, b.data.heading, b.data.abVariant ?? null])), JSON.stringify([['hero', 'B の見出し', null], ['contact', 'お問い合わせ', null]]), '残った節');
  eq(after.settings_json.abWinner, 'b', '決めた案');
});

await check('代理店（2026-12-17）：エージェンシーのプランの会社だけ。クライアントの一覧・情報（member も）・ブランド（admin だけ）・閲覧のみは読むだけ・ほかの会社は見えない', async () => {
  // エージェンシーでない間は、案内（隠さない）。メニューの行はプランの印
  const locked = (await screen('hp.agency')).json;
  assert(/エージェンシープランの機能です/.test(block(locked, 'note')?.title ?? ''), `案内 ${JSON.stringify(locked).slice(0, 200)}`);
  const home = (await screen('hp.home', { site: site.id })).json;
  const row = block(home, 'list', (b) => b.id === 'menu-agency')?.items?.[0];
  eq(row?.sub, 'エージェンシープランで使えます', 'メニューの行');
  await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'agency' }) });
  try {
    const sc = (await screen('hp.agency')).json;
    const list = block(sc, 'list', (b) => b.id === 'clients');
    assert(list.items.some((r) => r.id === site.id), 'この会社のサイトが並ぶ');
    const otherSite = await mk(OTHER, P.other.uid, 'ほかの会社の店');
    assert(!list.items.some((r) => r.id === otherSite.id), 'ほかの会社のサイトは並ばない');
    // クライアントの情報（member も保存できる）
    const cl = (await screen('hp.agency.client', { site: site.id }, P.member)).json;
    const form = block(cl, 'form', (b) => b.id === 'client');
    const saved = await press(form.submit, { who: P.member, values: { clientName: '山田商店', clientEmail: 'yamada@example.com', clientPhone: '03-1234-5678', clientNote: '月 2 回の更新' } });
    eq(saved.status, 200, `クライアントの情報 ${saved.text.slice(0, 200)}`);
    const data = (await svc(`/sites?id=eq.${site.id}&select=data`))[0].data;
    eq(JSON.stringify([data.clientName, data.clientEmail, data.clientPhone, data.clientNote]), JSON.stringify(['山田商店', 'yamada@example.com', '03-1234-5678', '月 2 回の更新']), 'sites.data');
    const bad = await press(form.submit, { who: P.member, values: { clientEmail: 'not-mail' } });
    eq(bad.status, 400, 'メールの形');
    const ro = (await screen('hp.agency.client', { site: site.id }, P.readonly)).json;
    assert(!block(ro, 'form', (b) => b.id === 'client').submit, '閲覧のみは保存のボタンが無い');
    eq((await press(form.submit, { who: P.readonly, values: { clientName: 'x' } })).status, 403, '閲覧のみは保存できない');
    eq((await screen('hp.agency.client', { site: otherSite.id })).status, 404, 'ほかの会社のサイトは開けない');
    // 一覧に、クライアント名が先に出る
    const again = block((await screen('hp.agency')).json, 'list', (b) => b.id === 'clients').items.find((r) => r.id === site.id);
    eq(again.title, '山田商店', 'クライアント名');
    // ブランド（admin だけ）
    const br = (await screen('hp.agency.brand')).json;
    const brand = block(br, 'form', (b) => b.id === 'brand');
    assert(brand.submit, 'admin は保存できる');
    const b1 = await press(brand.submit, { values: { brand_name: '見本制作所', accent: '#112233', logo_url: 'https://example.com/logo.png', builder_logo_url: null } });
    eq(b1.status, 200, `ブランド ${b1.text.slice(0, 200)}`);
    const row16 = (await svc(`/laruhp_company_brand?cid=eq.${CO}&select=*`))[0];
    eq(JSON.stringify([row16.brand_name, row16.accent, row16.logo_url, row16.builder_logo_url]), JSON.stringify(['見本制作所', '#112233', 'https://example.com/logo.png', null]), '会社の代理店の設定');
    eq((await press(brand.submit, { values: { logo_url: 'http://example.com/x.png' } })).status, 400, 'https でないロゴ');
    const mbr = (await screen('hp.agency.brand', {}, P.member)).json;
    assert(blocksOf(mbr, 'form').every((f) => !f.submit), 'member は保存のボタンが無い');
    eq((await press(brand.submit, { who: P.member, values: { brand_name: 'x' } })).status, 403, 'member はブランドを変えられない');
    // Web の枠が読むブランド（/api/account/brand）
    const shell = await api('/api/account/brand', { who: P.member });
    eq(shell.json?.brand?.brand_name, '見本制作所', '枠のブランド');
    // 管理画面のドメイン：Render の設定が無い環境では、つなげない（保存のボタンを出さない）
    assert(!block(br, 'form', (b) => b.id === 'domain').submit, 'Render の設定が無いときは保存のボタンが無い');
    eq((await api('/api/agency/admin-domain', { who: P.admin, method: 'PUT', body: { domain: 'admin.example.com' } })).status, 503, 'Render の設定が無いときは 503');
    // ほかの会社（エージェンシーでない）からは、この会社の設定は見えない
    eq((await api('/api/agency', { who: P.other })).json?.allowed, false, 'ほかの会社はエージェンシーでない');
    eq((await api('/api/account/brand', { who: P.other })).json?.brand, null, 'ほかの会社の枠は LARU のまま');
  } finally {
    await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo' }) });
  }
});

console.log(`\n${okCount} 件 OK${failures.length ? `／${failures.length} 件 NG：\n  ${failures.join('\n  ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
