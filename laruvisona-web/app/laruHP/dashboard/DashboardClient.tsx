'use client';
import { useState, useEffect, useCallback, useId, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { createClient } from '@/lib/supabase/client';
import { readProfile } from '@/lib/hp-account/web-data';
import { useRouter, useSearchParams } from 'next/navigation';
import SearchConsoleWidget from './SearchConsoleWidget';
import QRCodeModal from '@/components/QRCodeModal';
import CommandPalette from '@/components/CommandPalette';
import OnboardingTour from '@/components/OnboardingTour';
import AppShell from '@/components/laruhp/AppShell';
import SiteThumb from '@/components/laruhp/SiteThumb';
import { PriceDayCards } from '@/components/studio/PriceDay';
import { getSiteLimit } from '@/lib/plan-limits';
import { followOver } from '@/lib/contact-contract';
import { trackPublishAttempt, trackPublish, trackPurchaseComplete, trackBeginCheckout, trackSiteCreate } from '@/lib/funnel';
import { disablePushNotifications, requestPushPermission, releasePushOnSignOut } from '@/components/PwaInit';
import { publishCompletion } from '@/lib/publish-result';
import { AI_REPLIES_PER_MONTH, ANNUAL, ANNUAL_TOTAL, MONTHLY, TERMS, OS_BY_BOT, SUITE_LINKS } from '@/lib/laruhp-facts';
import { shownWord, shownYen, WEB_TAX } from '@/lib/consumption-tax';
import { chatPublicId } from '@/lib/larubot-public-id';
import { hpProduct, planChangeNotes, HP_SEO_ARTICLES_PER_MONTH } from '@/lib/laru-entitlement';
import { hasServiceAccess } from '@/lib/subscription-access';
import { REF_LIVE } from '@/lib/referral/rules';
import { isBookingOnly } from '@/lib/scheduling/booking-only';
import { siteSlugProblem, isAutoSiteSlug, cleanSiteSlugInput } from '@/lib/site-slug';
import { industryName, tradeOf } from '@/lib/industries';
import { BlogEntry } from '@/components/affiliate/Entry';
import { Cut } from '@/components/Cut';
import SetCall from '@/components/sets/SetCall';

interface SiteSettings {
  larubot?: boolean;
  laruseo?: boolean;
  larubotPublicId?: string;
  laruseoPublicId?: string;
  abStats?: { a?: number; b?: number };
}

interface Site {
  id: string;
  name: string;
  slug: string | null;
  industry: string | null;
  published: boolean;
  created_at: string;
  updated_at: string;
  view_count: number;
  custom_domain: string | null;
  settings_json: SiteSettings | null;
}

interface Profile {
  business_name: string | null;
  subscription_status: string;
  plan: string | null;
  contract_ends_at: string | null;
  stripe_customer_id: string | null;
  agency_brand_name?: string | null;
  agency_logo_url?: string | null;
  agency_accent?: string | null;
  /** エージェンシーのクライアントの会社（契約は、エージェンシーの会社のもの） */
  client_company?: { staff?: boolean | null } | null;
  /** 法人向けのセットの名前（使っているときだけ） */
  set_label?: string | null;
}

const INDUSTRY_LABEL: Record<string, string> = {
  restaurant: '飲食', beauty: '美容', clinic: '医療', legal: '法律',
  construction: '建設', realestate: '不動産', retail: '小売',
  fitness: 'フィットネス', hotel: 'ホテル', education: '教育',
};

/** カードに出す短い業種の名前（表に無い業種は、名前のはじめの言葉。自分で書いた業種は、その言葉） */
const shortIndustry = (site: { industry?: string | null; settings_json?: unknown }): string =>
  INDUSTRY_LABEL[site.industry || ''] ?? industryName(site.industry, tradeOf(site.settings_json)).split('・')[0];

const INDUSTRY_GRADIENT: Record<string, string> = {
  restaurant: 'from-orange-100 to-red-100',
  beauty: 'from-pink-100 to-purple-100',
  clinic: 'from-blue-100 to-teal-100',
  legal: 'from-slate-100 to-slate-200',
  construction: 'from-amber-100 to-yellow-100',
  realestate: 'from-emerald-100 to-green-100',
  retail: 'from-violet-100 to-purple-100',
  fitness: 'from-red-100 to-orange-100',
  hotel: 'from-sky-100 to-blue-100',
  education: 'from-indigo-100 to-blue-100',
};

const STATUS_MAP: Record<string, { label: string; color: string }> = {
  active:   { label: '有効',       color: 'text-green-700 bg-green-50 border border-green-200' },
  inactive: { label: '未契約',     color: 'text-gray-500 bg-gray-100 border border-gray-200' },
  trialing: { label: 'トライアル', color: 'text-sky-700 bg-sky-50 border border-sky-200' },
  past_due: { label: '支払い遅延', color: 'text-red-700 bg-red-50 border border-red-200' },
  canceled: { label: '解約済み',   color: 'text-gray-400 bg-gray-50 border border-gray-200' },
};

function relativeTime(dateStr: string): string {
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

// ── Icons ──────────────────────────────────────────────────────────────────
function IcEdit() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>;
}
function IcEye() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>;
}
function IcCopy() {
  return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>;
}
function IcCheck() {
  return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>;
}
function IcTrash() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>;
}
function IcDuplicate() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>;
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
function IcCard() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>;
}
function IcGlobe() {
  return <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>;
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
function IcChart() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19V9M10 19V5M16 19v-7M22 19V2"/></svg>;
}
function IcInbox() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16l2 12H2L4 4z"/><path d="M2 16h6a4 4 0 0 0 8 0h6"/></svg>;
}
type DashboardIconName = 'publish' | 'search' | 'message' | 'announce';
function DashboardIcon({ name, size = 18 }: { name: DashboardIconName; size?: number }) {
  if (name === 'publish') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/><path d="M5 19h14"/></svg>;
  if (name === 'search') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>;
  if (name === 'message') return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/></svg>;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11v2l13 4V7L3 11z"/><path d="M16 10l5-3v10l-5-3"/><path d="M6 14l1 6h4l-1-5"/></svg>;
}

// ── Mini area chart ─────────────────────────────────────────────────────────
type DayView = { date: string; views: number };

function downloadCsv(siteName: string, data: DayView[]) {
  const rows = [['日付', 'PV数'], ...data.map(d => [d.date, String(d.views)])];
  const csv = rows.map(r => r.join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${siteName}_analytics.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function MiniChart({ data }: { data: DayView[] }) {
  const uid = useId();
  const DOW = ['日', '月', '火', '水', '木', '金', '土'];
  const allZero = data.every(d => d.views === 0);
  if (allZero) {
    return (
      <div className="py-6 flex flex-col items-center justify-center gap-2 text-center">
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true" className="text-gray-300">
          <rect x="2" y="18" width="4" height="8" rx="1" fill="currentColor"/>
          <rect x="8" y="13" width="4" height="13" rx="1" fill="currentColor"/>
          <rect x="14" y="8" width="4" height="18" rx="1" fill="currentColor"/>
          <rect x="20" y="3" width="4" height="23" rx="1" fill="currentColor" opacity="0.35"/>
        </svg>
        <p className="text-[11px] text-gray-400 font-medium">まだ閲覧データがありません</p>
        <p className="text-[10px] text-gray-300">サイトを公開するとここにアクセス数が表示されます</p>
      </div>
    );
  }
  const total = data.reduce((s, d) => s + d.views, 0);
  const max = Math.max(...data.map(d => d.views), 1);
  const W = 300; const H = 56;
  const padX = 2; const padY = 5;

  const pts = data.map((d, i) => ({
    x: padX + (data.length > 1 ? i / (data.length - 1) : 0.5) * (W - 2 * padX),
    y: padY + (1 - d.views / max) * (H - 2 * padY),
    views: d.views,
    date: d.date,
  }));

  const smoothLine = pts.length < 2 ? '' : pts.map((p, i) => {
    if (i === 0) return `M${p.x},${p.y}`;
    const prev = pts[i - 1];
    const cx1 = prev.x + (p.x - prev.x) / 3;
    const cx2 = p.x - (p.x - prev.x) / 3;
    return `C${cx1},${prev.y} ${cx2},${p.y} ${p.x},${p.y}`;
  }).join(' ');
  const areaPath = smoothLine
    ? `${smoothLine} L${pts[pts.length - 1].x},${H} L${pts[0].x},${H} Z`
    : '';
  const last = pts[pts.length - 1];
  const gradId = `cg${uid.replace(/:/g, '')}`;

  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between mb-1">
        <span className="text-gray-900 text-sm font-bold">{total.toLocaleString()}<span className="text-gray-500 text-[10px] font-normal ml-1">PV</span></span>
        <span className="text-gray-400 text-[9px]">期間合計</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="56" className="block overflow-visible">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map(f => (
          <line key={f} x1={padX} x2={W - padX}
            y1={padY + f * (H - 2 * padY)} y2={padY + f * (H - 2 * padY)}
            stroke="#0ea5e9" strokeOpacity="0.1" strokeWidth="0.5" />
        ))}
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {smoothLine && <path d={smoothLine} fill="none" stroke="#0ea5e9" strokeWidth="1.5" strokeLinecap="round" />}
        {last && (
          <>
            <circle cx={last.x} cy={last.y} r="5" fill="#0284c7" fillOpacity="0.2" />
            <circle cx={last.x} cy={last.y} r="2.5" fill="#0ea5e9" />
          </>
        )}
      </svg>
      {data.length <= 7 ? (
        <div className="flex mt-0.5">
          {data.map((d, i) => (
            <div key={i} className="flex-1 text-center">
              <span className="text-[8px] text-gray-400 leading-none">
                {DOW[new Date(d.date + 'T12:00:00').getDay()]}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex justify-between mt-0.5">
          <span className="text-[8px] text-gray-400">{data[0]?.date.slice(5)}</span>
          <span className="text-[8px] text-gray-400">{data[data.length - 1]?.date.slice(5)}</span>
        </div>
      )}
    </div>
  );
}

// ── Component ──────────────────────────────────────────────────────────────

// Tailwind はビルド時にソースを走査するので、`hover:border-${x}-300` のように
// 組み立てたクラス名は生成されない（＝色が効かない）。必ず literal で持つ。
const TOOL_ACCENT: Record<string, string> = {
  sky:     'hover:border-sky-300 hover:text-sky-600',
  indigo:  'hover:border-indigo-300 hover:text-indigo-600',
  purple:  'hover:border-purple-300 hover:text-purple-600',
  green:   'hover:border-green-300 hover:text-green-600',
  emerald: 'hover:border-emerald-300 hover:text-emerald-600',
  amber:   'hover:border-amber-300 hover:text-amber-600',
  orange:  'hover:border-orange-300 hover:text-orange-600',
  rose:    'hover:border-rose-300 hover:text-rose-600',
};

// ダッシュボードから開ける機能。以前は21個を1本の横スクロール帯に同じ見た目で
// 並べていたため、何があるのか・どれが自分に要るのかが分からなかった。
// 道しるべ（23本のリンク）は lib/laruhp-nav.ts へ移した。
// 本文の中ほど（サイト一覧の見出しと中身のあいだ）に挟まっていて、
// しかもこの画面にしか無かった。骨組み側に置けば、どの画面からも同じ場所にある。

export default function DashboardPage() {
  const [sites, setSites] = useState<Site[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError] = useState('');
  const [portalNotice, setPortalNotice] = useState<{ url: string; text: string } | null>(null);
  const [paymentBanner, setPaymentBanner] = useState<'success' | 'canceled' | 'upgraded' | null>(null);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [pendingSiteId, setPendingSiteId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<Partial<Record<'7'|'30'|'all', Record<string, DayView[]>>>>({ '7': {} });
  const [contacts, setContacts] = useState<{ id: string; site_id: string; read: boolean; crm_status?: string | null; crm_followup_at?: string | null; created_at?: string; roster?: string }[]>([]);
  const [analyticsPeriods, setAnalyticsPeriods] = useState<Record<string, '7' | '30' | 'all'>>({});
  const [deleteToast, setDeleteToast] = useState<{ site: Site; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [deleteCountdown, setDeleteCountdown] = useState(5);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [newSiteError, setNewSiteError] = useState('');
  /*
    「新しいサイト」の二度押しを止める。

    押しても画面はすぐには変わらない（POSTの往復と、そのあとの遷移がある）。
    何も起きないように見えるので、**遅い回線の人ほどもう一度押す。**
    押した分だけ空のサイトが作られ、
      ・ダッシュボードに「新しいサイト」が2つ並んで、どちらが自分のか分からない
      ・プランのサイト上限を、中身の無いサイトが食う
    という状態で、いちばん最初の操作につまずく。

    本番にその跡が残っている。10サイトのうち4つが中身ゼロで、
    うち2つは同じ人が**同じ分**（06-20 14:16）に作ったもの。
    その人はそれきり戻ってきていない。

    state だけだと描画の間に合わない場合があるので、ref でも止める。
  */
  const creatingSiteRef = useRef(false);
  const [creatingSite, setCreatingSite] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [fetchError, setFetchError] = useState('');
  const [showSiteLimitModal, setShowSiteLimitModal] = useState<{ limit: number; current: number; free?: boolean } | null>(null);
  const [planModalAnnual, setPlanModalAnnual] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [slugInput, setSlugInput] = useState('');
  const [slugError, setSlugError] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);
  const [tourResetKey, setTourResetKey] = useState(0);
  const [unpublishSiteId, setUnpublishSiteId] = useState<string | null>(null);
  const [weekSummary, setWeekSummary] = useState<{ pvThisWeek: number; pvLastWeek: number; contactsThisWeek: number; contactsLastWeek: number } | null>(null);
  const [weekSummaryDismissed, setWeekSummaryDismissed] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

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
      // 以前は getUser() の完了後に4本を投げていたため、画面が出るまでに
      // 往復が2回ぶん直列に積まれ、その間ずっとスケルトンだった。
      const sitesP     = fetch('/api/sites').then(r => r.json());
      const analyticsP = fetch('/api/sites/analytics?days=7').then(r => r.json());
      const contactsP  = fetch('/api/contacts').then(r => r.json());
      // 失敗を握りつぶしておく（後で allSettled で拾う。未処理の rejection を出さない）
      for (const p of [sitesP, analyticsP, contactsP]) p.catch(() => {});

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/laruHP/auth/login'); return; }
      setUserEmail(user.email || '');

      // 契約と設定は /api/account/profile（LARU アカウントの形では、いま開いている会社の契約）
      const profileP = readProfile().then((p): Profile => ({
        business_name: p.business_name, subscription_status: p.subscription_status ?? 'inactive', plan: p.plan,
        contract_ends_at: p.contract_ends_at, stripe_customer_id: null,
        agency_brand_name: p.agency?.brand_name ?? null, agency_logo_url: p.agency?.logo_url ?? null, agency_accent: p.agency?.accent ?? null,
        client_company: p.client_company ?? null, set_label: p.set?.label ?? null,
      }));
      profileP.catch(() => {});

      // サイト一覧が来た時点で画面を出す。
      // 問い合わせや分析が遅くても、一覧の表示までは待たせない。
      const sitesSettled = await Promise.allSettled([sitesP]);
      const sitesEarly = sitesSettled[0].status === 'fulfilled' ? sitesSettled[0].value : { sites: [] };
      const sitesForView: Site[] = sitesEarly.sites || [];
      setSites(sitesForView);
      setLoading(false);

      const results = await Promise.allSettled([sitesP, profileP, analyticsP, contactsP]);

      const sitesData  = results[0].status === 'fulfilled' ? results[0].value : { sites: [] };
      const profileData = results[1].status === 'fulfilled' ? results[1].value : null;
      const analyticsData = results[2].status === 'fulfilled' ? results[2].value : { data: {} };
      const contactsData  = results[3].status === 'fulfilled' ? results[3].value : { contacts: [] };

      const failedCount = results.filter(r => r.status === 'rejected').length;
      if (failedCount > 0) setFetchError(`一部のデータ（${failedCount}件）の読み込みに失敗しました`);

      const loadedSites: Site[] = sitesData.sites || [];
      setSites(loadedSites);
      // Re-show onboarding tour after 7 days if user has unpublished sites
      if (loadedSites.some(s => !s.published) && !profileData?.client_company) {
        const tourVal = typeof window !== 'undefined' ? localStorage.getItem('laruhp_tour_done') : null;
        if (tourVal) {
          const storedTime = new Date(tourVal).getTime();
          if (!isNaN(storedTime) && Date.now() - storedTime > 7 * 86400000) {
            localStorage.removeItem('laruhp_tour_done');
            setTourResetKey(k => k + 1);
          }
        }
      }
      setProfile(profileData);
      setAnalytics(prev => ({ ...prev, '7': analyticsData.data || {} }));
      const loadedContacts = (contactsData.contacts || []).map((c: { id: string; site_id: string; read: boolean; crm_status?: string | null; crm_followup_at?: string | null; created_at?: string; roster?: string }) => ({ id: c.id, site_id: c.site_id, read: c.read, crm_status: c.crm_status, crm_followup_at: c.crm_followup_at, created_at: c.created_at, ...(c.roster ? { roster: c.roster } : {}) }));
      setContacts(loadedContacts);

      // Weekly summary
      const now = Date.now();
      const lastSeenKey = 'laruHP_dashboard_week_summary_seen';
      const lastSeen = localStorage.getItem(lastSeenKey);
      if (!lastSeen || now - new Date(lastSeen).getTime() > 7 * 86400000) {
        const weekAgo = now - 7 * 86400000;
        const twoWeeksAgo = now - 14 * 86400000;
        const contactsThisWeek = loadedContacts.filter((c: { created_at?: string }) => c.created_at && new Date(c.created_at).getTime() > weekAgo).length;
        const contactsLastWeek = loadedContacts.filter((c: { created_at?: string }) => c.created_at && new Date(c.created_at).getTime() > twoWeeksAgo && new Date(c.created_at).getTime() <= weekAgo).length;
        const allDays: DayView[] = (Object.values(analyticsData.data || {}) as DayView[][]).flat();
        const pvThisWeek = allDays.filter(d => new Date(d.date).getTime() > weekAgo).reduce((s, d) => s + d.views, 0);
        const pvLastWeek = allDays.filter(d => { const t = new Date(d.date).getTime(); return t > twoWeeksAgo && t <= weekAgo; }).reduce((s, d) => s + d.views, 0);
        setWeekSummary({ pvThisWeek, pvLastWeek, contactsThisWeek, contactsLastWeek });
      }
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    const channel = supabase
      .channel('dashboard-contacts-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'contacts' }, (payload) => {
        const c = payload.new as { id: string; site_id: string; read: boolean };
        setContacts(prev => [{ id: c.id, site_id: c.site_id, read: false }, ...prev]);
        if (soundEnabledRef.current) {
          try {
            const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
            const osc = ctx.createOscillator(); const gain = ctx.createGain();
            osc.connect(gain); gain.connect(ctx.destination);
            osc.frequency.value = 880; osc.type = 'sine';
            gain.gain.setValueAtTime(0.25, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
            osc.start(); osc.stop(ctx.currentTime + 0.4);
          } catch { /* Audio not supported */ }
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!deleteToast) { setDeleteCountdown(5); return; }
    setDeleteCountdown(5);
    const interval = setInterval(() => {
      setDeleteCountdown(c => Math.max(0, c - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [deleteToast]);

  useEffect(() => {
    const channel = supabase
      .channel('dashboard-sites-pv-live')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'sites' }, (payload) => {
        const updated = payload.new as { id: string; view_count: number };
        if (updated?.id && typeof updated.view_count === 'number') {
          setSites(prev => prev.map(s => s.id === updated.id ? { ...s, view_count: updated.view_count } : s));
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchAnalytics = useCallback(async (period: '7' | '30' | 'all') => {
    setAnalyticsLoading(true);
    try {
      const res = await fetch(`/api/sites/analytics?days=${period}`);
      const data = await res.json();
      setAnalytics(prev => ({ ...prev, [period]: data.data || {} }));
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const handlePublish = async (siteId: string) => {
    setPublishing(siteId);
    try {
      const res = await fetch(`/api/sites/${siteId}/publish`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.error === 'subscription_required') {
        trackPublishAttempt('plan_required');
        setPendingSiteId(siteId);
        setShowPlanModal(true);
        return;
      }
      if (!res.ok || !data.success) {
        trackPublishAttempt('error');
        setPublishToast({ message: data.message || data.error || 'サイトを公開できませんでした', type: 'warn' });
        return;
      }
      trackPublishAttempt('published');
      trackPublish();
      setSites(prev => {
        const updated = prev.map(s => s.id === siteId ? { ...s, published: true, slug: data.slug || s.slug } : s);
        const site = updated.find(s => s.id === siteId);
        const publishedSlug = data.slug || site?.slug;
        const completion = publishCompletion(data);
        if (completion.warning) {
          setPublishToast({ message: completion.message, type: 'warn', slug: publishedSlug });
        } else if (hasBot && site?.settings_json?.larubot !== false && !chatPublicId(site?.settings_json ?? {})) {
          // HP単体の人にも出ていた（larubot は既定で true）。Bot付きの契約のときだけ。
          // 識別子は契約時に自動で入る。ここで利用者に入力を求めない（入れる場所も無い）。
          setPublishToast({ message: 'サイトを公開しました。LARUbot は連携の準備中です。しばらくたっても表示されない場合はお問い合わせください。', type: 'warn', slug: publishedSlug });
        } else if (hasBot && site?.settings_json?.larubot !== false && chatPublicId(site?.settings_json ?? {})) {
          setPublishToast({ message: 'サイトを公開しました。LARUbot も有効です！', type: 'success', slug: publishedSlug });
        } else {
          setPublishToast({ message: 'サイトを公開しました', type: 'success', slug: publishedSlug });
        }
        setTimeout(() => setPublishToast(null), 5000);
        return updated;
      });
    } catch {
      setPublishToast({ message: '通信に失敗しました。公開状態は変更していません', type: 'warn' });
    } finally {
      setPublishing(null);
    }
  };

  const handleUnpublish = async (siteId: string) => {
    setPublishing(siteId);
    try {
      const res = await fetch(`/api/sites/${siteId}/publish`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setPublishToast({ message: data.error || 'サイトを非公開にできませんでした', type: 'warn' });
        return;
      }
      setSites(prev => prev.map(s => s.id === siteId ? { ...s, published: false } : s));
    } catch {
      setPublishToast({ message: '通信に失敗しました。公開状態は変更していません', type: 'warn' });
    } finally {
      setPublishing(null);
    }
  };

  const handleDelete = (siteId: string) => {
    const site = sites.find(s => s.id === siteId);
    if (!site) return;
    // Remove from UI immediately
    setSites(prev => prev.filter(s => s.id !== siteId));
    // Schedule actual delete after 5s, allow undo
    if (deleteToast) {
      clearTimeout(deleteToast.timer);
      fetch(`/api/sites/${deleteToast.site.id}`, { method: 'DELETE' });
    }
    const timer = setTimeout(async () => {
      await fetch(`/api/sites/${siteId}`, { method: 'DELETE' });
      setDeleteToast(null);
    }, 5000);
    setDeleteToast({ site, timer });
  };

  const handleUndoDelete = () => {
    if (!deleteToast) return;
    clearTimeout(deleteToast.timer);
    setSites(prev => [...prev, deleteToast.site].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()));
    setDeleteToast(null);
  };

  const handleDuplicate = async (siteId: string) => {
    setDuplicating(siteId);
    const res = await fetch(`/api/sites/${siteId}/duplicate`, { method: 'POST' });
    const data = await res.json();
    if (data.site) setSites(prev => [...prev, data.site]);
    setDuplicating(null);
  };

  const handleCopyUrl = async (slug: string, siteId: string) => {
    const url = `${window.location.origin}/hp/${slug}`;
    await navigator.clipboard.writeText(url);
    setCopied(siteId);
    setTimeout(() => setCopied(null), 2000);
  };

  const startEditSlug = (site: Site) => {
    setEditingSlug(site.id);
    setSlugInput(site.slug || '');
    setSlugError('');
  };

  const handleSaveSlug = async (siteId: string) => {
    // 決まりは lib/site-slug.ts。受け口と同じものを使う。
    const problem = siteSlugProblem(slugInput);
    if (problem) { setSlugError(problem); return; }
    setSavingSlug(true);
    setSlugError('');
    try {
      const res = await fetch(`/api/sites/${siteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: slugInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setSlugError(data.error || '保存できませんでした'); return; }
      setSites(prev => prev.map(s => s.id === siteId ? { ...s, slug: data.site.slug } : s));
      setEditingSlug(null);
    } catch {
      setSlugError('通信に失敗しました。もう一度お試しください。');
    } finally {
      // 途中で投げても、ボタンを押したまま固めない。
      setSavingSlug(false);
    }
  };

  const handlePortal = async () => {
    setPortalLoading(true);
    setPortalError('');
    // try/finally が無いと、応答がJSONでないとき（本文の無い500など）res.json() が
    // 例外になり、下の setPortalLoading(false) まで来ない。
    // 画面は「処理中」のまま固まり、押した人には理由が何も出ない。
    try {
    const res = await fetch('/api/stripe/portal', { method: 'POST' });
    const data = await res.json().catch(() => ({} as { url?: string; mode?: string; cancelableFrom?: string; error?: string }));
    if (data.url && data.mode === 'payment_method') {
      /* 最低利用期間の途中。開くのは支払方法の変更だけなので、
         解約が見当たらない理由と、いつからできるのかを先に伝える。
         黙って飛ばすと「解約させない作り」に見える。 */
      const from = data.cancelableFrom
        ? new Date(data.cancelableFrom).toLocaleDateString('ja-JP')
        : '';
      setPortalNotice({
        url: data.url,
        text: `最低利用期間（${TERMS.minimumMonths}ヶ月）の途中のため、いまは支払方法の変更のみ行えます。`
          + (from ? `${from} から、この画面で解約できます。` : '')
          + 'それより前の解約のご相談は info@laruvisona.jp へどうぞ。',
      });
    } else if (data.url) {
      window.location.href = data.url;
    } else {
      setPortalError(data.error || 'エラーが発生しました。時間をおいてお試しください。');
    }
    } catch {
      setPortalError('通信に失敗しました。時間をおいてお試しください。');
    } finally {
      setPortalLoading(false);
    }
  };

  const [checkoutStarting, setCheckoutStarting] = useState(false);
  /*
    「初月無料で始める」——契約していない人が最初に押す、いちばん大事なボタン。

    2026-09-19まで、失敗をどこにも出していなかった。
    決済側が 429（連打）・503（料金の確認中）・400 を返しても、
    押した人には**何も起きない**。壊れていると思って帰る。
    同じ画面の別の決済ボタンは失敗を出しているのに、ここだけ抜けていた。
  */
  const handleCheckout = async () => {
    if (checkoutStarting) return;
    setCheckoutStarting(true);
    setPublishToast(null);
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) { trackBeginCheckout('hp', 'monthly'); window.location.href = data.url; return; }
      setPublishToast({ message: data.error || '決済ページの取得に失敗しました。もう一度お試しください。', type: 'warn' });
    } catch {
      setPublishToast({ message: '通信に失敗しました。時間をおいてもう一度お試しください。', type: 'warn' });
    } finally {
      setCheckoutStarting(false);
    }
  };

  const [upgradeLoading, setUpgradeLoading] = useState<string | null>(null);
  const [upgradeError, setUpgradeError] = useState('');
  const [deleteConfirmSiteId, setDeleteConfirmSiteId] = useState<string | null>(null);
  const [startGuideDismissed, setStartGuideDismissed] = useState(false);
  const [memberPanels, setMemberPanels] = useState<Record<string, boolean>>({});
  const [memberInputs, setMemberInputs] = useState<Record<string, string>>({});
  const [memberLists, setMemberLists] = useState<Record<string, { id: string; invited_email: string; role: string; status: string }[]>>({});
  const [memberLoading, setMemberLoading] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<Record<string, string>>({});
  const [memberErrors, setMemberErrors] = useState<Record<string, string>>({});
  const [publishToast, setPublishToast] = useState<{ message: string; type: 'success' | 'warn'; slug?: string } | null>(null);
  const [abWinnerLoading, setAbWinnerLoading] = useState<string | null>(null);
  const [qrSite, setQrSite] = useState<{ url: string; name: string } | null>(null);
  // PageSpeed
  const [pagespeedData, setPagespeedData] = useState<Record<string, { performance: number | null; seo: number | null; weight?: { seconds: number; totalBytes: number; photos: { bytes: number }[] } | null } | null>>({});
  const [pagespeedLoading, setPagespeedLoading] = useState<string | null>(null);
  // Snapshots
  const [snapshotPanels, setSnapshotPanels] = useState<Record<string, boolean>>({});
  const [snapshotLists, setSnapshotLists] = useState<Record<string, { id: string; label: string; created_at: string }[]>>({});
  const [snapshotRestoring, setSnapshotRestoring] = useState<string | null>(null);
  // AI Audit
  const [auditPanels, setAuditPanels] = useState<Record<string, boolean>>({});
  const [auditData, setAuditData] = useState<Record<string, { score: number; summary: string; items: Array<{ category: string; issue: string; suggestion: string; impact: string; score: number }> } | null>>({});
  const [auditError, setAuditError] = useState<Record<string, string>>({});
  const [auditLoading, setAuditLoading] = useState<string | null>(null);
  // Heatmap
  const [heatmapPanels, setHeatmapPanels] = useState<Record<string, boolean>>({});
  const [heatmapData, setHeatmapData] = useState<Record<string, { type: string; points?: { x: number; y: number }[]; total: number; histogram?: { depth: number; count: number; pct: number }[] } | null>>({});
  const [heatmapLoading, setHeatmapLoading] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem('laruHP_notification_sound') === '1' : false
  );
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then(reg => reg.pushManager.getSubscription())
      .then(sub => setPushEnabled(Boolean(sub))).catch(() => setPushEnabled(false));
  }, []);

  const togglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    if (pushEnabled) {
      if (await disablePushNotifications()) setPushEnabled(false);
    } else {
      const result = await requestPushPermission();
      if (result === 'granted') setPushEnabled(true);
      else setPublishToast({
        message: result === 'unsupported' ? 'この端末は通知に対応していません' : result === 'denied' ? 'ブラウザの設定で通知が許可されていません' : '通知を登録できませんでした',
        type: 'warn',
      });
    }
    setPushBusy(false);
  };

  const handleUpgrade = async (plan: string) => {
    // 何が変わるかを見せてから変える（押しただけで契約が変わっていた）
    const notes = planChangeNotes(isAdmin ? 'agency' : (profile?.plan || null), plan);
    if (notes.length && !window.confirm(notes.join('\n'))) return;
    setUpgradeLoading(plan);
    setUpgradeError('');
    const res = await fetch('/api/stripe/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, confirmed: true }),
    });
    const data = await res.json();
    if (data.ok) {
      setProfile(p => p ? { ...p, plan: data.plan } : p);
    } else {
      // Fallback to checkout flow for new subscribers
      const checkoutRes = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, confirmed: true }),
      });
      const checkoutData = await checkoutRes.json();
      if (checkoutData.url) { trackBeginCheckout(plan, 'monthly'); window.location.href = checkoutData.url; }
      else setUpgradeError('エラーが発生しました');
    }
    setUpgradeLoading(null);
  };

  const handleAbWinner = async (siteId: string, winner: 'a' | 'b') => {
    setAbWinnerLoading(siteId);
    try {
      const res = await fetch(`/api/sites/${siteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { abStats: null, abWinner: winner } }),
      });
      if (res.ok) {
        setSites(prev => prev.map(s => s.id === siteId
          ? { ...s, settings_json: { ...(s.settings_json || {}), abStats: undefined } }
          : s
        ));
        setPublishToast({ message: `バリアント ${winner.toUpperCase()} を勝者として確定しました。公開サイトにはこの版だけが出ます。`, type: 'success' });
        setTimeout(() => setPublishToast(null), 6000);
      } else {
        // 2026-09-19まで、失敗しても何も出なかった。確定したつもりでテストが続く。
        const d = await res.json().catch(() => ({}));
        setPublishToast({ message: d.error || '勝者を確定できませんでした。もう一度お試しください。', type: 'warn' });
      }
    } catch {
      setPublishToast({ message: '通信に失敗しました。もう一度お試しください。', type: 'warn' });
    } finally {
      setAbWinnerLoading(null);
    }
  };

  const handleLogout = async () => {
    // 先に、この端末の通知の登録を外す（同じ端末で別の人がログインしても、前の人宛ての通知を出さない）
    await releasePushOnSignOut();
    // この端末（このブラウザ）だけログアウトする（scope: 'local'）。既定の global は、アプリや別の端末のログインまで終わらせる（2026-11-08）。
    // 失敗（通信断など）を、ログアウトできたように見せない。
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      setPublishToast({ message: 'ログアウトできませんでした。通信を確かめて、もう一度お試しください。', type: 'warn' });
      return;
    }
    router.push('/laruHP');
  };

  const handlePagespeed = async (siteId: string) => {
    if (pagespeedLoading) return;
    setPagespeedLoading(siteId);
    try {
      const res = await fetch(`/api/sites/${siteId}/pagespeed`);
      const d = await res.json();
      // Google が混んでいて点数が無いときも、こちらで測ったページの重さは出す
      setPagespeedData(prev => ({ ...prev, [siteId]: d.mobile || d.weight ? { performance: d.mobile?.performance ?? null, seo: d.mobile?.seo ?? null, weight: d.weight ?? null } : null }));
    } catch {
      setPagespeedData(prev => ({ ...prev, [siteId]: null }));
    }
    setPagespeedLoading(null);
  };

  const handleSnapshotPanel = async (siteId: string) => {
    const open = !snapshotPanels[siteId];
    setSnapshotPanels(p => ({ ...p, [siteId]: open }));
    if (open && !snapshotLists[siteId]) {
      const res = await fetch(`/api/sites/${siteId}/versions`);
      const d = await res.json();
      setSnapshotLists(p => ({ ...p, [siteId]: d.versions || [] }));
    }
  };

  const handleSnapshotRestore = async (siteId: string, versionId: string, label: string) => {
    if (!confirm(`「${label}」の時点に復元しますか？現在のコンテンツは上書きされます。`)) return;
    setSnapshotRestoring(versionId);
    try {
      const res = await fetch(`/api/sites/${siteId}/versions/${versionId}`, { method: 'POST' });
      if (res.ok) {
        setPublishToast({ message: `「${label}」に復元しました。ビルダーで確認してください。`, type: 'success' });
        setTimeout(() => setPublishToast(null), 6000);
      } else {
        // 2026-09-19まで、失敗しても何も出なかった。「上書きされます」と言われて
        // 押したのに何も起きず、戻したはずの内容を探しに行くことになる。
        const d = await res.json().catch(() => ({}));
        setPublishToast({ message: d.error || '復元できませんでした。もう一度お試しください。', type: 'warn' });
      }
    } catch {
      setPublishToast({ message: '通信に失敗しました。もう一度お試しください。', type: 'warn' });
    } finally {
      setSnapshotRestoring(null);
    }
  };

  const handleAudit = async (siteId: string) => {
    const open = !auditPanels[siteId];
    setAuditPanels(p => ({ ...p, [siteId]: open }));
    if (open && !auditData[siteId] && auditLoading !== siteId) {
      // Check for cached audit in settings_json
      const site = sites.find(s => s.id === siteId);
      const cached = (site?.settings_json as Record<string, unknown> | null)?.last_audit;
      if (cached) { setAuditData(p => ({ ...p, [siteId]: cached as typeof auditData[string] })); return; }
      setAuditLoading(siteId);
      try {
        const res = await fetch('/api/ai/site-audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ siteId }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          // 403（契約）・429（回数）・500 を「データ無し」に潰すと、
          // 何度押しても無反応の画面になり、理由がどこにも出ない。
          setAuditError(p => ({ ...p, [siteId]: d.error || '診断できませんでした。時間をおいてお試しください。' }));
          setAuditData(p => ({ ...p, [siteId]: null }));
        } else {
          setAuditError(p => ({ ...p, [siteId]: '' }));
          setAuditData(p => ({ ...p, [siteId]: d.audit ?? null }));
        }
      } catch {
        setAuditError(p => ({ ...p, [siteId]: '通信できませんでした。時間をおいてお試しください。' }));
        setAuditData(p => ({ ...p, [siteId]: null }));
      }
      setAuditLoading(null);
    }
  };

  const handleHeatmapPanel = async (siteId: string) => {
    const open = !heatmapPanels[siteId];
    setHeatmapPanels(p => ({ ...p, [siteId]: open }));
    if (open && !heatmapData[siteId]) {
      setHeatmapLoading(siteId);
      try {
        const res = await fetch(`/api/heatmap?siteId=${siteId}&type=click`);
        const d = await res.json();
        setHeatmapData(p => ({ ...p, [siteId]: d }));
      } catch { setHeatmapData(p => ({ ...p, [siteId]: null })); }
      setHeatmapLoading(null);
    }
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
        /* 中身が空のサイトは、機能が全部並んだ編集画面ではなく
           「4つの質問」から始める画面で開く。制作画面側は、中身が空なら
           質問から始め、答えたあとはこのサイトにそのまま書き込む。 */
        // 画面が変わるので、押せない状態のままにする。
        // ここで戻すと、遷移までのわずかな間にもう一度押せてしまう。
        router.push(`/laruHP/studio?siteId=${data.site.id}`);
        return;
      }
      if (data.code === 'site_limit') {
        setShowSiteLimitModal({ limit: data.limit as number, current: data.current as number, free: !!data.free });
      } else {
        setNewSiteError(data.error || 'サイトの作成に失敗しました');
      }
      done();
    } catch {
      setNewSiteError('サイトの作成に失敗しました。もう一度お試しください。');
      done();
    }
  };

  const adminEmails = (process.env.NEXT_PUBLIC_ADMIN_EMAIL || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = adminEmails.length > 0 && adminEmails.includes(userEmail.toLowerCase());
  const effectiveStatus: string = isAdmin ? 'active' : (profile?.subscription_status || 'inactive');
  const rawPlan = profile?.plan || null;
  const effectivePlan = isAdmin ? 'hp-bot-seo' : (rawPlan === 'agency' ? 'hp-bot-seo' : rawPlan);
  // LARUbot / LARU SEO が付く契約か（lib/larubot-provision の BOT_PLANS と同じ。agency は上で hp-bot-seo に寄せてある）
  const hasBot = ['lite', 'hp-bot', 'hp-bot-seo'].includes(effectivePlan || '') && hasServiceAccess(effectiveStatus);
  const hasSeo = effectivePlan === 'hp-bot-seo' && hasServiceAccess(effectiveStatus);
  // お客様に見せる契約内容（運営アカウントは確認用に全部付き）
  const contracted = hasServiceAccess(effectiveStatus) ? hpProduct(isAdmin ? 'agency' : rawPlan) : null;
  const status = STATUS_MAP[effectiveStatus];
  // クライアントの会社：契約とお支払いは、エージェンシーの会社のもの。ここでは、お支払い・契約の案内を出さない
  const clientCompany = !!profile?.client_company;
  // その会社だけに招待された担当者：サイトを増やすのは、預かっている代理店の人（増やすボタンを出さない。API も断る）
  const clientStaff = profile?.client_company?.staff === true;
  const planSiteLimit = getSiteLimit(isAdmin ? 'agency' : rawPlan);

      const unread = contacts.filter(c => !c.read).length;
      const isPastDue = !clientCompany && profile?.subscription_status === 'past_due';
      const isCanceled = !clientCompany && profile?.subscription_status === 'canceled';
      // contract_ends_at は「いまの請求期間の終わり」で、支払うたびに翌月へ動く。
      // つまり契約中の人は毎月かならず、更新日の2週間前から
      // 「契約終了まであと◯日です」という嘘の警告を見ることになっていた。
      // 自動更新されるのだから、これは終了ではない。
      // 本当に終わるのは解約済みのときだけなので、そのときだけ出す。
      const contractEnd = profile?.contract_ends_at ? new Date(profile.contract_ends_at) : null;
      const daysLeft = contractEnd ? Math.ceil((contractEnd.getTime() - Date.now()) / 86400000) : null;
      const nearExpiry = isCanceled && daysLeft !== null && daysLeft > 0 && daysLeft <= 14;
      // 名簿に移した分（roster）は、名簿が、連絡する日の朝に知らせる
      const overdueFollowups = contacts.filter(c => !c.roster && followOver(c)).length;
      const notifs: { id: string; type: 'info' | 'warn' | 'error'; title: string; body: string; href?: string }[] = [];
      if (unread > 0) notifs.push({ id: 'unread', type: 'info', title: `未読の問い合わせが${unread}件あります`, body: '早めに確認・返信しましょう', href: '/laruHP/contacts' });
      if (overdueFollowups > 0) notifs.push({ id: 'followup', type: 'warn', title: `フォローアップ期限超過 ${overdueFollowups}件`, body: '期限を過ぎた問い合わせがあります', href: '/laruHP/contacts?overdue=1' });
      if (isPastDue) notifs.push({ id: 'pastdue', type: 'error', title: '支払いが遅延しています', body: '決済情報を更新してサービスを継続してください', href: '/laruHP/settings' });
      if (isCanceled) notifs.push({ id: 'canceled', type: 'warn', title: 'サブスクリプションが解約済みです', body: '再契約すると公開サイトを復旧できます', href: '/laruHP/settings' });
      if (nearExpiry) notifs.push({ id: 'expiry', type: 'warn', title: `ご利用できるのはあと${daysLeft}日です`, body: '解約済みのため、この日を過ぎると公開サイトが止まります', href: '/laruHP/settings' });
      if (notifs.length === 0) notifs.push({ id: 'ok', type: 'info', title: '特に通知はありません', body: 'サイトとプランは正常です' });
      const badgeCount = notifs.filter(n => n.id !== 'ok').length;

  const headerActions = (
    <div className="flex items-center gap-3">
      <button
        onClick={() => {
          const next = !soundEnabled;
          setSoundEnabled(next);
          localStorage.setItem('laruHP_notification_sound', next ? '1' : '0');
        }}
        title={soundEnabled ? '通知音: ON（クリックでOFF）' : '通知音: OFF（クリックでON）'}
        aria-label={soundEnabled ? '通知音を切る' : '通知音を入れる'}
        aria-pressed={soundEnabled}
        className={`text-sm p-2.5 rounded-lg border transition-all min-w-[40px] min-h-[40px] hidden sm:flex items-center justify-center ${soundEnabled ? 'border-sky-200 text-sky-600 bg-sky-50' : 'border-gray-200 text-gray-400 hover:text-gray-600'}`}
      >
        {soundEnabled ? <IcSound /> : <IcSoundOff />}
      </button>
      <button
        onClick={togglePush}
        disabled={pushBusy}
        title={pushEnabled ? '端末通知を解除' : 'この端末で通知を受け取る'}
        aria-label={pushEnabled ? '端末通知を解除' : 'この端末で通知を受け取る'}
        aria-pressed={pushEnabled}
        className={`text-sm p-2.5 rounded-lg border transition-all min-w-[40px] min-h-[40px] flex items-center justify-center disabled:opacity-50 ${pushEnabled ? 'border-emerald-200 text-emerald-700 bg-emerald-50' : 'border-gray-200 text-gray-400 hover:text-gray-600'}`}
      >
        {pushEnabled ? <IcBell /> : <IcBellOff />}
      </button>
      <button
        onClick={() => setShowNotifications(v => !v)}
        className="relative text-gray-500 hover:text-gray-900 transition-colors p-2.5 min-w-[40px] min-h-[40px] flex items-center justify-center"
        aria-label="通知"
      >
        <IcBell />
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
            {badgeCount}
          </span>
        )}
      </button>
      <button
        onClick={() => window.print()}
        title="KPIサマリーをPDFに出力"
        className="text-gray-500 hover:text-gray-700 text-xs border border-gray-200 hover:border-gray-300 px-2 py-1.5 rounded-md transition-all hidden sm:flex items-center gap-1"
      >
        <IcReport /><span className="hidden md:inline">レポート</span>
      </button>
      <Link href="/laruHP/settings" className="text-gray-500 hover:text-gray-900 text-xs border border-gray-200 hover:border-gray-300 px-2 py-1.5 rounded-md transition-all flex items-center gap-1">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        <span className="hidden md:inline">設定</span>
      </Link>
      <button onClick={handleLogout} className="text-gray-500 hover:text-gray-900 text-xs border border-gray-200 hover:border-gray-300 px-2 py-1.5 rounded-md transition-all flex items-center gap-1">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
        <span className="hidden md:inline">ログアウト</span>
      </button>
    </div>
  );

  return (
    <AppShell
      title="ホーム"
      lead={sites.length ? `${sites.length}件のサイト・公開中 ${sites.filter(x => x.published).length}件` : undefined}
      unreadContacts={unread}
      email={userEmail}
      actions={headerActions}
    >
    <div className="laru-touch">

      {/* ── Publish toast ── */}
      {publishToast && (
        <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 border rounded-2xl px-4 py-3 shadow-2xl ${publishToast.type === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-white border-gray-200 text-gray-700'}`}>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-2 text-sm">{publishToast.type === 'warn' ? <IcAlert /> : <IcCheck />}{publishToast.message}</span>
            <button onClick={() => setPublishToast(null)} className="text-gray-400 hover:text-gray-600 text-lg leading-none">×</button>
          </div>
          {publishToast.slug && publishToast.type === 'success' && (() => {
            const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';
            const siteUrl = `${appUrl}/hp/${publishToast.slug}`;
            const siteName = sites.find(s => s.slug === publishToast.slug)?.name || 'マイサイト';
            const tweetText = encodeURIComponent(`「${siteName}」のホームページを公開しました！\n\n#LARUHP #ホームページ作成\n${siteUrl}`);
            return (
              <div className="flex items-center gap-2 pt-1 border-t border-gray-100 w-full justify-center">
                <span className="text-xs text-gray-400">シェア：</span>
                <a href={`https://twitter.com/intent/tweet?text=${tweetText}`} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-1.5 bg-black text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-gray-800 transition-colors">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.737-8.835L1.254 2.25H8.08l4.253 5.622zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
                  X
                </a>
                <a href={`https://line.me/R/share?text=${encodeURIComponent(`「${siteName}」のHPを公開しました！ ${siteUrl}`)}`} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-1.5 bg-[#06C755] text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-[#05b34c] transition-colors">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.630 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.627-.63h2.386c.349 0 .63.285.63.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.627-.63.349 0 .631.285.631.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.630 0 .344-.281.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.070 9.436-6.975C23.176 14.393 24 12.458 24 10.314"/></svg>
                  LINE
                </a>
                <button onClick={() => navigator.clipboard.writeText(siteUrl)}
                  className="flex items-center gap-1.5 bg-gray-100 text-gray-700 text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-gray-200 transition-colors">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                  URL
                </button>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── Fetch error banner ── */}
      {fetchError && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 bg-amber-50 border border-amber-300 text-amber-800 rounded-xl px-4 py-3 shadow-lg text-sm max-w-sm w-full mx-4">
          <span className="flex flex-1 items-center gap-2"><IcAlert />{fetchError}</span>
          <button onClick={() => window.location.reload()} className="text-xs font-bold text-amber-700 hover:text-amber-900 whitespace-nowrap">再読込</button>
          <button onClick={() => setFetchError('')} className="text-amber-400 hover:text-amber-700 text-lg leading-none">×</button>
        </div>
      )}

      {/* ── Delete undo toast ── */}
      {deleteToast && (
        <div className={`fixed ${publishToast ? 'bottom-24' : 'bottom-6'} left-1/2 -translate-x-1/2 z-[100] flex flex-col gap-1.5 bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-2xl min-w-[280px] transition-all`}>
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600 flex-1">「{deleteToast.site.name}」を削除しました</span>
            <span className="text-xs font-bold text-gray-400 tabular-nums w-4 text-right">{deleteCountdown}</span>
            <button
              onClick={handleUndoDelete}
              className="text-sm font-bold text-sky-600 hover:text-sky-500 transition-colors whitespace-nowrap"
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

      {/* ── Header ── */}
      {/* ── Notification Center ── */}
          {showNotifications && (
            <div className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)}>
              <div className="absolute top-14 right-4 sm:right-6 w-80 bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
                  <span className="font-bold text-sm text-gray-900">通知</span>
                  {badgeCount > 0 && <span className="text-[10px] bg-red-50 text-red-600 border border-red-200 px-2 py-0.5 rounded-full font-bold">{badgeCount}件</span>}
                </div>
                <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
                  {notifs.map(n => (
                    <div key={n.id} className="px-4 py-3 hover:bg-sky-50 transition-colors">
                      <div className="flex items-start gap-2.5">
                        <span className={`flex-shrink-0 mt-0.5 text-base ${n.type === 'error' ? 'text-red-600' : n.type === 'warn' ? 'text-yellow-600' : n.id === 'ok' ? 'text-gray-400' : 'text-sky-600'}`}>
                          {n.type === 'error' || n.type === 'warn' ? <IcAlert /> : n.id === 'ok' ? <IcCheck /> : <IcInfo />}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className={`text-xs font-semibold ${n.id === 'ok' ? 'text-gray-400' : 'text-gray-900'}`}>{n.title}</div>
                          <div className="text-[11px] text-gray-500 mt-0.5">{n.body}</div>
                          {n.href && <Link href={n.href} onClick={() => setShowNotifications(false)} className="text-[10px] text-sky-600 hover:text-sky-500 mt-1 inline-block transition-colors">確認する →</Link>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

      <div className="mx-auto w-full max-w-[1200px]">

        {/* 並びの決めごと（2026-09-17）:
            入ってすぐ目に入るのは「いま何をすればいいか」と「自分のサイト」。
            契約・検索連携・紹介は毎日見るものではないので、サイト一覧より下に置く。
            機能への近道（ビルダー/問い合わせ/ブログ/SEO）は左の道しるべにあるので、ここには出さない。 */}
        {/* ── Banners ── */}
        {paymentBanner === 'success' && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-4 mb-6">
            <div className="flex items-start gap-3 mb-3">
              <div className="w-7 h-7 rounded-full bg-emerald-100 flex items-center justify-center flex-shrink-0 text-emerald-700 mt-0.5">
                <IcCheck />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-emerald-700 text-sm">お支払いが完了しました！</p>
                <p className="text-gray-600 text-xs mt-0.5">
                  {effectivePlan === 'lite' && 'HP + LARUbot Lite プランが有効になりました。LARUbot は公開中のサイトへ自動で設置されます。'}
                  {effectivePlan === 'hp-bot' && 'HP + Bot Standard プランが有効になりました。LARUbot は公開中のサイトへ自動で設置されます。'}
                  {effectivePlan === 'hp-bot-seo' && 'HP + Bot + SEO プランが有効になりました。LARUbot と LARU SEO の記事一覧は、公開中のサイトへ自動で設置されます。'}
                  {effectivePlan === 'agency' && 'エージェンシープランが有効になりました。無制限のサイト・全機能をご利用ください。'}
                  {!['lite','hp-bot','hp-bot-seo','agency'].includes(effectivePlan || '') && 'LARU HP へようこそ。サイトを作成してすぐに公開できます。'}
                </p>
              </div>
              <button onClick={() => setPaymentBanner(null)} className="text-gray-400 hover:text-gray-900 flex-shrink-0 text-lg leading-none">×</button>
            </div>
            {effectivePlan && effectivePlan !== 'hp' && (
              <div className="flex flex-wrap gap-2">
                {['lite','hp-bot-seo','agency'].includes(effectivePlan) && (
                  <Link href="/laruHP/studio" className="text-[11px] bg-emerald-600 text-white font-bold px-3 py-1.5 rounded-lg hover:bg-emerald-500 transition-colors">
                    ビルダーを開く →
                  </Link>
                )}
                {['hp-bot-seo','agency'].includes(effectivePlan) && (
                  <Link href="/laruHP/blog" className="text-[11px] bg-white border border-emerald-300 text-emerald-700 font-semibold px-3 py-1.5 rounded-lg hover:bg-emerald-50 transition-colors">
                    AI ブログ生成
                  </Link>
                )}
                {['hp-bot-seo','agency'].includes(effectivePlan) && (
                  <Link href="/laruHP/seo" className="text-[11px] bg-white border border-emerald-300 text-emerald-700 font-semibold px-3 py-1.5 rounded-lg hover:bg-emerald-50 transition-colors">
                    SEO設定
                  </Link>
                )}
                {effectivePlan === 'agency' && (
                  <Link href="/laruHP/newsletter" className="text-[11px] bg-white border border-emerald-300 text-emerald-700 font-semibold px-3 py-1.5 rounded-lg hover:bg-emerald-50 transition-colors">
                    ニュースレター
                  </Link>
                )}
              </div>
            )}
          </div>
        )}
        {paymentBanner === 'upgraded' && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-4 mb-6">
            <div className="flex items-start gap-3">
              <div className="w-7 h-7 rounded-full bg-emerald-100 flex items-center justify-center flex-shrink-0 text-emerald-700 mt-0.5">
                <IcCheck />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-emerald-700 text-sm">プランを変更しました！</p>
                <p className="text-gray-600 text-xs mt-0.5">
                  差額は日割りで計算され、次回請求に反映されます（新規契約にはなりません）。
                  {['lite', 'hp-bot', 'hp-bot-seo', 'agency'].includes(effectivePlan || '') && ' LARUbot は公開中のサイトへ自動で設置されます。'}
                </p>
              </div>
              <button onClick={() => setPaymentBanner(null)} className="text-gray-400 hover:text-gray-900 flex-shrink-0 text-lg leading-none">×</button>
            </div>
          </div>
        )}
        {paymentBanner === 'canceled' && (
          <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3.5 mb-6">
            <div className="w-7 h-7 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0 text-amber-600 mt-0.5">
              <IcInfo />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-amber-600 text-sm">お支払いをキャンセルしました</p>
              <p className="text-gray-600 text-xs mt-0.5">いつでも「初月無料で始める」からサブスクを開始できます。</p>
            </div>
            <button onClick={() => setPaymentBanner(null)} className="text-gray-400 hover:text-gray-900 flex-shrink-0 text-lg leading-none">×</button>
          </div>
        )}
        {effectiveStatus === 'past_due' && !clientCompany && (
          <div className="flex items-start gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3.5 mb-6">
            <div className="w-7 h-7 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 text-red-600 mt-0.5">
              <IcAlert />
            </div>
            <div className="flex-1">
              <p className="font-semibold text-red-600 text-sm">お支払いに問題が発生しています</p>
              <p className="text-gray-600 text-xs mt-0.5">決済に失敗しました。「支払い情報を更新する」から支払い方法を更新してください。</p>
            </div>
          </div>
        )}

        {/* ── Churn alert: 7-day unpublished ── */}
        {!loading && (() => {
          const stale = sites.filter(s => !s.published && (Date.now() - new Date(s.created_at).getTime()) > 7 * 86400000);
          if (stale.length === 0) return null;
          const daysSince = Math.floor((Date.now() - new Date(stale[0].created_at).getTime()) / 86400000);
          return (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3.5 mb-6 flex items-start gap-3">
              <span className="flex-shrink-0 mt-0.5 text-amber-700"><IcAlert /></span>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-amber-800 mb-0.5">「{stale[0].name}」を作成してから{daysSince}日が経ちました</div>
                <p className="text-xs text-amber-700 leading-relaxed">サイトがまだ非公開です。内容を確認し、準備ができたら公開へ進んでください。不明な点があればサポートへご連絡ください。</p>
              </div>
              <a href={`/laruHP/studio?siteId=${stale[0].id}`}
                className="flex-shrink-0 text-xs font-bold text-amber-700 hover:text-amber-600 border border-amber-300 bg-amber-100 hover:bg-amber-200 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap">
                公開する →
              </a>
            </div>
          );
        })()}

        {/* ── Getting Started ── */}
        {!loading && !startGuideDismissed && (() => {
          /*
            ここは「次に何をすればいいか」を出す場所なのに、押せない項目が並んでいた。

            1番目の「サイトを作成」は、**どの状態でも押せなかった。**
              サイトが0件 … href が undefined。リンクにならない
              1件以上     … done になるので、そもそもリンクとして出さない
            いちばん必要な、まだ何も無い人のときに、ただの灰色の文字だった。

            「サイトを公開」と「独自ドメインを設定」は /laruHP/dashboard、
            つまり**いま見ているこのページ**を指していた。押しても何も起きない。

            未完了の項目は、その作業ができる場所へ連れて行くこと。
          */
          const firstSite = sites[0]?.id;
          const steps = [
            { label: 'サイトを作成', done: sites.length > 0, href: '/laruHP/studio' },
            { label: 'サイトを公開', done: sites.some(s => s.published),
              href: firstSite ? `/laruHP/studio?siteId=${firstSite}&step=edit` : '/laruHP/studio' },
            ...(clientCompany ? [] : [{ label: 'プランを契約', done: effectiveStatus === 'active', href: '/laruHP/plans' }]),
            { label: '独自ドメインを設定', done: sites.some(s => s.custom_domain), href: '/laruHP/domains' },
            { label: '問い合わせを受け取る', done: contacts.length > 0, href: '/laruHP/contacts' },
          ];
          const doneCount = steps.filter(s => s.done).length;
          if (doneCount === steps.length) return null;
          const pct = Math.round((doneCount / steps.length) * 100);
          return (
            <div className="bg-white border border-gray-200 shadow-sm rounded-xl p-5 mb-6">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">はじめてガイド</h3>
                  <p className="text-gray-400 text-xs mt-0.5">{doneCount}/{steps.length} 完了</p>
                </div>
                <button onClick={() => setStartGuideDismissed(true)} className="text-gray-300 hover:text-gray-500 text-lg leading-none transition-colors">×</button>
              </div>
              <div className="w-full h-1.5 bg-gray-100 rounded-full mb-4 overflow-hidden">
                <div className="h-full bg-sky-500 rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
              </div>
              <div className="grid gap-2 min-[560px]:grid-cols-2 lg:grid-cols-5">
                {steps.map((step, i) => (
                  <div key={i} className={`flex items-center gap-2 text-xs rounded-lg px-3 py-2 border transition-colors ${step.done ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-gray-50 border-gray-200 text-gray-500'}`}>
                    <span className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 text-[10px] font-bold ${step.done ? 'bg-emerald-500 text-white' : 'bg-gray-200 text-gray-400'}`}>
                      {step.done ? '✓' : i + 1}
                    </span>
                    {!step.done && step.href ? (
                      <Link href={step.href} className="[text-wrap:balance] hover:text-sky-600 transition-colors">{step.label}</Link>
                    ) : (
                      <span className="[text-wrap:balance]">{step.label}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {/* ── Weekly summary banner ── */}
        {weekSummary && !weekSummaryDismissed && (weekSummary.pvThisWeek > 0 || weekSummary.contactsThisWeek > 0) && (
          <div className="bg-gradient-to-r from-sky-50 to-indigo-50 border border-sky-200 rounded-xl px-4 py-3.5 mb-6 flex items-start gap-4">
            <div className="flex-shrink-0 text-sky-700"><IcChart /></div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-sky-900 text-sm mb-1">先週のサマリー</p>
              <div className="flex gap-4 flex-wrap">
                <span className="text-xs text-sky-700">PV <span className="font-bold text-sky-900">{weekSummary.pvThisWeek.toLocaleString()}</span></span>
                <span className="text-xs text-sky-700">問い合わせ <span className="font-bold text-sky-900">{weekSummary.contactsThisWeek}</span>件</span>
                {weekSummary.contactsLastWeek > 0 && (() => {
                  const diff = weekSummary.contactsThisWeek - weekSummary.contactsLastWeek;
                  const pct = Math.round(Math.abs(diff) / weekSummary.contactsLastWeek * 100);
                  const up = diff >= 0;
                  return (
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${up ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                      {up ? '▲' : '▼'} {pct}%
                    </span>
                  );
                })()}
              </div>
            </div>
            <button
              onClick={() => {
                setWeekSummaryDismissed(true);
                localStorage.setItem('laruHP_dashboard_week_summary_seen', new Date().toISOString());
              }}
              className="text-sky-400 hover:text-sky-700 text-lg flex-shrink-0"
            >
              ×
            </button>
          </div>
        )}

        {/* ── Insight Cards ── */}
        {loading && (
          <div className="flex gap-3 overflow-x-auto pb-1">
            {[
              { icon: 'chart', label: '訪問数（7日間）' },
              { icon: 'inbox', label: '問い合わせ' },
            ].map((item, i) => (
              <div key={i} className="flex-shrink-0 w-64 bg-white border border-gray-200 rounded-2xl p-4 animate-pulse">
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-gray-300">{item.icon === 'chart' ? <IcChart /> : <IcInbox />}</span>
                  <span className="text-xs font-semibold text-gray-300">{item.label}</span>
                </div>
                <div className="h-3.5 bg-gray-100 rounded w-3/4 mb-2" />
                <div className="h-3 bg-gray-100 rounded w-full mb-1" />
                <div className="h-3 bg-gray-100 rounded w-2/3" />
              </div>
            ))}
          </div>
        )}
        {/* LARUbot で決めた「料金を変える日」が近い・来ているサイト */}
        {!loading && <PriceDayCards sites={sites.filter(s => s.published || isBookingOnly(s.settings_json))} />}
        {!loading && (() => {
          const publishedSites = sites.filter(s => s.published);
          const unpublishedSites = sites.filter(s => !s.published);
          const totalContacts = contacts.length;
          const unreadContacts = contacts.filter(c => !c.read).length;
          const totalViews = Object.values(analytics['7'] || {}).reduce((sum: number, v) => {
            const arr = v as { views: number }[];
            return sum + (Array.isArray(arr) ? arr.reduce((s, d) => s + (d.views || 0), 0) : 0);
          }, 0);

          const tips: { icon: DashboardIconName; title: string; body: string; href?: string; cta?: string }[] = [];

          if (unpublishedSites.length > 0) {
            tips.push({
              icon: 'publish',
              title: 'サイトを公開しましょう',
              body: `「${unpublishedSites[0].name}」がまだ非公開です。公開すると、訪問者が見られる状態になりアクセスの記録も始まります。`,
              href: `/laruHP/studio?siteId=${unpublishedSites[0].id}`,
              cta: 'ビルダーを開く',
            });
          }

          if (publishedSites.length > 0 && totalViews === 0) {
            tips.push({
              icon: 'search',
              title: 'Google Search Consoleを連携しよう',
              body: '検索順位・クリック数をダッシュボードで確認できます。連携は設定画面から2分で完了。',
              href: '/laruHP/settings?tab=integrations#gsc',
              cta: '設定する',
            });
          }

          if (unreadContacts > 0) {
            tips.push({
              icon: 'message',
              title: `未読のお問い合わせが${unreadContacts}件あります`,
              body: '内容と希望日時を確認し、対応状況を更新すると未対応のまま残るのを防げます。',
              href: '/laruHP/contacts',
              cta: '確認する',
            });
          }

          if (publishedSites.length > 0 && totalContacts === 0) {
            tips.push({
              icon: 'announce',
              title: 'CTAボタンのテキストを見直す',
              body: 'ボタンを押したあと何が起きるか分かる、具体的な文言になっているか確認しましょう。',
              href: `/laruHP/studio?siteId=${publishedSites[0].id}`,
              cta: 'ビルダーを開く',
            });
          }

          if (tips.length === 0) return null;
          return (
            <div className="mb-6">
              <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-3">今週のアドバイス</div>
              <div className="space-y-3">
                {tips.slice(0, 2).map((tip, i) => (
                  <div key={i} className="bg-white border border-gray-200 rounded-xl px-4 py-3.5 flex items-start gap-3 shadow-sm hover:border-sky-200 transition-colors">
                    <span className="flex-shrink-0 mt-0.5 text-sky-700"><DashboardIcon name={tip.icon} /></span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-gray-900 mb-0.5">{tip.title}</div>
                      <p className="text-xs text-gray-500 leading-relaxed">{tip.body}</p>
                    </div>
                    {tip.href && tip.cta && (
                      <a href={tip.href} className="flex-shrink-0 text-xs font-bold text-sky-600 hover:text-sky-500 border border-sky-200 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap">
                        {tip.cta}
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {/* ── Plan upgrade nudge ── */}
        {upgradeError && <p className="text-red-600 text-xs mb-3">{upgradeError}</p>}
        {effectiveStatus === 'active' && effectivePlan === 'hp' && (
          <div className="grid sm:grid-cols-2 gap-3 mb-6">
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center text-[11px] font-bold text-indigo-700 flex-shrink-0">LB</div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm text-gray-900 mb-0.5">LARUbot AI チャットボット</div>
                <p className="text-gray-500 text-xs leading-relaxed mb-2">サイトに来た人の質問に、AIチャットが24時間答えます。公開中のサイトへ自動で設置されます。</p>
                <button onClick={() => handleUpgrade('hp-bot')} disabled={upgradeLoading === 'hp-bot'}
                  className="text-indigo-600 hover:text-indigo-500 text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                  {upgradeLoading === 'hp-bot' ? '処理中...' : 'HP + Bot Standard へ変更する →'}
                </button>
              </div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-[11px] font-bold text-emerald-700 flex-shrink-0">SEO</div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm text-gray-900 mb-0.5">LARU SEO AIブログ自動生成</div>
                <p className="text-gray-500 text-xs leading-relaxed mb-2">AIがSEO記事を作り、公開中のサイトの記事一覧へ自動で載せます。</p>
                <button onClick={() => handleUpgrade('hp-bot-seo')} disabled={upgradeLoading === 'hp-bot-seo'}
                  className="text-emerald-600 hover:text-emerald-500 text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                  {upgradeLoading === 'hp-bot-seo' ? '処理中...' : 'HP + Bot + SEO へ変更する →'}
                </button>
              </div>
            </div>
          </div>
        )}
        {effectiveStatus === 'active' && effectivePlan === 'hp-bot' && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start gap-3 mb-6">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-[11px] font-bold text-emerald-700 flex-shrink-0">SEO</div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm text-gray-900 mb-0.5">LARU SEO — AIブログで検索流入を自動化</div>
              <p className="text-gray-500 text-xs leading-relaxed mb-2">AIがSEO記事を作り、公開中のサイトの記事一覧へ自動で載せます。</p>
              <button onClick={() => handleUpgrade('hp-bot-seo')} disabled={upgradeLoading === 'hp-bot-seo'}
                className="text-emerald-600 hover:text-emerald-500 text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                {upgradeLoading === 'hp-bot-seo' ? '処理中...' : 'HP + Bot + SEO へ変更する →'}
              </button>
            </div>
          </div>
        )}
        {effectiveStatus === 'active' && effectivePlan === 'lite' && (
          <div className="grid sm:grid-cols-2 gap-3 mb-6">
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center text-[11px] font-bold text-indigo-700 flex-shrink-0">SEO</div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm text-gray-900 mb-0.5">LARU SEO AIブログ自動生成</div>
                <p className="text-gray-500 text-xs leading-relaxed mb-2">AIがSEO記事を作り、公開中のサイトの記事一覧へ自動で載せます。</p>
                <button onClick={() => handleUpgrade('hp-bot-seo')} disabled={upgradeLoading === 'hp-bot-seo'}
                  className="text-indigo-600 hover:text-indigo-500 text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                  {upgradeLoading === 'hp-bot-seo' ? '処理中...' : 'HP + Bot + SEO へ変更する →'}
                </button>
              </div>
            </div>
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-purple-100 flex items-center justify-center text-[11px] font-bold text-purple-700 flex-shrink-0">代理</div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm text-gray-900 mb-0.5">エージェンシープラン</div>
                <p className="text-gray-500 text-xs leading-relaxed mb-2">複数クライアントのサイトを一元管理。サブアカウント・ホワイトラベル対応。</p>
                <button onClick={() => handleUpgrade('agency')} disabled={upgradeLoading === 'agency'}
                  className="text-purple-600 hover:text-purple-500 text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                  {upgradeLoading === 'agency' ? '処理中...' : 'エージェンシーへ変更する →'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── New site error ── */}
        {newSiteError && (
          <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4 text-sm text-red-600">
            <IcAlert />
            {newSiteError}
            <button onClick={() => setNewSiteError('')} className="ml-auto text-red-400 hover:text-red-600 text-lg leading-none">×</button>
          </div>
        )}

        {/* ── Sites Header ── */}
        <div className="mb-5">
          <div className="flex justify-between items-center mb-2.5" data-tour="sites">
            <div>
              <h2 className="text-xl font-bold text-gray-900">マイサイト</h2>
              {!loading && sites.length > 0 && (() => {
                const limit = planSiteLimit;
                return (
                  <p className="text-gray-500 text-xs mt-0.5">
                    {sites.length}{limit < 999 ? `/${limit}` : ''}件 · 公開中 {sites.filter(s => s.published).length}件
                  </p>
                );
              })()}
            </div>
            {!clientStaff && <button
              data-tour="new-site"
              onClick={handleNewSite}
              disabled={creatingSite}
              aria-busy={creatingSite}
              className="flex items-center gap-1.5 bg-sky-600 text-white font-bold text-xs px-4 py-2 rounded-lg hover:bg-sky-500 transition-all flex-shrink-0 disabled:opacity-60 disabled:cursor-wait disabled:hover:bg-sky-600"
            >
              <IcPlus />
              <span className="hidden sm:inline">{creatingSite ? '作成中…' : '新しいサイト'}</span>
              <span className="sm:hidden">{creatingSite ? '作成中…' : '作成'}</span>
              {!loading && planSiteLimit < 999 && (
                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ml-0.5 ${sites.length >= planSiteLimit ? 'bg-red-400/30 text-red-200' : 'bg-white/20 text-white'}`}>
                  {sites.length}/{planSiteLimit}
                </span>
              )}
            </button>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-x-5 gap-y-4">
          </div>
        </div>

        {/* ── Grid ── */}
        {loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { label: 'サイト名を読み込み中...', sub: '公開状態を確認中' },
              { label: 'サイト名を読み込み中...', sub: 'アクセス数を確認中' },
              { label: 'サイト名を読み込み中...', sub: '問い合わせを確認中' },
            ].map((item, i) => (
              <div key={i} className="bg-white border border-gray-200 shadow-sm rounded-xl overflow-hidden animate-pulse">
                <div className="h-32 bg-gray-100 flex items-end px-4 pb-3">
                  <span className="text-[10px] text-gray-300 font-semibold">プレビュー読み込み中...</span>
                </div>
                <div className="p-4 space-y-3">
                  <div className="h-3.5 bg-gray-100 rounded w-2/3">
                    <span className="sr-only">{item.label}</span>
                  </div>
                  <div className="h-3 bg-gray-100 rounded w-1/3" />
                  <div className="flex gap-2 pt-1">
                    <div className="h-8 bg-gray-100 rounded-lg flex-1" />
                    <div className="h-8 bg-gray-100 rounded-lg w-14" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : sites.length === 0 && clientStaff ? (
          <div className="py-12 border border-gray-200 border-dashed rounded-2xl text-center px-6 bg-white">
            <p className="text-gray-700 text-sm leading-relaxed">まだサイトがありません。サイトを作るのは、サイトを預かっている代理店の方です。できあがると、ここに出ます。</p>
          </div>
        ) : sites.length === 0 ? (
          <>
          <div className="flex flex-col items-center justify-center py-16 sm:py-20 border border-gray-200 border-dashed rounded-2xl text-center px-6 bg-white">
            <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center mb-5">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-gray-400">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
                <line x1="16" y1="13" x2="8" y2="13"/>
                <line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
            </div>
            <h3 className="text-lg font-bold mb-2 text-gray-900">最初のサイトを作りましょう</h3>
            <p className="text-gray-600 text-sm mb-1.5 leading-relaxed"><Cut>4つの質問に答えると、</Cut><Cut>業種に合う構成と</Cut><Cut>完成イメージから</Cut><Cut>制作を始められます。</Cut></p>
            <p className="text-gray-500 text-xs mb-6"><Cut>クレジットカード不要・</Cut><Cut>今すぐ無料で試せます</Cut></p>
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
                    <span className="text-[10px] leading-snug text-gray-500 font-medium">{s.label.split('|').map((x) => <Cut key={x}>{x}</Cut>)}</span>
                  </div>
                  {i < arr.length - 1 && <div className="hidden min-[430px]:block w-6 h-px bg-gray-300 mt-4" />}
                </div>
              ))}
            </div>
            <Link
              href="/laruHP/studio"
              className="inline-flex items-center gap-2 whitespace-nowrap bg-sky-600 text-white font-bold text-sm px-4 min-[360px]:px-6 py-3.5 rounded-xl hover:bg-sky-500 hover:scale-105 transition-all shadow-sm"
            >
              <IcSparkle />
              4つの質問から作りはじめる
            </Link>
            <div className="mt-3">
              <Link href="/laruHP/studio" className="text-[12px] text-gray-500 underline hover:text-gray-800">
                <span><Cut>業種や特徴を細かく入力して、</Cut><Cut>AIに下書きを作らせる</Cut></span>
              </Link>
            </div>
            <p className="text-gray-500 text-[11px] mt-4"><Cut>初月無料・最低利用期間6ヶ月・</Cut><Cut>完成像を確認して公開</Cut></p>
          </div>
          <BlogEntry />
          </>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {sites.map(site => {
              const gradient = INDUSTRY_GRADIENT[site.industry || ''] || 'from-slate-100 to-slate-200';
              return (
                <div key={site.id} className="bg-white border border-gray-200 shadow-sm rounded-xl overflow-hidden hover:border-sky-200 transition-all flex flex-col">

                  {/* カードの面（components/laruhp/SiteThumb）。
                      実物を出す試みは本番で描かれず、白い四角になったので戻してある。
                      経緯と次にやることは SiteThumb.tsx の頭に書いた。 */}
                  <div className="relative overflow-hidden">
                    <SiteThumb name={site.name} gradient={gradient} />
                    {shortIndustry(site) && (
                      <span className="absolute bottom-2.5 left-3 text-[9px] font-semibold text-gray-500 tracking-widest uppercase">
                        {shortIndustry(site)}
                      </span>
                    )}
                    <div className={`absolute top-3 right-3 flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      site.published || isBookingOnly(site.settings_json) ? 'bg-green-100 text-green-700' : 'bg-white/60 text-gray-500'
                    }`}>
                      <span className={`w-1 h-1 rounded-full ${site.published || isBookingOnly(site.settings_json) ? 'bg-green-600' : 'bg-gray-400'}`} />
                      {site.published ? '公開中' : isBookingOnly(site.settings_json) ? '予約のページだけ公開中' : '非公開'}
                    </div>
                    {site.published && site.slug && (
                      <button
                        onClick={() => handleCopyUrl(site.slug!, site.id)}
                        className="absolute bottom-2.5 right-2.5 flex items-center gap-1 text-[9px] bg-white/70 hover:bg-white/90 border border-gray-200 px-2 py-1 rounded-md transition-all text-gray-600"
                      >
                        {copied === site.id ? <IcCheck /> : <IcCopy />}
                        {copied === site.id ? 'コピー済み' : 'URLコピー'}
                      </button>
                    )}
                    {!site.published && (
                      <button
                        onClick={() => handlePublish(site.id)}
                        disabled={publishing === site.id}
                        className="absolute bottom-2.5 right-2.5 flex items-center gap-1 text-[9px] bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed px-2.5 py-1.5 rounded-md transition-all text-white font-bold shadow-sm"
                      >
                        <DashboardIcon name="publish" size={11} />{publishing === site.id ? '公開中...' : '公開する'}
                      </button>
                    )}
                  </div>

                  {/* Content */}
                  <div className="p-4 flex flex-col flex-1 gap-3">
                    <div>
                      <h3 className="font-semibold text-gray-900 text-sm truncate">{site.name}</h3>
                      <div className="flex items-center gap-2.5 mt-1">
                        {editingSlug === site.id ? (
                          <div className="flex items-center gap-1 flex-1 min-w-0">
                            <span className="text-gray-400 text-[10px] font-mono flex-shrink-0">/hp/</span>
                            <input
                              type="text"
                              value={slugInput}
                              onChange={e => { setSlugInput(cleanSiteSlugInput(e.target.value)); setSlugError(''); }}
                              onKeyDown={e => { if (e.key === 'Enter') handleSaveSlug(site.id); if (e.key === 'Escape') setEditingSlug(null); }}
                              className="flex-1 min-w-0 bg-white border border-gray-200 rounded px-1.5 py-0.5 text-[10px] font-mono text-gray-900 focus:outline-none focus:border-sky-500"
                              autoFocus
                              placeholder="my-site"
                            />
                            <button onClick={() => handleSaveSlug(site.id)} disabled={savingSlug} className="text-[9px] bg-sky-600 hover:bg-sky-500 px-1.5 py-0.5 rounded text-white font-bold disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0">{savingSlug ? '…' : '保存'}</button>
                            <button onClick={() => setEditingSlug(null)} className="text-[9px] text-gray-400 hover:text-gray-600 flex-shrink-0">✕</button>
                            {slugError && <span className="text-[9px] text-red-600 flex-shrink-0">{slugError}</span>}
                          </div>
                        ) : site.slug && isAutoSiteSlug(site.slug) ? (
                          /* 自動で付いた値。お客様に配るURLなので、本人に決めてもらう。
                             指で触る画面には hover が無いので、鉛筆を出さずに文字で出す。 */
                          <button
                            onClick={() => startEditSlug(site)}
                            className="flex min-w-0 items-center gap-1.5 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 hover:bg-amber-100 transition-colors"
                          >
                            <span className="flex-shrink-0 whitespace-nowrap">URLを決める</span>
                            <span className="font-mono font-normal text-amber-600 truncate min-w-0">/hp/{site.slug}</span>
                          </button>
                        ) : site.slug ? (
                          <button onClick={() => startEditSlug(site)} className="flex items-center gap-1 group/slug">
                            <span className="text-gray-500 text-[10px] font-mono truncate">/hp/{site.slug}</span>
                            <span className="text-gray-400 opacity-60 group-hover/slug:opacity-100 transition-opacity"><IcEdit /></span>
                          </button>
                        ) : (
                          <button onClick={() => startEditSlug(site)} className="text-gray-400 text-[10px] hover:text-gray-600 transition-colors">URLを設定 →</button>
                        )}
                        {site.published && site.view_count > 0 && (() => {
                          const d7 = analytics['7']?.[site.id];
                          let trend: 'up' | 'down' | 'flat' | null = null;
                          if (d7 && d7.length >= 4) {
                            const half = Math.floor(d7.length / 2);
                            const first = d7.slice(0, half).reduce((s, v) => s + v.views, 0);
                            const second = d7.slice(half).reduce((s, v) => s + v.views, 0);
                            if (second > first * 1.1) trend = 'up';
                            else if (second < first * 0.9) trend = 'down';
                            else trend = 'flat';
                          }
                          return (
                            <span className="flex items-center gap-1 text-gray-500 text-[10px] flex-shrink-0">
                              <IcEye />
                              {site.view_count.toLocaleString()}
                              {trend && (
                                <span className={trend === 'up' ? 'text-green-500' : trend === 'down' ? 'text-red-400' : 'text-gray-400'} title="7日間トレンド">
                                  {trend === 'up' ? '増加' : trend === 'down' ? '減少' : '横ばい'}
                                </span>
                              )}
                            </span>
                          );
                        })()}
                      </div>
                      {(() => {
                        const staleDays = (Date.now() - new Date(site.updated_at).getTime()) / 86400000;
                        const isStale = staleDays > 30;
                        return (
                          <p className={`text-[10px] mt-0.5 flex items-center gap-1 ${isStale ? 'text-amber-500' : 'text-gray-400'}`}>
                            {isStale ? <IcAlert /> : <IcEdit />} 更新 {relativeTime(site.updated_at)}
                            {isStale && <span className="text-[9px] bg-amber-50 border border-amber-200 text-amber-600 px-1 py-0 rounded">更新推奨</span>}
                          </p>
                        );
                      })()}
                    </div>

                    {/* アクセス解析グラフ */}
                    {(() => {
                      const sp = (analyticsPeriods[site.id] ?? '7') as '7' | '30' | 'all';
                      const siteData = analytics[sp]?.[site.id];
                      if (!site.published || !siteData) return null;
                      return (
                        <div className="bg-sky-50 border border-sky-100 rounded-lg px-3 pt-2 pb-1.5">
                          <div className="flex items-center justify-between mb-1.5">
                            <div className="flex items-center gap-1">
                              {(['7', '30', 'all'] as const).map(p => (
                                <button
                                  key={p}
                                  onClick={() => {
                                    setAnalyticsPeriods(prev => ({ ...prev, [site.id]: p }));
                                    if (!analytics[p]) fetchAnalytics(p);
                                  }}
                                  className={`text-[9px] px-1.5 py-0.5 rounded transition-all ${sp === p ? 'bg-sky-100 text-sky-700' : 'text-gray-400 hover:text-gray-600'}`}
                                >
                                  {p === '7' ? '7日' : p === '30' ? '30日' : '全期間'}
                                </button>
                              ))}
                              {analyticsLoading && (
                                <svg className="animate-spin text-gray-400 ml-0.5" width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[9px] text-gray-400">
                                {siteData.reduce((s: number, d: DayView) => s + d.views, 0).toLocaleString()} PV
                              </span>
                              <button
                                onClick={() => downloadCsv(site.name, siteData)}
                                title="CSVでダウンロード"
                                className="text-[9px] text-sky-500 hover:text-sky-700 border border-sky-200 hover:border-sky-400 px-1.5 py-0.5 rounded transition-all"
                              >
                                CSV
                              </button>
                            </div>
                          </div>
                          <MiniChart data={siteData} />
                        </div>
                      );
                    })()}

                    {/* 問い合わせ件数 */}
                    {(() => {
                      const siteContacts = contacts.filter(c => c.site_id === site.id);
                      const total = siteContacts.length;
                      const unread = siteContacts.filter(c => !c.read).length;
                      if (total === 0) return null;
                      return (
                        <Link href={`/laruHP/contacts?site=${site.id}`}
                          className="flex items-center justify-between bg-sky-50 border border-sky-100 rounded-lg px-3 py-2 hover:border-sky-200 transition-all">
                          <div className="flex items-center gap-2">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-gray-400 flex-shrink-0"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
                            <span className="text-[10px] text-gray-500">問い合わせ</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-gray-600 font-semibold">{total}件</span>
                            {unread > 0 && (
                              <span className="bg-sky-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">{unread}未読</span>
                            )}
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-gray-400"><polyline points="9 18 15 12 9 6"/></svg>
                          </div>
                        </Link>
                      );
                    })()}

                    {/* A/B test results */}
                    {(() => {
                      const abStats = site.settings_json?.abStats as { a?: number; b?: number } | undefined;
                      if (!abStats || (!abStats.a && !abStats.b)) return null;
                      const total = (abStats.a || 0) + (abStats.b || 0);
                      const pctA = total > 0 ? Math.round((abStats.a || 0) / total * 100) : 50;
                      const pctB = 100 - pctA;
                      const winnerHint = pctA > pctB ? 'A' : pctB > pctA ? 'B' : null;
                      return (
                        <div className="bg-white border border-gray-200 rounded-lg p-2.5">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-[10px] font-semibold text-gray-500">A/Bテスト結果</span>
                            <span className="text-[9px] text-gray-400">{total}件のサンプル</span>
                          </div>
                          <div className="flex gap-1.5 mb-1.5">
                            <div className="flex-1 bg-sky-100 rounded h-5 relative overflow-hidden">
                              <div className="absolute inset-y-0 left-0 bg-sky-300 rounded" style={{ width: `${pctA}%` }} />
                              <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-sky-700">A: {pctA}%{winnerHint === 'A' && <span className="ml-1 rounded bg-sky-50 px-1">優勢</span>}</span>
                            </div>
                            <div className="flex-1 bg-purple-100 rounded h-5 relative overflow-hidden">
                              <div className="absolute inset-y-0 left-0 bg-purple-300 rounded" style={{ width: `${pctB}%` }} />
                              <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-purple-700">B: {pctB}%{winnerHint === 'B' && <span className="ml-1 rounded bg-purple-50 px-1">優勢</span>}</span>
                            </div>
                          </div>
                          <div className="flex justify-between text-[9px] text-gray-400 mb-2">
                            <span>{abStats.a || 0}PV</span>
                            <span>{abStats.b || 0}PV</span>
                          </div>
                          <div className="border-t border-gray-100 pt-2 flex items-center gap-1.5">
                            <span className="text-[9px] text-gray-400 flex-1">勝者を確定する</span>
                            <button
                              onClick={() => handleAbWinner(site.id, 'a')}
                              disabled={abWinnerLoading === site.id}
                              className="text-[9px] px-2 py-0.5 rounded bg-sky-100 text-sky-700 hover:bg-sky-200 font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                            >
                              A を選ぶ
                            </button>
                            <button
                              onClick={() => handleAbWinner(site.id, 'b')}
                              disabled={abWinnerLoading === site.id}
                              className="text-[9px] px-2 py-0.5 rounded bg-purple-100 text-purple-700 hover:bg-purple-200 font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                            >
                              B を選ぶ
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 公開しているのに検索に出ない。
                        これはほぼ必ず間違いで、しかも**どこにも出ていなかった。**
                        「公開中」とだけ見えるので、見つけてもらえていないことに
                        誰も気づけない。集客のために払ってもらっているので、
                        ここで必ず知らせる。 */}
                    {site.published && (site.settings_json as { noIndex?: boolean } | null)?.noIndex === true && (
                      <Link
                        href={`/laruHP/seo?siteId=${site.id}`}
                        className="flex items-center gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 hover:bg-amber-100 transition-all"
                      >
                        <span className="w-5 h-5 rounded bg-amber-100 flex items-center justify-center text-amber-700 flex-shrink-0" aria-hidden="true">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 8v5" /><path d="M12 16.2v.1" /><circle cx="12" cy="12" r="9" /></svg>
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-amber-800 text-[10px] font-bold">検索に出ない設定です</span>
                          <span className="block text-amber-700 text-[9px]">公開中ですが、Googleから見つけてもらえません</span>
                        </span>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-amber-600 flex-shrink-0"><polyline points="9 18 15 12 9 6"/></svg>
                      </Link>
                    )}

                    {/* LARUbot / LARU SEO の状態。
                        以前は settings.larubot（既定で true）だけを見て「未連携・IDを入れてください」と
                        出していたので、HP単体の人にも出ていた。しかも入れる場所は制作スタジオに無い。
                        識別子は契約時に自動で入り、公開ページが自動で設置する（app/hp/[slug]）。 */}
                    {hasBot && site.settings_json?.larubot !== false && (
                      chatPublicId(site.settings_json ?? {}) ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 text-[10px]">
                          <span className="text-indigo-700 font-semibold">{contracted?.bot ?? 'LARUbot'} 接続済み</span>
                          {hasSeo && site.settings_json?.laruseo !== false && <span className="text-emerald-700 font-semibold">LARU SEO 接続済み</span>}
                          <span className="text-gray-500">公開サイトへ自動で設置されています</span>
                        </div>
                      ) : (
                        <Link href="/laruHP/contact" className="flex items-center gap-2 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 hover:bg-indigo-100 transition-all">
                          <div className="flex-1 min-w-0">
                            <div className="text-indigo-700 text-[10px] font-semibold">LARUbot 連携の準備中</div>
                            <div className="text-indigo-500 text-[9px]">自動で設置されます。しばらくたっても変わらない場合はお問い合わせください</div>
                          </div>
                        </Link>
                      )
                    )}

                    {/* 独自ドメイン: 所有確認つきの設定画面に一本化した。
                        ここで直接保存できると、所有確認とRender登録を飛ばす
                        古い経路が復活してしまう。 */}
                    <Link
                      href="/laruHP/settings?tab=domain"
                      className="flex items-center gap-2 bg-white border border-gray-200 hover:border-sky-300 rounded-md px-2.5 py-2 transition-all min-h-[44px]"
                    >
                      <span className="text-gray-400 flex-shrink-0"><IcGlobe /></span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[10px] font-semibold text-gray-700">独自ドメイン</span>
                        <span className="block text-[9px] text-gray-500 truncate font-mono">
                          {site.custom_domain || '未設定'}
                        </span>
                      </span>
                      <span className="text-[9px] text-sky-600 font-bold flex-shrink-0">設定</span>
                    </Link>

                    {/* Member management */}
                    <div className="border border-gray-200 rounded-lg overflow-hidden">
                      <button
                        onClick={async () => {
                          const open = !memberPanels[site.id];
                          setMemberPanels(p => ({ ...p, [site.id]: open }));
                          if (open && !memberLists[site.id]) {
                            const res = await fetch(`/api/sites/${site.id}/members`);
                            const d = await res.json().catch(() => ({}));
                            if (!res.ok) setMemberErrors(p => ({ ...p, [site.id]: d.error || 'メンバーを読み込めませんでした' }));
                            else setMemberLists(p => ({ ...p, [site.id]: d.members || [] }));
                          }
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
                          LARUbot履歴の共有
                        </div>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={`text-gray-400 transition-transform ${memberPanels[site.id] ? 'rotate-180' : ''}`}><polyline points="6 9 12 15 18 9"/></svg>
                      </button>
                      {memberPanels[site.id] && (
                        <div className="px-3 py-2.5 border-t border-gray-100 space-y-2">
                          {/* Member list */}
                          {(memberLists[site.id] || []).map(m => (
                            <div key={m.id} className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <div className="w-5 h-5 rounded-full bg-sky-100 flex items-center justify-center text-[9px] font-bold text-sky-600 flex-shrink-0">
                                  {m.invited_email.charAt(0).toUpperCase()}
                                </div>
                                <span className="text-[10px] text-gray-700 truncate">{m.invited_email}</span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${m.status === 'active' ? 'bg-green-50 text-green-600' : 'bg-amber-50 text-amber-600'}`}>
                                  {m.status === 'active' ? '参加済み' : '招待中'}
                                </span>
                                <button
                                  onClick={async () => {
                                    setMemberErrors(p => ({ ...p, [site.id]: '' }));
                                    const response = await fetch(`/api/sites/${site.id}/members`, {
                                      method: 'DELETE',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ email: m.invited_email }),
                                    }).catch(() => null);
                                    if (!response) {
                                      setMemberErrors(p => ({ ...p, [site.id]: '通信できませんでした' }));
                                      return;
                                    }
                                    const result = await response.json().catch(() => ({}));
                                    if (!response.ok) {
                                      setMemberErrors(p => ({ ...p, [site.id]: result.error || 'メンバーを削除できませんでした' }));
                                      return;
                                    }
                                    setMemberLists(p => ({ ...p, [site.id]: (p[site.id] || []).filter(x => x.id !== m.id) }));
                                  }}
                                  className="text-[9px] text-gray-400 hover:text-red-500 transition-colors"
                                >
                                  削除
                                </button>
                              </div>
                            </div>
                          ))}
                          {/* Invite input */}
                          <div className="flex gap-1.5 pt-1">
                            <input
                              type="email"
                              placeholder="閲覧メンバーをメールで招待"
                              value={memberInputs[site.id] || ''}
                              onChange={e => setMemberInputs(p => ({ ...p, [site.id]: e.target.value }))}
                              className="flex-1 min-w-0 bg-white border border-gray-200 rounded-md px-2 py-1.5 text-[10px] text-gray-900 placeholder-gray-400 focus:outline-none focus:border-sky-500"
                            />
                            <button
                              onClick={async () => {
                                const email = memberInputs[site.id]?.trim();
                                if (!email) return;
                                setMemberLoading(site.id);
                                setInviteSuccess(p => ({ ...p, [site.id]: '' }));
                                setMemberErrors(p => ({ ...p, [site.id]: '' }));
                                try {
                                  const res = await fetch(`/api/sites/${site.id}/members`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ email }),
                                  });
                                  const result = await res.json().catch(() => ({}));
                                  if (!res.ok) throw Error(result.error || '招待できませんでした');
                                  setMemberInputs(p => ({ ...p, [site.id]: '' }));
                                  setInviteSuccess(p => ({ ...p, [site.id]: '招待メールを送信しました' }));
                                  const r2 = await fetch(`/api/sites/${site.id}/members`);
                                  const d = await r2.json().catch(() => ({}));
                                  if (!r2.ok) throw Error(d.error || 'メンバーを読み込めませんでした');
                                  setMemberLists(p => ({ ...p, [site.id]: d.members || [] }));
                                } catch (error) {
                                  setMemberErrors(p => ({ ...p, [site.id]: error instanceof Error ? error.message : '招待できませんでした' }));
                                } finally { setMemberLoading(null); }
                              }}
                              disabled={memberLoading === site.id}
                              className="text-[10px] bg-sky-600 hover:bg-sky-500 text-white font-bold px-2.5 py-1.5 rounded-md transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap flex-shrink-0"
                            >
                              {memberLoading === site.id ? '...' : '招待'}
                            </button>
                          </div>
                          {inviteSuccess[site.id] && (
                            <p className="text-[10px] text-green-600">{inviteSuccess[site.id]}</p>
                          )}
                          {memberErrors[site.id] && (
                            <p className="text-[10px] text-red-600" role="alert">{memberErrors[site.id]}</p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* PageSpeed */}
                    {site.published && site.slug && (
                      <div className="border border-gray-200 rounded-lg overflow-hidden">
                        <button
                          onClick={() => handlePagespeed(site.id)}
                          disabled={pagespeedLoading === site.id}
                          className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                            表示の速さ
                          </div>
                          {pagespeedLoading === site.id ? (
                            <svg className="animate-spin text-gray-400" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                          ) : pagespeedData[site.id] ? (
                            <div className="flex items-center gap-2">
                              {pagespeedData[site.id]!.weight && <span className="text-[10px] text-gray-600 font-bold">約 {pagespeedData[site.id]!.weight!.seconds}秒</span>}
                              <span className={`text-[10px] font-bold ${(pagespeedData[site.id]!.performance ?? 0) >= 90 ? 'text-green-600' : (pagespeedData[site.id]!.performance ?? 0) >= 50 ? 'text-amber-600' : 'text-red-600'}`}>
                                {pagespeedData[site.id]!.performance ?? '—'}
                              </span>
                              <span className="text-[10px] text-sky-600 font-bold">SEO {pagespeedData[site.id]!.seo ?? '—'}</span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-gray-400">計測する</span>
                          )}
                        </button>
                        {pagespeedData[site.id]?.weight && (
                          <p className="px-3 py-2 border-t border-gray-100 text-[11px] text-gray-600 leading-relaxed">
                            スマホで最初の画面が出るまで 約 {pagespeedData[site.id]!.weight!.seconds}秒（電波が弱い所でのめやす）。ページの重さ {(pagespeedData[site.id]!.weight!.totalBytes / 1_000_000).toFixed(1)}MB。
                            {pagespeedData[site.id]!.weight!.photos.some(x => x.bytes >= 500_000) && '重い写真があります。写真を入れ直すと、スマホ用の軽い写真も作られて、速くなります。'}
                          </p>
                        )}
                        {pagespeedData[site.id] && (pagespeedData[site.id]!.performance !== null || pagespeedData[site.id]!.seo !== null) && (
                          <div className="px-3 py-2 border-t border-gray-100 flex gap-3">
                            {[
                              { label: '速さ（Google の点数）', val: pagespeedData[site.id]!.performance },
                              { label: 'SEO', val: pagespeedData[site.id]!.seo },
                            ].filter((x): x is { label: string; val: number } => x.val !== null).map(({ label, val }) => (
                              <div key={label} className="flex-1 text-center">
                                <div className={`text-lg font-black ${val >= 90 ? 'text-green-600' : val >= 50 ? 'text-amber-500' : 'text-red-500'}`}>{val}</div>
                                <div className="text-[9px] text-gray-400">{label}</div>
                                <div className="h-1 rounded-full bg-gray-100 mt-1 overflow-hidden">
                                  <div className={`h-full rounded-full ${val >= 90 ? 'bg-green-500' : val >= 50 ? 'bg-amber-400' : 'bg-red-400'}`} style={{ width: `${val}%` }} />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* AI Site Audit */}
                    <div className="border border-gray-200 rounded-lg overflow-hidden">
                      <button
                        onClick={() => handleAudit(site.id)}
                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"/></svg>
                          AI診断
                        </div>
                        <div className="flex items-center gap-1.5">
                          {auditLoading === site.id && (
                            <svg className="animate-spin text-gray-400" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                          )}
                          {auditData[site.id] && (
                            <span className={`text-[10px] font-bold ${auditData[site.id]!.score >= 70 ? 'text-green-600' : auditData[site.id]!.score >= 40 ? 'text-amber-600' : 'text-red-600'}`}>
                              {auditData[site.id]!.score}点
                            </span>
                          )}
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={`text-gray-400 transition-transform ${auditPanels[site.id] ? 'rotate-180' : ''}`}><polyline points="6 9 12 15 18 9"/></svg>
                        </div>
                      </button>
                      {auditPanels[site.id] && (
                        <div className="px-3 py-2.5 border-t border-gray-100">
                          {auditLoading === site.id ? (
                            <div className="text-[10px] text-gray-400 text-center py-3">AIが診断中...</div>
                          ) : auditData[site.id] ? (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2 mb-2">
                                <div className={`text-2xl font-black ${auditData[site.id]!.score >= 70 ? 'text-green-600' : auditData[site.id]!.score >= 40 ? 'text-amber-600' : 'text-red-600'}`}>
                                  {auditData[site.id]!.score}
                                </div>
                                <div className="flex-1">
                                  <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                                    <div className={`h-full rounded-full ${auditData[site.id]!.score >= 70 ? 'bg-green-500' : auditData[site.id]!.score >= 40 ? 'bg-amber-400' : 'bg-red-400'}`} style={{ width: `${auditData[site.id]!.score}%` }} />
                                  </div>
                                  <div className="text-[9px] text-gray-400 mt-0.5">{auditData[site.id]!.summary}</div>
                                </div>
                              </div>
                              {auditData[site.id]!.items.slice(0, 3).map((item, i) => (
                                <div key={i} className={`rounded-md px-2.5 py-2 border text-[10px] ${item.impact === 'high' ? 'border-red-200 bg-red-50' : item.impact === 'medium' ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
                                  <div className={`font-semibold mb-0.5 ${item.impact === 'high' ? 'text-red-700' : item.impact === 'medium' ? 'text-amber-700' : 'text-gray-700'}`}>
                                    [{item.impact === 'high' ? '高' : item.impact === 'medium' ? '中' : '低'}] {item.category}
                                  </div>
                                  <div className="text-gray-600">{item.suggestion}</div>
                                </div>
                              ))}
                              <button
                                onClick={() => { setAuditData(p => ({ ...p, [site.id]: null })); handleAudit(site.id); }}
                                className="text-[9px] text-gray-400 hover:text-sky-600 transition-colors mt-1"
                              >
                                再診断する
                              </button>
                            </div>
                          ) : (
                            <div className="text-center py-2">
                              {auditError[site.id]
                                ? <div role="alert" className="text-[10px] text-rose-600 mb-2">{auditError[site.id]}</div>
                                : <div className="text-[10px] text-gray-400 mb-2">AIがサイトを分析して改善点をスコアリングします</div>}
                              <button
                                onClick={() => handleAudit(site.id)}
                                className="text-[10px] bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 px-3 py-1.5 rounded-md transition-all font-bold"
                              >
                                診断を開始
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Heatmap */}
                    {site.published && (
                      <div className="border border-gray-200 rounded-lg overflow-hidden">
                        <button
                          onClick={() => handleHeatmapPanel(site.id)}
                          className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 12h8M12 8v8"/></svg>
                            ヒートマップ
                          </div>
                          <div className="flex items-center gap-1.5">
                            {heatmapLoading === site.id && (
                              <svg className="animate-spin text-gray-400" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                            )}
                            {heatmapData[site.id] && (
                              <span className="text-[10px] text-gray-400">{heatmapData[site.id]!.total}件</span>
                            )}
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={`text-gray-400 transition-transform ${heatmapPanels[site.id] ? 'rotate-180' : ''}`}><polyline points="6 9 12 15 18 9"/></svg>
                          </div>
                        </button>
                        {heatmapPanels[site.id] && (
                          <div className="px-3 py-2.5 border-t border-gray-100">
                            {heatmapLoading === site.id ? (
                              <div className="text-[10px] text-gray-400 text-center py-3">データ取得中...</div>
                            ) : heatmapData[site.id] && heatmapData[site.id]!.total > 0 ? (
                              <div>
                                <div className="text-[9px] text-gray-400 mb-2">過去30日間のクリック分布（{heatmapData[site.id]!.total}件）</div>
                                <div className="relative bg-slate-50 border border-gray-100 rounded h-28 overflow-hidden">
                                  {(heatmapData[site.id]!.points || []).slice(0, 200).map((pt, i) => (
                                    <div
                                      key={i}
                                      className="absolute w-3 h-3 rounded-full bg-red-500/40 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                                      style={{ left: `${pt.x}%`, top: `${pt.y}%` }}
                                    />
                                  ))}
                                </div>
                                <p className="text-[9px] text-gray-400 mt-1.5">各点 = クリック位置（ビューポート比率）</p>
                              </div>
                            ) : (
                              <div className="text-center py-3">
                                <div className="text-[10px] text-gray-400">まだクリックデータがありません</div>
                                <div className="text-[9px] text-gray-300 mt-0.5">計測は公開時に自動で入ります。訪問があると、ここに出ます。</div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Snapshots */}
                    <div className="border border-gray-200 rounded-lg overflow-hidden">
                      <button
                        onClick={() => handleSnapshotPanel(site.id)}
                        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] text-gray-600">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
                          バックアップ履歴
                        </div>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={`text-gray-400 transition-transform ${snapshotPanels[site.id] ? 'rotate-180' : ''}`}><polyline points="6 9 12 15 18 9"/></svg>
                      </button>
                      {snapshotPanels[site.id] && (
                        <div className="px-3 py-2.5 border-t border-gray-100">
                          {!snapshotLists[site.id] ? (
                            <div className="text-[10px] text-gray-400 text-center py-2">読み込み中...</div>
                          ) : snapshotLists[site.id].length === 0 ? (
                            <div className="text-[10px] text-gray-400 text-center py-2">まだ保存履歴がありません</div>
                          ) : (
                            <div className="space-y-1.5">
                              {snapshotLists[site.id].slice(0, 5).map(v => (
                                <div key={v.id} className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-[10px] text-gray-700 font-medium truncate">{v.label}</div>
                                    <div className="text-[9px] text-gray-400">{new Date(v.created_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
                                  </div>
                                  <button
                                    onClick={() => handleSnapshotRestore(site.id, v.id, v.label)}
                                    disabled={snapshotRestoring === v.id}
                                    className="text-[9px] bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 px-2 py-0.5 rounded transition-all disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0 font-bold"
                                  >
                                    {snapshotRestoring === v.id ? '...' : '復元'}
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col gap-1.5 mt-auto">
                      <Link
                        href={`/laruHP/studio?siteId=${site.id}`}
                        className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold bg-sky-600 text-white py-2.5 rounded-lg hover:bg-sky-500 transition-all"
                      >
                        <IcEdit />
                        編集する
                      </Link>
                      <div className="flex gap-1.5">
                        {site.published ? (
                          <>
                            <a
                              href={`/hp/${site.slug}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 flex items-center justify-center gap-1 whitespace-nowrap text-[11px] border border-gray-200 hover:border-sky-200 py-2 rounded-lg transition-all text-gray-600"
                            >
                              <IcEye />
                              表示
                            </a>
                            <button
                              onClick={() => setQrSite({ url: `${window.location.origin}/hp/${site.slug}`, name: site.name })}
                              title="QRコード"
                              aria-label="QRコードを表示"
                              className="flex items-center justify-center text-[11px] text-gray-400 hover:text-sky-600 border border-gray-200 hover:border-sky-200 py-2 px-3 rounded-lg transition-all"
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="3" height="3"/><rect x="18" y="18" width="3" height="3"/></svg>
                            </button>
                            <button
                              onClick={() => setUnpublishSiteId(site.id)}
                              disabled={publishing === site.id}
                              className="flex-1 flex items-center justify-center whitespace-nowrap text-[11px] border border-gray-200 hover:border-red-200 hover:text-red-600 py-2 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed text-gray-500"
                            >
                              {publishing === site.id ? '...' : '非公開'}
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handlePublish(site.id)}
                            disabled={publishing === site.id}
                            className="flex-1 flex items-center justify-center gap-1 text-[11px] bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 py-2 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {publishing === site.id ? '処理中...' : '公開する'}
                          </button>
                        )}
                        {!clientStaff && <button
                          onClick={() => handleDuplicate(site.id)}
                          disabled={duplicating === site.id}
                          title="複製"
                          aria-label="サイトを複製"
                          className="flex items-center justify-center text-[11px] text-gray-400 hover:text-gray-600 border border-gray-200 hover:border-gray-300 py-2 px-3 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {duplicating === site.id ? '...' : <IcDuplicate />}
                        </button>}
                        {deleteConfirmSiteId === site.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => { handleDelete(site.id); setDeleteConfirmSiteId(null); }}
                              className="text-[10px] font-bold text-red-600 border border-red-300 bg-red-50 hover:bg-red-100 px-2 py-1.5 rounded-lg transition-all"
                            >削除</button>
                            <button
                              onClick={() => setDeleteConfirmSiteId(null)}
                              className="text-[10px] text-gray-500 border border-gray-200 px-2 py-1.5 rounded-lg hover:bg-gray-50 transition-all"
                            >取消</button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setDeleteConfirmSiteId(site.id)}
                            title="削除"
                            aria-label="サイトを削除"
                            className="flex items-center justify-center text-[11px] text-gray-400 hover:text-red-600 border border-transparent hover:border-red-200 py-2 px-3 rounded-lg transition-all"
                          >
                            <IcTrash />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* New site card */}
            {!clientStaff && <button
              onClick={handleNewSite}
              disabled={creatingSite}
              aria-busy={creatingSite}
              className="border border-gray-200 border-dashed rounded-xl min-h-[260px] flex flex-col items-center justify-center hover:border-sky-300 hover:bg-sky-50 transition-all group gap-2.5 disabled:opacity-60 disabled:cursor-wait"
            >
              <div className="w-9 h-9 rounded-lg border border-gray-200 group-hover:border-sky-200 flex items-center justify-center transition-all text-gray-400 group-hover:text-sky-600">
                <IcPlus />
              </div>
              <span className="text-gray-400 group-hover:text-sky-600 text-xs font-medium transition-colors">
                {creatingSite ? '作成中…' : '新しいサイトを作成'}
              </span>
            </button>}
          </div>
        )}

        {/* ── Search Console Widget ── */}
        <div data-tour="search-console">
          <SearchConsoleWidget />
        </div>

        {/* ── Subscription Card ── */}
        {clientCompany ? (
        <div className="bg-white border border-gray-200 shadow-sm rounded-xl p-5 mb-8" data-testid="client-plan-card">
          <h2 className="text-sm font-semibold text-gray-900 mb-1.5">ご契約</h2>
          <p className="text-xs text-gray-600 leading-relaxed">
            {contracted
              ? 'この会社は、エージェンシー（代理店）のご契約で使えます。AIチャットと LARU SEO の記事も含まれます。'
              : 'エージェンシー（代理店）のご契約が、いまは使えない状態です。サイトの内容は残っています。代理店の方にご確認ください。'}
          </p>
        </div>
        ) : (
        <div className="bg-white border border-gray-200 shadow-sm rounded-xl p-5 mb-8">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <div className="flex items-center gap-2.5 mb-1.5">
                <h2 className="text-sm font-semibold text-gray-900">{profile?.business_name || userEmail}</h2>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${status.color}`}>
                  {status.label}
                </span>
              </div>
              {/* 何を契約していて、何が自動で付いているか（lib/laru-entitlement.ts が正。内部名は出さない） */}
              <div className="text-xs text-gray-600 space-y-0.5 mb-1.5">
                <div>プラン: <strong className="text-gray-900">{isAdmin ? '運営アカウント（確認用）' : (contracted ? profile?.set_label ?? contracted.name : '未契約')}</strong></div>
                {contracted && profile?.set_label ? (
                  /* 法人向けのセット：電話・チャット・記事の中身は、LARUbot の画面で見る（回数や本数は、セットごとに違う） */
                  <>
                    <div>電話（LARU CALL）・AIチャット（LARUbot）・記事（LARU SEO）: セットに入っています</div>
                    <SetCall />
                    <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
                      <a href="https://larubot.tokyo/dashboard" target="_blank" rel="noopener noreferrer" className="text-sky-700 underline">電話・チャット・記事の画面を開く</a>
                      <Link href="/laruHP/set" className="text-gray-500 underline">セットの変更</Link>
                    </div>
                  </>
                ) : (<>
                <div>AIチャット: {contracted?.bot ? `${contracted.bot}（公開サイトへ自動で設置）` : '未契約'}</div>
                <div>LARU SEO: {contracted?.seo ? `あり（記事は月${HP_SEO_ARTICLES_PER_MONTH}本まで・公開サイトの「コラム」へ自動で表示）` : '未契約'}</div>
                {/* 相談の続き（LARU OS）は LARUbot の機能。HP 側では状態を持たないので、使えるかどうかの案内だけ（lib/laruhp-facts.ts OS_BY_BOT） */}
                {contracted?.bot && (
                  <div>
                    相談の続き・返信のお知らせ（LARU OS）: {OS_BY_BOT[contracted.bot] === 'yes'
                      ? 'LARUbot の機能として利用できます（お知らせの受け取りは各自の設定）'
                      : <>提供範囲を確認中です（<Link href="/laruHP/contact" className="text-gray-500 underline">お問い合わせ</Link>）</>}
                  </div>
                )}
                {/* 電話の受付（LARU CALL）は別契約。HP 側では契約状態が分からないので「利用中／未契約」とは書かない */}
                <div>電話のAI受付（LARU CALL）: 別契約（LARU HP のプランには含まれません）</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
                  {!contracted?.bot && <Link href="/laruHP/plans" className="text-indigo-600 underline">AIチャットを追加する</Link>}
                  {!contracted?.seo && <Link href="/laruHP/plans" className="text-emerald-600 underline">SEOも追加する</Link>}
                  {contracted?.bot && <a href="https://larubot.tokyo" target="_blank" rel="noopener noreferrer" className="text-gray-500 underline">LARUbot通常版の機能を見る</a>}
                  <a href={SUITE_LINKS.call} target="_blank" rel="noopener noreferrer" className="text-gray-500 underline">LARU CALL を見る</a>
                  {(contracted?.bot || contracted?.seo) && <Link href="/laruHP/contact" className="text-gray-500 underline">通常版への切り替え・記事を増やしたい場合はご相談ください</Link>}
                </div>
                </>)}
              </div>
              {effectiveStatus === 'active' && profile?.contract_ends_at && (
                <p className="text-gray-500 text-xs">
                  最低契約期間: 〜{new Date(profile.contract_ends_at).toLocaleDateString('ja-JP')}
                </p>
              )}
              {portalError && <p className="text-red-600 text-xs mt-1.5">{portalError}</p>}
              {portalNotice && (
                <div className="mt-2 rounded-lg border border-slate-300 bg-slate-50 p-3">
                  <p className="text-slate-700 text-xs leading-relaxed">{portalNotice.text}</p>
                  <a
                    href={portalNotice.url}
                    className="inline-block mt-2 text-xs font-bold text-blue-700 underline"
                  >
                    支払方法の変更へ進む
                  </a>
                </div>
              )}
            </div>
            <div className="flex gap-2 flex-shrink-0">
              {(effectiveStatus === 'active' || effectiveStatus === 'past_due') ? (
                <button
                  onClick={handlePortal}
                  disabled={portalLoading}
                  className={`flex items-center gap-1.5 text-xs border px-3.5 py-2 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                    effectiveStatus === 'past_due'
                      ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100'
                      : 'border-gray-200 hover:border-gray-300 text-gray-600'
                  }`}
                >
                  <IcCard />
                  {portalLoading ? '処理中...' : effectiveStatus === 'past_due' ? '支払い情報を更新する' : 'サブスクリプション管理'}
                </button>
              ) : (
                <button
                  onClick={handleCheckout}
                  disabled={checkoutStarting}
                  className="bg-sky-600 text-white font-bold text-xs px-4 py-2 rounded-lg hover:bg-sky-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {checkoutStarting ? '決済ページへ移動中...' : '初月無料で始める'}
                </button>
              )}
            </div>
          </div>
        </div>
        )}

        {/* 紹介の報酬は、LARU の紹介（/laruHP/partner）の 1 か所にまとめた。2026-12-28 */}
        {REF_LIVE && !clientCompany && <p className="mb-6 text-sm text-gray-600">LARU を知り合いやサイトで紹介すると、報酬を受け取れます。<Link href="/laruHP/partner" className="font-bold text-sky-700 underline underline-offset-4">LARU を紹介する</Link></p>}


      </div>

      {/* Command Palette */}
      <CommandPalette siteId={sites[0]?.id} />

      {/* Unpublish confirmation modal */}
      {unpublishSiteId && (() => {
        const targetSite = sites.find(s => s.id === unpublishSiteId);
        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4"><IcAlert /></div>
              <h3 className="font-bold text-gray-900 text-center mb-2">本当に非公開にしますか？</h3>
              <p className="text-sm text-gray-600 text-center leading-relaxed">
                {targetSite && (targetSite.view_count || 0) > 0
                  ? `このサイトはこれまでに ${(targetSite.view_count || 0).toLocaleString()} 回アクセスされています。非公開にすると Google の評価が失われる可能性があります。`
                  : '非公開にすると Google に認識されなくなります。'}
              </p>
              <div className="flex gap-2 mt-5">
                <button
                  onClick={() => setUnpublishSiteId(null)}
                  className="flex-1 text-sm text-gray-600 border border-gray-200 py-2.5 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  キャンセル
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

      {/* Onboarding Tour */}
      <OnboardingTour key={tourResetKey} hidden={showPlanModal || !!showSiteLimitModal || !!qrSite} />

      {/* QR Code modal */}
      {qrSite && (
        <QRCodeModal
          url={qrSite.url}
          siteName={qrSite.name}
          onClose={() => setQrSite(null)}
        />
      )}

      {/* Plan picker modal */}
      {/* ── Site limit upgrade modal ── */}
      {showSiteLimitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
          <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <div className="w-12 h-12 bg-amber-50 border border-amber-200 text-amber-700 rounded-2xl flex items-center justify-center mx-auto mb-4"><IcAlert /></div>
            <h2 className="text-gray-900 font-bold text-lg text-center mb-1">
              {showSiteLimitModal.free ? '無料でお試しできるのは1サイトです' : 'サイト数の上限に達しました'}
            </h2>
            {/* 契約していない人に「アップグレード」と言っても、まだ何も買っていない。
                いまのサイトは触れることを先に伝える。行き止まりに見せない。 */}
            <p className="text-gray-500 text-sm text-center mb-5">
              {showSiteLimitModal.free ? (
                <>いま作ったサイトは、そのまま編集できます。<br/>公開するときにプランをお選びください。</>
              ) : (
                <>現在のプランでは <strong className="text-gray-900">{showSiteLimitModal.current}/{showSiteLimitModal.limit}件</strong> が上限です。<br/>
                プランをアップグレードするとサイト数を増やせます。</>
              )}
            </p>
            <div className="space-y-2 mb-5">
              {[
                { id: 'hp-bot', label: 'HP + Bot Standard', price: MONTHLY.hpBot, sites: '2サイト', badge: 'おすすめ' },
                { id: 'hp-bot-seo', label: 'HP + Bot + SEO', price: MONTHLY.hpBotSeo, sites: '3サイト', badge: null },
                { id: 'agency', label: 'エージェンシー', price: MONTHLY.agency, sites: '無制限', badge: '代理店向け' },
              ].map(p => (
                <button
                  key={p.id}
                  onClick={async () => {
                    setShowSiteLimitModal(null);
                    const res = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: p.id }) });
                    const d = await res.json();
                    if (d.url) { trackBeginCheckout(p.id, 'monthly'); window.location.href = d.url; }
                  }}
                  className="w-full flex items-center justify-between bg-sky-50 hover:bg-sky-100 border border-gray-200 hover:border-sky-300 rounded-xl px-4 py-3 transition-all text-left"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-gray-900 font-bold text-sm">{p.label}</span>
                      {p.badge && <span className="whitespace-nowrap text-[10px] bg-sky-100 text-sky-700 px-2 py-0.5 rounded-full font-bold">{p.badge}</span>}
                    </div>
                    <div className="text-gray-500 text-[11px]">サイト {p.sites}</div>
                  </div>
                  <div className="text-right ml-4 flex-shrink-0">
                    <div className="text-gray-900 font-bold text-sm">¥{shownYen(p.price)}<span className="text-gray-500 text-[10px] font-normal">/月（{shownWord()}）</span></div>
                    {WEB_TAX && <div className="text-gray-500 text-[10px]">税別 ¥{p.price.toLocaleString()}</div>}
                    <div className="text-sky-600 text-[10px]">初月無料</div>
                  </div>
                </button>
              ))}
            </div>
            <button onClick={() => setShowSiteLimitModal(null)} className="w-full text-gray-400 text-sm hover:text-gray-600 transition-colors">キャンセル</button>
          </div>
        </div>
      )}

      {showPlanModal && (() => {
        const MODAL_PLANS = [
          { id: 'hp',         label: 'LARU HP',          monthlyPrice: MONTHLY.hp, annualPrice: ANNUAL.hp, annualTotal: ANNUAL_TOTAL.hp,  badge: null,           desc: 'ホームページ作成・公開' },
          { id: 'lite',       label: 'HP + LARUbot Lite', monthlyPrice: MONTHLY.lite, annualPrice: ANNUAL.lite, annualTotal: ANNUAL_TOTAL.lite,  badge: null,           desc: `HP + AIチャットボット（Q&A15件・AIの返事は月${AI_REPLIES_PER_MONTH.lite}回まで）` },
          { id: 'hp-bot',     label: 'HP + Bot Standard',      monthlyPrice: MONTHLY.hpBot, annualPrice: ANNUAL.hpBot, annualTotal: ANNUAL_TOTAL.hpBot,  badge: 'おすすめ',     desc: `HP + AIチャットボット（Q&A30件・AIの返事は月${AI_REPLIES_PER_MONTH.hpBot}回まで）` },
          { id: 'hp-bot-seo', label: 'HP + Bot + SEO',    monthlyPrice: MONTHLY.hpBotSeo, annualPrice: ANNUAL.hpBotSeo, annualTotal: ANNUAL_TOTAL.hpBotSeo, badge: null, desc: 'HP + チャットボット + AIブログSEO' },
          { id: 'agency',     label: 'エージェンシー',    monthlyPrice: MONTHLY.agency, annualPrice: ANNUAL.agency, annualTotal: ANNUAL_TOTAL.agency, badge: '代理店向け',   desc: `クライアント数無制限・全機能込み（AIの返事は全部のサイトの合計で月${AI_REPLIES_PER_MONTH.agency.toLocaleString()}回まで）` },
        ] as const;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
            <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-lg p-6 shadow-2xl">
              <h2 className="text-gray-900 font-bold text-lg mb-1">プランを選択して公開</h2>
              <p className="text-gray-600 text-sm mb-4">お試し期間後は選択したプランで課金されます</p>

              {/* Billing toggle */}
              <div className="flex items-center gap-3 mb-5 bg-gray-50 border border-gray-200 rounded-xl p-1 self-start w-fit">
                <button
                  onClick={() => setPlanModalAnnual(false)}
                  className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${!planModalAnnual ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`}
                >
                  月払い
                </button>
                <button
                  onClick={() => setPlanModalAnnual(true)}
                  className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${planModalAnnual ? 'bg-white shadow text-gray-900' : 'text-gray-500'}`}
                >
                  年払い <span className="text-[9px] font-bold bg-emerald-500 text-white px-1.5 py-0.5 rounded-full">2ヶ月分無料</span>
                </button>
              </div>

              <div className="space-y-2">
                {MODAL_PLANS.map(plan => {
                  const price = planModalAnnual ? plan.annualPrice : plan.monthlyPrice;
                  return (
                    <button
                      key={plan.id}
                      onClick={async () => {
                        setShowPlanModal(false);
                        setCheckoutError('');
                        const res = await fetch('/api/stripe/checkout', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ siteId: pendingSiteId, plan: plan.id, billing: planModalAnnual ? 'annual' : 'monthly' }),
                        });
                        const d = await res.json();
                        if (d.url) { trackBeginCheckout(plan.id, planModalAnnual ? 'annual' : 'monthly'); window.location.href = d.url; }
                        else setCheckoutError('決済ページの取得に失敗しました。もう一度お試しください。');
                      }}
                      className="w-full flex items-center justify-between bg-sky-50 hover:bg-sky-100 border border-gray-200 hover:border-sky-300 rounded-xl px-4 py-3 transition-all text-left"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-gray-900 font-bold text-sm">{plan.label}</span>
                          {plan.badge && <span className="whitespace-nowrap text-[10px] bg-sky-100 text-sky-700 px-2 py-0.5 rounded-full font-bold">{plan.badge}</span>}
                        </div>
                        <div className="text-gray-500 text-[11px] mt-0.5">{plan.desc}</div>
                      </div>
                      <div className="text-right flex-shrink-0 ml-4">
                        <div className="text-gray-900 font-bold text-sm">¥{shownYen(price)}<span className="text-gray-500 text-[10px] font-normal">/月（{shownWord()}）</span></div>
                        {WEB_TAX && <div className="text-gray-500 text-[10px]">税別 ¥{price.toLocaleString()}</div>}
                        <div className="text-sky-600 text-[10px]">{planModalAnnual ? `1年分 ¥${shownYen(plan.annualTotal)}（${shownWord()}）` : '初月無料'}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
              {checkoutError && (
                <p className="mt-3 text-red-600 text-xs text-center">{checkoutError}</p>
              )}
              <button
                onClick={() => { setShowPlanModal(false); setCheckoutError(''); }}
                className="mt-4 w-full text-gray-400 text-sm hover:text-gray-600 transition-colors"
              >
                キャンセル
              </button>
            </div>
          </div>
        );
      })()}
    </div>
    </AppShell>
  );
}
