'use client';
/**
 * 制作スタジオ：「よくある質問」を LARUbot の Q&A から出すときの、いまの様子と、出す質問を選ぶ画面への入口。2026-12-28
 * 決まりと文は lib/site-faq.ts（アプリと同じ）。プレビューには、いま出ている質問が、そのままの形で入る（app/laruHP/studio/page.tsx）
 */
import { useCallback, useEffect, useState } from 'react';
import { actingClient } from '@/lib/hp-account/web-client';
import { faqNote, faqPickWeb, type FaqState } from '@/lib/site-faq';

export type SiteFaq = { answer: FaqState | null; loading: boolean; retry: () => void };
/** want：LARUbot の Q&A から出す節があるか（あるときに、はじめて読む） */
export function useSiteFaq(siteId: string | null | undefined, want: boolean): SiteFaq {
  const [got, setGot] = useState<{ key: string; answer: FaqState | null }>({ key: '', answer: null }), [again, setAgain] = useState(0), key = want && siteId ? `${siteId}|${again}` : '';
  useEffect(() => {
    if (!key || got.key === key) return;
    let alive = true;
    void (async () => {
      let answer: FaqState | null = null;
      try { const r = await fetch(`/api/sites/${key.split('|')[0]}/faq`, { cache: 'no-store' }); if (r.ok) answer = await r.json() as FaqState; } catch { /* 読めない：下の案内 */ }
      if (alive) setGot({ key, answer });
    })();
    return () => { alive = false; };
  }, [key, got.key]);
  return { answer: key && got.key === key ? got.answer : null, loading: !!key && got.key !== key, retry: useCallback(() => setAgain((n) => n + 1), []) };
}

export default function FaqSource({ state }: { state: SiteFaq }) {
  if (state.loading) return <p className="mb-5 text-[12px] text-slate-500" role="status">読み込んでいます…</p>;
  const note = faqNote(state.answer);
  return (
    <div role="status" data-faq-source className={`mb-5 rounded-lg border p-3 text-[12px] leading-relaxed ${note.tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
      <p className="m-0">{note.text}</p>
      <div className="mt-1 flex flex-wrap gap-x-5">
        <a href={faqPickWeb(actingClient())} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-[12px] font-bold text-sky-700 hover:underline">出す質問を選ぶ（LARUbot）↗</a>
        <button type="button" onClick={state.retry} className="min-h-11 text-[12px] font-bold text-sky-700 hover:underline">もう一度読む</button>
      </div>
    </div>
  );
}
