#!/usr/bin/env node
// アプリの通し（LARU アカウントの形・tools/isolated/native/laru-site-check.mjs）のための見本を、新しい DB に置く（2026-12-15）。
// 偽物の larubot の見本の人（fake-larubot-auth.mjs）に合わせる：
//   101 owner@example.com … 見本の会社（cmp_test）の admin・見本の会社B（cmp_b）の member
//   102 otp@example.com   … 見本の会社B の admin・見本の会社 の readonly
// 置くもの：2 人の profiles、各会社のサイト 1 つ（本文の欄 b-about つき）、見本の会社の契約（有効）。
// 出力：{"siteA":"<見本の会社のサイト>","siteB":"<見本の会社B のサイト>"}（標準出力。ほかは出さない）
//   node seed-app.mjs --state <v2 の置き場所> [--pgrst http://127.0.0.1:55443]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();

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

const blocks = (heading) => ({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '', keywords: '', ogImage: '' }, blocks: [
  { id: 'b-hero', type: 'hero', data: { heading, subheading: '暮らしに合わせた家づくり', bgImage: '' } },
  { id: 'b-about', type: 'paragraph', data: { text: '初期の文章' } }] }] });

await rpc('laruhp_ensure_profile', { p_id: subFor(101), p_larubot_user_id: 101, p_email: 'owner@example.com', p_company_public_id: 'cmp_test' });
await rpc('laruhp_ensure_profile', { p_id: subFor(102), p_larubot_user_id: 102, p_email: 'otp@example.com', p_company_public_id: 'cmp_b' });
const mk = async (company, uid, name) => {
  const r = await rpc('laruhp_create_site', {
    p_company: company, p_user: subFor(uid), p_limit: 100, p_name: name, p_slug: `app-${crypto.randomBytes(3).toString('hex')}`,
    p_industry: 'construction', p_blocks: blocks(name), p_seo: { title: '初期のタイトル' }, p_settings: {},
  });
  if (!r?.ok || !r.site?.id) throw new Error(`サイトを作れない ${JSON.stringify(r).slice(0, 200)}`);
  return r.site.id;
};
const siteA = await mk('cmp_test', 101, 'Aの工務店');
const siteB = await mk('cmp_b', 102, 'Bのカフェ');
await svc('/laruhp_company_plans', {
  method: 'POST', headers: { Prefer: 'return=minimal,resolution=merge-duplicates' },
  body: JSON.stringify({ cid: 'cmp_test', plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(101) }),
});
process.stdout.write(JSON.stringify({ siteA, siteB }) + '\n');
