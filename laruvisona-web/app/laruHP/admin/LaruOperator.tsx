'use client';
/*
  運営ダッシュボード：LARU アカウントの形（会社ごと）。2026-12-17
  中身は /api/admin/stats・/api/admin/users（lib/hp-account/operator.ts）。変えられるのは運営のメモだけ。
  契約の変更・解約は Stripe の画面（Web の契約）か各ストア（アプリの契約）、会社の削除は larubot で行う。
*/
import { useState } from 'react';
import Link from 'next/link';
import AppShell from '@/components/laruhp/AppShell';
import { SETS } from '@/lib/set-plans';
import { MONTHLY } from '@/lib/laruhp-facts';

export interface LaruCompany {
  cid: string; plan: string | null; status: string; billing: 'stripe' | 'app_store' | 'google_play' | 'manual' | null;
  stripeCustomer: string | null; hasStripeSubscription: boolean; contractStartsAt: string | null; contractEndsAt: string | null;
  suspended: boolean; deleted: boolean; sites: { total: number; published: number; names: string[] }; lastActivity: string | null;
  members: Array<{ email: string; lastLoginAt: string | null }>; notes: string; churnRisk: number;
  clientOf?: { agency: string; name: string; stopped: boolean } | null;
  /** 法人向けのセットの名前（ライト・スタンダード・プロ） */
  set?: string | null;
  /** 請求書（銀行振込）の契約の、使える最後の日（YYYY-MM-DD） */
  invoiceUntil?: string | null;
}
export interface LaruStats {
  companies: number; paid: number; pastDue: number; suspended: number; deleted: number; sites: number; published: number;
  byBilling: Record<'stripe' | 'app_store' | 'google_play' | 'manual', number>; planBreakdown: Record<string, number>; churnRisk: number; sets?: number;
  mrr: number; stripe?: { ok: boolean; reason?: string; unverified?: { id: string; plan: string | null; reason: string }[] };
}

const STATUS_LABEL: Record<string, string> = { active: '有効', trialing: '試用中', past_due: '支払いの遅れ', canceled: '解約済み', inactive: '契約なし' };
const STATUS_CLASS: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200', trialing: 'bg-sky-50 text-sky-700 border-sky-200',
  past_due: 'bg-red-50 text-red-700 border-red-200', canceled: 'bg-gray-100 text-gray-500 border-gray-200', inactive: 'bg-gray-50 text-gray-500 border-gray-200',
};
const BILLING_LABEL: Record<string, string> = { stripe: 'Web（Stripe）', app_store: 'App Store', google_play: 'Google Play', manual: '手動' };
const PLAN_LABEL: Record<string, string> = { hp: 'HP', lite: 'Lite', 'hp-bot': 'HP+Bot', 'hp-bot-seo': 'HP+Bot+SEO', agency: 'エージェンシー', free: '無料' };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric' }) : '—');

/* 請求書（銀行振込）の契約を入れる・延ばす・終える（lib/hp-account/manual-contract.ts）。2026-12-30 */
const INVOICE_PLANS: ReadonlyArray<[id: string, name: string]> = [...SETS.map((s): [string, string] => [s.id, `セット（${s.name}）`]), ['hp', 'HP単体'], ['lite', 'HP + Bot Lite'], ['hp-bot', 'HP + Bot Standard'], ['hp-bot-seo', 'HP + Bot + SEO'], ['agency', 'エージェンシー']];
/** きょうから 12 か月（1 年後の前の日） */
const yearFrom = (now = new Date()): string => { const d = new Date(now.getTime() + 9 * 3600_000); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
function InvoiceContract({ c, onDone }: { c: LaruCompany; onDone: (p: Partial<LaruCompany>) => void }) {
  const running = !!c.invoiceUntil && (c.status === 'active' || c.status === 'trialing');
  const [open, setOpen] = useState(false), [plan, setPlan] = useState(SETS.find((s) => s.name === c.set)?.id ?? (running && c.plan ? c.plan : 'set-standard'));
  const [until, setUntil] = useState(yearFrom()), [to, setTo] = useState(running ? '' : c.members[0]?.email ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [said, setSaid] = useState('');
  const send = async (contract: Record<string, string> | null) => {
    if (contract === null && !window.confirm('請求書の契約を、いま終わりにします。サイトは非公開になり、電話・チャットも止まります（内容は残ります）。よろしいですか？')) return;
    setBusy(true); setError(''); setSaid('');
    try {
      const r = await fetch(`/api/admin/users/${encodeURIComponent(c.cid)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contract }) });
      const d = await r.json().catch(() => ({})) as { error?: string; name?: string; until?: string | null; sent?: boolean; mailed?: boolean };
      if (!r.ok) { setError(d.error || '保存できませんでした'); return; }
      const s = SETS.find((x) => x.id === contract?.plan);
      onDone(contract ? { plan: s ? 'hp-bot-seo' : contract.plan, set: s?.name ?? null, status: 'active', billing: 'manual', invoiceUntil: d.until ?? null, contractEndsAt: d.until ? `${d.until}T14:59:59Z` : null } : { status: 'canceled', set: null, invoiceUntil: null });
      setSaid(`${d.name}${d.until ? `を、${d.until} まで使えるようにしました` : 'を終わりにしました'}。${d.sent ? '' : 'larubot へは、まだ伝わっていません（もう一度押すと、送り直します）。'}${d.mailed ? 'お客さまへ、はじめかたのメールを送りました。' : ''}`); setOpen(false);
    } catch { setError('保存できませんでした。通信を確かめて、もう一度お試しください'); } finally { setBusy(false); }
  };
  const box = 'bg-gray-50 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900';
  return (
    <div className={open ? 'w-full' : ''} data-testid="invoice-contract">
      {!open ? <button onClick={() => { setOpen(true); setSaid(''); }} className="text-xs text-gray-600 border border-gray-200 rounded-lg px-3 py-1.5">{running ? `請求書の契約：${c.invoiceUntil} まで（延ばす・終える）` : '請求書の契約を入れる'}</button> : (
        <div className="rounded-xl border border-gray-200 p-3 space-y-3">
          <p className="text-xs text-gray-600 leading-relaxed">入金を確かめてから入れてください。最後の日を過ぎると、その夜に止まります（30 日前に、メールで知らせます）。</p>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-xs text-gray-600 grid gap-1">プラン<select value={plan} onChange={(e) => setPlan(e.target.value)} className={box}>{INVOICE_PLANS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            <label className="text-xs text-gray-600 grid gap-1">使える最後の日<input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={box} /></label>
            <label className="text-xs text-gray-600 grid gap-1">はじめかたのメールの送り先（空なら送らない・セットだけ）<input type="email" value={to} onChange={(e) => setTo(e.target.value)} className={`${box} w-72 max-w-full`} /></label>
          </div>
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2 flex-wrap">
            <button disabled={busy} onClick={() => void send({ plan, until, ...(to.trim() ? { mail_to: to.trim() } : {}) })} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-sky-600 text-white disabled:opacity-50">{busy ? '保存中…' : running ? 'この内容にする' : 'この内容で使えるようにする'}</button>
            {running && <button disabled={busy} onClick={() => void send(null)} className="text-xs px-3 py-1.5 rounded-lg border border-red-200 text-red-600">いま終わりにする</button>}
            <button onClick={() => setOpen(false)} className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600">やめる</button>
          </div>
        </div>
      )}
      {said && <p role="status" className="text-xs text-emerald-700 mt-2 leading-relaxed">{said}</p>}
    </div>
  );
}

export default function LaruOperator({ stats, companies: initial }: { stats: LaruStats; companies: LaruCompany[] }) {
  const [companies, setCompanies] = useState(initial);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'paid' | 'past_due' | 'risk' | 'free'>('all');
  const [notesFor, setNotesFor] = useState<string | null>(null);
  const [notesText, setNotesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const paid = (c: LaruCompany) => (c.status === 'active' || c.status === 'trialing') && !!c.plan && c.plan !== 'free';
  const q = search.trim().toLowerCase();
  const shown = companies.filter((c) => {
    if (filter === 'paid' && !paid(c)) return false;
    if (filter === 'free' && paid(c)) return false;
    if (filter === 'past_due' && c.status !== 'past_due') return false;
    if (filter === 'risk' && c.churnRisk < 40) return false;
    return !q || c.cid.toLowerCase().includes(q) || (c.clientOf?.name ?? '').toLowerCase().includes(q) || c.clientOf?.agency.toLowerCase().includes(q) || c.members.some((m) => m.email.toLowerCase().includes(q)) || c.sites.names.some((n) => n.toLowerCase().includes(q));
  });

  const saveNotes = async (cid: string) => {
    setSaving(true); setError('');
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(cid)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ admin_notes: notesText }) });
      if (!res.ok) { const d = await res.json().catch(() => ({})) as { error?: string }; setError(d.error || `保存できませんでした（${res.status}）`); return; }
      setCompanies((prev) => prev.map((c) => (c.cid === cid ? { ...c, notes: notesText } : c)));
      setNotesFor(null);
    } catch { setError('保存できませんでした。通信を確かめて、もう一度お試しください'); }
    finally { setSaving(false); }
  };

  const tiles = [
    { label: '会社', value: stats.companies.toLocaleString(), tone: 'text-gray-900' },
    { label: '有料の契約', value: stats.paid.toLocaleString(), tone: 'text-emerald-600' },
    { label: '支払いの遅れ', value: stats.pastDue.toLocaleString(), tone: 'text-red-600' },
    { label: 'サイト', value: stats.sites.toLocaleString(), tone: 'text-sky-600' },
    { label: '公開中', value: stats.published.toLocaleString(), tone: 'text-cyan-600' },
    { label: '月の売上（Web・Stripe で確認）', value: stats.stripe && !stats.stripe.ok ? '確認できません' : `¥${stats.mrr.toLocaleString()}`, tone: 'text-emerald-600' },
  ];

  return (
    <AppShell title="運営ダッシュボード" lead="会社ごとの契約と稼働（LARU アカウント）。自社用の画面です。"
      actions={<span className="text-xs bg-red-50 text-red-600 border border-red-200 px-2.5 py-1 rounded-full font-bold">ADMIN</span>}>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10" data-testid="laru-operator">
        {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
        {stats.stripe && !stats.stripe.ok && (
          <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            Stripe に問い合わせできませんでした（{stats.stripe.reason}）。<strong>Web の売上は確認できていません。</strong>
          </div>
        )}
        {stats.stripe?.ok && (stats.stripe.unverified?.length ?? 0) > 0 && (
          <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            DB では Web の契約中なのに、<strong>Stripe に課金中の契約が無い会社が {stats.stripe.unverified!.length} 社</strong>あります（{stats.stripe.unverified!.map((u) => u.id).slice(0, 5).join('・')}）。この分は売上に入れていません。
          </div>
        )}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
          {tiles.map((t) => (
            <div key={t.label} className="bg-white border border-gray-200 rounded-2xl p-4 text-center">
              <div className={`text-xl sm:text-2xl font-black ${t.tone}`}>{t.value}</div>
              <div className="text-gray-500 text-[11px] mt-1">{t.label}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          {(['stripe', 'app_store', 'google_play', 'manual'] as const).map((b) => (
            <div key={b} className="bg-white border border-gray-200 rounded-xl px-4 py-3 flex items-center justify-between">
              <span className="text-gray-500 text-xs">{BILLING_LABEL[b]}</span>
              <span className="text-lg font-bold text-gray-900">{stats.byBilling[b] ?? 0}社</span>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-gray-500 mb-4">アプリの契約（App Store・Google Play）の金額は、各ストアの画面で確かめます。{!!stats.sets && `法人向けのセットは ${stats.sets} 社です（下の「HP+Bot+SEO」に入っています）。`}</p>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-8">
          {(['hp', 'lite', 'hp-bot', 'hp-bot-seo', 'agency'] as const).map((p) => (
            <div key={p} className="bg-white border border-gray-200 rounded-xl px-4 py-3 flex items-center justify-between">
              <span className="text-gray-500 text-xs">{PLAN_LABEL[p]}{p === 'hp' ? `（¥${MONTHLY.hp.toLocaleString('ja-JP')}）` : ''}</span>
              <span className="text-lg font-bold text-gray-900">{stats.planBreakdown[p] ?? 0}社</span>
            </div>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="会社の ID・メール・サイト名でさがす"
            className="flex-1 min-w-0 bg-white border border-gray-300 rounded-xl px-4 py-2.5 text-sm text-gray-900" aria-label="会社をさがす" />
          <div className="flex gap-1 bg-gray-50 border border-gray-200 rounded-xl p-1 overflow-x-auto">
            {([['all', 'すべて'], ['paid', '有料'], ['free', '無料・契約なし'], ['past_due', '支払いの遅れ'], ['risk', `解約のおそれ（${stats.churnRisk}）`]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} className={`text-xs px-3 py-1.5 rounded-lg whitespace-nowrap ${filter === k ? 'bg-white text-gray-900 shadow-sm font-bold' : 'text-gray-500'}`}>{label}</button>
            ))}
          </div>
        </div>
        <p className="text-xs text-gray-400 mb-3">{shown.length} 社</p>

        <div className="space-y-3">
          {shown.map((c) => (
            <div key={c.cid} data-testid="operator-company" className={`bg-white border border-gray-200 rounded-2xl p-4 ${c.deleted ? 'opacity-50' : ''}`}>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="font-mono text-xs text-gray-500 break-all">{c.cid}</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5 break-words">{c.sites.names.join('・') || 'サイトなし'}</div>
                  <div className="text-xs text-gray-500 mt-1 break-all">{c.members.length ? c.members.map((m) => m.email).slice(0, 3).join('・') : 'HP を使った人はまだいません'}</div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${STATUS_CLASS[c.status] ?? STATUS_CLASS.inactive}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
                  {c.plan && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-gray-200 text-gray-700">{c.set ? `セット（${c.set}）` : PLAN_LABEL[c.plan] ?? c.plan}</span>}
                  {/* クライアントの会社の契約は、エージェンシーの会社のもの（この行の契約の欄は使っていない） */}
                  {c.clientOf ? <span className="text-[11px] px-2 py-0.5 rounded-full border border-gray-200 text-gray-500" title={`エージェンシーの会社：${c.clientOf.agency}`}>クライアントの会社{c.clientOf.name ? `：${c.clientOf.name}` : ''}{c.clientOf.stopped ? '（やめている）' : ''}</span>
                    : c.billing && <span className="text-[11px] px-2 py-0.5 rounded-full border border-gray-200 text-gray-500">{BILLING_LABEL[c.billing]}</span>}
                  {c.suspended && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-red-200 bg-red-50 text-red-600">停止中</span>}
                  {c.deleted && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-gray-300 text-gray-500">削除済み</span>}
                  {c.churnRisk >= 40 && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-amber-200 bg-amber-50 text-amber-700">解約のおそれ</span>}
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-xs text-gray-600">
                <div>サイト {c.sites.total}（公開 {c.sites.published}）</div>
                <div>最後の動き {day(c.lastActivity)}</div>
                <div>契約の開始 {day(c.contractStartsAt)}</div>
                <div>最低期間の終わり {day(c.contractEndsAt)}</div>
              </div>
              <div className="flex items-center gap-3 mt-3 flex-wrap">
                {c.stripeCustomer && (
                  <a href={`https://dashboard.stripe.com/customers/${encodeURIComponent(c.stripeCustomer)}`} target="_blank" rel="noopener noreferrer"
                    className="text-xs text-sky-700 underline underline-offset-2">Stripe の顧客を開く</a>
                )}
                {!c.clientOf && !c.deleted && (!paid(c) || !!c.invoiceUntil) && <InvoiceContract c={c} onDone={(p) => setCompanies((prev) => prev.map((x) => (x.cid === c.cid ? { ...x, ...p } : x)))} />}
                {notesFor === c.cid ? (
                  <div className="w-full">
                    <textarea value={notesText} onChange={(e) => setNotesText(e.target.value)} rows={3} maxLength={2000}
                      className="w-full bg-gray-50 border border-gray-300 rounded-xl px-3 py-2 text-sm text-gray-900" aria-label="運営のメモ" />
                    <div className="flex gap-2 mt-2">
                      <button onClick={() => saveNotes(c.cid)} disabled={saving} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-sky-600 text-white disabled:opacity-50">{saving ? '保存中…' : 'メモを保存'}</button>
                      <button onClick={() => setNotesFor(null)} className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600">やめる</button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => { setNotesFor(c.cid); setNotesText(c.notes); }} className="text-xs text-gray-600 border border-gray-200 rounded-lg px-3 py-1.5">
                    {c.notes ? `メモ：${c.notes.slice(0, 40)}${c.notes.length > 40 ? '…' : ''}` : 'メモを書く'}
                  </button>
                )}
              </div>
            </div>
          ))}
          {!shown.length && <p className="text-center text-sm text-gray-500 py-10">条件に合う会社はありません。</p>}
        </div>
        <p className="text-[11px] text-gray-400 mt-6 leading-relaxed">
          契約の変更・解約は、Web の契約は Stripe の画面、アプリの契約は App Store・Google Play で行います。請求書（銀行振込）の契約だけは、ここで入れます。会社とメンバーは larubot.tokyo の画面で管理します。
        </p>
        {/* LARU の紹介：振り込みの一覧と、参加している人（2026-12-28） */}
        <Link href="/laruHP/admin/partner" className="inline-block mt-3 mr-6 text-xs font-bold text-sky-700 underline underline-offset-2">LARU の紹介（振り込み・参加している人）</Link>
        {/* 今の形（Supabase）のお客さまのサイトを、LARU アカウントの会社へ引き継ぐ（運営の LARU アカウントでログインしているときだけ使える） */}
        <Link href="/laruHP/legacy" className="inline-block mt-3 text-xs font-bold text-sky-700 underline underline-offset-2">今までのお客さまのサイトを、LARU アカウントの会社へ引き継ぐ →</Link>
      </main>
    </AppShell>
  );
}
