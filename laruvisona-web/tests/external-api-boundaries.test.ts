import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measureSpeed, speedScore } from '../lib/pagespeed.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('外部API呼び出しは有限時間で失敗を利用者へ返す', () => {
  for (const path of [
    '../lib/larubot-provision.ts',
    '../app/api/google/reviews/route.ts',
    '../lib/pagespeed.ts',
    '../app/api/instagram/route.ts',
  ]) {
    assert.match(read(path), /AbortSignal\.timeout\(/, path);
  }
  // LINE への知らせは lib/contact-channels.ts（問い合わせの受け口と、試しの送信の両方が使う）
  assert.match(read('../lib/contact-channels.ts'), /api\.line\.me[\s\S]+AbortSignal\.timeout\(8_000\)/);
  assert.match(read('../app/api/contact/route.ts'), /pushLine\(line, lineMessage\)/);
});

test('Instagramの秘密入力を有限化し、保存エラーの内部詳細を返さない', () => {
  const route = read('../app/api/instagram/route.ts');
  assert.match(route, /readContactBody\(req, 8_000\)/);
  assert.match(route, /access_token\.length > 4096/);
  assert.match(route, /encodeURIComponent\(access_token\)/);
  assert.doesNotMatch(route, /req\.json\(\)|error: error\.message/);
});

test('PageSpeedは4つの項目を頼み、測れなかった分を0点と言わない。両方だめなら503', async () => {
  const route = read('../app/api/sites/[id]/pagespeed/route.ts');
  assert.match(route, /!r\.mobile && !r\.desktop\) return NextResponse\.json\(\{ error: 'PageSpeed API unavailable'/);
  const asked: URL[] = [];
  const answer = (make: (u: URL) => { status: number; body?: unknown }) => (async (u: URL) => { asked.push(u); const r = make(u); return new Response(JSON.stringify(r.body ?? {}), { status: r.status }); }) as unknown as typeof fetch;
  const full = { lighthouseResult: { categories: { performance: { score: 0.42 }, accessibility: { score: 0.905 }, 'best-practices': { score: 1 }, seo: { score: null } } } };
  const ok = await measureSpeed('https://x.example/a?b=1', 'KEY', answer((u) => (u.searchParams.get('strategy') === 'mobile' ? { status: 200, body: full } : { status: 500 })));
  assert.deepEqual(ok, { mobile: { performance: 42, accessibility: 91, seo: null, bestPractices: 100 }, desktop: null, busy: false });
  assert.deepEqual(asked[0].searchParams.getAll('category'), ['performance', 'accessibility', 'best-practices', 'seo']);
  assert.deepEqual([asked[0].searchParams.get('url'), asked[0].searchParams.get('key')], ['https://x.example/a?b=1', 'KEY']);
  assert.deepEqual(await measureSpeed('https://x.example/', '', answer(() => ({ status: 429 }))), { mobile: null, desktop: null, busy: true });
  assert.equal(asked.at(-1)?.searchParams.has('key'), false);
  assert.equal(speedScore({ lighthouseResult: { categories: {} } }), null);
});
