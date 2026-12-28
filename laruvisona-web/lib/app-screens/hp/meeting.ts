/* HP の画面の記述：「打ち合わせの予約」の節（LARUbot の日程調整を選んで置く）。2026-12-28（larubot の「Web の返事 15」の 5 章）

  節の画面（./editor の hp.edit.block）が使う。決まりと文は lib/meetings.ts（Web の制作スタジオと同じ）。リンクは /api/hp/meetings で読む
*/
import type { Block as SiteBlock } from '@/types/laruHP';
import { MEETING_APP_SCREEN, meetingChoices, meetingId, meetingNote, meetingPatch, type MeetingAnswer } from '@/lib/meetings';
import type { FieldDef } from '@/lib/studio-schema';
import type { Env, OpEnv } from '../registry';
import { fieldError, type Block } from '../wire';

type Data = Record<string, unknown>;
export const readMeetings = async (e: Env): Promise<MeetingAnswer | null> => { const r = await e.api('GET', '/api/hp/meetings'); return r.ok ? r.data as MeetingAnswer : null; };

/** ひとことに添える「日程調整を開く」（LARU の画面を開けない前の版のアプリでは、文だけ） */
export const openMeetings = (e: Env) => ((e.ver ?? 1) >= 4 ? { action: { label: '日程調整を開く', open: { laru: { service: 'chat' as const, screen: MEETING_APP_SCREEN } } } } : {});

/** 節の画面に足すひとことと、「出す日程調整」に入れる選び先 */
export async function meetingParts(e: Env, block: SiteBlock): Promise<{ top: Block[]; field: (f: FieldDef) => FieldDef }> {
  const now = await readMeetings(e), d = (block.data ?? {}) as Data, note = meetingNote(now, d), options = meetingChoices(now?.items ?? [], d);
  return {
    top: note ? [{ type: 'note', ...note, ...openMeetings(e) }] : [],
    field: (f) => (f.key === 'link' ? { ...f, options, ...(options.length ? {} : { hint: '1 本作ると、ここに出ます' }) } : f),
  };
}

/** 保存：選んだリンクの番号と、見本・部品が動かないときの行き先に使う名前と URL を、節に入れる */
export async function meetingValues(e: OpEnv, block: SiteBlock, link: unknown): Promise<SiteBlock> {
  const d = (block.data ?? {}) as Data, id = typeof link === 'string' ? link : '';
  if (!id) return block;
  const l = (await readMeetings(e))?.items.find((x) => x.id === id);
  if (l) return { ...block, data: { ...d, ...meetingPatch(l) } } as SiteBlock;
  // いま読めない・見つからないとき：選んであった分は、そのまま（一覧に無い番号は受けない）
  if (id !== meetingId(d)) throw fieldError('link', '選び直してください。');
  return block;
}
