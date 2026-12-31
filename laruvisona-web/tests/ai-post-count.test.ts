import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_POST_LIMIT, AI_POSTS_KEY, aiPostsNext, aiPostsUsed, jstMonth } from '../lib/ai-post-count';
import { SERVER_OWNED_SETTING_KEYS } from '../lib/laru-entitlement';

/**
 * AI に頼める記事の、月の件数。2026-12-31
 * 前は、その月にできた記事を全部数えていたので、自分で書いた記事が多い会社では、AI を 1 回も使っていないのに「上限に達しました」と出た。
 */

test('月は、日本の時刻で決める', () => {
  assert.equal(jstMonth(new Date('2026-12-31T14:59:59Z')), '2026-12');
  assert.equal(jstMonth(new Date('2026-12-31T15:00:00Z')), '2027-01', '日本では、もう 1 月');
});

test('会社のサイトの控えを足す。前の月・壊れた控えは 0 と数える', () => {
  assert.equal(aiPostsUsed([{ month: '2026-12', used: 3 }, { month: '2026-12', used: 4 }, { month: '2026-11', used: 20 }], '2026-12'), 7);
  assert.equal(aiPostsUsed([null, undefined, 'x', {}, { month: '2026-12' }, { month: '2026-12', used: -5 }, { month: '2026-12', used: 1.5 }, { month: '2026-12', used: '9' }], '2026-12'), 0);
});

test('1 件書くと 1 つ増える。月が変わると 1 から', () => {
  assert.deepEqual(aiPostsNext(null, '2026-12'), { month: '2026-12', used: 1 });
  assert.deepEqual(aiPostsNext({ month: '2026-12', used: 1 }, '2026-12'), { month: '2026-12', used: 2 });
  assert.deepEqual(aiPostsNext({ month: '2026-12', used: 20 }, '2027-01'), { month: '2027-01', used: 1 });
});

test('控えは、サーバーだけが書く（画面から 0 に戻せない）', () => {
  assert.ok((SERVER_OWNED_SETTING_KEYS as readonly string[]).includes(AI_POSTS_KEY));
  const route = readFileSync(new URL('../app/api/ai/blog-generate/route.ts', import.meta.url), 'utf8');
  assert.match(route, /if \(used >= monthlyLimit\)/);
  // 数えるのは、記事が書けたあと（失敗した分は数えない）
  assert.ok(route.indexOf('await countAiPost(') > route.indexOf('.messages.create('), '書く前に数えている');
  assert.deepEqual(AI_POST_LIMIT, { 'hp-bot-seo': 20, agency: 100 });
});
