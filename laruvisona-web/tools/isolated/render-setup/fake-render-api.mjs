#!/usr/bin/env node
// 偽物の Render API。supabase/newdb/render/setup.mjs（本番の新しい DB と PostgREST を整える手順）を、
// この機械の中だけで試すために使う（tools/isolated/render-setup/check.sh から起動）。2026-12-16
// 本物の Render・larubot・Stripe にはつながない。値はすべて試しのもの。
//
//   node fake-render-api.mjs --port 55470 --state <置き場所> --key <試しの API キー> --pg-port 55462 \
//        --owner-password <試しのパスワード> --postgrest <PostgREST の場所> --pgrst-port 55463 [--fail-put <環境変数の名前>]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const PORT = Number(opt('port', '55470'));
const STATE = opt('state');
const KEY = opt('key');
const PG_PORT = Number(opt('pg-port', '55462'));
const OWNER_PW = opt('owner-password');
const POSTGREST = opt('postgrest');
const PGRST_PORT = Number(opt('pgrst-port', '55463'));
const FAIL_PUT = opt('fail-put', '');

const IDS = { hp: 'srv-hptest0001', pgrst: 'srv-pgrsttest01', pg: 'dpg-dbtest0001-a' };
const S = {
  ids: IDS,
  allowList: [],
  allowListHistory: [],
  env: {
    [IDS.hp]: {},
    [IDS.pgrst]: { PGRST_DB_SCHEMAS: 'public', PGRST_DB_POOL: '5', PGRST_JWT_AUD: 'laru-hp-internal', PGRST_SERVER_PORT: String(PGRST_PORT) },
  },
  puts: [],
  deploys: {},
  deployOrder: [],
  violations: [],
  unauthorized: 0,
};
// 前の回の状態（DB の許可・環境変数）を引き継ぐ（本物の Render と同じく、流し直しても消えない）
const SAVED = path.join(STATE, 'fake-render-state.json');
if (fs.existsSync(SAVED)) {
  const prev = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
  S.allowList = prev.allowList; S.env = prev.env;
}
const save = () => fs.writeFileSync(SAVED, JSON.stringify({ allowList: S.allowList, env: S.env }), { mode: 0o600 });

let pgrstProc = null;
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
async function restartPostgrest(dep) {
  if (pgrstProc) {
    const old = pgrstProc; pgrstProc = null;
    old.kill('SIGTERM');
    for (let i = 0; i < 40 && await portOpen(PGRST_PORT); i++) await new Promise((r) => setTimeout(r, 100));
  }
  const log = fs.openSync(path.join(STATE, 'postgrest.log'), 'a');
  const env = { PATH: process.env.PATH, ...S.env[IDS.pgrst] };
  const p = spawn(POSTGREST, [], { env, stdio: ['ignore', log, log] });
  pgrstProc = p;
  let exited = false;
  p.once('exit', () => { exited = true; if (S.deploys[dep].status !== 'live') S.deploys[dep].status = 'update_failed'; });
  for (let i = 0; i < 200 && !exited; i++) {
    if (await portOpen(PGRST_PORT)) { S.deploys[dep].status = 'live'; return; }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!exited) S.deploys[dep].status = 'update_failed';
}

function send(res, status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json' });
  res.end(text);
}
async function readJson(req) {
  let raw = '';
  for await (const c of req) raw += c;
  if (!raw) return undefined;
  return JSON.parse(raw);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const p = u.pathname;
    if (req.method === 'GET' && p === '/ip') return send(res, 200, '127.0.0.1');
    if (req.method === 'GET' && p === '/debug/state') return send(res, 200, S);
    if (!p.startsWith('/v1/')) return send(res, 404, { message: 'not found' });
    if (req.headers.authorization !== `Bearer ${KEY}`) { S.unauthorized++; return send(res, 401, { message: 'unauthorized' }); }
    let m;
    if (req.method === 'GET' && (m = /^\/v1\/services\/([^/]+)$/.exec(p))) {
      if (m[1] === IDS.hp) return send(res, 200, { id: IDS.hp, name: 'laruvisona-corp-site', type: 'web_service' });
      if (m[1] === IDS.pgrst) return send(res, 200, { id: IDS.pgrst, name: 'laru-hp-postgrest-test', type: 'private_service' });
      return send(res, 404, { message: 'not found' });
    }
    if ((m = /^\/v1\/postgres\/([^/]+)(\/connection-info)?$/.exec(p)) && m[1] === IDS.pg) {
      if (req.method === 'GET' && !m[2]) return send(res, 200, { id: IDS.pg, name: 'laru-hp-db', status: 'available', version: '16', region: 'local', ipAllowList: S.allowList });
      if (req.method === 'GET' && m[2]) {
        return send(res, 200, {
          password: OWNER_PW,
          internalConnectionString: `postgresql://render_owner:${OWNER_PW}@127.0.0.1:${PG_PORT}/laru_hp_db`,
          externalConnectionString: `postgresql://render_owner:${OWNER_PW}@localhost:${PG_PORT}/laru_hp_db`,
          psqlCommand: `PGPASSWORD=${OWNER_PW} psql -h localhost render_owner laru_hp_db`,
        });
      }
      if (req.method === 'PATCH' && !m[2]) {
        const b = await readJson(req);
        const list = b?.ipAllowList;
        if (!Array.isArray(list) || list.some((e) => typeof e?.cidrBlock !== 'string' || typeof e?.description !== 'string')) {
          return send(res, 400, { message: 'ipAllowList の形が違う' });
        }
        S.allowList = list; S.allowListHistory.push(list); save();
        return send(res, 200, { id: IDS.pg, name: 'laru-hp-db', status: 'available', ipAllowList: S.allowList });
      }
    }
    if (req.method === 'PUT' && (m = /^\/v1\/services\/([^/]+)\/env-vars\/([^/]+)$/.exec(p)) && S.env[m[1]]) {
      const key = decodeURIComponent(m[2]);
      const b = await readJson(req);
      if (typeof b?.value !== 'string') return send(res, 400, { message: 'value が無い' });
      if (key === FAIL_PUT) return send(res, 500, { message: '試しの失敗' });
      S.env[m[1]][key] = b.value; S.puts.push({ service: m[1], key }); save();
      return send(res, 200, { key, value: b.value });
    }
    if ((m = /^\/v1\/services\/([^/]+)\/deploys(?:\/([^/]+))?$/.exec(p))) {
      if (m[1] !== IDS.pgrst) { S.violations.push(`${req.method} ${p}`); return send(res, 400, { message: 'このサービスは配備しない約束' }); }
      if (req.method === 'POST' && !m[2]) {
        await readJson(req);
        const id = `dep-test${S.deployOrder.length + 1}`;
        S.deploys[id] = { id, status: 'update_in_progress', createdAt: new Date().toISOString() };
        S.deployOrder.push(id);
        restartPostgrest(id);
        return send(res, 201, S.deploys[id]);
      }
      if (req.method === 'GET' && m[2]) return S.deploys[m[2]] ? send(res, 200, S.deploys[m[2]]) : send(res, 404, { message: 'not found' });
      if (req.method === 'GET') return send(res, 200, S.deployOrder.slice(-1).map((id) => ({ deploy: S.deploys[id], cursor: id })));
    }
    S.violations.push(`想定外 ${req.method} ${p}`);
    return send(res, 404, { message: 'not found' });
  } catch (e) {
    return send(res, 500, { message: String(e?.message || e) });
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`偽物の Render API：http://127.0.0.1:${PORT}`));
const shutdown = () => { if (pgrstProc) pgrstProc.kill('SIGTERM'); server.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
