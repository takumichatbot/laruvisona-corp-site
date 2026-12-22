import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serverKey } from '../lib/server-key.ts';
import { featureConfig } from '../lib/feature-config.ts';
import { renderTarget } from '../lib/render-domains.ts';

// 用途ごとの鍵と、設定の足りない機能の見つけ方（2026-12-22：本番でニュースレターが送れない形になっていた）
const DB = 'x'.repeat(48);

test('用途ごとの鍵：専用の鍵（32 文字以上）が先。無ければ、サーバーの強い鍵から用途を分けて作る。弱い鍵からは作らない', () => {
  const own = 'o'.repeat(32);
  assert.equal(serverKey('newsletter', [undefined, 'short', own], { LARUHP_PGRST_JWT_SECRET: DB }), own);
  const a = serverKey('newsletter', ['short'], { LARUHP_PGRST_JWT_SECRET: DB });
  const b = serverKey('members', [], { LARUHP_PGRST_JWT_SECRET: DB });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b, '用途が違えば、鍵も違う');
  assert.equal(a, serverKey('newsletter', [], { LARUHP_PGRST_JWT_SECRET: DB }), '起動し直しても同じ（前に送ったリンクが使える）');
  assert.ok(!a.includes(DB));
  assert.equal(serverKey('members', [], { LARUHP_PGRST_JWT_SECRET: 'short', ADMIN_SECRET: 'a'.repeat(40) }), '', 'ADMIN_SECRET からは作らない');
});

test('会員のログイン・計測・閲覧パスワード・独自ドメインの確かめも、専用の鍵が無ければ同じ決まりで作る', () => {
  for (const f of ['member-auth', 'analytics-contract', 'site-password', 'domain-probe-proof', 'newsletter-tracking']) {
    assert.match(fs.readFileSync(new URL(`../lib/${f}.ts`, import.meta.url), 'utf8'), /serverKey\('/, f);
  }
  assert.doesNotMatch(fs.readFileSync(new URL('../lib/member-auth.ts', import.meta.url), 'utf8'), /createHmac\('sha256', base\)/);
});

test('設定の一覧：名前と、はい・いいえだけ（値・長さは出さない）', () => {
  const secret = 'top-secret-value-0123456789-0123456789';
  const env = { RESEND_API_KEY: secret, LARUHP_PGRST_JWT_SECRET: secret, STRIPE_SECRET_KEY: secret, STRIPE_CONNECT_WEBHOOK_SECRET: secret, HP_SHOP_PAYMENTS_ENABLED: '1' };
  const c = featureConfig(env);
  for (const v of Object.values(c)) assert.equal(typeof v, 'boolean');
  assert.ok(!JSON.stringify(c).includes('secret-value'));
  assert.equal(c.newsletter, true);
  assert.equal(c.shopPayments, true);
  assert.equal(c.bookingPrepay, false, 'スイッチが入っていない');
  assert.equal(featureConfig({}).newsletter, false);
  const route = fs.readFileSync(new URL('../app/api/cron/config-check/route.ts', import.meta.url), 'utf8');
  assert.match(route, /requireBearer\(req, process\.env\.ADMIN_SECRET\)/);
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /adminCron\('\/api\/cron\/config-check'\)/);
  assert.match(server, /if \(!RETENTION_FROM_ENV\) process\.env\.RETENTION_SECRET = require\('crypto'\)\.randomBytes\(32\)/, '自動のメール・週次レポートが、合言葉の入れ忘れで止まらない');
});

test('独自ドメインの向け先：決めた名前 → Render が入れる名前 → サービスの ID', () => {
  assert.equal(renderTarget({ RENDER_SERVICE_SLUG: 'my-site', RENDER_EXTERNAL_HOSTNAME: 'other.onrender.com' }), 'my-site.onrender.com');
  assert.equal(renderTarget({ RENDER_EXTERNAL_HOSTNAME: 'laru-web.onrender.com', RENDER_SERVICE_ID: 'srv-1' }), 'laru-web.onrender.com');
  assert.equal(renderTarget({ RENDER_EXTERNAL_HOSTNAME: 'laruvisona.jp', RENDER_SERVICE_ID: 'srv-1' }), 'srv-1.onrender.com', 'onrender.com の名前だけを使う');
  assert.equal(renderTarget({}), '');
});
