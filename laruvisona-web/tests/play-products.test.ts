// Google Play に作る商品の一覧（mobile/store/play/products.json）が、ほかの正本と食い違っていないか。2026-12-25
// ・ID：lib/store/catalog.ts（サーバーが購入を確かめるときの表）と同じ
// ・値段：mobile/src/store-sample.ts の YEN（App Store に登録した日本の値段）と同じ
// ・Google Play の決まり：ID は小文字・数字・下線・点（40 字まで）、名前は 55 字まで、説明は 80 字まで
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONSUMABLES, NUMBER_FEE, STORE_CATALOG } from '../lib/store/catalog.ts';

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

test('Google Play の商品：1 回きりの商品は、追加の件数の 2 個と、番号の用意代', () => {
  assert.equal(cfg.oneTime.length, 3);
  assert.deepEqual(cfg.oneTime.map((p) => p.productId).sort(), CONSUMABLES.map((c) => c.googleProductId).sort());
});

test('Google Play の商品：値段は、App Store に登録した日本の値段と同じ', () => {
  assert.equal(yen.size, 24);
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

test('Google Play の掲載の絵：決まった大きさ・透明なし・枚数（Play Console ヘルプの決まり。2026-12-25 に確かめた）', () => {
  const dir = new URL('../mobile/store/play/graphics/', import.meta.url);
  // PNG の頭（IHDR）：幅・高さ・色の形（2＝RGB＝透明なし・6＝RGBA）
  const head = (name: string) => { const b = fs.readFileSync(new URL(name, dir)); assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', name); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), depth: b[24], color: b[25], bytes: b.length }; };
  const phones = fs.readdirSync(new URL('phone/', dir)).filter((f) => f.endsWith('.png')).sort();
  assert.ok(phones.length >= 4 && phones.length <= 8, `写真は 2〜8 枚（おすすめに出るには 4 枚以上）：${phones.length}`);
  for (const f of phones) {
    const p = head(`phone/${f}`);
    assert.deepEqual([p.w, p.h, p.depth, p.color], [1080, 1920, 8, 2], `${f}：1080×1920（9:16）・24 ビット・透明なし`);
    assert.ok(Math.max(p.w, p.h) <= 2.3 * Math.min(p.w, p.h) && p.bytes <= 8 * 1024 * 1024, `${f}：長い辺は短い辺の 2.3 倍まで・8MB まで`);
  }
  const feature = head('feature-graphic.png');
  assert.deepEqual([feature.w, feature.h, feature.depth, feature.color], [1024, 500, 8, 2], 'フィーチャー グラフィック：1024×500・透明なし');
  const icon = head('icon-512.png');
  assert.deepEqual([icon.w, icon.h, icon.depth, icon.color], [512, 512, 8, 6], 'アイコン：512×512・32 ビット');
  assert.ok(icon.bytes <= 1024 * 1024, 'アイコン：1024KB まで');
  // 見出しは、App Store の写真と同じ言葉（勝手に変えない）。値段・順位・誘う言葉は入れない
  const ios = fs.readFileSync(new URL('../mobile/store/compose-screenshots.mjs', import.meta.url), 'utf8'), play = fs.readFileSync(new URL('../mobile/store/play/compose-play.mjs', import.meta.url), 'utf8');
  const titles = (src: string) => [...src.matchAll(/title: \[([^\]]+)\]/g)].map((m) => m[1]);
  assert.deepEqual(titles(play), titles(ios));
  assert.doesNotMatch(titles(play).join(''), /円|¥|無料|No\.?\s*1|ランキング|いますぐ|今すぐ|ダウンロード/);
});

test('App Store に足す 1 回きりの商品（mobile/store/iap.json）：サーバーの表と同じ ID・同じ値段・Apple の字数に収まる', () => {
  const list = JSON.parse(fs.readFileSync(path.join(root, 'mobile/store/iap.json'), 'utf8')) as Array<{ productId: string; type: string; referenceName: string; name: string; description: string; yen: number; like: string; screenshot: string; reviewNote: string }>;
  const known = new Map(CONSUMABLES.map((c) => [c.appleProductId, c]));
  assert.deepEqual(list.map((x) => x.productId), [NUMBER_FEE.appleProductId]);
  for (const x of list) {
    const c = known.get(x.productId);
    assert.ok(c, x.productId); assert.equal(x.type, 'CONSUMABLE'); assert.ok(known.has(x.like), '手本も、もうある 1 回きりの商品');
    assert.equal(x.yen, cfg.oneTime.find((p) => p.productId === c.googleProductId)?.yen, 'Google Play と同じ値段');
    assert.equal(x.name, cfg.oneTime.find((p) => p.productId === c.googleProductId)?.title, 'Google Play と同じ名前');
    assert.ok([...x.name].length <= 35 && [...x.description].length <= 55 && [...x.referenceName].length <= 64 && x.reviewNote.length <= 4000);
    assert.ok(fs.existsSync(path.join(root, 'mobile/store', x.screenshot)), x.screenshot);
  }
});
