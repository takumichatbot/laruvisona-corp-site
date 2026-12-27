import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { readContactBody } from '@/lib/contact-contract';
import { clientIp } from '@/lib/rate-limit';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { openInbox } from '@/lib/affiliate/inbox';
import { answerMcp } from '@/lib/affiliate/mcp';

// 下書きの箱の MCP（lib/affiliate/mcp.ts）。URL を登録するだけでつながる AI 向け。URL の後ろが合言葉
export const dynamic = 'force-dynamic';
const HEADERS = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const db = createServiceClient(), { key } = await params;
  if (await claimPublicRate(db, 'aff-inbox-try', clientIp(req), 300) !== 'allowed') return NextResponse.json({ error: 'too_many_requests' }, { status: 429, headers: HEADERS });
  let box;
  try { box = await openInbox(db, key); } catch { return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: HEADERS }); }
  if (!box) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: HEADERS });
  let msg: unknown;
  try { msg = await readContactBody(req, 400_000); } catch { return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: HEADERS }); }
  const allow = async () => await claimPublicRate(db, 'aff-inbox-day', box.site.id, 100, 86_400) === 'allowed';
  try {
    const r = await answerMcp({ db, box, msg, header: (n) => req.headers.get(n), now: new Date(), allow });
    return r.body === null ? new NextResponse(null, { status: r.status, headers: HEADERS }) : NextResponse.json(r.body, { status: r.status, headers: HEADERS });
  } catch (e) {
    console.error('[affiliate] MCP', (e as Error)?.message?.slice(0, 160));
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }, { status: 500, headers: HEADERS });
  }
}
export async function GET() { return new NextResponse(null, { status: 405, headers: { ...HEADERS, allow: 'POST' } }); }
export async function DELETE() { return new NextResponse(null, { status: 405, headers: { ...HEADERS, allow: 'POST' } }); }
