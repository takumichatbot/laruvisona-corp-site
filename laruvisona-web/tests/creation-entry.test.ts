import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');

test('旧ウィザードURLは入力を保って制作スタジオへ転送する',()=>{
  const route=read('app/laruHP/onboarding/page.tsx');
  assert.match(route,/redirect\(`\/laruHP\/studio/);
  for(const key of ['industry','ref','mood'])assert.match(route,new RegExp(`'${key}'`));
  assert.doesNotMatch(route,/🍽|✨|AI一括/u);
});

test('新規登録・紹介・主要な管理導線は制作スタジオを正規入口にする',()=>{
  const signup=read('app/laruHP/auth/signup/SignupClient.tsx');
  const referral=read('app/laruHP/r/[code]/route.ts');
  const dashboard=read('app/laruHP/dashboard/DashboardClient.tsx');
  assert.match(signup,/safeLaruHpRedirect\(searchParams\.get\('redirectTo'\), '\/laruHP\/studio'\)/);
  // 紹介リンク：案内のページへ送る（lib/referral/link.ts の refTarget。旧ウィザードへは送らない）
  assert.match(referral,/NextResponse\.redirect\(refTarget\(/); assert.doesNotMatch(referral,/onboarding/);
  // 道しるべは lib/laruhp-nav.ts が正本（2026-09-17に移した）
  const nav=read('lib/laruhp-nav.ts');
  assert.match(nav,/label: '制作スタジオ'/);
  assert.doesNotMatch(nav,/'\/laruHP\/onboarding'/);
  assert.doesNotMatch(dashboard,/href: '\/laruHP\/onboarding'/);
});

test('紹介情報は転送後も登録まで保持する',()=>{
  // 2026-12-28：来たことは、登録とお申し込みをする laruvisona.jp の cookie で覚える（案内の laruhp.com を見て回っても消えない）。前の sessionStorage は使わない
  assert.match(read('app/laruHP/r/[code]/route.ts'),/mark = sealRef\(login\.cfg\.keys, code, now\);\s*res\.cookies\.set\(name, mark, /);
  assert.match(read('lib/hp-account/web-routes.ts'),/noteArrival\(/);
  assert.match(read('lib/hp-account/stripe-company.ts'),/noteArrival\(/);
  for(const f of ['app/laruHP/studio/page.tsx','app/laruHP/auth/signup/SignupClient.tsx'])assert.doesNotMatch(read(f),/laruHP_ref/);
});
