'use client';
/*
  記事の予定（/laruHP/calendar）：記事を公開する日を決める。2026-12-31 作り直し
  前は、日を決めていない下書きまで、書いた日の予定のように出ていて、決めた日を変える・やめる所も無かった。
  決まりは、アプリの「記事の予定」と同じ（lib/app-screens/hp/growth.ts）：予約した記事は、その日の 9 時に自動で公開する
*/
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import AppShell from '@/components/laruhp/AppShell';
import { createClient } from '@/lib/supabase/client';

type Post = { id: string; title: string; category: string | null; published: boolean; published_at: string | null; scheduled_at?: string | null };
type Site = { id: string; name: string };
type Note = { ok: boolean; text: string } | null;

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const tokyo = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
/** その記事が載る日：公開済みは公開日、予約は日本の日付。日を決めていない下書きは、載せない */
const dayOf = (p: Post): string | null => (p.published ? (p.published_at && DAY.test(p.published_at.slice(0, 10)) ? p.published_at.slice(0, 10) : null) : p.scheduled_at ? tokyo(new Date(p.scheduled_at)) : null);
const label = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日（${DOW[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`;
const CARD = 'rounded-2xl border border-gray-200 bg-white shadow-sm';
const LINE = 'inline-flex min-h-[40px] items-center rounded-lg px-2.5 text-xs font-semibold disabled:opacity-40';

export default function CalendarPage() {
  const router = useRouter();
  const [today] = useState(() => tokyo(new Date())), [month, setMonth] = useState(() => tokyo(new Date()).slice(0, 7)), [picked, setPicked] = useState('');
  const [sites, setSites] = useState<Site[]>([]), [siteId, setSiteId] = useState('');
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('');
  const [data, setData] = useState<{ id: string; posts: Post[] } | null>(null), [note, setNote] = useState<Note>(null), [busy, setBusy] = useState(''), [over, setOver] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const { data: { user } } = await createClient().auth.getUser();
        if (!user) { router.replace('/laruHP/auth/login?redirectTo=/laruHP/calendar'); return; }
        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error(String(res.status));
        const list = ((await res.json()).sites || []) as Site[], q = new URL(window.location.href).searchParams, want = q.get('site') ?? q.get('siteId');
        setSites(list); setSiteId((list.find((s) => s.id === want) ?? list[0])?.id ?? '');
      } catch {
        setLoadError('読み込めませんでした。通信を確かめて、もう一度お試しください');
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const load = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/sites/${id}/posts?all=true`), d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '');
      setData({ id, posts: d.posts || [] });
    } catch (e) { setNote({ ok: false, text: (e as Error).message || '記事を読み込めませんでした。時間をおいて、開き直してください。' }); }
  }, []);
  useEffect(() => {
    if (!siteId) return;
    const t = setTimeout(() => void load(siteId), 0);
    return () => clearTimeout(t);
  }, [siteId, load]);

  const posts = useMemo(() => (data?.id === siteId ? data.posts : []), [data, siteId]), ready = data?.id === siteId;
  const byDay = useMemo(() => { const m = new Map<string, Post[]>(); for (const p of posts) { const d = dayOf(p); if (d) m.set(d, [...(m.get(d) ?? []), p]); } return m; }, [posts]);
  const drafts = posts.filter((p) => !p.published && !p.scheduled_at);
  const [y, m] = month.split('-').map(Number), first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array.from({ length: first }, () => ''), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push('');
  const move = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 7)); setPicked(''); };

  /** 公開する日を決める・変える・やめる（date が空なら、やめる）。日付だけだと、日本の前日の朝になるので、その日の 9 時にする */
  const schedule = async (p: Post, date: string) => {
    if (busy || p.published) return;
    if (date && (!DAY.test(date) || date < today)) { setNote({ ok: false, text: 'きょうより前の日は、選べません。' }); return; }
    setBusy(p.id); setNote(null);
    const at = date ? new Date(`${date}T09:00:00+09:00`).toISOString() : null;
    try {
      const res = await fetch(`/api/posts/${p.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduled_at: at }) }), d = await res.json().catch(() => ({}));
      // 保存できていないのに、予約できたように見せない
      if (!res.ok) throw new Error(d.error || '');
      setData((v) => (v ? { ...v, posts: v.posts.map((x) => (x.id === p.id ? { ...x, scheduled_at: d.post?.scheduled_at ?? at } : x)) } : v));
      setNote({ ok: true, text: date ? `「${p.title}」を、${label(date)}の 9 時に公開します。` : `「${p.title}」の予約をやめました（下書きに戻りました）。` });
      if (date) { setMonth(date.slice(0, 7)); setPicked(date); }
    } catch (e) { setNote({ ok: false, text: (e as Error).message || '予約を保存できませんでした。もう一度お試しください。' }); }
    finally { setBusy(''); }
  };
  const edit = (p: Post) => `/laruHP/blog?site=${siteId}&post=${p.id}`;
  const row = (p: Post) => (
    <li key={p.id} draggable={!p.published} onDragStart={(e) => { e.dataTransfer.setData('postId', p.id); e.dataTransfer.effectAllowed = 'move'; }} className={`py-3 ${p.published ? '' : 'lg:cursor-grab'}`}>
      <p className="text-sm font-semibold leading-snug text-gray-900">{p.title || '（題なし）'}</p>
      <p className="mt-0.5 text-xs text-gray-600">{[p.category, p.published ? '公開済み' : p.scheduled_at ? '9 時に公開' : '下書き'].filter(Boolean).join('・')}</p>
      <div className="-ml-2.5 mt-1 flex flex-wrap items-center">
        <Link href={edit(p)} className={`${LINE} text-gray-700 hover:bg-gray-100`}>{p.published ? '記事を開く' : '中身を直す'}</Link>
        {!p.published && (
          <label className={`${LINE} gap-1.5 text-sky-700`}>{p.scheduled_at ? '日を変える' : '公開する日'}
            <input type="date" min={today} value={p.scheduled_at ? tokyo(new Date(p.scheduled_at)) : ''} disabled={busy === p.id} onChange={(e) => { if (e.target.value) void schedule(p, e.target.value); }} className="min-h-[36px] rounded-lg border border-gray-300 bg-white px-2 text-xs text-gray-800 outline-none focus:border-sky-500" />
          </label>
        )}
        {!p.published && p.scheduled_at && <button type="button" disabled={busy === p.id} onClick={() => void schedule(p, '')} className={`${LINE} text-red-700 hover:bg-red-50`}>予約をやめる</button>}
      </div>
    </li>
  );

  return (
    <AppShell title="記事の予定" lead="記事を公開する日を決めます。決めた記事は、その日の 9 時に自動で公開されます。"
      actions={sites.length > 1 ? (
        <select value={siteId} onChange={(e) => { setSiteId(e.target.value); setNote(null); setPicked(''); }} aria-label="サイトを選ぶ" className="min-h-[40px] max-w-[46vw] rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800">
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : undefined}>
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:px-6 sm:py-8">
        {loadError && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <span className="flex-1">{loadError}</span>
            <button type="button" onClick={() => location.reload()} className="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-bold hover:bg-red-100">もう一度読み込む</button>
          </div>
        )}
        {note && <p role={note.ok ? 'status' : 'alert'} className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${note.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>{note.text}</p>}
        {(loading || (siteId && !ready && !note)) && <div aria-busy="true" className="h-96 animate-pulse rounded-2xl border border-gray-200 bg-white" />}
        {!loading && !loadError && !sites.length && <section className={`${CARD} p-6 text-sm leading-relaxed text-gray-600`}>まだサイトがありません。<Link href="/laruHP/studio" className="font-semibold text-sky-700 underline underline-offset-2">サイトを作る</Link></section>}
        {ready && (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
            <section className={`${CARD} overflow-hidden`} aria-label={`${y}年${m}月の予定`}>
              <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
                <button type="button" onClick={() => move(-1)} aria-label="前の月" className="grid h-11 w-11 place-items-center rounded-lg text-gray-600 hover:bg-gray-100"><ChevronLeft size={20} aria-hidden="true" /></button>
                <h2 className="flex items-center gap-3 text-base font-bold text-gray-900">{y}年{m}月{month !== today.slice(0, 7) && <button type="button" onClick={() => { setMonth(today.slice(0, 7)); setPicked(''); }} className="min-h-[36px] rounded-lg border border-gray-300 px-3 text-xs font-semibold text-gray-700 hover:bg-gray-50">今月</button>}</h2>
                <button type="button" onClick={() => move(1)} aria-label="次の月" className="grid h-11 w-11 place-items-center rounded-lg text-gray-600 hover:bg-gray-100"><ChevronRight size={20} aria-hidden="true" /></button>
              </div>
              <div aria-hidden="true" className="grid grid-cols-7 border-b border-gray-100 text-center text-xs font-semibold">{DOW.map((d, i) => <span key={d} className={`py-2 ${i === 0 ? 'text-red-600' : i === 6 ? 'text-blue-600' : 'text-gray-500'}`}>{d}</span>)}</div>
              <div className="grid grid-cols-7">
                {cells.map((d, i) => {
                  if (!d) return <span key={i} className="border-b border-r border-gray-100 bg-gray-50" />;
                  const list = byDay.get(d) ?? [];
                  return (
                    <button key={d} type="button" aria-pressed={picked === d} aria-label={`${label(d)}${list.length ? ` 記事 ${list.length} 件` : ''}`} onClick={() => setPicked(picked === d ? '' : d)}
                      onDragOver={(e) => { e.preventDefault(); setOver(d); }} onDragLeave={() => setOver('')} onDrop={(e) => { e.preventDefault(); setOver(''); const p = posts.find((x) => x.id === e.dataTransfer.getData('postId')); if (p) void schedule(p, d); }}
                      className={`flex min-h-[58px] flex-col items-stretch gap-1 border-b border-r border-gray-100 p-1.5 text-left align-top transition-colors sm:min-h-[96px] ${picked === d ? 'bg-sky-50 ring-2 ring-inset ring-sky-500' : over === d ? 'bg-sky-100' : 'hover:bg-gray-50'}`}>
                      <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${d === today ? 'bg-sky-600 text-white' : i % 7 === 0 ? 'text-red-600' : i % 7 === 6 ? 'text-blue-600' : 'text-gray-700'}`}>{Number(d.slice(8))}</span>
                      {list.slice(0, 2).map((p) => <span key={p.id} className={`hidden truncate rounded px-1.5 py-0.5 text-[11px] sm:block ${p.published ? 'bg-gray-100 text-gray-700' : 'bg-sky-600 text-white'}`}>{p.title}</span>)}
                      {list.length > 2 && <span className="hidden text-[11px] text-gray-500 sm:block">ほか {list.length - 2} 件</span>}
                      {list.length > 0 && <span className="flex gap-0.5 pl-1 sm:hidden">{list.slice(0, 3).map((p) => <i key={p.id} className={`h-1.5 w-1.5 rounded-full ${p.published ? 'bg-gray-400' : 'bg-sky-600'}`} />)}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-xs text-gray-600"><span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-sky-600" />公開の予約</span><span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-gray-300" />公開済み</span></p>
            </section>

            <div className="space-y-4">
              {picked && (
                <section className={`${CARD} px-5 py-4`} aria-live="polite">
                  <h3 className="text-sm font-bold text-gray-900">{label(picked)}</h3>
                  {byDay.get(picked)?.length ? <ul className="divide-y divide-gray-100">{byDay.get(picked)!.map(row)}</ul> : <p className="py-3 text-sm text-gray-600">この日の記事は、ありません。</p>}
                </section>
              )}
              <section className={`${CARD} px-5 py-4`}>
                <h3 className="text-sm font-bold text-gray-900">日を決めていない下書き（{drafts.length}）</h3>
                {drafts.length ? <><p className="mt-1 text-xs leading-relaxed text-gray-600">公開する日を選ぶと、予約できます。<span className="hidden lg:inline">カレンダーの日へ、そのまま動かすこともできます。</span></p><ul className="divide-y divide-gray-100">{drafts.map(row)}</ul></> : <p className="py-3 text-sm text-gray-600">下書きは、ありません。</p>}
                <Link href={`/laruHP/blog?site=${siteId}&post=new`} className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50">記事を書く</Link>
              </section>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
