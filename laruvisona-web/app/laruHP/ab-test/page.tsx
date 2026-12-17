'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import { abBaseRate, abSampleNeeded, applyAbWinner, type AbVerdict } from '@/lib/ab-test';

interface AbStats {
  a?: number;
  b?: number;
}

interface Site {
  id: string;
  name: string;
  slug: string | null;
  published: boolean;
  settings_json: {
    abStats?: AbStats;
    abWinner?: 'a' | 'b';
    abEnabled?: boolean;
    abTestStartedAt?: string;
    abTestAutoEndDays?: number;
    abVariantANote?: string;
    abVariantBNote?: string;
  } | null;
}

/** /api/sites/[id]/ab-results の答え（見た数・問い合わせ・判断。lib/ab-test.ts） */
interface AbResults {
  views: { a: number; b: number };
  conversions: { a: number; b: number };
  verdict: AbVerdict;
  pairs: Array<{ pageName: string; type: string }>;
}

export default function AbTestPage() {
  const supabase = createClient();
  const router = useRouter();

  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [winnerLoading, setWinnerLoading] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' }>({ text: '', type: 'success' });
  const [resetLoading, setResetLoading] = useState<string | null>(null);
  const [variantNotes, setVariantNotes] = useState<Record<string, { a: string; b: string }>>({});
  // 結果（見た数・問い合わせ・判断）は、実施中のサイトごとに読む（2026-12-17。それまでは見た数だけで比べていた）
  const [results, setResults] = useState<Record<string, AbResults>>({});
  // 見分けたい差（%。20 なら 1.2 倍）。要る人数の目安に使う
  const [liftPct, setLiftPct] = useState(20);
  const [archiveExpanded, setArchiveExpanded] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.replace('/laruHP/auth/login'); return; }

        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error('サイト一覧の取得に失敗しました');
        const d = await res.json();
        const loadedSites = (d.sites || []) as Site[];
        setSites(loadedSites);
        setVariantNotes(Object.fromEntries(loadedSites.map(s => [s.id, { a: s.settings_json?.abVariantANote || '', b: s.settings_json?.abVariantBNote || '' }])));
        const active = loadedSites.filter(s => ((s.settings_json?.abStats?.a || 0) + (s.settings_json?.abStats?.b || 0)) > 0);
        const loaded = await Promise.all(active.map(async s => {
          try { const r = await fetch(`/api/sites/${s.id}/ab-results`); return r.ok ? [s.id, await r.json() as AbResults] as const : null; }
          catch { return null; }
        }));
        setResults(Object.fromEntries(loaded.filter((x): x is readonly [string, AbResults] => !!x)));
      } catch (e) {
        setError(e instanceof Error ? e.message : '読み込みに失敗しました');
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showMsg = (text: string, type: 'success' | 'error' = 'success') => {
    setMsg({ text, type });
    setTimeout(() => setMsg({ text: '', type: 'success' }), 4000);
  };

  /*
    決める：勝った案だけを残す（2026-12-17）。以前は「勝者」の印を付けるだけで、サイトは半分ずつのままだった。
    負けた案の節を消し（B に決めたら B 案をふつうの節にする）、印と数字を片付ける。公開し直すとサイトに出る
  */
  const handleWinner = async (siteId: string, winner: 'a' | 'b') => {
    const label = winner.toUpperCase();
    if (!confirm(`${label} 案に決めて、A/Bテストを終えますか？\n${winner === 'a' ? 'B 案の節を消します。' : 'A 案の節を消し、B 案をふつうの節にします。'}公開し直すと、サイトに出ます。`)) return;
    setWinnerLoading(siteId);
    try {
      const cur = await fetch(`/api/sites/${siteId}`);
      const body = await cur.json().catch(() => ({})) as { site?: { blocks_json?: unknown }; content_version?: string };
      if (!cur.ok || !body.site) throw new Error('サイトを読み込めませんでした');
      const applied = applyAbWinner(body.site.blocks_json, winner);
      const res = await fetch(`/api/sites/${siteId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(applied.changed ? { blocks_json: applied.blocks_json } : {}), settings_json_patch: { abStats: null, abWinner: winner, abTestStartedAt: null }, ...(body.content_version ? { expected_version: body.content_version } : {}) }),
      });
      if (res.status === 409) throw new Error('ほかの画面でサイトが更新されています。画面を読み込み直してから、もう一度お試しください');
      if (!res.ok) throw new Error('確定に失敗しました');
      setSites(prev => prev.map(s => s.id === siteId
        ? { ...s, settings_json: { ...(s.settings_json || {}), abStats: undefined, abWinner: winner, abTestStartedAt: undefined } }
        : s
      ));
      showMsg(`${label} 案に決めました。公開し直すと、サイトに出ます。`);
    } catch (e) {
      showMsg(e instanceof Error ? e.message : '確定に失敗しました', 'error');
    }
    setWinnerLoading(null);
  };

  const handleReset = async (siteId: string) => {
    if (!confirm('A/Bテストの統計をリセットしますか？')) return;
    setResetLoading(siteId);
    try {
      const res = await fetch(`/api/sites/${siteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { abStats: null, abWinner: null, abTestStartedAt: null } }),
      });
      if (!res.ok) throw new Error('リセットに失敗しました');
      setSites(prev => prev.map(s => s.id === siteId
        ? { ...s, settings_json: { ...(s.settings_json || {}), abStats: undefined, abWinner: undefined, abTestStartedAt: undefined } }
        : s
      ));
      showMsg('統計をリセットしました');
    } catch (e) {
      showMsg(e instanceof Error ? e.message : 'リセットに失敗しました', 'error');
    }
    setResetLoading(null);
  };

  /*
    保存できたか確かめてから「保存しました」と出す。

    以前は結果を見ずに緑のトーストを出していた。401でも500でも
    「メモを保存しました」と出る。店主は保存されたと信じ、次に開いたとき
    空でも「入力し忘れた」と解釈する。**嘘をつくほうが、黙るより悪い。**
  */
  const handleSaveVariantNotes = async (siteId: string, noteA: string, noteB: string) => {
    try {
      const res = await fetch(`/api/sites/${siteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { abVariantANote: noteA, abVariantBNote: noteB } }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setSites(prev => prev.map(s => s.id === siteId
        ? { ...s, settings_json: { ...(s.settings_json || {}), abVariantANote: noteA, abVariantBNote: noteB } }
        : s
      ));
      showMsg('メモを保存しました');
    } catch {
      showMsg('メモを保存できませんでした。もう一度お試しください', 'error');
    }
  };

  /* 逆に、こちらは成功も失敗も何も出していなかった。押しても無反応に見える。 */
  const handleSetTestStart = async (siteId: string, autoEndDays: number) => {
    const now = new Date().toISOString();
    try {
      const res = await fetch(`/api/sites/${siteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { abTestStartedAt: now, abTestAutoEndDays: autoEndDays } }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setSites(prev => prev.map(s => s.id === siteId
        ? { ...s, settings_json: { ...(s.settings_json || {}), abTestStartedAt: now, abTestAutoEndDays: autoEndDays } }
        : s
      ));
      showMsg('テストの開始日を設定しました');
    } catch {
      showMsg('開始日を設定できませんでした。もう一度お試しください', 'error');
    }
  };

  const activeSites = sites.filter(s => {
    const stats = s.settings_json?.abStats;
    return stats && ((stats.a || 0) + (stats.b || 0) > 0);
  });

  const completedSites = sites.filter(s => s.settings_json?.abWinner);

  const sitesWithNoTest = sites.filter(s => {
    const stats = s.settings_json?.abStats;
    const noData = !stats || ((stats.a || 0) + (stats.b || 0) === 0);
    return noData && !s.settings_json?.abWinner;
  });

  if (error) {
    return (
      <div className="min-h-screen bg-sky-50 flex flex-col items-center justify-center gap-4">
        <p className="text-red-600 font-semibold">{error}</p>
        <button onClick={() => location.reload()} className="text-sm text-sky-600 border border-sky-200 px-4 py-2 rounded-lg">再読み込み</button>
      </div>
    );
  }

  return (
    <AppShell title="A/Bテスト結果">
      <div className="max-w-2xl mx-auto px-6 py-10 space-y-8">

        {/* Global message */}
        {msg.text && (
          <div className={`px-4 py-3 rounded-xl text-sm font-semibold border ${msg.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
            {msg.text}
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            {[1, 2].map(i => (
              <div key={i} className="bg-white border border-gray-200 rounded-2xl p-6 animate-pulse">
                <div className="h-4 bg-gray-100 rounded w-1/3 mb-3" />
                <div className="h-8 bg-gray-100 rounded mb-2" />
                <div className="h-8 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : (
          <>
            {/* Active A/B tests */}
            {activeSites.length > 0 && (
              <section>
                <h2 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-3">実施中のA/Bテスト</h2>
                <div className="space-y-4">
                  {activeSites.map(site => {
                    const stats = site.settings_json?.abStats;
                    if (!stats) return null;
                    const res = results[site.id];
                    const aCount = res?.views.a ?? stats.a ?? 0;
                    const bCount = res?.views.b ?? stats.b ?? 0;
                    const total = aCount + bCount;
                    const verdict = res?.verdict ?? null;
                    const rateA = verdict?.rate.a ?? 0;
                    const rateB = verdict?.rate.b ?? 0;
                    const maxRate = Math.max(rateA, rateB, 0.1);
                    const testStartedAt = site.settings_json?.abTestStartedAt;
                    const autoEndDays = site.settings_json?.abTestAutoEndDays ?? 14;
                    const daysRunning = testStartedAt ? Math.floor((Date.now() - new Date(testStartedAt).getTime()) / 86400000) : null;
                    const isOverdue = daysRunning !== null && daysRunning >= autoEndDays;

                    return (
                      <div key={site.id} className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
                        <div className="flex items-start justify-between gap-3 mb-4">
                          <div>
                            <h3 className="font-bold text-sm text-gray-900">{site.name}</h3>
                            {site.slug && (
                              <a
                                href={`/hp/${site.slug}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] text-sky-500 hover:underline"
                              >
                                /hp/{site.slug}
                              </a>
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-1 flex-shrink-0">
                            <span className="text-[10px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-bold">実施中</span>
                            {daysRunning !== null && (() => {
                              const daysLeft = autoEndDays - daysRunning;
                              return (
                                <span className={`text-[10px] font-semibold ${isOverdue ? 'text-red-500' : 'text-gray-400'}`}>
                                  {isOverdue ? `⏰ ${autoEndDays}日超過` : `${daysRunning}日目 / ${autoEndDays}日（あと${daysLeft}日）`}
                                </span>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Period tracker */}
                        {isOverdue && (
                          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 mb-3 text-xs text-red-700 font-semibold flex items-center gap-2">
                            ⏰ テスト期間（{autoEndDays}日）が過ぎました。下の結果を見て、どちらかに決めてください。
                          </div>
                        )}
                        {!testStartedAt && total > 0 && (
                          <div className="bg-sky-50 border border-sky-200 rounded-xl px-4 py-3 mb-3 flex items-center justify-between gap-3">
                            <div>
                              <p className="text-xs font-bold text-sky-800">期間計測が開始されていません</p>
                              <p className="text-[10px] text-sky-600 mt-0.5">計測開始日を設定すると、終了日と残り日数が表示されます</p>
                            </div>
                            <button
                              onClick={() => handleSetTestStart(site.id, autoEndDays)}
                              className="text-xs font-bold text-white bg-sky-600 hover:bg-sky-500 px-3 py-1.5 rounded-lg flex-shrink-0 transition-all"
                            >
                              今日から{autoEndDays}日計測開始
                            </button>
                          </div>
                        )}

                        {/* 結果：見た人のうち、問い合わせた割合で比べる（lib/ab-test.ts） */}
                        <div className="space-y-3 mb-3">
                          {(['a', 'b'] as const).map(v => {
                            const rate = v === 'a' ? rateA : rateB;
                            return (
                              <div key={v}>
                                <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
                                  <span className={`text-xs font-bold ${v === 'a' ? 'text-sky-700' : 'text-purple-700'}`}>{v.toUpperCase()} 案</span>
                                  <span className="text-xs text-gray-500">見た人 {(v === 'a' ? aCount : bCount).toLocaleString()}・問い合わせ {(res?.conversions[v] ?? 0).toLocaleString()}（{rate}%）{verdict?.decided && verdict.leader === v ? ' 👑' : ''}</span>
                                </div>
                                <div className={`h-5 border rounded-lg overflow-hidden ${v === 'a' ? 'bg-sky-50 border-sky-100' : 'bg-purple-50 border-purple-100'}`}>
                                  <div className={`h-full rounded-lg transition-all duration-700 ${v === 'a' ? 'bg-sky-400' : 'bg-purple-400'}`} style={{ width: `${Math.round((rate / maxRate) * 100)}%` }} />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className={`rounded-xl px-4 py-2.5 mb-3 flex items-center justify-between gap-3 border ${verdict?.decided ? 'bg-emerald-50 border-emerald-200' : 'bg-gray-50 border-gray-100'}`}>
                          <p className={`text-xs ${verdict?.decided ? 'font-bold text-emerald-700' : 'text-gray-600'}`}>{verdict ? verdict.text : '結果を読み込めませんでした。時間をおいて、もう一度開いてください。'}</p>
                          {verdict?.decided && verdict.leader && (
                            <button onClick={() => handleWinner(site.id, verdict.leader!)} disabled={winnerLoading === site.id}
                              className="text-xs px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all flex-shrink-0">
                              {verdict.leader.toUpperCase()} 案に決める
                            </button>
                          )}
                        </div>
                        {/* 要る人数の目安：いまの問い合わせの割合から、見分けたい差を確かめるのに要る人数（lib/ab-test.ts abSampleNeeded） */}
                        {res && !verdict?.decided && (() => {
                          const base = abBaseRate({ a: aCount, b: bCount }, res.conversions);
                          const needed = abSampleNeeded(base.rate, liftPct / 100);
                          const now = Math.min(aCount, bCount);
                          const remaining = Math.max(0, needed - now);
                          const progress = Math.min(100, (now / needed) * 100);
                          const times = (1 + liftPct / 100).toFixed(1).replace(/\.0$/, '');
                          return (
                            <div className="bg-gray-50 border border-gray-100 rounded-lg px-3 py-2.5 mb-3">
                              <div className="flex items-center justify-between mb-1.5 gap-2 flex-wrap">
                                <span className="text-[11px] font-semibold text-gray-600">決めるのに要る人数の目安</span>
                                <span className="text-[11px] text-gray-500">見分けたい差：<span className="font-bold text-gray-700">{times} 倍</span></span>
                              </div>
                              <input type="range" min={10} max={100} step={10} value={liftPct} onChange={e => setLiftPct(Number(e.target.value))}
                                aria-label={`見分けたい差：${times} 倍`}
                                className="w-full h-1.5 rounded-full accent-sky-500 mb-1" />
                              <div className="flex justify-between text-[10px] text-gray-400 mb-2"><span>1.1 倍</span><span>2 倍</span></div>
                              <div className="h-2 bg-gray-200 rounded-full overflow-hidden mb-1.5">
                                <div className={`h-full rounded-full transition-all ${progress >= 100 ? 'bg-green-500' : progress >= 50 ? 'bg-amber-400' : 'bg-sky-400'}`} style={{ width: `${progress}%` }} />
                              </div>
                              <p className="text-[11px] text-gray-500 leading-relaxed">
                                それぞれ約 <span className="font-bold text-gray-700">{needed.toLocaleString()} 人</span>が目安です（いまの問い合わせの割合 {Math.round(base.rate * 1000) / 10}%{base.assumed ? '。まだ問い合わせが無いので 3% と見ています' : ''}）。
                                いま A {aCount.toLocaleString()}・B {bCount.toLocaleString()}{remaining > 0 ? `。あと約 ${remaining.toLocaleString()} 人` : '。人数は足りています'}
                              </p>
                            </div>
                          );
                        })()}

                        {/* Variant notes */}
                        <div className="grid grid-cols-2 gap-2 mb-3">
                          {(['a', 'b'] as const).map(v => (
                            <div key={v}>
                              <div className="flex items-center justify-between mb-1">
                                <label className={`text-[10px] font-bold ${v === 'a' ? 'text-sky-600' : 'text-purple-600'}`}>
                                  バリアント{v.toUpperCase()} メモ（仮説・変更内容）
                                </label>
                                <span className={`text-[9px] font-semibold ${(variantNotes[site.id]?.[v] || '').length > 180 ? 'text-red-500' : (variantNotes[site.id]?.[v] || '').length > 100 ? 'text-amber-500' : 'text-gray-400'}`}>
                                  {(variantNotes[site.id]?.[v] || '').length} / 200字
                                </span>
                              </div>
                              <textarea
                                value={variantNotes[site.id]?.[v] || ''}
                                onChange={e => setVariantNotes(prev => ({
                                  ...prev,
                                  [site.id]: { ...(prev[site.id] || { a: '', b: '' }), [v]: e.target.value.slice(0, 200) },
                                }))}
                                onBlur={() => {
                                  const notes = variantNotes[site.id];
                                  if (notes) handleSaveVariantNotes(site.id, notes.a, notes.b);
                                }}
                                rows={2}
                                placeholder={v === 'a' ? '例: 元のCTAボタン「詳しく見る」' : '例: 新CTAボタン「今すぐ無料相談」'}
                                className={`w-full text-[11px] border rounded-lg px-2 py-1.5 resize-none outline-none focus:ring-1 ${v === 'a' ? 'border-sky-200 focus:ring-sky-400' : 'border-purple-200 focus:ring-purple-400'}`}
                              />
                            </div>
                          ))}
                        </div>

                        {/* Actions */}
                        <div className="border-t border-gray-100 pt-4 flex items-center gap-2 flex-wrap">
                          <span className="text-xs text-gray-500 flex-1 min-w-[100px]">手動で確定:</span>
                          <button
                            onClick={() => handleWinner(site.id, 'a')}
                            disabled={winnerLoading === site.id}
                            className="text-xs px-3 py-1.5 rounded-lg bg-sky-100 text-sky-700 hover:bg-sky-200 font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                          >
                            A に決定
                          </button>
                          <button
                            onClick={() => handleWinner(site.id, 'b')}
                            disabled={winnerLoading === site.id}
                            className="text-xs px-3 py-1.5 rounded-lg bg-purple-100 text-purple-700 hover:bg-purple-200 font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                          >
                            B に決定
                          </button>
                          <button
                            onClick={() => handleReset(site.id)}
                            disabled={resetLoading === site.id}
                            className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-500 hover:text-red-600 hover:border-red-200 disabled:opacity-50 disabled:cursor-not-allowed transition-all ml-auto"
                          >
                            {resetLoading === site.id ? '...' : 'リセット'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Completed A/B tests (collapsible archive) */}
            {completedSites.length > 0 && (
              <section>
                <button
                  onClick={() => setArchiveExpanded(v => !v)}
                  className="flex items-center gap-2 text-xs font-bold text-gray-400 uppercase tracking-wide mb-3 hover:text-gray-600 transition-colors"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                    className={`transition-transform duration-200 ${archiveExpanded ? 'rotate-90' : ''}`}>
                    <polyline points="9 18 15 12 9 6"/>
                  </svg>
                  アーカイブ — 終了したA/Bテスト ({completedSites.length}件)
                </button>
                {archiveExpanded && (
                  <div className="space-y-3">
                    {completedSites.map(site => {
                      const winner = site.settings_json?.abWinner;
                      return (
                        <div key={site.id} className="bg-gray-50 border border-gray-200 rounded-2xl p-5 flex items-center gap-4 opacity-70 grayscale hover:grayscale-0 hover:opacity-100 transition-all duration-300">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-base font-black flex-shrink-0 ${winner === 'a' ? 'bg-sky-100 text-sky-700' : 'bg-purple-100 text-purple-700'}`}>
                            {winner?.toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="font-bold text-sm text-gray-900">{site.name}</div>
                            <div className="text-xs text-gray-500">バリアント{winner?.toUpperCase()}が採用されました</div>
                          </div>
                          <span className="text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-bold flex-shrink-0">完了</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* No test running */}
            {activeSites.length === 0 && completedSites.length === 0 && (
              <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center">
                <div className="text-4xl mb-4">🧪</div>
                <p className="font-bold text-gray-700 mb-1">A/Bテストを実施していません</p>
                <p className="text-xs text-gray-500 mb-5">ビルダーでバリアントBのHTMLを設定し、A/Bテストを開始できます。</p>
                <Link
                  href="/laruHP/studio"
                  className="inline-flex items-center gap-2 bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm px-5 py-2.5 rounded-xl transition-colors"
                >
                  ビルダーを開く
                </Link>
              </div>
            )}

            {/* Sites with no test data (info) */}
            {sitesWithNoTest.length > 0 && activeSites.length > 0 && (
              <section>
                <h2 className="text-xs font-bold text-gray-400 uppercase tracking-wide mb-2">テストなし</h2>
                <div className="flex flex-wrap gap-2">
                  {sitesWithNoTest.map(site => (
                    <span key={site.id} className="text-[11px] bg-gray-100 text-gray-500 px-3 py-1.5 rounded-full">
                      {site.name}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    
    </AppShell>
  );
}
