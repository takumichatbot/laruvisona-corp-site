'use client';
/*
  管理画面のホームの、プランを選ぶ窓 2 つ（公開するとき・サイトの数が上限のとき）。2026-12-31
  前は、うまくいかなかったときのわけが出なかった（公開の窓は、先に閉じてから文を入れていた。上限の窓は、契約中の会社の 409 を読んでいなかった）。
  窓は、お支払いの画面へ移るまで閉じない。契約中の会社は、何が変わるかを見せてから変える（onChange）
*/
import { useState } from 'react';
import { AI_REPLIES_PER_MONTH, ANNUAL, ANNUAL_TOTAL, MONTHLY } from '@/lib/laruhp-facts';
import { shownWord, shownYen, WEB_TAX } from '@/lib/consumption-tax';
import { trackBeginCheckout } from '@/lib/funnel';
import { getSiteLimit } from '@/lib/plan-limits';

const limitText = (plan: string) => { const x = getSiteLimit(plan); return x < 999 ? `サイト ${x} つまで` : 'サイトの数に上限なし'; };
const PLANS = [
  { id: 'hp', label: 'HP単体', monthly: MONTHLY.hp, annual: ANNUAL.hp, year: ANNUAL_TOTAL.hp, badge: null, desc: 'ホームページを作って、公開する' },
  { id: 'lite', label: 'HP + Bot Lite', monthly: MONTHLY.lite, annual: ANNUAL.lite, year: ANNUAL_TOTAL.lite, badge: null, desc: `AI チャット付き（AI の返事は月 ${AI_REPLIES_PER_MONTH.lite} 回まで）` },
  { id: 'hp-bot', label: 'HP + Bot Standard', monthly: MONTHLY.hpBot, annual: ANNUAL.hpBot, year: ANNUAL_TOTAL.hpBot, badge: 'おすすめ', desc: `AI チャット付き（AI の返事は月 ${AI_REPLIES_PER_MONTH.hpBot} 回まで）` },
  { id: 'hp-bot-seo', label: 'HP + Bot + SEO', monthly: MONTHLY.hpBotSeo, annual: ANNUAL.hpBotSeo, year: ANNUAL_TOTAL.hpBotSeo, badge: null, desc: 'AI チャットと、AI が書く記事付き' },
  { id: 'agency', label: 'エージェンシー', monthly: MONTHLY.agency, annual: ANNUAL.agency, year: ANNUAL_TOTAL.agency, badge: '代理店向け', desc: `お客さまのサイトをまとめて持つ（AI の返事は、全部のサイトの合計で月 ${AI_REPLIES_PER_MONTH.agency.toLocaleString()} 回まで）` },
] as const;
type Plan = (typeof PLANS)[number];

/** お支払いのページへ。移れなければ、出す文を返す。サイトから来たときは、お支払いのあと、そのサイトの制作スタジオへ戻る（契約が届くのを待って「公開する」を案内する） */
async function pay(plan: string, annual: boolean, siteId?: string | null): Promise<string> {
  try {
    const r = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan, billing: annual ? 'annual' : 'monthly', ...(siteId ? { siteId, returnTo: 'studio' } : {}) }) });
    const d = await r.json().catch(() => ({})) as { url?: string; error?: string };
    if (r.ok && d.url) { trackBeginCheckout(plan, annual ? 'annual' : 'monthly'); window.location.href = d.url; return ''; }
    return d.error || 'お支払いのページを開けませんでした。もう一度お試しください。';
  } catch { return '通信できませんでした。電波を確かめて、もう一度お試しください。'; }
}

/** first：はじめてのお申し込み（初月無料が付く）。契約中の会社のプランの変更では、書かない */
const Choice = ({ p, annual, first = true, sub, busy, onPick }: { p: Plan; annual: boolean; first?: boolean; sub: string; busy: string | null; onPick: () => void }) => {
  const price = annual ? p.annual : p.monthly;
  return (
    <button type="button" onClick={onPick} disabled={!!busy} className="w-full flex items-center justify-between bg-sky-50 hover:bg-sky-100 border border-gray-200 hover:border-sky-300 rounded-xl px-4 py-3 transition-all text-left disabled:opacity-60 disabled:cursor-wait">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-gray-900 font-bold text-sm">{p.label}</span>{p.badge && <span className="whitespace-nowrap text-xs bg-sky-100 text-sky-700 px-2 py-0.5 rounded-full font-bold">{p.badge}</span>}</span>
        <span className="block text-gray-600 text-xs mt-0.5">{busy === p.id ? '開いています…' : sub}</span>
      </span>
      <span className="text-right flex-shrink-0 ml-4">
        <span className="block text-gray-900 font-bold text-sm">¥{shownYen(price)}<span className="text-gray-600 text-xs font-normal">/月（{shownWord()}）</span></span>
        {WEB_TAX && <span className="block text-gray-600 text-xs">税別 ¥{price.toLocaleString()}</span>}
        {(annual || first) && <span className="block text-sky-700 text-xs">{annual ? `1 年分 ¥${shownYen(p.year)}（${shownWord()}）` : '初月無料'}</span>}
      </span>
    </button>
  );
};
const Shell = ({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label={title}>
    <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-lg max-h-[92dvh] overflow-y-auto p-6 shadow-2xl">
      <h2 className="text-gray-900 font-bold text-lg mb-1">{title}</h2>
      {children}
      <button type="button" onClick={onClose} className="mt-4 w-full min-h-[44px] text-gray-600 text-sm hover:text-gray-900 transition-colors">やめる</button>
    </div>
  </div>
);
const Said = ({ text }: { text: string }) => (text ? <p role="alert" className="mt-3 text-red-700 text-sm">{text}</p> : null);

/** 公開するときに、プランを選ぶ */
export function PublishPlanModal({ siteId, onClose }: { siteId: string | null; onClose: () => void }) {
  const [annual, setAnnual] = useState(false), [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState('');
  const pick = async (id: string) => { setBusy(id); setSaid(''); const e = await pay(id, annual, siteId); if (e) { setSaid(e); setBusy(null); } };
  return (
    <Shell title="プランを選んで、公開する" onClose={onClose}>
      <p className="text-gray-600 text-sm mb-4">{annual ? '年払いは、10 か月分のお支払いで 1 年使えます。' : 'はじめの月は無料です。そのあとは、選んだプランの料金が毎月かかります。'}</p>
      <div className="flex items-center gap-2 mb-5 bg-gray-50 border border-gray-200 rounded-xl p-1 w-fit" role="group" aria-label="お支払いの間隔">
        {([[false, '月払い'], [true, '年払い（2 か月分お得）']] as const).map(([v, t]) => <button key={t} type="button" aria-pressed={annual === v} onClick={() => setAnnual(v)} className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all ${annual === v ? 'bg-white shadow text-gray-900' : 'text-gray-600'}`}>{t}</button>)}
      </div>
      <div className="space-y-2">{PLANS.map((p) => <Choice key={p.id} p={p} annual={annual} sub={p.desc} busy={busy} onPick={() => void pick(p.id)} />)}</div>
      <Said text={said} />
    </Shell>
  );
}

/** サイトの数が上限のとき。onChange：契約中の会社のプランの変更（変わったら ''・できなければ、出す文） */
export function SiteLimitModal({ limit, free, plan, onChange, onClose }: { limit: number; free: boolean; plan: string | null; onChange: ((plan: string) => Promise<string>) | null; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState('');
  const more = PLANS.filter((p) => getSiteLimit(p.id) > (free ? 1 : Math.max(limit, getSiteLimit(plan))));
  const pick = async (id: string) => { setBusy(id); setSaid(''); const e = onChange ? await onChange(id) : await pay(id, false); if (e) setSaid(e); else if (onChange) { onClose(); return; } if (e) setBusy(null); };
  return (
    <Shell title={free ? '無料で作れるのは、サイト 1 つまでです' : `いまのプランで作れるのは、サイト ${limit} つまでです`} onClose={onClose}>
      <p className="text-gray-600 text-sm mb-5">{free ? 'いま作ったサイトは、このまま編集できます。サイトを 2 つ以上持つときは、次のプランをお選びください。' : more.length ? `次のプランに変えると、サイトを増やせます。${onChange ? '差額は日割りで計算して、次のご請求に入ります。' : ''}` : 'サイトの数を増やしたいときは、info@laruvisona.jp へご相談ください。'}</p>
      <div className="space-y-2">{more.map((p) => <Choice key={p.id} p={p} annual={false} first={!onChange} sub={limitText(p.id)} busy={busy} onPick={() => void pick(p.id)} />)}</div>
      <Said text={said} />
    </Shell>
  );
}
