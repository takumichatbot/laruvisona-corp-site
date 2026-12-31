'use client';
/*
  サイトに、LARUbot のチャットの窓・LARU SEO の記事の一覧を、出す／出さない（サイトごと）。2026-12-31
  押すとすぐ変わる（公開し直さなくてよい。公開ページが、配信のときに付けるため）。決まりは lib/hp-account/laru-switch.ts・文は lib/laru-switch-text.ts（アプリと同じ）
*/
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LARU_SWITCH, type LaruKind, type LaruSwitchState } from '@/lib/laru-switch-text';

type State = LaruSwitchState & { published: boolean; write: boolean };

export default function LaruSwitch({ siteId, kind }: { siteId: string; kind: LaruKind }) {
  const [got, setGot] = useState<{ id: string; s: State | null } | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async (): Promise<State | null> => {
    try { const r = await fetch(`/api/sites/${siteId}/laru`, { cache: 'no-store' }); return r.ok ? await r.json() as State : null; } catch { return null; }
  }, [siteId]);
  useEffect(() => { let alive = true; void load().then((s) => { if (alive) { setGot({ id: siteId, s }); setNote(null); } }); return () => { alive = false; }; }, [load, siteId]);

  const text = LARU_SWITCH[kind], cur = got?.id === siteId ? got : null, s = cur?.s, now = s?.[kind];
  const press = async () => {
    if (!s || !now || busy) return;
    setBusy(true); setNote(null);
    try {
      const r = await fetch(`/api/sites/${siteId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings_json_patch: now.patch }) }), d = await r.json().catch(() => ({})) as { error?: string };
      if (!r.ok) throw new Error(typeof d.error === 'string' && /[ぁ-ん]/.test(d.error) ? d.error : '保存できませんでした。時間をおいて、もう一度お試しください。');
      const next = await load();
      setGot({ id: siteId, s: next }); setNote({ ok: true, text: s.published ? `${now.on ? '出さない' : '出す'}ようにしました。公開中のサイトは、もう変わっています。` : '保存しました。サイトを公開すると、出ます。' });
    } catch (e) { setNote({ ok: false, text: e instanceof TypeError ? '保存できませんでした。通信を確かめて、もう一度お試しください。' : (e as Error).message }); }
    setBusy(false);
  };
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm" data-testid={`laru-switch-${kind}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id={`laru-switch-${kind}`} className="text-sm font-bold text-gray-900">{text.label}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-gray-600">{now ? text[now.way] : cur ? 'いまの様子を読み込めませんでした。時間をおいて、開き直してください。' : '読み込んでいます…'}</p>
        </div>
        {s && now && now.way !== 'none' && (
          <button type="button" role="switch" aria-checked={now.on} aria-labelledby={`laru-switch-${kind}`} disabled={busy || !s.write} onClick={() => void press()}
            className="-my-2 flex min-h-[44px] flex-shrink-0 items-center disabled:opacity-60">
            {/* 押す所は 44px、見た目の入切は 28px（スマートフォンでは、ボタンの高さが 44px になるため、形は中の span で作る） */}
            <span className={`relative block h-7 w-12 rounded-full transition-colors ${now.on ? 'bg-sky-700' : 'bg-gray-400'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[left] ${now.on ? 'left-[22px]' : 'left-0.5'}`} /></span>
          </button>
        )}
      </div>
      {now?.way === 'none' && <Link href="/laruHP/plans" className="mt-3 inline-flex min-h-[40px] items-center text-sm font-bold text-sky-700 hover:underline">プランを見る</Link>}
      {s && !s.write && now?.way !== 'none' && <p className="mt-3 text-xs text-gray-600">替えられるのは、サイトを直せる人だけです。</p>}
      {note && <p role={note.ok ? 'status' : 'alert'} className={`mt-3 text-sm font-semibold ${note.ok ? 'text-emerald-700' : 'text-red-700'}`}>{note.text}</p>}
    </section>
  );
}
