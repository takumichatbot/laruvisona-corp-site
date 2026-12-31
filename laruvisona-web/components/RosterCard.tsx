'use client';
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { actingClient } from '@/lib/hp-account/web-client';
import { rosterPersonWeb, rosterRows, rosterWeb, type RosterSeen } from '@/lib/roster';

/**
 * 問い合わせの画面に出す「お客さまの名簿」。その方の、いまの段階・タグ・次に連絡する日と、名簿で開くボタン。2026-12-28
 * 前は、問い合わせごとにタグ・メモ・連絡する日を持っていた（同じ人の問い合わせが 2 つあると、2 か所に分かれていた）。lib/roster.ts
 * 問い合わせを替えたら key で作り直す
 */
export default function RosterCard({ id, personRef }: { id: string; personRef: string }) {
  const [seen, setSeen] = useState<RosterSeen | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    fetch(`/api/contacts/roster?${new URLSearchParams({ id })}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { seen?: RosterSeen | null } | null) => { if (on) setSeen(d?.seen ?? null); })
      .catch(() => { if (on) setSeen(null); });
    return () => { on = false; };
  }, [id]);
  const rows = rosterRows(seen), here = seen?.here !== false;
  return (
    <section aria-label="お客さまの名簿" data-roster>
      <h3 className="text-xs font-bold text-gray-500 mb-2">お客さまの名簿</h3>
      <div className="min-h-[24px] text-sm" aria-live="polite">
        {seen === undefined ? <p className="text-xs text-gray-500">読み込んでいます…</p>
          : rows.length ? (
            <dl className="space-y-1.5">
              {rows.map((r) => <div key={r.label} className="flex gap-2"><dt className="w-28 flex-shrink-0 text-xs text-gray-500 pt-0.5">{r.label}</dt><dd className="text-gray-900">{r.value}</dd></div>)}
            </dl>
          ) : <p className="text-xs text-gray-500">{here ? 'この方の段階・タグ・メモ・次に連絡する日は、名簿で付けられます。' : '名簿に入るまで、少しかかることがあります。'}</p>}
      </div>
      <a href={here ? rosterPersonWeb(personRef, actingClient()) : rosterWeb(actingClient())} target="_blank" rel="noopener noreferrer"
        className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 text-sm font-bold text-sky-700 hover:bg-sky-100 transition-colors">
        {here ? '名簿で開く' : '名簿を開く'}<ExternalLink size={14} aria-hidden="true" />
      </a>
    </section>
  );
}
