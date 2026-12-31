'use client';
/*
  アクセス（/laruHP/analytics）。2026-12-28 作り直し
  前は、問い合わせの数が「全部のサイト・全部の期間」の合計で、それを「1 つのサイト・選んだ期間」の訪問で割っていたので、割合が違っていた。
  予約表に入った予約も数に入っていなかった。数え方は lib/site-numbers.ts に 1 つ（アプリの「アクセス」・毎週のメール・AI の診断と同じ）
*/
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, BarChart3, MapPin, MessageCircle, Phone, RefreshCw } from 'lucide-react';
import AppShell from '@/components/laruhp/AppShell';
import { createClient } from '@/lib/supabase/client';
import { saveCsv } from '@/lib/csv';
import { changeOf, PERIODS, TAP_NAMES, type Period, type Tap } from '@/lib/site-numbers';
import type { NumbersReply } from '@/app/api/sites/[id]/numbers/route';

type Site = { id: string; name: string; slug: string | null; view_count: number; published: boolean };
type Bar = { key: string; label: string; views: number; contacts: number; bookings: number; orders: number };

const num = (n: number) => n.toLocaleString('ja-JP');
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('ja-JP', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'short' });
const TAP_ICON: Record<Tap, typeof Phone> = { tel: Phone, line: MessageCircle, map: MapPin };

/** 90 日は、週ごとにまとめる（スマホでも 1 本ずつ見分けられるように） */
function bars(days: NumbersReply['days'], period: Period): Bar[] {
  if (period !== '90') return days.map((d) => ({ key: d.date, label: dayName(d.date), views: d.views, contacts: d.contacts, bookings: d.bookings, orders: d.orders }));
  const out: Bar[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const w = days.slice(i, i + 7), sum = (k: 'views' | 'contacts' | 'bookings' | 'orders') => w.reduce((n, d) => n + d[k], 0);
    out.push({ key: w[0].date, label: `${md(w[0].date)}〜${md(w[w.length - 1].date)}`, views: sum('views'), contacts: sum('contacts'), bookings: sum('bookings'), orders: sum('orders') });
  }
  return out;
}
const results = (b: Pick<Bar, 'contacts' | 'bookings' | 'orders'>): string =>
  [b.contacts ? `問い合わせ ${num(b.contacts)} 件` : '', b.bookings ? `予約 ${num(b.bookings)} 件` : '', b.orders ? `注文 ${num(b.orders)} 件` : ''].filter(Boolean).join('・');

const CARD = 'bg-white border border-gray-200 rounded-2xl shadow-sm';
const Card = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section className={`${CARD} p-5 sm:p-6`}>
    <div className="flex items-baseline justify-between gap-3 mb-4">
      <h2 className="font-bold text-sm text-gray-900">{title}</h2>
      {note && <span className="text-xs text-gray-500 whitespace-nowrap">{note}</span>}
    </div>
    {children}
  </section>
);

function Kpi({ label, value, now, before, period, href }: { label: string; value: string; now?: number; before?: number; period: Period; href?: string }) {
  const c = now === undefined || before === undefined ? null : changeOf(now, before);
  const inner = (
    <div className="w-full">
      <p className="text-xs font-semibold text-gray-600">{label}</p>
      <p className="text-2xl font-black text-gray-900 mt-1">{value}</p>
      <p className={`text-[11px] mt-1 ${c === null || c === 0 ? 'text-gray-500' : c > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>{c === null ? ' ' : `前の${period}日より ${c > 0 ? '+' : ''}${c}%`}</p>
    </div>
  );
  const cls = `${CARD} px-5 py-4 block`;
  return href ? <Link href={href} className={`${cls} !items-start hover:border-sky-300 transition-colors`}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

function VisitChart({ data, period, name }: { data: NumbersReply; period: Period; name: string }) {
  const list = bars(data.days, period), max = Math.max(...list.map((b) => b.views), 1), [at, setAt] = useState<string | null>(null);
  const on = list.find((b) => b.key === at) ?? null, any = list.some((b) => results(b));
  return (
    <>
      <p className="text-xs text-gray-600 min-h-[1.25rem]" aria-live="polite">
        {on ? <><b className="text-gray-900">{on.label}</b>　訪問 {num(on.views)} 回{results(on) ? `・${results(on)}` : ''}</> : `いちばん多い${period === '90' ? '週' : '日'}で ${num(max)} 回。棒に触れると、${period === '90' ? 'その週' : 'その日'}の数が出ます。`}
      </p>
      <div role="img" aria-label={`${period}日間の訪問。合計 ${num(data.now.views)} 回`} className="relative mt-3 h-40 flex items-end gap-[2px] border-b border-gray-200" onMouseLeave={() => setAt(null)}
        style={{ backgroundImage: 'linear-gradient(to bottom, #eef2f7 1px, transparent 1px)', backgroundSize: '100% 50%' }}>
        {list.map((b) => (
          <div key={b.key} onMouseEnter={() => setAt(b.key)} onClick={() => setAt(b.key)} className="relative flex-1 h-full flex items-end justify-center cursor-default">
            <span className={`block w-full max-w-[28px] rounded-t transition-colors ${at === b.key ? 'bg-sky-700' : 'bg-sky-500'}`} style={{ height: b.views ? `${Math.max(2, (b.views / max) * 100)}%` : 0 }} />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="flex gap-[2px] h-3 items-center">
        {list.map((b) => <span key={b.key} className="flex-1 flex justify-center">{results(b) && <i className="block w-1.5 h-1.5 rounded-full bg-emerald-600" />}</span>)}
      </div>
      {list.length <= 7
        ? <div aria-hidden="true" className="flex gap-[2px] text-[11px] text-gray-500">{list.map((b) => <span key={b.key} className="flex-1 text-center">{md(b.key)}</span>)}</div>
        : <div aria-hidden="true" className="flex justify-between text-[11px] text-gray-500"><span>{md(data.days[0].date)}</span><span>{md(data.days[data.days.length - 1].date)}</span></div>}
      {any && <p className="flex items-center gap-1.5 text-[11px] text-gray-600 mt-2"><i aria-hidden="true" className="block w-1.5 h-1.5 rounded-full bg-emerald-600" />問い合わせや予約があった{period === '90' ? '週' : '日'}</p>}
      <button type="button" onClick={() => saveCsv(`access_${data.days[0].date}_${data.days[data.days.length - 1].date}.csv`, [['日付', 'サイト', '訪問', '問い合わせ', '予約', '注文'], ...data.days.map((d) => [d.date, name, d.views, d.contacts, d.bookings, d.orders])])}
        className="float-right mt-3 min-h-[36px] text-xs font-semibold text-sky-700 hover:underline">表で保存（CSV）</button>
      <details className="mt-5">
        <summary className="text-xs font-semibold text-sky-700 cursor-pointer">表で見る</summary>
        <div className="mt-3 max-h-72 overflow-auto border border-gray-200 rounded-xl">
          <table className="w-full text-xs text-right">
            <thead className="sticky top-0 bg-gray-50 text-gray-600"><tr>{[period === '90' ? '週' : '日', '訪問', '問い合わせ', '予約', ...(data.now.orders ? ['注文'] : [])].map((h, i) => <th key={h} scope="col" className={`px-3 py-2 font-semibold ${i ? '' : 'text-left'}`}>{h}</th>)}</tr></thead>
            <tbody>{[...list].reverse().map((b) => (
              <tr key={b.key} className="border-t border-gray-100 text-gray-800"><th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">{b.label}</th><td className="px-3 py-2">{num(b.views)}</td><td className="px-3 py-2">{num(b.contacts)}</td><td className="px-3 py-2">{num(b.bookings)}</td>{data.now.orders > 0 && <td className="px-3 py-2">{num(b.orders)}</td>}</tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </>
  );
}

const Rows = ({ list, unit }: { list: Array<{ key: string; label: string; value: number }>; unit: string }) => {
  const max = Math.max(...list.map((x) => x.value), 1);
  return (
    <ul className="space-y-3">
      {list.map((x) => (
        <li key={x.key}>
          <div className="flex items-baseline justify-between gap-3 text-xs"><span className="text-gray-700 font-medium truncate">{x.label}</span><span className="font-bold text-gray-900 whitespace-nowrap">{num(x.value)} {unit}</span></div>
          <div className="bg-gray-100 rounded-full h-1.5 mt-1.5"><div className="bg-sky-500 h-1.5 rounded-full" style={{ width: `${(x.value / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
};

export default function AnalyticsPage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[] | null>(null), [siteId, setSiteId] = useState(''), [period, setPeriod] = useState<Period>('7');
  const [data, setData] = useState<{ key: string; n: NumbersReply } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);

  useEffect(() => { void (async () => {
    try {
      const { data: { user } } = await createClient().auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login'); return; }
      const r = await fetch('/api/sites'), d = await r.json();
      if (!r.ok) throw new Error();
      const list = (d.sites ?? []) as Site[], want = new URL(window.location.href).searchParams.get('siteId');
      setSites(list); setSiteId((list.find((s) => s.id === want) ?? list.find((s) => s.published) ?? list[0])?.id ?? '');
    } catch { setError('サイトを読み込めませんでした。ページを開き直してください。'); }
  })(); }, [router]);

  const load = useCallback(async (id: string, p: Period) => {
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/sites/${id}/numbers?days=${p}`), d = await r.json();
      if (!r.ok) throw new Error(typeof d?.error === 'string' ? d.error : '');
      setData({ key: `${id}:${p}`, n: d as NumbersReply });
    } catch (e) { setError((e instanceof Error && e.message) || '数字を読み込めませんでした。時間をおいて、もう一度お試しください。'); }
    setBusy(false);
  }, []);
  useEffect(() => { if (siteId) void load(siteId, period); }, [siteId, period, load]);

  const site = sites?.find((s) => s.id === siteId) ?? null, n = data?.key === `${siteId}:${period}` ? data.n : null;
  const kinds = Object.keys(TAP_NAMES) as Tap[], shop = !!n && n.now.orders + n.before.orders > 0, joined = n ? n.now.contacts + n.now.bookings + n.now.orders : 0;
  const busiest = n ? [...n.days].filter((d) => d.views > 0).sort((a, b) => b.views - a.views).slice(0, 3) : [];
  const live = (sites ?? []).filter((s) => s.published);

  return (
    <AppShell title="アクセス">
      <div className="max-w-4xl mx-auto px-4 py-8 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          {(sites?.length ?? 0) > 1 ? (
            <select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label="サイト" className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-900 max-w-full focus:outline-none focus:border-sky-500">
              {sites!.map((s) => <option key={s.id} value={s.id}>{s.name}{s.published ? '' : '（非公開）'}</option>)}
            </select>
          ) : <span className="text-sm font-bold text-gray-900">{site?.name ?? ''}</span>}
          <div className="flex items-center gap-2">
            <div className="flex bg-white border border-gray-200 rounded-xl overflow-hidden" role="group" aria-label="期間">
              {PERIODS.map((p) => (
                <button key={p} type="button" onClick={() => setPeriod(p)} aria-pressed={period === p} className={`whitespace-nowrap text-xs font-bold px-3 sm:px-4 py-2.5 transition-colors ${period === p ? 'bg-sky-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>{p}日間</button>
              ))}
            </div>
            <button type="button" onClick={() => void load(siteId, period)} disabled={busy || !siteId} className="flex items-center gap-1.5 text-xs text-gray-600 hover:text-gray-800 bg-white border border-gray-200 rounded-xl px-3 py-2.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
              <RefreshCw size={13} aria-hidden="true" className={busy ? 'animate-spin' : ''} />{busy ? '読み込んでいます…' : '更新'}
            </button>
          </div>
        </div>

        {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-sm font-semibold px-4 py-3 rounded-xl">{error}</div>}
        {site && !site.published && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-xs text-amber-900 font-medium"><AlertTriangle size={15} aria-hidden="true" />このサイトは、まだ公開していません。公開すると、訪問の数を数えはじめます。</p>
            <Link href="/laruHP/dashboard" className="text-xs font-bold text-amber-800 whitespace-nowrap hover:underline">サイトの一覧へ</Link>
          </div>
        )}
        {sites && !sites.length && <div className={`${CARD} p-10 text-center text-sm text-gray-600`}>まだサイトがありません。<Link href="/laruHP/studio" className="font-bold text-sky-700 hover:underline">サイトを作る</Link></div>}
        {!n && !error && (sites === null || !!sites.length) && <p className="text-sm text-gray-500 text-center py-16">読み込んでいます…</p>}

        {n && (
          <div className={`space-y-5 transition-opacity ${busy ? 'opacity-60' : ''}`}>
            <div className={`grid grid-cols-2 gap-3 ${shop ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
              <Kpi label={`訪問（${period}日）`} value={num(n.now.views)} now={n.now.views} before={n.before.views} period={period} />
              <Kpi label="問い合わせ" value={num(n.now.contacts)} now={n.now.contacts} before={n.before.contacts} period={period} href={`/laruHP/contacts?site=${siteId}`} />
              <Kpi label="予約" value={num(n.now.bookings)} now={n.now.bookings} before={n.before.bookings} period={period} href={`/laruHP/booking/schedule?siteId=${siteId}`} />
              {shop && <Kpi label="注文" value={num(n.now.orders)} now={n.now.orders} before={n.before.orders} period={period} href={`/laruHP/orders?siteId=${siteId}`} />}
              <Kpi label="つながった割合" value={n.rate === null ? '—' : `${n.rate.toFixed(1)}%`} period={period} />
            </div>

            <Card title="電話・LINE・地図が押された数">
              <div className="grid grid-cols-3 gap-3">
                {kinds.map((k) => { const Icon = TAP_ICON[k]; return (
                  <div key={k} className="flex items-center gap-3 min-w-0">
                    <span className="grid place-items-center w-10 h-10 rounded-full bg-sky-50 text-sky-700 flex-shrink-0"><Icon size={18} aria-hidden="true" /></span>
                    <span className="min-w-0"><span className="block text-xs text-gray-600">{TAP_NAMES[k]}</span><b className="block text-lg text-gray-900">{num(n.now[k])}<small className="text-xs font-medium text-gray-600 ml-0.5">回</small></b></span>
                  </div>
                ); })}
              </div>
              {n.tapsPartial && <p className="text-[11px] text-gray-500 mt-4">この欄が出るようになってから数えています（それより前の分は入っていません）。</p>}
              {site?.published && !n.bar && !kinds.some((k) => n.now[k] > 0) && (
                <p className="text-xs text-gray-700 mt-3 bg-sky-50 rounded-xl px-4 py-3">スマホの画面の下に、電話・LINE・予約などのボタンを、いつも出しておけます。<Link href={`/laruHP/studio?siteId=${siteId}&step=edit`} className="font-bold text-sky-700 hover:underline whitespace-nowrap">サイトの編集を開く</Link>（「サイト全体」の中の「スマホの下に出すボタン」）</p>
              )}
            </Card>

            <Card title={period === '90' ? '週ごとの訪問' : '日ごとの訪問'} note={`合計 ${num(n.now.views)} 回`}>
              {n.now.views > 0 ? <VisitChart key={data!.key} data={n} period={period} name={site?.name ?? ''} /> : (
                <div className="text-center py-8">
                  <BarChart3 size={40} className="mx-auto mb-3 text-sky-300" aria-hidden="true" />
                  <p className="text-sm font-medium text-gray-700">{site?.published ? `この ${period} 日の訪問は、まだありません` : 'サイトを公開すると、ここに出ます'}</p>
                  {site?.published && <p className="text-xs text-gray-500 mt-1">Google の検索に出るまで、数日から数週間かかることがあります。<Link href="/laruHP/settings?tab=integrations#gsc" className="font-semibold text-sky-700 hover:underline">Search Console に登録する</Link></p>}
                </div>
              )}
            </Card>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-start">
              {n.pages.length > 1 && <Card title="見られたページ" note="開かれた回数"><Rows unit="回" list={n.pages.map((p) => ({ key: p.path, label: p.name, value: p.views }))} /></Card>}
              <div className="space-y-5">
                {n.rate !== null && (
                  <Card title="訪問からのつながり">
                    <p className="text-sm text-gray-700 leading-relaxed">訪問 {num(n.now.views)} 回のうち、<b className="text-gray-900">{num(joined)} 件（{n.rate.toFixed(1)}%）</b>が、{shop ? '問い合わせ・予約・注文' : '問い合わせ・予約'}につながりました。電話をかけた人は、この中に入っていません。</p>
                  </Card>
                )}
                {busiest.length > 0 && <Card title="訪問の多かった日"><Rows unit="回" list={busiest.map((d) => ({ key: d.date, label: dayName(d.date), value: d.views }))} /></Card>}
                {live.length > 1 && <Card title="サイトごとの、これまでの訪問"><Rows unit="回" list={live.map((s) => ({ key: s.id, label: s.name, value: s.view_count || 0 }))} /></Card>}
                {live.length === 1 && site?.published && <p className="text-xs text-gray-600 px-1">これまでの訪問の合計は {num(site.view_count || 0)} 回です。</p>}
              </div>
            </div>
          </div>
        )}

        <div className="flex gap-3 flex-wrap">
          {[{ href: `/laruHP/heatmap${siteId ? `?siteId=${siteId}` : ''}`, label: '押された所・読まれた所を見る' }, { href: '/laruHP/settings?tab=integrations#gsc', label: 'Google の検索での様子' }, { href: '/laruHP/larubot-logs', label: 'AI チャットの記録' }].map((l) => (
            <Link key={l.href} href={l.href} className="text-xs text-sky-700 border border-sky-200 bg-sky-50 px-4 py-2.5 rounded-xl hover:bg-sky-100 transition-colors font-semibold">{l.label}</Link>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
