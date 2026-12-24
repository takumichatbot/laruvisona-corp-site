// Google Play に作る商品の一覧（mobile/store/play/products.json）が、ほかの正本と食い違っていないか。2026-12-25
// ・ID：lib/store/catalog.ts（サーバーが購入を確かめるときの表）と同じ
// ・値段：mobile/src/store-sample.ts の YEN（App Store に登録した日本の値段）と同じ
// ・Google Play の決まり：ID は小文字・数字・下線・点（40 字まで）、名前は 55 字まで、説明は 80 字まで
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONSUMABLES, STORE_CATALOG } from '../lib/store/catalog.ts';

type Item = { productId: string; yen: number; title: string; description: string };
const root = path.resolve(import.meta.dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'mobile/store/play/products.json'), 'utf8')) as {
  packageName: string; language: string; region: string; currency: string; basePlanId: string; billingPeriod: string; subscriptions: Item[]; oneTime: Item[];
};
const yen = new Map<string, number>();
const sample = fs.readFileSync(path.join(root, 'mobile/src/store-sample.ts'), 'utf8');
for (const m of sample.slice(sample.indexOf('const YEN'), sample.indexOf('const keyOf')).matchAll(/'([a-z_]+\.[a-z0-9_]+)':\s*(\d+)/g)) yen.set(m[1].replace('.', '_'), Number(m[2]));

test('Google Play の商品：定期購入の ID は、サーバーの表と同じ 21 個（基本プランは monthly）', () => {
  assert.equal(cfg.packageName, 'jp.laruvisona.laru');
  assert.deepEqual([cfg.language, cfg.region, cfg.currency, cfg.basePlanId, cfg.billingPeriod], ['ja-JP', 'JP', 'JPY', 'monthly', 'P1M']);
  assert.equal(STORE_CATALOG.length, 21);
  assert.ok(STORE_CATALOG.every((c) => c.googleBasePlanId === cfg.basePlanId));
  assert.deepEqual(cfg.subscriptions.map((p) => p.productId).sort(), STORE_CATALOG.map((c) => c.googleProductId).sort());
  assert.equal(new Set(cfg.subscriptions.map((p) => p.productId)).size, cfg.subscriptions.length);
});

test('Google Play の商品：1 回きりの商品は、追加の件数の 2 個', () => {
  assert.deepEqual(cfg.oneTime.map((p) => p.productId).sort(), CONSUMABLES.map((c) => c.googleProductId).sort());
});

test('Google Play の商品：値段は、App Store に登録した日本の値段と同じ', () => {
  assert.equal(yen.size, 23);
  for (const p of [...cfg.subscriptions, ...cfg.oneTime]) assert.equal(p.yen, yen.get(p.productId), p.productId);
});

test('Google Play の商品：ID・名前・説明が、Google Play の決まりに収まる', () => {
  for (const p of [...cfg.subscriptions, ...cfg.oneTime]) {
    assert.match(p.productId, /^[a-z0-9][a-z0-9_.]{0,39}$/, p.productId);
    assert.ok([...p.title].length <= 55 && p.title.startsWith('LARU'), `${p.productId} の名前`);
    assert.ok([...p.description].length >= 4 && [...p.description].length <= 80, `${p.productId} の説明`);
    assert.ok(Number.isInteger(p.yen) && p.yen >= 100, `${p.productId} の値段`);
  }
});
