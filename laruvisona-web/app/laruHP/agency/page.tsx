'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LARU_ACCOUNT_URL } from '@/lib/hp-account/web-client';
import AppShell from '@/components/laruhp/AppShell';

/*
  エージェンシー管理（代理店）。2026-12-17：中身はサーバーの /api/agency から読む（今の形も LARU アカウントの形も同じ画面）。
  ・LARU アカウントの形では、ブランド・管理画面の独自ドメインは会社ごと（会社の admin が変える）。クライアントの情報は admin と member
  ・LARUbot（チャット）：今の形はサイトごとにクライアントのアカウントを作れる。LARU アカウントの形では、チャットは会社ごとの契約なので、
    クライアント専用のチャットは、LARU アカウントでクライアントの会社を作って使う（その案内を出す）
*/
type LarubotPlan = 'lite' | 'starter' | 'pro' | 'laru-cloud';

const LARUBOT_PLANS: { id: LarubotPlan; label: string; desc: string; color: string }[] = [
  { id: 'lite',       label: 'Lite + SEO', desc: 'LARUbot Lite と LARU SEO（エージェンシープランに含まれます）', color: 'text-gray-600 bg-gray-100 border-gray-300' },
  // エージェンシー契約に含まれるのは Lite + LARU SEO だけ（lib/laru-entitlement.ts）。通常版の各プランは別契約。
];

/** /api/agency の答え（app/api/agency/route.ts） */
interface Site {
  id: string;
  name: string;
  slug: string | null;
  published: boolean;
  view_count: number;
  updated_at: string;
  created_at: string;
  custom_domain: string | null;
  client: { name: string; email: string; phone: string; note: string };
  larubot: { on: boolean; plan: string | null; public_id: string | null };
  contacts: { total: number; unread: number };
}
interface Brand { brand_name: string | null; logo_url: string | null; accent: string | null; builder_logo_url: string | null; admin_domain: string | null }
interface AgencyData {
  allowed: true; mode: 'supabase' | 'larubot'; canEdit: boolean; canEditClients: boolean;
  brand: Brand; brandReady: boolean; domainAvailable: boolean; cnameTarget: string; sites: Site[];
}

type SortKey = 'updated' | 'name' | 'views' | 'contacts';

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'たった今';
  if (mins < 60) return `${mins}分前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}日前`;
  return new Date(dateStr).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' });
}

const errorOf = async (res: Response, fallback: string) => {
  const d = await res.json().catch(() => ({})) as { error?: string };
  return typeof d.error === 'string' && d.error ? d.error : fallback;
};

export default function AgencyPage() {
  const router = useRouter();
  const [data, setData] = useState<AgencyData | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [planBlocked, setPlanBlocked] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [filterPublished, setFilterPublished] = useState<'all' | 'published' | 'draft'>('all');
  const [selected, setSelected] = useState<Site | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState({ clientName: '', clientEmail: '', clientPhone: '', clientNote: '' });
  const [saving, setSaving] = useState(false);
  const [clientError, setClientError] = useState('');
  const [larubotTarget, setLarubotTarget] = useState<Site | null>(null);
  const [larubotPlan, setLarubotPlan] = useState<LarubotPlan>('lite');
  const [larubotClientEmail, setLarubotClientEmail] = useState('');
  const [larubotLoading, setLarubotLoading] = useState(false);
  const [larubotError, setLarubotError] = useState('');
  const [copiedEmbedId, setCopiedEmbedId] = useState<string | null>(null);
  const [refStats, setRefStats] = useState<{
    referralCode: string; referralUrl: string;
    total: number; active: number; totalCommissionMonthly: number;
    referrals: { id: string; plan: string; status: string; joinedAt: string; commission: number }[];
  } | null>(null);
  const [refCopied, setRefCopied] = useState(false);
  const [brand, setBrand] = useState({ name: '', logo: '', accent: '#0369a1' });
  const [brandSaving, setBrandSaving] = useState(false);
  const [brandError, setBrandError] = useState('');
  const [brandSaved, setBrandSaved] = useState(false);
  const [adminDomain, setAdminDomain] = useState('');
  const [domainSaving, setDomainSaving] = useState(false);
  const [domainMsg, setDomainMsg] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const res = await fetch('/api/agency', { cache: 'no-store' });
      if (res.status === 401) { router.replace('/laruHP/auth/login?redirectTo=/laruHP/agency'); return; }
      if (!res.ok) { setLoadError(await errorOf(res, '読み込めませんでした。時間をおいてもう一度お試しください')); return; }
      const d = await res.json() as AgencyData | { allowed: false };
      if (!d.allowed) { setPlanBlocked(true); return; }
      setData(d);
      setSites(d.sites);
      setBrand({ name: d.brand.brand_name || '', logo: d.brand.logo_url || '', accent: d.brand.accent || '#0369a1' });
      setAdminDomain(d.brand.admin_domain || '');
      // 紹介プログラム（人ごと）
      fetch('/api/referral/stats').then(r => r.json()).then(s => { if (!s.error) setRefStats(s); }).catch(() => {});
    } catch {
      setLoadError('読み込めませんでした。時間をおいてもう一度お試しください');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => { load(); }, [load]);

  const saveDomain = async () => {
    setDomainSaving(true); setDomainMsg('');
    try {
      const res = await fetch('/api/agency/admin-domain', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: adminDomain.trim() || null }) });
      const d = await res.json().catch(() => ({})) as { error?: string; renderStatus?: string | null };
      if (res.ok) setDomainMsg(adminDomain.trim() ? `保存しました${d.renderStatus ? `（Render: ${d.renderStatus}）` : ''}。DNS に CNAME を設定してください。` : '外しました');
      else setDomainMsg(d.error || '保存に失敗しました');
    } catch { setDomainMsg('通信エラー'); }
    setDomainSaving(false);
  };

  const saveBrand = async () => {
    setBrandSaving(true);
    setBrandError('');
    try {
      const res = await fetch('/api/agency', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand_name: brand.name, logo_url: brand.logo, accent: brand.accent }),
      });
      if (!res.ok) { setBrandError(await errorOf(res, '保存できませんでした。もう一度お試しください。')); return; }
      setBrandSaved(true);
      setTimeout(() => setBrandSaved(false), 2500);
      // 管理画面の枠（ロゴ・屋号・色）にも、すぐ出す
      window.dispatchEvent(new Event('laru-brand-changed'));
    } catch {
      setBrandError('保存できませんでした。もう一度お試しください。');
    } finally {
      setBrandSaving(false);
    }
  };

  const saveClientInfo = async () => {
    if (!selected) return;
    setSaving(true);
    setClientError('');
    try {
      const res = await fetch(`/api/agency/clients/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editForm),
      });
      if (!res.ok) { setClientError(await errorOf(res, '顧客情報を保存できませんでした。もう一度お試しください。')); return; }
      const d = await res.json() as { client: Site['client'] };
      setSites(prev => prev.map(s => s.id === selected.id ? { ...s, client: d.client } : s));
      setSelected(s => s ? { ...s, client: d.client } : s);
      setEditMode(false);
    } catch {
      setClientError('顧客情報を保存できませんでした。もう一度お試しください。');
    } finally {
      setSaving(false);
    }
  };

  const setupLarubot = async () => {
    if (!larubotTarget) return;
    setLarubotLoading(true);
    setLarubotError('');
    try {
      const res = await fetch('/api/larubot/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site_id: larubotTarget.id, plan: larubotPlan, client_email: larubotClientEmail.trim() || undefined }),
      });
      const d = await res.json();
      if (!res.ok) { setLarubotError(d.error || 'エラーが発生しました'); return; }
      setSites(prev => prev.map(s => s.id === larubotTarget.id ? { ...s, larubot: { ...s.larubot, on: true, plan: larubotPlan } } : s));
      setLarubotTarget(null);
    } catch {
      setLarubotError('接続エラーが発生しました');
    } finally {
      setLarubotLoading(false);
    }
  };

  const laru = data?.mode === 'larubot';
  const sorted = [...sites]
    .filter(s => filterPublished === 'all' ? true : filterPublished === 'published' ? s.published : !s.published)
    .sort((a, b) => {
      if (sortKey === 'updated') return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      if (sortKey === 'name') return (a.client.name || a.name).localeCompare(b.client.name || b.name, 'ja');
      if (sortKey === 'views') return b.view_count - a.view_count;
      if (sortKey === 'contacts') return b.contacts.total - a.contacts.total;
      return 0;
    });

  const totalViews = sites.reduce((acc, s) => acc + (s.view_count || 0), 0);
  const totalContacts = sites.reduce((acc, s) => acc + s.contacts.total, 0);
  const publishedCount = sites.filter(s => s.published).length;

  if (planBlocked) {
    return (
      <div className="min-h-screen bg-transparent text-gray-900 flex items-center justify-center px-6">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-bold mb-3">エージェンシー管理は、エージェンシープランの機能です</h1>
          <p className="text-gray-500 text-sm mb-6">
            複数のクライアントサイトを1つのアカウントでまとめて管理する画面です。いまのご契約では開けません。
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link href="/laruHP/plans#agency" className="bg-sky-600 text-white font-bold px-5 py-2.5 rounded-xl text-sm">プランを見る</Link>
            <Link href="/laruHP/dashboard" className="border border-gray-300 text-gray-600 px-5 py-2.5 rounded-xl text-sm">ダッシュボードへ戻る</Link>
          </div>
        </div>
      </div>
    );
  }

  const canEdit = data?.canEdit ?? false;
  const brandLocked = !canEdit || data?.brandReady === false;

  return (
    <AppShell
      title="エージェンシー管理"
      lead="預かっているお客様のサイトを、まとめて見ます。"
      actions={canEdit ? (
        <Link href="/laruHP/studio"
          className="text-sm px-3 sm:px-4 py-2 bg-sky-600 text-white hover:bg-sky-500 rounded-lg font-bold transition-all whitespace-nowrap">
          {/* スマホの幅では短く（見出しが切れないように） */}
          + <span className="hidden sm:inline">新規クライアントサイト</span><span className="sm:hidden">新規</span>
        </Link>
      ) : undefined}
    >
      {brandError && (
        <div role="alert" className="fixed bottom-4 right-4 left-4 sm:left-auto z-[200] max-w-sm rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-sm shadow-lg">
          {brandError}
          <button onClick={() => setBrandError('')} className="ml-3 underline opacity-70">閉じる</button>
        </div>
      )}

      <div className="max-w-screen-xl mx-auto px-4 py-6" data-testid="agency-page">
        {loadError && (
          <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-sm flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button onClick={() => { setLoading(true); load(); }} className="text-xs font-bold underline">もう一度読む</button>
          </div>
        )}

        {/* ホワイトラベル ブランド設定 */}
        {data && (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 mb-6">
            <h2 className="text-sm font-bold text-gray-900 mb-1">ブランド設定（ホワイトラベル）</h2>
            <p className="text-[11px] text-gray-500 mb-4">
              管理画面のロゴ・屋号・アクセント色を、あなたのブランドに差し替えます（エージェンシープラン）。
              {laru ? '会社ごとの設定です。変えられるのは会社の管理者です。' : ''}
            </p>
            {data.brandReady === false && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">ブランドと管理画面のドメインの保存を準備しています。少し時間をおいてから、もう一度開いてください。</p>
            )}
            <div className="grid sm:grid-cols-3 gap-3">
              <label className="block">
                <span className="text-gray-500 text-[11px] block mb-1">屋号・ブランド名</span>
                <input type="text" value={brand.name} maxLength={80} disabled={brandLocked} onChange={e => setBrand(b => ({ ...b, name: e.target.value }))}
                  placeholder="例：〇〇制作所" className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm disabled:opacity-60" />
              </label>
              <label className="block">
                <span className="text-gray-500 text-[11px] block mb-1">ロゴ画像URL（任意・https）</span>
                <input type="url" value={brand.logo} disabled={brandLocked} onChange={e => setBrand(b => ({ ...b, logo: e.target.value }))}
                  placeholder="https://.../logo.png" className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm disabled:opacity-60" />
              </label>
              <label className="block">
                <span className="text-gray-500 text-[11px] block mb-1">アクセント色</span>
                <input type="color" value={brand.accent} disabled={brandLocked} onChange={e => setBrand(b => ({ ...b, accent: e.target.value }))}
                  className="w-full h-9 rounded-lg cursor-pointer bg-transparent border border-gray-300 disabled:opacity-60" />
              </label>
            </div>
            {canEdit && (
              <div className="flex items-center gap-3 mt-4 flex-wrap">
                <button onClick={saveBrand} disabled={brandSaving || brandLocked}
                  className="text-sm px-5 py-2 rounded-lg font-bold text-white bg-sky-700 disabled:opacity-50" style={{ background: brand.accent || '#0369a1' }}>
                  {brandSaving ? '保存中...' : 'ブランドを保存'}
                </button>
                {brandSaved && <span className="text-emerald-600 text-xs">✓ 保存しました</span>}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {brand.logo && <img src={brand.logo} alt="" className="h-7 w-auto ml-auto" />}
              </div>
            )}

            {/* 管理画面の独自ドメイン */}
            <div className="mt-5 pt-4 border-t border-gray-200">
              <span className="text-gray-500 text-[11px] block mb-1">管理画面の独自ドメイン（例: admin.あなたの屋号.com）</span>
              <div className="flex gap-2">
                <input type="text" value={adminDomain} disabled={brandLocked || !data.domainAvailable} onChange={e => setAdminDomain(e.target.value)}
                  placeholder="admin.example.com" className="flex-1 min-w-0 bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm disabled:opacity-60" />
                {canEdit && (
                  <button onClick={saveDomain} disabled={domainSaving || brandLocked || !data.domainAvailable} className="text-sm px-4 py-2 rounded-lg font-bold bg-gray-100 hover:bg-gray-200 text-gray-900 disabled:opacity-50 whitespace-nowrap">{domainSaving ? '保存中...' : '保存'}</button>
                )}
              </div>
              {domainMsg && <p className="text-[11px] text-gray-600 mt-2">{domainMsg}</p>}
              {!data.domainAvailable && <p className="text-[11px] text-gray-500 mt-2">いまは独自ドメインをつなげません。時間をおいてから、もう一度お試しください。</p>}
              <p className="text-[11px] text-gray-500 mt-2 leading-relaxed">
                {data.cnameTarget && (<>保存後、ドメインのDNSに <span className="text-gray-600 break-all">CNAME → {data.cnameTarget}</span> を設定してください。<br /></>)}
                {laru
                  ? 'このドメインで開いた管理画面は、LARU アカウントでログインします（ログインの画面は LARU のものです）。入ったあとは、この会社のサイトだけを扱えます。'
                  : '確認: Googleログインやメール内リンクは主ドメイン（laruvisona.jp）に飛ぶ仕様です。完全な隠蔽が必要な場合はメール＋パスワードのみでの運用を推奨します。'}
              </p>
            </div>
          </div>
        )}

        {/* Summary stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            { label: 'クライアント数', value: sites.length },
            { label: '公開中', value: publishedCount },
            { label: '総PV', value: totalViews.toLocaleString() },
            { label: '総問い合わせ', value: totalContacts },
          ].map(stat => (
            <div key={stat.label} className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="text-gray-500 text-xs mb-1">{stat.label}</div>
              <div className="text-2xl font-bold text-gray-900">{stat.value}</div>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          <div className="flex gap-1 bg-gray-50 border border-gray-200 rounded-lg p-1">
            {(['all', 'published', 'draft'] as const).map(f => (
              <button key={f} onClick={() => setFilterPublished(f)}
                className={`text-xs px-3 py-1 rounded-md transition-all ${filterPublished === f ? 'bg-gray-200 text-gray-900' : 'text-gray-500 hover:text-gray-900'}`}>
                {f === 'all' ? 'すべて' : f === 'published' ? '公開中' : '下書き'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-gray-500 text-xs">並び替え:</span>
            <select value={sortKey} onChange={e => setSortKey(e.target.value as SortKey)}
              aria-label="並び替え方法を選択"
              className="bg-gray-100 border border-gray-300 rounded-lg px-2.5 py-1 text-xs text-gray-900 outline-none">
              <option value="updated">最終更新</option>
              <option value="name">クライアント名</option>
              <option value="views">PV数</option>
              <option value="contacts">問い合わせ数</option>
            </select>
          </div>
          <span className="text-gray-400 text-xs ml-auto">{sorted.length} サイト</span>
        </div>

        {loading ? (
          <div className="text-center text-gray-500 py-24">読み込み中...</div>
        ) : sorted.length === 0 ? (
          <div className="text-center text-gray-500 py-16 text-sm">
            {sites.length === 0 ? 'まだクライアントのサイトがありません。「新規クライアントサイト」から作れます。' : '条件に合うサイトがありません。'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {sorted.map(site => {
              const unread = site.contacts.unread;
              const clientName = site.client.name;
              return (
                <div key={site.id} data-testid="agency-site" className="bg-white border border-gray-200 rounded-2xl overflow-hidden hover:border-gray-300 transition-all group">
                  {/* Card header */}
                  <div className="px-5 pt-5 pb-4">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="min-w-0">
                        {clientName && (
                          <div className="text-gray-500 text-xs mb-0.5 truncate">{clientName}</div>
                        )}
                        <div className="font-bold text-gray-900 break-words">{site.name}</div>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-1 rounded-full flex-shrink-0 ${site.published ? 'bg-green-50 text-emerald-600 border border-emerald-200' : 'bg-gray-50 text-gray-500 border border-gray-200'}`}>
                        {site.published ? '公開中' : '下書き'}
                      </span>
                    </div>

                    {/* Stats row */}
                    <div className="flex items-center gap-x-4 gap-y-1 text-xs text-gray-500 flex-wrap">
                      <span>表示 {(site.view_count || 0).toLocaleString()} PV</span>
                      <span className={unread > 0 ? 'text-sky-600 font-semibold' : ''}>
                        問合 {site.contacts.total}{unread > 0 ? ` (未読${unread})` : ''}
                      </span>
                      {site.larubot.on && (
                        <span className="text-indigo-600 font-medium">
                          LARUbot {site.larubot.plan ? `(${LARUBOT_PLANS.find(p => p.id === site.larubot.plan)?.label ?? site.larubot.plan})` : ''}
                        </span>
                      )}
                      {site.larubot.public_id && (
                        <button
                          onClick={() => {
                            const code = `<script src="https://larubot.tokyo/static/embed.js" data-public-id="${site.larubot.public_id}" defer><\/script>`;
                            navigator.clipboard.writeText(code);
                            setCopiedEmbedId(site.id);
                            setTimeout(() => setCopiedEmbedId(null), 2000);
                          }}
                          className="text-emerald-600 hover:text-emerald-700 text-[10px] underline underline-offset-2 transition-colors"
                        >
                          {copiedEmbedId === site.id ? '✓ コピー済み' : '埋め込みコードをコピー'}
                        </button>
                      )}
                    </div>

                    <div className="text-gray-400 text-[11px] mt-1.5">更新 {timeAgo(site.updated_at)}</div>
                  </div>

                  {/* Actions */}
                  <div className="border-t border-gray-100 px-5 py-3 flex items-center gap-2 flex-wrap">
                    <Link href={`/laruHP/studio?siteId=${site.id}`}
                      className="text-xs px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg transition-all flex items-center gap-1">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                      編集
                    </Link>
                    {site.published && site.slug && (
                      <a href={site.custom_domain ? `https://${site.custom_domain}` : `/hp/${site.slug}`} target="_blank" rel="noopener noreferrer"
                        className="text-xs px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg transition-all flex items-center gap-1">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15,3 21,3 21,9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                        閲覧
                      </a>
                    )}
                    <Link href={`/laruHP/contacts?site=${site.id}`}
                      className="relative text-xs px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg transition-all flex items-center gap-1">
                      問い合わせ
                      {unread > 0 && (
                        <span className="bg-sky-500 text-white text-[9px] font-bold w-4 h-4 rounded-full flex items-center justify-center">{unread}</span>
                      )}
                    </Link>
                    <button
                      onClick={() => { setLarubotTarget(site); setLarubotPlan((site.larubot.plan as LarubotPlan) ?? 'lite'); setLarubotClientEmail(site.client.email); setLarubotError(''); }}
                      className={`text-xs px-3 py-1.5 rounded-lg transition-all flex items-center gap-1 ${site.larubot.on ? 'bg-indigo-50 text-indigo-700 border border-indigo-700 hover:bg-indigo-50' : 'bg-gray-100 hover:bg-gray-200 text-gray-500 hover:text-gray-900'}`}>
                      {site.larubot.on ? 'LARUbot変更' : 'LARUbot設定'}
                    </button>
                    <button onClick={() => { setSelected(site); setEditForm({ clientName: site.client.name, clientEmail: site.client.email, clientPhone: site.client.phone, clientNote: site.client.note }); setEditMode(false); setClientError(''); }}
                      className="text-xs px-3 py-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-all ml-auto">
                      詳細 →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* LARUbot：LARU アカウントの形では、チャットは会社ごとの契約（クライアントの会社を作って使う） */}
      {larubotTarget && laru && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setLarubotTarget(null)}>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={e => e.stopPropagation()} data-testid="agency-larubot-laru">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-gray-900">LARUbot（チャット）</h2>
              <button onClick={() => setLarubotTarget(null)} aria-label="閉じる" className="text-gray-500 hover:text-gray-900 text-xl">×</button>
            </div>
            <p className="text-gray-600 text-sm leading-relaxed mb-3">
              LARU アカウントでは、チャット（LARUbot）は会社ごとの契約です。この会社のチャットは、LARU アプリの「チャット」から設定します（エージェンシープランには LARUbot Lite が含まれます）。
            </p>
            <p className="text-gray-600 text-sm leading-relaxed mb-5">
              {larubotTarget.client.name || larubotTarget.name} 専用のチャットを置くときは、LARU アカウントの画面でクライアントの会社を作り、その会社で LARUbot を契約してください。
            </p>
            <div className="flex gap-2">
              <a href={LARU_ACCOUNT_URL} target="_blank" rel="noopener noreferrer"
                className="flex-1 text-center bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-2.5 rounded-xl text-sm transition-all">
                LARU アカウントの画面へ
              </a>
              <button onClick={() => setLarubotTarget(null)}
                className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LARUbot plan modal（今の形） */}
      {larubotTarget && !laru && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setLarubotTarget(null)}>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-bold text-gray-900">LARUbot プラン設定</h2>
              <button onClick={() => setLarubotTarget(null)} aria-label="LARUbotプラン設定を閉じる" className="text-gray-500 hover:text-gray-900 text-xl">×</button>
            </div>
            <p className="text-gray-500 text-xs mb-5">
              {larubotTarget.client.name || larubotTarget.name} に適用するLARUbotのプランを選択してください。
            </p>
            <div className="space-y-2 mb-5">
              {LARUBOT_PLANS.map(p => (
                <button
                  key={p.id}
                  onClick={() => setLarubotPlan(p.id)}
                  aria-pressed={larubotPlan === p.id}
                  aria-label={`${p.label}: ${p.desc}`}
                  className={`w-full flex items-center gap-3 border rounded-xl px-4 py-3 transition-all text-left ${larubotPlan === p.id ? p.color + ' border-opacity-100' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'}`}
                >
                  <div className={`w-4 h-4 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${larubotPlan === p.id ? 'border-current' : 'border-gray-300'}`}>
                    {larubotPlan === p.id && <div className="w-2 h-2 rounded-full bg-current" />}
                  </div>
                  <div>
                    <div className="font-semibold text-sm text-gray-900">{p.label}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{p.desc}</div>
                  </div>
                </button>
              ))}
            </div>
            <div className="mb-4">
              <label className="text-gray-500 text-xs block mb-1.5">クライアントのメールアドレス <span className="text-gray-500">（ログイン招待メールを送信）</span></label>
              <input
                type="email"
                value={larubotClientEmail}
                onChange={e => setLarubotClientEmail(e.target.value)}
                placeholder="client@example.com"
                className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none focus:border-indigo-500 transition-colors placeholder-gray-400"
              />
              <p className="text-gray-500 text-[11px] mt-1">入力するとクライアントにパスワード設定メールが届きます</p>
            </div>
            {larubotError && <p className="text-red-600 text-xs mb-3">{larubotError}</p>}
            <div className="flex gap-2">
              <button
                onClick={setupLarubot}
                disabled={larubotLoading}
                className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-2.5 rounded-xl text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {larubotLoading ? '設定中...' : '設定する'}
              </button>
              <button onClick={() => setLarubotTarget(null)}
                className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">
                キャンセル
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail / edit modal */}
      {selected && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setSelected(null)}>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} data-testid="agency-detail">
            <div className="flex items-center justify-between mb-4 gap-3">
              <div className="min-w-0">
                {selected.client.name && <div className="text-gray-500 text-xs truncate">{selected.client.name}</div>}
                <h2 className="font-bold text-gray-900 text-lg break-words">{selected.name}</h2>
              </div>
              <button onClick={() => setSelected(null)} aria-label="サイト詳細を閉じる" className="text-gray-500 hover:text-gray-900 text-xl">×</button>
            </div>

            {editMode ? (
              <div className="space-y-3 mb-4">
                <div>
                  <label className="text-gray-500 text-xs block mb-1">クライアント名</label>
                  <input type="text" value={editForm.clientName} maxLength={100} onChange={e => setEditForm(f => ({ ...f, clientName: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none"
                    placeholder="例：山田商店" />
                </div>
                <div>
                  <label className="text-gray-500 text-xs block mb-1">クライアントメール</label>
                  <input type="email" value={editForm.clientEmail} maxLength={254} onChange={e => setEditForm(f => ({ ...f, clientEmail: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none"
                    placeholder="client@example.com" />
                </div>
                <div>
                  <label className="text-gray-500 text-xs block mb-1">電話番号</label>
                  <input type="tel" value={editForm.clientPhone} maxLength={40} onChange={e => setEditForm(f => ({ ...f, clientPhone: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none"
                    placeholder="090-0000-0000" />
                </div>
                <div>
                  <label className="text-gray-500 text-xs block mb-1">メモ</label>
                  <textarea value={editForm.clientNote} maxLength={2000} onChange={e => setEditForm(f => ({ ...f, clientNote: e.target.value }))}
                    rows={3}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none resize-none"
                    placeholder="契約内容、特記事項など" />
                </div>
                {clientError && <p role="alert" className="text-red-600 text-xs">{clientError}</p>}
                <div className="flex gap-2">
                  <button onClick={saveClientInfo} disabled={saving}
                    className="flex-1 bg-sky-600 hover:bg-sky-500 text-white font-bold py-2.5 rounded-xl text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                    {saving ? '保存中...' : '保存'}
                  </button>
                  <button onClick={() => { setEditMode(false); setClientError(''); }}
                    className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">
                    キャンセル
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-sm mb-4">
                {[
                  { label: 'クライアント名', value: selected.client.name || '未設定' },
                  { label: 'メール', value: selected.client.email || '未設定', link: selected.client.email ? `mailto:${selected.client.email}` : undefined },
                  { label: '電話', value: selected.client.phone || '未設定', link: selected.client.phone ? `tel:${selected.client.phone}` : undefined },
                  { label: 'ステータス', value: selected.published ? '公開中' : '下書き' },
                  { label: 'PV数', value: (selected.view_count || 0).toLocaleString() },
                  { label: '問い合わせ', value: `${selected.contacts.total}件${selected.contacts.unread ? `（未読 ${selected.contacts.unread}）` : ''}` },
                  { label: '作成日', value: new Date(selected.created_at).toLocaleDateString('ja-JP') },
                ].map(row => (
                  <div key={row.label} className="flex gap-2">
                    <span className="text-gray-500 w-28 flex-shrink-0">{row.label}</span>
                    {row.link ? (
                      <a href={row.link} className="text-sky-600 hover:underline break-all">{row.value}</a>
                    ) : (
                      <span className="text-gray-600 break-all">{row.value}</span>
                    )}
                  </div>
                ))}
                {selected.client.note && (
                  <div className="flex gap-2">
                    <span className="text-gray-500 w-28 flex-shrink-0">メモ</span>
                    <span className="text-gray-600 flex-1 whitespace-pre-wrap text-xs">{selected.client.note}</span>
                  </div>
                )}
                {data?.canEditClients && (
                  <button onClick={() => setEditMode(true)}
                    className="text-xs text-sky-600 hover:text-sky-700 mt-1">クライアント情報を編集 →</button>
                )}
              </div>
            )}

            {!editMode && (
              <div className="border-t border-gray-200 pt-4 flex gap-2 flex-wrap">
                <Link href={`/laruHP/studio?siteId=${selected.id}`}
                  className="flex-1 text-center bg-sky-600 hover:bg-sky-500 text-white font-bold py-2.5 rounded-xl text-sm transition-all">
                  サイトを編集
                </Link>
                <Link href={`/laruHP/contacts?site=${selected.id}`}
                  className="flex-1 text-center bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">
                  問い合わせ確認
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Affiliate / Referral Section ── */}
      {refStats && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 border-t border-gray-200">
          <h2 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-4">紹介プログラム</h2>

          {/* KPI row */}
          <div className="grid grid-cols-3 gap-2 sm:gap-4 mb-6">
            <div className="bg-gray-100 border border-gray-200 rounded-xl p-3 sm:p-4 text-center">
              <div className="text-xl sm:text-2xl font-black text-gray-900">{refStats.total}</div>
              <div className="text-xs text-gray-500 mt-0.5">紹介した人数</div>
            </div>
            <div className="bg-gray-100 border border-gray-200 rounded-xl p-3 sm:p-4 text-center">
              <div className="text-xl sm:text-2xl font-black text-emerald-600">{refStats.active}</div>
              <div className="text-xs text-gray-500 mt-0.5">現在の有効契約</div>
            </div>
            <div className="bg-gray-100 border border-gray-200 rounded-xl p-3 sm:p-4 text-center">
              <div className="text-xl sm:text-2xl font-black text-sky-600">¥{refStats.totalCommissionMonthly.toLocaleString()}</div>
              <div className="text-xs text-gray-500 mt-0.5">月間コミッション（20%）</div>
            </div>
          </div>

          {/* Referral link */}
          <div className="bg-gray-100 border border-gray-200 rounded-xl p-4 mb-6">
            <div className="text-xs font-bold text-gray-500 mb-2">あなたの紹介リンク</div>
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0 bg-white/[0.05] border border-gray-200 rounded-lg px-3 py-2 font-mono text-xs text-gray-600 truncate">
                {refStats.referralUrl}
              </div>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(refStats.referralUrl);
                  setRefCopied(true);
                  setTimeout(() => setRefCopied(false), 2000);
                }}
                className="flex-shrink-0 text-xs font-bold px-3 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg transition-colors"
              >
                {refCopied ? '✓ コピー' : 'コピー'}
              </button>
            </div>
            <p className="text-[10px] text-gray-400 mt-2">
              このリンクから登録した方が契約すると、月額の20%をクレジットとして毎月還元します。
            </p>
          </div>

          {/* Referral list */}
          {refStats.referrals.length > 0 && (
            <div className="bg-gray-100 border border-gray-200 rounded-xl overflow-hidden">
              <div className="grid grid-cols-4 px-4 py-2.5 bg-white/[0.03] border-b border-gray-200 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                <span>ID</span>
                <span>プラン</span>
                <span>ステータス</span>
                <span className="text-right">コミッション/月</span>
              </div>
              {refStats.referrals.map(r => (
                <div key={r.id} className="grid grid-cols-4 px-4 py-3 border-b border-white/[0.05] last:border-0">
                  <span className="font-mono text-xs text-gray-500">{r.id}…</span>
                  <span className="text-xs text-gray-600">{r.plan || 'hp'}</span>
                  <span className={`text-xs font-semibold ${r.status === 'active' ? 'text-emerald-600' : 'text-gray-500'}`}>
                    {r.status === 'active' ? '契約中' : '未契約'}
                  </span>
                  <span className={`text-xs font-bold text-right ${r.status === 'active' ? 'text-sky-600' : 'text-gray-400'}`}>
                    {r.status === 'active' ? `¥${r.commission.toLocaleString()}` : '—'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {refStats.referrals.length === 0 && (
            <div className="text-center py-8 text-gray-400 text-sm">
              まだ紹介実績がありません。リンクをSNSや名刺に掲載しましょう。
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
