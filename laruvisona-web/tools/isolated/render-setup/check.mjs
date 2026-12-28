#!/usr/bin/env node
// setup.mjs を流したあとの確かめ（tools/isolated/render-setup/check.sh から呼ぶ）。2026-12-16
//   node check.mjs <場面> --state <置き場所> --api http://127.0.0.1:55470 --pgrst http://127.0.0.1:55463 \
//        --out <setup.mjs の出力> --status <状況のファイル> --rc <終わりの番号> --key <試しの API キー> --owner-password <…> [--prev <前の秘密の控え>]
// 場面：wrong-key・first・rerun・migrate・migrate-21・fail-midway
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [scene, ...argv] = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const API = opt('api');
const PGRST = opt('pgrst');
const OUT = fs.readFileSync(opt('out'), 'utf8');
const STATUS = fs.existsSync(opt('status')) ? fs.readFileSync(opt('status'), 'utf8') : '';
const RC = Number(opt('rc'));
const KEY = opt('key');
const OWNER_PW = opt('owner-password');
const PREV = opt('prev');
const PSQL_SUPER = opt('psql-super');   // postgres（superuser）で読むための psql の引数（空白区切り）
const PG_LOG = opt('pg-log');

let ok = 0;
const failures = [];
function check(name, fn) {
  try { fn(); ok++; console.log(`OK｜${scene}｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${scene}｜${name}｜${e.message}`); }
}
async function acheck(name, fn) {
  try { await fn(); ok++; console.log(`OK｜${scene}｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${scene}｜${name}｜${e.message}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => assert(a === b, `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

const S = await (await fetch(`${API}/debug/state`)).json();
const hpEnv = S.env[S.ids.hp];
const pgEnv = S.env[S.ids.pgrst];
const superSql = (sql) => execFileSync('bash', ['-c', `${PSQL_SUPER} -At -c "$1"`, '_', sql], { encoding: 'utf8' }).trim();

function hs256(payload, secret) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${b({ alg: 'HS256', typ: 'JWT' })}.${b(payload)}`;
  return `${input}.${crypto.createHmac('sha256', secret).update(input).digest('base64url')}`;
}
const serviceToken = (secret) => { const now = Math.floor(Date.now() / 1000); return hs256({ role: 'service_role', aud: 'laru-hp-internal', iss: 'laru-hp', iat: now, exp: now + 60 }, secret); };

// どの場面でも：秘密の値が、画面の出力と状況のファイルに出ていない
const secrets = [KEY, OWNER_PW];
for (const v of [pgEnv.PGRST_DB_URI, pgEnv.PGRST_JWT_SECRET, hpEnv.LARUHP_PGRST_JWT_SECRET, hpEnv.LARU_HP_PRIVATE_JWKS, hpEnv.LARU_HP_SESSION_KEY]) if (v) secrets.push(v);
let authPw = '';
if (pgEnv.PGRST_DB_URI) { authPw = decodeURIComponent(new URL(pgEnv.PGRST_DB_URI).password); secrets.push(authPw); }
let jwk = null;
if (hpEnv.LARU_HP_PRIVATE_JWKS) { jwk = JSON.parse(hpEnv.LARU_HP_PRIVATE_JWKS).keys[0]; secrets.push(jwk.d); }
check('秘密の値（API キー・DB のパスワード・authenticator のパスワード・内部トークンの鍵・HP の秘密鍵・セッションの鍵）が出力と状況のファイルに無い', () => {
  for (const v of secrets) {
    assert(!OUT.includes(v), `出力に秘密の値（${v.length} 文字）`);
    assert(!STATUS.includes(v), `状況のファイルに秘密の値（${v.length} 文字）`);
  }
});
check('HP のサービスは配備しない・想定外の API を呼ばない', () => eq(S.violations.length, 0, `想定外 ${S.violations.join(' / ')}`));
check('最後に、DB の外からの接続の許可が空（元どおり）', () => eq(S.allowList.length, 0, '許可の数'));

if (scene === 'wrong-key') {
  check('キーが違えば止まる（FAILED）', () => { assert(RC !== 0, '終わりの番号が 0'); assert(/ FAILED/.test(STATUS.split('\n')[0]), '状況が FAILED でない'); });
  check('DB の外からの接続は一度も開けていない', () => eq(S.allowListHistory.length, 0, '許可の変更の回数'));
  check('環境変数を 1 つも入れていない', () => eq(S.puts.length, 0, '入れた数'));
}

if (scene === 'first' || scene === 'rerun') {
  check('終わりの番号 0・状況 DONE', () => { eq(RC, 0, '終わりの番号'); assert(/ DONE$/.test(STATUS.split('\n')[0]), `状況：${STATUS.split('\n')[0]}`); });
  check('DB の外からの接続：この機械の IP（/32）だけを開けて、最後に閉じた', () => {
    const h = S.allowListHistory.slice(-2);
    eq(h.length, 2, '許可の変更の回数');
    eq(JSON.stringify(h[0]), JSON.stringify([{ cidrBlock: '127.0.0.1/32', description: 'LARU HP setup (temporary)' }]), '開けたとき');
    eq(JSON.stringify(h[1]), '[]', '閉じたとき');
  });
  check('入れた環境変数：PostgREST は 2 つ・HP は 5 つ（LARUHP_ACCOUNTS は入れない）', () => {
    const pg = S.puts.filter((x) => x.service === S.ids.pgrst).map((x) => x.key).sort().join(',');
    const hp = [...new Set(S.puts.filter((x) => x.service === S.ids.hp).map((x) => x.key))].sort().join(',');
    assert(pg.startsWith('PGRST_DB_URI,PGRST_JWT_SECRET'), `PostgREST：${pg}`);
    eq(hp, 'LARUBOT_ISSUER,LARUHP_PGRST_JWT_SECRET,LARUHP_PGRST_URL,LARU_HP_PRIVATE_JWKS,LARU_HP_SESSION_KEY', 'HP');
    assert(!('LARUHP_ACCOUNTS' in hpEnv), 'LARUHP_ACCOUNTS が入った');
  });
  check('値の形：issuer・PostgREST の URL・内部トークンの鍵（両方で同じ・32 文字以上）・HP の鍵（ES256・kid）・セッションの鍵（32 バイト）', () => {
    eq(hpEnv.LARUBOT_ISSUER, 'https://larubot.tokyo', 'LARUBOT_ISSUER');
    eq(hpEnv.LARUHP_PGRST_URL, PGRST, 'LARUHP_PGRST_URL');
    eq(hpEnv.LARUHP_PGRST_JWT_SECRET, pgEnv.PGRST_JWT_SECRET, '内部トークンの鍵');
    assert(pgEnv.PGRST_JWT_SECRET.length >= 32, '内部トークンの鍵が短い');
    assert(jwk && jwk.kty === 'EC' && jwk.crv === 'P-256' && jwk.d && jwk.x && jwk.y && jwk.alg === 'ES256' && jwk.use === 'sig', 'HP の鍵の形');
    assert(/^laru-hp-\d{8}-[0-9a-f]{6}$/.test(jwk.kid), `kid：${jwk.kid}`);
    crypto.createPrivateKey({ key: jwk, format: 'jwk' });
    eq(Buffer.from(hpEnv.LARU_HP_SESSION_KEY, 'base64url').length, 32, 'セッションの鍵の長さ');
    const u = new URL(pgEnv.PGRST_DB_URI);
    eq(u.username, 'authenticator', 'DB の URI の利用者');
    eq(u.hostname, '127.0.0.1', 'DB の URI は内側の名前');
  });
  check('DB：authenticator のパスワードは SCRAM で置かれ、平文は DB の記録（log_statement=all）にも無い', () => {
    assert(superSql("select rolpassword from pg_authid where rolname = 'authenticator'").startsWith('SCRAM-SHA-256$4096:'), 'SCRAM でない');
    assert(!fs.readFileSync(PG_LOG, 'utf8').includes(authPw), 'DB の記録に平文のパスワード');
  });
  check('DB：表の持ち主は service_role（BYPASSRLS の無い Render の形）・RLS はどの表も有効', () => {
    eq(superSql("select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p') and relowner <> 'service_role'::regrole"), '0', '持ち主が違う表');
    eq(superSql("select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p') and not relrowsecurity"), '0', 'RLS の無い表');
    eq(superSql("select rolbypassrls from pg_roles where rolname = 'service_role'"), 'f', 'service_role の BYPASSRLS');
  });
  await acheck('PostgREST：新しい鍵の service_role のトークンで読める。トークンなしは 401', async () => {
    const r = await fetch(`${PGRST}/laruhp_security_events?select=jti`, { headers: { Authorization: `Bearer ${serviceToken(pgEnv.PGRST_JWT_SECRET)}` } });
    eq(r.status, 200, '新しい鍵');
    eq(JSON.stringify(await r.json()), '[]', '中身');
    eq((await fetch(`${PGRST}/laruhp_security_events?select=jti`)).status, 401, 'トークンなし');
  });
}

if (scene === 'first') {
  check('SQL を 4 本とも当てた', () => {
    for (const f of ['00_bootstrap.sql', 'newdb_schema.sql', '99_default_privileges.sql', '98_render_owner.sql']) assert(OUT.includes(`当てた：${f}`), `${f} を当てていない`);
    assert(/確かめ：\d+ OK／0 NG/.test(OUT), '確かめの行が無い');
  });
}

if (scene === 'rerun') {
  const prev = JSON.parse(fs.readFileSync(PREV, 'utf8'));
  check('流し直し：SQL は当たっている所を飛ばす', () => {
    for (const f of ['00_bootstrap.sql', 'newdb_schema.sql', '99_default_privileges.sql', '98_render_owner.sql']) assert(OUT.includes(`飛ばした：${f}`), `${f} を飛ばしていない`);
  });
  check('流し直し：authenticator のパスワード・内部トークンの鍵・HP の鍵は作り直される', () => {
    assert(prev.dbUri !== pgEnv.PGRST_DB_URI, 'DB の URI が同じ');
    assert(prev.jwt !== pgEnv.PGRST_JWT_SECRET, '内部トークンの鍵が同じ');
    assert(prev.kid !== jwk.kid, 'kid が同じ');
  });
  await acheck('流し直し：前の内部トークンの鍵は、もう通らない（401）', async () => {
    const r = await fetch(`${PGRST}/laruhp_security_events?select=jti`, { headers: { Authorization: `Bearer ${serviceToken(prev.jwt)}` } });
    eq(r.status, 401, '前の鍵');
  });
}

if (scene === 'fail-midway') {
  check('途中で止まると FAILED。DB の外からの接続は、開けたあと必ず閉じる', () => {
    assert(RC !== 0, '終わりの番号が 0');
    assert(/ FAILED/.test(STATUS.split('\n')[0]), '状況が FAILED でない');
    const h = S.allowListHistory.slice(-2);
    eq(h.length, 2, '許可の変更の回数');
    eq(JSON.stringify(h[1]), '[]', '閉じたとき');
  });
  check('途中で止まると、HP の環境変数には触れない', () => eq(S.puts.filter((x) => x.service === S.ids.hp).length, 0, 'HP へ入れた数'));
}

if (scene === 'migrate-21') {
  check('90 の 21 だけ：終わりの番号 0・状況 DONE・ほかの段は飛ばす・関数の持ち主は service_role', () => {
    eq(RC, 0, '終わりの番号'); assert(/ DONE$/.test(STATUS.split('\n')[0]), `状況：${STATUS.split('\n')[0]}`);
    eq([...OUT.matchAll(/当てた：90 の (\d+)/g)].map((m) => m[1]).join(), '21', '当てた段'); assert(OUT.includes('飛ばした：90 の 20'), '20 を飛ばしていない'); assert(OUT.includes('当てた：98_render_owner.sql'), '関数の持ち主をそろえていない');
    eq(superSql("select count(*) from pg_proc where proname in ('hp_takes_bookings','hp_schedule_units','hp_schedule_slots','hp_schedule_hold','hp_schedule_change','hp_schedule_book','hp_schedule_configure') and proowner = 'service_role'::regrole"), '7', '持ち主');
  });
  check('90 の 21 だけ：superuser でも BYPASSRLS でもない役割で、空きを数えて、席の数だけ予約が入る', () => {
    const run = (q) => superSql(`set role service_role; ${q}`).split('\n').pop();
    superSql(`insert into sites (id, company_public_id, name, slug, published, settings_json, blocks_json) values ('99999999-9999-4999-8999-999999999999', 'cmp_seat', '席の店', 'seki', false, '{"bookingOnly":true}', '[]') on conflict do nothing;
      insert into hp_booking_calendars (site_id, version, config) values ('99999999-9999-4999-8999-999999999999', 1, '{"enabled":true,"step":60,"leadMinutes":0,"advanceDays":30,"cancelHours":0,"daysOff":[],"staff":[],"weekly":[[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}]],"resources":[{"id":"r","name":"2 名席","seats":2,"count":2}],"services":[{"id":"s","name":"席","duration":60,"buffer":0,"price":0,"staffIds":[],"resourceIds":["r"],"party":2,"seat":{"by":"resource"}}]}') on conflict do nothing`);
    const day = "((now() at time zone 'Asia/Tokyo')::date + 3)", start = `((${day}::timestamp + interval '10 hours') at time zone 'Asia/Tokyo')`;
    const slots = () => run(`select count(*) from hp_schedule_slots('99999999-9999-4999-8999-999999999999', ${day}, 's', null, null, 2)`), book = () => run(`select hp_schedule_book('99999999-9999-4999-8999-999999999999', jsonb_build_object('clientKey', gen_random_uuid(), 'configVersion', 1, 'serviceId', 's', 'startsAt', ${start}, 'name', 'x', 'email', 'x@example.com', 'party', 2), repeat('a', 64), repeat('b', 64))->>'party'`);
    eq(slots(), '2', '空き'); eq([book(), book()].join(), '2,2', '2 組'); eq(slots(), '1', '埋まったあと');
    let full = ''; try { book(); } catch (e) { full = String(e.message); } assert(/slot_taken/.test(full), `3 組目：${full.slice(0, 200)}`);
  });
}

if (scene === 'migrate') {
  const prev = JSON.parse(fs.readFileSync(PREV, 'utf8'));
  check('表を足すだけ：終わりの番号 0・状況 DONE・足りない段（90 の 13〜21）だけを当てた', () => {
    eq(RC, 0, '終わりの番号');
    assert(/ DONE$/.test(STATUS.split('\n')[0]), `状況：${STATUS.split('\n')[0]}`);
    for (const n of [13, 14, 15, 16, 17, 18, 19, 20, 21]) assert(OUT.includes(`当てた：90 の ${n}`), `90 の ${n} を当てていない`);
    for (const f of ['00_bootstrap.sql', 'newdb_schema.sql', '99_default_privileges.sql']) assert(OUT.includes(`飛ばした：${f}`), `${f} を飛ばしていない`);
    assert(OUT.includes('当てた：98_render_owner.sql'), '足した表の持ち主を service_role にしていない');
    assert(/確かめ：\d+ OK／0 NG/.test(OUT), '確かめの行が無い');
    assert(OUT.includes('前の紹介の控え：0 件・紹介で登録した人 0 人'), '前の紹介の控えの件数が無い');
  });
  check('表を足すだけ：足した表・関数・列がある。持ち主は service_role・RLS は有効', () => {
    eq(superSql("select count(*) from pg_class where relnamespace='public'::regnamespace and relname in ('laruhp_usage_budget','laruhp_store_accounts','laruhp_store_subscriptions','laruhp_store_credits','hp_company_payment_accounts','laruhp_company_brand','laruhp_company_admin_notes','laruhp_push_companies','laruhp_push_prefs','laruhp_ref_members','laruhp_ref_codes','laruhp_ref_clicks','laruhp_ref_customers','laruhp_ref_payouts','laruhp_ref_rewards') and relowner='service_role'::regrole and relrowsecurity"), '15', '表');
    // 90 の 19：紹介の関数（service_role だけが呼べる）・90 の 20：予約の入り口の列
    eq(superSql("select count(*) from pg_proc where proname like 'laruhp\\_ref\\_%' and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')"), '7', '紹介の関数');
    eq(superSql("select count(*) from information_schema.columns where table_name='hp_appointments' and column_name='via'"), '1', '予約の列');
    // 90 の 21：人数と答えの列・席の数だけ押さえられる鍵・新しい形の関数（前の形は残らない。service_role だけが呼べる）
    eq(superSql("select count(*) from information_schema.columns where table_name='hp_appointments' and column_name in ('party','answers')"), '2', '人数の列');
    eq(superSql("select pg_get_constraintdef(oid) from pg_constraint where conname='hp_booking_allocations_pkey'"), 'PRIMARY KEY (appointment_id, kind, unit_id)', '押さえる鍵');
    eq(superSql("select string_agg(p.oid::regprocedure::text, ' ' order by proname) from pg_proc p where proname in ('hp_takes_bookings','hp_schedule_units','hp_schedule_slots','hp_schedule_hold','hp_schedule_change') and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')"),
      'hp_schedule_change(uuid,uuid,text,text,text,timestamp with time zone,text,integer,integer) hp_schedule_hold(hp_appointments,jsonb) hp_schedule_slots(uuid,date,text,text,uuid,integer) hp_schedule_units(uuid,jsonb,jsonb,tstzrange,integer,uuid) hp_takes_bookings(uuid)', '予約の関数（21）');
    // 90 の 16：Web のセッションに、管理画面の独自ドメインの会社（lock_cid）
    eq(superSql("select count(*) from information_schema.columns where table_name='laruhp_web_sessions' and column_name='lock_cid'"), '1', 'セッションの列');
    // 90 の 15：予約の関数は、会社の口座の控えを読む（人ごとの口座は読まない）
    eq(superSql("select count(*) from pg_proc where proname in ('hp_schedule_book','hp_schedule_configure') and prosrc like '%hp_company_payment_accounts%' and prosrc not like '%from hp_payment_accounts%'"), '2', '予約の関数');
    eq(superSql("select count(*) from pg_proc where proname in ('laruhp_claim_usage_budget','laruhp_add_usage_budget')"), '2', '関数');
    // 90 の 18：端末ごとの会社の控えの関数（service_role だけが呼べる）
    eq(superSql("select count(*) from pg_proc where proname = 'laruhp_note_push_company' and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')"), '1', '端末の会社の関数');
    eq(superSql("select count(*) from information_schema.columns where table_name='laruhp_company_plans' and column_name in ('billing_source','store_ref')"), '2', '列');
  });
  check('表を足すだけ：秘密の値・PostgREST・HP の環境変数には触れない（前と同じ・入れた数 0）', () => {
    eq(S.puts.length, 0, '入れた数');
    eq(prev.dbUri, pgEnv.PGRST_DB_URI, 'DB の URI');
    eq(prev.jwt, pgEnv.PGRST_JWT_SECRET, '内部トークンの鍵');
    eq(Object.keys(S.deploys).length, 0, '配備');
  });
  check('表を足すだけ：DB の外からの接続は、開けたあと閉じた', () => {
    const h = S.allowListHistory.slice(-2);
    eq(h.length, 2, '許可の変更の回数');
    eq(JSON.stringify(h[1]), '[]', '閉じたとき');
  });
}

if (opt('save')) fs.writeFileSync(opt('save'), JSON.stringify({ dbUri: pgEnv.PGRST_DB_URI, jwt: pgEnv.PGRST_JWT_SECRET, kid: jwk?.kid }), { mode: 0o600 });
console.log(`== ${scene}：${ok} 通過／${failures.length} 失敗`);
process.exit(failures.length ? 1 : 0);
