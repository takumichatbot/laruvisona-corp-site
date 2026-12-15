import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { readContactBody } from '@/lib/contact-contract';

// 週ごとのまとめのメールを受け取るか（人ごと。今の形は Supabase、LARU アカウントの形は新しい DB の profiles）

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const user = c.ctx.user;
  const result = await c.ctx.service().from('profiles').select('digest_enabled').eq('id', user.id).maybeSingle();
  if (result.error || !result.data) return NextResponse.json({ error: '設定を取得できません' }, { status: 503 });
  return NextResponse.json({ enabled: result.data.digest_enabled !== false });
}

export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const user = c.ctx.user;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 1_000); } catch { return NextResponse.json({ error: 'Invalid enabled' }, { status: 400 }); }
  if (typeof body.enabled !== 'boolean' || Object.keys(body).some(key => key !== 'enabled')) return NextResponse.json({ error: 'Invalid enabled' }, { status: 400 });
  const result = await c.ctx.service().from('profiles')
    .update({ digest_enabled: body.enabled }).eq('id', user.id).select('id');
  if (result.error || result.data?.length !== 1) return NextResponse.json({ error: '設定を保存できません' }, { status: 503 });
  return NextResponse.json({ enabled: body.enabled });
}
