import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { setView } from '@/lib/hp-account/set-view';

export const dynamic = 'force-dynamic';

/*
  法人向けのセットの、申し込みの画面（/laruHP/set）が読むもの。2026-12-30
  いま開いている会社の契約・申し込めるか・申し込めないときのわけ。読むだけ（申し込みは POST /api/stripe/checkout）
*/
export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const r = await setView(c.ctx);
  return NextResponse.json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } });
}
