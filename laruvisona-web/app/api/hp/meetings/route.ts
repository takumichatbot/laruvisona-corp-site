import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, scopeCid } from '@/lib/hp-account/scope';
import { hpServerClientFromEnv, LarubotApiError } from '@/lib/laru-auth/hp-server-client';
import { meetingsLive, type MeetingAnswer } from '@/lib/meetings';

// GET /api/hp/meetings — いま開いている会社の、LARUbot の「日程調整」のリンク（「打ち合わせの予約」の節で選ぶ）。LARU アカウントの形だけ
// 予約の中身は、ここには来ない（larubot が返すのは、リンクの名前・分・会い方・担当の人の名前だけ）
export const dynamic = 'force-dynamic';

const none = (state: MeetingAnswer['state']): MeetingAnswer => ({ state, items: [], max: null, canAdd: false });

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, cid = scopeCid(ctx.scope), refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const larubot = ctx.mode === 'larubot' && cid && meetingsLive() ? hpServerClientFromEnv() : null;
  if (!larubot || !cid) return NextResponse.json(none('off'), { headers: { 'Cache-Control': 'no-store' } });
  let answer: MeetingAnswer;
  try { answer = { state: 'ok', ...await larubot.meetings(cid) }; }
  catch (e) {
    // 404：larubot で、まだ日程調整を使っていない会社。ほかは、いま読めない
    answer = none(e instanceof LarubotApiError && e.status === 404 ? 'ok' : 'down');
    if (answer.state === 'down') console.error('[meetings] 日程調整のリンクを読めません', cid, e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message);
  }
  return NextResponse.json(answer, { headers: { 'Cache-Control': 'no-store' } });
}
