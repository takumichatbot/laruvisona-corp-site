import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { laruOperator } from '@/lib/hp-account/operator';
import { operatorChange, operatorView, payoutCsv } from '@/lib/referral/operator';
import { RefError, type RefDb } from '@/lib/referral/store';

// LARU の紹介の、運営の画面（/laruHP/admin/partner）の口。運営だけ。2026-12-28
// GET ?csv=1 は、振り込みに使う表。POST { op: paid | hold | due | checked | stop | resume | note, … }
export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

const failed = (e: unknown) => {
  if (e instanceof RefError) return NextResponse.json({ error: e.message, ...(e.field ? { field: e.field } : {}) }, { status: e.status });
  console.error('[admin/referral]', e instanceof Error ? `${e.name} ${e.message}`.slice(0, 200) : 'unknown');
  return NextResponse.json({ error: 'できませんでした' }, { status: 503 });
};
export async function GET(req: Request) {
  const a = await laruOperator(req);
  if (!a.ok) return NextResponse.json({ error: 'Forbidden' }, { status: a.status });
  try {
    const view = await operatorView(a.db as unknown as RefDb, new Date());
    if (new URL(req.url).searchParams.get('csv') !== '1') return NextResponse.json(view, { headers: NO_STORE });
    return new Response(payoutCsv(view.payouts), { headers: { ...NO_STORE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="laru-partner-${view.today}.csv"` } });
  } catch (e) { return failed(e); }
}
export async function POST(req: Request) {
  const a = await laruOperator(req);
  if (!a.ok) return NextResponse.json({ error: 'Forbidden' }, { status: a.status });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 20_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  try { return NextResponse.json(await operatorChange(a.db as unknown as RefDb, body, new Date()), { headers: NO_STORE }); } catch (e) { return failed(e); }
}
