'use client';
import { AI_REPLIES_PER_MONTH, MONTHLY, ANNUAL, ANNUAL_TOTAL, PLANS, SUITE_LINKS } from '@/lib/laruhp-facts';
import { useState, useEffect, Suspense, createContext, useContext } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import LaruHpLogo from '@/components/laruhp/LaruHpLogo';
import { readProfile } from '@/lib/hp-account/web-data';
import { SETS, SETS_LIVE } from '@/lib/set-plans';
import { trackBeginCheckout } from '@/lib/funnel';
import { hasServiceAccess } from '@/lib/subscription-access';
import PublicFooter from '@/components/laruhp/PublicFooter';
import { Cut } from '@/components/Cut';
import { LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import { shownWord, shownYen, WEB_TAX } from '@/lib/consumption-tax';

// ログイン中ユーザーの現契約。既存契約者はボタンを「このプランに変更／ご利用中」に切り替える。
const CurrentPlanContext = createContext<{ plan: string | null; subscribed: boolean; /** 年払いで契約中 */ yearly: boolean }>({ plan: null, subscribed: false, yearly: false });

type Availability = 'yes' | 'no' | 'limited' | (string & {});

interface FeatureRow {
  label: string;
  hp: Availability;
  lite: Availability;
  hpBot: Availability;
  hpBotSeo: Availability;
}

const FEATURE_ROWS: FeatureRow[] = [
  { label: 'HP作成・公開',            hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'AIコンテンツ生成',        hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'ビジュアルエディタ',      hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'SEO自動最適化',           hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  // 付く LARUbot は Lite と Standard で違う（lib/laru-entitlement.ts）。以前は全部「Lite」と書いていた（2026-10-20）
  { label: 'AIチャットボット（LARUbot）', hp: 'no',  lite: 'Lite', hpBot: 'Standard', hpBotSeo: 'Standard' },
  { label: '　└ Q&A 登録数',          hp: 'no',  lite: '15件', hpBot: '30件', hpBotSeo: '30件' },
  { label: '　└ AIの返事（月）',      hp: 'no',  lite: `${AI_REPLIES_PER_MONTH.lite}回まで`, hpBot: `${AI_REPLIES_PER_MONTH.hpBot}回まで`, hpBotSeo: `${AI_REPLIES_PER_MONTH.hpBotSeo}回まで` },
  // 2026-09-17: 「設置ボット数 2体/3体」は、対応する上限がLARUbot側に存在しなかった。
  // 1アカウント=1ボットで、設置タグは何サイトに貼っても動く（サイト数の制限も無い）。
  // 2体/3体 の数字は「チャット内のメニュー項目数」のもので、意味が違っていた。
  // 無い上限を売らない。実際に差がある項目に書き換える。
  { label: '　└ チャット内のメニュー項目', hp: 'no',  lite: '2件',  hpBot: '3件',  hpBotSeo: '3件' },
  // 「質問のボタン」は、larubot ではどのプランでも 10 個まで（larubot「Web の返事 20」6 章。前は 3 件・5 件と書いていた）
  { label: '　└ 質問のボタン',        hp: 'no',  lite: '10件', hpBot: '10件', hpBotSeo: '10件' },
  // LARU OS は LARUbot の機能。Lite（LARUbot 側 lite）・Standard（同 starter）とも対象（lib/laruhp-facts.ts OS_BY_BOT・docs/change-2026-10-20-call-os-guide.md）
  { label: '相談の続き・返信のお知らせ（LARU OS）', hp: 'no', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'LARUSEO AIブログ',        hp: 'no',  lite: 'no',  hpBot: 'no',  hpBotSeo: 'yes' },
  { label: '独自ドメイン対応',        hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'SSL・サーバー費用込み',   hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'Google Analytics連携',    hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'お問い合わせフォーム',    hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: '空き枠・担当者・設備の予約', hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  // 本数は lib/plan-limits.ts の PLAN_SEQUENCE_LIMIT と同じにする
  { label: '自動で送るメール（来店のお礼など）', hp: 'no', lite: '3件', hpBot: '5件', hpBotSeo: '5件' },
  { label: 'スマホの下の電話・LINE・予約ボタン', hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: '見られたページ・電話が押された数', hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  { label: 'アフィリエイトのブログ（独自ドメイン）', hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  // プランごとにサポート内容を分ける仕組みは実装していない。
  // 「チャットサポート」「優先サポート」と書き分けると、実態と合わなくなる。
  { label: 'サポート（メール）',      hp: 'yes', lite: 'yes', hpBot: 'yes', hpBotSeo: 'yes' },
  // LARU CALL は LARU HP のプランに含まれない（別契約。正本 larubot.tokyo/laru-call）
  { label: '電話のAI受付（LARU CALL）', hp: '別契約', lite: '別契約', hpBot: '別契約', hpBotSeo: '別契約' },
];

function Cell({ value }: { value: Availability }) {
  if (value === 'yes') {
    return <div className="flex justify-center"><span className="text-emerald-500 font-bold text-base">✓</span></div>;
  }
  if (value === 'limited') {
    return <div className="flex justify-center"><span className="text-amber-500 font-bold text-xs">制限あり</span></div>;
  }
  if (value === 'no') {
    return <div className="flex justify-center"><span className="text-gray-300 text-base">−</span></div>;
  }
  // 具体的な数値（Q&A数・ボット数など）
  return <div className="flex justify-center"><span className="text-gray-700 font-semibold text-xs">{value}</span></div>;
}

// 料金は lib/laruhp-facts.ts が正。案内ページと同じ数字を読む

/** 値段の下の小さな行。上の大きな数字は税込なので、ここにその印と、税別の額を小さく置く（lib/consumption-tax.ts） */
function PerMonth({ n, year }: { n: number; year: number | null }) {
  return (
    <>
      <div className="text-gray-600 text-xs mb-1">/ 月（{shownWord()}）</div>
      {WEB_TAX && <div className="text-gray-500 text-[11px] mb-2">税別 ¥{n.toLocaleString()}</div>}
      {year !== null && (
        <div className="text-gray-600 text-[11px] leading-relaxed mb-2">年間 ¥{shownYen(year)}（{shownWord()}）{WEB_TAX && <><br /><span className="text-gray-500">税別 ¥{year.toLocaleString()}</span></>}</div>
      )}
    </>
  );
}

// 決済セッションを開始する共通処理。
// 未ログイン(401)の場合は、選択中のプラン・課金区分を redirectTo に含めてログインへ誘導し、
// ログイン後にこの /laruHP/plans に戻って自動的に決済を再開できるようにする。
// 戻り値: エラーメッセージ（画面遷移する場合は null）
/**
 * 案内サイト（laruhp.com）からは、決済APIを直接叩けない。
 *
 * このページは laruhp.com/plans としても配信されるが、そのときの origin は
 * laruhp.com である。決済APIは laruvisona.jp 側にしかなく、proxy が
 * laruhp.com の /api/* を通さないため、POST は 405 で返ってくる。
 * 405 は 401 でも 402 でもないので、下のコードは最後まで落ちて
 * 「エラーが発生しました」を出す——つまり案内サイトの「始める」は、
 * 誰が押しても必ず失敗していた（2026-09-13 に laruhp.com を公開して以降）。
 *
 * ログインCookieも laruvisona.jp のものなので、CORSで繋ぐ手も安全ではない。
 * 決済はアプリ側の origin で始める。?checkout= を付けて渡せば、
 * 向こうの CheckoutResume が続きを引き受ける。
 */
function checkoutOnAppOrigin(plan: string, billing: 'monthly' | 'annual'): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.origin === LARUHP_APP_ORIGIN) return false;
  // handoff=2: 以前このURLは laruhp.com へ308（恒久）で送り返されていた。308はブラウザに残るので、
  // 一度押した人は直したあとも送り返され続ける。URLを変えて、残った転送に当たらないようにする。
  const to = `${LARUHP_APP_ORIGIN}/laruHP/plans?checkout=${encodeURIComponent(plan)}&billing=${billing}&handoff=2${handoffQuery()}`;
  window.location.href = to;
  return true;
}

/*
  「公開する」から来た人は、URLに siteId と戻り先を持っている。
  ここを落とすと、支払ったあとにサイトの文脈が消えて、
  **何を押せば公開できるのか分からないまま**ダッシュボードに出る。
  ログイン画面や別オリジンを経由しても、付けたまま運ぶ。
*/
function handoffParams(): { siteId?: string; returnTo?: string } {
  if (typeof window === 'undefined') return {};
  const q = new URLSearchParams(window.location.search);
  const siteId = q.get('siteId') || '';
  const returnTo = q.get('returnTo') === 'studio' ? 'studio' : '';
  return { ...(siteId ? { siteId } : {}), ...(returnTo ? { returnTo } : {}) };
}

function handoffQuery(): string {
  const p = handoffParams();
  return Object.entries(p).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('');
}

/** null：画面が移る（そのまま待つ）。文字：うまくいかなかったわけ。空の文字：やめた（ボタンを元に戻すだけ） */
async function startCheckout(plan: string, billing: 'monthly' | 'annual', confirmed = false): Promise<string | null> {
  // begin_checkout は Stripe へ移る直前にだけ送る。ここで送ると、laruhp.com から
  // アプリ側へ渡すときと、ログインから戻って再開するときで2〜3回数えていた。
  if (checkoutOnAppOrigin(plan, billing)) return null;
  try {
    const res = await fetch('/api/stripe/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, billing, ...handoffParams(), ...(confirmed ? { confirmed: true } : {}) }),
    });
    if (res.status === 409) {
      // 契約中の人: 何が変わるかを見せ、了承されたときだけ差し替える
      const pending = await res.json().catch(() => ({}));
      const notes: string[] = Array.isArray(pending.notes) ? pending.notes : [];
      if (!confirmed && pending.needsConfirm) {
        return window.confirm(notes.join('\n') || 'プランを変更します。よろしいですか？') ? startCheckout(plan, billing, true) : '';
      }
      // アプリで契約中・小さいプランへ替えられる時期の前など
      return typeof pending.error === 'string' && pending.error ? pending.error : 'いまは変更できません。お問い合わせください。';
    }
    if (res.status === 401) {
      // 料金ページから「始める」を押す人は、ほとんどが初めての人である。
      // これまではログイン画面へ送っていたので、持っていないアカウントの
      // 入力欄を最初に見せていた。新規登録へ送る。
      // 登録画面には「既にアカウントをお持ちの方は ログイン」があり、
      // どちらの画面も redirectTo（?checkout= を含む）を保つので、
      // 戻ってきたところで決済が再開される。
      const back = `/laruHP/plans?checkout=${plan}&billing=${billing}${handoffQuery()}`;
      window.location.href = `/laruHP/auth/signup?redirectTo=${encodeURIComponent(back)}`;
      return null;
    }
    if (res.status === 402) return '支払い情報に問題があります。設定からご確認ください。';
    if (res.status === 429) return 'しばらく待ってからもう一度お試しください。';
    const data = await res.json().catch(() => ({}));
    // 既存契約者はサーバー側でプランを差し替え済み（新規サブスクは作らない＝二重課金なし）
    if (data.upgraded) {
      window.location.href = '/laruHP/dashboard?upgraded=1';
      return null;
    }
    if (data.url) {
      trackBeginCheckout(plan, billing);
      window.location.href = data.url;
      return null;
    }
    return data.error || 'お支払いのページを開けませんでした。もう一度お試しください。';
  } catch {
    return '通信できませんでした。電波を確かめて、もう一度お試しください。';
  }
}

function CheckoutButton({
  plan,
  annual = false,
  className,
  children,
}: {
  plan: string;
  annual?: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { plan: currentPlan, subscribed, yearly } = useContext(CurrentPlanContext);

  // いまのプランを、月払いから年払いに替える（lib/hp-account/stripe-company.ts が、いまの払い方を見て、きょう払う額を見せてから替える）
  const toYearly = subscribed && currentPlan === plan && annual && !yearly;
  const isCurrent = subscribed && currentPlan === plan && !toYearly;

  const handleClick = async () => {
    setLoading(true);
    setError('');
    const err = await startCheckout(plan, annual ? 'annual' : 'monthly');
    if (err !== null) {
      setError(err);
      setLoading(false);
    }
    // 成功時は画面遷移するため loading を保持したままにする
  };

  // 既にこのプランを契約中なら押せないようにする（同一プランの重複決済防止）
  if (isCurrent) {
    return (
      <div>
        <div className={`${className} !bg-gray-100 !text-gray-400 !border-gray-200 cursor-default text-center`}>
          ご利用中
        </div>
      </div>
    );
  }

  // 別プラン契約中なら「変更」文言に（新規登録者はデフォルトの children のまま）
  const label = toYearly ? '年払いに変える →' : subscribed ? 'このプランに変える →' : children;

  return (
    <div>
      <button onClick={handleClick} disabled={loading} className={`${className} disabled:opacity-60 disabled:cursor-not-allowed`}>
        {loading ? '開いています…' : label}
      </button>
      {error && <p role="alert" className="text-red-700 text-xs leading-relaxed mt-2 text-center">{error}</p>}
    </div>
  );
}

// ログイン後に ?checkout=<plan>&billing=<...> が付いて戻ってきたら、選んだプランで自動的に決済を再開する
function CheckoutResume() {
  const searchParams = useSearchParams();
  const [resuming, setResuming] = useState(() => !!searchParams.get('checkout'));
  const [error, setError] = useState('');

  useEffect(() => {
    const plan = searchParams.get('checkout');
    if (!plan) return;
    const billing = searchParams.get('billing') === 'annual' ? 'annual' : 'monthly';
    startCheckout(plan, billing).then(err => {
      if (err !== null) { setError(err); setResuming(false); }
    });
  }, [searchParams]);

  if (!resuming && !error) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-white/95 backdrop-blur-sm flex items-center justify-center px-6">
      <div className="text-center max-w-sm">
        {error ? (
          <>
            <p className="text-red-600 text-sm mb-2">{error}</p>
            <p className="text-gray-500 text-sm mb-6">下のプランからもう一度お選びください。</p>
            <button
              onClick={() => setError('')}
              className="bg-sky-600 text-white px-6 py-2.5 rounded-xl font-semibold text-sm hover:bg-sky-500 transition-all"
            >
              プランを見る
            </button>
          </>
        ) : (
          <>
            <div className="w-10 h-10 mx-auto mb-4 border-2 border-sky-200 border-t-sky-600 rounded-full animate-spin" />
            <p className="text-gray-700 text-sm font-semibold">決済ページへ移動しています…</p>
            <p className="text-gray-400 text-xs mt-1">選択されたプランで手続きを再開しています</p>
          </>
        )}
      </div>
    </div>
  );
}

type PriceKey = 'hp' | 'lite' | 'hpBot' | 'hpBotSeo';
/** 表の 4 列と、スマホの 4 枚 */
const COLUMNS: { id: string; key: PriceKey; name: string; badge?: string; box: string; kicker: string; button: string }[] = [
  { id: 'hp', key: 'hp', name: 'HP単体', box: 'border-t border-l border-r border-gray-200 rounded-tl-2xl', kicker: 'text-gray-500', button: 'bg-gray-50 border border-gray-200 text-gray-900 hover:bg-sky-50' },
  { id: 'lite', key: 'lite', name: 'HP + Bot Lite', box: 'border-t border-l border-r border-gray-200', kicker: 'text-indigo-500', button: 'bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100' },
  { id: 'hp-bot', key: 'hpBot', name: 'HP + Bot Standard', badge: 'おすすめ', box: 'border-2 border-sky-500 shadow-[0_0_40px_rgba(14,165,233,0.12)]', kicker: 'text-sky-600', button: 'bg-sky-600 text-white hover:bg-sky-500 shadow-sm' },
  { id: 'hp-bot-seo', key: 'hpBotSeo', name: 'HP + Bot + SEO', box: 'border border-gray-200 rounded-tr-2xl', kicker: 'text-gray-500', button: 'bg-gray-50 border border-gray-200 text-gray-900 hover:bg-sky-50' },
];

/** スマホの料金。5 列の表は画面に入らず、2 つ目より右のプランが見えなかった。中身は lib/laruhp-facts.ts の PLANS（トップの料金と同じ） */
function PlanCards({ annual }: { annual: boolean }) {
  const price = annual ? ANNUAL : MONTHLY, { subscribed } = useContext(CurrentPlanContext);
  return (
    <div className="md:hidden space-y-4" data-testid="plan-cards">
      {COLUMNS.map((c) => {
        const plan = PLANS.find((x) => x.id === c.id)!;
        return (
          <article key={c.id} className={`rounded-2xl bg-white p-5 ${c.badge ? 'border-2 border-sky-500 shadow-[0_0_40px_rgba(14,165,233,0.12)]' : 'border border-gray-200'}`}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-gray-900">{c.name}</h2>
              {c.badge && <span className="rounded-full bg-sky-600 px-3 py-1 text-xs font-medium text-white">{c.badge}</span>}
            </div>
            <p className="mt-1 text-sm text-gray-600">{plan.lead}</p>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-3xl font-bold leading-none text-gray-900">¥{shownYen(price[c.key])}</span>
              <span className="text-sm text-gray-600">/ 月（{shownWord()}）</span>
              {WEB_TAX && <span className="text-xs text-gray-500">税別 ¥{price[c.key].toLocaleString()}</span>}
            </div>
            {/* 初月無料は、はじめてのお申し込みだけ。契約中の会社のプランの変更では書かない */}
            {(annual || !subscribed) && <p className="mt-2 text-xs font-medium text-emerald-700">
              {annual ? `年払い：1年分 ¥${shownYen(ANNUAL_TOTAL[c.key])}（${WEB_TAX ? `税別 ¥${ANNUAL_TOTAL[c.key].toLocaleString()}` : '税別'}）` : '初月無料'}
            </p>}
            <ul className="mt-4 space-y-1.5 border-t border-gray-100 pt-4">
              {plan.includes.map((x) => (
                <li key={x} className="flex gap-2 text-sm leading-relaxed text-gray-700"><span className="font-bold text-emerald-500" aria-hidden="true">✓</span>{x}</li>
              ))}
            </ul>
            <div className="mt-4">
              <CheckoutButton plan={c.id} annual={annual} className={`block w-full font-bold py-3 rounded-xl text-sm transition-all ${c.button}`}>
                このプランで始める →
              </CheckoutButton>
            </div>
          </article>
        );
      })}
    </div>
  );
}



export default function PlansPage() {
  const [annual, setAnnual] = useState(false);
  const [currentPlan, setCurrentPlan] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  /** 法人向けのセットを使っている会社：下のどのプランも「ご利用中」にしない */
  const [setName, setSetName] = useState<string | null>(null);
  /** ログインしている（上の帯に「ログイン・無料で始める」ではなく、管理画面へ戻る道を出す）・年払いで契約中（いまの期間の終わりが 40 日より先） */
  const [signedIn, setSignedIn] = useState(false), [yearly, setYearly] = useState(false);
  const P = annual ? ANNUAL : MONTHLY;
  // スマホでは、表は押したときだけ出す（プランごとの 1 枚を先に見せる）
  const [compare, setCompare] = useState(false);

  // ログイン中なら現契約を取得（既存契約者のボタン文言・重複決済防止に使う）。
  // これは進歩的強化であり、失敗しても購入ページ本体は必ず表示する（try/catchで隔離）。
  useEffect(() => {
    (async () => {
      try {
        // ログインしていないときは 401（読めない）で、そのまま購入の導線を出す
        const data = await readProfile().catch(() => null);
        if (data) {
          setSignedIn(true);
          setYearly(!!data.contract_ends_at && Date.parse(data.contract_ends_at) - Date.now() > 40 * 86_400_000);
          // trialing も契約中として扱う。ここを active 限定にすると、
          // 試用中の人に「未契約」の画面を出して二重契約へ誘導してしまう。
          const using = hasServiceAccess(data.subscription_status);
          setSubscribed(using);
          setCurrentPlan(using ? data.set?.id ?? data.plan : null);
          setSetName(using ? data.set?.label ?? null : null);
        }
      } catch { /* Supabase 未設定・未ログイン等でも購入導線は生かす */ }
    })();
  }, []);

  return (
    <CurrentPlanContext.Provider value={{ plan: currentPlan, subscribed, yearly }}>
    <div className="min-h-screen bg-sky-50 text-gray-900 overflow-x-hidden">

      {/* ログイン後にプラン選択を保持して決済を自動再開 */}
      <Suspense fallback={null}>
        <CheckoutResume />
      </Suspense>

      {/* Header */}
      <header className="fixed top-0 w-full z-50 bg-white backdrop-blur-xl border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-6 py-4 flex justify-between items-center">
          <Link href="https://laruhp.com/" className="flex items-center gap-3">
            <LaruHpLogo />
          </Link>
          {signedIn ? (
            <Link href="https://laruvisona.jp/laruHP/dashboard" className="whitespace-nowrap rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-bold text-gray-800 transition-all hover:bg-gray-50">
              管理画面へ戻る
            </Link>
          ) : (
          <div className="flex items-center gap-2.5">
            <Link href="https://laruvisona.jp/laruHP/auth/login" className="hidden md:block text-gray-600 hover:text-gray-900 border border-gray-200 hover:border-gray-300 px-4 py-2 rounded-xl text-sm transition-all">
              ログイン
            </Link>
            <Link href="https://laruvisona.jp/laruHP/studio" className="bg-sky-600 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-sky-500 transition-all whitespace-nowrap">
              無料で始める →
            </Link>
          </div>
          )}
        </div>
      </header>

      {/* Hero */}
      <section className="pt-28 pb-10 md:pt-36 md:pb-16 px-6 text-center relative overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[700px] h-[400px] bg-[radial-gradient(ellipse_at_top,rgba(14,165,233,0.10),transparent_65%)]" />
        </div>
        <div className="max-w-3xl mx-auto relative">
          {/* 料金ページで「料金ページに戻る」と言っていた。行き先も #pricing が
              laruhp.com 側に存在しないため、押すとトップへ飛ぶだけだった。 */}
          <Link href="https://laruhp.com/" className="inline-flex items-center gap-1.5 text-gray-500 hover:text-gray-600 text-sm mb-8 transition-colors">
            ← LARU HP トップへ
          </Link>
          <div className="block">
            <span className="text-sky-600 font-bold text-xs tracking-[0.2em] uppercase">PLAN COMPARISON</span>
          </div>
          <h1 className="text-4xl md:text-5xl font-bold mt-4 mb-6 text-gray-900">プラン比較</h1>
          {/* 契約中の会社へ（前は、画面の上に貼り付いた札で、上の帯に半分隠れていた。2026-12-31） */}
          {subscribed && (
            <p className="mx-auto mb-6 max-w-xl rounded-2xl border border-sky-200 bg-white px-5 py-4 text-sm leading-relaxed text-gray-800" data-testid="plans-current">
              {setName ? <>いまは「{setName}」をご契約中です。<a href="https://laruvisona.jp/laruHP/set" className="font-bold text-sky-700 underline underline-offset-2">セットの変更はこちら</a></>
                : <>いまは「<b>{COLUMNS.find((c) => c.id === currentPlan)?.name ?? (currentPlan === 'agency' ? 'エージェンシー' : 'ご契約中のプラン')}</b>」をご契約中です。プランを変えると、すぐに切り替わります（新しい契約にはなりません）。変える前に、何が変わるか・いくら払うかを出します。</>}
            </p>
          )}
          <p className="mb-8">
            <Link href="https://laruhp.com/simulator" className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-sm font-bold text-sky-700 transition-all hover:bg-white">
              どれか迷ったら、やりたいことから見積る →
            </Link>
          </p>

          {/* Billing toggle */}
          <div className="inline-flex items-center gap-3 bg-white border border-gray-200 rounded-2xl px-2 py-2 shadow-sm mb-4">
            <button
              onClick={() => setAnnual(false)}
              className={`whitespace-nowrap px-4 min-[360px]:px-5 py-2 rounded-xl text-sm font-semibold transition-all ${!annual ? 'bg-sky-600 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              月払い
            </button>
            <button
              onClick={() => setAnnual(true)}
              className={`whitespace-nowrap px-4 min-[360px]:px-5 py-2 rounded-xl text-sm font-semibold transition-all flex items-center gap-2 ${annual ? 'bg-sky-600 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
            >
              年払い
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${annual ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
                2ヶ月無料
              </span>
            </button>
          </div>
          {annual && (
            <div className="mt-2 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 text-xs text-emerald-700 space-y-0.5">
              <div className="font-semibold">年払いの節約額（プラン例）</div>
              {([['HP単体', 'hp'], ['HP+Bot', 'hpBot']] as const).map(([name, k]) => (
                <div key={k} className="text-emerald-600">{name}: 月払い¥{shownYen(MONTHLY[k] * 12)} → 年払い¥{shownYen(ANNUAL_TOTAL[k])} <span className="font-bold text-emerald-700">（¥{shownYen(MONTHLY[k] * 12 - ANNUAL_TOTAL[k])} 節約・約2ヶ月分）</span></div>
              ))}
              <p className="text-emerald-500 mt-1">※ 月額 × 12ヶ月との比較（{shownWord()}）。年払いは一括請求、途中解約の場合の日割り返金はありません。</p>
            </div>
          )}

          <p className="text-gray-500 text-base font-normal mt-3">{annual ? <><Cut>年払いは約10ヶ月分を一括請求・</Cut><Cut>途中解約の返金なし</Cut></> : subscribed ? <><Cut>年払いは、10 か月分のお支払いで</Cut><Cut>1 年使えます</Cut></> : <><Cut>月払いは初月無料・最低6ヶ月契約・</Cut><Cut>7ヶ月目からいつでも解約可</Cut></>}</p>
        </div>
      </section>

      {/* Comparison table */}
      <section className="pb-8 md:py-16 px-4 md:px-6">
        <PlanCards annual={annual} />
        <button
          type="button"
          onClick={() => setCompare((v) => !v)}
          aria-expanded={compare}
          aria-controls="plan-table"
          className="md:hidden mt-6 w-full rounded-2xl border border-sky-300 bg-white px-4 py-3.5 text-sm font-bold text-sky-700"
        >
          {compare ? '比べる表を閉じる' : '機能をぜんぶ比べる'}
        </button>
        {compare && <p className="md:hidden mt-3 text-center text-xs text-gray-500">表は、横に動かせます。</p>}
        {/* スマホでは5列が1列46pxまで潰れ、プラン名と金額が縦に割れて読めなくなる。
            親が overflow-x-hidden なので横スクロールも封じられていた。
            ここだけ横スクロールを許し、最小幅を与える。 */}
        {/* 上の余白は、「おすすめ」の札（枠から上へはみ出す）が切れないため */}
        <div id="plan-table" className={`${compare ? '' : 'hidden md:block'} max-w-4xl mx-auto overflow-x-auto pt-4 -mx-4 px-4 md:mx-auto md:px-0`}>
          <div className="min-w-[680px] md:min-w-0">

          {/* Plan header row */}
          <div className="grid grid-cols-5 gap-0 mb-0">
            <div className="p-4 sticky left-0 z-[1] bg-sky-50 md:static" />
            {COLUMNS.map((c) => (
              <div key={c.id} className={`p-4 text-center relative bg-white ${c.box}`}>
                {c.badge && (
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2">
                    <span className="bg-sky-600 text-white text-xs font-medium px-3 py-1 rounded-full whitespace-nowrap">{c.badge}</span>
                  </div>
                )}
                <div className={`text-xs font-medium tracking-widest uppercase mb-2 ${c.kicker}`}>{c.id}</div>
                <div className="text-base font-semibold mb-1 text-gray-900">{c.name}</div>
                <div className="flex items-baseline justify-center gap-0.5 mb-1">
                  <span className="text-gray-500 text-xs">¥</span>
                  <span className="text-3xl font-bold leading-none text-gray-900">{shownYen(P[c.key])}</span>
                </div>
                <PerMonth n={P[c.key]} year={annual ? ANNUAL_TOTAL[c.key] : null} />
                {annual || !subscribed ? <div className="inline-block bg-emerald-50 border border-emerald-200 text-emerald-600 text-xs font-medium px-2 py-0.5 rounded-full mb-3">
                  {annual ? '年払い' : '初月無料'}
                </div> : <div className="h-3" />}
                <CheckoutButton plan={c.id} annual={annual} className={`block w-full font-semibold py-2 rounded-xl text-xs transition-all ${c.button}`}>
                  始める →
                </CheckoutButton>
              </div>
            ))}
          </div>

          {/* Feature rows */}
          <div className="border border-gray-200 rounded-bl-2xl rounded-br-2xl overflow-clip">
            {FEATURE_ROWS.map((row, i) => (
              <div
                key={i}
                className={`grid grid-cols-5 border-b border-gray-200 last:border-0 ${i % 2 === 0 ? 'bg-white' : 'bg-gray-50'}`}
              >
                <div className="p-3 text-sm text-gray-600 font-medium sticky left-0 z-[1] bg-inherit md:static">{row.label}</div>
                <div className="p-3 border-l border-gray-200"><Cell value={row.hp} /></div>
                <div className="p-3 border-l border-indigo-100 bg-indigo-50/20"><Cell value={row.lite} /></div>
                <div className="p-3 border-l border-sky-100 bg-sky-50/30"><Cell value={row.hpBot} /></div>
                <div className="p-3 border-l border-gray-200"><Cell value={row.hpBotSeo} /></div>
              </div>
            ))}
          </div>
          </div>
        </div>

        {/* 契約の条件と、エージェンシーのカード。比較表は横に送るので、その外に置く（スマホで、文とボタンが右で切れていた。2026-12-26） */}
        <div className="max-w-4xl mx-auto">
          <p className="text-center text-gray-500 text-xs mt-6">
            {annual ? '年払いは一括請求 / 途中解約の返金なし' : '月払いは初月無料 / 最低6ヶ月契約 / 7ヶ月目からいつでも解約可'} / クレジットカード決済（Stripe）
          </p>

          {/* Agency Plan */}
          <div id="agency" className="mt-14 bg-gradient-to-br from-purple-50 to-indigo-50 border border-purple-200 rounded-2xl p-6 md:p-8 scroll-mt-24">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex-1">
                <span className="inline-block bg-purple-100 text-purple-700 text-xs font-bold px-3 py-1 rounded-full mb-3 tracking-widest uppercase">Agency Plan</span>
                <h3 className="text-2xl font-bold text-gray-900 mb-2">エージェンシープラン</h3>
                <p className="text-gray-500 text-sm mb-4">Web制作会社・フリーランス向け。複数クライアントのサイトを1アカウントで一元管理。</p>
                <ul className="space-y-2">
                  {[
                    'クライアントサイト 999件まで',
                    '全機能（HP + LARUbot Lite + LARUSEO）込み',
                    `AIの返事 月${AI_REPLIES_PER_MONTH.agency.toLocaleString()}回まで（全部のサイトの合計）`,
                    'クライアント別ダッシュボード・管理画面',
                    'PV・問い合わせを全サイトまとめて確認',
                    'クライアント連絡先・メモの一元管理',
                  ].map(item => (
                    <li key={item} className="flex items-center gap-2 text-gray-600 text-sm">
                      <span className="text-emerald-500 font-bold text-base flex-shrink-0">✓</span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="md:text-right flex-shrink-0">
                <div className="flex items-baseline gap-1 md:justify-end mb-1">
                  <span className="text-purple-600 text-sm">¥</span>
                  <span className="text-5xl font-bold text-gray-900">{shownYen(P.agency)}</span>
                  <span className="text-gray-600 text-sm">/ 月（{shownWord()}）</span>
                </div>
                {WEB_TAX && <div className="text-gray-500 text-xs md:text-right mb-1">税別 ¥{P.agency.toLocaleString()}</div>}
                {annual && <div className="text-gray-600 text-xs md:text-right mb-1">年間 ¥{shownYen(ANNUAL_TOTAL.agency)}（{WEB_TAX ? `税別 ¥${ANNUAL_TOTAL.agency.toLocaleString()}` : '税別'}）</div>}
                <div className="text-purple-600 text-xs font-medium mb-5">クライアントサイト 999件まで</div>
                <CheckoutButton
                  plan="agency"
                  annual={annual}
                  className="block w-full md:w-auto bg-purple-600 text-white font-bold py-3 px-8 rounded-xl text-sm hover:bg-purple-500 transition-all shadow-sm"
                >
                  このプランで始める →
                </CheckoutButton>
                <div className="text-gray-400 text-xs mt-2">{annual ? '年払い一括・途中返金なし' : '初月無料 · 7ヶ月目から解約可'}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 公開後の相談・電話の付き方。比較表はスマホで横に送るので、その外に置く（文が切れないように） */}
      <section className="px-4 md:px-6 pb-12" aria-label="公開後の相談と電話">
          {/* 公開後の相談・電話の付き方（lib/laruhp-facts.ts AFTER_LAUNCH と同じ事実） */}
          <div className="max-w-4xl mx-auto grid gap-3 md:grid-cols-2 text-left">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-sm font-semibold text-gray-900 mb-1">相談の続き・返信のお知らせ（LARU OS）</p>
              <p className="text-[13px] text-gray-600 leading-relaxed">
                LARUbot の機能です。AIで終わらない相談を担当者が引き継ぎ、お客様は返信のお知らせ（メール／LINE）から同じ相談に戻れます。
                お知らせは各自が受け取りを選んだときだけ届き、LINEには月の上限があります。Bot付きのプラン（Lite・HP + Bot・HP + Bot + SEO）で、追加料金なしで使えます。
                <a href={SUITE_LINKS.os ?? 'https://larubot.tokyo/laru-os'} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline underline-offset-2 ml-1">LARU OS の画面と使い方</a>
              </p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-sm font-semibold text-gray-900 mb-1">電話のAI受付（LARU CALL）</p>
              <p className="text-[13px] text-gray-600 leading-relaxed">
                LARU HP のプランには含まれない別契約です。会社の電話にAIが出て、ご用件・折り返し先を受付票にし、担当者へ知らせます。
                <a href={SUITE_LINKS.call} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline underline-offset-2 ml-1">LARU CALL の料金と申込</a>
              </p>
            </div>
            {/* 法人向けのセット（公開してから出す） */}
            {SETS_LIVE && (
              <div className="rounded-xl border border-sky-200 bg-white p-4 md:col-span-2">
                <p className="text-sm font-semibold text-gray-900 mb-1">電話もチャットも使う会社へ：法人向けセット</p>
                <p className="text-[13px] text-gray-600 leading-relaxed">
                  LARU HP・LARUbot・LARU CALL・LARU SEO を、1 つの契約にまとめました。月 {shownYen(SETS[0].monthly)}円（{shownWord()}）から、はじめの月は無料です。
                  <a href="https://laruvisona.jp/sets" className="text-sky-700 underline underline-offset-2 ml-1 inline-block">3 つのセットを見る</a>
                </p>
              </div>
            )}
            {/* 月の回数の決まり（lib/laruhp-facts.ts AI_REPLIES_PER_MONTH） */}
            <div className="rounded-xl border border-gray-200 bg-white p-4 md:col-span-2">
              <p className="text-sm font-semibold text-gray-900 mb-1">チャットのAIの返事の回数</p>
              <p className="text-[13px] text-gray-600 leading-relaxed">
                AIの返事は、会社ごとに1か月の回数があります（Lite は {AI_REPLIES_PER_MONTH.lite} 回、HP + Bot と HP + Bot + SEO は {AI_REPLIES_PER_MONTH.hpBot} 回、エージェンシーは全部のサイトを合わせて {AI_REPLIES_PER_MONTH.agency.toLocaleString()} 回まで）。
                8割に達したところでお知らせします。達したあとは翌月1日までAIの返事を休みますが、お問い合わせはそのまま届き、管理画面やアプリから返信できます。
              </p>
            </div>
          </div>

      </section>

      {/* CTA section：契約中の会社には、「初月無料で試す」もほかの道具との比べ方も出さない（下の表の「このプランに変える」で足りる） */}
      {!subscribed && <><section className="py-16 md:py-24 px-6 border-t border-gray-200 text-center">
        <div className="max-w-2xl mx-auto">
          <h2 className="text-3xl md:text-4xl font-bold mb-4 text-gray-900">まずは初月無料で試す</h2>
          <p className="text-gray-500 text-sm mb-8"><Cut>プランはあとからいつでも変更できます。</Cut><Cut>まずは気軽にスタート。</Cut></p>
          <CheckoutButton
            plan="hp"
            className="inline-flex items-center gap-2 bg-sky-600 text-white font-bold text-base px-10 py-4 rounded-2xl hover:bg-sky-500 transition-all shadow-md"
          >
            <span><Cut>まずはHPプランで始める</Cut><Cut>（初月無料） →</Cut></span>
          </CheckoutButton>
          <div className="mt-8">
            <Link href="https://laruhp.com/" className="text-sky-600 hover:text-sky-500 text-sm transition-colors">
              ← LARU HP トップへ
            </Link>
          </div>
        </div>
      </section>

      <section className="px-4 md:px-6 pb-16">
        <div className="max-w-3xl mx-auto text-center">
          <p className="text-gray-500 text-sm mb-4"><Cut>ほかの道具と迷っている場合は、</Cut><Cut>比べる点をまとめています。</Cut></p>
          <div className="flex justify-center gap-2 flex-wrap">
            {[['jimdo', 'Jimdo'], ['wix', 'Wix'], ['canva', 'Canva'], ['studio', 'STUDIO']].map(([slug, name]) => (
              <Link key={slug} href={`https://laruhp.com/vs/${slug}`} className="border border-gray-200 bg-white text-gray-600 hover:border-sky-300 hover:text-sky-600 px-4 py-2 rounded-xl text-sm transition-all">
                {name} と比べる
              </Link>
            ))}
          </div>
        </div>
      </section>
      </>}

      <PublicFooter />
    </div>
    </CurrentPlanContext.Provider>
  );
}
