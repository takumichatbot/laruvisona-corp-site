import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ASPS } from '../lib/affiliate/asp.ts';
import { MONTHLY, PLANS } from '../lib/laruhp-facts.ts';
import { internalLaruHpPath, LARUHP_PUBLIC_PATHS, laruHpSitemapXml, publicPathFromLegacy } from '../lib/laruhp-public.ts';
import { REF, REF_COUNTS_BOT_WEB, REF_LIVE, REF_SCOPE, REF_SHORT } from '../lib/referral/rules.ts';
import { REF_TERMS, REVIEW } from '../lib/referral/terms.ts';
import { SAMPLES } from '../lib/samples/index.ts';

const at = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url)), src = (p: string) => readFileSync(at(p), 'utf8');
/** 画面に出る文（説明の書き込みは除く） */
const shown = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

test('案内のページは、管理画面と同じ名前でも取り違えない（laruhp.com/affiliate は案内・laruvisona.jp/laruHP/affiliate は管理画面）', () => {
  assert.equal(internalLaruHpPath('/affiliate'), '/laruHP/guide/affiliate'); assert.equal(publicPathFromLegacy('/laruHP/guide/affiliate'), '/affiliate');
  assert.equal(publicPathFromLegacy('/laruHP/affiliate'), null, '管理画面を、案内へ送ってしまう'); assert.equal(publicPathFromLegacy('/laruHP/partner'), null); assert.equal(internalLaruHpPath('/guide/affiliate'), null);
  assert.ok(LARUHP_PUBLIC_PATHS.includes('/affiliate')); assert.match(laruHpSitemapXml(), /<loc>https:\/\/laruhp\.com\/affiliate<\/loc>/);
  for (const p of ['affiliate', 'partner', 'partner/terms']) assert.ok(existsSync(at(`app/laruHP/guide/${p}/page.tsx`)), p);
});
test('LARU の紹介：公開するまで（REF_LIVE）は、案内・決まり・下の一覧・sitemap のどこにも出ない', () => {
  assert.equal(REF_LIVE, false, '公開したら、この試験の「出ない」を「出る」に直す（公開はオーナーの OK のあと）');
  for (const p of ['/partner', '/partner/terms']) { assert.equal(LARUHP_PUBLIC_PATHS.includes(p), false, p); assert.equal(internalLaruHpPath(p), null, p); assert.equal(publicPathFromLegacy(`/laruHP/guide${p}`), null, p); }
  for (const p of ['partner', 'partner/terms']) assert.match(src(`app/laruHP/guide/${p}/page.tsx`), /if \(!refLive\(\)\) notFound\(\);/);
  assert.match(src('components/laruhp/PublicFooter.tsx'), /\.\.\.\(REF_LIVE \? \[/); assert.doesNotMatch(src('components/laruhp/PublicFooter.tsx'), /process\.env|refLive\(/, 'ブラウザの中でも描く一覧。環境変数で決めると、サーバーと食い違う'); assert.match(src('app/laruHP/privacy/page.tsx'), /live \? PARTNER\[section\.title\]/);
});
test('アフィリエイトの案内：約束の言葉を使わない。かかるお金と、0 円のこともあることを書く。料金は控えから', () => {
  const page = shown('app/laruHP/guide/affiliate/page.tsx'), parts = shown('app/laruHP/guide/affiliate/parts.tsx');
  for (const t of [page, parts]) assert.doesNotMatch(t, /稼げ|かせげ|儲か|もうか|不労|誰でも|だれでも|簡単に|かんたんに|万円(?!を超える)/);
  assert.match(page, /0 円のことも多く、毎月の料金のほうが多くなることもあります/); assert.match(page, /TERMS\.minimumMonths/); assert.match(page, /priceText\(MONTHLY\.hp\)/); assert.doesNotMatch(page, /1,?980/, '料金を画面に直接書かない');
  assert.match(page, /ASPS\.filter\(\(a\) => a\.id !== 'laru'\)/); assert.ok(ASPS.length > 8);
  assert.match(parts, /banner: undefined/, '貼った人の広告の絵を、案内のページで読み込まない');
});
test('アフィリエイトの案内の見本の記事は、本当にある（題・分類・写真が、見本のブログと同じ）', () => {
  const posts = SAMPLES.find((s) => s.slug === 'daidokoro')?.posts ?? [], rows = [...src('app/laruHP/guide/affiliate/page.tsx').matchAll(/\['([a-z0-9-]+)', '([^']+)', '([^']+)', '([a-z]+\.t\d+)', '[^']+'\]/g)];
  assert.equal(rows.length, 3);
  for (const [, id, kind, title, img] of rows) { const p = posts.find((x) => x.id === id); assert.ok(p, id); assert.deepEqual([p!.category, p!.title], [kind, title]); assert.ok(p!.image_url?.includes(img), `${id} の写真`); for (const v of ['', '-640']) assert.ok(existsSync(at(`public/studio/samples/daidokoro/${img}.w1200${v}.webp`)), img); }
  assert.ok(existsSync(at('public/studio/samples/daidokoro/post-780.webp')));
});
test('参加の決まり：画面の短い決まりと、同じ数字。番号は重ならない。空の節が無い', () => {
  const all = JSON.stringify(REF_TERMS).replaceAll('\u00a0', ' ');
  for (const v of [`${REF.rate}%`, `${REF.months} か月`, `${REF.days} 日`, `${REF.min.toLocaleString('ja-JP')} 円`, `${REF.leaveMin.toLocaleString('ja-JP')} 円`, REF_SCOPE]) assert.ok(all.includes(v), v);
  assert.equal(new Set(REF_TERMS.map((x) => x.id)).size, REF_TERMS.length); for (const x of REF_TERMS) assert.ok(x.lead || x.items?.length, x.title);
  for (const must of ['who', 'counts', 'not', 'amount', 'pay', 'please', 'never', 'check', 'privacy', 'change', 'contact']) assert.ok(REF_TERMS.some((x) => x.id === must), must);
  assert.ok(REF_SHORT.some(([k, v]) => k === '対象' && v === REF_SCOPE)); assert.ok(REVIEW.length >= 4);
  // 「対象」と書くのは、数えられる物だけ：Web の LARUbot・LARU CALL・LARU SEO は、毎晩、larubot のお支払いの一覧を読んで数えている（lib/referral/charges.ts）
  if (!REF_COUNTS_BOT_WEB) assert.doesNotMatch(REF_SCOPE, /LARUbot|LARU CALL|LARU SEO/); else { assert.match(REF_SCOPE, /LARUbot・LARU CALL・LARU SEO/); assert.match(readFileSync(at('app/api/cron/referral/route.ts'), 'utf8'), /hpServerClientFromEnv\(\)/); }
});
test('紹介プログラムの案内：プランの一覧と料金は控えから。会社の数を増やす計算は置かない', () => {
  const m = shown('app/laruHP/guide/partner/Months.tsx'), page = shown('app/laruHP/guide/partner/page.tsx');
  assert.match(m, /PLANS\.map/); for (const p of PLANS) assert.ok(m.includes(p.id === 'hp' ? 'hp: MONTHLY.hp' : p.id), p.id); assert.equal(MONTHLY.hp, PLANS[0].monthly);
  assert.match(m, /収入を約束するものではありません/); assert.doesNotMatch(m, /type="range"/); assert.doesNotMatch(page, /稼げ|かせげ|儲か|不労|人が参加/);
});
