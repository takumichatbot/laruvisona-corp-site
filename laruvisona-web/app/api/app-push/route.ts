import { NextResponse } from 'next/server';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { readContactBody } from '@/lib/contact-contract';
import { appPushAvailability } from '@/lib/app-push-senders';

/**
 * アプリ（iOS／Android）の通知の端末トークン（2026-11-08・ストアアプリ試作）。
 *   POST   { token, platform }  この端末を、ログイン中の人に結び付ける（前の人の結び付きは同じ処理で外す）
 *   DELETE { token }            この端末の結び付きを外す（ログアウトの前・通知を選んでいない人のログイン後）
 *   PATCH  { token }            この端末が、ログイン中の人に結び付いているか（{ owned }）
 *   GET                         どちらの OS へ送れるか（{ ios, android }。鍵があるか。2026-12-02）。アプリは送れない OS では通知の申し込みを出さない
 * 端末トークンを持っていること＝その端末を持っていること、として扱う。DELETE は持ち主に限らず外す
 * （前の人がログアウトの通信に失敗しても、次の人がログインした時点で前の人宛ての通知を止めるため）。
 * 実際の配送（APNs／FCM）は lib/app-push.ts・lib/app-push-senders.ts。鍵の設定がなければ送らない。
 */
const TOKEN = /^[A-Za-z0-9:_\-.]{16,4096}$/;

async function readToken(req: Request, allowPlatform: boolean) {
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 8_000); } catch { return null; }
  const keys = allowPlatform ? ['token', 'platform'] : ['token'];
  if (Object.keys(body).some((k) => !keys.includes(k))) return null;
  if (typeof body.token !== 'string' || !TOKEN.test(body.token)) return null;
  if (allowPlatform && body.platform !== 'ios' && body.platform !== 'android') return null;
  return { token: body.token, platform: body.platform as 'ios' | 'android' | undefined };
}

// 今の形は Supabase のログイン、LARU アカウントの形は larubot のアクセストークン（lib/hp-account/context.ts）。
// 端末の結び付きは人（profiles.id）ごと（会社ごとではない）
async function current(): Promise<{ ctx: HpContext } | { response: Response }> {
  const c = await hpContext();
  return c.ok ? { ctx: c.ctx } : { response: c.response };
}

export async function POST(req: Request) {
  const c = await current();
  if ('response' in c) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  const input = await readToken(req, true);
  if (!input?.platform) return NextResponse.json({ error: 'Invalid token' }, { status: 400 });
  const { error } = await ctx.service().rpc('claim_hp_app_push_token', { p_user: user.id, p_token: input.token, p_platform: input.platform });
  if (error) return NextResponse.json({ error: 'Token storage unavailable' }, { status: 503 });
  // LARU アカウントの形：この端末で、いまの会社（larubot で確かめたトークンの cid）も使っている、と控える。
  // larubot の知らせ（会社ごと）は、ここに控えた会社の端末へ出す（90 の 18・lib/laru-auth/activity-push.ts）。
  // 控えられなくても結び付けは済んでいる（会社ごとの通知が出ないだけ。次に開いたときに、もう一度控える）
  const cid = ctx.scope.mode === 'larubot' ? ctx.scope.cid : null;
  if (cid) {
    const noted = await ctx.service().rpc('laruhp_note_push_company', { p_user: user.id, p_token: input.token, p_cid: cid });
    if (noted.error) console.error('[app-push] 会社を控えられません', noted.error.message);
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const c = await current();
  if ('response' in c) return c.response;
  const { ctx } = c;
  const input = await readToken(req, false);
  if (!input) return NextResponse.json({ error: 'Invalid token' }, { status: 400 });
  const { error } = await ctx.service().from('hp_app_push_tokens').delete().eq('token', input.token);
  if (error) return NextResponse.json({ error: 'Token storage unavailable' }, { status: 503 });
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request) {
  const c = await current();
  if ('response' in c) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  const input = await readToken(req, false);
  if (!input) return NextResponse.json({ error: 'Invalid token' }, { status: 400 });
  const { data, error } = await ctx.service().from('hp_app_push_tokens').select('id')
    .eq('token', input.token).eq('user_id', user.id).is('disabled_at', null).limit(1);
  if (error) return NextResponse.json({ error: 'Token storage unavailable' }, { status: 503 });
  return NextResponse.json({ owned: (data ?? []).length > 0 });
}

export async function GET() {
  const c = await current();
  if ('response' in c) return c.response;
  return NextResponse.json(appPushAvailability());
}
