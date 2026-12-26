import test from 'node:test';
import assert from 'node:assert/strict';
import { blogRefreshPlan, markBlogStale, warmBlog } from '../lib/blog-refresh.ts';
import { ARTICLE_LIST_TAG, articleTag } from '../lib/laruseo-articles.ts';
import fs from 'node:fs';
import { clearContentCache, forgetContent, listContent } from '../lib/hp-seo-content.ts';

// larubot 側の「Web の返事 03」（2026-12-25）への答え：記事が変わった知らせで、会社のサイトのブログを作り直す
const OWN = '501609c7-23e3-4d03-be1f-f9699dd2842e';

test('作り直すもの：運営の会社の記事なら、一覧・サイトマップと、その記事', () => {
  const p = blogRefreshPlan(OWN, 'website-production-cost-itabashi-2026', OWN);
  assert.deepEqual(p, {
    tags: [ARTICLE_LIST_TAG, articleTag('website-production-cost-itabashi-2026')],
    paths: ['/blog', '/sitemap.xml', '/blog/website-production-cost-itabashi-2026'],
  });
});

test('作り直すもの：slug が無ければ、一覧とサイトマップだけ', () => {
  assert.deepEqual(blogRefreshPlan(OWN, null, OWN), { tags: [ARTICLE_LIST_TAG], paths: ['/blog', '/sitemap.xml'] });
});

test('作り直すもの：ほかの会社の知らせ・設置 ID が無いときは、何もしない', () => {
  assert.equal(blogRefreshPlan('another-company', 'some-article', OWN), null);
  assert.equal(blogRefreshPlan(OWN, 'some-article', ''), null);
});

test('作り直すもの：形の合わない slug は、記事のページを対象にしない（一覧だけ）', () => {
  // 知らせの受け口（security-event.ts）が先に断るが、ここでも、パスを勝手に組み立てない
  for (const bad of ['../admin', 'a/b', 'a b', '', 'x'.repeat(201)]) {
    assert.deepEqual(blogRefreshPlan(OWN, bad, OWN), { tags: [ARTICLE_LIST_TAG], paths: ['/blog', '/sitemap.xml'] }, bad);
  }
});

test('印を付ける：札ごとに 1 回ずつ', () => {
  const marked: string[] = [];
  markBlogStale({ tags: ['a', 'b'], paths: [] }, { mark: (t) => { marked.push(t); } });
  assert.deepEqual(marked, ['a', 'b']);
});

test('自分で開く：ページごとに 2 回（1 回目で裏の作り直しが始まり、少し待って 2 回目）。開けなくても失敗にしない', async () => {
  const opened: string[] = []; const waits: number[] = [];
  const r = await warmBlog({ tags: [], paths: ['/blog', '/blog/x'] }, {
    open: async (p) => { opened.push(p); if (p === '/blog/x') throw new Error('connect ECONNREFUSED'); return 200; },
    wait: async (ms) => { waits.push(ms); },
  });
  assert.deepEqual(opened, ['/blog', '/blog', '/blog/x']);
  assert.deepEqual(waits, [1500]);
  assert.deepEqual(r, [{ path: '/blog', status: 200 }, { path: '/blog/x', status: null }]);
});

test('お客さまのサイトの記事：知らせを受けたら、その会社の読み取りの控え（5 分）だけを捨てる', async () => {
  const A = '11111111-1111-4111-8111-111111111111'; const B = '22222222-2222-4222-8222-222222222222';
  const real = globalThis.fetch; const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return new Response(JSON.stringify({ items: [], has_next: false, total: 0, publication: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    clearContentCache();
    await listContent(A); await listContent(B);
    await listContent(A); await listContent(B);
    assert.equal(seen.length, 2, '5 分のあいだは、手元の控えを使う');
    forgetContent(A);
    await listContent(A); await listContent(B);
    assert.equal(seen.length, 3, '捨てた会社だけ、読み直す');
    assert.match(seen[2], new RegExp(`/api/seo/content/${A}\\?`));
  } finally { globalThis.fetch = real; clearContentCache(); }
});

test('知らせの受け口：どの会社の知らせでも控えを捨て、運営の会社のときだけブログを作り直す', () => {
  const route = fs.readFileSync(new URL('../app/api/laru/events/route.ts', import.meta.url), 'utf8');
  const i = route.indexOf("if (event.kind === 'content-changed') {");
  assert.ok(i > 0);
  const body = route.slice(i, i + 900);
  assert.match(body, /forgetContent\(event\.cid\);\s+const plan = blogRefreshPlan\(event\.cid, event\.slug\);/, '控えを捨てるのは、会社を選ばない（ブログの作り直しの前）');
  assert.match(body, /if \(plan\) \{/);
});
