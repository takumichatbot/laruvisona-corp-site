'use client';
/**
 * 制作スタジオ：「打ち合わせの予約」の節で、LARUbot の日程調整のリンクを選ぶ。2026-12-28（larubot の「Web の返事 15」の 5 章）
 *
 * リンクは、いま開いている会社のもの（/api/hp/meetings）。決まりと文は lib/meetings.ts（アプリと同じ）
 */
import { useCallback, useEffect, useState } from 'react';
import type { Block } from '@/types/laruHP';
import { MEETING_WEB, meetingChoices, meetingId, meetingNote, meetingPatch, type MeetingAnswer } from '@/lib/meetings';

export type MeetingState = { answer: MeetingAnswer | null; loading: boolean; retry: () => void };

/** want：この節を開いているか（開いたときに、はじめて読む） */
export function useMeetings(want: boolean): MeetingState {
  const [answer, setAnswer] = useState<MeetingAnswer | null>(null);
  const [done, setDone] = useState(-1);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!want || done === again) return;
    let alive = true;
    void (async () => {
      let r: MeetingAnswer | null = null;
      try { const res = await fetch('/api/hp/meetings', { cache: 'no-store' }); if (res.ok) r = await res.json() as MeetingAnswer; } catch { /* 読めない：下の案内 */ }
      if (alive) { setAnswer(r); setDone(again); }
    })();
    return () => { alive = false; };
  }, [want, done, again]);
  return { answer, loading: want && done !== again, retry: useCallback(() => setAgain((n) => n + 1), []) };
}

export default function MeetingPick({ block, state, label, hint, onData }: { block: Block; state: MeetingState; label: string; hint?: string; onData: (next: Record<string, unknown>) => void }) {
  const d = (block.data ?? {}) as Record<string, unknown>, items = state.answer?.items ?? [], options = meetingChoices(items, d), note = state.loading ? null : meetingNote(state.answer, d);
  return (
    <div className="mb-5" data-meeting-pick>
      <label className="block text-[13px] font-bold text-slate-700 mb-2" htmlFor="meeting-link">{label}</label>
      {state.loading && !options.length ? <p className="text-[12px] text-slate-500" role="status">読み込んでいます…</p>
        : options.length > 0 && (
          <select id="meeting-link" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900" value={meetingId(d)}
            onChange={(e) => onData({ ...d, ...(items.some((l) => l.id === e.target.value) || !e.target.value ? meetingPatch(items.find((l) => l.id === e.target.value)) : {}) })}>
            <option value="">選んでください（選ぶまで、サイトには出ません）</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      {hint && options.length > 0 && <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{hint}</p>}
      {note && (
        <div role="status" className={`mt-2 rounded-lg border p-3 text-[12px] leading-relaxed ${note.tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
          <p className="m-0">{note.text}</p>
          <div className="mt-1 flex flex-wrap gap-x-5">
            <a href={MEETING_WEB} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-[12px] font-bold text-sky-700 hover:underline">日程調整の画面を開く ↗</a>
            <button type="button" onClick={state.retry} className="min-h-11 text-[12px] font-bold text-sky-700 hover:underline">もう一度読む</button>
          </div>
        </div>
      )}
    </div>
  );
}
