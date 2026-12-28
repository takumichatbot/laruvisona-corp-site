import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal } from '@/lib/hp-account/scope';
import { refChange, refRefusal, refView } from '@/lib/referral/service';
import { RefError, type RefDb } from '@/lib/referral/store';

// LARU の紹介（参加する人の画面：Web の /laruHP/partner・アプリの hp.partner）。2026-12-28
//
// GET  /api/referral             … 参加しているか・紹介リンク・押された数と報酬・決まり・そのまま使える文と画像
// POST /api/referral { op, … }   … join（参加）・code（リンクの文字）・member（名前と場所）・bank（振込先）・bank-off・leave（やめる）
export const dynamic = 'force-dynamic';

const failed = (e: unknown) => {
  if (e instanceof RefError) return NextResponse.json({ error: e.message, ...(e.field ? { field: e.field } : {}) }, { status: e.status });
  console.error('[referral]', e instanceof Error ? `${e.name} ${e.message}`.slice(0, 200) : 'unknown');
  return NextResponse.json({ error: 'できませんでした。時間をおいて、もう一度お試しください' }, { status: 503 });
};

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = refRefusal(c.ctx);
  if (refused) return refused;
  try { return NextResponse.json(await refView(c.ctx.service() as unknown as RefDb, (c.ctx.scope as { cid: string }).cid), { headers: { 'Cache-Control': 'no-store' } }); } catch (e) { return failed(e); }
}

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = refRefusal(c.ctx) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 20_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  try {
    const { view, said } = await refChange(c.ctx.service() as unknown as RefDb, { cid: (c.ctx.scope as { cid: string }).cid, sub: c.ctx.user.id, email: c.ctx.user.email }, body, new Date());
    return NextResponse.json({ ...view, said }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return failed(e); }
}
