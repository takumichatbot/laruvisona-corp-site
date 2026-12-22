import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBrandPatch } from '../lib/hp-account/company-brand.ts';
import { parseClientPatch } from '../lib/agency-client.ts';

// 代理店（エージェンシーのプラン）：ブランドとクライアントの情報の確かめ・LARU アカウントの形の置き場所。2026-12-17

test('ブランド：屋号は 80 字まで・色は #rrggbb（小文字にする）・ロゴは https だけ（ID・パスワード入りは断る）・空は消す', () => {
  assert.deepEqual(parseBrandPatch({ brand_name: ' 〇〇制作所 ', accent: '#0369A1', logo_url: 'https://example.com/logo.png' }),
    { ok: true, patch: { brand_name: '〇〇制作所', accent: '#0369a1', logo_url: 'https://example.com/logo.png' } });
  assert.deepEqual(parseBrandPatch({ brand_name: '', accent: '', logo_url: '', builder_logo_url: '' }),
    { ok: true, patch: { brand_name: null, accent: null, logo_url: null, builder_logo_url: null } });
  assert.equal(parseBrandPatch({ brand_name: 'あ'.repeat(81) }).ok, false);
  assert.equal(parseBrandPatch({ accent: 'blue' }).ok, false);
  assert.equal(parseBrandPatch({ logo_url: 'http://example.com/a.png' }).ok, false);
  assert.equal(parseBrandPatch({ logo_url: 'https://u:p@example.com/a.png' }).ok, false);
  assert.equal(parseBrandPatch({ admin_domain: 'admin.example.com' }).ok, false, '管理ドメインは別の手順');
  assert.equal(parseBrandPatch({}).ok, false);
  assert.equal(parseBrandPatch({ brand_name: 1 }).ok, false);
});

test('クライアントの情報：名前 100・メール 254（形）・電話 40（数字と記号）・メモ 2000。空は消す。知らない項目は断る', () => {
  assert.deepEqual(parseClientPatch({ clientName: ' 見本商店 ', clientEmail: 'a@example.com', clientPhone: '03-1234-5678', clientNote: '' }),
    { ok: true, patch: { clientName: '見本商店', clientEmail: 'a@example.com', clientPhone: '03-1234-5678', clientNote: '' } });
  assert.equal(parseClientPatch({ clientEmail: 'not-mail' }).ok, false);
  assert.equal(parseClientPatch({ clientPhone: '電話' }).ok, false);
  assert.equal(parseClientPatch({ clientNote: 'あ'.repeat(2001) }).ok, false);
  assert.equal(parseClientPatch({ other: 'x' }).ok, false);
  assert.equal(parseClientPatch({}).ok, false);
});

test('LARU アカウントの形：代理店の画面と API は「準備中」で止めない（会社ごとの置き場所で動く）', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const p of ['app/api/account/brand/route.ts', 'app/api/agency/admin-domain/route.ts', 'app/laruHP/agency/page.tsx']) {
    assert.doesNotMatch(read(p), /agency_pending|準備中です/, p);
  }
  const routes = read('lib/hp-account/web-routes.ts');
  // 独自ドメインのログイン：ドメインの会社でログインしたときだけ閉じたセッションにし、札は 1 回だけ・ドメインつき・60 秒
  assert.match(routes, /account\.account\.cid === tx\.hcid[\s\S]*adminDomainCompany\(cfg, tx\.host\)\) === tx\.hcid/);
  assert.match(routes, /claimPublicRate\(serviceDb\(cfg\.pg\), 'laru-handoff', t\.n, 1, 600\)/);
  assert.match(routes, /t\.h !== host/);
  assert.match(routes, /host !== h && \(cfg\.secure/, 'ポートつきのホストは https では受けない');
  assert.match(routes, /const HANDOFF_MS = 60_000/);
});
