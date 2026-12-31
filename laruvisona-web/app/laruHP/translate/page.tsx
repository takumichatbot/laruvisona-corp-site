'use client';
import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import { PageFail, PageWait } from '@/components/laruhp/PageWait';
import CopyLine from '@/components/laruhp/CopyLine';
import { siteLink } from '@/lib/public-site-url';

interface Site {
  id: string;
  name: string;
  slug: string | null;
  custom_domain?: string | null;
  settings_json: Record<string, unknown> | null;
}

interface TranslationInfo {
  map: Record<string, string>;
  translatedAt: string;
  textCount: number;
}

const LOCALES = [
  { code: 'en', label: '英語', flag: '🇬🇧', desc: 'English' },
  { code: 'zh', label: '中国語', flag: '🇨🇳', desc: '中文（简体）' },
  { code: 'ko', label: '韓国語', flag: '🇰🇷', desc: '한국어' },
];

export default function TranslatePage() {
  const supabase = createClient();
  const router = useRouter();

  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSite, setSelectedSite] = useState<Site | null>(null);
  const [translating, setTranslating] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { sample: Array<{ src: string; dst: string }>; textCount: number }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [msgType, setMsgType] = useState<'success' | 'error'>('success');

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.replace('/laruHP/auth/login'); return; }
        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error('sites fetch failed');
        const d = await res.json();
        const s: Site[] = d.sites || [];
        setSites(s);
        if (s.length > 0) setSelectedSite(s[0]);
      } catch {
        setError('読み込めませんでした。通信を確かめて、もう一度お試しください。');
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 訳したあとに増えた文章・商品・予約のメニュー（まだ訳していない文）の数
  const [left, setLeft] = useState<Record<string, number>>({});
  const siteId = selectedSite?.id ?? '';
  useEffect(() => {
    if (!siteId) return;
    let live = true;
    fetch(`/api/ai/translate?siteId=${encodeURIComponent(siteId)}`).then(r => (r.ok ? r.json() : null)).then((d: { left?: Record<string, number> } | null) => { if (live) setLeft(d?.left ?? {}); }).catch(() => { /* 数が読めなくても、翻訳はできる */ });
    return () => { live = false; };
  }, [siteId, results]);

  const getTranslationInfo = (locale: string): TranslationInfo | null => {
    const t = selectedSite?.settings_json?.translations as Record<string, TranslationInfo> | undefined;
    return t?.[locale] ?? null;
  };

  const handleTranslate = async (locale: string) => {
    if (!selectedSite) return;
    setTranslating(locale);
    setMsg('');
    try {
      const res = await fetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteId: selectedSite.id, targetLocale: locale }),
      });
      const d = await res.json() as { textCount?: number; rest?: number; sample?: Array<{ src: string; dst: string }>; error?: string };
      if (res.ok && d.sample) {
        setResults(prev => ({
          ...prev,
          [locale]: { sample: d.sample!, textCount: d.textCount! },
        }));
        setSelectedSite(prev => {
          if (!prev) return prev;
          const settings = prev.settings_json || {};
          const existingTranslations = (settings.translations as Record<string, unknown>) || {};
          return {
            ...prev,
            settings_json: {
              ...settings,
              translations: {
                ...existingTranslations,
                [locale]: {
                  map: {},
                  translatedAt: new Date().toISOString(),
                  textCount: d.textCount,
                  rest: d.rest ?? 0,
                },
              },
            },
          };
        });
        setMsgType('success');
        const label = LOCALES.find(l => l.code === locale)?.label;
        setMsg(d.rest ? `${label}に、${d.textCount} 件の文を訳しました。残りの ${d.rest} 件は、もう一度押すと続きを訳します。` : `${label}に訳しました（${d.textCount} 件の文）。公開中のサイトでは、もう読めます。`);
        setTimeout(() => setMsg(''), d.rest ? 9000 : 4000);
      } else {
        setMsgType('error');
        setMsg(d.error || '訳せませんでした。時間をおいて、もう一度お試しください');
      }
    } catch {
      setMsgType('error');
      setMsg('訳せませんでした。通信を確かめて、もう一度お試しください');
    }
    setTranslating(null);
  };

  if (loading) return <PageWait title="多言語翻訳" />;
  if (error) return <PageFail title="多言語翻訳" text={error} />;

  return (
    <AppShell title="多言語翻訳" lead="サイトの文章を、AI が英語・中国語・韓国語に訳します。">
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">

        {/* Site picker */}
        {sites.length > 1 && (
          <select
            value={selectedSite?.id || ''}
            onChange={e => {
              const s = sites.find(x => x.id === e.target.value) ?? null;
              setSelectedSite(s);
            }}
            className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-900 focus:outline-none focus:border-sky-500"
          >
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}

        {/* Header info */}
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h2 className="font-bold text-sm text-gray-900 mb-1">サイトを、ほかの言葉でも読めるようにします</h2>
          <p className="text-xs text-gray-500 leading-relaxed">
            訳したい言葉のボタンを押すと、AI がサイトの文章を訳します。1 分ほどかかることがあります。
            問い合わせのフォーム・予約・ショップの画面も、その言葉になります。外国語のスマートフォンやパソコンで開いた人には、その言葉のページへのボタンが出ます。
            文章・商品・予約のメニューを変えたら、もう一度押してください。
          </p>
        </div>

        {msg && (
          <div className={`text-xs font-semibold px-4 py-3 rounded-xl ${msgType === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
            {msg}
          </div>
        )}

        {/* Language cards */}
        <div className="space-y-3">
          {LOCALES.map(locale => {
            const info = getTranslationInfo(locale.code);
            const resultData = results[locale.code];
            const waiting = info ? left[locale.code] ?? 0 : 0;
            const isTranslating = translating === locale.code;

            return (
              <div key={locale.code} className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="p-5 flex flex-wrap items-start gap-4">
                  <span className="text-3xl flex-shrink-0">{locale.flag}</span>
                  <div className="flex-1 min-w-[180px]">
                    <div className="flex flex-wrap items-center gap-2 mb-0.5">
                      <h3 className="font-bold text-sm text-gray-900 whitespace-nowrap">{locale.label}</h3>
                      {info && (
                        <span className="text-[11px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full font-bold flex-shrink-0">
                          訳した文 {info.textCount} 件
                        </span>
                      )}
                      {waiting > 0 && (
                        <span className="text-[11px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full font-bold flex-shrink-0">
                          残り {waiting} 件
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500">{locale.desc}</p>
                    {info && (
                      <p className="text-[11px] text-gray-500 mt-1">
                        最後に訳した日：{new Date(info.translatedAt).toLocaleDateString('ja-JP')}
                      </p>
                    )}
                    {waiting > 0 && <p className="text-xs text-amber-800 mt-1">訳したあとに増えた文が、日本語のまま出ます。押すと、増えた分だけを訳します。</p>}
                  </div>
                  <button
                    onClick={() => handleTranslate(locale.code)}
                    disabled={isTranslating || !!translating}
                    className={`flex-shrink-0 text-sm font-bold px-4 py-2 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      info
                        ? 'border border-sky-200 text-sky-700 hover:bg-sky-50'
                        : 'bg-sky-700 hover:bg-sky-600 text-white'
                    }`}
                  >
                    {isTranslating ? (
                      <span className="flex items-center gap-1.5">
                        <svg className="animate-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                        訳しています…
                      </span>
                    ) : waiting > 0 ? '続きを訳す' : info ? '訳し直す' : 'AI で訳す'}
                  </button>
                </div>

                {/* Sample translations */}
                {resultData?.sample?.length > 0 && (
                  <div className="border-t border-gray-100 bg-gray-50 px-5 py-4">
                    <p className="text-[11px] font-bold text-gray-500 mb-2 ">訳した文の例</p>
                    <div className="space-y-2">
                      {resultData.sample.slice(0, 3).map((pair, i) => (
                        <div key={i} className="text-xs">
                          <span className="text-gray-500">{pair.src.slice(0, 50)}</span>
                          <span className="text-gray-300 mx-1.5">→</span>
                          <span className="text-gray-700 font-medium">{pair.dst.slice(0, 60)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Usage info */}
        <section className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h3 className="font-bold text-sm text-gray-900 mb-1">訳したページの URL</h3>
          <p className="text-xs text-gray-600 leading-relaxed">{LOCALES.some(l => getTranslationInfo(l.code)) ? '言葉ごとの URL です。SNS・名刺・お店の案内に使えます。' : '訳すと、言葉ごとの URL がここに出ます。'}</p>
          {selectedSite?.slug && LOCALES.filter(l => getTranslationInfo(l.code)).map(l => (
            <div key={l.code} className="mt-3">
              <p className="mb-1.5 text-xs font-bold text-gray-700">{l.label}</p>
              <CopyLine text={`${siteLink(selectedSite)}?lang=${l.code}`} label={`${l.label}のページの URL`} view />
            </div>
          ))}
        </section>

      </div>
    
    </AppShell>
  );
}
