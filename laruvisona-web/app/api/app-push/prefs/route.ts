import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hpContext } from '@/lib/hp-account/context';
import { readContactBody } from '@/lib/contact-contract';
import { PUSH_KINDS, isPushKind, mutedKinds, saveMuted } from '@/lib/app-push-prefs';

/**
 * アプリの通知：種類ごとの受け取り（人ごと。2026-12-18）。
 *   GET              { kinds: [{ kind, service, label }], muted: [kind…] }
 *   PUT { muted }    止める種類を決める（知らない種類は 400）。答えは GET と同じ形
 * 受け取りの設定は LARU アカウントの形（新しい DB の 90 の 18）だけ。今の形では、どれも受け取る（設定は出さない：available false）
 */
async function current() {
  const c = await hpContext();
  return c.ok ? { ctx: c.ctx } : { response: c.response };
}

export async function GET() {
  const c = await current();
  if ('response' in c) return c.response;
  const { ctx } = c;
  if (ctx.scope.mode !== 'larubot') return NextResponse.json({ available: false, kinds: PUSH_KINDS, muted: [] });
  const muted = await mutedKinds(ctx.service() as unknown as SupabaseClient, ctx.user.id);
  return NextResponse.json({ available: true, kinds: PUSH_KINDS, muted });
}

export async function PUT(req: Request) {
  const c = await current();
  if ('response' in c) return c.response;
  const { ctx } = c;
  if (ctx.scope.mode !== 'larubot') return NextResponse.json({ error: 'この形では、通知の種類は選べません。' }, { status: 404 });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 4_000); } catch { return NextResponse.json({ error: '送った形が違います。' }, { status: 400 }); }
  if (Object.keys(body).some((k) => k !== 'muted') || !Array.isArray(body.muted) || body.muted.length > PUSH_KINDS.length || !body.muted.every(isPushKind)) {
    return NextResponse.json({ error: '通知の種類が違います。' }, { status: 400 });
  }
  const r = await saveMuted(ctx.service() as unknown as SupabaseClient, ctx.user.id, body.muted);
  if ('error' in r) return NextResponse.json({ error: '保存できませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  return NextResponse.json({ available: true, kinds: PUSH_KINDS, muted: r.muted });
}
