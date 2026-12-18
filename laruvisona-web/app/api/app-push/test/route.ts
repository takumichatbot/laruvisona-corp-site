import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hpContext } from '@/lib/hp-account/context';
import { readContactBody } from '@/lib/contact-contract';
import { sendAppPushToUser } from '@/lib/app-push';

/**
 * アプリの通知を試す（2026-12-18）。POST {} で、ログイン中の人の端末へ 1 通だけ送る。
 * 届けば、この端末で通知を受け取れている（APNs の鍵・端末の登録・端末の許可がそろっている）と分かる。
 * 種類ごとの受け取り（lib/app-push-prefs.ts）には関係なく送る（どの種類でもない）。押して開くと、アプリのはじめの画面。
 * 同じ人は 30 秒あける（この処理の中だけで数える。サーバーを作り直すと数え直す）
 */
const GAP_MS = 30_000;
const last = new Map<string, number>();

const TEST_PUSH = { title: 'LARU', body: '通知のテストです。これが見えていれば、この端末で通知を受け取れています。', url: '/' } as const;

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  try { await readContactBody(req, 200); } catch { return NextResponse.json({ error: '送った形が違います。' }, { status: 400 }); }
  const now = Date.now();
  if (now - (last.get(ctx.user.id) ?? 0) < GAP_MS) return NextResponse.json({ error: '続けて送るには、30 秒ほどあけてください。' }, { status: 429 });
  last.set(ctx.user.id, now);
  if (last.size > 5000) for (const [k, t] of last) if (now - t > GAP_MS) last.delete(k);

  const r = await sendAppPushToUser(ctx.user.id, { ...TEST_PUSH }, ctx.service() as unknown as SupabaseClient);
  if ('unavailable' in r && r.unavailable) return NextResponse.json({ error: '通知の仕組みの準備ができていません。' }, { status: 503 });
  if ('error' in r && r.error) return NextResponse.json({ error: '送れませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  if (r.sent > 0) return NextResponse.json({ sent: r.sent });
  // 1 つも送れなかった：登録が無い・古くなっていた（端末がトークンを捨てた）・その OS の鍵が無い
  last.delete(ctx.user.id);
  const error = r.failed > 0
    ? '端末の通知の登録が古くなっていました。「この端末で通知を受け取る」を、もう一度オンにしてください。'
    : 'この端末の通知が、まだ登録されていません。「この端末で通知を受け取る」をオンにしてください。';
  return NextResponse.json({ error }, { status: 409 });
}
