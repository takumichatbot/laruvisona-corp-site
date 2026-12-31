import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { OAUTH_STATE_COOKIE, OAUTH_STATE_MAX_AGE_SEC, createOAuthState } from '@/lib/oauth-state';
import { GSC_TICKET_COOKIE, claimTicketOnce, readTicket } from '@/lib/hp-account/browser-ticket';
import { createServiceClient } from '@/lib/supabase/server';

export async function GET(req: Request) {
  // アプリから（2026-12-17）：アプリの中のブラウザには HP のセッションが無いので、アプリの API が作った札（1 回だけ・10 分）で始める。
  // 札は、コールバックまで httpOnly の Cookie で持ち回る（書き込み先の人は、札の署名が合うときだけ札から決める）
  const ticket = new URL(req.url).searchParams.get('ticket');
  if (ticket !== null) {
    const done = (q: string) => NextResponse.redirect(new URL(`/api/auth/google/app-done?${q}`, appUrl()));
    const t = readTicket(ticket, 'gsc');
    if (!t) return done('gsc=error&reason=ticket');
    if (!process.env.GOOGLE_CLIENT_ID) return done('gsc=error&reason=not_configured');
    if (!(await claimTicketOnce(createServiceClient(), 'gsc', t.nonce))) return done('gsc=error&reason=ticket_used');
    const res = start();
    res.cookies.set(GSC_TICKET_COOKIE, ticket, cookieOpts());
    return res;
  }

  // ログインしているか（今の形は Supabase、LARU アカウントの形は larubot のログイン）。一時的に確かめられないときは 503 のまま
  const c = await hpContext();
  if (!c.ok) return c.response.status === 401 ? NextResponse.redirect(new URL('/laruHP/auth/login', req.url)) : c.response;
  if (!process.env.GOOGLE_CLIENT_ID) return NextResponse.json({ error: 'いまは、Google とつなげません。時間をおいて、もう一度お試しください' }, { status: 500 });
  const res = start();
  // Web から始めたときは、前に残ったアプリの札を消す（Web のセッションで書く）
  res.cookies.set(GSC_TICKET_COOKIE, '', { ...cookieOpts(), maxAge: 0 });
  return res;
}

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';
const cookieOpts = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  // Google からの戻りはトップレベル GET 遷移なので lax で届く。strict だと届かない。
  sameSite: 'lax' as const,
  path: '/api/auth/google',
  maxAge: OAUTH_STATE_MAX_AGE_SEC,
});

/** Google の同意の画面へ */
function start() {
  // state はユーザーIDではなく使い捨ての乱数。同じ値を httpOnly Cookie に置き、
  // コールバックで突き合わせる（書き込み先はコールバック時のセッションか、アプリの札から決める）。
  const state = createOAuthState();
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${appUrl()}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
  res.cookies.set(OAUTH_STATE_COOKIE, state, cookieOpts());
  return res;
}
