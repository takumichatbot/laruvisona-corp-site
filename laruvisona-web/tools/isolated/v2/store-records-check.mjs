#!/usr/bin/env node
/*
  Mac の手元の StoreKit の試験で届いた取引と更新の情報（store.json）を、隔離環境の本物の HP のサーバーへ渡して、受け取れる形かを確かめる。2026-12-22
  store.json は、アプリのリポジトリの tools/isolated/native/ios-store-test（LaruStoreTest）を動かしたときの控え（hp-store-standin.mjs）
    node tools/isolated/v2/store-records-check.mjs --file store.json --state <v2 の置き場所>
  本番にも本物の App Store にもつながない（取引の環境は Xcode。受けるのは隔離環境だけ）
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330'); const PGRST = opt('pgrst', 'http://127.0.0.1:55443'); const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
for (const u of [API, PGRST, LARUBOT]) if (new URL(u).hostname !== '127.0.0.1') throw new Error('手元（127.0.0.1）だけ');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const records = JSON.parse(fs.readFileSync(opt('file', 'store.json'), 'utf8'));
const svc = async (p, init = {}) => {
  const r = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
let ng = 0; const ok = (name, cond, extra = '') => { console.log(`${cond ? 'OK  ' : 'NG  '} ${name}${cond ? '' : `　${extra}`}`); if (!cond) ng++; };

// 前の回の見本を片付けて、新しい会社と、買う前に渡した札（試験の札）を置く
const cid = `cmp_rec_${crypto.randomBytes(3).toString('hex')}`; const uid = 511;
for (const t of ['laruhp_store_subscriptions', 'laruhp_store_credits', 'laruhp_store_accounts']) await svc(`/${t}?cid=like.cmp_rec_*`, { method: 'DELETE' });
await svc('/rpc/laruhp_ensure_profile', { method: 'POST', body: JSON.stringify({ p_id: subFor(uid), p_larubot_user_id: uid, p_email: `u${uid}@example.com`, p_company_public_id: cid }) });
await fetch(`${LARUBOT}/__test/hp/company`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cid }) });
const tokens = [...new Set(records.map((r) => r.tx.appAccountToken).filter(Boolean).map((x) => x.toLowerCase()))];
ok('取引には、買う前に渡した札が付いている（1 種類）', tokens.length === 1, tokens.join(','));
await svc('/laruhp_store_accounts', { method: 'POST', body: JSON.stringify({ cid, sub: subFor(uid), token: tokens[0] }) });

const who = mintToken(STATE, { lbUid: uid, email: `u${uid}@example.com`, cid, perm: 'admin', port: Number(new URL(LARUBOT).port) });
const call = async (p, body) => { const r = await fetch(`${API}${p}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${who}`, 'x-laru-cid': cid, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
let last = null;
for (const r of records) {
  const x = await call('/api/laru/store/apple', { transaction: r.transaction, ...(r.renewal ? { renewal: r.renewal } : {}) });
  const what = `${r.tx.productId.replace('jp.laruvisona.laru.', '')}${r.tx.revocationDate ? '（返金）' : ''}`;
  const good = x.status === 200 && (r.tx.type === 'Consumable' ? x.json?.kind === 'credits' : x.json?.kind === 'subscription' && x.json?.state === (r.tx.revocationDate ? 'revoked' : 'active')) && x.json?.sent === true;
  const st = (await call('/api/account/status')).json;
  ok(`${what}：受け取って、契約へ写した　→ ${st?.effective_plan}・自動更新 ${st?.auto_renew}`, good, `${x.status} ${JSON.stringify(x.json)}`);
  if (r.tx.productId.includes('.hp.')) {
    const plan = r.tx.productId.replace('jp.laruvisona.laru.hp.', '').replace('.monthly', '').replaceAll('_', '-');
    ok(`  LARU HP の契約と自動更新の印が、取引のとおり`, st?.effective_plan === plan && st?.billing_source === 'app_store' && st?.auto_renew === (r.renewalInfo?.autoRenewStatus === 1), JSON.stringify([st?.effective_plan, st?.billing_source, st?.auto_renew]));
  }
  last = st;
}
const sent = (await (await fetch(`${LARUBOT}/__test/hp/state`)).json()).store.filter((c) => c.cid === cid);
ok('larubot にも届いた（SEO の契約と返金・追加の件数）', sent.some((c) => c.product === 'seo.lite.monthly' && c.state === 'active') && sent.some((c) => c.product === 'seo.lite.monthly' && c.state === 'revoked') && sent.some((c) => c.kind === 'credits'), JSON.stringify(sent.map((c) => [c.kind, c.product, c.state])));
console.log(ng ? `${ng} 件 NG` : `すべて OK（${records.length} 件の取引・最後のプラン ${last?.effective_plan}）`);
process.exit(ng ? 1 : 0);
