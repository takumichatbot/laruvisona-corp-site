/* eslint-disable @typescript-eslint/no-explicit-any -- 隔離環境の応答をそのまま確かめる検査用（本体のコードではない） */
/**
 * 契約中のアカウント削除（2026-12-02 の方針 a：データはすぐ消す・請求は満了まで・満了の日に自動で解約）を、隔離環境の実サーバーで確かめる。
 *
 * 隔離環境の API（:3320）は Stripe の鍵を持たない（tools/isolated/isolated.sh が空にする）。
 * この確認は、同じビルドを Stripe の替え玉へ向けた 2 つ目の API（127.0.0.1:3321）を自分で起動して使い、終わったら止める。
 *   Stripe の替え玉 … この確認の中の HTTP サーバー（127.0.0.1:54996）。鍵は sk_test_ の偽物（lib/stripe.ts は sk_live では向け先を変えない・宛先はループバックだけ）
 *   webhook の鍵     … この確認だけの偽物（whsec_）。署名はこの確認が作る
 *   外へは出ない（DB・認証・PostgREST・入口は隔離環境のもの。LARUbot の代わりは tests/http/seo-content-mock.cjs）。
 *
 *   G1 最低利用期間中 → 最低利用期間の終わりに cancel_at を予約してから消す。画面の見込み・応答・記録（billing_ends_at）が同じ日
 *   G2 最低利用期間のあと → 今の期間の終わり（cancel_at_period_end）
 *   G3 予約できない → 何も消さずに止まる（deleting・受付は 423）→ 予約できれば続きから
 *   G4 Stripe を読めない → 何も始めない（記録なし）
 *   G5 すでに解約の予定がある → 予定を変えない（予約の呼び出しなし）
 *   G6 支払いの済んでいない契約（incomplete）→ すぐ解約（請求は続かない）
 *   G7 削除を 2 回同時に押す → 両方 200・予約は同じ日
 *   G8 Web の設定画面（退会・削除）：確認の前に「最低利用期間の終わり（日付）まで請求が続く」を出し、削除のあとに確定の解約日を出す
 *   W  削除のあとに届く webhook（更新・支払い・予約どおりの解約）は 200。プロフィールが残っている人の当たらない解約の知らせは今までどおり 500
 *   S  定期の突き合わせ（空打ち）は、削除した人の契約を「知らせる」から外し after_deletion に分ける
 *
 *   SB_ANON_KEY=… SB_SERVICE_KEY=… LARUHP_ISOLATED_STATE=… node --import ./tests/_resolve-ts.mjs tests/http/account-deletion-billing-check.ts
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { minimumTermEndsAt } from '../../lib/billing-portal-mode';
import { jaDate } from '../../lib/account-deletion-copy';

const API1 = 'http://127.0.0.1:3320';                // 隔離環境の API（ビルドの確認だけに使う）
const API = 'http://127.0.0.1:3321';                 // この確認が起動する、Stripe の替え玉へ向けた API
const GW = process.env.GATEWAY || 'http://127.0.0.1:54321';
const STRIPE_PORT = 54996;
const MOCK = 'http://127.0.0.1:54997';               // LARUbot の代わり（隔離環境の LARUBOT_API_URL）
const ANON = process.env.SB_ANON_KEY!, SERVICE = process.env.SB_SERVICE_KEY!;
const STATE = process.env.LARUHP_ISOLATED_STATE || path.join(os.homedir(), '.laruhp-isolated');
const APP_DIR = path.join(STATE, 'worktree', 'laruvisona-web');
const PG = process.env.PG_URL || 'postgres://postgres@127.0.0.1:55432/laru';
const STRIPE_KEY = 'sk_test_isolated_mock_only';     // 偽物（本物の Stripe では使えない）
const WHSEC = 'whsec_isolated_mock_only';
const CRON = 'cron-isolated-mock-only';
const RUN = Date.now().toString(36);
const DAY = 86400;

let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { pass++; console.log(`OK   ${name}`); } else { fail++; console.log(`FAIL ${name} ${JSON.stringify(detail ?? null)}`); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sql = (q: string) => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atqc', q]).toString().trim();
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const nowSec = () => Math.floor(Date.now() / 1000);
const iso = (s: number) => new Date(s * 1000).toISOString();
const minEndSec = (startSec: number) => Math.floor(minimumTermEndsAt(iso(startSec))!.getTime() / 1000);

/* ── Stripe の替え玉（この確認の中だけ） ── */
type MockSub = { id: string; object: 'subscription'; customer: string; status: string; start_date: number; cancel_at: number | null; cancel_at_period_end: boolean;
  items: { object: 'list'; data: Array<{ id: string; object: 'subscription_item'; current_period_start: number; current_period_end: number }> }; metadata: Record<string, string> };
const subs = new Map<string, MockSub>();
const calls: Array<{ method: string; path: string; query: string; body: string }> = [];
const faults = { list: false, update: false };
function mockSub(id: string, customer: string, userId: string, over: Partial<MockSub> & { periodEnd: number }): MockSub {
  const s: MockSub = { id, object: 'subscription', customer, status: 'active', start_date: nowSec() - 60 * DAY, cancel_at: null, cancel_at_period_end: false,
    items: { object: 'list', data: [{ id: `si_${id}`, object: 'subscription_item', current_period_start: over.periodEnd - 30 * DAY, current_period_end: over.periodEnd }] },
    metadata: { supabase_user_id: userId, plan: 'hp', billing: 'monthly', contract_months: '6' }, ...over };
  delete (s as any).periodEnd;
  subs.set(id, s);
  return s;
}
const stripeServer = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const body = Buffer.concat(chunks).toString('utf8');
    calls.push({ method: req.method || '', path: url.pathname, query: url.search, body });
    const send = (status: number, obj: unknown, extra: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'request-id': 'req_mock', ...extra }); res.end(JSON.stringify(obj)); };
    // 失敗の注入：Stripe の「再送しないで」（stripe-should-retry: false）を付け、ライブラリの自動の再送で失敗が消えないようにする
    const failNow = () => send(500, { error: { type: 'api_error', message: 'mock failure' } }, { 'stripe-should-retry': 'false' });
    if (url.pathname === '/v1/subscriptions' && req.method === 'GET') {
      if (faults.list) return failNow();
      const customer = url.searchParams.get('customer');
      return send(200, { object: 'list', data: [...subs.values()].filter((s) => !customer || s.customer === customer), has_more: false, url: '/v1/subscriptions' });
    }
    const m = /^\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const s = subs.get(m[1]);
      if (!s) return send(404, { error: { type: 'invalid_request_error', message: 'No such subscription' } });
      if (req.method === 'GET') return send(200, s);
      if (req.method === 'POST') {
        if (faults.update) return failNow();
        const p = new URLSearchParams(body);
        if (p.has('cancel_at')) s.cancel_at = Number(p.get('cancel_at'));
        if (p.get('cancel_at_period_end') === 'true') { s.cancel_at_period_end = true; s.cancel_at = s.items.data[0].current_period_end; }   // classic の動き
        return send(200, s);
      }
      if (req.method === 'DELETE') { s.status = 'canceled'; return send(200, s); }
    }
    return send(404, { error: { type: 'invalid_request_error', message: `mock does not implement ${req.method} ${url.pathname}` } });
  });
});
const callsFor = (subId: string, method?: string) => calls.filter((c) => c.path === `/v1/subscriptions/${subId}` && (!method || c.method === method));

/* ── Stripe の替え玉へ向けた 2 つ目の API ── */
let api2: ChildProcess | null = null;
const reachable = async (u: string) => { try { await fetch(u, { signal: AbortSignal.timeout(1000) }); return true; } catch { return false; } };
const healthCommit = async (base: string) => { try { return String((await (await fetch(`${base}/api/health`)).json()).commit || ''); } catch { return ''; } };
async function startApi2() {
  if (await reachable(`${API}/api/health`)) throw Error('127.0.0.1:3321 で別の物が動いています（止めません）');
  if (!STRIPE_KEY.startsWith('sk_test_')) throw Error('Stripe の鍵は sk_test_ の偽物だけ');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH || '', HOME: process.env.HOME || '', NODE_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: GW, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    NEXT_PUBLIC_APP_URL: API1, LARUBOT_API_URL: MOCK, LARU_HP_API_SECRET: 'local-test-secret', LARUHP_APP_API_HOSTS: '127.0.0.1:3321',
    STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_API_BASE: `http://127.0.0.1:${STRIPE_PORT}`, STRIPE_WEBHOOK_SECRET: WHSEC, CRON_SECRET: CRON,
  };
  const log = fs.openSync(path.join(STATE, 'logs', 'next-billing-check.log'), 'w');
  api2 = spawn('npx', ['next', 'start', '-H', '127.0.0.1', '-p', '3321'], { cwd: APP_DIR, env, detached: true, stdio: ['ignore', log, log] });
  for (let i = 0; i < 120 && !(await reachable(`${API}/api/health`)); i++) await sleep(500);
  const [c1, c2] = [await healthCommit(API1), await healthCommit(API)];
  check('前提：Stripe の替え玉へ向けた API（:3321）が、隔離環境の API（:3320）と同じビルドで動く', !!c2 && c1 === c2, { c1, c2 });
}
function stopApi2() { if (api2?.pid) { try { process.kill(-api2.pid, 'SIGTERM'); } catch { /* もう止まっている */ } } }

/* LARUbot の代わり（サイトの削除の外部の後始末。動いていなければ起動して、終わったら止める） */
let seoMock: ChildProcess | null = null;
async function ensureSeoMock() {
  if (await reachable(`${MOCK}/__pt`)) return;
  seoMock = spawn(process.execPath, [fileURLToPath(new URL('./seo-content-mock.cjs', import.meta.url))], { env: { ...process.env, SEO_MOCK_PORT: '54997', HP_ORIGIN: API1 }, stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await reachable(`${MOCK}/__pt`)); i++) await sleep(100);
}

/* ── 利用者・サイト・記録 ── */
type U = { id: string; token: string; tag: string };
async function newUser(tag: string, billing: { customer?: string; sub?: string; status?: string; startsAt?: number; endsAt?: number } = {}): Promise<U> {
  const email = `delbill-${tag}-${RUN}@local.test`, password = `Local-Pass-delbill-${RUN}`;
  const r = await fetch(`${GW}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email, password, email_confirm: true }) });
  const b = await r.json();
  if (!b.id) throw Error(`利用者を作れませんでした（${tag}）：${r.status}`);
  const v = (x: string | number | undefined, f: (y: any) => string = (y) => `'${y}'`) => (x === undefined ? 'null' : f(x));
  sql(`insert into public.profiles (id, subscription_status, plan, features, stripe_customer_id, stripe_subscription_id, contract_starts_at, contract_ends_at)
       values ('${b.id}', '${billing.status ?? 'active'}', 'hp', '{"builder":true,"publish":true}', ${v(billing.customer)}, ${v(billing.sub)},
               ${v(billing.startsAt, (s) => `'${iso(s)}'`)}, ${v(billing.endsAt, (s) => `'${iso(s)}'`)})
       on conflict (id) do update set subscription_status = excluded.subscription_status, plan = 'hp', features = excluded.features,
         stripe_customer_id = excluded.stripe_customer_id, stripe_subscription_id = excluded.stripe_subscription_id,
         contract_starts_at = excluded.contract_starts_at, contract_ends_at = excluded.contract_ends_at`);
  const t = await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  if (!t.access_token) throw Error(`ログインできませんでした（${tag}）`);
  return { id: b.id, token: t.access_token, tag };
}
function addSite(u: U) {
  const id = randomUUID();
  const blocks = JSON.stringify({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '', keywords: '', ogImage: '' }, blocks: [] }] });
  sql(`insert into public.sites (id, user_id, name, slug, industry, blocks_json, seo_json, settings_json, published, published_html)
       values ('${id}', '${u.id}', '契約中の削除の試験', 'delbill-${id.slice(0, 8)}-${RUN}', 'construction', '${blocks}'::jsonb, '{}'::jsonb, '{}'::jsonb, true, '<p>試験</p>')`);
  return id;
}
const sitesOf = (u: U) => Number(sql(`select count(*) from public.sites where user_id = '${u.id}'`));
async function api(u: U, p: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${u.token}`);
  const r = await fetch(`${API}${p}`, { ...init, headers });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
}
const deleteAccount = (u: U) => api(u, '/api/account/delete', { method: 'DELETE' });
const status = (u: U) => api(u, '/api/account/status');
function record(u: U) {
  const row = sql(`select state, step, coalesce(last_error, ''), coalesce(extract(epoch from billing_ends_at)::bigint::text, '') from public.account_deletions where user_id = '${u.id}'`);
  if (!row) return null;
  const [state, step, lastError, billingEnds] = row.split('|');
  return { state, step, lastError, billingEnds: billingEnds ? Number(billingEnds) : null };
}
const userExists = async (u: U) => (await fetch(`${GW}/auth/v1/admin/users/${u.id}`, { headers: H })).status === 200;
async function gone(u: U) {
  return !(await userExists(u)) && sql(`select count(*) from public.profiles where id = '${u.id}'`) === '0' && sitesOf(u) === 0;
}

/* ── webhook（この確認の鍵で署名する） ── */
async function webhook(type: string, object: Record<string, unknown>) {
  const t = nowSec();
  const body = JSON.stringify({ id: `evt_${randomUUID().replace(/-/g, '')}`, object: 'event', api_version: '2026-05-27.dahlia', created: t, livemode: false, type, data: { object } });
  const sig = createHmac('sha256', WHSEC).update(`${t}.${body}`).digest('hex');
  const r = await fetch(`${API}/api/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body });
  return r.status;
}

async function main() {
  check('前提：削除の記録の表に、請求が続く日の列がある（supabase/account_deletion.sql）',
    sql(`select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'account_deletions' and column_name = 'billing_ends_at'`) === '1');
  // 本番にある会員の表（webhook の支払いの知らせが最初に読む）。隔離環境の表の写し（tools/isolated/sql/20_public_schema.sql）には無いので、ここで足す（列は supabase/schema-snapshot.json と同じ）
  if (sql(`select to_regclass('public.hp_members')`) !== 'hp_members') {
    sql(`create table if not exists public.hp_members (id uuid primary key default gen_random_uuid(), site_id uuid, email text, name text, password_hash text,
         plan text, status text, stripe_customer_id text, stripe_subscription_id text, created_at timestamptz default now());
         alter table public.hp_members enable row level security; grant all on public.hp_members to service_role; notify pgrst, 'reload schema'`);
    await sleep(1500);
  }
  await new Promise<void>((resolve, reject) => { stripeServer.once('error', reject); stripeServer.listen(STRIPE_PORT, '127.0.0.1', () => resolve()); });
  await ensureSeoMock();
  await startApi2();

  /* ── G1. 最低利用期間中 ── */
  const g1Start = nowSec() - 60 * DAY, g1Period = nowSec() + 10 * DAY;
  const u1 = await newUser('g1', { customer: `cus_g1_${RUN}`, sub: `sub_g1_${RUN}`, startsAt: g1Start, endsAt: g1Period });
  const s1 = mockSub(`sub_g1_${RUN}`, `cus_g1_${RUN}`, u1.id, { start_date: g1Start, periodEnd: g1Period });
  addSite(u1);
  const want1 = minEndSec(g1Start);
  const st1 = await status(u1);
  check('G1：削除の前の状態：止めない・請求は続く・理由は最低利用期間・日は最低利用期間の終わり（見込み）',
    st1.body.deletion?.blocked === false && st1.body.deletion?.billing_continues === true && st1.body.deletion?.billing_reason === 'minimum_term'
      && st1.body.deletion?.billing_ends_at === iso(want1), st1.body.deletion);
  const d1 = await deleteAccount(u1);
  check('G1：削除は 200。応答に、予約した解約の日（最低利用期間の終わり）と理由', d1.status === 200 && d1.body.ok === true && d1.body.billing_ends_at === iso(want1) && d1.body.billing_reason === 'minimum_term', d1);
  const up1 = callsFor(s1.id, 'POST');
  check('G1：Stripe へ cancel_at（最低利用期間の終わり）を 1 回だけ予約。今の期間で終える指定・日割りの指定は付けない',
    up1.length === 1 && new URLSearchParams(up1[0].body).get('cancel_at') === String(want1) && !up1[0].body.includes('cancel_at_period_end') && !up1[0].body.includes('proration_behavior')
      && subs.get(s1.id)?.cancel_at === want1 && subs.get(s1.id)?.status === 'active', up1.map((c) => c.body));
  const r1 = record(u1);
  check('G1：記録は completed・請求が続く日（billing_ends_at）が残る。利用者・プロフィール・サイトは消えている', r1?.state === 'completed' && r1.billingEnds === want1 && await gone(u1), r1);

  /* ── G2. 最低利用期間のあと ── */
  const g2Start = nowSec() - 400 * DAY, g2Period = nowSec() + 5 * DAY;
  const u2 = await newUser('g2', { customer: `cus_g2_${RUN}`, sub: `sub_g2_${RUN}`, startsAt: g2Start, endsAt: g2Period });
  const s2 = mockSub(`sub_g2_${RUN}`, `cus_g2_${RUN}`, u2.id, { start_date: g2Start, periodEnd: g2Period });
  const st2 = await status(u2);
  const d2 = await deleteAccount(u2);
  const up2 = callsFor(s2.id, 'POST');
  check('G2：最低利用期間のあとは、今の期間の終わりで解約（cancel_at_period_end）。画面の見込み・応答・記録が同じ日',
    st2.body.deletion?.billing_reason === 'current_period' && st2.body.deletion?.billing_ends_at === iso(g2Period)
      && d2.status === 200 && d2.body.billing_ends_at === iso(g2Period) && d2.body.billing_reason === 'current_period'
      && up2.length === 1 && new URLSearchParams(up2[0].body).get('cancel_at_period_end') === 'true' && !new URLSearchParams(up2[0].body).has('cancel_at')
      && record(u2)?.billingEnds === g2Period && await gone(u2),
    { st: st2.body.deletion, d: d2, up: up2.map((c) => c.body), rec: record(u2) });

  /* ── G3. 予約できない → 何も消さずに止まる → 続きから ── */
  const g3Start = nowSec() - 30 * DAY, g3Period = nowSec() + 1 * DAY;
  const u3 = await newUser('g3', { customer: `cus_g3_${RUN}`, sub: `sub_g3_${RUN}`, startsAt: g3Start, endsAt: g3Period });
  const s3 = mockSub(`sub_g3_${RUN}`, `cus_g3_${RUN}`, u3.id, { start_date: g3Start, periodEnd: g3Period });
  addSite(u3);
  faults.update = true;
  const d3a = await deleteAccount(u3);
  const r3a = record(u3);
  check('G3：予約できないと 503（billing_not_scheduled）で止まる。利用者・サイトは残り、記録は deleting・step started',
    d3a.status === 503 && d3a.body.error === 'billing_not_scheduled' && typeof d3a.body.message === 'string' && await userExists(u3) && sitesOf(u3) === 1
      && r3a?.state === 'deleting' && r3a.step === 'started' && r3a.lastError === 'billing_not_scheduled' && callsFor(s3.id, 'POST').length === 1,
    { d: d3a, rec: r3a, sites: sitesOf(u3), posts: callsFor(s3.id, 'POST').length });
  const create3 = await api(u3, '/api/sites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '削除中に作るサイト', industry: 'construction' }) });
  const st3 = await status(u3);
  check('G3：止まっている間は、サイトの作成を 423 で断り、状態に「途中」を出す', create3.status === 423 && st3.body.deletion?.in_progress === true, { create: create3.status, deletion: st3.body.deletion });
  faults.update = false;
  const d3b = await deleteAccount(u3);
  check('G3：予約できれば続きから進み 200（日は最低利用期間の終わり）', d3b.status === 200 && d3b.body.billing_ends_at === iso(minEndSec(g3Start)) && subs.get(s3.id)?.cancel_at === minEndSec(g3Start) && await gone(u3), d3b);

  /* ── G4. Stripe を読めない → 何も始めない ── */
  const u4 = await newUser('g4', { customer: `cus_g4_${RUN}`, sub: `sub_g4_${RUN}`, startsAt: nowSec() - 30 * DAY, endsAt: nowSec() + 1 * DAY });
  mockSub(`sub_g4_${RUN}`, `cus_g4_${RUN}`, u4.id, { start_date: nowSec() - 30 * DAY, periodEnd: nowSec() + 1 * DAY });
  faults.list = true;
  const d4a = await deleteAccount(u4);
  check('G4：契約を読めないと 503 で、削除を始めない（記録なし・利用者は残る・予約もしない）',
    d4a.status === 503 && record(u4) === null && await userExists(u4) && callsFor(`sub_g4_${RUN}`, 'POST').length === 0, { d: d4a, rec: record(u4) });
  faults.list = false;
  const d4b = await deleteAccount(u4);
  check('G4：読めるようになれば 200', d4b.status === 200 && await gone(u4), d4b);

  /* ── G5. すでに解約の予定がある（契約管理ポータルで解約した等）→ 予定を変えない ── */
  const g5Period = nowSec() + 20 * DAY;
  const u5 = await newUser('g5', { customer: `cus_g5_${RUN}`, sub: `sub_g5_${RUN}`, startsAt: nowSec() - 300 * DAY, endsAt: g5Period });
  mockSub(`sub_g5_${RUN}`, `cus_g5_${RUN}`, u5.id, { start_date: nowSec() - 300 * DAY, periodEnd: g5Period, cancel_at: g5Period, cancel_at_period_end: true });
  const d5 = await deleteAccount(u5);
  check('G5：予約の呼び出しはせず、すでにある予定の日を返す（理由 already_scheduled）',
    d5.status === 200 && callsFor(`sub_g5_${RUN}`, 'POST').length === 0 && d5.body.billing_ends_at === iso(g5Period) && d5.body.billing_reason === 'already_scheduled' && await gone(u5), d5);

  /* ── G6. 支払いの済んでいない契約（incomplete）→ すぐ解約 ── */
  const u6 = await newUser('g6', { customer: `cus_g6_${RUN}`, sub: `sub_g6_${RUN}`, status: 'inactive' });
  mockSub(`sub_g6_${RUN}`, `cus_g6_${RUN}`, u6.id, { status: 'incomplete', periodEnd: nowSec() + 30 * DAY });
  const d6 = await deleteAccount(u6);
  check('G6：incomplete はすぐ解約（DELETE）し、請求は続かない（日は null）',
    d6.status === 200 && callsFor(`sub_g6_${RUN}`, 'DELETE').length === 1 && subs.get(`sub_g6_${RUN}`)?.status === 'canceled' && d6.body.billing_ends_at === null && await gone(u6), d6);

  /* ── G7. 2 回同時に押す ── */
  const g7Start = nowSec() - 90 * DAY;
  const u7 = await newUser('g7', { customer: `cus_g7_${RUN}`, sub: `sub_g7_${RUN}`, startsAt: g7Start, endsAt: nowSec() + 3 * DAY });
  mockSub(`sub_g7_${RUN}`, `cus_g7_${RUN}`, u7.id, { start_date: g7Start, periodEnd: nowSec() + 3 * DAY });
  addSite(u7);
  const [d7a, d7b] = await Promise.all([deleteAccount(u7), deleteAccount(u7)]);
  const up7 = callsFor(`sub_g7_${RUN}`, 'POST');
  check('G7：同時に押しても両方 200。予約はどれも同じ日（最低利用期間の終わり）',
    d7a.status === 200 && d7b.status === 200 && up7.length >= 1 && up7.every((c) => new URLSearchParams(c.body).get('cancel_at') === String(minEndSec(g7Start)))
      && subs.get(`sub_g7_${RUN}`)?.cancel_at === minEndSec(g7Start) && await gone(u7),
    { a: d7a.status, b: d7b.status, up: up7.map((c) => c.body) });

  /* ── G8. Web の設定画面（cookie のログイン） ── */
  {
    const g8Start = nowSec() - 45 * DAY, g8Period = nowSec() + 15 * DAY;
    const u8 = await newUser('g8', { customer: `cus_g8_${RUN}`, sub: `sub_g8_${RUN}`, startsAt: g8Start, endsAt: g8Period });
    mockSub(`sub_g8_${RUN}`, `cus_g8_${RUN}`, u8.id, { start_date: g8Start, periodEnd: g8Period });
    const day = jaDate(iso(minEndSec(g8Start)));
    const { chromium } = createRequire(import.meta.url)('playwright');
    const b = await chromium.launch();
    try {
      const pg = await (await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })).newPage();
      await pg.goto(`${API}/laruHP/auth/login`);
      await pg.fill('input[type=email]', `delbill-g8-${RUN}@local.test`); await pg.fill('input[type=password]', `Local-Pass-delbill-${RUN}`);
      await pg.click('button[type=submit]');
      await pg.waitForURL(/\/laruHP\/(dashboard|studio|onboarding)/, { timeout: 30000 }).catch(() => {});
      await pg.goto(`${API}/laruHP/settings?tab=danger`);
      await pg.locator('button', { hasText: '退会・削除' }).first().click().catch(() => {});
      await pg.waitForSelector('[data-testid="delete-billing"]', { timeout: 20000 });
      const before = (await pg.textContent('[data-testid="delete-billing"]')) || '';
      check('G8：Web の設定画面は、削除の確認の前に「最低利用期間の終わり（日付）までの月額料金は請求」を出す', before.includes(`最低利用期間の終わり（${day}）までの月額料金は、これまでどおり請求`), before);
      await pg.screenshot({ path: path.join(process.env.OUTPUT_DIR || STATE, 'web-delete-billing-before.png') }).catch(() => {});
      await pg.fill('input[placeholder="「削除する」と入力してください"]', '削除する');
      await pg.locator('button', { hasText: 'アカウントを完全に削除する' }).click();
      await pg.waitForSelector('[data-testid="delete-done"]', { timeout: 30000 });
      const after = (await pg.textContent('[data-testid="delete-done"]')) || '';
      check('G8：削除のあと、確定の解約日（最低利用期間の終わり）と「それまでの月額料金は請求」を出し、アカウントは消えている',
        after.includes(`ご契約は${day}に自動で解約されます。それまでの月額料金は`) && await gone(u8) && subs.get(`sub_g8_${RUN}`)?.cancel_at === minEndSec(g8Start), after);
      await pg.screenshot({ path: path.join(process.env.OUTPUT_DIR || STATE, 'web-delete-billing-after.png') }).catch(() => {});
    } finally { await b.close(); }
  }

  /* ── W. 削除のあとに届く webhook ── */
  const w1 = await webhook('customer.subscription.updated', { ...subs.get(s1.id)! });
  const w2 = await webhook('invoice.payment_succeeded', { id: `in_${RUN}`, object: 'invoice', parent: { subscription_details: { subscription: s1.id } }, lines: { data: [{ period: { end: nowSec() + 30 * DAY } }] } });
  const ended = { ...subs.get(s1.id)!, status: 'canceled', ended_at: nowSec() };
  const w3 = await webhook('customer.subscription.deleted', ended);
  const w3again = await webhook('customer.subscription.deleted', ended);
  check('W：削除した人の契約の更新・支払い・予約どおりの解約の知らせは 200（解約の知らせは以前 500 で、Stripe が再送し続けた）。2 回届いても 200',
    w1 === 200 && w2 === 200 && w3 === 200 && w3again === 200, { w1, w2, w3, w3again });
  // プロフィールが残っている人（別の契約へ乗り換え済み）の古い契約の解約の知らせ：当たらないので今までどおり 500（このたびの変更では広げていない）
  const uc = await newUser('wc', { customer: `cus_wc_${RUN}`, sub: `sub_wc_new_${RUN}`, startsAt: nowSec() - 30 * DAY, endsAt: nowSec() + 1 * DAY });
  const wc = await webhook('customer.subscription.deleted', { ...mockSub(`sub_wc_old_${RUN}`, `cus_wc_${RUN}`, uc.id, { periodEnd: nowSec() }), status: 'canceled' });
  check('W：プロフィールが残っている人の、当たらない解約の知らせは今までどおり 500（プロフィールは書き換えない）',
    wc === 500 && sql(`select stripe_subscription_id || '|' || subscription_status from public.profiles where id = '${uc.id}'`) === `sub_wc_new_${RUN}|active`, wc);

  /* ── S. 定期の突き合わせ（空打ち。書き込まない） ── */
  const sync = await fetch(`${API}/api/cron/subscription-sync`, { method: 'POST', headers: { Authorization: `Bearer ${CRON}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ dryRun: true }) });
  const sb = await sync.json().catch(() => ({}));
  const liveDeleted = [s1.id, s2.id, s3.id, `sub_g7_${RUN}`, `sub_g5_${RUN}`];
  check('S：削除した人の、満了まで続く契約は「知らせる」（unlinked）に出さず、after_deletion に分ける',
    sync.status === 200 && sb.dryRun === true && liveDeleted.every((id) => (sb.after_deletion || []).includes(id)) && !liveDeleted.some((id) => (sb.unlinked || []).includes(id)),
    { status: sync.status, after_deletion: sb.after_deletion, unlinked: sb.unlinked });

  console.log(`${pass}/${pass + fail}`);
}

main()
  .catch((e) => { fail++; console.log('FAIL 途中で止まった', e?.message || e); console.log(`${pass}/${pass + fail}`); })
  .finally(() => { stopApi2(); seoMock?.kill(); stripeServer.close(); setTimeout(() => process.exit(fail ? 1 : 0), 300); });
