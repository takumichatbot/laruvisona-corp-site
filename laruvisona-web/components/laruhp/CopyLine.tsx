'use client';
import { useState } from 'react';

/** 人に送る URL など：1 行で見せて、コピーと「見る」を付ける。コピーできたかどうかは、ボタンの文字で伝える */
export default function CopyLine({ text, label, view = false }: { text: string; label: string; view?: boolean }) {
  const [state, setState] = useState<'' | 'ok' | 'ng'>('');
  const copy = () => { const back = () => setTimeout(() => setState(''), 2500); navigator.clipboard.writeText(text).then(() => { setState('ok'); back(); }, () => { setState('ng'); back(); }); };
  const btn = 'inline-flex min-h-[40px] flex-shrink-0 items-center rounded-lg border border-gray-300 bg-white px-3 text-xs font-semibold text-gray-700 hover:bg-gray-50';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input readOnly value={text} aria-label={label} onFocus={(e) => e.target.select()} className="min-h-[40px] min-w-[180px] flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 text-xs text-gray-800 outline-none focus:border-sky-500" />
      <button type="button" onClick={copy} className={btn}>{state === 'ok' ? 'コピーしました' : state === 'ng' ? 'コピーできませんでした' : 'コピー'}</button>
      {view && <a href={text} target="_blank" rel="noopener noreferrer" className={btn}>見る</a>}
    </div>
  );
}
