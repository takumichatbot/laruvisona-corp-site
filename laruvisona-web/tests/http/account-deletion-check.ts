/* eslint-disable @typescript-eslint/no-explicit-any -- 隔離環境の応答をそのまま確かめる検査用（本体のコードではない） */
/**
 * アカウント削除（2026-12-02・保留ブランチ hold/laruhp-account-deletion）を、隔離環境（tools/isolated）の実サーバー（:3320）で確かめる。
 *   A. 写真を消す段で失敗 → 止まる（deleting のまま・利用者は残る）→ もう一度押すと続きから進んで完了する
 *   B. サイトを消す前の外部の後始末（LARU SEO の公開先の退役・LARUbot への site_deleted）が届かない → 止まる → 届けば完了
 *   C. 利用者の削除で失敗 → 止まる → 続きから完了
 *   D. 削除と入れ違いのアップロードが、写真だけを残さない
 *   E. 削除を 2 回同時に押しても、両方とも成功で終わる（片方が「途中で止まった」にならない）
 *   F. 表が無い（SQL 未適用）ときも、今より悪くならない（記録なしで、サイト・写真・利用者を消す）
 *   削除中は、写真の追加・サイトの作成・公開を断る（423）。削除のあとは、前のトークンでは何もできない（401）。
 * 外へは出ない：LARUbot の代わり（tests/http/seo-content-mock.cjs）を 127.0.0.1:54997 で動かす（隔離環境の LARUBOT_API_URL）。
 * Storage の失敗・遅延は入口（tools/isolated/gateway.cjs）の faults.json、利用者の削除の失敗は test_faults（tests/http/isolated/faults.sql）で起こす。
 *
 *   SB_ANON_KEY=… SB_SERVICE_KEY=… LARUHP_ISOLATED_STATE=… node --import ./tests/_resolve-ts.mjs tests/http/account-deletion-check.ts
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const API = process.env.API_BASE || 'http://127.0.0.1:3320';
const GW = process.env.GATEWAY || 'http://127.0.0.1:54321';
const MOCK = 'http://127.0.0.1:54997';   // 隔離環境の LARUBOT_API_URL（tools/isolated/isolated.sh の api_env）
const SECRET = 'local-test-secret';        // 隔離環境の LARU_HP_API_SECRET（同上）
const ANON = process.env.SB_ANON_KEY!, SERVICE = process.env.SB_SERVICE_KEY!;
const STATE = process.env.LARUHP_ISOLATED_STATE || path.join(os.homedir(), '.laruhp-isolated');
const PG = process.env.PG_URL || 'postgres://postgres@127.0.0.1:55432/laru';
for (const u of [API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
if (!/@127\.0\.0\.1:\d+\//.test(PG)) throw Error('local only');
const STORE = path.join(STATE, 'storage', 'site-images');
const FAULTS = path.join(STATE, 'faults.json');
const RUN = Date.now().toString(36);

let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sql = (q: string) => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atqc', q]).toString().trim();
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const setFaults = (f: Record<string, unknown>) => fs.writeFileSync(FAULTS, JSON.stringify(f));
const clearFaults = () => fs.rmSync(FAULTS, { force: true });
/** 入口の置き場所（本物の Storage の代わり）に残っている、その利用者の写真 */
const filesOf = (userId: string) => { const d = path.join(STORE, userId); return fs.existsSync(d) ? fs.readdirSync(d) : []; };
/** 並び順（id の順）を決めた UUID */
const uuidWith = (lead: string) => lead + randomUUID().slice(lead.length);

type U = { id: string; token: string; tag: string };
async function newUser(tag: string, plan: string): Promise<U> {
  const email = `del-${tag}-${RUN}@local.test`, password = `Local-Pass-del-${RUN}`;
  const r = await fetch(`${GW}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email, password, email_confirm: true }) });
  const b = await r.json();
  if (!b.id) throw Error(`利用者を作れませんでした（${tag}）：${r.status}`);
  sql(`insert into public.profiles (id, subscription_status, plan, features) values ('${b.id}', 'active', '${plan}', '{"builder":true,"publish":true}')
       on conflict (id) do update set subscription_status = 'active', plan = '${plan}', features = '{"builder":true,"publish":true}', stripe_customer_id = null, stripe_subscription_id = null`);
  const t = await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  if (!t.access_token) throw Error(`ログインできませんでした（${tag}）`);
  return { id: b.id, token: t.access_token, tag };
}
function addSite(u: U, id: string, settings: Record<string, unknown>) {
  const blocks = JSON.stringify({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '', keywords: '', ogImage: '' },
    blocks: [{ id: 'b-hero', type: 'hero', data: { heading: '削除の試験', subheading: '', bgImage: '' } }] }] });
  sql(`insert into public.sites (id, user_id, name, slug, industry, blocks_json, seo_json, settings_json, published, published_html)
       values ('${id}', '${u.id}', '削除の試験', 'del-${id.slice(0, 8)}-${RUN}', 'construction', '${blocks}'::jsonb, '{}'::jsonb, '${JSON.stringify(settings)}'::jsonb, true, '<p>削除の試験</p>')`);
}
const sitesOf = (u: U) => sql(`select id from public.sites where user_id = '${u.id}' order by id`).split('\n').filter(Boolean);
async function api(u: U, p: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${u.token}`);
  const r = await fetch(`${API}${p}`, { ...init, headers });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
}
let JPEG = new Uint8Array(0);
async function upload(u: U) {
  const form = new FormData(); form.append('file', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  const r = await api(u, '/api/images/upload', { method: 'POST', body: form });
  await sleep(5);   // 保存先の名前はミリ秒の時刻（続けて上げても重ならないように）
  return r;
}
const deleteAccount = (u: U) => api(u, '/api/account/delete', { method: 'DELETE' });
const status = (u: U) => api(u, '/api/account/status');
function record(u: U) {
  const row = sql(`select state, step, removed_images, coalesce(last_error, ''), (completed_at is not null) from public.account_deletions where user_id = '${u.id}'`);
  if (!row) return null;
  const [state, step, removed, lastError, completed] = row.split('|');
  return { state, step, removed: Number(removed), lastError, completed: completed === 't' };
}
const userExists = async (u: U) => (await fetch(`${GW}/auth/v1/admin/users/${u.id}`, { headers: H })).status === 200;
const profileExists = (u: U) => sql(`select count(*) from public.profiles where id = '${u.id}'`) === '1';
/** 削除中の受付の停止（写真の追加・サイトの作成・公開）を、まとめて確かめる */
async function refusedWhileDeleting(u: U, label: string) {
  const up = await upload(u);
  const create = await api(u, '/api/sites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '削除中に作るサイト', industry: 'construction' }) });
  const publish = await api(u, `/api/sites/${randomUUID()}/publish`, { method: 'POST' });
  const st = await status(u);
  check(`${label}：削除中は、写真の追加・サイトの作成・公開を 423 で断り、状態に「途中」を出す`,
    up.status === 423 && up.body.code === 'account_deleting' && create.status === 423 && create.body.code === 'account_deleting'
      && publish.status === 423 && publish.body.code === 'account_deleting' && st.body.deletion?.in_progress === true,
    { upload: up.status, create: create.status, publish: publish.status, in_progress: st.body.deletion?.in_progress });
}
/** 削除が済んだ：利用者・プロフィール・サイト・写真が無く、記録は完了。前のトークンでは何もできない */
async function fullyDeleted(u: U, label: string, urls: string[], expectRecord = true) {
  const rec = expectRecord ? record(u) : null;
  const publicUrls = await Promise.all(urls.map(async (x) => (await fetch(x)).status));
  const after = await api(u, '/api/sites');
  check(`${label}：利用者・プロフィール・サイト・写真（置き場所・公開 URL）が無い。前のトークンは 401`,
    !(await userExists(u)) && !profileExists(u) && sitesOf(u).length === 0 && filesOf(u.id).length === 0
      && publicUrls.every((s) => s === 404) && after.status === 401,
    { user: await userExists(u), profile: profileExists(u), sites: sitesOf(u).length, files: filesOf(u.id), publicUrls, after: after.status });
  if (expectRecord) check(`${label}：記録は completed（step completed・last_error なし・完了の日時あり）`, rec?.state === 'completed' && rec.step === 'completed' && rec.lastError === '' && rec.completed, rec);
}

/* LARUbot の代わり（動いていなければ、この確認が起動して、終わったら止める） */
let mock: ChildProcess | null = null;
const reachable = async (u: string) => { try { await fetch(u, { signal: AbortSignal.timeout(1000) }); return true; } catch { return false; } };
async function ensureMock() {
  if (await reachable(`${MOCK}/__pt`)) {
    const b = await (await fetch(`${MOCK}/__pt`)).json().catch(() => null);
    if (!b || !Array.isArray(b.calls)) throw Error('127.0.0.1:54997 で、LARUbot の代わりではない物が動いています（止めません）');
    return;
  }
  mock = spawn(process.execPath, [fileURLToPath(new URL('./seo-content-mock.cjs', import.meta.url))], { env: { ...process.env, SEO_MOCK_PORT: '54997', HP_ORIGIN: API }, stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await reachable(`${MOCK}/__pt`)); i++) await sleep(100);
}
const mockPost = (p: string, b: unknown, headers: Record<string, string> = {}) => fetch(`${MOCK}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) }).then((r) => r.json());
const mockGet = (p: string) => fetch(`${MOCK}${p}`).then((r) => r.json());

async function main() {
  JPEG = new Uint8Array(await sharp({ create: { width: 64, height: 48, channels: 3, background: '#2a6' } }).jpeg().toBuffer());
  check('前提：削除の記録の表がある（supabase/account_deletion.sql を入れた隔離環境）', sql(`select to_regclass('public.account_deletions')`) === 'account_deletions');
  await ensureMock();
  clearFaults(); sql(`delete from public.test_faults`);

  /* ── A. 写真を消す段で失敗 → 続きから完了（契約は Stripe の ID が無い active＝手動の契約。方針の既定では止めない） ── */
  {
    const u = await newUser('a', 'hp-bot');
    addSite(u, uuidWith('a1'), {});
    const ups = [await upload(u), await upload(u)];
    const urls = ups.map((r) => String(r.body.url || ''));
    const st0 = await status(u);
    check('A：削除の前：写真を 2 枚上げられ、状態は「止める理由なし・途中でない」', ups.every((r) => r.status === 200) && filesOf(u.id).length === 2
      && st0.body.deletion?.blocked === false && st0.body.deletion?.reason === null && st0.body.deletion?.in_progress === false, { ups: ups.map((r) => r.status), deletion: st0.body.deletion });
    setFaults({ storage_remove_fail: true });
    const d1 = await deleteAccount(u);
    const r1 = record(u);
    check('A：写真を消せないと 503（images_not_removed）で止まる。サイトは消え、写真と利用者は残る。記録は deleting・step sites_removed',
      d1.status === 503 && d1.body.error === 'images_not_removed' && typeof d1.body.message === 'string'
        && sitesOf(u).length === 0 && filesOf(u.id).length === 2 && await userExists(u) && r1?.state === 'deleting' && r1.step === 'sites_removed' && r1.lastError === 'images_not_removed',
      { status: d1.status, body: d1.body, sites: sitesOf(u).length, files: filesOf(u.id).length, record: r1 });
    await refusedWhileDeleting(u, 'A');
    clearFaults();
    const d2 = await deleteAccount(u);
    check('A：もう一度押すと続きから進み、200（写真 2 枚を消した）', d2.status === 200 && d2.body.ok === true && d2.body.removed_images === 2 && !d2.body.cleanup_pending, d2);
    await fullyDeleted(u, 'A', urls);
    check('A：記録の消した写真の数は 2', record(u)?.removed === 2, record(u));
  }

  /* ── B. 外部の後始末（LARU SEO の公開先・LARUbot）が届かない → 止まる → 届けば完了 ── */
  {
    const u = await newUser('b', 'hp-bot-seo');
    const pid = `acct-del-${RUN}`;
    const s1 = uuidWith('b1'), s2 = uuidWith('b2'), s3 = uuidWith('b3');
    addSite(u, s1, { larubotPublicId: pid });
    addSite(u, s2, { larubotPublicId: pid });   // 同じ会社（public_id）を使う 2 つ目のサイト
    addSite(u, s3, {});                          // 連携なし
    const up = await upload(u);
    await mockPost('/__pt', { mode: 'ok', reset: true });
    await mockPost('/__ent', { mode: 'ok', reset: true });
    await mockPost('/api/hp/seo/publication-target', { public_id: pid, site_id: s1, action: 'register', canonical_base: `${API}/hp/del-b1`, article_path: '/articles' }, { 'x-laru-secret': SECRET });
    await mockPost('/__pt', { mode: 'fail503' });
    const d1 = await deleteAccount(u);
    const pt1 = await mockGet('/__pt');
    const r1 = record(u);
    check('B：公開先の退役が届かない（503）と、503（publication_target_pending）で止まる。サイト・写真・利用者は残る',
      d1.status === 503 && d1.body.error === 'publication_target_pending' && sitesOf(u).length === 3 && filesOf(u.id).length === 1 && await userExists(u)
        && r1?.state === 'deleting' && r1.step === 'started' && r1.lastError === 'publication_target_pending',
      { status: d1.status, body: d1.body, sites: sitesOf(u).length, files: filesOf(u.id).length, record: r1 });
    check('B：退役は、消すサイトの前に、鍵つきで retire・site_deleted を送っている（再試行を含む）',
      pt1.calls.filter((c: any) => c.action === 'retire').length >= 1 && pt1.calls.filter((c: any) => c.action === 'retire').every((c: any) => c.auth && c.body.site_id === s1 && c.body.reason === 'site_deleted' && c.body.public_id === pid),
      pt1.calls.map((c: any) => [c.action, c.body.site_id === s1 ? 's1' : c.body.site_id, c.body.reason]));
    await refusedWhileDeleting(u, 'B');

    await mockPost('/__pt', { mode: 'ok' });
    await mockPost('/__ent', { mode: 'fail503' });
    const d2 = await deleteAccount(u);
    const ent2 = await mockGet('/__ent');
    check('B：LARUbot へ site_deleted が届かないと、503（entitlement_pending）で止まる。同じ会社のサイトが残っていた 1 件目は送らずに消し、最後の 1 件の前で止まる',
      d2.status === 503 && d2.body.error === 'entitlement_pending' && JSON.stringify(sitesOf(u)) === JSON.stringify([s2, s3]) && filesOf(u.id).length === 1 && await userExists(u)
        && ent2.calls.length >= 1 && ent2.calls.every((c: any) => c.body.site_id === s2 && c.body.state === 'site_deleted' && c.body.public_id === pid && c.auth),
      { status: d2.status, body: d2.body, sites: sitesOf(u), ent: ent2.calls.map((c: any) => [c.body.site_id === s2 ? 's2' : c.body.site_id, c.body.state]) });

    await mockPost('/__ent', { mode: 'ok' });
    const d3 = await deleteAccount(u);
    const pt3 = await mockGet('/__pt'), ent3 = await mockGet('/__ent');
    check('B：届けば続きから進み、200（サイト 2 件・写真 1 枚）', d3.status === 200 && d3.body.removed_sites === 2 && d3.body.removed_images === 1, d3);
    check('B：LARU 側：公開先は retired。LARUbot の会社は site_deleted（最後のサイト s2 で 1 回だけ適用）。連携なしのサイトでは呼ばない',
      pt3.registered[pid]?.state === 'retired' && ent3.companies[pid]?.state === 'site_deleted' && ent3.companies[pid]?.hp_site_id === s2
        && !pt3.calls.some((c: any) => c.body.site_id === s3) && !ent3.calls.some((c: any) => c.body.site_id === s1 || c.body.site_id === s3),
      { pt: pt3.registered[pid], company: ent3.companies[pid], ptSites: pt3.calls.map((c: any) => c.body.site_id === s1 ? 's1' : c.body.site_id === s2 ? 's2' : 's3') });
    await fullyDeleted(u, 'B', [String(up.body.url || '')]);
  }

  /* ── C. 利用者の削除で失敗 → 続きから完了 ── */
  {
    const u = await newUser('c', 'hp-bot');
    addSite(u, uuidWith('c1'), {});
    const up = await upload(u);
    sql(`insert into public.test_faults(name) values ('auth_user_delete') on conflict do nothing`);
    let d1;
    try { d1 = await deleteAccount(u); } finally { sql(`delete from public.test_faults where name = 'auth_user_delete'`); }
    const r1 = record(u);
    check('C：利用者を消せないと 503（user_not_deleted）で止まる。サイトと写真は消え、利用者は残る。記録は deleting・step images_removed',
      d1.status === 503 && d1.body.error === 'user_not_deleted' && sitesOf(u).length === 0 && filesOf(u.id).length === 0 && await userExists(u)
        && r1?.state === 'deleting' && r1.step === 'images_removed' && r1.lastError === 'user_not_deleted' && r1.removed === 1,
      { status: d1.status, body: d1.body, record: r1 });
    await refusedWhileDeleting(u, 'C');
    const d2 = await deleteAccount(u);
    check('C：もう一度押すと続きから進み、200', d2.status === 200 && d2.body.ok === true, d2);
    await fullyDeleted(u, 'C', [String(up.body.url || '')]);
  }

  /* ── D. 削除と入れ違いのアップロード（写真を置く前に受け付け、置いたときには削除が終わっている） ── */
  {
    const u = await newUser('d', 'hp-bot');
    const first = await upload(u);
    setFaults({ storage_upload_delay_ms: 4000 });
    const late = upload(u);                 // 受け付けの確認を通ったあと、置き場所への書き込みで 4 秒待つ
    await sleep(700);
    const d = await deleteAccount(u);
    const lateRes = await late;
    clearFaults();
    check('D：削除は 200（その時点で置かれていた 1 枚を消した）', d.status === 200 && d.body.removed_images === 1, d);
    check('D：入れ違いのアップロードは、置いた写真を自分で消して 423。置き場所に写真が残らない',
      lateRes.status === 423 && lateRes.body.code === 'account_deleting' && filesOf(u.id).length === 0, { status: lateRes.status, body: lateRes.body, files: filesOf(u.id) });
    await fullyDeleted(u, 'D', [String(first.body.url || '')]);
  }

  /* ── E. 削除を 2 回同時に押す ── */
  {
    const u = await newUser('e', 'hp-bot');
    addSite(u, uuidWith('e1'), {}); addSite(u, uuidWith('e2'), {});
    const ups = [await upload(u), await upload(u), await upload(u)];
    const [x, y] = await Promise.all([deleteAccount(u), deleteAccount(u)]);
    // 片方の削除が、もう一方のログインの確認より先に終わったときは 401（もう居ない）。どちらも「途中で止まった（503）」にはならない
    const codes = [x.status, y.status].sort().join(',');
    check(`E：同時に 2 回押しても、どちらも途中で止まらない（${codes}）`, codes === '200,200' || codes === '200,401', { x: [x.status, x.body], y: [y.status, y.body] });
    await fullyDeleted(u, 'E', ups.map((r) => String(r.body.url || '')));
  }

  /* ── F. 表が無い（SQL 未適用）とき ── */
  {
    const u = await newUser('f', 'hp-bot');
    addSite(u, uuidWith('f1'), {});
    sql(`alter table public.account_deletions rename to account_deletions_hidden_for_check; notify pgrst, 'reload schema'`);
    try {
      for (let i = 0; i < 50; i++) { if ((await fetch(`${GW}/rest/v1/account_deletions?select=user_id&limit=1`, { headers: H })).status === 404) break; await sleep(100); }
      const up = await upload(u);
      const st = await status(u);
      check('F：表が無いときは、今までどおり写真を上げられ、状態は「途中でない」', up.status === 200 && st.status === 200 && st.body.deletion?.in_progress === false, { upload: up.status, status: st.status, deletion: st.body.deletion });
      const d = await deleteAccount(u);
      check('F：表が無くても、削除は記録なしで進み 200（今の本番より悪くならない：写真も消える）', d.status === 200 && d.body.removed_images === 1 && d.body.removed_sites === 1, d);
      await fullyDeleted(u, 'F', [String(up.body.url || '')], false);
    } finally {
      sql(`alter table public.account_deletions_hidden_for_check rename to account_deletions; notify pgrst, 'reload schema'`);
      for (let i = 0; i < 50; i++) { if ((await fetch(`${GW}/rest/v1/account_deletions?select=user_id&limit=1`, { headers: H })).status === 200) break; await sleep(100); }
    }
    check('F：記録の表は元に戻った', (await fetch(`${GW}/rest/v1/account_deletions?select=user_id&limit=1`, { headers: H })).status === 200 && record(u) === null);
  }
}

main()
  .catch((e) => { fail++; console.log(`FAIL 途中で止まりました：${e instanceof Error ? e.message : String(e)}`); })
  .finally(() => {
    clearFaults();
    try { sql(`delete from public.test_faults`); } catch { /* 片付けの失敗は結果に含めない */ }
    if (mock) mock.kill();
    console.log(`${pass}/${pass + fail}`);
    process.exit(fail ? 1 : 0);
  });
