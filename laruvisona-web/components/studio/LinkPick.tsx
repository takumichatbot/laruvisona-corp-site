'use client';
import { createContext, useContext, useId, useState } from 'react';
import type { Page } from '@/types/laruHP';
import { linkChoices, telLink } from '@/lib/link-choices';
import { cleanIncomingText } from '@/lib/safe-markup';

/** 節のある所（行き先に出すページと、電話番号の初めの値） */
export const LinkPlace = createContext<{ pages: Page[]; pageId: string; phone: string }>({ pages: [], pageId: '', phone: '' });
/** 行き先を入れる項目（lib/studio-schema.ts）。「打ち合わせの予約」の link は、日程調整のリンクなので別（components/studio/MeetingPick.tsx） */
export const LINK_KEYS: ReadonlySet<string> = new Set(['ctaLink', 'buttonLink', 'link']);

/**
 * ボタンやリンクの行き先。「#booking」と手で書く欄だったのを、アプリと同じ「何をするか」を選ぶ形にした。2026-12-28
 * 選び方は lib/link-choices.ts
 */
export default function LinkPick({ label, hint, value, onChange, optional, inputClass }: { label: string; hint?: string; value: unknown; onChange: (next: string) => void; /** 行き先なしも選べる（カードなど） */ optional?: boolean; inputClass: string }) {
  const place = useContext(LinkPlace), id = useId();
  const { to, options } = linkChoices(place.pages, place.pageId, value);
  // 「電話」「URL」は、書き終わるまで行き先にならない。書きかけは、ここに持つ（取り消しなどで値が変わったら、値のほうを出す）
  const [draft, setDraft] = useState<{ kind: 'tel' | 'url'; text: string } | null>(null);
  const saved = typeof value === 'string' ? value : '';
  const made = (d: { kind: 'tel' | 'url'; text: string }) => (d.kind === 'tel' ? telLink(d.text) ?? '' : /^https?:\/\/[^\s"'<>]+$/i.test(d.text) ? d.text : '');
  const live = draft && made(draft) === saved ? draft : null;
  const kind = live?.kind ?? to, text = live?.text ?? (to === 'tel' ? saved.replace(/^tel:/i, '') : to === 'url' ? saved : '');
  const write = (d: { kind: 'tel' | 'url'; text: string }) => { setDraft(d); onChange(made(d)); };
  const pick = (next: string) => {
    if (next === 'tel') write({ kind: 'tel', text: telLink(place.phone) ? place.phone : '' });
    else if (next === 'url') write({ kind: 'url', text: '' });
    else if (next !== 'keep') { setDraft(null); onChange(next); }
  };
  return (
    <div className="block mb-4">
      <label htmlFor={`${id}-to`} className="block text-[13px] font-bold text-slate-700 mb-1.5">{label}</label>
      <select id={`${id}-to`} className={inputClass} value={kind ?? ''} onChange={(e) => pick(e.target.value)}>
        {(kind === null || optional) && <option value="" disabled={!optional}>{optional ? 'リンクを出さない' : '選んでください'}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {(kind === 'tel' || kind === 'url') && <>
        <input type={kind} inputMode={kind} className={`${inputClass} mt-2`} aria-label={kind === 'tel' ? 'かける電話番号' : '開くページの URL'} placeholder={kind === 'tel' ? '03-1234-5678' : 'https://'} value={text}
          onChange={(e) => write({ kind, text: kind === 'tel' ? e.target.value.slice(0, 24) : cleanIncomingText(e.target.value.trim(), 2000) })} />
        {!made({ kind, text }) && <span className="block text-[11px] text-slate-500 mt-1">{kind === 'tel' ? '電話番号を入れてください。' : 'https:// から始まる URL を入れてください。'}</span>}
      </>}
      {hint && <span className="block text-[11px] text-slate-500 mt-1 leading-relaxed">{hint}</span>}
    </div>
  );
}
