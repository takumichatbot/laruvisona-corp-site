'use client';
/*
  会社の切り替え（LARU アカウントの形の Web）。2026-12-27
  ・larubot の「わたしの会社」（/api/laru/auth/companies）を出す。1 社だけの人には、何も出さない
  ・エージェンシーのクライアントの会社は、その会社の下にまとめて並べる。エージェンシーの会社のまま、このタブだけで開く（web-client.ts の clientHref）
  ・ほかの会社は、ログインの会社そのものを切り替える（/api/laru/auth/switch）。どちらも、ページごと開き直す（画面の中の状態を残さない）
*/
import { useEffect, useState } from 'react';
import { clientHref, readWebSession, type WebSession } from '@/lib/hp-account/web-client';
import { getJson, sendJson } from '@/lib/hp-account/web-data';

type Company = { cid: string; name: string; perm: string; current: boolean; parent: string | null; stopped: boolean };
const PERM: Record<string, string> = { admin: '管理者', member: 'メンバー', readonly: '閲覧のみ' };
const HOME = '/laruHP/dashboard';

export default function CompanySwitch() {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [session, setSession] = useState<WebSession | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    void Promise.all([readWebSession(), getJson<{ companies: Company[] }>('/api/laru/auth/companies')])
      .then(([s, d]) => { if (alive) { setSession(s); setCompanies(d.companies); } })
      .catch(() => { if (alive) setCompanies([]); });   // 読めないときは、切り替えを出さないだけ（ほかの設定は使える）
    return () => { alive = false; };
  }, []);

  if (!companies || companies.length < 2) return null;
  const open = session?.cid ?? null;
  const top = companies.filter((c) => !c.parent || !companies.some((x) => x.cid === c.parent));
  const word = q.trim().toLowerCase();
  const hit = (c: Company) => !word || c.name.toLowerCase().includes(word);

  const go = async (c: Company) => {
    setBusy(c.cid); setError('');
    try {
      const base = c.parent ?? c.cid;   // ログインの会社にする会社（クライアントの会社は、エージェンシーの会社のまま開く）
      if (!companies.find((x) => x.cid === base)?.current) await sendJson('/api/laru/auth/switch', 'POST', { cid: base });
      window.location.assign(clientHref(HOME, c.parent ? c.cid : null));
    } catch (e) { setError(e instanceof Error ? e.message : '会社を切り替えられませんでした'); setBusy(''); }
  };
  const row = (c: Company, under: boolean) => {
    const now = c.cid === open;
    return (
      <li key={c.cid}>
        <button type="button" disabled={now || !!busy} aria-current={now ? 'true' : undefined} onClick={() => void go(c)} data-testid="company-choice"
          className={`w-full text-left rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${under ? 'ml-4 w-[calc(100%-1rem)]' : ''} ${now ? 'border-sky-300 bg-sky-50' : 'border-gray-200 bg-white hover:bg-gray-50'} disabled:cursor-default`}>
          <span className="min-w-0">
            <span className="block font-bold text-gray-900 break-words">{c.name || c.cid}</span>
            <span className="block text-xs text-gray-500">{[under ? 'クライアントの会社' : null, PERM[c.perm] ?? c.perm, c.stopped ? 'やめています' : null].filter(Boolean).join('・')}</span>
          </span>
          <span className="flex-none text-xs font-bold text-sky-700">{now ? '開いています' : busy === c.cid ? '切り替えています…' : '開く'}</span>
        </button>
      </li>
    );
  };
  return (
    <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6" data-testid="company-switch">
      <h2 className="font-bold text-sm mb-1 text-gray-900">会社の切り替え</h2>
      <p className="text-gray-500 text-xs mb-4">入っている会社です。サイト・問い合わせ・ご契約は、会社ごとに分かれています。</p>
      {companies.length > 8 && (
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="会社の名前でさがす" aria-label="会社をさがす"
          className="w-full mb-3 bg-gray-50 border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-900" />
      )}
      {error && <p role="alert" className="mb-3 text-xs text-red-600">{error}</p>}
      <ul className="space-y-2">
        {top.flatMap((c) => {
          const clients = companies.filter((x) => x.parent === c.cid && hit(x));
          return hit(c) || clients.length ? [row(c, false), ...clients.map((x) => row(x, true))] : [];
        })}
      </ul>
    </section>
  );
}
