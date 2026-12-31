'use client';
/*
  管理画面の「さがす」：画面の名前・やりたいこと・使い方のページを、言葉でさがして開く。2026-12-31
  ひらくのは、メニューのいちばん上の「さがす」か、⌘K（Windows は Ctrl+K）。一覧は lib/laruhp-find.ts
*/
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { helpItems } from '@/lib/help/find';
import { findIn, findPages } from '@/lib/laruhp-find';
import { NAV_ICON_PATHS } from '@/lib/laruhp-nav';

export default function FindBox({ client, help, onClose }: { client: boolean; /** 使い方のページも一緒にさがす */ help: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState(''), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null);
  const [items] = useState(() => [...findPages(client), ...(help ? helpItems() : [])]), found = findIn(items, query), now = Math.min(at, Math.max(0, found.length - 1));
  useEffect(() => {
    const root = document.documentElement, was = root.style.overflow, before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = was; before?.focus?.(); };
  }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [now]);
  // 使い方は、いまの画面を残したまま、別のタブで開く
  const go = (href: string) => { onClose(); if (/^https:/.test(href)) window.open(href, '_blank', 'noopener'); else router.push(href); };
  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;     // 変換の途中の Enter で、開いてしまわないように
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(now + 1, found.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(now - 1, 0)); }
    else if (e.key === 'Enter' && found[now]) { e.preventDefault(); go(found[now].href); }
  };
  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center bg-slate-900/50 px-3 pt-[8vh] sm:pt-[14vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="さがす" onKeyDown={key} className="w-full max-w-lg overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl" data-testid="find">
        <div className="flex items-center gap-3 border-b border-gray-100 px-4">
          <Search size={18} aria-hidden="true" className="flex-shrink-0 text-gray-400" />
          <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} placeholder="やりたいことを入れる（例：独自ドメイン・返信・写真）" aria-label="やりたいことを入れる" role="combobox" aria-expanded="true" aria-controls="find-list" aria-activedescendant={found[now] ? `find-${now}` : undefined}
            className="min-h-[52px] flex-1 bg-transparent text-base text-gray-900 placeholder-gray-400 outline-none sm:text-sm" />
          <button type="button" onClick={onClose} className="min-h-[40px] flex-shrink-0 rounded-lg px-2 text-xs font-semibold text-gray-600 hover:bg-gray-100">閉じる</button>
        </div>
        {found.length ? (
          <ul ref={list} id="find-list" role="listbox" aria-label="見つかったもの" className="max-h-[56vh] overflow-y-auto py-2">
            {found.map((i, n) => (
              <li key={`${i.kind}-${i.id}`} id={`find-${n}`} role="option" aria-selected={n === now}>
                <button type="button" tabIndex={-1} onClick={() => go(i.href)} onMouseMove={() => { if (n !== now) setAt(n); }} className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${n === now ? 'bg-sky-50' : ''}`}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`flex-shrink-0 ${n === now ? 'text-sky-700' : 'text-gray-400'}`} dangerouslySetInnerHTML={{ __html: NAV_ICON_PATHS[i.icon] }} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-gray-900">{i.label}</span>{i.sub && <span className="block truncate text-xs text-gray-600">{i.sub}</span>}</span>
                  {i.kind === 'help' && <span className="flex-shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">使い方</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="px-5 py-8 text-center text-sm leading-relaxed text-gray-600" role="status">「{query}」は、見つかりませんでした。<br />ほかの言葉で、もう一度入れてみてください。</p>}
      </div>
    </div>
  );
}
