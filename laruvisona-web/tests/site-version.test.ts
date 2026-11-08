import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, siteContentVersion, readExpectedVersion } from '../lib/site-version';
import { draftRestoreDecision } from '../lib/studio-draft';
import { isAppOrigin, bearerToken } from '../lib/app-api';

// 保存の食い違いを見分ける「中身の版」と、端末の控えを戻すかどうか（2026-11-08・ストアアプリ試作）

const site = { name: '店', blocks_json: { v: 2, pages: [{ id: 'p', blocks: [{ id: 'b', type: 'paragraph', data: { text: 'a' } }] }] }, seo_json: { title: 't' }, settings_json: { theme: 'x' } };

test('キーの順番が違っても同じ版（jsonb はキーを並べ替える）', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] }), canonicalJson({ a: [2, { c: 4, d: 3 }], b: 1 }));
  const reordered = { settings_json: { theme: 'x' }, seo_json: { title: 't' }, blocks_json: site.blocks_json, name: '店' };
  assert.equal(siteContentVersion(site), siteContentVersion(reordered));
});

test('中身が変われば版も変わる', () => {
  const edited = structuredClone(site); edited.blocks_json.pages[0].blocks[0].data.text = 'b';
  assert.notEqual(siteContentVersion(site), siteContentVersion(edited));
});

test('共有プレビューの鍵は版に入れない（発行しただけで食い違いにしない）', () => {
  const withToken = { ...site, settings_json: { ...site.settings_json, previewToken: 'tok' } };
  assert.equal(siteContentVersion(site), siteContentVersion(withToken));
});

test('送られた版は 32 桁の 16 進だけ受け取る', () => {
  assert.equal(readExpectedVersion('0'.repeat(32)), '0'.repeat(32));
  for (const bad of [undefined, null, 1, 'abc', 'G'.repeat(32), '0'.repeat(33)]) assert.equal(readExpectedVersion(bad), undefined);
});

test('控えの戻し方：版が同じなら戻す、違えば選ばせる、版が無ければ時刻で', () => {
  assert.equal(draftRestoreDecision({ at: 1, baseVersion: 'v1' }, 'v1', 99), 'restore');
  assert.equal(draftRestoreDecision({ at: 99, baseVersion: 'v1' }, 'v2', 1), 'hold');
  assert.equal(draftRestoreDecision({ at: 1 }, 'v2', 5), 'skip');
  assert.equal(draftRestoreDecision({ at: 9 }, 'v2', 5), 'restore');
});

test('アプリの出どころだけ CORS を返す・Bearer の取り出し', () => {
  assert.equal(isAppOrigin('capacitor://localhost'), true);
  assert.equal(isAppOrigin('https://localhost'), true);
  assert.equal(isAppOrigin('https://evil.example'), false);
  assert.equal(isAppOrigin(null), false);
  assert.equal(bearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(bearerToken('Basic x'), null);
  assert.equal(bearerToken(null), null);
});
