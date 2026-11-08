// 隔離環境の試験データ（2026-11-08）。GoTrue の管理 API で利用者を作り、サイト・契約を SQL で入れる。
// パスワード等は手元の試験専用の値（隔離環境の外では使わない）。
//   SB_SERVICE_KEY=… GATEWAY=http://127.0.0.1:54321 PG_URL=postgres://postgres@127.0.0.1:55432/laru node seed.mjs
import { execFileSync } from 'node:child_process';
const GW = process.env.GATEWAY || 'http://127.0.0.1:54321', SERVICE = process.env.SB_SERVICE_KEY, PG = process.env.PG_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(GW) || !/@127\.0\.0\.1:\d+\//.test(PG || '')) throw new Error('local only');
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
const sql = (q) => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atqc', q]).toString().trim();
async function user(email, password) {
  const found = sql(`select id from auth.users where email = '${email}'`);
  if (found) return found;
  const r = await fetch(`${GW}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email, ...(password ? { password } : {}), email_confirm: true }) });
  const b = await r.json(); if (!b.id) throw new Error(`user ${email}: ${r.status}`); return b.id;
}
const A = await user('user-a@local.test', 'Local-Pass-a-2026');
const B = await user('user-b@local.test', 'Local-Pass-b-2026');
const G = await user('user-g@local.test');   // Google で作った人（パスワードなし）
// トークンの role は authenticated（Supabase と同じ）。GoTrue の既定の組（GOTRUE_JWT_DEFAULT_GROUP_NAME）を付ける前に作った行も直す
sql(`update auth.users set role = 'authenticated', aud = 'authenticated' where coalesce(role, '') = ''`);
sql(`insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
     select gen_random_uuid(), 'google-local-${G}', '${G}', jsonb_build_object('sub','google-local','email','user-g@local.test'), 'google', now(), now()
     where not exists (select 1 from auth.identities where user_id = '${G}' and provider = 'google')`);
for (const [id, plan] of [[A, 'hp-bot'], [B, 'hp-bot'], [G, 'hp-bot']]) {
  sql(`insert into public.profiles (id, subscription_status, plan, features) values ('${id}', 'active', '${plan}', '{"builder":true,"publish":true}')
       on conflict (id) do update set subscription_status = 'active', plan = '${plan}'`);
}
const blocks = (heading, text) => JSON.stringify({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '', keywords: '', ogImage: '' }, blocks: [
  { id: 'b-hero', type: 'hero', data: { heading, subheading: '暮らしに合わせた家づくり', bgImage: '' } },
  { id: 'b-about', type: 'paragraph', data: { text } }] }] }).replace(/'/g, "''");
for (const [id, owner, name, slug] of [
  ['11111111-1111-4111-8111-aaaaaaaaaaaa', A, 'Aの工務店', 'a-koumuten'],
  ['33333333-3333-4333-8333-aaaaaaaaaaa2', A, 'Aの二つ目の店', 'a-second'],
  ['22222222-2222-4222-8222-bbbbbbbbbbbb', B, 'Bのカフェ', 'b-cafe']]) {
  sql(`insert into public.sites (id, user_id, name, slug, industry, blocks_json, seo_json, settings_json)
       values ('${id}', '${owner}', '${name}', '${slug}', 'construction', '${blocks(name, '初期の文章')}'::jsonb, '{"title":"初期のタイトル"}'::jsonb, '{}'::jsonb)
       on conflict (id) do nothing`);
}
console.log('seed: ok（利用者 3・サイト 3）');
