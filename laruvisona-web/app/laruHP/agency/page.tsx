'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import AgencyClients, { type AgencyClientsData } from './AgencyClients';
import { clientHref } from '@/lib/hp-account/web-client';
import { REF_LIVE } from '@/lib/referral/rules';

/*
  エージェンシー管理（代理店）。2026-12-17：中身はサーバーの /api/agency から読む（今の形も LARU アカウントの形も同じ画面）。
  ・LARU アカウントの形では、ブランド・管理画面の独自ドメインは会社ごと（会社の admin が変える）。クライアントの情報は admin と member
  ・LARUbot（チャット）：今の形はサイトごとにクライアントのアカウントを作れる。LARU アカウントの形では、クライアントごとに会社を分ける
    （2026-12-27。中身は AgencyClients.tsx。会社・サイト・未読の問い合わせ・今月の数）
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
  /** LARU アカウントの形：どの会社のサイトか */
  company?: string;
}
interface Brand { brand_name: string | null; logo_url: string | null; accent: string | null; builder_logo_url: string | null; admin_domain: string | null }
interface AgencyData extends AgencyClientsData {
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
  const [brand, setBrand] = useState({ name: '', logo: '', accent: '#0369a1' });
  const [brandSaving, setBrandSaving] = useState(false);
  const [brandError, setBrandError] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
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
      const d = await res.json().catch(() => ({})) as { error?: string };
      if (res.ok) setDomainMsg(adminDomain.trim() ? '保存しました。次に、ドメインを買った会社の画面で、下の CNAME を入れてください。' : 'ドメインを外しました。');
      else setDomainMsg(d.error || '保存できませんでした。もう一度お試しください。');
    } catch { setDomainMsg('通信できませんでした。電波を確かめて、もう一度お試しください。'); }
    setDomainSaving(false);
  };

  /** ロゴ：端末の画像を置いて、その URL を入れる（保存は「保存する」で） */
  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setBrandError('');
    if (!/\.(jpe?g|png|webp|gif|avif)$/i.test(file.name)) { setBrandError('JPEG・PNG・WebP・GIF・AVIF の画像を選んでください。'); return; }
    if (file.size > 10 * 1024 * 1024) { setBrandError('画像は、10MB までのものを選んでください。'); return; }
    setLogoBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/images/upload', { method: 'POST', body: form });
      const d = await res.json().catch(() => ({})) as { url?: unknown; error?: string };
      if (!res.ok || typeof d.url !== 'string') setBrandError(d.error || '画像を置けませんでした。もう一度お試しください。');
      else setBrand(b => ({ ...b, logo: d.url as string }));
    } catch { setBrandError('画像を置けませんでした。通信を確かめて、もう一度お試しください。'); }
    finally { setLogoBusy(false); }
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
      if (!res.ok) { setClientError(await errorOf(res, 'お客さまの情報を保存できませんでした。もう一度お試しください。')); return; }
      const d = await res.json() as { client: Site['client'] };
      setSites(prev => prev.map(s => s.id === selected.id ? { ...s, client: d.client } : s));
      setSelected(s => s ? { ...s, client: d.client } : s);
      setEditMode(false);
    } catch {
      setClientError('お客さまの情報を保存できませんでした。もう一度お試しください。');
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
      if (!res.ok) { setLarubotError(d.error || '設定できませんでした。もう一度お試しください。'); return; }
      setSites(prev => prev.map(s => s.id === larubotTarget.id ? { ...s, larubot: { ...s.larubot, on: true, plan: larubotPlan } } : s));
      setLarubotTarget(null);
    } catch {
      setLarubotError('通信できませんでした。電波を確かめて、もう一度お試しください。');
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
      <AppShell title="エージェンシー管理">
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <h2 className="text-lg font-bold text-gray-900 mb-3">エージェンシー（代理店向け）のプランで使えます</h2>
          <p className="text-gray-600 text-sm leading-relaxed mb-6">
            お客さまの会社とサイトをまとめて預かり、管理画面を自社のロゴと色で使ってもらうための画面です。
          </p>
          <Link href="/laruHP/plans#agency" className="inline-flex min-h-[44px] items-center bg-sky-700 hover:bg-sky-600 text-white font-bold px-5 rounded-xl text-sm">プランを見る</Link>
        </div>
      </AppShell>
    );
  }

  const canEdit = data?.canEdit ?? false;
  const openAs = (site: Site, path: string) => (site.company && data?.self && site.company !== data.self ? clientHref(path, site.company) : path);
  const brandLocked = !canEdit || data?.brandReady === false;

  return (
    <AppShell
      title="エージェンシー管理"
      lead="預かっているお客さまの会社とサイトを、まとめて見ます。"
      actions={canEdit ? (
        <Link href="/laruHP/studio"
          className="text-sm px-3 sm:px-4 py-2 bg-sky-700 text-white hover:bg-sky-600 rounded-lg font-bold transition-all whitespace-nowrap">
          {/* スマホの幅では短く（見出しが切れないように） */}
          + <span className="hidden sm:inline">お客さまのサイトを作る</span><span className="sm:hidden">作る</span>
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

        {/* LARU アカウントの形：クライアントの会社・サイト・未読の問い合わせ */}
        {laru && data && (
          <div className="mb-10">
            <AgencyClients data={data} sites={sites} reload={load} canEdit={canEdit}
              onDetail={(site) => { setSelected(site); setEditForm({ clientName: site.client.name, clientEmail: site.client.email, clientPhone: site.client.phone, clientNote: site.client.note }); setEditMode(false); setClientError(''); }} />
          </div>
        )}

        {/* ホワイトラベル ブランド設定 */}
        {data && (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 mb-6">
            <h2 className="text-sm font-bold text-gray-900 mb-1">自社のロゴと色で出す（ホワイトラベル）</h2>
            <p className="text-xs text-gray-600 mb-4 leading-relaxed">
              管理画面と制作スタジオのロゴ・屋号・色を、自社のものに替えます。お客さまの担当者にも、この見た目で出ます。
              {laru ? '変えられるのは、会社の管理者です。' : ''}
            </p>
            {data.brandReady === false && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">ブランドと管理画面のドメインの保存を準備しています。少し時間をおいてから、もう一度開いてください。</p>
            )}
            <div className="grid sm:grid-cols-3 gap-3">
              <label className="block">
                <span className="text-gray-600 text-xs block mb-1">屋号（左上に出る名前）</span>
                <input type="text" value={brand.name} maxLength={80} disabled={brandLocked} onChange={e => setBrand(b => ({ ...b, name: e.target.value }))}
                  placeholder="例：〇〇制作所" className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm disabled:opacity-60" />
              </label>
              <div>
                <span className="text-gray-600 text-xs block mb-1">ロゴ</span>
                <div className="flex min-h-[38px] flex-wrap items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {brand.logo && <img src={brand.logo} alt="いまのロゴ" className="h-8 w-auto max-w-[120px] rounded border border-gray-200 object-contain" />}
                  {!brandLocked && (
                    <label className="inline-flex min-h-[38px] cursor-pointer items-center rounded-lg border border-gray-300 bg-white px-3 text-xs font-bold text-gray-700 hover:bg-gray-50">
                      {logoBusy ? '置いています…' : brand.logo ? '画像を替える' : '画像を選ぶ'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="sr-only" disabled={logoBusy} onChange={e => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
                    </label>
                  )}
                  {!brandLocked && brand.logo && <button type="button" onClick={() => setBrand(b => ({ ...b, logo: '' }))} className="min-h-[38px] px-2 text-xs text-gray-600 underline underline-offset-2">外す</button>}
                </div>
              </div>
              <label className="block">
                <span className="text-gray-600 text-xs block mb-1">色（ボタンやメニューの色）</span>
                <input type="color" value={brand.accent} disabled={brandLocked} onChange={e => setBrand(b => ({ ...b, accent: e.target.value }))}
                  className="w-full h-9 rounded-lg cursor-pointer bg-transparent border border-gray-300 disabled:opacity-60" />
              </label>
            </div>
            {canEdit && (
              <div className="flex items-center gap-3 mt-4 flex-wrap">
                <button onClick={saveBrand} disabled={brandSaving || brandLocked}
                  className="text-sm px-5 py-2 rounded-lg font-bold text-white bg-sky-700 disabled:opacity-50" style={{ background: brand.accent || '#0369a1' }}>
                  {brandSaving ? '保存しています…' : '保存する'}
                </button>
                {brandSaved && <span role="status" className="text-emerald-700 text-xs font-bold">保存しました</span>}
              </div>
            )}

            {/* 管理画面の独自ドメイン */}
            <div className="mt-5 pt-4 border-t border-gray-200">
              <span className="text-gray-600 text-xs block mb-1">管理画面の独自ドメイン（例：admin.自社の名前.com）</span>
              <div className="flex gap-2">
                <input type="text" value={adminDomain} disabled={brandLocked || !data.domainAvailable} onChange={e => setAdminDomain(e.target.value)}
                  placeholder="admin.example.com" className="flex-1 min-w-0 bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm disabled:opacity-60" />
                {canEdit && (
                  <button onClick={saveDomain} disabled={domainSaving || brandLocked || !data.domainAvailable} className="text-sm px-4 py-2 rounded-lg font-bold bg-gray-100 hover:bg-gray-200 text-gray-900 disabled:opacity-50 whitespace-nowrap">{domainSaving ? '保存しています…' : '保存する'}</button>
                )}
              </div>
              {domainMsg && <p role="status" className="text-xs text-gray-800 mt-2">{domainMsg}</p>}
              {!data.domainAvailable && <p className="text-xs text-gray-600 mt-2">いまは独自ドメインをつなげません。時間をおいてから、もう一度お試しください。</p>}
              <p className="text-xs text-gray-600 mt-2 leading-relaxed">
                {data.cnameTarget && (<>保存したあと、ドメインを買った会社の画面で、CNAME の値に <b className="text-gray-900 break-all">{data.cnameTarget}</b> を入れてください。つながるまで、数分から数時間かかることがあります。<br /></>)}
                {laru
                  ? 'このドメインで開いた管理画面は、LARU アカウントでログインします（ログインの画面は LARU のものです）。入ったあとは、この会社のサイトだけを扱えます。'
                  : '確認: Googleログインやメール内リンクは主ドメイン（laruvisona.jp）に飛ぶ仕様です。完全な隠蔽が必要な場合はメール＋パスワードのみでの運用を推奨します。'}
              </p>
            </div>
          </div>
        )}

        {/* 今の形（Supabase）：サイトの数字と一覧。LARU アカウントの形は、上の AgencyClients */}
        {!laru && <>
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
          <span className="text-gray-500 text-xs ml-auto">{sorted.length} サイト</span>
        </div>

        {loading ? (
          <div className="text-center text-gray-500 py-24">読み込んでいます…</div>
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
                      <span className={`text-[11px] font-bold px-2 py-1 rounded-full flex-shrink-0 ${site.published ? 'bg-green-50 text-emerald-600 border border-emerald-200' : 'bg-gray-50 text-gray-500 border border-gray-200'}`}>
                        {site.published ? '公開中' : '下書き'}
                      </span>
                    </div>

                    {/* Stats row */}
                    <div className="flex items-center gap-x-4 gap-y-1 text-xs text-gray-500 flex-wrap">
                      <span>表示 {(site.view_count || 0).toLocaleString()} PV</span>
                      <span className={unread > 0 ? 'text-sky-700 font-semibold' : ''}>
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
                          className="text-emerald-600 hover:text-emerald-700 text-[11px] underline underline-offset-2 transition-colors"
                        >
                          {copiedEmbedId === site.id ? '✓ コピー済み' : '埋め込みコードをコピー'}
                        </button>
                      )}
                    </div>

                    <div className="text-gray-500 text-[11px] mt-1.5">更新 {timeAgo(site.updated_at)}</div>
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
                        <span className="bg-sky-700 text-white text-[11px] font-bold w-4 h-4 rounded-full flex items-center justify-center">{unread}</span>
                      )}
                    </Link>
                    <button
                      onClick={() => { setLarubotTarget(site); setLarubotPlan((site.larubot.plan as LarubotPlan) ?? 'lite'); setLarubotClientEmail(site.client.email); setLarubotError(''); }}
                      className={`text-xs px-3 py-1.5 rounded-lg transition-all flex items-center gap-1 ${site.larubot.on ? 'bg-indigo-50 text-indigo-700 border border-indigo-700 hover:bg-indigo-50' : 'bg-gray-100 hover:bg-gray-200 text-gray-600 hover:text-gray-900'}`}>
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
        </>}
      </div>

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
                  <label htmlFor="agency-f1" className="text-gray-500 text-xs block mb-1">お客さまの名前</label>
                  <input id="agency-f1" type="text" value={editForm.clientName} maxLength={100} onChange={e => setEditForm(f => ({ ...f, clientName: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none"
                    placeholder="例：山田商店" />
                </div>
                <div>
                  <label htmlFor="agency-f2" className="text-gray-500 text-xs block mb-1">メールアドレス</label>
                  <input id="agency-f2" type="email" value={editForm.clientEmail} maxLength={254} onChange={e => setEditForm(f => ({ ...f, clientEmail: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none"
                    placeholder="client@example.com" />
                </div>
                <div>
                  <label htmlFor="agency-f3" className="text-gray-500 text-xs block mb-1">電話番号</label>
                  <input id="agency-f3" type="tel" value={editForm.clientPhone} maxLength={40} onChange={e => setEditForm(f => ({ ...f, clientPhone: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none"
                    placeholder="090-0000-0000" />
                </div>
                <div>
                  <label htmlFor="agency-f4" className="text-gray-500 text-xs block mb-1">メモ</label>
                  <textarea id="agency-f4" value={editForm.clientNote} maxLength={2000} onChange={e => setEditForm(f => ({ ...f, clientNote: e.target.value }))}
                    rows={3}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none resize-none"
                    placeholder="契約内容、特記事項など" />
                </div>
                {clientError && <p role="alert" className="text-red-600 text-xs">{clientError}</p>}
                <div className="flex gap-2">
                  <button onClick={saveClientInfo} disabled={saving}
                    className="flex-1 bg-sky-700 hover:bg-sky-600 text-white font-bold py-2.5 rounded-xl text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                    {saving ? '保存しています…' : '保存する'}
                  </button>
                  <button onClick={() => { setEditMode(false); setClientError(''); }}
                    className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">
                    やめる
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-sm mb-4">
                {[
                  { label: 'お客さまの名前', value: selected.client.name || 'まだ入れていません' },
                  { label: 'メール', value: selected.client.email || 'まだ入れていません', link: selected.client.email ? `mailto:${selected.client.email}` : undefined },
                  { label: '電話', value: selected.client.phone || 'まだ入れていません', link: selected.client.phone ? `tel:${selected.client.phone}` : undefined },
                  { label: '公開', value: selected.published ? '公開中' : '非公開' },
                  { label: 'これまでの訪問', value: `${(selected.view_count || 0).toLocaleString()} 回` },
                  { label: '問い合わせ', value: `${selected.contacts.total} 件${selected.contacts.unread ? `（未読 ${selected.contacts.unread} 件）` : ''}` },
                  { label: '作った日', value: new Date(selected.created_at).toLocaleDateString('ja-JP') },
                ].map(row => (
                  <div key={row.label} className="flex gap-2">
                    <span className="text-gray-500 w-28 flex-shrink-0">{row.label}</span>
                    {row.link ? (
                      <a href={row.link} className="text-sky-700 hover:underline break-all">{row.value}</a>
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
                    className="min-h-[40px] text-xs font-bold text-sky-700 hover:underline mt-1">メモ・連絡先を直す</button>
                )}
              </div>
            )}

            {!editMode && (
              <div className="border-t border-gray-200 pt-4 flex gap-2 flex-wrap">
                {/* クライアントの会社のサイトは、その会社として開く（会社が替わるので、ページごと開き直す） */}
                <a href={openAs(selected, `/laruHP/studio?siteId=${selected.id}`)}
                  className="flex-1 text-center bg-sky-700 hover:bg-sky-600 text-white font-bold py-2.5 rounded-xl text-sm transition-all">
                  編集する
                </a>
                <a href={openAs(selected, `/laruHP/contacts?site=${selected.id}`)}
                  className="flex-1 text-center bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">
                  問い合わせを見る
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 紹介の報酬は、LARU の紹介（/laruHP/partner）の 1 か所にまとめた。2026-12-28 */}
      {REF_LIVE && <p className="max-w-5xl mx-auto px-4 sm:px-6 py-8 border-t border-gray-200 text-sm text-gray-600">LARU を知り合いやサイトで紹介すると、報酬を受け取れます。<Link href="/laruHP/partner" className="font-bold text-sky-700 underline underline-offset-4">LARU を紹介する</Link></p>}
    </AppShell>
  );
}
