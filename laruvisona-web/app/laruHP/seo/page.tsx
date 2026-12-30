'use client';
import { useState, useEffect } from 'react';
import SeoStatusCard from '@/components/SeoStatusCard';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, RefreshCw, Search } from 'lucide-react';
import { publishCompletion } from '@/lib/publish-result';
import AppShell from '@/components/laruhp/AppShell';
import { SCHEMA_TYPES, SCHEMA_TYPE_GROUPS, schemaTypeOf } from '@/lib/industry-schema';
import { DAY_CODES, DAY_JA, formatHours, parseHours, type OpenHours } from '@/lib/opening-hours';
import { buildJsonLd } from '@/lib/site-jsonld';
import { verificationCode } from '@/lib/google-verification';

interface Site {
  id: string;
  name: string;
  slug: string | null;
  industry?: string | null;
  custom_domain?: string | null;
  /** 公開中かどうか。「公開しているのに検索に出ない」を見つけるために要る。 */
  published?: boolean;
  settings_json: Record<string, unknown> | null;
}

interface BusinessInfo {
  type: string;
  name: string;
  description: string;
  address: string;
  city: string;
  postalCode: string;
  phone: string;
  priceRange: string;
  openingHours: string[];
  latitude: string;
  longitude: string;
  sameAs: string[];
  ogImage?: string;
  /** サイトのアイコン（ブラウザのタブ・検索の結果。lib/site-icon.ts） */
  icon?: string;
}

/** 選んでいないときは、何も伝えない（2026-12-23まで、選ばなくても「¥¥」を入れていた） */
const PRICE_RANGES = [
  { value: '', label: '出さない' }, { value: '¥', label: '¥ 手ごろ' }, { value: '¥¥', label: '¥¥ ふつう' }, { value: '¥¥¥', label: '¥¥¥ 高め' }, { value: '¥¥¥¥', label: '¥¥¥¥ 高級' },
];
const EMPTY_ROW: OpenHours = { days: [], opens: '', closes: '' };
/** 保存してある営業時間を、曜日と時刻に分ける。分けられないもの（以前の画面で手で書いたもの）は、別に知らせる */
const rowsOf = (list: string[] | undefined) => {
  const rows: OpenHours[] = [], odd: string[] = [];
  for (const h of list ?? []) { const p = parseHours(h); if (p) rows.push(p); else if (h?.trim()) odd.push(h); }
  return { rows, odd };
};
/** 途中までしか入っていない行の番号（1 から）。無ければ 0 */
const unfinished = (rows: OpenHours[]) => 1 + rows.findIndex((r) => (r.days.length || r.opens || r.closes) && !(r.days.length && r.opens && r.closes && r.opens !== r.closes));

const DEFAULT_FORM: BusinessInfo = {
  type: 'LocalBusiness',
  name: '',
  description: '',
  address: '',
  city: '',
  postalCode: '',
  phone: '',
  priceRange: '',
  openingHours: [],
  latitude: '',
  longitude: '',
  sameAs: ['', '', ''],
  ogImage: '',
  icon: '',
};

export default function SeoPage() {
  const supabase = createClient();
  const router = useRouter();

  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSite, setSelectedSite] = useState<Site | null>(null);
  const [form, setForm] = useState<BusinessInfo>(DEFAULT_FORM);
  // 営業時間は、曜日と時刻で選ぶ（保存する形は lib/opening-hours.ts）。2026-12-23まで「Mo-Fr 09:00-18:00」を手で書かせていて、
  // 何も入れていない店には、その見本がそのまま入っていた（保存すると、うその営業時間が Google に伝わる）
  const [hours, setHours] = useState<OpenHours[]>([]);
  const [oddHours, setOddHours] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  // Google Search Console の「HTML タグ」の確認コード（標準の URL のサイトには、DNS もファイルも置けないため）
  const [verify, setVerify] = useState('');
  const [savingVerify, setSavingVerify] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [republishing, setRepublishing] = useState(false);
  const [savingIndexable, setSavingIndexable] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [msgType, setMsgType] = useState<'success' | 'error'>('success');
  const [preview, setPreview] = useState(false);
  const [needsRepublish, setNeedsRepublish] = useState(false);

  const showMsg = (text: string, type: 'success' | 'error' = 'success') => {
    setMsgType(type);
    setMsg(text);
    setTimeout(() => setMsg(''), 4000);
  };

  /**
   * 検索に出すかどうか。
   *
   * 2026-09-17まで、この設定は**読む所が4つあるのに書く所が1つも無く、
   * 画面にも出ていなかった。** つまり「公開しているのに検索に出ない」が、
   * 誰にも気づかれずに成立していた。実際、公開していた1件がそうなっていた。
   * ここでしか変えられないので、保存したらすぐ公開まで通す。
   */
  const handleIndexable = async (indexable: boolean) => {
    if (!selectedSite) return;
    setSavingIndexable(true);
    try {
      const res = await fetch(`/api/sites/${selectedSite.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { noIndex: !indexable } }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showMsg((d as { error?: string }).error || '保存に失敗しました', 'error');
        return;
      }
      const patch = (prev: Site) => ({ ...prev, settings_json: { ...(prev.settings_json || {}), noIndex: !indexable } });
      setSites(prev => prev.map(x => x.id === selectedSite.id ? patch(x) : x));
      setSelectedSite(prev => prev ? patch(prev) : prev);
      showMsg(indexable ? '検索に出す設定にしました。公開すると反映されます。' : '検索に出さない設定にしました。');
      setNeedsRepublish(true);
      localStorage.setItem(REPUBLISH_KEY(selectedSite.id), '1');
    } catch {
      showMsg('ネットワークエラーが発生しました', 'error');
    } finally {
      setSavingIndexable(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.replace('/laruHP/auth/login'); return; }
        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error('fetch failed');
        const d = await res.json();
        const s: Site[] = d.sites || [];
        setSites(s);
        if (s.length > 0) {
          // 制作画面の「公開の準備」から来たときは、そのサイトを開く（?siteId=）
          const want = new URLSearchParams(window.location.search).get('siteId');
          const first = s.find(x => x.id === want) ?? s[0];
          setSelectedSite(first);
          loadFormFromSite(first);
        }
      } catch {
        setError('データの読み込みに失敗しました。ページを再読み込みしてください。');
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const REPUBLISH_KEY = (siteId: string) => `laruHP_seo_needs_republish_${siteId}`;

  const loadFormFromSite = (site: Site) => {
    const bi = (site.settings_json?.businessInfo as Partial<BusinessInfo> | undefined);
    setForm({
      ...DEFAULT_FORM,
      ...bi,
      type: schemaTypeOf(bi?.type, site.industry),
      name: bi?.name || site.name,
      sameAs: bi?.sameAs?.length ? [...bi.sameAs, ...Array(Math.max(0, 3 - bi.sameAs.length)).fill('')] : ['', '', ''],
    });
    setVerify(verificationCode(site.settings_json?.googleSiteVerification) || '');
    const h = rowsOf(bi?.openingHours);
    setHours(h.rows);
    setOddHours(h.odd);
    setNeedsRepublish(typeof window !== 'undefined' && !!localStorage.getItem(REPUBLISH_KEY(site.id)));
  };

  const handleSiteChange = (siteId: string) => {
    const s = sites.find(x => x.id === siteId) ?? null;
    setSelectedSite(s);
    if (s) loadFormFromSite(s);
  };

  const handleRepublish = async () => {
    if (!selectedSite) return;
    setRepublishing(true);
    try {
      const res = await fetch(`/api/sites/${selectedSite.id}/publish`, { method: 'POST' });
      const d = await res.json() as { error?: string; message?: string; versionSaved?: boolean; warning?: string };
      if (res.ok) {
        const completion = publishCompletion(d, '再公開しました。SEO設定が反映されました。');
        showMsg(completion.message, completion.warning ? 'error' : 'success');
        setNeedsRepublish(false);
        localStorage.removeItem(REPUBLISH_KEY(selectedSite.id));
      } else if (res.status === 403) {
        showMsg(d.message || 'サブスクリプションが必要です', 'error');
      } else {
        showMsg(d.error || '再公開に失敗しました', 'error');
      }
    } catch {
      showMsg('ネットワークエラーが発生しました', 'error');
    }
    setRepublishing(false);
  };

  /**
   * 保存できたかどうかを返す。以前は返していなかったため、
   * 「保存に失敗 → 再公開は成功」の順で走ると「反映されました」と出て、
   * 古いSEO情報のまま公開されていた。
   */
  const handleSave = async (): Promise<boolean> => {
    if (!selectedSite) return false;
    const bad = unfinished(hours);
    if (bad) { showMsg(`営業時間の ${bad} 番目に、入っていない所か、同じ時刻があります。曜日・開く時刻・閉まる時刻を確かめてください。`, 'error'); return false; }
    setSaving(true);
    let ok = false;
    try {
      const businessInfo: BusinessInfo = {
        ...form,
        sameAs: form.sameAs.filter(Boolean),
        openingHours: hoursOut,
      };
      const res = await fetch(`/api/sites/${selectedSite.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { businessInfo } }),
      });
      if (res.ok) {
        setSites(prev => prev.map(s => s.id === selectedSite.id
          ? { ...s, settings_json: { ...(s.settings_json || {}), businessInfo } }
          : s
        ));
        setSelectedSite(prev => prev ? { ...prev, settings_json: { ...(prev.settings_json || {}), businessInfo } } : prev);
        setOddHours([]);
        showMsg('保存しました。公開し直すと、Google に伝わります。');
        setNeedsRepublish(true);
        localStorage.setItem(REPUBLISH_KEY(selectedSite.id), '1');
        ok = true;
      } else {
        const d = await res.json().catch(() => ({}));
        showMsg((d as { error?: string }).error || '保存に失敗しました', 'error');
      }
    } catch {
      showMsg('ネットワークエラーが発生しました', 'error');
    }
    setSaving(false);
    return ok;
  };

  const handleVerify = async () => {
    if (!selectedSite) return;
    const code = verificationCode(verify);
    if (code === null) { showMsg('Search Console の「HTML タグ」に出ている文字を、そのまま貼り付けてください。', 'error'); return; }
    setSavingVerify(true);
    try {
      const res = await fetch(`/api/sites/${selectedSite.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings_patch: { googleSiteVerification: code } }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || '保存できませんでした');
      const patch = (x: Site) => ({ ...x, settings_json: { ...(x.settings_json || {}), googleSiteVerification: code } });
      setSites(prev => prev.map(x => x.id === selectedSite.id ? patch(x) : x));
      setSelectedSite(prev => prev ? patch(prev) : prev);
      setVerify(code);
      showMsg(code ? '確認コードを入れました。Search Console に戻って「確認」を押してください。' : '確認コードを消しました。');
    } catch (e) {
      showMsg((e as Error).message || '保存できませんでした', 'error');
    }
    setSavingVerify(false);
  };

  const setField = <K extends keyof BusinessInfo>(key: K, value: BusinessInfo[K]) => {
    setForm(f => ({ ...f, [key]: value }));
  };

  const setHour = (i: number, patch: Partial<OpenHours>) => setHours(list => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  /** 全部そろっている行だけを、保存する形にする */
  const hoursOut = hours.filter(r => r.days.length && r.opens && r.closes && r.opens !== r.closes).map(formatHours);

  // リンクを送ったときに出る写真：端末から選んで置く（/api/images/upload。10MB まで）
  const uploadImage = async (file: File | undefined, key: 'ogImage' | 'icon' = 'ogImage') => {
    if (!file) return;
    if (!/\.(jpe?g|png|webp|gif|avif)$/i.test(file.name)) { showMsg('JPEG・PNG・WebP・GIF・AVIFの写真を選んでください', 'error'); return; }
    if (file.size > 10 * 1024 * 1024) { showMsg('写真は10MB以下で選んでください', 'error'); return; }
    setUploading(true);
    try {
      const data = new FormData();
      data.append('file', file);
      const res = await fetch('/api/images/upload', { method: 'POST', body: data });
      const d = await res.json().catch(() => ({})) as { url?: unknown; error?: string };
      if (!res.ok || typeof d.url !== 'string') throw new Error(d.error || '写真を置けませんでした');
      setField(key, d.url);
    } catch (e) {
      showMsg((e as Error).message || '写真を置けませんでした', 'error');
    }
    setUploading(false);
  };

  const setSameAs = (i: number, val: string) => {
    setForm(f => {
      const s = [...f.sameAs];
      s[i] = val;
      return { ...f, sameAs: s };
    });
  };

  const jsonLdPreview = () => JSON.stringify(JSON.parse(buildJsonLd(
    selectedSite?.name ?? '', `${process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp'}/hp/${selectedSite?.slug ?? ''}`, {},
    { ...form, openingHours: hoursOut, sameAs: form.sameAs.filter(Boolean) }, selectedSite?.industry)), null, 2);

  const inputCls = 'w-full bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-sky-500 transition-colors';

  const checks = [
    { ok: !!(form.name.trim() || selectedSite?.name), label: 'お店の名前', tip: '看板や Google マップと同じ書き方にそろえると、同じお店だと伝わりやすくなります' },
    { ok: form.description.length >= 50, label: '紹介文', tip: '50 文字以上あると、何のお店かが伝わりやすくなります' },
    { ok: !!form.phone.trim(), label: '電話番号', tip: '検索の結果から、そのまま電話をかけてもらいやすくなります' },
    { ok: !!(form.address.trim() || form.city.trim()), label: '住所', tip: '「地域名＋業種」で探している人に、場所を伝えます' },
    { ok: hoursOut.length > 0, label: '営業時間', tip: '開いている曜日と時刻を伝えます' },
  ];

  if (loading) return <div className="min-h-screen bg-sky-50 flex items-center justify-center"><div className="text-gray-500 text-sm">読み込み中...</div></div>;
  if (error) return (
    <div className="min-h-screen bg-sky-50 flex items-center justify-center p-6">
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 max-w-sm w-full text-center">
        <p className="text-red-700 font-semibold text-sm mb-3">{error}</p>
        <button onClick={() => window.location.reload()} className="text-xs bg-red-600 text-white px-4 py-2 rounded-xl font-bold hover:bg-red-500 transition-colors">再読み込み</button>
      </div>
    </div>
  );

  return (
    <AppShell title="SEO設定">
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">

        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
          <h2 className="font-bold text-sm text-gray-900 mb-1">Google に、お店の情報を伝えます</h2>
          <p className="text-xs text-gray-500 leading-relaxed">
            名前・住所・電話番号・営業時間を入れて公開すると、Google が読み取れる形（構造化データ）でページに入ります。
            検索の結果に、お店の情報が正しく出やすくなります。
          </p>
        </div>

        {/* 入っている項目 */}
        {(() => {
          const filled = checks.filter(c => c.ok).length;
          const missing = checks.filter(c => !c.ok).map(c => c.label);
          const isComplete = filled === checks.length;
          return (
            <div className={`flex items-center justify-between px-4 py-3 rounded-2xl border ${isComplete ? 'bg-green-50 border-green-200' : 'bg-amber-50 border-amber-200'}`}>
              <div className="flex items-center gap-3 flex-wrap">
                <span className={`text-xs font-bold ${isComplete ? 'text-green-700' : 'text-amber-800'}`}>
                  {isComplete ? `✓ ${filled}項目すべて入っています` : `${checks.length} 項目のうち ${filled} 項目が入っています`}
                </span>
                {missing.length > 0 && (
                  <span className="text-[11px] text-amber-800">まだの項目：{missing.join('・')}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {checks.map(c => (
                  <span
                    key={c.label}
                    title={c.ok ? undefined : c.tip}
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border cursor-default ${c.ok ? 'bg-green-50 text-green-700 border-green-200' : 'bg-amber-50 text-amber-800 border-amber-200 underline decoration-dotted'}`}
                  >
                    {c.ok ? <Check size={11} className="mr-1 inline" aria-hidden="true" /> : <AlertTriangle size={11} className="mr-1 inline" aria-hidden="true" />}{c.label}
                  </span>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Site picker */}
        {sites.length > 1 && (
          <select
            value={selectedSite?.id || ''}
            onChange={e => handleSiteChange(e.target.value)}
            className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-900 focus:outline-none focus:border-sky-500"
          >
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}

        {/* LARU SEO の様子。連携していない人には何も出ない（カード側で判定） */}
        <SeoStatusCard siteId={selectedSite?.id ?? null} />

        {needsRepublish && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <RefreshCw size={15} className="flex-shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold text-amber-800">変えた内容は、公開し直すと Google に伝わります。</span>
            </div>
            <button
              onClick={async () => { if (await handleSave()) await handleRepublish(); }}
              disabled={saving || republishing}
              className="flex-shrink-0 text-xs bg-amber-600 hover:bg-amber-500 text-white font-bold px-3 py-1.5 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title="保存して、サイトを公開し直します"
            >
              {republishing ? '公開しています...' : '保存して公開し直す'}
            </button>
          </div>
        )}

        {msg && (
          <div className={`text-xs font-semibold px-4 py-3 rounded-xl ${msgType === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>{msg}</div>
        )}

        {/* お店の情報 */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-4">
          <h2 className="font-bold text-sm text-gray-900">お店の情報</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="seo-type" className="text-xs font-semibold text-gray-600 mb-1.5 block">業種</label>
              <select id="seo-type" value={form.type} onChange={e => setField('type', e.target.value)} className={inputCls}>
                {!SCHEMA_TYPES.some(t => t.value === form.type) && <option value={form.type}>選んでください</option>}
                {SCHEMA_TYPE_GROUPS.map(g => (
                  <optgroup key={g.label} label={g.label}>
                    {g.types.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="seo-name" className="text-xs font-semibold text-gray-600 mb-1.5 block">お店・会社の名前</label>
              <input id="seo-name" type="text" value={form.name} onChange={e => setField('name', e.target.value)} className={inputCls} placeholder={selectedSite?.name || '例：鈴木カフェ'} />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="seo-description" className="text-xs font-semibold text-gray-600">紹介文</label>
              <span className={`text-[11px] font-semibold ${form.description.length > 160 ? 'text-red-600' : form.description.length >= 80 && form.description.length <= 120 ? 'text-green-700' : 'text-gray-500'}`}>
                {form.description.length} / 160 字
                {form.description.length > 160 && '（長すぎます）'}
                {form.description.length >= 80 && form.description.length <= 120 && ' ✓ ちょうどよい長さ'}
              </span>
            </div>
            <textarea id="seo-description" value={form.description} maxLength={160} onChange={e => setField('description', e.target.value)} className={inputCls + ' h-24 resize-none'} placeholder="例：国立駅から歩いて 3 分の、予約制のヘアサロンです。" />
            <p className="text-[11px] text-gray-500 mt-1">80〜120 字くらいが、検索の結果に収まりやすい長さです。空のときは、サイトの文章から自動で作ります。</p>
            {(form.name || form.description) && (
              <div className="mt-2 space-y-3">
                <div className="bg-white border border-gray-200 rounded-xl p-4">
                  <p className="text-[11px] font-semibold text-gray-500 mb-2">Google の検索の結果（めやす）</p>
                  <div className="text-[13px] text-[#1a0dab] font-medium leading-snug truncate">
                    {form.name || selectedSite?.name || 'サイト名'}
                  </div>
                  <div className="text-[11px] text-[#006621] truncate mt-0.5">
                    {selectedSite?.slug ? `https://laruvisona.jp/hp/${selectedSite.slug}` : 'https://laruvisona.jp/hp/...'}
                  </div>
                  <div className="text-[12px] text-[#545454] mt-1 leading-snug line-clamp-2">
                    {form.description
                      ? form.description.slice(0, 160)
                      : <span className="text-gray-500">紹介文を入れると、ここに出ます</span>}
                  </div>
                </div>

                {/* リンクを送ったときに出る写真 */}
                <div>
                  <p className="text-xs font-semibold text-gray-600 mb-1.5">リンクを送ったときに出る写真</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <label className={`text-xs font-bold px-3 py-2 rounded-lg border border-sky-200 text-sky-700 hover:bg-sky-50 cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
                      {uploading ? '置いています...' : form.ogImage ? '写真を替える' : '写真を選ぶ'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="sr-only" disabled={uploading}
                        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void uploadImage(f); }} />
                    </label>
                    {form.ogImage && !uploading && <button type="button" onClick={() => setField('ogImage', '')} className="text-xs text-red-600 px-2 py-2 hover:underline">外す</button>}
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1">横長（1200×630 くらい）の写真が合います。空のときは、店名の入った画像を自動で作ります。</p>
                </div>

                {/* サイトのアイコン */}
                <div>
                  <p className="text-xs font-semibold text-gray-600 mb-1.5">サイトのアイコン</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    {form.icon && <img src={form.icon} alt="" className="h-10 w-10 rounded-lg border border-gray-200 object-cover" />}
                    <label className={`text-xs font-bold px-3 py-2 rounded-lg border border-sky-200 text-sky-700 hover:bg-sky-50 cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
                      {uploading ? '置いています...' : form.icon ? '画像を替える' : '画像を選ぶ'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="sr-only" disabled={uploading}
                        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void uploadImage(f, 'icon'); }} />
                    </label>
                    {form.icon && !uploading && <button type="button" onClick={() => setField('icon', '')} className="text-xs text-red-600 px-2 py-2 hover:underline">外す</button>}
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1">ブラウザのタブや、検索の結果に出る小さな絵です。正方形に切って使います。空のときは、店名の最初の文字で自動で作ります。</p>
                </div>

                {/* X・LINE での見え方 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Twitter card */}
                  <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                    <p className="text-[10px] font-semibold text-gray-400 px-3 pt-3 mb-2 ">X での見え方</p>
                    {form.ogImage && <img src={form.ogImage} alt="OGP" className="w-full h-28 object-cover" />}
                    {!form.ogImage && <div className="w-full h-28 bg-gray-100 flex items-center justify-center text-xs text-gray-500">自動で作ります</div>}
                    <div className="px-3 py-2.5">
                      <div className="text-[11px] font-bold text-gray-900 truncate">{form.name || selectedSite?.name || 'サイト名'}</div>
                      <div className="text-[10px] text-gray-500 mt-0.5 line-clamp-2">{form.description.slice(0, 100) || '紹介文'}</div>
                      <div className="text-[10px] text-gray-400 mt-1 truncate">laruvisona.jp</div>
                    </div>
                  </div>
                  {/* LINE share card */}
                  <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
                    <p className="text-[10px] font-semibold text-gray-400 px-3 pt-3 mb-2 ">LINE での見え方</p>
                    <div className="flex gap-2 px-3 pb-3">
                      {form.ogImage
                        ? <img src={form.ogImage} alt="OGP" className="w-16 h-16 object-cover rounded-lg flex-shrink-0" />
                        : <div className="w-16 h-16 bg-gray-100 rounded-lg flex-shrink-0 flex items-center justify-center text-[10px] text-gray-500">自動</div>}
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-gray-900 line-clamp-2">{form.name || selectedSite?.name || 'サイト名'}</div>
                        <div className="text-[10px] text-gray-500 mt-0.5 line-clamp-2">{form.description.slice(0, 80) || '紹介文'}</div>
                        <div className="text-[9px] text-green-600 font-bold mt-1">laruvisona.jp</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 mb-1.5 block">電話番号</label>
              <input type="tel" value={form.phone} onChange={e => setField('phone', e.target.value)} className={inputCls} placeholder="03-1234-5678" />
            </div>
            <div>
              <label htmlFor="seo-price" className="text-xs font-semibold text-gray-600 mb-1.5 block">価格帯（任意）</label>
              <select id="seo-price" value={form.priceRange} onChange={e => setField('priceRange', e.target.value)} className={inputCls}>
                {PRICE_RANGES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </div>
          </div>
        </section>

        {/* 住所 */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-4">
          <h2 className="font-bold text-sm text-gray-900">住所</h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 mb-1.5 block">郵便番号</label>
              <input type="text" value={form.postalCode} onChange={e => setField('postalCode', e.target.value)} className={inputCls} placeholder="123-4567" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-gray-600 mb-1.5 block">都道府県・市区町村</label>
              <input type="text" value={form.city} onChange={e => setField('city', e.target.value)} className={inputCls} placeholder="東京都渋谷区" />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-gray-600 mb-1.5 block">番地・建物の名前</label>
            <input type="text" value={form.address} onChange={e => setField('address', e.target.value)} className={inputCls} placeholder="神南1-2-3 ○○ビル 4F" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-gray-600 mb-1.5 block">緯度（任意）</label>
              <input type="text" value={form.latitude} onChange={e => setField('latitude', e.target.value)} className={inputCls} placeholder="35.658100" />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-600 mb-1.5 block">経度（任意）</label>
              <input type="text" value={form.longitude} onChange={e => setField('longitude', e.target.value)} className={inputCls} placeholder="139.701600" />
            </div>
          </div>
          <p className="text-[10px] text-gray-400">緯度・経度は、空のままで大丈夫です。入れるときは、Google マップでお店を右クリックすると出る 2 つの数字を入れます</p>
        </section>

        {/* 営業時間 */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-4">
          <h2 className="font-bold text-sm text-gray-900">営業時間</h2>
          <p className="text-[11px] text-gray-500 -mt-2">曜日ごとに時間が違うときは、分けて足します。昼に閉めるお店は、午前と午後を分けて足します。</p>
          {oddHours.length > 0 && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">いま入っている「{oddHours.join('」「')}」は、曜日と時刻に分けられませんでした。下で入れ直してください（保存すると、置き換わります）。</p>
          )}
          <div className="space-y-3">
            {hours.map((h, i) => (
              <div key={i} role="group" aria-label={`営業時間 ${i + 1}`} className="border border-gray-200 rounded-xl p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {DAY_CODES.map(d => {
                    const on = h.days.includes(d);
                    return (
                      <button key={d} type="button" aria-pressed={on} aria-label={`${DAY_JA[d]}曜日`}
                        onClick={() => setHour(i, { days: DAY_CODES.filter(x => (x === d ? !on : h.days.includes(x))) })}
                        className={`w-9 h-9 rounded-lg text-xs font-bold border transition-colors ${on ? 'bg-sky-700 text-white border-sky-700' : 'bg-white text-gray-600 border-gray-200 hover:border-sky-300'}`}>
                        {DAY_JA[d]}
                      </button>
                    );
                  })}
                  <button type="button" onClick={() => setHours(list => list.filter((_, j) => j !== i))} aria-label={`営業時間 ${i + 1} を消す`} className="ml-auto text-xs text-red-600 px-2 py-2 hover:underline">消す</button>
                </div>
                <div className="flex items-center gap-2 text-sm text-gray-600">
                  <input type="time" aria-label="開く時刻" value={h.opens} onChange={e => setHour(i, { opens: e.target.value })} className={inputCls + ' max-w-[9rem]'} />
                  <span>〜</span>
                  <input type="time" aria-label="閉まる時刻" value={h.closes} onChange={e => setHour(i, { closes: e.target.value })} className={inputCls + ' max-w-[9rem]'} />
                  {h.opens && h.closes && h.closes < h.opens && <span className="text-xs text-gray-500">（次の日）</span>}
                </div>
              </div>
            ))}
          </div>
          {hours.length < 14 && (
            <button type="button" onClick={() => setHours(list => [...list, { ...EMPTY_ROW }])}
              className="text-xs text-sky-700 border border-dashed border-sky-200 hover:border-sky-400 px-3 py-2 rounded-xl w-full transition-colors">
              ＋ 営業時間を足す
            </button>
          )}
        </section>

        {/* SNS などのリンク */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-4">
          <h2 className="font-bold text-sm text-gray-900">SNS などのリンク</h2>
          <p className="text-xs text-gray-500">Instagram・X・Facebook・食べログなどの、お店のページです。同じお店だと、Google が見分けるのに使います。</p>
          {form.sameAs.map((url, i) => (
            <div key={i}>
              <input
                type="url"
                value={url}
                onChange={e => setSameAs(i, e.target.value)}
                className={inputCls}
                placeholder={['https://www.instagram.com/yourshop', 'https://www.facebook.com/yourshop', 'https://tabelog.com/...'][i] || 'https://...'}
              />
            </div>
          ))}
          {form.sameAs.length < 8 && <button
            type="button"
            onClick={() => setForm(f => ({ ...f, sameAs: [...f.sameAs, ''] }))}
            className="text-xs text-gray-400 hover:text-sky-600 border border-dashed border-gray-200 hover:border-sky-300 px-3 py-2 rounded-xl w-full transition-colors"
          >
            ＋ リンクを足す
          </button>}
        </section>

        {/* JSON-LD Preview */}
        <section className="bg-gray-900 rounded-2xl overflow-hidden">
          <button
            onClick={() => setPreview(p => !p)}
            className="w-full flex items-center justify-between px-5 py-3.5 text-left"
          >
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-green-400 bg-green-400/10 px-2 py-0.5 rounded-full">JSON-LD</span>
              <span className="text-xs font-semibold text-gray-200">Google に伝わる内容（くわしい人向け）</span>
            </div>
            <svg
              width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              className={`text-gray-400 transition-transform ${preview ? 'rotate-180' : ''}`}
            >
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </button>
          {preview && (
            <pre className="px-5 pb-5 text-[11px] text-green-300 font-mono overflow-x-auto leading-relaxed">
              {jsonLdPreview()}
            </pre>
          )}
        </section>

        {/* 検索に出すかどうか。ここにしか無い設定なので、目立つ所に置く。 */}
        {selectedSite && (() => {
          const noIndex = (selectedSite.settings_json as { noIndex?: boolean } | null)?.noIndex === true;
          return (
            <section className={`rounded-2xl border p-5 ${noIndex ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="min-w-0">
                  <p className="font-bold text-gray-900 text-sm">検索結果に出す</p>
                  <p className="text-xs text-gray-500 leading-relaxed mt-1">
                    {noIndex
                      ? 'いま、このサイトは検索結果に出ない設定です。公開していても、GoogleやYahoo!から見つけてもらえません。'
                      : 'Google・Yahoo!などの検索結果に出します。ふつうはこのままで結構です。'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleIndexable(noIndex)}
                  disabled={savingIndexable}
                  className={`flex-shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                    noIndex
                      ? 'bg-amber-600 hover:bg-amber-500 text-white'
                      : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  {savingIndexable ? '保存中…' : noIndex ? '検索に出す' : '検索に出さない'}
                </button>
              </div>
              {noIndex && selectedSite.published && (
                <p className="mt-3 text-xs font-bold text-amber-800">
                  このサイトは公開中ですが、検索には出ません。集客のために使うなら「検索に出す」を押してください。
                </p>
              )}
            </section>
          );
        })()}

        {/* Google Search Console の確認コード */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 space-y-3">
          <h2 className="font-bold text-sm text-gray-900">Google Search Console の確認コード（任意）</h2>
          <p className="text-xs text-gray-500">検索に出た回数や、検索された言葉を見るときに使います。Search Console の「URL プレフィックス」にこのサイトの URL を入れ、「HTML タグ」に出てきたタグを、そのまま貼り付けて保存します。</p>
          <div className="flex gap-2">
            <input type="text" aria-label="確認コード" value={verify} onChange={e => setVerify(e.target.value)} className={inputCls} placeholder='<meta name="google-site-verification" content="…" />' />
            <button type="button" onClick={handleVerify} disabled={savingVerify || !selectedSite} className="flex-shrink-0 text-xs font-bold px-4 rounded-xl border border-sky-200 text-sky-700 hover:bg-sky-50 disabled:opacity-50">
              {savingVerify ? '保存しています...' : '保存する'}
            </button>
          </div>
        </section>

        {/* 保存・公開 */}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || republishing || uploading || !selectedSite}
            className="flex-1 bg-white border border-gray-200 hover:border-sky-400 hover:bg-sky-50 text-gray-700 font-bold py-3.5 rounded-2xl text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? '保存しています...' : '保存する'}
          </button>
          <button
            type="button"
            onClick={async () => { if (await handleSave()) await handleRepublish(); }}
            disabled={saving || republishing || uploading || !selectedSite}
            className="flex-[1.35] whitespace-nowrap bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-3.5 rounded-2xl text-sm transition-colors"
          >
            {republishing ? '公開しています...' : selectedSite?.published ? '保存して公開し直す' : '保存して公開する'}
          </button>
        </div>

        <p className="text-[11px] text-gray-500 text-center">
          公開すると、入れた内容がページに入ります。検索の結果に出るまで、数日かかることがあります。
        </p>
        {selectedSite?.slug && (
          <a
            href={`https://www.google.com/search?q=${encodeURIComponent(`site:${selectedSite.custom_domain || `laruvisona.jp/hp/${selectedSite.slug}`}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 text-[11px] text-gray-500 hover:text-sky-600 transition-colors"
          >
            <Search size={13} aria-hidden="true" />このサイトが Google に出ているかを見る →
          </a>
        )}

      </div>
    
    </AppShell>
  );
}
