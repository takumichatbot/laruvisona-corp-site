'use client';

/*
  運営だけ：今の形（Supabase）のお客さまのサイトを、LARU アカウントの会社へ引き継ぐ画面（2026-12-16）。
  決まりは lib/hp-account/legacy-transfer.ts。まず「数える」で中身を確かめ、合っていれば「引き継ぐ」。
  Supabase の側は消さない。何度押しても、同じサイトは 2 回書かない。
*/
import { useCallback, useEffect, useState } from 'react';
import AppShell from '@/components/laruhp/AppShell';
import { ApiFail, getJson, sendJson } from '@/lib/hp-account/web-data';

type LegacyUser = { id: string; email: string | null; createdAt: string | null; sites: number; plan: string | null; status: string | null };
type Person = { sub: string; email: string | null; cid: string | null };
type Overview = { users: LegacyUser[]; people: Person[]; pairs: Array<{ old: string; sub: string; cid: string | null; email: string }> };
type Result = { dryRun: boolean; sites: number; skipped: number; rows: Record<string, number>; person: boolean; plan: string };

export default function LegacyPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [withPlan, setWithPlan] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState('');
  const [results, setResults] = useState<Record<string, Result | string>>({});

  const load = useCallback(async () => {
    try {
      const d = await getJson<Overview>('/api/laru/legacy');
      setData(d);
      setChoice(Object.fromEntries(d.pairs.map((p) => [p.old, p.sub])));
    } catch (e) { setError(e instanceof ApiFail ? e.message : '読み込めませんでした'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (u: LegacyUser, dryRun: boolean) => {
    const person = data?.people.find((p) => p.sub === choice[u.id]);
    if (!person?.cid) { setResults((r) => ({ ...r, [u.id]: '引き継ぎ先の人（会社）を選んでください' })); return; }
    setBusy(u.id);
    try {
      const r = await sendJson<Result>('/api/laru/legacy', 'POST', { old_user_id: u.id, sub: person.sub, cid: person.cid, with_plan: !!withPlan[u.id], dry_run: dryRun });
      setResults((x) => ({ ...x, [u.id]: r }));
    } catch (e) {
      setResults((x) => ({ ...x, [u.id]: e instanceof ApiFail ? e.message : '引き継げませんでした' }));
    } finally { setBusy(''); }
  };

  return (
    <AppShell title="サイトの引き継ぎ（運営）" lead="今のログインのお客さまのサイトを、LARU アカウントの会社へ移します。まず「数える」で確かめてください。">
      {error && <p className="text-sm text-red-600" data-testid="legacy-error">{error}</p>}
      {!data && !error && <p className="text-sm text-gray-500">読み込んでいます…</p>}
      {data && data.users.length === 0 && <p className="text-sm text-gray-600">引き継ぐサイトのあるお客さまはいません。</p>}
      {data && data.users.length > 0 && (
        <div className="space-y-4" data-testid="legacy-list">
          {data.users.map((u) => {
            const r = results[u.id];
            return (
              <section key={u.id} className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
                <div className="text-sm text-gray-900 font-bold">{u.email ?? '（メールなし）'}</div>
                <div className="text-xs text-gray-500">サイト {u.sites} 件・契約 {u.plan ?? 'なし'}（{u.status ?? '—'}）</div>
                <label className="block text-xs text-gray-700">
                  引き継ぎ先（LARU アカウントで HP に入った人と会社）
                  <select className="mt-1 block w-full border border-gray-300 rounded-lg p-2 text-sm" value={choice[u.id] ?? ''}
                    onChange={(e) => setChoice((c) => ({ ...c, [u.id]: e.target.value }))}>
                    <option value="">選んでください</option>
                    {data.people.map((p) => <option key={p.sub} value={p.sub}>{p.email ?? p.sub}（会社 {p.cid ?? '—'}）</option>)}
                  </select>
                </label>
                {u.plan && u.status && ['active', 'trialing'].includes(u.status) && (
                  <label className="flex items-center gap-2 text-xs text-gray-700">
                    <input type="checkbox" checked={!!withPlan[u.id]} onChange={(e) => setWithPlan((w) => ({ ...w, [u.id]: e.target.checked }))} />
                    契約も、会社の手動の契約として写す（会社に使える契約が無いときだけ）
                  </label>
                )}
                <div className="flex gap-2">
                  <button type="button" disabled={!!busy} onClick={() => void run(u, true)} className="border border-gray-300 rounded-lg px-4 py-2 text-sm">数える</button>
                  <button type="button" disabled={!!busy} onClick={() => void run(u, false)} className="bg-sky-600 text-white rounded-lg px-4 py-2 text-sm font-bold">引き継ぐ</button>
                </div>
                {typeof r === 'string' && <p className="text-xs text-red-600">{r}</p>}
                {r && typeof r !== 'string' && (
                  <p className="text-xs text-gray-700">
                    {r.dryRun ? '数えました' : '引き継ぎました'}：新しく写すサイト {r.sites} 件（写し済み {r.skipped} 件）・
                    {Object.entries(r.rows).filter(([k, n]) => k !== 'sites' && n > 0).map(([k, n]) => `${k} ${n}`).join('・') || 'ほかの行なし'}・
                    人の設定 {r.person ? 'あり' : 'なし'}・契約 {r.plan === 'copied' ? '写す' : r.plan === 'kept' ? '会社の契約のまま' : '写さない'}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
