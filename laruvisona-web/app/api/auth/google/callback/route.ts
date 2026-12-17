import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { hpContext } from '@/lib/hp-account/context';
import { OAUTH_STATE_COOKIE, oauthStateMatches } from '@/lib/oauth-state';
import { GSC_TICKET_COOKIE, readTicket } from '@/lib/hp-account/browser-ticket';
import { createServiceClient } from '@/lib/supabase/server';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const error = searchParams.get('error');

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';
  const cookieStore = await cookies();
  // アプリから始めたとき（札の Cookie がある）：終わったら、アプリへ戻る案内のページへ（2026-12-17）
  const ticket = cookieStore.get(GSC_TICKET_COOKIE)?.value ?? null;
  const done = (query: string) => {
    const res = NextResponse.redirect(ticket ? `${appUrl}/api/auth/google/app-done?${query}` : `${appUrl}/laruHP/settings?${query}`);
    // state Cookie と札は成否にかかわらず使い捨て（同じ state・札を再利用させない）
    res.cookies.set(OAUTH_STATE_COOKIE, '', { httpOnly: true, path: '/api/auth/google', maxAge: 0 });
    res.cookies.set(GSC_TICKET_COOKIE, '', { httpOnly: true, path: '/api/auth/google', maxAge: 0 });
    return res;
  };
  const fail = (reason: string) => done(`gsc=error&reason=${reason}`);

  if (error || !code || !state) return fail('missing_params');

  // 1) CSRF: この認可を開始したブラウザ自身であること
  if (!oauthStateMatches(state, cookieStore.get(OAUTH_STATE_COOKIE)?.value)) {
    return fail('state_mismatch');
  }

  // 2) 書き込み先は state ではなく、いまログインしているユーザー。
  //    （ユーザーIDは秘密ではないため、state 由来のIDを信用すると他人の行に書ける）
  //    （今の形は Supabase、LARU アカウントの形は larubot のログイン。Google の接続は人ごと＝profiles）
  //    アプリから始めたときは、アプリの API がその人に作った札（署名・期限を確かめる。lib/hp-account/browser-ticket.ts）
  let writer: { userId: string; service: () => ReturnType<typeof createServiceClient> } | null = null;
  if (ticket) {
    const t = readTicket(ticket, 'gsc');
    if (!t) return fail('ticket');
    writer = { userId: t.userId, service: () => createServiceClient() };
  } else {
    const c = await hpContext();
    if (!c.ok) return fail('not_signed_in');
    writer = { userId: c.ctx.user.id, service: () => c.ctx.service() as unknown as ReturnType<typeof createServiceClient> };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return fail('not_configured');

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${appUrl}/api/auth/google/callback`,
      grant_type: 'authorization_code',
    }),
  });

  const tokens = await tokenRes.json().catch(() => ({})) as { refresh_token?: string };
  if (!tokenRes.ok || !tokens.refresh_token) return fail('no_refresh_token');

  const { data: updated, error: updateError } = await writer.service()
    .from('profiles')
    .update({ google_refresh_token: tokens.refresh_token })
    .eq('id', writer.userId)
    .select('id');
  if (updateError || updated?.length !== 1) return fail('save_failed');

  return done('gsc=connected');
}
