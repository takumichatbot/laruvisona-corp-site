'use client';
import { MONTHLY } from '@/lib/laruhp-facts';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import LaruHpLogo from '@/components/laruhp/LaruHpLogo';
import { createClient } from '@/lib/supabase/client';
import { readProfile, sendJson } from '@/lib/hp-account/web-data';
import { LARU_ACCOUNT_URL, webAccountsMode } from '@/lib/hp-account/web-client';
import CompanySwitch from '@/components/laruhp/CompanySwitch';
import { useRouter, useSearchParams } from 'next/navigation';
import DomainSettings from './DomainSettings';
import AppShell from '@/components/laruhp/AppShell';
import { billingNoteAfterDeletion, billingNoteBeforeDeletion } from '@/lib/account-deletion-copy';
import { perMonthText } from '@/lib/consumption-tax';

const PLAN_LABELS: Record<string, { name: string; price: number; color: string }> = {
  hp:           { name: 'HP プラン',               price: MONTHLY.hp, color: 'text-sky-600 bg-sky-50 border-sky-200' },
  lite:         { name: 'HP + LARUbot Lite',        price: MONTHLY.lite, color: 'text-indigo-500 bg-indigo-50 border-indigo-200' },
  'hp-bot':     { name: 'HP + Bot Standard',             price: MONTHLY.hpBot, color: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
  'hp-bot-seo': { name: 'HP + Bot + SEO',           price: MONTHLY.hpBotSeo, color: 'text-purple-600 bg-purple-50 border-purple-200' },
  agency:       { name: 'エージェンシー',            price: MONTHLY.agency, color: 'text-violet-600 bg-violet-50 border-violet-200' },
};

export default function SettingsPage() {
  const supabase = createClient();
  const laruAccounts = webAccountsMode() === 'larubot';
  const router = useRouter();
  const searchParams = useSearchParams();

  const [plan, setPlan] = useState<string | null>(null);
  /** 法人向けのセットを使っているときの名前 */
  const [setName, setSetName] = useState<string | null>(null);
  // カード（Web）で払っている会社だけ、値段を出す。アプリのストアで払っている会社は、値段がちがう
  const [byCard, setByCard] = useState(false);
  // エージェンシーのクライアントの会社：契約はエージェンシーの会社のもの（変更・お支払いは出さない）
  const [clientCompany, setClientCompany] = useState<{ acting: boolean } | null>(null);
  const [planLoading, setPlanLoading] = useState(true);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalMsg, setPortalMsg] = useState('');
  const [digestEnabled, setDigestEnabled] = useState(true);
  const [digestSaving, setDigestSaving] = useState(false);
  const [digestMsg, setDigestMsg] = useState('');

  // GSC state
  const [gscConnected, setGscConnected] = useState(false);
  const [gscSiteUrl, setGscSiteUrl] = useState<string | null>(null);
  const [gscAvailableSites, setGscAvailableSites] = useState<string[]>([]);
  const [gscLoading, setGscLoading] = useState(true);
  const [gscSaving, setGscSaving] = useState(false);
  const [gscMsg, setGscMsg] = useState('');
  const [gscSelectVal, setGscSelectVal] = useState('');

  useEffect(() => {
    const gscParam = searchParams.get('gsc');
    if (gscParam === 'connected') setGscMsg('Googleアカウントを連携しました。プロパティを選択してください。');
    if (gscParam === 'error') {
      // reason はコールバック側が付ける。原因ごとに次の行動が変わるので出し分ける。
      const reasons: Record<string, string> = {
        state_mismatch: '連携の途中でセッションが切れました。この画面から連携し直してください。',
        not_signed_in: 'ログインが切れていました。ログインし直してから連携してください。',
        no_refresh_token: 'Googleから連携情報を取得できませんでした。Googleアカウントの連携済みアプリからLaruVisonaを解除して、もう一度お試しください。',
        not_configured: 'Google連携が未設定です。運営にお問い合わせください。',
        save_failed: '連携情報の保存に失敗しました。もう一度お試しください。',
      };
      const reason = searchParams.get('reason') || '';
      setGscMsg('error:' + (reasons[reason] || 'Google連携に失敗しました。もう一度お試しください。'));
    }
    router.replace('/laruHP/settings');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login'); return; }
      // 契約と設定は /api/account/profile（LARU アカウントの形では、いま開いている会社の契約）
      const profile = await readProfile().catch(() => null);
      setPlan(profile?.plan ?? null);
      setSetName(profile?.set?.label ?? null);
      setByCard(!!profile?.billed_by_card);
      setClientCompany(profile?.client_company ?? null);
      if (profile?.brand_logo_url) setBrandLogoUrl(profile.brand_logo_url);
      setPlanLoading(false);

      // 削除の欄に出す「請求が続く日」の見込み（表示だけ。削除の可否と確定の日は削除 API が決める）
      try {
        const st = await fetch('/api/account/status');
        if (st.ok) setDeletionInfo(((await st.json()) as { deletion?: typeof deletionInfo }).deletion ?? null);
      } catch { /* 見込みが出せなくても、削除そのものは削除 API の判断で進む */ }

      try {
        const digestRes = await fetch('/api/digest/settings');
        const digestData = await digestRes.json();
        if (!digestRes.ok) throw new Error();
        setDigestEnabled(digestData.enabled !== false);
      } catch { setDigestMsg('週次レポートの設定を取得できませんでした。'); }

      // Load GSC status
      try {
        const res = await fetch('/api/search-console/data');
        const d = await res.json();
        if (!res.ok) throw new Error(typeof d.error === 'string' ? d.error : 'load failed');
        setGscConnected(!!d.connected);
        setGscSiteUrl(d.siteUrl ?? null);
        setGscAvailableSites(d.availableSites ?? []);
        setGscSelectVal(d.siteUrl ?? (d.availableSites?.[0] ?? ''));
      } catch { setGscMsg('error:Search Consoleの状態を取得できませんでした。時間をおいて再読み込みしてください。'); } finally {
        setGscLoading(false);
      }

      // 保存した Google のお店の ID と Instagram（トークンは画面に出さない。つないでいるかはユーザー名で分かる）
      if (profile) {
        const gmbSavedVal = profile.gmb_place_id ?? '';
        if (gmbSavedVal) { setGmbPlaceId(gmbSavedVal); setGmbSaved(gmbSavedVal); void handleGmbPreview(gmbSavedVal); }
        const igUser = profile.instagram_username;
        if (igUser) {
          setIgConnected(true);
          setIgUsername(igUser);
          // Load media preview
          const igRes = await fetch('/api/instagram');
          const igData = await igRes.json();
          if (igData.media) setIgMedia(igData.media.slice(0, 6));
          if (igData.expired) { setIgConnected(false); setIgMsg('エラー: 連携の期限が切れました。新しいアクセストークンで、もう一度つないでください。'); }
        }
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openBillingPortal = async () => {
    setPortalLoading(true);
    setPortalMsg('');
    // ダッシュボード側と同じ理由で try/finally が要る。応答がJSONでないと
    // res.json() が例外になり、「読み込み中...」のまま止まってしまう。
    try {
      const res = await fetch('/api/stripe/portal', { method: 'POST' });
      const data = await res.json().catch(() => ({} as { url?: string; message?: string; error?: string }));
      if (res.ok && data.url) {
        window.location.href = data.url;
        return;
      }
      setPortalMsg(data.message || data.error || 'サブスクリプション情報が見つかりません。');
    } catch {
      setPortalMsg('通信に失敗しました。時間をおいてお試しください。');
    } finally {
      setPortalLoading(false);
    }
  };

  const [email, setEmail] = useState('');
  const [emailMsg, setEmailMsg] = useState('');
  const [emailLoading, setEmailLoading] = useState(false);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwLoading, setPwLoading] = useState(false);

  const [htmlExportMsg, setHtmlExportMsg] = useState('');
  const [htmlExportLoading, setHtmlExportLoading] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState('');
  // 削除しても請求が続くか（見込み。/api/account/status）・削除のあとの知らせ（確定の解約日）
  const [deletionInfo, setDeletionInfo] = useState<{ billing_continues?: boolean; billing_ends_at?: string | null; billing_reason?: string | null; in_progress?: boolean } | null>(null);
  const [deletedMsg, setDeletedMsg] = useState('');

  const [brandLogoUrl, setBrandLogoUrl] = useState('');
  const [brandLogoLoading, setBrandLogoLoading] = useState(false);
  const [brandLogoMsg, setBrandLogoMsg] = useState('');

  // GMB (Google My Business) state
  const [gmbPlaceId, setGmbPlaceId] = useState('');
  const [gmbSaved, setGmbSaved] = useState('');
  const [gmbSaving, setGmbSaving] = useState(false);
  const [gmbPreview, setGmbPreview] = useState<{ name: string; rating: number; totalRatings: number } | null>(null);
  const [gmbPreviewLoading, setGmbPreviewLoading] = useState(false);
  const [gmbMsg, setGmbMsg] = useState('');

  // Instagram state
  const [igToken, setIgToken] = useState('');
  const [igConnected, setIgConnected] = useState(false);
  const [igUsername, setIgUsername] = useState('');
  const [igSaving, setIgSaving] = useState(false);
  const [igMsg, setIgMsg] = useState('');
  const [igMedia, setIgMedia] = useState<{ id: string; media_url: string; permalink: string; caption?: string }[]>([]);

  // 独自ドメインの状態は ./DomainSettings.tsx が持つ

  // GMB reviews + AI reply
  const [gmbReviews, setGmbReviews] = useState<{ author_name: string; rating: number; text: string; relative_time_description: string }[]>([]);
  const [reviewReplies, setReviewReplies] = useState<Record<number, string[]>>({});
  const [reviewReplyLoading, setReviewReplyLoading] = useState<number | null>(null);
  // 返信案を作れなかった理由。出さないと、押しても何も起きない画面になる
  const [reviewReplyError, setReviewReplyError] = useState('');
  const [reviewReplySelected, setReviewReplySelected] = useState<Record<number, string>>({});

  const handleEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setEmailLoading(true);
    setEmailMsg('');
    const { error } = await supabase.auth.updateUser({ email });
    if (error) {
      setEmailMsg(`エラー: ${error.message}`);
    } else {
      setEmailMsg('確認メールを送信しました。新しいメールアドレスで確認してください。');
      setEmail('');
    }
    setEmailLoading(false);
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw !== confirmPw) { setPwMsg('パスワードが一致しません'); return; }
    if (newPw.length < 8) { setPwMsg('パスワードは8文字以上で設定してください'); return; }
    setPwLoading(true);
    setPwMsg('');
    const { error } = await supabase.auth.updateUser({ password: newPw });
    if (error) {
      setPwMsg(`エラー: ${error.message}`);
    } else {
      setPwMsg('パスワードを変更しました。');
      setCurrentPw(''); setNewPw(''); setConfirmPw('');
    }
    setPwLoading(false);
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== '削除する') return;
    setDeleteLoading(true);
    const res = await fetch('/api/account/delete', { method: 'DELETE' });
    if (res.ok) {
      const done = await res.json().catch(() => ({} as { billing_ends_at?: string | null; billing_reason?: string | null }));
      await supabase.auth.signOut({ scope: 'local' });
      const billing = billingNoteAfterDeletion(done.billing_ends_at, done.billing_reason);
      // 契約が続く人には、解約の日（確定）を見せてから離れてもらう。続かなければ今までどおりトップへ
      if (billing) { setDeletedMsg(`アカウントを削除しました。${billing}`); setDeleteLoading(false); }
      else router.push('/laruHP');
    } else {
      // 担当者の確認が要る（409）・途中で止まった（503。もう一度押すと続きから）などは、サーバーの説明をそのまま出す
      const body = await res.json().catch(() => ({} as { message?: string }));
      setDeleteMsg(body.message || '削除に失敗しました。サポートにお問い合わせください。');
      setDeleteLoading(false);
    }
  };

  const handleIgConnect = async () => {
    if (!igToken.trim()) return;
    setIgSaving(true);
    setIgMsg('');
    const res = await fetch('/api/instagram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: igToken.trim() }),
    });
    // 応答がJSONでないと json() が例外になり、保存中の表示が戻らない。
    const d = await res.json().catch(() => ({} as { error?: string; username?: string }));
    if (!res.ok) { setIgMsg(`エラー: ${d.error ?? '接続に失敗しました'}`); setIgSaving(false); return; }
    setIgConnected(true);
    setIgUsername(d.username);
    setIgMsg('接続しました');
    setIgToken('');
    const igRes = await fetch('/api/instagram');
    const igData = await igRes.json().catch(() => ({} as { media?: unknown[] }));
    if (igData.media) setIgMedia(igData.media.slice(0, 6));
    setIgSaving(false);
  };

  const handleIgDisconnect = async () => {
    if (!confirm('Instagramの連携を解除しますか？')) return;
    await fetch('/api/instagram', { method: 'DELETE' });
    setIgConnected(false);
    setIgUsername('');
    setIgMedia([]);
    setIgMsg('連携を解除しました');
  };

  // Google のお店を、名前と地域でさがして選ぶ（2026-12-23まで、Place ID を自分で調べて貼り付けてもらっていた）
  const [gmbQuery, setGmbQuery] = useState('');
  const [gmbHits, setGmbHits] = useState<{ id: string; name: string; address: string }[] | null>(null);
  const [gmbSearching, setGmbSearching] = useState(false);
  const handleGmbSearch = async () => {
    if (gmbQuery.trim().length < 2) return;
    setGmbSearching(true); setGmbMsg('');
    try {
      const res = await fetch(`/api/google/places?q=${encodeURIComponent(gmbQuery.trim())}`);
      const d = await res.json().catch(() => ({})) as { places?: { id: string; name: string; address: string }[]; error?: string };
      if (!res.ok) { setGmbMsg(`エラー: ${d.error ?? 'さがせませんでした'}`); return; }
      setGmbHits(d.places ?? []);
    } catch { setGmbMsg('エラー: さがせませんでした。通信を確かめて、もう一度お試しください'); }
    finally { setGmbSearching(false); }
  };
  const handleGmbPick = async (id: string) => {
    setGmbSaving(true); setGmbMsg('');
    try {
      await sendJson('/api/account/profile', 'PATCH', { gmb_place_id: id });
      setGmbPlaceId(id); setGmbSaved(id); setGmbHits(null);
      await handleGmbPreview(id);
    } catch (e) { setGmbMsg(`保存に失敗しました: ${(e as Error).message}`); }
    setGmbSaving(false);
  };

  const handleGmbPreview = async (id = gmbPlaceId.trim()) => {
    if (!id) return;
    setGmbPreviewLoading(true);
    setGmbMsg('');
    try {
      const res = await fetch(`/api/google/reviews?placeId=${encodeURIComponent(id)}`);
      if (!res.ok) { const e = await res.json(); setGmbMsg(`エラー: ${e.error ?? '確認できませんでした'}`); return; }
      const d = await res.json();
      setGmbPreview({ name: d.name, rating: d.rating, totalRatings: d.totalRatings });
      setGmbReviews(d.reviews || []);
    } catch { setGmbMsg('エラー: 口コミを読み込めませんでした。通信を確かめて、もう一度お試しください'); }
    finally { setGmbPreviewLoading(false); }
  };

  const handleReviewReply = async (idx: number, review: { author_name: string; rating: number; text: string }) => {
    if (!gmbPreview) return;
    setReviewReplyLoading(idx);
    setReviewReplyError('');
    try {
      const res = await fetch('/api/ai/review-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewText: review.text,
          reviewerName: review.author_name,
          rating: review.rating,
          businessName: gmbPreview.name,
        }),
      });
      const d = await res.json().catch(() => ({} as { replies?: string[]; error?: string }));
      if (res.ok && d.replies) setReviewReplies(prev => ({ ...prev, [idx]: d.replies }));
      // 以前は else が無く、上限(429)でもサーバ落ち(500)でも**何も出なかった**。
      // 押しても画面が変わらないので「AIが遅い」と思われ、不具合として届かない。
      else setReviewReplyError(d.error || `返信案を作れませんでした (${res.status})`);
    } catch {
      setReviewReplyError('返信案を作れませんでした。通信を確かめて、もう一度お試しください');
    } finally {
      setReviewReplyLoading(null);
    }
  };

  const inputCls = 'w-full bg-white border border-gray-200 rounded-lg px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 outline-none focus:border-sky-500 transition-colors';

  const [igDisconnectConfirm, setIgDisconnectConfirm] = useState(false);

  const handleIgDisconnectClick = () => setIgDisconnectConfirm(true);
  const handleIgDisconnectCancel = () => setIgDisconnectConfirm(false);
  const handleIgDisconnectConfirm = async () => {
    setIgDisconnectConfirm(false);
    // 結果を見ずに「解除しました」と出していた。失敗しても必ず成功表示になる。
    // 一度そう出た後は誰も確かめないので、繋がったままなのに気づけない。
    let ok = false;
    try {
      const res = await fetch('/api/instagram', { method: 'DELETE' });
      ok = res.ok;
    } catch { ok = false; }
    if (!ok) { setIgMsg('連携を解除できませんでした。通信を確かめて、もう一度お試しください'); return; }
    setIgConnected(false);
    setIgUsername('');
    setIgMedia([]);
    setIgMsg('連携を解除しました');
  };

  const pwStrength = (() => {
    if (!newPw) return 0;
    if (newPw.length < 8) return 1;
    if (newPw.length < 12) return 2;
    return 3;
  })();

  type Tab = 'account' | 'domain' | 'integrations' | 'danger';
  // ダッシュボードから /laruHP/settings?tab=domain で直接開けるようにする
  const tabParam = searchParams.get('tab');
  const initialTab: Tab = (['account', 'domain', 'integrations', 'danger'] as const)
    .includes(tabParam as Tab) ? (tabParam as Tab) : 'account';
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);

  const TABS: { id: Tab; label: string }[] = [
    { id: 'account', label: 'アカウント' },
    { id: 'domain', label: '独自ドメイン' },
    { id: 'integrations', label: '外部連携' },
    { id: 'danger', label: '退会・削除' },
  ];

  return (
    <AppShell title="アカウント設定">
      {/* Tabs */}
      <div className="border-b border-sky-100 bg-white/70 backdrop-blur-md">
        <div className="max-w-xl mx-auto px-6 flex gap-1 overflow-x-auto scrollbar-hide">
          {TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-3 text-xs font-bold border-b-2 transition-colors whitespace-nowrap flex-shrink-0 ${activeTab === tab.id ? (tab.id === 'danger' ? 'border-red-500 text-red-600' : 'border-sky-600 text-sky-700') : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            >
              {tab.id === 'danger' && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-400 mr-1.5 mb-0.5" />}
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="max-w-xl mx-auto px-6 py-10 space-y-8">

        {/* ── Account tab ── */}
        {activeTab === 'account' && <>

        {/* Plan */}
        {!planLoading && (
          <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
            <h2 className="font-bold text-sm mb-1 text-gray-900">現在のプラン</h2>
            {clientCompany ? (
              <p className="text-gray-600 text-sm leading-relaxed" data-testid="client-plan">
                {plan
                  ? 'この会社は、エージェンシー（代理店）のご契約で使えます。この会社での契約・お支払いはありません。'
                  : 'エージェンシー（代理店）のご契約が、いまは使えない状態です。内容は残っています。代理店の方にご確認ください。'}
              </p>
            ) : <>
            <p className="text-gray-500 text-xs mb-4">ご契約中のプランと料金です。</p>
            {plan ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className={`inline-flex items-center gap-2 border rounded-lg px-3 py-2 text-sm font-bold ${PLAN_LABELS[plan]?.color ?? 'text-gray-600 bg-gray-50 border-gray-200'}`}>
                    {setName ?? PLAN_LABELS[plan]?.name ?? plan}
                    {!setName && byCard && PLAN_LABELS[plan] && <span className="font-normal text-xs opacity-70">{perMonthText(PLAN_LABELS[plan].price)}</span>}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {plan === 'agency' && (
                      <Link href="/laruHP/agency" className="text-xs text-violet-600 hover:text-violet-500 border border-violet-200 rounded-lg px-3 py-2 transition-colors">
                        代理店管理
                      </Link>
                    )}
                    <Link href={setName ? '/laruHP/set' : '/laruHP/plans'} className="text-xs text-sky-600 hover:text-sky-500 border border-sky-200 rounded-lg px-3 py-2 transition-colors">
                      {setName ? 'セットの変更' : 'プラン変更'}
                    </Link>
                    <button
                      onClick={openBillingPortal}
                      disabled={portalLoading}
                      className="text-xs text-gray-600 hover:text-gray-800 border border-gray-200 hover:border-gray-300 rounded-lg px-3 py-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {portalLoading ? '読み込み中...' : 'サブスクリプション管理'}
                    </button>
                  </div>
                </div>
                {portalMsg && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{portalMsg}</p>}
              </div>
            ) : (
              <div className="text-sm text-gray-500">
                プランが設定されていません。
                <Link href="/laruHP/plans" className="ml-2 text-sky-600 hover:text-sky-500">プランを選ぶ →</Link>
              </div>
            )}
            </>}
          </section>
        )}

        {/* LARU アカウントの形：2 つ以上の会社に入っている人の切り替え（クライアントの会社も） */}
        {laruAccounts && <CompanySwitch />}

        {/* LARU アカウントの形：メールアドレス・パスワードは LARU アカウントの画面で変える */}
        {laruAccounts && (
          <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6" data-testid="laru-account-settings">
            <h2 className="font-bold text-sm mb-1 text-gray-900">LARU アカウント</h2>
            <p className="text-gray-500 text-xs mb-4">メールアドレス・パスワードの変更は、LARU アカウントの画面で行います。LARU HP・LARUbot・LARU CALL・LARU SEO で同じアカウントです。</p>
            <a href={LARU_ACCOUNT_URL} target="_blank" rel="noopener noreferrer" className="inline-block bg-sky-600 hover:bg-sky-500 text-white font-bold py-2.5 px-4 rounded-lg text-sm transition-colors">LARU アカウントの画面を開く</a>
          </section>
        )}

        {/* Email */}
        {!laruAccounts && (
        <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
          <h2 className="font-bold text-sm mb-1 text-gray-900">メールアドレスの変更</h2>
          <p className="text-gray-500 text-xs mb-5">新しいメールアドレスに確認メールが送信されます。</p>
          <form onSubmit={handleEmailChange} className="space-y-3">
            <input type="email" placeholder="新しいメールアドレス" value={email} onChange={e => setEmail(e.target.value)} className={inputCls} required />
            {emailMsg && <p className={`text-xs ${emailMsg.startsWith('エラー') ? 'text-red-600' : 'text-emerald-700'}`}>{emailMsg}</p>}
            <button type="submit" disabled={emailLoading} className="w-full bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg text-sm transition-colors">
              {emailLoading ? '送信中...' : '確認メールを送信'}
            </button>
          </form>
        </section>
        )}

        <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
          <h2 className="font-bold text-sm mb-1 text-gray-900">週次レポート</h2>
          <p className="text-gray-500 text-xs mb-4">直近7日間の訪問数と未読の問い合わせを、毎週1回メールでお知らせします。</p>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <span className="text-sm font-semibold text-gray-800">メールで受け取る</span>
            <input
              type="checkbox"
              checked={digestEnabled}
              disabled={digestSaving}
              onChange={async e => {
                const previous = digestEnabled;
                const enabled = e.target.checked;
                setDigestEnabled(enabled); setDigestSaving(true); setDigestMsg('');
                const response = await fetch('/api/digest/settings', {
                  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
                });
                if (!response.ok) { setDigestEnabled(previous); setDigestMsg('保存できませんでした。もう一度お試しください。'); }
                else setDigestMsg('保存しました。');
                setDigestSaving(false);
              }}
              className="h-5 w-5 accent-sky-600"
            />
          </label>
          {digestMsg && <p className={`mt-3 text-xs ${digestMsg.includes('できません') ? 'text-red-600' : 'text-emerald-700'}`}>{digestMsg}</p>}
        </section>

        {/* Password */}
        {!laruAccounts && (
        <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
          <h2 className="font-bold text-sm mb-1 text-gray-900">パスワードの変更</h2>
          <p className="text-gray-500 text-xs mb-5">8文字以上で設定してください。</p>
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <input type="password" autoComplete="current-password" placeholder="現在のパスワード（確認用）" value={currentPw} onChange={e => setCurrentPw(e.target.value)} className={inputCls} />
            <div>
              <input type="password" autoComplete="new-password" placeholder="新しいパスワード（8文字以上）" value={newPw} onChange={e => setNewPw(e.target.value)} className={inputCls} required />
              {newPw && (
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden flex gap-0.5">
                    {[1, 2, 3].map(level => (
                      <div key={level} className={`flex-1 rounded-full transition-all ${pwStrength >= level ? (level === 1 ? 'bg-red-400' : level === 2 ? 'bg-amber-400' : 'bg-green-500') : 'bg-gray-100'}`} />
                    ))}
                  </div>
                  <span className={`text-[10px] font-bold ${pwStrength === 1 ? 'text-red-500' : pwStrength === 2 ? 'text-amber-500' : 'text-green-600'}`}>
                    {pwStrength === 1 ? '弱い' : pwStrength === 2 ? '普通' : '強い'}
                  </span>
                </div>
              )}
            </div>
            <input type="password" autoComplete="new-password" placeholder="新しいパスワード（確認）" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} className={inputCls} required />
            {pwMsg && <p className={`text-xs ${pwMsg.startsWith('エラー') || pwMsg.includes('一致') || pwMsg.includes('文字') ? 'text-red-600' : 'text-emerald-700'}`}>{pwMsg}</p>}
            <button type="submit" disabled={pwLoading} className="w-full bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg text-sm transition-colors">
              {pwLoading ? '変更中...' : 'パスワードを変更'}
            </button>
          </form>
        </section>
        )}

        {/* Agency white-label */}
        {plan === 'agency' && !clientCompany && (
          <section className="bg-white border border-violet-200 shadow-sm rounded-2xl p-6">
            <h2 className="font-bold text-sm mb-1 text-gray-900">ホワイトラベル設定</h2>
            <p className="text-gray-500 text-xs mb-5">ビルダーのヘッダーに表示されるロゴを差し替えます。クライアントに見せる画面から LARU HP ブランドを非表示にできます。</p>
            <div className="space-y-3">
              <div className="flex gap-2 items-center">
                {brandLogoUrl && (
                  <img src={brandLogoUrl} alt="ロゴプレビュー" className="h-8 w-auto max-w-[120px] object-contain rounded border border-gray-200" />
                )}
                {!brandLogoUrl && (
                  <LaruHpLogo size={18} />
                )}
                <span className="text-xs text-gray-500">現在のロゴ</span>
              </div>
              <input
                type="url"
                placeholder="ロゴ画像のURL（PNG / SVG 推奨）"
                value={brandLogoUrl}
                onChange={e => { setBrandLogoUrl(e.target.value); setBrandLogoMsg(''); }}
                className={inputCls}
              />
              {brandLogoMsg && (
                <p className={`text-xs ${brandLogoMsg.includes('エラー') ? 'text-red-600' : 'text-emerald-700'}`}>{brandLogoMsg}</p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={async () => {
                    setBrandLogoLoading(true);
                    setBrandLogoMsg('');
                    const res = await fetch('/api/account/brand', {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ brand_logo_url: brandLogoUrl }),
                    });
                    setBrandLogoMsg(res.ok ? '保存しました' : 'エラーが発生しました');
                    setBrandLogoLoading(false);
                  }}
                  disabled={brandLogoLoading}
                  className="flex-1 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg text-sm transition-colors"
                >
                  {brandLogoLoading ? '保存中...' : 'ロゴURLを保存'}
                </button>
                {brandLogoUrl && (
                  <button
                    onClick={async () => {
                      setBrandLogoLoading(true);
                      const res = await fetch('/api/account/brand', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ brand_logo_url: '' }),
                      });
                      if (res.ok) { setBrandLogoUrl(''); setBrandLogoMsg('リセットしました'); }
                      setBrandLogoLoading(false);
                    }}
                    disabled={brandLogoLoading}
                    className="border border-gray-200 text-gray-600 hover:text-gray-900 disabled:opacity-50 disabled:cursor-not-allowed py-2.5 px-4 rounded-lg text-sm transition-colors"
                  >
                    リセット
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        </> /* end account tab */}

        {/* ── Domain tab ── */}
        {activeTab === 'domain' && <DomainSettings />}

        {/* ── Integrations tab ── */}
        {activeTab === 'integrations' && <>

        {/* Integration status summary */}
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-3">連携ステータス</p>
          <div className="flex flex-wrap gap-2">
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${gscConnected ? 'bg-green-50 border-green-200 text-green-700' : 'bg-gray-50 border-gray-200 text-gray-400'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${gscConnected ? 'bg-green-500' : 'bg-gray-300'}`} />
              Search Console {gscConnected ? (gscSiteUrl ? `(${gscSiteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')})` : '接続済') : '未連携'}
            </div>
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${gmbSaved ? 'bg-green-50 border-green-200 text-green-700' : 'bg-gray-50 border-gray-200 text-gray-400'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${gmbSaved ? 'bg-green-500' : 'bg-gray-300'}`} />
              Google マップ {gmbSaved ? '設定済' : '未設定'}
            </div>
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${igConnected ? 'bg-green-50 border-green-200 text-green-700' : 'bg-gray-50 border-gray-200 text-gray-400'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${igConnected ? 'bg-green-500' : 'bg-gray-300'}`} />
              Instagram {igConnected ? `@${igUsername}` : '未連携'}
            </div>
          </div>
        </div>

        {/* Google Search Console */}
        <section id="gsc" className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
          <h2 className="font-bold text-sm mb-1 text-gray-900">Google 検索での見つかり方（Search Console）</h2>
          <p className="text-gray-500 text-xs mb-3">検索に出た回数・押された回数・よく検索された言葉を、ダッシュボードで見られます。</p>
          <details className="mb-4">
            <summary className="text-xs text-sky-600 hover:text-sky-500 cursor-pointer font-semibold select-none">つなぎ方を見る ›</summary>
            <ol className="mt-2 ml-4 space-y-1.5 list-decimal text-xs text-gray-600">
              <li><a href="https://search.google.com/search-console" target="_blank" rel="noopener noreferrer" className="text-sky-500 hover:underline">Google Search Console</a> を、Google のアカウントで開く</li>
              <li>「URL プレフィックス」に、公開中のサイトの URL を入れて「続行」を押す</li>
              <li>「HTML タグ」を開いて、出てきたタグをコピーし、<Link href="/laruHP/seo" className="text-sky-700 underline">SEO設定</Link>の「確認コード」に貼り付けて保存する</li>
              <li>Search Console に戻って「確認」を押す</li>
              <li>下のボタンで、Google とつなぐ</li>
            </ol>
          </details>
          {gscMsg && (
            <p className={`text-xs mb-4 px-3 py-2 rounded-lg border ${gscMsg.startsWith('error:') ? 'text-red-600 bg-red-50 border-red-200' : 'text-green-700 bg-green-50 border-green-200'}`}>
              {gscMsg.replace('error:', '')}
            </p>
          )}
          {gscLoading ? (
            <div className="flex items-center gap-2 text-xs text-gray-400">
              <svg className="animate-spin w-4 h-4 text-gray-300" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeOpacity="0.2"/><path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/></svg>
              連携状態を確認中...
            </div>
          ) : !gscConnected ? (
            <a
              href="/api/auth/google"
              className="inline-flex items-center gap-2 bg-white border border-gray-200 hover:border-orange-300 hover:text-orange-600 text-gray-700 font-semibold text-sm px-4 py-2.5 rounded-lg transition-all"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.06 12.25c0-.85-.08-1.67-.22-2.45H12v4.63h6.2a5.3 5.3 0 0 1-2.3 3.48v2.89h3.72c2.18-2 3.44-4.96 3.44-8.55z"/>
                <path fill="#34A853" d="M12 24c3.11 0 5.72-1.03 7.62-2.8l-3.72-2.89c-1.03.69-2.35 1.1-3.9 1.1-3 0-5.54-2.03-6.45-4.75H1.7v2.98A11.99 11.99 0 0 0 12 24z"/>
                <path fill="#FBBC05" d="M5.55 14.66a7.2 7.2 0 0 1 0-4.6V7.08H1.7a12 12 0 0 0 0 10.56l3.85-2.98z"/>
                <path fill="#EA4335" d="M12 4.75c1.69 0 3.2.58 4.4 1.72l3.3-3.3C17.71 1.2 15.1 0 12 0 7.3 0 3.25 2.7 1.7 7.08l3.85 2.98C6.46 7.34 9 4.75 12 4.75z"/>
              </svg>
              Googleアカウントで連携する
            </a>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm">
                <span className="text-green-600 font-semibold">✓ 連携済み</span>
                {gscSiteUrl && <span className="text-gray-400 text-xs">{gscSiteUrl}</span>}
              </div>

              {gscAvailableSites.length > 0 && (
                <div className="space-y-2">
                  <label className="text-xs text-gray-600 block">プロパティを選択</label>
                  <div className="flex gap-2">
                    <select
                      value={gscSelectVal}
                      onChange={e => setGscSelectVal(e.target.value)}
                      className={inputCls + ' flex-1'}
                    >
                      <option value="">-- プロパティを選択 --</option>
                      {gscAvailableSites.map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <button
                      onClick={async () => {
                        if (!gscSelectVal) return;
                        setGscSaving(true);
                        setGscMsg('');
                        const res = await fetch('/api/search-console/settings', {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ siteUrl: gscSelectVal }),
                        });
                        if (res.ok) { setGscSiteUrl(gscSelectVal); setGscMsg('プロパティを保存しました'); }
                        else setGscMsg('error:保存に失敗しました');
                        setGscSaving(false);
                      }}
                      disabled={gscSaving || !gscSelectVal}
                      className="bg-green-600 hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 px-4 rounded-lg text-sm transition-colors whitespace-nowrap"
                    >
                      {gscSaving ? '保存中...' : '保存'}
                    </button>
                  </div>
                </div>
              )}

              <button
                onClick={async () => {
                  setGscSaving(true);
                  const res = await fetch('/api/search-console/settings', { method: 'DELETE' });
                  if (res.ok) {
                    setGscConnected(false);setGscSiteUrl(null);setGscAvailableSites([]);setGscSelectVal('');setGscMsg('');
                  } else setGscMsg('error:連携解除を保存できませんでした。もう一度お試しください。');
                  setGscSaving(false);
                }}
                disabled={gscSaving}
                className="text-xs text-gray-400 hover:text-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                連携を解除する
              </button>
            </div>
          )}
        </section>

        {/* Instagram */}
        <section id="instagram" className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
          <div className="flex items-start gap-3 mb-4">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'linear-gradient(135deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="white" aria-hidden="true"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>
            </div>
            <div>
              <h2 className="font-bold text-sm text-gray-900">Instagram連携</h2>
              <p className="text-gray-500 text-xs mt-0.5">つなぐと、サイトの「Instagram」の節に、新しい投稿が自動でならびます。</p>
            </div>
          </div>

          {igConnected ? (
            <>
              <div className="flex items-center gap-3 bg-pink-50 border border-pink-200 rounded-xl px-4 py-3 mb-4">
                <div className="w-4 h-4 rounded-full" style={{ background: 'linear-gradient(135deg,#f09433,#bc1888)' }} />
                <div className="flex-1">
                  <div className="font-semibold text-sm text-gray-900">@{igUsername}</div>
                  <div className="text-xs text-gray-500">連携済み</div>
                </div>
                {igDisconnectConfirm ? (
                  <div className="flex items-center gap-1.5">
                    <button onClick={handleIgDisconnectConfirm} className="text-[10px] font-bold text-white bg-red-500 hover:bg-red-600 px-2 py-1 rounded-lg transition-colors">解除する</button>
                    <button onClick={handleIgDisconnectCancel} className="text-[10px] text-gray-500 hover:text-gray-700 px-2 py-1 rounded-lg border border-gray-200 transition-colors">戻る</button>
                  </div>
                ) : (
                  <button onClick={handleIgDisconnectClick} className="text-xs text-gray-400 hover:text-red-500 transition-colors">解除</button>
                )}
              </div>

              {igMedia.length > 0 && (
                <div className="grid grid-cols-3 gap-1.5 mb-4 rounded-xl overflow-hidden">
                  {igMedia.map(m => (
                    <a key={m.id} href={m.permalink} target="_blank" rel="noopener noreferrer" className="block aspect-square bg-gray-100 overflow-hidden group">
                      <img src={m.media_url} alt={m.caption?.slice(0, 30) ?? ''} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" />
                    </a>
                  ))}
                </div>
              )}

              <p className="text-xs text-gray-500">サイトに出すには、制作スタジオの「節を足す」から「Instagram」を足して、公開してください。新しい投稿は、そのあと自動で出ます。</p>
            </>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-gray-600 mb-1.5 block">アクセストークン</label>
                <input
                  type="password"
                  autoComplete="off"
                  value={igToken}
                  onChange={e => setIgToken(e.target.value)}
                  placeholder="Instagram Graph API アクセストークン"
                  className={inputCls}
                />
                <p className="text-[10px] text-gray-400 mt-1">
                  Meta の開発者向けの画面で作ったアクセストークンを貼り付けます。期限は、こちらで自動で延ばします。
                </p>
                <details className="mt-2">
                  <summary className="text-[10px] text-sky-600 hover:text-sky-500 cursor-pointer font-semibold select-none">トークン取得方法 ›</summary>
                  <ol className="mt-2 ml-3 space-y-1 list-decimal text-[10px] text-gray-500">
                    <li>Instagram のアプリの設定で、アカウントの種類を「ビジネス」か「クリエイター」にする（個人のアカウントのままでは、つなげません）</li>
                    <li><a href="https://developers.facebook.com/" target="_blank" rel="noopener noreferrer" className="text-sky-500 hover:underline">Meta for Developers</a> で、種類が「Business（ビジネス）」のアプリを作り、「Instagram」を足す</li>
                    <li>「Instagram」→「API setup with Instagram business login」を開き、お店のアカウントの横の「Generate token」を押して、Instagram にログインする</li>
                    <li>出てきた長い文字を、上の欄に貼り付ける</li>
                  </ol>
                </details>
              </div>

              {igMsg && (
                <p className={`text-xs font-semibold ${igMsg.startsWith('エラー') ? 'text-red-600' : 'text-green-600'}`}>{igMsg}</p>
              )}

              <button
                onClick={handleIgConnect}
                disabled={!igToken.trim() || igSaving}
                className="w-full text-sm bg-gradient-to-r from-pink-500 to-purple-600 hover:from-pink-400 hover:to-purple-500 text-white font-bold py-2.5 rounded-xl transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {igSaving ? '接続中...' : 'Instagramと連携する'}
              </button>
            </div>
          )}
        </section>

        {/* GMB (Google My Business) */}
        <section id="gmb" className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
          <div className="flex items-start gap-3 mb-4">
            <div className="w-9 h-9 rounded-xl bg-green-100 flex items-center justify-center flex-shrink-0">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-green-700" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
            </div>
            <div>
              <h2 className="font-bold text-sm text-gray-900">Google のお店の口コミ</h2>
              <p className="text-gray-500 text-xs mt-0.5">Google マップに出ているお店を選ぶと、評価と新しい口コミをここで見られます。返信の文の案も、AI が作ります。</p>
            </div>
          </div>

          {gmbSaved && gmbPreview && (
            <div className="flex items-center gap-3 bg-green-50 border border-green-200 rounded-xl px-4 py-3 mb-4">
              <div className="text-green-600">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-sm text-gray-900 truncate">{gmbPreview.name}</div>
                <div className="text-xs text-gray-500">
                  ★ {gmbPreview.rating?.toFixed(1)} · {gmbPreview.totalRatings?.toLocaleString()}件の口コミ
                </div>
              </div>
              <span className="text-[10px] text-green-700 bg-green-100 px-2 py-0.5 rounded-full font-bold">選んであります</span>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label htmlFor="gmb-q" className="text-xs font-semibold text-gray-600 mb-1.5 block">{gmbSaved ? '別のお店に変える：お店の名前と、地域' : 'お店の名前と、地域'}</label>
              <div className="flex gap-2">
                <input id="gmb-q" type="text" value={gmbQuery} onChange={e => setGmbQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void handleGmbSearch(); } }}
                  placeholder="例：さくら珈琲店 世田谷区" className={inputCls} />
                <button type="button" onClick={handleGmbSearch} disabled={gmbQuery.trim().length < 2 || gmbSearching}
                  className="flex-shrink-0 text-sm bg-sky-700 hover:bg-sky-600 text-white font-bold px-5 rounded-xl transition-all disabled:opacity-40 disabled:cursor-not-allowed">
                  {gmbSearching ? 'さがしています...' : 'さがす'}
                </button>
              </div>
            </div>

            {gmbMsg && <p className="text-xs font-semibold text-red-600" role="alert">{gmbMsg.replace(/^エラー: /, '')}</p>}
            {gmbPreviewLoading && <p className="text-xs text-gray-500">読み込んでいます...</p>}

            {gmbHits && (gmbHits.length ? (
              <ul className="border border-gray-200 rounded-xl divide-y divide-gray-100 overflow-hidden">
                {gmbHits.map(h => (
                  <li key={h.id}>
                    <button type="button" onClick={() => handleGmbPick(h.id)} disabled={gmbSaving} className="w-full text-left px-4 py-3 hover:bg-sky-50 disabled:opacity-50 transition-colors">
                      <span className="block text-sm font-semibold text-gray-900">{h.name}</span>
                      <span className="block text-xs text-gray-500 mt-0.5">{h.address}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-gray-500">見つかりませんでした。Google マップに出ている名前で、もう一度さがしてください。</p>)}

            {gmbSaved && !gmbHits && (
              <button type="button" onClick={async () => { setGmbSaving(true); try { await sendJson('/api/account/profile', 'PATCH', { gmb_place_id: '' }); setGmbSaved(''); setGmbPlaceId(''); setGmbPreview(null); setGmbReviews([]); } catch (e) { setGmbMsg((e as Error).message); } setGmbSaving(false); }}
                disabled={gmbSaving} className="text-xs text-red-600 hover:underline disabled:opacity-50">口コミを出すのをやめる</button>
            )}
          </div>
        </section>

        {/* GMB Reviews with AI Reply */}
        {gmbReviews.length > 0 && (
          <section className="bg-white border border-gray-200 shadow-sm rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-4">
              <div className="w-6 h-6 rounded-lg bg-purple-100 flex items-center justify-center flex-shrink-0">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-purple-700"><path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"/></svg>
              </div>
              <h2 className="font-bold text-sm text-gray-900">AI口コミ返信文生成</h2>
            </div>
            <p className="text-xs text-gray-500 mb-4">口コミに対してAIが返信案を3パターン提案します。コピーして活用してください。</p>

            <div className="space-y-4">
              {gmbReviews.map((review, idx) => (
                <div key={idx} className="border border-gray-200 rounded-xl p-4">
                  <div className="flex items-start gap-3 mb-3">
                    <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-sm font-bold text-gray-500 flex-shrink-0">
                      {review.author_name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-gray-900">{review.author_name}</span>
                        <span className="text-amber-500 text-xs">{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</span>
                        <span className="text-[10px] text-gray-400">{review.relative_time_description}</span>
                      </div>
                      <p className="text-xs text-gray-600 mt-0.5 line-clamp-3">{review.text}</p>
                    </div>
                  </div>

                  {reviewReplies[idx] ? (
                    <div className="space-y-2">
                      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">返信案（3パターン）</div>
                      {reviewReplies[idx].map((reply, ri) => (
                        <div
                          key={ri}
                          className={`border rounded-lg p-3 cursor-pointer transition-all ${reviewReplySelected[idx] === reply ? 'border-sky-400 bg-sky-50' : 'border-gray-200 hover:border-sky-200'}`}
                          onClick={() => setReviewReplySelected(prev => ({ ...prev, [idx]: reply }))}
                        >
                          <div className="text-xs text-gray-700 leading-relaxed">{reply}</div>
                          <div className="flex items-center gap-2 mt-2">
                            {reviewReplySelected[idx] === reply && <span className="text-[9px] text-sky-600 font-bold">✓ 選択中</span>}
                            <button
                              onClick={e => { e.stopPropagation(); navigator.clipboard.writeText(reply); }}
                              className="ml-auto text-[10px] bg-gray-100 hover:bg-sky-100 border border-gray-200 text-gray-600 px-2 py-0.5 rounded transition-all"
                            >
                              コピー
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => handleReviewReply(idx, review)}
                        disabled={reviewReplyLoading === idx}
                        className="w-full text-xs bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 font-bold py-2 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {reviewReplyLoading === idx ? 'AIが生成中...' : '✨ AI返信案を生成する'}
                      </button>
                      {reviewReplyError && (
                        <p role="alert" className="mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {reviewReplyError}
                        </p>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        </> /* end integrations tab */}

        {/* ── Danger tab ── */}
        {activeTab === 'danger' && <>

        {/* Export data */}
        <section className="bg-white border border-gray-200 rounded-2xl p-6 mb-4">
          <h2 className="font-bold text-sm text-gray-900 mb-1">データのエクスポート</h2>
          <p className="text-gray-500 text-xs mb-5">サイト設定・問い合わせ履歴をJSONファイルとしてダウンロードします。削除前にバックアップとして保存できます。</p>
          <button
            onClick={async () => {
              const [sitesRes, contactsRes] = await Promise.all([
                fetch('/api/sites').then(r => r.json()),
                fetch('/api/contacts').then(r => r.json()),
              ]);
              const payload = {
                exported_at: new Date().toISOString(),
                sites: sitesRes.sites || [],
                contacts: contactsRes.contacts || [],
              };
              const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `laruHP_export_${new Date().toISOString().split('T')[0]}.json`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="flex items-center gap-2 bg-gray-900 hover:bg-gray-700 text-white font-bold py-2.5 px-4 rounded-lg text-sm transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            データをダウンロード (JSON)
          </button>

          <div className="mt-6 pt-5 border-t border-gray-100">
            <h3 className="font-bold text-sm text-gray-900 mb-1">ページをHTMLで書き出す</h3>
            <p className="text-gray-500 text-xs mb-1">作ったページを1枚のHTMLファイルとして保存します。ほかのサーバーに置いても表示できます。</p>
            <p className="text-gray-400 text-[11px] mb-4">お問い合わせフォーム・予約・ショップ・会員ページなどLARU HPの機能は、このファイル単体では動きません（文章・写真・デザインはそのまま残ります）。</p>
            <button
              onClick={async () => {
                setHtmlExportLoading(true);
                setHtmlExportMsg('');
                try {
                  const res = await fetch('/api/sites');
                  const data = await res.json();
                  const sites: { id: string; name: string }[] = data.sites || [];
                  if (!sites.length) { setHtmlExportMsg('書き出せるページがまだありません。'); return; }
                  for (const site of sites) {
                    const a = document.createElement('a');
                    a.href = `/api/sites/${site.id}/export-html`;
                    a.download = '';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    await new Promise(r => setTimeout(r, 400));
                  }
                  setHtmlExportMsg(sites.length > 1 ? `${sites.length}件のページを書き出しました。` : '書き出しました。');
                } catch {
                  setHtmlExportMsg('書き出せませんでした。時間をおいてお試しください。');
                } finally {
                  setHtmlExportLoading(false);
                }
              }}
              disabled={htmlExportLoading}
              className="flex items-center gap-2 bg-gray-900 hover:bg-gray-700 disabled:opacity-50 text-white font-bold py-2.5 px-4 rounded-lg text-sm transition-colors"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              {htmlExportLoading ? '書き出しています…' : 'ページをダウンロード (HTML)'}
            </button>
            {htmlExportMsg && <p className="text-xs text-gray-500 mt-3">{htmlExportMsg}</p>}
          </div>
        </section>

        {/* LARU アカウントの形：アカウントの削除は LARU アカウントの画面で（会社のサイトは、会社を閉じたときに消える） */}
        {laruAccounts && (
          <section className="bg-red-50 border border-red-200 rounded-2xl p-6" data-testid="laru-account-delete">
            <h2 className="font-bold text-sm text-red-600 mb-1">アカウントの削除</h2>
            <p className="text-gray-600 text-xs mb-4">LARU アカウントの削除は、LARU アカウントの画面で行います。会社のサイトは会社のものなので、会社を閉じたときに消えます。</p>
            {deletionInfo?.billing_continues && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4" data-testid="delete-billing">LARU HP のご契約：{billingNoteBeforeDeletion(true, deletionInfo.billing_ends_at, deletionInfo.billing_reason)}</p>
            )}
            <a href={LARU_ACCOUNT_URL} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-bold text-red-600 underline">LARU アカウントの画面を開く</a>
          </section>
        )}

        {/* Delete account */}
        {!laruAccounts && (
        <section className="bg-red-50 border border-red-200 rounded-2xl p-6">
          <h2 className="font-bold text-sm text-red-600 mb-1">アカウントの削除</h2>
          <p className="text-gray-500 text-xs mb-5">アカウントを削除すると、すべてのサイトとデータが完全に削除されます。この操作は取り消せません。</p>
          {deletedMsg ? (
            <div className="space-y-3" data-testid="delete-done">
              <p className="text-sm text-gray-800">{deletedMsg}</p>
              <Link href="/laruHP" className="inline-block text-sm font-bold text-sky-600">トップへ戻る</Link>
            </div>
          ) : (
          <div className="space-y-3">
            {(() => {
              const note = billingNoteBeforeDeletion(deletionInfo?.billing_continues, deletionInfo?.billing_ends_at, deletionInfo?.billing_reason);
              return note ? <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3" data-testid="delete-billing">{note}</p> : null;
            })()}
            {deletionInfo?.in_progress && <p className="text-xs text-gray-700">前回、削除が途中で止まっています。もう一度押すと、続きから進みます。</p>}
            <input
              type="text"
              placeholder="「削除する」と入力してください"
              value={deleteConfirm}
              onChange={e => setDeleteConfirm(e.target.value)}
              className={`${inputCls} ${deleteConfirm === '削除する' ? 'border-red-500 bg-red-50 text-red-900 focus:border-red-500' : ''}`}
            />
            {deleteMsg && <p className="text-xs text-red-600">{deleteMsg}</p>}
            <button
              onClick={handleDeleteAccount}
              disabled={deleteConfirm !== '削除する' || deleteLoading}
              className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-lg text-sm transition-colors"
            >
              {deleteLoading ? '削除中...' : 'アカウントを完全に削除する'}
            </button>
          </div>
          )}
        </section>
        )}

        </> /* end danger tab */}

      </div>
    
    </AppShell>
  );
}
