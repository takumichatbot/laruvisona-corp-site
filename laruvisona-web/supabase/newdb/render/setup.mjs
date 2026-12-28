#!/usr/bin/env node
// LARU HP（株式会社LaruVisona）：Render の新しい DB（laru-hp-db）と PostgREST（laru-hp-postgrest）を本番用に整える。2026-12-16
//
//   LARU_RENDER_API_KEY=… node setup.mjs --postgres dpg-… --pgrst srv-… --pgrst-url http://<内部の名前>:3000 \
//        --hp srv-… --sql-dir <supabase/newdb> [--psql <psql の場所>] [--status <状況のファイル>]
//
// - Render の API キーは環境変数で受け取る（Mac の .command が端末から読む。画面に出さない）。子のプロセスには渡さない。
// - ここで作る秘密の値（authenticator のパスワード・内部トークンの鍵・HP の ES256 の鍵・セッションの鍵）と DB の接続情報は、
//   画面・ログ・ファイルに出さない。置くのは Render の環境変数と DB だけ。DB には authenticator のパスワードを SCRAM の形で渡す。
// - DB は外からつなげない（IP の許可が空）。SQL を当てる間だけ、この Mac の IP（/32）を許し、終わったら必ず元に戻す。
// - HP のサービスには環境変数を置くだけ（配備しない）。main に入れたときの配備で効く。
//   LARUHP_ACCOUNTS は置かない（今の Supabase の形のまま。LARU アカウントへの切り替えは別の日）。
// - 何度流しても同じ所に着く：SQL は当たっている所を飛ばす。authenticator のパスワードと内部トークンの鍵は、
//   毎回作り直して DB・PostgREST・HP の 3 か所をそろえる。HP の鍵とセッションの鍵も作り直す（--keep-hp-keys で残す）。
// - HP のサービスの今の環境変数の値は読まない（置くだけ）。
// - --migrate-only：SQL の足りない所（90 の 13 以降のあとから足した段）を当てて確かめるだけ。秘密の値・PostgREST・HP には触れない
//   （本番で一度整えたあと、表を足すとき用。2026-12-16）
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf('--' + n); return i < 0 ? undefined : argv[i + 1]; };
const PG_ID = opt('postgres') || '';
const PGRST_ID = opt('pgrst') || '';
const PGRST_URL = opt('pgrst-url') || '';
const HP_ID = opt('hp') || '';
const SQL_DIR = opt('sql-dir') || '';
const PSQL = opt('psql') || 'psql';
const STATUS = opt('status');
const MIGRATE_ONLY = argv.includes('--migrate-only');
// あとから足した段（90_newdb_changes.sql の「-- ── N.」）と、当たっているかを見る表。新しい DB を作るときは newdb_schema.sql に入っている
const LATER_SECTIONS = [
  { n: 13, check: 'public.laruhp_usage_budget', title: '会社ごと・月ごとの利用の枠' },
  { n: 14, check: 'public.laruhp_store_accounts', title: 'アプリ内課金の控え' },
  { n: 15, check: 'public.hp_company_payment_accounts', title: '予約の事前決済の入金先（会社の口座）' },
  { n: 16, check: 'public.laruhp_company_brand', title: '代理店の設定（会社ごと）・管理画面の独自ドメインのセッション' },
  { n: 17, check: 'public.laruhp_company_admin_notes', title: '運営のメモ（会社ごと）' },
  { n: 18, check: 'public.laruhp_push_companies', title: 'アプリの通知：端末ごとの会社' },
  { n: 19, check: 'public.laruhp_ref_rewards', title: 'LARU の紹介（参加者・紹介リンク・報酬の明細・振込）' },
  { n: 20, check: 'public.hp_appointments.via', title: '予約が、どこから入ったか' },
  { n: 21, check: 'public.hp_appointments.party', title: '予約の人数と席の数・予約だけのページ' },
];
/** 90_newdb_changes.sql から「-- ── N.」の段だけを切り出す（次の段か、最後の commit の前まで） */
export function sectionOf(text, n) {
  const start = text.indexOf(`-- ── ${n}. `);
  if (start < 0) return null;
  const rest = text.slice(start);
  const next = rest.slice(1).search(/^-- ── \d+\. /m);
  const end = next >= 0 ? next + 1 : rest.lastIndexOf('commit;');
  return rest.slice(0, end < 0 ? undefined : end).trim() + '\n';
}
const ISSUER = 'https://larubot.tokyo';
const TEMP_DESC = 'LARU HP setup (temporary)';
// 試すときだけ（tools/isolated/render-setup）：Render の API と IP を答える先を、この機械の中の偽物に向ける。127.0.0.1 だけ
const TEST_BASE = process.env.LARU_SETUP_TEST_BASE || '';
if (TEST_BASE && !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(TEST_BASE)) { console.error('LARU_SETUP_TEST_BASE は http://127.0.0.1:<番号> だけ'); process.exit(2); }
const API_BASE = TEST_BASE ? `${TEST_BASE}/v1` : 'https://api.render.com/v1';
const IP_URL = TEST_BASE ? `${TEST_BASE}/ip` : 'https://api.ipify.org';

const KEY = (process.env.LARU_RENDER_API_KEY || '').trim();
delete process.env.LARU_RENDER_API_KEY;

/* ── 秘密の値は、どの出力からも消す ── */
const SECRETS = new Set();
const secret = (v) => { if (typeof v === 'string' && v.length >= 6) SECRETS.add(v); return v; };
secret(KEY);
function redact(s) {
  let t = String(s ?? '');
  for (const v of SECRETS) t = t.split(v).join('［秘密］');
  return t;
}

const lines = [];
function log(msg) {
  const m = redact(msg);
  lines.push(`${new Date().toISOString()} ${m}`);
  console.log(m);
}
function writeStatus(head) {
  if (!STATUS) return;
  try { fs.writeFileSync(STATUS, redact(`${new Date().toISOString()} ${head}\n${lines.join('\n')}\n`), { mode: 0o600 }); } catch { /* 状況のファイルが書けなくても続ける */ }
}
class Stop extends Error {}
const stop = (msg) => { throw new Stop(msg); };

/* ── Render の API ── */
async function api(method, p, body) {
  let res;
  try {
    res = await fetch(`${API_BASE}${p}`, {
      method,
      headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    stop(`Render の API に届きません（${method} ${p}）：${e?.cause?.code || e?.message || 'network'}`);
  }
  const text = await res.text();
  if (!res.ok) {
    let why = '';
    try { why = JSON.parse(text)?.message || ''; } catch { /* JSON でない */ }
    stop(`Render の API が断りました（${method} ${p}）：${res.status} ${String(why).slice(0, 200)}`);
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { stop(`Render の API の答えが読めません（${method} ${p}）`); }
}

const putEnv = (serviceId, key, value) => api('PUT', `/services/${serviceId}/env-vars/${encodeURIComponent(key)}`, { value });

/* ── psql ── */
let pgEnv = null;
function psql(sql, { single = false, tuples = false, env = pgEnv } = {}) {
  const args = ['-X', '-q', '-v', 'ON_ERROR_STOP=1'];
  if (tuples) args.push('-A', '-t');
  if (single) args.push('-1');
  args.push('-f', '-');
  const r = spawnSync(PSQL, args, { input: sql, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
  if (r.error) stop(`psql を動かせません：${r.error.code || r.error.message}`);
  if (r.status !== 0) {
    const err = new Stop(`psql が失敗しました：${redact((r.stderr || '').trim()).slice(-900)}`);
    err.psql = true;
    throw err;
  }
  return r.stdout || '';
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── 秘密の値を作る ── */
function scramVerifier(password, iterations = 4096) {
  const salt = crypto.randomBytes(16);
  const salted = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
  const clientKey = crypto.createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = crypto.createHash('sha256').update(clientKey).digest();
  const serverKey = crypto.createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}
function newHpJwks() {
  const kid = `laru-hp-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${crypto.randomBytes(3).toString('hex')}`;
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...privateKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' };
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.x || !jwk.y) stop('HP の鍵を作れませんでした');
  return { kid, value: JSON.stringify({ keys: [jwk] }) };
}

/* ── 本体 ── */
let restoreAllowList = null;
async function main() {
  if (!KEY) stop('Render の API キーがありません');
  if (!/^dpg-[a-z0-9]+-a$/.test(PG_ID)) stop('--postgres が DB の ID（dpg-…-a）ではありません');
  if (!/^srv-[a-z0-9]+$/.test(PGRST_ID) || !/^srv-[a-z0-9]+$/.test(HP_ID)) stop('--pgrst・--hp がサービスの ID（srv-…）ではありません');
  if (!/^http:\/\/[a-z0-9.-]+:\d{2,5}$/.test(PGRST_URL)) stop('--pgrst-url が http://<内部の名前>:<番号> の形ではありません');
  const sql = (f) => fs.readFileSync(path.join(SQL_DIR, f), 'utf8');
  for (const f of ['00_bootstrap.sql', 'newdb_schema.sql', '99_default_privileges.sql', '98_render_owner.sql', '95_checks.sql', '90_newdb_changes.sql']) {
    if (!fs.existsSync(path.join(SQL_DIR, f))) stop(`SQL がありません：${f}`);
  }

  // 0. 宛先を確かめる（取り違えたら何もしない）
  const hp = await api('GET', `/services/${HP_ID}`);
  if (hp?.name !== 'laruvisona-corp-site') stop(`HP のサービスが想定と違います（${hp?.name}）`);
  const pgrst = await api('GET', `/services/${PGRST_ID}`);
  if (pgrst?.type !== 'private_service' || !String(pgrst?.name || '').startsWith('laru-hp-postgrest')) stop(`PostgREST のサービスが想定と違います（${pgrst?.type} ${pgrst?.name}）`);
  const pg = await api('GET', `/postgres/${PG_ID}`);
  if (pg?.name !== 'laru-hp-db') stop(`DB が想定と違います（${pg?.name}）`);
  if (pg?.status !== 'available') stop(`DB がまだ使えません（${pg?.status}）`);
  log(`宛先：HP ${hp.name}・PostgREST ${pgrst.name}・DB ${pg.name}（PostgreSQL ${pg.version}・${pg.region}）`);

  // 1. DB の接続情報（パスワードはメモリにだけ）
  const conn = await api('GET', `/postgres/${PG_ID}/connection-info`);
  secret(conn?.password); secret(conn?.externalConnectionString); secret(conn?.internalConnectionString);
  let ext, int;
  try { ext = new URL(conn.externalConnectionString); int = new URL(conn.internalConnectionString); } catch { stop('DB の接続情報が読めません'); }
  const dbName = decodeURIComponent(ext.pathname.replace(/^\//, ''));
  const owner = decodeURIComponent(ext.username);
  pgEnv = {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8',
    PGHOST: ext.hostname, PGPORT: ext.port || '5432', PGUSER: owner, PGPASSWORD: conn.password, PGDATABASE: dbName,
    PGSSLMODE: 'require', PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'laru-hp-setup', PGOPTIONS: '-c client_min_messages=warning',
  };

  // 2. この Mac の IP だけを一時的に許す（終わったら必ず戻す）
  let ip = '';
  try { ip = (await (await fetch(IP_URL)).text()).trim(); } catch { /* 下で止める */ }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) stop('この Mac の IP（IPv4）が分かりません');
  const base = (pg.ipAllowList || []).filter((e) => e?.description !== TEMP_DESC).map((e) => ({ cidrBlock: e.cidrBlock, description: e.description || '' }));
  restoreAllowList = async () => {
    await api('PATCH', `/postgres/${PG_ID}`, { ipAllowList: base });
    restoreAllowList = null;
    log(`DB の外からの接続：元に戻しました（許可 ${base.length} 件）`);
  };
  await api('PATCH', `/postgres/${PG_ID}`, { ipAllowList: [...base, { cidrBlock: `${ip}/32`, description: TEMP_DESC }] });
  log('DB の外からの接続：この Mac の IP（/32）だけを一時的に許しました');
  let reached = false;
  for (let i = 0; i < 36 && !reached; i++) {
    try { reached = psql('select 1', { tuples: true }).trim() === '1'; } catch (e) { if (!e.psql) throw e; await sleep(5000); }
  }
  if (!reached) stop('DB につながりません（3 分待ちました）');

  // 3. 今の DB の形と、管理用の利用者の権限
  const info = JSON.parse(psql(`
    select json_build_object(
      'user', current_user, 'super', r.rolsuper, 'createrole', r.rolcreaterole, 'bypassrls', r.rolbypassrls,
      'version', current_setting('server_version'),
      'btree_gist', exists (select 1 from pg_available_extensions where name = 'btree_gist'),
      'roles', (select coalesce(json_agg(rolname order by rolname), '[]'::json) from pg_roles
                where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')),
      'ext', exists (select 1 from pg_extension where extname = 'btree_gist'),
      'schema', to_regclass('public.profiles') is not null and to_regclass('public.laruhp_company_plans') is not null,
      'defacl', exists (select 1 from pg_default_acl where defaclnamespace = 'public'::regnamespace and defaclrole = current_user::regrole)
    ) from pg_roles r where r.rolname = current_user`, { tuples: true }).trim());
  log(`DB：PostgreSQL ${info.version}・管理用の利用者 superuser=${info.super} createrole=${info.createrole} bypassrls=${info.bypassrls}・btree_gist ${info.btree_gist ? 'あり' : 'なし'}`);
  log(`DB の今：役割 ${info.roles.length}/4・btree_gist ${info.ext ? '入っている' : 'まだ'}・表 ${info.schema ? 'ある' : 'まだ'}・既定の権限 ${info.defacl ? 'ある' : 'まだ'}`);
  if (info.roles.length < 4 && !info.createrole && !info.super) stop('管理用の利用者に役割を作る権限（CREATEROLE）がありません');
  if (!info.btree_gist) stop('この DB では btree_gist が使えません');

  // 4. SQL を当てる（当たっている所は飛ばす。1 本ずつ 1 つのトランザクション）
  if (info.roles.length < 4 || !info.ext) { psql(sql('00_bootstrap.sql'), { single: true }); log('当てた：00_bootstrap.sql（役割・拡張）'); }
  else log('飛ばした：00_bootstrap.sql（当たっている）');
  if (!info.schema) {
    // \restrict・\unrestrict は pg_dump が付ける psql の安全の印。自分で作ったファイルなので外して、古い psql でも読めるようにする
    const body = sql('newdb_schema.sql').split('\n').filter((l) => !/^\\(un)?restrict\b/.test(l)).join('\n');
    psql(body, { single: true });
    log('当てた：newdb_schema.sql（表・関数・RLS・権限）');
  } else log('飛ばした：newdb_schema.sql（当たっている）');
  // 4-2. あとから足した段（その段の表があれば飛ばす。1 段ずつ 1 つのトランザクション）
  const changes = sql('90_newdb_changes.sql');
  let addedLater = false;
  for (const s of LATER_SECTIONS) {
    // 表で見る段と、列で見る段（表の名前のあとに、列の名前）
    const [schema, table, column] = s.check.split('.');
    const have = psql(column
      ? `select exists (select 1 from information_schema.columns where table_schema = '${schema}' and table_name = '${table}' and column_name = '${column}')`
      : `select to_regclass('${s.check}') is not null`, { tuples: true }).trim() === 't';
    if (have) { log(`飛ばした：90 の ${s.n}（${s.title}・当たっている）`); continue; }
    const body = sectionOf(changes, s.n);
    if (!body) stop(`90 の ${s.n} が見つかりません`);
    psql(body, { single: true });
    addedLater = true;
    log(`当てた：90 の ${s.n}（${s.title}）`);
  }
  // 動いている PostgREST は、起動したときの表の一覧を覚えている。表を足したら読み直させる（2026-12-16：
  // 本番で 14 を当てたあと読み直さず、アプリ内課金の表が PostgREST から見えなかった。pgrst の通知を聞いている）
  if (addedLater) {
    psql(`notify pgrst, 'reload schema';`);
    log('PostgREST に表の一覧の読み直しを知らせた（notify pgrst）');
  }
  if (!info.defacl) { psql(sql('99_default_privileges.sql'), { single: true }); log('当てた：99_default_privileges.sql（既定の権限）'); }
  else log('飛ばした：99_default_privileges.sql（当たっている）');
  const owners = JSON.parse(psql(`
    select json_build_object(
      'sr_bypassrls', (select rolbypassrls from pg_roles where rolname = 'service_role'),
      'not_sr', (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and relowner <> 'service_role'::regrole),
      'fn_not_sr', (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and p.proowner <> 'service_role'::regrole
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')))`,
  { tuples: true }).trim());
  // 関数だけを足した段（90 の 21 など）でも、持ち主をそろえる
  if (!owners.sr_bypassrls && owners.not_sr + owners.fn_not_sr > 0) {
    psql(sql('98_render_owner.sql'), { single: true });
    log('当てた：98_render_owner.sql（service_role に BYPASSRLS が無いので、表・関数の持ち主を service_role に）');
  } else log(`飛ばした：98_render_owner.sql（service_role の BYPASSRLS=${owners.sr_bypassrls}・持ち主が違う表 ${owners.not_sr}・関数 ${owners.fn_not_sr}）`);

  // 5. 当てたあとの確かめ（95_checks.sql の A〜C：読むだけ。D 以降の振る舞いの確かめは隔離環境で行う）
  const checks = sql('95_checks.sql').split(/^-- ── D\./m)[0];
  const out = psql(checks, { tuples: true }).split('\n').filter((l) => /^(OK|NG)\|/.test(l));
  const ng = out.filter((l) => l.startsWith('NG|'));
  const counts = JSON.parse(psql(`
    select json_build_object(
      'tables', (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')),
      'functions', (select count(*) from pg_proc where pronamespace in ('public'::regnamespace, 'auth'::regnamespace)),
      'policies', (select count(*) from pg_policy),
      'triggers', (select count(*) from pg_trigger where not tgisinternal))`, { tuples: true }).trim());
  log(`確かめ：${out.length - ng.length} OK／${ng.length} NG（表 ${counts.tables}・関数 ${counts.functions}・RLS の決まり ${counts.policies}・トリガー ${counts.triggers}）`);
  for (const l of ng) log(`  ${l}`);
  if (out.length === 0 || ng.length) stop('当てたあとの確かめが通りません');

  if (MIGRATE_ONLY) {
    log('表を足すだけ（--migrate-only）：秘密の値・PostgREST・HP の環境変数には触れていません');
    // 前の紹介のしくみ（2026-12-28 に、90 の 19 へまとめた）の控えが残っているか。件数だけ
    log(`前の紹介の控え：${psql(`select (select count(*) from public.referrals) || ' 件・紹介で登録した人 ' || (select count(*) from public.profiles where referred_by is not null) || ' 人'`, { tuples: true }).trim()}`);
    await restoreAllowList();
    const done = await api('GET', `/postgres/${PG_ID}`);
    log(`DB の外からの接続の許可：${(done?.ipAllowList || []).length} 件`);
    return;
  }

  // 6. authenticator のパスワード（毎回作り直す。DB には SCRAM の形で渡す）
  const authPw = secret(crypto.randomBytes(32).toString('hex'));
  const verifier = secret(scramVerifier(authPw));
  psql(`alter role authenticator with login password '${verifier}';`);
  const asAuth = psql('select current_user', { tuples: true, env: { ...pgEnv, PGUSER: 'authenticator', PGPASSWORD: authPw } }).trim();
  if (asAuth !== 'authenticator') stop('authenticator でつなげません');
  log('authenticator：新しいパスワードでつながることを確かめた');

  // 7. PostgREST：DB の URI と内部トークンの鍵を入れて配備し、DB につながるまで待つ
  const jwtSecret = secret(crypto.randomBytes(48).toString('base64url'));
  const dbUri = secret(`postgres://authenticator:${authPw}@${int.hostname}:${int.port || '5432'}/${encodeURIComponent(dbName)}`);
  await putEnv(PGRST_ID, 'PGRST_DB_URI', dbUri);
  await putEnv(PGRST_ID, 'PGRST_JWT_SECRET', jwtSecret);
  log('PostgREST：PGRST_DB_URI・PGRST_JWT_SECRET を入れた');
  const started = Date.now();
  const created = await api('POST', `/services/${PGRST_ID}/deploys`, {});
  let deployId = created?.id || '';
  let st = created?.status || '';
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    if (!deployId) {
      const list = await api('GET', `/services/${PGRST_ID}/deploys?limit=1`);
      const d = list?.[0]?.deploy;
      if (d && Date.parse(d.createdAt) >= started - 60_000) deployId = d.id;
      continue;
    }
    st = (await api('GET', `/services/${PGRST_ID}/deploys/${deployId}`))?.status || '';
    if (['live', 'build_failed', 'update_failed', 'canceled', 'deactivated', 'pre_deploy_failed'].includes(st)) break;
  }
  log(`PostgREST の配備：${deployId || '（ID 不明）'} ${st || '（状態不明）'}`);
  if (st !== 'live') stop('PostgREST の配備が live になりません');
  let sessions = 0;
  for (let i = 0; i < 24 && sessions === 0; i++) {
    sessions = Number(psql(`select count(*) from pg_stat_activity where usename = 'authenticator'`, { tuples: true }).trim()) || 0;
    if (!sessions) await sleep(5000);
  }
  log(`PostgREST から DB へのつながり：${sessions} 本`);
  if (!sessions) stop('PostgREST が DB につながっていません（2 分待ちました）');

  // 8. HP のサービスの環境変数（配備しない）。HP の今の環境変数の値は読まない（本番の秘密の値に触れない）。
  //    HP の鍵とセッションの鍵は、まだ誰も使っていない（larubot へ JWKS を知らせる前・LARU アカウントの形に切り替える前）ので、
  //    流すたびに作り直してよい。知らせたあとに流し直すときは --keep-hp-keys で今のものを残す
  const keepHpKeys = argv.includes('--keep-hp-keys');
  await putEnv(HP_ID, 'LARUBOT_ISSUER', ISSUER);
  await putEnv(HP_ID, 'LARUHP_PGRST_URL', PGRST_URL);
  await putEnv(HP_ID, 'LARUHP_PGRST_JWT_SECRET', jwtSecret);
  const set = ['LARUBOT_ISSUER', 'LARUHP_PGRST_URL', 'LARUHP_PGRST_JWT_SECRET'];
  let kidNote = '（今のものをそのまま）';
  if (!keepHpKeys) {
    const k = newHpJwks();
    secret(k.value);
    await putEnv(HP_ID, 'LARU_HP_PRIVATE_JWKS', k.value);
    await putEnv(HP_ID, 'LARU_HP_SESSION_KEY', secret(crypto.randomBytes(32).toString('base64url')));
    set.push('LARU_HP_PRIVATE_JWKS', 'LARU_HP_SESSION_KEY');
    kidNote = `kid=${k.kid}`;
  }
  log(`HP の環境変数：${set.join('・')} を入れた（配備はしていない・LARUHP_ACCOUNTS は入れていない）。HP の鍵 ${kidNote}`);

  // 9. DB の外からの接続を元に戻す
  await restoreAllowList();
  const after = await api('GET', `/postgres/${PG_ID}`);
  log(`DB の外からの接続の許可：${(after?.ipAllowList || []).length} 件`);
}

async function finish(code, head) {
  if (restoreAllowList) {
    try { await restoreAllowList(); } catch (e) { log(`注意：DB の外からの接続を元に戻せませんでした：${e.message}（Render の画面の Networking で、この Mac の IP の行を消してください）`); head += '・IP の許可が残っている'; }
  }
  writeStatus(head);
  process.exit(code);
}
process.on('SIGINT', () => { log('止めました（Ctrl-C）'); finish(130, 'FAILED 途中で止めた'); });
process.on('SIGTERM', () => { log('止めました'); finish(143, 'FAILED 途中で止めた'); });
process.on('SIGHUP', () => { log('止めました（窓が閉じられた）'); finish(129, 'FAILED 途中で止めた'); });
process.on('unhandledRejection', (e) => { log(`止めました：${e instanceof Stop ? e.message : '想定していない誤り'}`); finish(1, 'FAILED'); });

writeStatus('RUNNING');
main().then(
  () => finish(0, 'DONE'),
  (e) => { log(`止めました：${e instanceof Stop ? e.message : `想定していない誤り（${redact(e?.name || '')}）`}`); finish(1, 'FAILED'); },
);
