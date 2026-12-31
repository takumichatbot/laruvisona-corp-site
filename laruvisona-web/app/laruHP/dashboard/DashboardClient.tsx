'use client';
/*
  管理画面のホーム。2026-12-31 に作り直し
  ・サイトが 1 つの会社（ほとんどの会社）は、そのサイトのホーム（components/home/SiteHomeView.tsx）を出す
  ・サイトが 2 つ以上なら、まず一覧（SiteGrid.tsx）。1 つ選ぶと（?site=）そのサイトのホーム。エージェンシーも同じ
  ・ここに置くのは、読み込みと、押したときの仕事だけ。見た目は components/home の下（色と字は app-shell.css の変数）
  並びの決めごと：入ってすぐ目に入るのは「いま何をすればいいか」と「自分のサイト」。契約・検索での見つかり方は、毎日見るものではないので下に置く。
  機能への近道（制作スタジオ・問い合わせ・ブログなど）は左の道しるべ（lib/laruhp-nav.ts）にあるので、ここには出さない
*/
import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { readProfile } from '@/lib/hp-account/web-data';
import { useRouter, useSearchParams } from 'next/navigation';
import QRCodeModal from '@/components/QRCodeModal';
import OnboardingTour from '@/components/OnboardingTour';
import AppShell from '@/components/laruhp/AppShell';
import { PriceDayCards } from '@/components/studio/PriceDay';
import SiteHomeView, { type HomeActions, type HomeSite } from '@/components/home/SiteHomeView';
import SiteGrid from '@/components/home/SiteGrid';
import PlanCard, { ClientPlanCard, type BilledBy } from '@/components/home/PlanCard';
import { PublishPlanModal, SiteLimitModal } from '@/components/home/PlanModals';
import SearchSeen from '@/components/home/SearchSeen';
import '@/components/home/home.css';
import type { SiteHome } from '@/app/api/sites/[id]/home/route';
import type { SiteGlance } from '@/app/api/sites/home/route';
import { getSiteLimit } from '@/lib/plan-limits';
import { followOver } from '@/lib/contact-contract';
import { trackPublishAttempt, trackPublish, trackPurchaseComplete, trackBeginCheckout, trackSiteCreate } from '@/lib/funnel';
import { disablePushNotifications, requestPushPermission, releasePushOnSignOut } from '@/components/PwaInit';
import { publishCompletion } from '@/lib/publish-result';
import { siteLink } from '@/lib/public-site-url';
import { TERMS } from '@/lib/laruhp-facts';
import { chatPublicId } from '@/lib/larubot-public-id';
import { hpProduct, planChangeNotes } from '@/lib/laru-entitlement';
import { hasServiceAccess } from '@/lib/subscription-access';
import { REF_LIVE } from '@/lib/referral/rules';
import { isBookingOnly } from '@/lib/scheduling/booking-only';
import { BlogEntry } from '@/components/affiliate/Entry';
import { Cut } from '@/components/Cut';

interface SiteSettings { larubot?: boolean; laruseo?: boolean; larubotPublicId?: string; laruseoPublicId?: string; noIndex?: boolean; abStats?: { a?: number; b?: number }; [key: string]: unknown }
interface Site extends HomeSite { industry: string | null; created_at: string; settings_json: SiteSettings | null }
interface Profile {
  business_name: string | null;
  subscription_status: string;
  plan: string | null;
  /** いまの請求の期間の終わり（支払うたびに動く）。最低のご契約期間の終わりではない */
  contract_ends_at: string | null;
  billed_by: BilledBy;
  cancelable_from: string | null;
  /** エージェンシーのクライアントの会社（契約は、エージェンシーの会社のもの） */
  client_company?: { staff?: boolean | null } | null;
  /** 法人向けのセットの名前（使っているときだけ） */
  set_label?: string | null;
}
type ContactRow = { id: string; site_id: string; read: boolean; crm_status?: string | null; crm_followup_at?: string | null; created_at?: string; roster?: string };

const STATUS: Record<string, { label: string; on: boolean }> = {
  active: { label: 'ご契約中', on: true },
  inactive: { label: '未契約', on: false },
  trialing: { label: 'お試し中', on: true },
  past_due: { label: 'お支払いの確認待ち', on: false },
  canceled: { label: '解約済み', on: false },
};
const NO_NET = '通信できませんでした。電波を確かめて、もう一度お試しください。';

// ── 絵 ──
function IcCheck() {
  return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;
}
function IcPlus() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>;
}
function IcSparkle() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"/></svg>;
}
function IcAlert() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>;
}
function IcInfo() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>;
}
function IcBell() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>;
}
function IcBellOff() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 18H3s3-2 3-9a6 6 0 0 1 .28-1.82"/><path d="M9.1 3.26A6 6 0 0 1 18 9c0 2.04.25 3.62.62 4.83"/><path d="M2 2l20 20"/></svg>;
}
function IcSound() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>;
}
function IcSoundOff() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/></svg>;
}
function IcReport() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h8"/></svg>;
}

export default function DashboardPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();
  const [sites, setSites] = useState<Site[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [fetchError, setFetchError] = useState('');
  // サイトを 1 つ開いているときの中身・一覧に添えるもの
  const [homes, setHomes] = useState<Record<string, SiteHome | null>>({});
  const [homeAgain, setHomeAgain] = useState(0);
  const [glance, setGlance] = useState<Record<string, SiteGlance>>({});
  // 押したときの仕事
  const [publishing, setPublishing] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [publishToast, setPublishToast] = useState<{ message: string; type: 'success' | 'warn'; site?: string } | null>(null);
  const [deleteToast, setDeleteToast] = useState<{ site: Site; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [deleteCountdown, setDeleteCountdown] = useState(5);
  const [unpublishSiteId, setUnpublishSiteId] = useState<string | null>(null);
  const [qrSite, setQrSite] = useState<{ url: string; name: string } | null>(null);
  // ご契約
  const [paymentBanner, setPaymentBanner] = useState<'success' | 'canceled' | 'upgraded' | null>(null);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [pendingSiteId, setPendingSiteId] = useState<string | null>(null);
  const [showSiteLimitModal, setShowSiteLimitModal] = useState<{ limit: number; free?: boolean } | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError] = useState('');
  const [portalNotice, setPortalNotice] = useState<{ url: string; text: string } | null>(null);
  const [checkoutStarting, setCheckoutStarting] = useState(false);
  const [upgradeLoading, setUpgradeLoading] = useState<string | null>(null);
  const [upgradeError, setUpgradeError] = useState('');
  // お知らせ
  const [showNotifications, setShowNotifications] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem('laruHP_notification_sound') === '1' : false));
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
  const [newSiteError, setNewSiteError] = useState('');
  /*
    「新しいサイト」の二度押しを止める。
    押しても画面はすぐには変わらない（POST の往復と、そのあとの遷移がある）。何も起きないように見えるので、遅い回線の人ほどもう一度押す。
    押した分だけ空のサイトが作られ、契約の上限（HP単体は 1 件）を使い切る。state だけでは足りない：続けて 2 回押すと、
    描き直す前の同じ値を両方が見る。ref は書いた瞬間に変わるので、2 つめを確実に止める
  */
  const creatingSiteRef = useRef(false);
  const [creatingSite, setCreatingSite] = useState(false);
  const [tourResetKey, setTourResetKey] = useState(0);

  const chosen = searchParams.get('site');
  const site = sites.length === 1 ? sites[0] : sites.find((s) => s.id === chosen) ?? null, siteId = site?.id ?? null;
  const say = useCallback((message: string, type: 'success' | 'warn' = 'success', about?: string) => {
    setPublishToast({ message, type, site: about });
    if (type === 'success') setTimeout(() => setPublishToast((t) => (t?.message === message ? null : t)), 6000);
  }, []);

  useEffect(() => {
    const p = searchParams.get('payment');
    if (p === 'success' || p === 'canceled') {
      if (p === 'success') trackPurchaseComplete();
      setPaymentBanner(p);
      router.replace('/laruHP/dashboard');
    }
    if (searchParams.get('upgraded') === '1') {
      setPaymentBanner('upgraded');
      router.replace('/laruHP/dashboard');
    }
  }, [searchParams, router]);

  useEffect(() => {
    (async () => {
      // API 側は Cookie で自前に認証するので、ユーザー確認の往復を待つ必要がない。
      const sitesP = fetch('/api/sites').then((r) => { if (!r.ok) throw new Error('sites'); return r.json(); });
      const contactsP = fetch('/api/contacts').then((r) => { if (!r.ok) throw new Error('contacts'); return r.json(); });
      // 失敗を握りつぶしておく（後で allSettled で拾う。未処理の rejection を出さない）
      for (const p of [sitesP, contactsP]) p.catch(() => {});

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/laruHP/auth/login'); return; }
      setUserEmail(user.email || '');

      // 契約と設定は /api/account/profile（LARU アカウントの形では、いま開いている会社の契約）
      const profileP = readProfile().then((p): Profile => ({
        business_name: p.business_name, subscription_status: p.subscription_status ?? 'inactive', plan: p.plan, contract_ends_at: p.contract_ends_at,
        billed_by: p.billed_by ?? (p.billed_by_card ? 'card' : null), cancelable_from: p.cancelable_from ?? null,
        client_company: p.client_company ?? null, set_label: p.set?.label ?? null,
      }));
      profileP.catch(() => {});

      // サイト一覧が来た時点で画面を出す。問い合わせや契約が遅くても、一覧の表示までは待たせない。
      const early = await sitesP.catch(() => null);
      if (early) setSites((early.sites || []) as Site[]);
      setLoading(false);

      const [sitesR, profileR, contactsR] = await Promise.allSettled([sitesP, profileP, contactsP]);
      const failed = [sitesR.status === 'rejected' && 'サイト', profileR.status === 'rejected' && 'ご契約', contactsR.status === 'rejected' && '問い合わせ'].filter(Boolean);
      if (failed.length) setFetchError(`${failed.join('・')}を読み込めませんでした。`);
      const profileData = profileR.status === 'fulfilled' ? profileR.value : null;
      setProfile(profileData);
      const loaded = (sitesR.status === 'fulfilled' ? sitesR.value.sites ?? [] : []) as Site[];
      // 公開していないサイトが残っている人には、はじめての案内を 7 日おいてもう一度出す
      if (loaded.some((s) => !s.published) && !profileData?.client_company) {
        const seen = localStorage.getItem('laruhp_tour_done'), at = seen ? new Date(seen).getTime() : NaN;
        if (!Number.isNaN(at) && Date.now() - at > 7 * 86400000) { localStorage.removeItem('laruhp_tour_done'); setTourResetKey((k) => k + 1); }
      }
      if (contactsR.status === 'fulfilled') setContacts(((contactsR.value.contacts ?? []) as ContactRow[]).map((c) => ({ id: c.id, site_id: c.site_id, read: c.read, crm_status: c.crm_status, crm_followup_at: c.crm_followup_at, created_at: c.created_at, ...(c.roster ? { roster: c.roster } : {}) })));
    })();
  // 開いたときに 1 回だけ読む
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // サイトを 1 つ開いている：そのサイトの数字・次にすること・きょうの予約
  useEffect(() => {
    if (!siteId) return;
    let alive = true;
    fetch(`/api/sites/${siteId}/home`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d: SiteHome | null) => { if (alive) setHomes((h) => ({ ...h, [siteId]: d })); });
    return () => { alive = false; };
  }, [siteId, homeAgain]);
  // 一覧：面の写真と、この 7 日の数字
  const listing = !loading && sites.length > 1 && !site;
  useEffect(() => {
    if (!listing) return;
    let alive = true;
    fetch('/api/sites/home', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d: { sites?: Record<string, SiteGlance> } | null) => { if (alive && d?.sites) setGlance(d.sites); });
    return () => { alive = false; };
  }, [listing]);

  // 開いているあいだに届いた問い合わせ（音は、出す設定のときだけ）
  useEffect(() => {
    const channel = supabase
      .channel('dashboard-contacts-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'contacts' }, (payload) => {
        const c = payload.new as { id: string; site_id: string; read: boolean };
        setContacts((prev) => (prev.some((x) => x.id === c.id) ? prev : [{ id: c.id, site_id: c.site_id, read: false }, ...prev]));
        if (soundEnabledRef.current) {
          try {
            const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
            const osc = ctx.createOscillator(); const gain = ctx.createGain();
            osc.connect(gain); gain.connect(ctx.destination);
            osc.frequency.value = 880; osc.type = 'sine';
            gain.gain.setValueAtTime(0.25, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
            osc.start(); osc.stop(ctx.currentTime + 0.4);
          } catch { /* 音を出せない端末 */ }
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!deleteToast) { setDeleteCountdown(5); return; }
    setDeleteCountdown(5);
    const interval = setInterval(() => setDeleteCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(interval);
  }, [deleteToast]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then((sub) => setPushEnabled(Boolean(sub))).catch(() => setPushEnabled(false));
  }, []);

  // ── ご契約 ──
  const adminEmails = (process.env.NEXT_PUBLIC_ADMIN_EMAIL || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = adminEmails.length > 0 && adminEmails.includes(userEmail.toLowerCase());
  const effectiveStatus: string = isAdmin ? 'active' : (profile?.subscription_status || 'inactive');
  const rawPlan = isAdmin ? 'agency' : profile?.plan || null;
  // お客様に見せる契約内容（lib/laru-entitlement.ts が正）。使えない契約のときは null
  const contracted = hasServiceAccess(effectiveStatus) ? hpProduct(rawPlan) : null;
  // クライアントの会社：契約とお支払いは、エージェンシーの会社のもの。ここでは、お支払い・契約の案内を出さない
  const clientCompany = !!profile?.client_company;
  // その会社だけに招待された担当者：サイトを増やすのは、預かっている代理店の人（増やすボタンを出さない。API も断る）
  const clientStaff = profile?.client_company?.staff === true;
  const planSiteLimit = getSiteLimit(rawPlan);

  // ── サイトの仕事 ──
  const handlePublish = async (id: string) => {
    const target = sites.find((s) => s.id === id), left = homes[id]?.steps?.items.filter((x) => (x.id === 'words' || x.id === 'photo') && !x.done) ?? [];
    // 例文・見本の写真のまま、押しただけで公開しない
    if (target && !target.published && left.length && !window.confirm(`このまま公開しますか？\n${left.map((x) => `・${x.id === 'words' ? '例文のままの所があります' : '最初の画面の写真が、まだ見本か、空です'}`).join('\n')}\nあとからでも直せます。`)) return;
    setPublishing(id);
    try {
      const res = await fetch(`/api/sites/${id}/publish`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.error === 'subscription_required') {
        trackPublishAttempt('plan_required');
        setPendingSiteId(id);
        setShowPlanModal(true);
        return;
      }
      if (!res.ok || !data.success) {
        trackPublishAttempt('error');
        say(data.message || data.error || 'サイトを公開できませんでした。もう一度お試しください。', 'warn');
        return;
      }
      trackPublishAttempt('published');
      trackPublish();
      setSites((prev) => prev.map((s) => (s.id === id ? { ...s, published: true, slug: data.slug || s.slug } : s)));
      const completion = publishCompletion(data), chat = !!contracted?.bot && target?.settings_json?.larubot !== false, again = target?.published === true;
      if (completion.warning) say(completion.message, 'warn', id);
      else if (chat && !chatPublicId(target?.settings_json ?? {})) say('サイトを公開しました。AI チャットは、いま準備をしています。しばらくたっても出ないときは、お問い合わせください。', 'warn', id);
      else say(again ? '公開し直しました。いまの内容が、サイトに出ています。' : chat ? 'サイトを公開しました。AI チャットも、サイトに出ています。' : 'サイトを公開しました。', 'success', id);
      setHomeAgain((k) => k + 1);
    } catch {
      say(`${NO_NET}公開の状態は変わっていません。`, 'warn');
    } finally {
      setPublishing(null);
    }
  };

  const handleUnpublish = async (id: string) => {
    setPublishing(id);
    try {
      const res = await fetch(`/api/sites/${id}/publish`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        say(data.error || 'サイトを非公開にできませんでした。もう一度お試しください。', 'warn');
        return;
      }
      setSites((prev) => prev.map((s) => (s.id === id ? { ...s, published: false } : s)));
      say('非公開にしました。内容は残っています。');
      setHomeAgain((k) => k + 1);
    } catch {
      say(`${NO_NET}公開の状態は変わっていません。`, 'warn');
    } finally {
      setPublishing(null);
    }
  };

  /** 消す（5 秒のあいだは取り消せる）。サーバーで消せなかったら、一覧に戻して、わけを出す */
  const removeNow = async (gone: Site) => {
    const back = (message: string) => { setSites((prev) => (prev.some((s) => s.id === gone.id) ? prev : [...prev, gone])); say(message, 'warn'); };
    try {
      const res = await fetch(`/api/sites/${gone.id}`, { method: 'DELETE' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); back(d.error || `「${gone.name}」を消せませんでした。もう一度お試しください。`); }
    } catch { back(`「${gone.name}」を消せませんでした。${NO_NET}`); }
  };
  const handleDelete = (id: string) => {
    const gone = sites.find((s) => s.id === id);
    if (!gone) return;
    if (deleteToast) { clearTimeout(deleteToast.timer); void removeNow(deleteToast.site); }
    setSites((prev) => prev.filter((s) => s.id !== id));
    if (chosen === id) router.replace('/laruHP/dashboard');
    setDeleteToast({ site: gone, timer: setTimeout(() => { setDeleteToast(null); void removeNow(gone); }, 5000) });
  };
  const handleUndoDelete = () => {
    if (!deleteToast) return;
    clearTimeout(deleteToast.timer);
    setSites((prev) => [...prev, deleteToast.site].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()));
    setDeleteToast(null);
  };

  const limitHit = (data: { limit?: number; free?: boolean }) => setShowSiteLimitModal({ limit: data.limit ?? planSiteLimit, free: !!data.free || !contracted });
  const handleDuplicate = async (id: string) => {
    if (duplicating) return;
    setDuplicating(id);
    try {
      const res = await fetch(`/api/sites/${id}/duplicate`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.site) { setSites((prev) => [data.site as Site, ...prev]); say(`「${data.site.name}」を作りました。`); router.push('/laruHP/dashboard'); }
      else if (data.code === 'site_limit') limitHit(data);
      else say(data.error || '同じ内容のサイトを作れませんでした。もう一度お試しください。', 'warn');
    } catch { say(NO_NET, 'warn'); }
    finally { setDuplicating(null); }
  };

  const handleSlug = async (id: string, slug: string): Promise<string | null> => {
    try {
      const res = await fetch(`/api/sites/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return data.error || '保存できませんでした。もう一度お試しください。';
      setSites((prev) => prev.map((s) => (s.id === id ? { ...s, slug: data.site.slug } : s)));
      return null;
    } catch { return NO_NET; }
  };

  const linkOf = (s: HomeSite) => siteLink({ slug: s.slug, custom_domain: s.custom_domain });
  const actions: HomeActions = {
    publish: (id) => void handlePublish(id), unpublish: setUnpublishSiteId, duplicate: (id) => void handleDuplicate(id), remove: handleDelete, slug: handleSlug,
    say: (m, t) => { say(m, t ?? 'success'); setHomeAgain((k) => k + 1); },
    qr: (s) => setQrSite({ url: linkOf(s), name: s.name }),
    copy: async (s) => { try { await navigator.clipboard.writeText(linkOf(s)); return true; } catch { say('コピーできませんでした。URL を長押し（右クリック）して、コピーしてください。', 'warn'); return false; } },
  };

  const handleNewSite = async () => {
    if (creatingSiteRef.current) return;
    creatingSiteRef.current = true;
    setCreatingSite(true);
    setNewSiteError('');
    const done = () => { creatingSiteRef.current = false; setCreatingSite(false); };
    try {
      const res = await fetch('/api/sites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '新しいサイト', seo_json: { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' } }),
      });
      const data = await res.json();
      if (data.site) {
        trackSiteCreate(data.site.id);
        /* 中身が空のサイトは、機能が全部並んだ編集画面ではなく「4つの質問」から始める画面で開く。
           制作画面側は、中身が空なら質問から始め、答えたあとはこのサイトにそのまま書き込む。 */
        // 画面が変わるので、押せない状態のままにする。ここで戻すと、遷移までのわずかな間にもう一度押せてしまう。
        router.push(`/laruHP/studio?siteId=${data.site.id}`);
        return;
      }
      if (data.code === 'site_limit') limitHit(data);
      else setNewSiteError(data.error || 'サイトを作れませんでした。もう一度お試しください。');
      done();
    } catch {
      setNewSiteError(`サイトを作れませんでした。${NO_NET}`);
      done();
    }
  };

  // ── ご契約の仕事 ──
  const handlePortal = async () => {
    setPortalLoading(true);
    setPortalError('');
    // 応答が JSON でないとき（本文の無い 500 など）も、押したまま固めない
    try {
      const res = await fetch('/api/stripe/portal', { method: 'POST' });
      const data = await res.json().catch(() => ({} as { url?: string; mode?: string; cancelableFrom?: string; error?: string }));
      if (data.url && data.mode === 'payment_method') {
        /* 最低利用期間の途中。開くのは支払方法の変更だけなので、解約が見当たらない理由と、いつからできるのかを先に伝える。
           黙って飛ばすと「解約させない作り」に見える。 */
        const from = data.cancelableFrom ? new Date(data.cancelableFrom).toLocaleDateString('ja-JP') : '';
        setPortalNotice({
          url: data.url,
          text: `最低のご契約期間（${TERMS.minimumMonths} か月）の途中なので、いまできるのは、お支払い方法の変更だけです。${from ? `解約は、${from} から、この画面でできます。` : ''}それより前の解約のご相談は、info@laruvisona.jp へどうぞ。`,
        });
      } else if (data.url) {
        window.location.href = data.url;
      } else {
        setPortalError(data.error || '画面を開けませんでした。時間をおいて、もう一度お試しください。');
      }
    } catch {
      setPortalError(NO_NET);
    } finally {
      setPortalLoading(false);
    }
  };

  /** 「初月無料で始める」：契約していない人が最初に押す、いちばん大事なボタン。断られたときは、わけを必ず出す */
  const handleCheckout = async () => {
    if (checkoutStarting) return;
    setCheckoutStarting(true);
    setPublishToast(null);
    try {
      const res = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) { trackBeginCheckout('hp', 'monthly'); window.location.href = data.url; return; }
      say(data.error || 'お支払いのページを開けませんでした。もう一度お試しください。', 'warn');
    } catch {
      say(NO_NET, 'warn');
    } finally {
      setCheckoutStarting(false);
    }
  };

  /** 契約中の会社のプランを変える（何が変わるかを見せてから）。変わったら ''・やめた／できなかったら、出す文 */
  const changePlan = async (plan: string): Promise<string> => {
    const ask = (confirmed: boolean) => fetch('/api/stripe/upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan, ...(confirmed ? { confirmed: true } : {}) }) });
    try {
      // 何が変わるか・いつ、いくら払うかは、いまの契約（月払い・年払い）を見て、サーバーが答える（lib/hp-account/stripe-company.ts の askChange）
      let res = await ask(false), data = await res.json().catch(() => ({}));
      if (data.needsConfirm) {
        const notes: string[] = Array.isArray(data.notes) && data.notes.length ? data.notes : planChangeNotes(rawPlan, plan);
        if (!window.confirm(notes.join('\n'))) return 'プランは、変えていません。';
        res = await ask(true); data = await res.json().catch(() => ({}));
      }
      if (res.ok && data.ok) { setProfile((p) => (p ? { ...p, plan: data.plan } : p)); setPaymentBanner('upgraded'); return ''; }
      // カードの契約が見つからない（切れている）ときだけ、お申し込みの画面へ
      if (res.status !== 404) return data.error || 'プランを変えられませんでした。もう一度お試しください。';
      const again = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan, confirmed: true }) });
      const next = await again.json().catch(() => ({}));
      if (next.url) { trackBeginCheckout(plan, 'monthly'); window.location.href = next.url; return ''; }
      return next.error || 'プランを変えられませんでした。もう一度お試しください。';
    } catch { return NO_NET; }
  };
  const handleUpgrade = async (plan: string) => {
    setUpgradeLoading(plan);
    setUpgradeError('');
    setUpgradeError(await changePlan(plan));
    setUpgradeLoading(null);
  };

  const handleLogout = async () => {
    // 先に、この端末の通知の登録を外す（同じ端末で別の人がログインしても、前の人宛ての通知を出さない）
    await releasePushOnSignOut();
    // この端末（このブラウザ）だけログアウトする（scope: 'local'）。既定の global は、アプリや別の端末のログインまで終わらせる（2026-11-08）。
    // 失敗（通信断など）を、ログアウトできたように見せない。
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      say('ログアウトできませんでした。通信を確かめて、もう一度お試しください。', 'warn');
      return;
    }
    router.push('/laruHP');
  };

  const togglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    if (pushEnabled) {
      if (await disablePushNotifications()) setPushEnabled(false);
    } else {
      const result = await requestPushPermission();
      if (result === 'granted') setPushEnabled(true);
      else say(result === 'unsupported' ? 'この端末のブラウザでは、お知らせを受け取れません。' : result === 'denied' ? 'ブラウザの設定で、このサイトからの通知が止まっています。設定で許可してから、もう一度お試しください。' : 'お知らせの登録ができませんでした。もう一度お試しください。', 'warn');
    }
    setPushBusy(false);
  };

  // ── お知らせ ──
  const unread = contacts.filter((c) => !c.read).length;
  const unreadOf: Record<string, number> = {};
  for (const c of contacts) if (!c.read) unreadOf[c.site_id] = (unreadOf[c.site_id] ?? 0) + 1;
  const isPastDue = !clientCompany && profile?.subscription_status === 'past_due';
  const isCanceled = !clientCompany && profile?.subscription_status === 'canceled';
  // contract_ends_at は「いまの請求期間の終わり」で、支払うたびに翌月へ動く。契約中の人に「もうすぐ終わる」と言わない：
  // 本当に終わるのは解約済みのときだけなので、そのときだけ出す。
  const contractEnd = profile?.contract_ends_at ? new Date(profile.contract_ends_at) : null;
  const daysLeft = contractEnd ? Math.ceil((contractEnd.getTime() - Date.now()) / 86400000) : null;
  const nearExpiry = isCanceled && daysLeft !== null && daysLeft > 0 && daysLeft <= 14;
  // 名簿に移した分（roster）は、名簿が、連絡する日の朝に知らせる
  const overdue = contacts.filter((c) => !c.roster && followOver(c)).length;
  const notifs: { id: string; type: 'info' | 'warn' | 'error'; title: string; body: string; href?: string; go?: string }[] = [];
  if (unread > 0) notifs.push({ id: 'unread', type: 'info', title: `未読の問い合わせが ${unread} 件あります`, body: '内容とご希望の日時を確かめて、早めにお返事しましょう。', href: '/laruHP/contacts', go: '読む' });
  if (overdue > 0) notifs.push({ id: 'followup', type: 'warn', title: `連絡する日を過ぎた問い合わせが ${overdue} 件あります`, body: '「次に連絡する日」を過ぎています。', href: '/laruHP/contacts?overdue=1', go: '見る' });
  if (isPastDue) notifs.push({ id: 'pastdue', type: 'error', title: 'お支払いを確認できていません', body: 'カードのお支払いが通りませんでした。下の「ご契約」の「お支払いのカードを替える」から、カードを確かめてください。', href: '/laruHP/settings', go: '設定を開く' });
  if (isCanceled) notifs.push({ id: 'canceled', type: 'warn', title: 'ご契約は、解約済みです', body: nearExpiry ? `使えるのは、あと ${daysLeft} 日です。その日を過ぎると、公開中のサイトが止まります。` : 'もう一度お申し込みいただくと、サイトをまた公開できます。サイトの内容は残っています。', href: '/laruHP/plans', go: 'プランを見る' });
  const badgeCount = notifs.length;

  const headerActions = (
    <div className="hm" style={{ display: 'flex', gap: 8 }}>
      <button type="button" className="hm-quiet" onClick={() => setShowNotifications((v) => !v)} aria-expanded={showNotifications} aria-label={`お知らせ${badgeCount ? `（${badgeCount} 件）` : ''}`} data-testid="home-bell">
        <IcBell /><span className="hidden md:inline">お知らせ</span>
        {badgeCount > 0 && <span className="grid place-items-center min-w-[20px] h-5 px-1 bg-red-600 text-white text-xs font-bold rounded-full">{badgeCount}</span>}
      </button>
      <Link href="/laruHP/settings" className="hm-quiet max-[359px]:!hidden"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.6" fill="var(--sf-card)"/><circle cx="15" cy="17" r="2.6" fill="var(--sf-card)"/></svg><span className="hidden md:inline">設定</span><span className="sr-only md:hidden">設定</span></Link>
      <button type="button" onClick={handleLogout} className="hm-quiet" aria-label="ログアウト"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg><span className="hidden md:inline">ログアウト</span></button>
    </div>
  );
  const toastSite = publishToast?.site ? sites.find((s) => s.id === publishToast.site) : null;
  const newSiteButton = (label: string) => (
    <button type="button" data-tour="new-site" className="hm-btn" onClick={handleNewSite} disabled={creatingSite} aria-busy={creatingSite}><IcPlus />{creatingSite ? '作っています…' : label}</button>
  );

  /** 毎日は見ないもの（Google での見つかり方・ご契約）。サイトを開いているときは数字の下に、一覧のときは一覧の下に置く */
  const seldom = (
    <>
      {sites.length > 0 && <div className="hm-o5" data-tour="search-console"><SearchSeen /></div>}
      {profile && (clientCompany ? <ClientPlanCard usable={!!contracted} /> : (
        <PlanCard
          who={userEmail} state={STATUS[effectiveStatus] ?? STATUS.inactive} product={contracted} plan={rawPlan} setName={profile.set_label ?? null} admin={isAdmin} status={effectiveStatus}
          billedBy={profile.billed_by} endsAt={profile.contract_ends_at} cancelFrom={profile.cancelable_from}
          portal={{ busy: portalLoading, error: portalError, notice: portalNotice, open: handlePortal }}
          start={{ busy: checkoutStarting, go: handleCheckout }}
          upgrade={{ busy: upgradeLoading, error: upgradeError, go: (p) => void handleUpgrade(p) }}
        />
      ))}
    </>
  );

  return (
    <AppShell
      title="ホーム"
      lead={sites.length > 1 && !site ? `サイト ${sites.length} つ・公開中 ${sites.filter((x) => x.published).length}` : undefined}
      unreadContacts={unread}
      email={userEmail}
      actions={headerActions}
    >
    <div className="laru-touch">

      {/* ── 押したあとの知らせ ── */}
      {publishToast && (
        <div role="status" className={`hm fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,560px)] !gap-2 border rounded-2xl px-5 py-4 shadow-2xl ${publishToast.type === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-white border-gray-200 text-gray-800'}`} data-testid="home-toast">
          <div className="flex items-start gap-3">
            <span className="mt-1 flex-shrink-0">{publishToast.type === 'warn' ? <IcAlert /> : <IcCheck />}</span>
            <p className="flex-1 text-sm">{publishToast.message}</p>
            <button type="button" onClick={() => setPublishToast(null)} aria-label="閉じる" className="px-1 text-gray-500 hover:text-gray-800 text-lg leading-none">×</button>
          </div>
          {toastSite && publishToast.type === 'success' && (
            <div className="flex flex-wrap items-center gap-2 pl-7">
              <a className="hm-quiet" href={linkOf(toastSite)} target="_blank" rel="noopener noreferrer">サイトを見る</a>
              <a className="hm-quiet" href={`https://line.me/R/share?text=${encodeURIComponent(`「${toastSite.name}」のホームページを公開しました。 ${linkOf(toastSite)}`)}`} target="_blank" rel="noopener noreferrer">LINE で知らせる</a>
              <a className="hm-quiet" href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`「${toastSite.name}」のホームページを公開しました。\n${linkOf(toastSite)}`)}`} target="_blank" rel="noopener noreferrer">X で知らせる</a>
              <button type="button" className="hm-quiet" onClick={() => void actions.copy(toastSite)}>URL をコピー</button>
            </div>
          )}
        </div>
      )}
      {fetchError && (
        <div role="alert" className="fixed top-20 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl px-4 py-3 shadow-lg text-sm w-[min(92vw,460px)]">
          <span className="flex flex-1 items-center gap-2"><IcAlert />{fetchError}</span>
          <button type="button" onClick={() => window.location.reload()} className="text-sm font-bold underline underline-offset-4 whitespace-nowrap">読み込み直す</button>
          <button type="button" onClick={() => setFetchError('')} aria-label="閉じる" className="text-amber-700 text-lg leading-none">×</button>
        </div>
      )}
      {/* ── Delete undo toast ── */}
      {deleteToast && (
        <div className={`fixed ${publishToast ? 'bottom-24' : 'bottom-6'} left-1/2 -translate-x-1/2 z-[100] flex flex-col gap-1.5 bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-2xl w-[min(92vw,420px)] transition-all`}>
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600 flex-1">「{deleteToast.site.name}」を消しました</span>
            <span className="text-xs font-bold text-gray-500 tabular-nums w-4 text-right">{deleteCountdown}</span>
            <button
              onClick={handleUndoDelete}
              className="text-sm font-bold text-sky-700 hover:text-sky-800 transition-colors whitespace-nowrap"
            >
              取り消す
            </button>
          </div>
          <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-red-400 rounded-full transition-all duration-1000 ease-linear"
              style={{ width: `${(deleteCountdown / 5) * 100}%` }}
            />
          </div>
        </div>
      )}
      {/* ── お知らせ ── */}
      {showNotifications && (
        <div className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)}>
          <div className="hm absolute top-16 right-4 sm:right-7 w-[min(92vw,360px)] !gap-0 bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="お知らせ">
            <ul className="divide-y divide-gray-100 max-h-[50vh] overflow-y-auto">
              {notifs.length === 0 && <li className="px-5 py-4 text-sm text-gray-600">新しいお知らせはありません。</li>}
              {notifs.map((x) => (
                <li key={x.id} className="flex items-start gap-3 px-5 py-4">
                  <span className={`mt-1 flex-shrink-0 ${x.type === 'error' ? 'text-red-600' : x.type === 'warn' ? 'text-amber-600' : 'text-sky-700'}`}>{x.type === 'info' ? <IcInfo /> : <IcAlert />}</span>
                  <div className="min-w-0"><b className="block text-sm text-gray-900">{x.title}</b><p className="text-[13px] text-gray-600">{x.body}</p>{x.href && <Link href={x.href} onClick={() => setShowNotifications(false)} className="hm-more">{x.go}</Link>}</div>
                </li>
              ))}
            </ul>
            <div className="grid gap-1 border-t border-gray-200 bg-gray-50 px-3 py-3">
              <button type="button" onClick={togglePush} disabled={pushBusy} aria-pressed={pushEnabled} className="flex items-center gap-3 min-h-[44px] px-2 rounded-lg text-left text-[13px] text-gray-800 hover:bg-white disabled:opacity-60"><span className={pushEnabled ? 'text-emerald-700' : 'text-gray-500'}>{pushEnabled ? <IcBell /> : <IcBellOff />}</span><span className="flex-1">この端末に、届いたことを知らせる</span><b className={pushEnabled ? 'text-emerald-700' : 'text-gray-500'}>{pushEnabled ? 'オン' : 'オフ'}</b></button>
              <button type="button" onClick={() => { const next = !soundEnabled; setSoundEnabled(next); localStorage.setItem('laruHP_notification_sound', next ? '1' : '0'); }} aria-pressed={soundEnabled} className="flex items-center gap-3 min-h-[44px] px-2 rounded-lg text-left text-[13px] text-gray-800 hover:bg-white"><span className={soundEnabled ? 'text-emerald-700' : 'text-gray-500'}>{soundEnabled ? <IcSound /> : <IcSoundOff />}</span><span className="flex-1">この画面を開いているあいだ、音で知らせる</span><b className={soundEnabled ? 'text-emerald-700' : 'text-gray-500'}>{soundEnabled ? 'オン' : 'オフ'}</b></button>
            </div>
          </div>
        </div>
      )}

      <div className="hm mx-auto w-full max-w-[1200px]">
        {/* ── お支払いのあと・お支払いの困りごと ── */}
        {paymentBanner && (
          <div role="status" className={`flex items-start gap-3 border rounded-2xl px-5 py-4 ${paymentBanner === 'canceled' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`} data-testid="home-paid">
            <span className="mt-1 flex-shrink-0">{paymentBanner === 'canceled' ? <IcInfo /> : <IcCheck />}</span>
            <div className="flex-1 min-w-0">
              <b className="block text-[15px]">{paymentBanner === 'canceled' ? 'お支払いは、していません' : paymentBanner === 'upgraded' ? 'プランを変えました' : 'お支払いが済みました'}</b>
              <p className="text-sm">
                {paymentBanner === 'canceled' ? 'お申し込みは、下の「ご契約」から、いつでもできます。'
                  : paymentBanner === 'upgraded' ? '差額は日割りで計算して、次のご請求に入ります（新しい契約にはなりません）。' : `${contracted ? `「${contracted.name}」を使えるようになりました。` : ''}サイトを公開できます。`}
                {paymentBanner !== 'canceled' && contracted?.bot && ' 公開中のサイトには、AI チャットの窓が自動で出ます。'}
                {paymentBanner !== 'canceled' && contracted?.seo && ' AI が書く記事は、サイトの「コラム」に自動で出ます。'}
              </p>
            </div>
            <button type="button" onClick={() => setPaymentBanner(null)} aria-label="閉じる" className="text-lg leading-none opacity-70 hover:opacity-100">×</button>
          </div>
        )}
        {isPastDue && (
          <div role="alert" className="flex flex-wrap items-center gap-3 bg-red-50 border border-red-200 text-red-900 rounded-2xl px-5 py-4">
            <IcAlert /><div className="flex-1 min-w-[220px]"><b className="block text-[15px]">お支払いを確認できていません</b><p className="text-sm">カードのお支払いが通りませんでした。カードを確かめて、替えてください。</p></div>
            <button type="button" className="hm-btn" disabled={portalLoading} onClick={handlePortal}>{portalLoading ? '開いています…' : 'お支払いのカードを替える'}</button>
          </div>
        )}
        {/* ── まだ読んでいない問い合わせ ── */}
        {!loading && unread > 0 && (
          <div className="flex flex-wrap items-center gap-3 bg-sky-50 border border-sky-200 text-sky-950 rounded-2xl px-5 py-4" data-testid="home-unread">
            <IcInfo /><div className="flex-1 min-w-[220px]"><b className="block text-[15px]">未読の問い合わせが {unread} 件あります</b><p className="text-sm">内容とご希望の日時を確かめて、早めにお返事しましょう。</p></div>
            <Link className="hm-btn is-main" href="/laruHP/contacts">読む</Link>
          </div>
        )}
        {/* LARUbot で決めた「料金を変える日」が近い・来ているサイト */}
        {!loading && <PriceDayCards sites={(site ? [site] : sites).filter((s) => s.published || isBookingOnly(s.settings_json))} />}
        {newSiteError && <div role="alert" className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700"><IcAlert />{newSiteError}<button type="button" onClick={() => setNewSiteError('')} aria-label="閉じる" className="ml-auto text-lg leading-none">×</button></div>}

        {/* ── サイト ── */}
        {loading ? (
          <div className="hm-card hm-top animate-pulse" aria-busy="true"><div className="hm-photo" /><div className="hm-say"><span className="sr-only">サイトを読み込んでいます</span><div className="h-6 w-2/3 rounded bg-gray-100" /><div className="h-4 w-1/2 rounded bg-gray-100" /><div className="h-11 w-40 rounded-lg bg-gray-100" /></div></div>
        ) : sites.length === 0 && clientStaff ? (
          <div className="hm-card hm-pad text-center"><p>まだサイトがありません。サイトを作るのは、サイトを預かっている代理店の方です。できあがると、ここに出ます。</p></div>
        ) : sites.length === 0 ? (
          <>
          <div className="flex flex-col items-center justify-center py-16 sm:py-20 border border-gray-200 border-dashed rounded-2xl text-center px-6 bg-white">
            <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center mb-5">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-gray-500">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
                <line x1="16" y1="13" x2="8" y2="13"/>
                <line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
            </div>
            <h3 className="text-lg font-bold mb-2 text-gray-900">最初のサイトを作りましょう</h3>
            <p className="text-gray-600 text-sm mb-1.5 leading-relaxed"><Cut>4つの質問に答えると、</Cut><Cut>業種に合う構成と</Cut><Cut>完成イメージから</Cut><Cut>制作を始められます。</Cut></p>
            <p className="text-gray-600 text-[13px] mb-6"><Cut>クレジットカード不要・</Cut><Cut>今すぐ無料で試せます</Cut></p>
            <div className="flex items-start justify-center gap-1 min-[430px]:gap-2 mb-8">
              {[
                { step: '1', label: 'サイト|作成' },
                { step: '2', label: '文と写真|を直す' },
                { step: '3', label: '公開' },
                { step: '4', label: 'SEO|・拡散' },
              ].map((s, i, arr) => (
                <div key={s.step} className="flex items-start gap-1 min-[430px]:gap-2">
                  <div className="flex min-w-[52px] flex-col items-center gap-1">
                    <div className="w-8 h-8 rounded-full bg-sky-100 border-2 border-sky-300 flex items-center justify-center text-xs font-bold text-sky-800">{s.step}</div>
                    <span className="text-xs leading-snug text-gray-600 font-medium">{s.label.split('|').map((x) => <Cut key={x}>{x}</Cut>)}</span>
                  </div>
                  {i < arr.length - 1 && <div className="hidden min-[430px]:block w-6 h-px bg-gray-300 mt-4" />}
                </div>
              ))}
            </div>
            <Link
              href="/laruHP/studio"
              className="inline-flex items-center gap-2 whitespace-nowrap bg-sky-700 text-white font-bold text-sm px-4 min-[360px]:px-6 py-3.5 rounded-xl hover:bg-sky-600 hover:scale-105 transition-all shadow-sm"
            >
              <IcSparkle />
              4つの質問から作りはじめる
            </Link>
            <p className="text-gray-600 text-xs mt-4"><Cut>初月無料・最低利用期間6ヶ月・</Cut><Cut>完成像を確認して公開</Cut></p>
          </div>
          <BlogEntry />
          </>
        ) : site ? (
          <SiteHomeView
            key={site.id} site={site} home={siteId ? homes[siteId] : null} unread={unreadOf[site.id] ?? 0} staff={clientStaff} on={actions}
            has={{ chat: contracted?.bot ?? null, ready: !!chatPublicId(site.settings_json ?? {}), seo: !!contracted?.seo }}
            busy={{ publish: publishing === site.id, duplicate: duplicating === site.id }}
            back={sites.length > 1 ? () => router.push('/laruHP/dashboard') : undefined}
          >
            {seldom}
          </SiteHomeView>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3" data-tour="sites">
              <div><h2 className="text-xl font-bold text-gray-900">サイト</h2><p className="text-[13px] text-gray-600">開きたいサイトを選んでください。{planSiteLimit < 999 && contracted ? `いま ${sites.length} つ（${planSiteLimit} つまで作れます）` : `いま ${sites.length} つ`}</p></div>
              {!clientStaff && newSiteButton('新しいサイト')}
            </div>
            <SiteGrid sites={sites} glance={glance} unread={unreadOf} publishing={publishing} onPublish={actions.publish} />
          </>
        )}

        {!site && !loading && seldom}
        {!loading && sites.length === 1 && !clientStaff && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-1"><p className="text-[13px] text-gray-600">サイトは、いま 1 つです。{contracted && planSiteLimit > 1 && planSiteLimit < 999 ? `いまのプランでは、${planSiteLimit} つまで作れます。` : ''}</p>{newSiteButton('新しいサイトを作る')}</div>
        )}
        {/* 紹介の報酬は、LARU の紹介（/laruHP/partner）の 1 か所にまとめた。2026-12-28 */}
        {REF_LIVE && !clientCompany && <p className="px-1 text-sm text-gray-600">LARU を知り合いやサイトで紹介すると、報酬を受け取れます。<Link href="/laruHP/partner" className="font-bold text-sky-700 underline underline-offset-4">LARU を紹介する</Link></p>}
        {!loading && sites.length > 0 && <p className="px-1 text-right print:hidden"><button type="button" className="hm-quiet" onClick={() => window.print()}><IcReport />この画面を印刷・PDF にする</button></p>}
      </div>

      {/* Unpublish confirmation modal */}
      {unpublishSiteId && (() => {
        const targetSite = sites.find(s => s.id === unpublishSiteId);
        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4"><IcAlert /></div>
              <h3 className="font-bold text-gray-900 text-center mb-2">非公開にしますか？</h3>
              <p className="text-sm text-gray-600 text-center leading-relaxed">
                {targetSite && (targetSite.view_count || 0) > 0
                  ? `このサイトは、これまでに ${(targetSite.view_count || 0).toLocaleString()} 回見られています。非公開のあいだは、だれにも見えません。長く非公開にすると、Google の検索にも出なくなることがあります。`
                  : '非公開のあいだは、だれにも見えません。Google の検索にも出なくなります。内容は残るので、また公開できます。'}
              </p>
              <div className="flex gap-2 mt-5">
                <button
                  onClick={() => setUnpublishSiteId(null)}
                  className="flex-1 text-sm text-gray-600 border border-gray-200 py-2.5 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  やめる
                </button>
                <button
                  onClick={() => { handleUnpublish(unpublishSiteId); setUnpublishSiteId(null); }}
                  className="flex-1 text-sm bg-red-500 hover:bg-red-600 text-white font-bold py-2.5 rounded-lg transition-colors"
                >
                  非公開にする
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {/* はじめての人への案内 */}
      <OnboardingTour key={tourResetKey} hidden={showPlanModal || !!showSiteLimitModal || !!qrSite || showNotifications} />
      {qrSite && <QRCodeModal url={qrSite.url} siteName={qrSite.name} onClose={() => setQrSite(null)} />}
      {showPlanModal && <PublishPlanModal siteId={pendingSiteId} onClose={() => setShowPlanModal(false)} />}
      {showSiteLimitModal && <SiteLimitModal limit={showSiteLimitModal.limit} free={!!showSiteLimitModal.free} plan={rawPlan} onChange={effectiveStatus === 'active' && profile?.billed_by === 'card' ? changePlan : null} onClose={() => setShowSiteLimitModal(null)} />}
    </div>
    </AppShell>
  );
}
