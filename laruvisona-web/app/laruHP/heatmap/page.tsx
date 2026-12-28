'use client';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';

interface Site {
  id: string;
  name: string;
  slug: string | null;
}

interface ClickPoint { x: number; y: number }
interface ScrollBar { depth: number; count: number; pct: number }

interface HeatmapData {
  type: 'click' | 'scroll';
  points?: ClickPoint[];
  grid?: Record<string, number>;
  total: number;
  histogram?: ScrollBar[];
}

export default function HeatmapPage() {
  const supabase = createClient();
  const router = useRouter();

  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState('');
  const [viewType, setViewType] = useState<'click' | 'scroll'>('click');
  const [deviceFilter, setDeviceFilter] = useState<'all' | 'mobile' | 'desktop'>('all');
  // 見るページ。この 30 日に開かれたページ（lib/site-numbers.ts）。前は、下のページで押された所も、全部トップに混ざっていた（2026-12-28）
  const [pages, setPages] = useState<Array<{ path: string; name: string; views: number }>>([]);
  const [path, setPath] = useState('/');
  const [data, setData] = useState<HeatmapData | null>(null);
  const [loading, setLoading] = useState(false);
  const [sitesLoading, setSitesLoading] = useState(true);
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login'); return; }
      const res = await fetch('/api/sites');
      const d = await res.json();
      const list = (d.sites || []) as Site[];
      setSites(list);
      const want = new URL(window.location.href).searchParams.get('siteId');
      if (list.length > 0) setSelectedSiteId((list.find(s => s.id === want) ?? list[0]).id);
      setSitesLoading(false);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedSiteId) return;
    let here = true;
    fetch(`/api/sites/${selectedSiteId}/numbers?days=30`).then(r => (r.ok ? r.json() : null)).then((d) => {
      if (here) setPages(Array.isArray(d?.pages) ? d.pages.map((x: { path: string; name: string; views: number }) => ({ path: x.path, name: x.name, views: x.views })) : []);
    }).catch(() => { if (here) setPages([]); });
    return () => { here = false; };
  }, [selectedSiteId]);
  const choices = [...(pages.some(p => p.path === '/') ? [] : [{ path: '/', name: 'トップ', views: 0 }]), ...pages];

  useEffect(() => {
    if (!selectedSiteId) return;
    loadData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSiteId, viewType, deviceFilter, path]);

  const loadData = async () => {
    setLoading(true);
    setError('');
    setData(null);
    try {
      const res = await fetch(`/api/heatmap?siteId=${selectedSiteId}&path=${encodeURIComponent(path)}&type=${viewType}&device=${deviceFilter}`);
      if (!res.ok) throw new Error('データの取得に失敗しました');
      const d = await res.json() as HeatmapData;
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'エラーが発生しました');
    }
    setLoading(false);
  };

  // Draw heatmap on canvas after data loads
  useEffect(() => {
    if (viewType !== 'click' || !data?.points || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);

    if (data.points.length === 0) return;

    // Build density grid
    const density: Record<string, number> = {};
    let maxCount = 0;
    for (const p of data.points) {
      // p.x/p.y are percentages (0-100) from the API
      const gx = Math.floor((p.x / 100) * W / 8) * 8;
      const gy = Math.floor((p.y / 100) * H / 8) * 8;
      const key = `${gx},${gy}`;
      density[key] = (density[key] || 0) + 1;
      if (density[key] > maxCount) maxCount = density[key];
    }

    // Draw blobs
    for (const [key, count] of Object.entries(density)) {
      const [gx, gy] = key.split(',').map(Number);
      const intensity = count / maxCount;
      const radius = 16 + intensity * 20;

      const grad = ctx.createRadialGradient(gx + 4, gy + 4, 0, gx + 4, gy + 4, radius);
      // hot → cool colours
      if (intensity > 0.7) {
        grad.addColorStop(0, `rgba(255,50,50,${intensity * 0.9})`);
        grad.addColorStop(0.4, `rgba(255,160,0,${intensity * 0.6})`);
        grad.addColorStop(1, 'rgba(255,160,0,0)');
      } else if (intensity > 0.3) {
        grad.addColorStop(0, `rgba(255,220,0,${intensity * 0.8})`);
        grad.addColorStop(0.5, `rgba(0,200,120,${intensity * 0.4})`);
        grad.addColorStop(1, 'rgba(0,200,120,0)');
      } else {
        grad.addColorStop(0, `rgba(0,160,255,${intensity * 0.7})`);
        grad.addColorStop(1, 'rgba(0,160,255,0)');
      }

      ctx.beginPath();
      ctx.arc(gx + 4, gy + 4, radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }, [data, viewType]);

  const selectedSite = sites.find(s => s.id === selectedSiteId);

  return (
    <AppShell title="ヒートマップ" actions={<>{selectedSite?.slug && (
          <a href={`/hp/${selectedSite.slug}${path === '/' ? '' : path}`} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1 text-xs text-sky-600 hover:text-sky-500 border border-sky-200 px-3 py-1.5 rounded-lg transition-colors">
            このページを開く
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
          </a>
        )}</>}>
      <div className="max-w-3xl mx-auto px-6 py-8 space-y-6">

        {/* Controls */}
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-wrap gap-4 items-end">
          <div className="flex-1 min-w-[160px]">
            <label className="text-xs font-semibold text-gray-600 mb-1.5 block">サイト</label>
            {sitesLoading ? (
              <div className="h-10 bg-gray-100 rounded-lg animate-pulse" />
            ) : (
              <select
                value={selectedSiteId}
                aria-label="サイト"
                onChange={e => { setSelectedSiteId(e.target.value); setPath('/'); }}
                className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2.5 text-sm text-gray-900 outline-none focus:border-sky-500 transition-colors"
              >
                {sites.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            )}
          </div>

          {choices.length > 1 && (
            <div className="flex-1 min-w-[160px]">
              <label htmlFor="heat-page" className="text-xs font-semibold text-gray-600 mb-1.5 block">ページ</label>
              <select id="heat-page" value={path} onChange={e => setPath(e.target.value)}
                className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2.5 text-sm text-gray-900 outline-none focus:border-sky-500 transition-colors">
                {choices.map(p => <option key={p.path} value={p.path}>{p.name}（{p.views.toLocaleString()} 回）</option>)}
              </select>
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-gray-600 mb-1.5 block">種類</label>
            <div className="flex rounded-lg border border-gray-200 overflow-hidden">
              {(['click', 'scroll'] as const).map(t => (
                <button
                  key={t}
                  onClick={() => setViewType(t)}
                  className={`px-4 py-2.5 text-xs font-bold transition-colors ${viewType === t ? 'bg-sky-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                >
                  {t === 'click' ? '押された所' : '読まれた所'}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold text-gray-600 mb-1.5 block">見た端末</label>
            <div className="flex rounded-lg border border-gray-200 overflow-hidden">
              {(['all', 'mobile', 'desktop'] as const).map(d => (
                <button
                  key={d}
                  onClick={() => { setDeviceFilter(d); }}
                  className={`px-3 py-2.5 text-xs font-bold transition-colors ${deviceFilter === d ? 'bg-sky-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                >
                  {d === 'all' ? '全部' : d === 'mobile' ? 'スマホ' : 'PC'}
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={loadData}
            disabled={loading || !selectedSiteId}
            className="px-4 py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm rounded-lg transition-colors flex-shrink-0"
          >
            {loading ? '読み込み中...' : '更新'}
          </button>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm font-semibold px-4 py-3 rounded-xl">{error}</div>
        )}

        {/* Results */}
        {data && (
          <div className="space-y-4">
            {/* Summary */}
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wide">
                {viewType === 'click' ? '押された所' : 'どこまで読まれたか'}
              </span>
              <span className="text-xs text-gray-500">この30日・{data.total.toLocaleString()} 回</span>
            </div>

            {data.total === 0 ? (
              <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center">
                <div aria-hidden="true" className="mx-auto mb-4 grid h-12 w-12 grid-cols-3 items-end gap-1 rounded-xl border border-sky-200 p-2">
                  <span className="h-3 rounded-sm bg-sky-300"/><span className="h-6 rounded-sm bg-sky-500"/><span className="h-8 rounded-sm bg-sky-700"/>
                </div>
                <p className="font-bold text-gray-600">まだ記録がありません</p>
                <p className="text-xs text-gray-500 mt-1 mb-4">公開中のサイトを見た人がいると、自動で記録されます</p>
                <Link href="/laruHP/studio" className="text-xs text-sky-600 hover:text-sky-500 border border-sky-200 px-4 py-2 rounded-lg transition-colors font-semibold">
                  サイトを確認・公開する →
                </Link>
              </div>
            ) : viewType === 'click' ? (
              /* Click heatmap canvas */
              <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-sm">
                <div className="p-4 border-b border-gray-100 flex items-center justify-between">
                  <p className="text-xs font-semibold text-gray-700">よく押された所 <span className="text-gray-500 font-normal ml-1">（ページの上から下までを、この枠に縮めています）</span></p>
                  <div className="flex items-center gap-2 text-[10px] text-gray-500">
                    <span>少ない</span>
                    <div className="w-20 h-2.5 rounded-full" style={{ background: 'linear-gradient(to right, #60a5fa, #fbbf24, #ef4444)' }} />
                    <span>多い</span>
                  </div>
                </div>
                <div className="p-4 bg-slate-900 flex justify-center">
                  <canvas
                    ref={canvasRef}
                    width={640}
                    height={400}
                    className="rounded-lg w-full max-w-[640px]"
                  />
                </div>
                <div className="p-3 bg-gray-50 border-t border-gray-100 text-center">
                  <p className="text-[11px] text-gray-400">赤い所ほど、多く押されています。予約や問い合わせのボタンを置く場所の参考にしてください。</p>
                </div>
              </div>
            ) : (
              /* Scroll depth bars */
              <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                <h3 className="text-xs font-bold text-gray-700 mb-5">ページのどこまで読まれたか</h3>
                <div className="space-y-4">
                  {(data.histogram || []).map(bar => (
                    <div key={bar.depth}>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-semibold text-gray-600">{bar.depth === 0 ? '開いた' : bar.depth === 100 ? '最後まで読んだ' : `${bar.depth}% まで読んだ`}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-gray-400">{bar.count.toLocaleString()} 回</span>
                          <span className={`text-xs font-bold tabular-nums w-10 text-right ${
                            bar.pct >= 70 ? 'text-green-600' : bar.pct >= 40 ? 'text-amber-600' : 'text-red-500'
                          }`}>{bar.pct}%</span>
                        </div>
                      </div>
                      <div className="h-6 bg-gray-100 rounded-lg overflow-hidden">
                        <div
                          className={`h-full rounded-lg transition-all duration-700 ${
                            bar.pct >= 70 ? 'bg-green-400' : bar.pct >= 40 ? 'bg-amber-400' : 'bg-red-400'
                          }`}
                          style={{ width: `${bar.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-5 bg-blue-50 border border-blue-100 rounded-xl p-4">
                  {(() => {
                    const halfDepth = data.histogram?.find(b => b.depth === 50);
                    const pct50 = halfDepth?.pct ?? 0;
                    return <p className="text-xs text-blue-800">{pct50 < 30
                      ? `ページの半分まで読んだ人は ${pct50}% で、少なめです。最初の画面の写真や見出しを見直すと、先まで読まれやすくなります。`
                      : pct50 < 60
                        ? `ページの半分まで読んだ人は ${pct50}% です。最初の画面にも、予約や問い合わせのボタンを置いておくと、先まで読まない人にも伝わります。`
                        : `ページの半分まで読んだ人は ${pct50}% です。よく読まれています。`}</p>;
                  })()}
                </div>
              </div>
            )}
          </div>
        )}

        {!data && !loading && !error && (
          <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center">
            <div aria-hidden="true" className="mx-auto mb-4 h-12 w-12 rounded-full border border-sky-200 bg-[radial-gradient(circle,#ef4444_0_12%,#f59e0b_13%_28%,#38bdf8_29%_46%,transparent_47%)]"/>
            <p className="text-sm font-semibold text-gray-600">サイトを選択してデータを読み込んでください</p>
          </div>
        )}
      </div>
    
    </AppShell>
  );
}
