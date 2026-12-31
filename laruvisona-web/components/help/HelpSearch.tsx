'use client';
import { useState } from 'react';
import { Search } from 'lucide-react';
import { findHelp } from '@/lib/help/find';

/** 使い方を、言葉でさがす */
export default function HelpSearch({ quick }: { quick: ReadonlyArray<readonly [word: string, href: string]> }) {
  const [q, setQ] = useState(''), found = findHelp(q).slice(0, 8);
  return (
    <div className="hh-search">
      <label><Search size={20} aria-hidden="true" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="例：写真を替える・解約" aria-label="使い方をさがす" autoComplete="off" enterKeyHint="search" /></label>
      {q.trim() ? (
        <div className="hh-found" role="status">
          {found.length ? <ul>{found.map((x) => <li key={x.id}><a href={x.href}><b>{x.label}</b><span>{x.sub}</span></a></li>)}</ul>
            : <p>「{q.trim()}」は、見つかりませんでした。ほかの言葉で入れるか、下の「お問い合わせ」から送ってください。</p>}
        </div>
      ) : <p className="hh-quick"><span>よく見られる</span>{quick.map(([word, href]) => <a key={href} href={href}>{word}</a>)}</p>}
    </div>
  );
}
