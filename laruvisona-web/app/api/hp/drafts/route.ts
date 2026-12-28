import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { readContactBody } from '@/lib/contact-contract';
import { clientIp } from '@/lib/rate-limit';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { inboxDraft, inboxInfo, openInbox, type OpenInbox } from '@/lib/affiliate/inbox';
import { AffRefusal } from '@/lib/affiliate/service';

// 使っている AI から、記事の下書きを受け取る口（lib/affiliate/inbox.ts）。2026-12-28
//   GET  … サイトのテーマ・もうある記事の題・商品・決まり
//   POST … 下書きを 1 本入れる { title, content, category?, from? }。公開はしない
// 合言葉（Authorization: Bearer ldr_…）は、サイトごと。できるのはこの 2 つだけ
export const dynamic = 'force-dynamic';

async function enter(req: Request): Promise<{ box: OpenInbox } | { res: Response }> {
  const db = createServiceClient(), key = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  // 当てずっぽうで試せないように、回数を限る
  if (await claimPublicRate(db, 'aff-inbox-try', clientIp(req), 300) !== 'allowed') return { res: NextResponse.json({ error: '回数が多すぎます。少し待ってから、もう一度お試しください' }, { status: 429 }) };
  const box = key ? await openInbox(db, key).catch(() => null) : null;
  return box ? { box } : { res: NextResponse.json({ error: '合言葉が違うか、止められています。LARU の「アフィリエイト」の「AI から下書きを受け取る」で、作り直してください' }, { status: 401, headers: { 'www-authenticate': 'Bearer' } }) };
}
export async function GET(req: Request) {
  const e = await enter(req);
  if ('res' in e) return e.res;
  return NextResponse.json(await inboxInfo(createServiceClient(), e.box));
}
export async function POST(req: Request) {
  const e = await enter(req);
  if ('res' in e) return e.res;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 400_000); } catch { return NextResponse.json({ error: '中身を、JSON（title・content）で送ってください' }, { status: 400 }); }
  const db = createServiceClient();
  if (await claimPublicRate(db, 'aff-inbox-day', e.box.site.id, 100, 86_400) !== 'allowed') return NextResponse.json({ error: 'きょう入れられる下書きの数（100 本）に届きました' }, { status: 429 });
  try { return NextResponse.json({ ok: true, ...await inboxDraft(db, e.box, body, new Date()), published: false }, { status: 201 }); }
  catch (x) {
    if (x instanceof AffRefusal) return NextResponse.json({ error: x.message }, { status: x.status });
    console.error('[affiliate] 下書きの受け箱', (x as Error)?.message?.slice(0, 160));
    return NextResponse.json({ error: '下書きを保存できませんでした。時間をおいて、もう一度お試しください' }, { status: 503 });
  }
}
