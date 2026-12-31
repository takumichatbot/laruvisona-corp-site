'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** 管理画面の小さな窓。Esc と外側で閉じる（送っている間は閉じない）。開いている間は、後ろの画面を動かさない */
export default function Dialog({ title, children, onClose, busy = false, wide = false }: { title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null), now = useRef({ onClose, busy });
  useEffect(() => { now.current = { onClose, busy }; });
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null, root = document.documentElement, was = root.style.overflow;
    box.current?.focus(); root.style.overflow = 'hidden';
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !now.current.busy) now.current.onClose(); };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); root.style.overflow = was; before?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl outline-none sm:rounded-2xl sm:p-6 ${wide ? 'sm:max-w-xl' : 'sm:max-w-md'}`}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-base font-bold leading-snug text-gray-900">{title}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="閉じる" className="-mr-2 -mt-2 grid h-11 w-11 flex-shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 disabled:opacity-40"><X size={18} aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
