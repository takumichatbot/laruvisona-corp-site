'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import LaruSwitch from '@/components/laruhp/LaruSwitch';
import { actingClient, webAccountsMode } from '@/lib/hp-account/web-client';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface Conversation {
  id: string;
  session_id: string | null;
  messages: Message[];
  summary: string | null;
  created_at: string;
  updated_at: string;
}

interface Site {
  id: string;
  name: string;
  access: 'owner' | 'viewer';
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'たった今';
  if (mins < 60) return `${mins}分前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}日前`;
  return new Date(dateStr).toLocaleDateString('ja-JP');
}

function firstUserMessage(messages: Message[]): string {
  const msg = messages.find(m => m.role === 'user');
  return msg ? msg.content.slice(0, 60) + (msg.content.length > 60 ? '…' : '') : '（メッセージなし）';
}

/** LARU アカウントの形では、チャットの会話は LARUbot の画面に残る（ここには入らない）。クライアントの会社を開いているタブでは、その会社で開く */
const larubotInbox = () => { const c = actingClient(); return `https://larubot.tokyo/dashboard${c ? `?${new URLSearchParams({ laru_co: c })}` : ''}`; };

export default function LarubotLogsPage() {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [convLoading, setConvLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const loadConversations = useCallback(async (siteId: string) => {
    setConvLoading(true);
    try {
      const res = await fetch(`/api/larubot/conversations?siteId=${siteId}`);
      const data = await res.json().catch(() => ({}));
      setConversations(res.ok ? data.conversations || [] : []);
    } finally { setConvLoading(false); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.push('/laruHP/auth/login'); return; }
        const res = await fetch('/api/larubot/conversations');
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '');
        const s: Site[] = data.sites || [];
        setSites(s);
        if (s.length > 0) { setSelectedSiteId(s[0].id); await loadConversations(s[0].id); }
      } catch (e) {
        setLoadError((e as Error).message || '読み込めませんでした。通信を確かめて、もう一度お試しください');
      } finally {
        setLoading(false);
      }
    })();
  }, [loadConversations, router, supabase]);

  const totalMessages = conversations.reduce((s, c) => s + c.messages.length, 0);
  const avgMessages = conversations.length > 0 ? (totalMessages / conversations.length).toFixed(1) : '0';
  const userMessages = conversations.reduce((s, c) => s + c.messages.filter(m => m.role === 'user').length, 0);
  const selectedSite = sites.find(site => site.id === selectedSiteId);

  // AI chat analysis
  const [analysis, setAnalysis] = useState<{
    faqs: Array<{ question: string; frequency: number; suggestedAnswer: string }>;
    painPoints: Array<{ topic: string; count: number; description: string }>;
    popularTopics: Array<{ topic: string; count: number }>;
    summary: string;
    conversationCount: number;
  } | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);

  // Lead scoring
  const [leadScores, setLeadScores] = useState<Array<{
    conversationId: string;
    score: number;
    intent: 'hot' | 'warm' | 'cold';
    reasons: string[];
    suggestedAction: string;
    estimatedValue?: number;
  }>>([]);
  const [leadLoading, setLeadLoading] = useState(false);
  const [showLeads, setShowLeads] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [analysisError, setAnalysisError] = useState('');

  const handleLeadScore = async () => {
    if (!selectedSiteId) return;
    setLeadLoading(true);
    setLeadError('');
    setShowLeads(true);
    try {
      const res = await fetch('/api/ai/lead-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteId: selectedSiteId }),
      });
      const d = await res.json() as { scores?: typeof leadScores; error?: string };
      if (!res.ok) { setLeadError(d.error || '探せませんでした。時間をおいて、もう一度お試しください'); setLeadScores([]); }
      else setLeadScores(d.scores || []);
    } catch { setLeadError('探せませんでした。通信を確かめて、もう一度お試しください'); setLeadScores([]); }
    setLeadLoading(false);
  };

  const handleAnalyze = async () => {
    if (!selectedSiteId) return;
    setAnalysisLoading(true);
    setAnalysisError('');
    setShowAnalysis(true);
    try {
      const res = await fetch('/api/ai/chat-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteId: selectedSiteId }),
      });
      const d = await res.json() as { analysis?: typeof analysis; error?: string };
      if (!res.ok) { setAnalysisError(d.error || 'まとめられませんでした。時間をおいて、もう一度お試しください'); setAnalysis(null); }
      else setAnalysis(d.analysis ?? null);
    } catch { setAnalysisError('まとめられませんでした。通信を確かめて、もう一度お試しください'); setAnalysis(null); }
    setAnalysisLoading(false);
  };

  return (
    <AppShell title="チャット" lead="サイトに出すチャットの窓と、お客さまとの会話です。">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
        {loading ? (
          <div className="min-h-[40vh] flex items-center justify-center">
            <div className="text-gray-500 text-sm">読み込んでいます…</div>
          </div>
        ) : loadError ? (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><span className="flex-1">{loadError}</span><button type="button" onClick={() => location.reload()} className="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-bold hover:bg-red-100">再読み込み</button></div>
        ) : webAccountsMode() === 'larubot' && !convLoading && conversations.length === 0 ? (
          <div className="space-y-5">
          {sites.length > 1 && (
            <label className="block text-xs font-semibold text-gray-600">サイト
              <select value={selectedSiteId || ''} onChange={e => setSelectedSiteId(e.target.value)} className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-900 sm:w-72">
                {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          )}
          {selectedSiteId && <LaruSwitch key={selectedSiteId} siteId={selectedSiteId} kind="chat" />}
          <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm" data-testid="logs-at-larubot">
            <h2 className="text-sm font-bold text-gray-900">チャットの会話は、LARUbot の画面にあります</h2>
            <p className="mt-2 text-sm leading-relaxed text-gray-600">サイトのチャットでお客さまと話した内容は、電話・LINE の会話と一緒に、LARUbot の画面に残ります。返事を直す・自分で答える・よくある質問を足すのも、そこでできます。スマホでは、アプリの「チャット」から見られます。</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <a href={larubotInbox()} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-600">LARUbot を開く</a>
              <Link href="/laruHP/dashboard" className="inline-flex min-h-[44px] items-center rounded-xl border border-gray-300 px-4 text-sm font-semibold text-gray-700 hover:bg-gray-50">ホームへ戻る</Link>
            </div>
          </section>
          </div>
        ) : sites.length === 0 ? (
          <div className="min-h-[40vh] flex flex-col items-center justify-center text-center py-16">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center mx-auto mb-4 text-2xl font-bold text-indigo-400">LB</div>
            <p className="text-gray-600 text-sm font-semibold mb-1">まだサイトがありません</p>
            <p className="text-gray-500 text-xs mb-4">サイトを作って公開すると、チャットを置けます</p>
            <Link href="/laruHP/studio" className="text-xs bg-sky-700 text-white font-bold px-4 py-2 rounded-xl hover:bg-sky-600 transition-colors">サイトを作る</Link>
          </div>
        ) : (
          <>
            {/* Site selector */}
            <div className="flex items-center gap-3 mb-6">
              <select
                value={selectedSiteId || ''}
                onChange={e => { setSelectedSiteId(e.target.value); void loadConversations(e.target.value); }}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 outline-none focus:border-sky-500"
              >
                {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>

            {/* AI Analysis buttons */}
            {conversations.length > 0 && selectedSite?.access === 'owner' && (
              <div className="mb-4 flex gap-2 flex-wrap">
                <button
                  onClick={handleAnalyze}
                  disabled={analysisLoading}
                  aria-busy={analysisLoading}
                  className="flex items-center gap-2 text-xs bg-purple-600 hover:bg-purple-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold px-4 py-2 rounded-xl transition-all"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"/></svg>
                  {analysisLoading ? 'まとめています…' : 'よくある質問と困りごとを、AI でまとめる'}
                </button>
                <button
                  onClick={handleLeadScore}
                  disabled={leadLoading}
                  aria-busy={leadLoading}
                  className="flex items-center gap-2 text-xs bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold px-4 py-2 rounded-xl transition-all"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
                  {leadLoading ? '探しています…' : '見込みの高い会話を、AI で探す'}
                </button>
              </div>
            )}

            {/* AI Analysis results */}
            {showAnalysis && (
              <div className="bg-white border border-purple-200 rounded-2xl p-5 mb-6 shadow-sm">
                <h3 className="font-bold text-sm text-gray-900 mb-3 flex items-center gap-2">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-purple-600"><path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"/></svg>
                  AI のまとめ
                </h3>
                {analysisLoading ? (
                  <div className="text-sm text-gray-500 text-center py-8">AI が会話を読んでいます…</div>
                ) : analysisError ? (
                  <div className="text-sm text-red-500 text-center py-4">{analysisError}</div>
                ) : analysis ? (
                  <div className="space-y-5">
                    <div className="text-xs text-gray-500 bg-purple-50 rounded-lg px-3 py-2">{analysis.summary}</div>

                    {/* FAQs */}
                    <div>
                      <h4 className="text-xs font-bold text-gray-700 mb-2">よくある質問</h4>
                      <div className="space-y-2">
                        {analysis.faqs.map((faq, i) => (
                          <div key={i} className="border border-gray-200 rounded-xl p-3">
                            <div className="flex items-start gap-2 mb-1.5">
                              <span className="text-[11px] font-bold text-purple-600 flex-shrink-0">{faq.frequency}件</span>
                              <div className="text-xs font-semibold text-gray-900">{faq.question}</div>
                            </div>
                            <div className="text-[11px] text-gray-500 leading-relaxed">{faq.suggestedAnswer}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Pain points */}
                    {analysis.painPoints.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold text-gray-700 mb-2">お客さまの困りごと</h4>
                        <div className="space-y-2">
                          {analysis.painPoints.map((p, i) => (
                            <div key={i} className="border border-amber-200 bg-amber-50 rounded-xl p-3">
                              <div className="flex items-center gap-2 mb-0.5">
                                <span className="text-[11px] font-bold text-amber-700">{p.count}件</span>
                                <div className="text-xs font-semibold text-gray-900">{p.topic}</div>
                              </div>
                              <div className="text-[11px] text-gray-600">{p.description}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Popular topics */}
                    {analysis.popularTopics.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold text-gray-700 mb-2">よく出る話題</h4>
                        <div className="flex flex-wrap gap-2">
                          {analysis.popularTopics.map((t, i) => (
                            <span key={i} className="text-xs bg-sky-50 border border-sky-200 text-sky-700 px-2.5 py-1 rounded-full">
                              {t.topic} <span className="font-bold">{t.count}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-sm text-gray-500 text-center py-4">まとめられませんでした。会話の数が、まだ少ないかもしれません。</div>
                )}
              </div>
            )}

            {/* Lead Scores */}
            {showLeads && (
              <div className="bg-white border border-amber-200 rounded-2xl p-5 mb-6 shadow-sm">
                <h3 className="font-bold text-sm text-gray-900 mb-3 flex items-center gap-2">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-amber-500"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
                  見込みの高い順（この 7 日）
                </h3>
                {leadLoading ? (
                  <div className="text-sm text-gray-500 text-center py-8">AI が会話を読んでいます…</div>
                ) : leadError ? (
                  <div className="text-sm text-red-500 text-center py-4">{leadError}</div>
                ) : leadScores.length === 0 ? (
                  <div className="text-sm text-gray-500 text-center py-4">調べられる会話が、まだありません</div>
                ) : (
                  <div className="space-y-3">
                    {leadScores.map((lead, i) => (
                      <div key={i} className={`border rounded-xl p-3 ${lead.intent === 'hot' ? 'border-red-200 bg-red-50' : lead.intent === 'warm' ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
                        <div className="flex items-center gap-2 mb-1.5">
                          <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${lead.intent === 'hot' ? 'bg-red-500 text-white' : lead.intent === 'warm' ? 'bg-amber-500 text-white' : 'bg-gray-400 text-white'}`}>
                            見込み {lead.intent === 'hot' ? '高い' : lead.intent === 'warm' ? 'ふつう' : '低い'}・{lead.score}点
                          </span>
                          {lead.estimatedValue && (
                            <span className="text-[11px] text-gray-500">見込み: ¥{lead.estimatedValue.toLocaleString()}</span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-gray-800 mb-1">{lead.suggestedAction}</div>
                        <div className="flex flex-wrap gap-1">
                          {lead.reasons.map((r, j) => (
                            <span key={j} className="text-[11px] text-gray-500 bg-white border border-gray-200 px-1.5 py-0.5 rounded">{r}</span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Stats */}
            {!convLoading && conversations.length > 0 && (
              <div className="grid grid-cols-3 gap-3 mb-6">
                {[
                  { label: '会話', value: conversations.length.toString(), unit: '件' },
                  { label: 'やりとり（平均）', value: avgMessages, unit: '回' },
                  { label: 'お客さまの発言', value: userMessages.toString(), unit: '件' },
                ].map(s => (
                  <div key={s.label} className="bg-white border border-gray-200 rounded-xl px-4 py-3 text-center shadow-sm">
                    <p className="text-xl font-bold text-indigo-600">{s.value}<span className="text-xs font-normal text-gray-500 ml-0.5">{s.unit}</span></p>
                    <p className="text-[11px] text-gray-500 mt-0.5">{s.label}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Conversations */}
            {convLoading ? (
              <div className="text-gray-500 text-sm py-8 text-center">読み込んでいます…</div>
            ) : conversations.length === 0 ? (
              <div className="py-16 text-center border border-gray-200 border-dashed rounded-xl bg-white">
                <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center mx-auto mb-4 text-xl font-bold text-indigo-400">LB</div>
                <p className="text-gray-600 text-sm">会話は、まだありません</p>
                <p className="text-gray-500 text-xs mt-1">サイトのチャットで話した内容が、ここに残ります</p>
                {/* 以前はここに内部の受け口と環境変数名を出していた（利用者には意味がなく、設定もできない）。2026-10-20 */}
                <p className="text-gray-500 text-xs mt-3 max-w-sm mx-auto leading-relaxed">
                  Bot 付きのプランでは、公開中のサイトに、AI チャットが自動で出ます。出ないときは
                  <Link href="/laruHP/contact" className="text-sky-700 underline mx-1">お問い合わせ</Link>からご連絡ください。
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {conversations.map(conv => (
                  <div key={conv.id} className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
                    <button
                      onClick={() => setExpanded(expanded === conv.id ? null : conv.id)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(expanded === conv.id ? null : conv.id); } }}
                      aria-expanded={expanded === conv.id}
                      aria-label={`会話を${expanded === conv.id ? '閉じる' : '開く'}: ${conv.summary || firstUserMessage(conv.messages)}`}
                      className="w-full flex items-center gap-4 px-4 py-3.5 text-left hover:bg-gray-50 transition-colors"
                    >
                      <div className="w-8 h-8 rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center flex-shrink-0 text-[11px] font-bold text-indigo-600">
                        {conv.messages.filter(m => m.role === 'user').length}回
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-gray-800 truncate">{conv.summary || firstUserMessage(conv.messages)}</p>
                        <p className="text-[11px] text-gray-500 mt-0.5">{timeAgo(conv.updated_at)}・{conv.messages.length} 通</p>
                      </div>
                      <svg
                        width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                        className={`text-gray-500 flex-shrink-0 transition-transform ${expanded === conv.id ? 'rotate-180' : ''}`}
                      >
                        <polyline points="6 9 12 15 18 9"/>
                      </svg>
                    </button>

                    {expanded === conv.id && (
                      <div className="border-t border-gray-100 px-4 py-4 space-y-3 bg-gray-50">
                        {conv.messages.map((msg, i) => (
                          <div key={i} className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                            {msg.role === 'assistant' && (
                              <div className="w-6 h-6 rounded-full bg-indigo-100 flex items-center justify-center flex-shrink-0 text-[11px] font-bold text-indigo-600 mt-0.5">LB</div>
                            )}
                            <div className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                              msg.role === 'user'
                                ? 'bg-sky-700 text-white rounded-br-sm'
                                : 'bg-white border border-gray-200 text-gray-700 rounded-bl-sm'
                            }`}>
                              {msg.content}
                            </div>
                            {msg.role === 'user' && (
                              <div className="w-6 h-6 rounded-full bg-sky-100 flex items-center justify-center flex-shrink-0 text-[11px] text-sky-700 mt-0.5">U</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    
    </AppShell>
  );
}
