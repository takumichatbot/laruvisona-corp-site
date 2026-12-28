import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { webLoginConfig, sessionCookieOptions } from '@/lib/hp-account/web-login';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { countable, readRef, refCookieName, refTarget, REF_COOKIE_AGE, sealRef } from '@/lib/referral/link';
import { refLive } from '@/lib/referral/open';
import { REF_CODE } from '@/lib/referral/rules';
import { refClick, type RefDb } from '@/lib/referral/store';

/*
  LARU の紹介リンク（laruhp.com/r/<文字> → proxy.ts → ここ → 案内のページ）。2026-12-28
  来たことを、暗号にした cookie で 90 日だけ覚える（登録と申し込みのときに読む。lib/referral/arrive.ts）。だれが押したかは控えない。
  知らない文字・参加をやめた人のリンク・公開の前・DB を読めないとき：何も覚えずに、案内のページへ送るだけ（リンクを押した人を、行き止まりにしない）
*/
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toLowerCase(), to = req.nextUrl.searchParams.get('to'), res = NextResponse.redirect(refTarget(to), 302);
  res.headers.set('cache-control', 'no-store');
  res.headers.set('x-robots-tag', 'noindex');
  const login = webLoginConfig(), pg = postgrestConfigFromEnv();
  if (!refLive() || !REF_CODE.test(code) || !login.ok || !pg) return res;
  const db = serviceDb(pg) as unknown as RefDb, name = refCookieName(login.cfg.secure), now = new Date();
  const before = readRef(login.cfg.keys, req.cookies.get(name)?.value, now);
  // 同じ人が、同じリンクを 1 日に何度押しても 1 回。同じ所から続けて押されたものは、数えない（押された数を増やすいたずら）
  let count = countable(req.headers) && !(before?.code === code && now.getTime() - before.at.getTime() < 86_400_000);
  if (count) {
    const from = createHash('sha256').update(`${req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? ''}|${code}`).digest('hex').slice(0, 32);
    count = (await claimPublicRate(db as Parameters<typeof claimPublicRate>[0], 'ref-click', from, 5, 3600)) === 'allowed';
  }
  if (await refClick(db, code, count)) {
    const mark = sealRef(login.cfg.keys, code, now);
    res.cookies.set(name, mark, sessionCookieOptions(login.cfg, REF_COOKIE_AGE));
    // larubot.tokyo へ送るときは、印も渡す（そちらの画面から登録した人も、数えられるように）
    res.headers.set('location', refTarget(to, mark));
  }
  return res;
}
