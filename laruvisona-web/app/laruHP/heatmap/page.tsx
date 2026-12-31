'use client';
/*
  ヒートマップ（/laruHP/heatmap）。2026-12-31 作り直し
  前は、黒い四角に色の点が出るだけで、ページのどこが押されたのかが分からなかった。
  いまは、公開しているページの写しの上に重ねて、押されたボタンの名前と回数も出す（components/heatmap/PageHeat.tsx）
*/
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import PageHeat, { type Device } from '@/components/heatmap/PageHeat';
import type { HeatPoint } from '@/lib/heat-parts';
import { createClient } from '@/lib/supabase/client';

type Site = { id: string; name: string; published: boolean };
type Read = { depth: number; count: number; pct: number };
type Got = { key: string; html: string | null; clicks: Record<Device, HeatPoint[]>; reads: Record<Device, { total: number; list: Read[] }> };
const DEVICES: Array<{ id: Device; label: string }> = [{ id: 'mobile', label: 'スマホ' }, { id: 'desktop', label: 'パソコン' }];
const TOP = { path: '/', name: 'トップページ', views: 0 };
const SELECT = 'min-h-[44px] w-full rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-900 outline-none focus:border-sky-500';

export default function HeatmapPage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[] | null>(null), [siteId, setSiteId] = useState(''), [pages, setPages] = useState([TOP]), [path, setPath] = useState('/');
  const [got, setGot] = useState<Got | null>(null), [device, setDevice] = useState<Device>('mobile'), [error, setError] = useState('');

  useEffect(() => { void (async () => {
    try {
      const { data: { user } } = await createClient().auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login?redirectTo=/laruHP/heatmap'); return; }
      const r = await fetch('/api/sites'), d = await r.json();
      if (!r.ok) throw new Error();
      const list = (d.sites ?? []) as Site[], want = new URL(window.location.href).searchParams.get('siteId');
      setSites(list); setSiteId((list.find((s) => s.id === want) ?? list.find((s) => s.published) ?? list[0])?.id ?? '');
    } catch { setError('サイトを読み込めませんでした。ページを開き直してください。'); }
  })(); }, [router]);

  const site = sites?.find((s) => s.id === siteId) ?? null, live = !!site?.published;
  // この 30 日に開かれたページから選ぶ（読めないときは、トップだけ）
  useEffect(() => {
    if (!siteId || !live) return;
    let here = true;
    void fetch(`/api/sites/${siteId}/numbers?days=30`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d: { pages?: typeof pages } | null) => {
      const list = d?.pages ?? [];
      if (here) setPages(list.some((p) => p.path === '/') ? list : [TOP, ...list]);
    });
    return () => { here = false; };
  }, [siteId, live]);

  const key = `${siteId}:${path}`;
  const load = useCallback(async (id: string, at: string) => {
    setError('');
    const q = (type: string, d: Device) => fetch(`/api/heatmap?siteId=${id}&path=${encodeURIComponent(at)}&type=${type}&device=${d}`).then(async (r) => { if (!r.ok) throw new Error(); return r.json(); });
    try {
      const [cm, cd, sm, sd, view] = await Promise.all([q('click', 'mobile'), q('click', 'desktop'), q('scroll', 'mobile'), q('scroll', 'desktop'),
        fetch(`/api/sites/${id}/page-view?path=${encodeURIComponent(at)}`).then((r) => (r.ok ? r.text() : null)).catch(() => null)]);
      setGot({ key: `${id}:${at}`, html: view, clicks: { mobile: cm.points ?? [], desktop: cd.points ?? [] }, reads: { mobile: { total: sm.total ?? 0, list: sm.histogram ?? [] }, desktop: { total: sd.total ?? 0, list: sd.histogram ?? [] } } });
      setDevice((cm.points?.length || sm.total) || !(cd.points?.length || sd.total) ? 'mobile' : 'desktop');
    } catch { setError('読み込めませんでした。時間をおいて、もう一度お試しください。'); }
  }, []);
  useEffect(() => {
    if (!siteId || !live) return;
    const t = setTimeout(() => void load(siteId, path), 0);
    return () => clearTimeout(t);
  }, [siteId, live, path, load]);

  const cur = got?.key === key ? got : null, reads = cur?.reads[device], half = reads?.list.find((b) => b.depth === 50)?.pct ?? 0;
  const none = !!cur && !cur.clicks.mobile.length && !cur.clicks.desktop.length && !cur.reads.mobile.total && !cur.reads.desktop.total;
  return (
    <AppShell title="ヒートマップ" lead="どこが押されて、どこまで読まれたかを、実際のページの上に出します（この 30 日）。">
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}{siteId && <button type="button" onClick={() => void load(siteId, path)} className="font-bold underline underline-offset-2">もう一度読み込む</button>}</div>}
        {sites && !sites.length && <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-600">まだサイトがありません。<Link href="/laruHP/studio" className="font-bold text-sky-700 underline underline-offset-2">サイトを作る</Link></div>}
        {!!sites?.length && (
          <div className="flex flex-wrap items-end gap-3">
            {sites.length > 1 && <label className="min-w-[180px] flex-1 text-xs font-semibold text-gray-600">サイト<select value={siteId} onChange={(e) => { setSiteId(e.target.value); setPath('/'); setPages([TOP]); }} className={`${SELECT} mt-1.5`}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.published ? '' : '（非公開）'}</option>)}</select></label>}
            {live && pages.length > 1 && <label className="min-w-[180px] flex-1 text-xs font-semibold text-gray-600">ページ<select value={path} onChange={(e) => setPath(e.target.value)} className={`${SELECT} mt-1.5`}>{pages.map((p) => <option key={p.path} value={p.path}>{p.name}（{p.views.toLocaleString()} 回）</option>)}</select></label>}
            {live && (
              <div role="group" aria-label="見た端末" className="flex overflow-hidden rounded-xl border border-gray-300 bg-white">
                {DEVICES.map((d) => <button key={d.id} type="button" aria-pressed={device === d.id} onClick={() => setDevice(d.id)} className={`min-h-[44px] whitespace-nowrap px-4 text-sm font-bold ${device === d.id ? 'bg-sky-600 text-white' : 'text-gray-700 hover:bg-gray-50'}`}>{d.label}{cur && <small className="ml-1 font-semibold">{cur.clicks[d.id].length.toLocaleString()} 回</small>}</button>)}
              </div>
            )}
          </div>
        )}
        {site && !live && <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center text-sm leading-relaxed text-gray-700">このサイトは、まだ公開していません。公開すると、見た人の記録が、自動でここに出ます。<br /><Link href={`/laruHP/dashboard?site=${siteId}`} className="mt-3 inline-block font-bold text-sky-700 underline underline-offset-2">ホームで公開する</Link></div>}
        {live && !cur && !error && <p className="py-24 text-center text-sm text-gray-600" role="status">読み込んでいます…</p>}
        {cur && none && <p className="rounded-xl bg-sky-50 px-4 py-3 text-sm leading-relaxed text-sky-900" data-testid="heat-none">まだ記録がありません。このページを見た人がいると、押された所と、読まれた深さが、自動で出ます。</p>}
        {cur && <PageHeat key={`${cur.key}:${device}`} html={cur.html} device={device} points={cur.clicks[device]} />}
        {cur && !!reads?.total && (
          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6" data-testid="heat-reads">
            <div className="mb-4 flex items-baseline justify-between gap-3"><h2 className="text-sm font-bold text-gray-900">どこまで読まれたか</h2><span className="text-xs text-gray-600">開かれた回数 {reads.total.toLocaleString()} 回</span></div>
            <ul className="space-y-3">
              {reads.list.map((b) => (
                <li key={b.depth}>
                  <div className="flex items-baseline justify-between gap-3 text-xs"><span className="font-semibold text-gray-700">{b.depth === 0 ? '開いた' : b.depth === 100 ? '最後まで読んだ' : `${b.depth}% の所まで読んだ`}</span><span className="text-gray-600">{b.count.toLocaleString()} 回<b className="ml-2 inline-block w-10 text-right text-gray-900">{b.pct}%</b></span></div>
                  <div className="mt-1.5 h-2 rounded-full bg-gray-100"><div className="h-2 rounded-full bg-sky-500" style={{ width: `${b.pct}%` }} /></div>
                </li>
              ))}
            </ul>
            <p className="mt-4 rounded-xl bg-sky-50 px-4 py-3 text-sm leading-relaxed text-sky-950">
              {half < 30 ? `半分まで読んだ人は ${half}% で、少なめです。最初の画面の写真や見出しを見直すと、先まで読まれやすくなります。`
                : half < 60 ? `半分まで読んだ人は ${half}% です。最初の画面にも、予約や問い合わせのボタンを置いておくと、先まで読まない人にも伝わります。`
                : `半分まで読んだ人は ${half}% です。よく読まれています。`}
            </p>
          </section>
        )}
      </div>
    </AppShell>
  );
}
