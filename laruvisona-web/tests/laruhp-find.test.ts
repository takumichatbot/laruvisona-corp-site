import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { FIND_WORDS, findIn, findPages } from '../lib/laruhp-find';
import { NAV_FOOTER, NAV_GROUPS, NAV_PRIMARY } from '../lib/laruhp-nav';
import { REF_LIVE } from '../lib/referral/rules';

/**
 * 管理画面の「さがす」（⌘K）。2026-12-31
 * 前は、ホームの画面にだけ、手で書いた一覧があって、名前がメニューとずれていた。いまは、メニューの一覧（lib/laruhp-nav.ts）から作る。
 */

const nav = [...NAV_PRIMARY, ...NAV_GROUPS.flatMap((g) => g.items), ...NAV_FOOTER];

test('メニューの行き先は、全部さがせる。どれにも、ひとことの説明がある', () => {
  const items = findPages(false);
  for (const n of nav) {
    const hit = items.find((i) => i.href === n.href);
    assert.ok(hit, `${n.label}（${n.href}）が、さがせない`);
    assert.equal(hit.label, n.label, '名前は、メニューと同じ');
    assert.ok(FIND_WORDS[n.href]?.sub, `${n.label}：lib/laruhp-find.ts に、ひとことの説明が無い`);
  }
  // 紹介（/laruHP/partner）は、受け付けを始めたとき（REF_LIVE）にメニューへ出る
  for (const href of Object.keys(FIND_WORDS)) assert.ok(nav.some((n) => n.href === href) || (href === '/laruHP/partner' && !REF_LIVE), `${href}：メニューに無い行き先の説明が残っている`);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, 'id が重なっている');
});

test('行き先の画面が、本当にある', () => {
  for (const i of findPages(false)) {
    const path = i.href.split('?')[0];
    assert.ok(existsSync(new URL(`../app${path}/page.tsx`, import.meta.url)), `${i.label}：${path} の画面が無い`);
  }
  // 設定の画面の、開くタブの名前（?tab=…）も、画面の側にあること
  const settings = readFileSync(new URL('../app/laruHP/settings/page.tsx', import.meta.url), 'utf8');
  for (const i of findPages(false)) { const tab = new URL(i.href, 'https://x.example').searchParams.get('tab'); if (tab) assert.ok(settings.includes(`'${tab}'`), `設定に「${tab}」のタブが無い`); }
});

test('ふだんの言葉で見つかる（ひらがな・カタカナ・英字の大小・全角は、同じに扱う）', () => {
  const items = findPages(false), first = (q: string) => findIn(items, q)[0]?.href;
  for (const [q, href] of [
    ['メルマガ', '/laruHP/newsletter'], ['ドメイン', '/laruHP/settings?tab=domain'], ['チャット', '/laruHP/larubot-logs'], ['解約', '/laruHP/settings'],
    ['ＳＥＯ', '/laruHP/seo'], ['すたんぷ', '/laruHP/loyalty'], ['返金', '/laruHP/orders'], ['英語', '/laruHP/translate'], ['料金', '/laruHP/plans'], ['インスタ', '/laruHP/settings?tab=integrations'],
    ['ダッシュボード', '/laruHP/dashboard'], ['ビルダー', '/laruHP/studio'], ['バックアップ', '/laruHP/settings?tab=danger'], ['退会', '/laruHP/settings?tab=danger'], ['ページを増やす', '/laruHP/studio'], ['年払い', '/laruHP/plans'],
  ]) assert.equal(first(q), href, q);
  // 空白で区切った言葉は、全部に当たるものだけ
  assert.deepEqual(findIn(items, '予約 担当者').map((i) => i.href), ['/laruHP/booking/schedule']);
  assert.deepEqual(findIn(items, 'ぬぬぬ'), []);
  assert.equal(findIn(items, '   ').length, items.length, '空のときは、全部を出す');
});

test('クライアントの会社では、クライアント管理を出さない', () => {
  assert.ok(findPages(false).some((i) => i.href === '/laruHP/agency'));
  assert.ok(!findPages(true).some((i) => i.href === '/laruHP/agency'));
});

test('どの画面でも開ける（骨組みが持つ）。前の一覧（CommandPalette）は残っていない', () => {
  const shell = readFileSync(new URL('../components/laruhp/AppShell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /<FindBox /);
  assert.match(shell, /data-testid="shell-find"/);
  assert.equal(existsSync(new URL('../components/CommandPalette.tsx', import.meta.url)), false);
});
