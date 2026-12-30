'use client';

import { useEffect, useRef, useState } from 'react';
import { AppWindow, ArrowRight, Calculator, Check, ClipboardList, Globe, MessageCircle, Minus, Plus, RefreshCw, ShieldCheck, Wrench, type LucideIcon } from 'lucide-react';
import { DEV_PRICES, incl, yen } from '@/lib/dev-prices';
import { taxed } from '@/lib/consumption-tax';
import {
  DATA, ESTIMATE_BUTTON, ESTIMATE_EVENT, ESTIMATE_NOTE, LINKS, SIZES, TILES,
  asksCare, estimate, inquiryText, isBuild, keepEstimate, startAnswers,
  type Answers, type Kind, type Level,
} from '@/lib/dev-estimate';

/*
  見積もりシミュレーター（/services の「お手伝いできること」の下と、会社のトップの最後の方）。2026-12-23。2026-12-28 に、大きなボタンと動く金額の形へ
  ・金額は、このページの料金（lib/dev-prices.ts）だけから出す。計算は lib/dev-estimate.ts
  ・連絡先は聞かない。選んだ内容は、どこにも送らない（通信をしない。計測の合図も出さない）
  ・はじめから「ホームページ」を選んであり、押す前から金額が出ている（何をする所か、見ただけで分かるように）
  ・スマホでは、選んでいるあいだも金額が見えるように、下に小さな帯を出す
  ・相談のボタンは、選んだ内容を同じページの問い合わせ欄（EstimateCarry）へ渡して、そこへ移る
  ・home：会社のトップに置くとき。問い合わせ欄は /services にあるので、選んだ内容を持って、そちらへ移る
*/
const ICON: Record<Kind, LucideIcon> = { homepage: Globe, webservice: AppWindow, system: ClipboardList, repair: Wrench, audit: ShieldCheck, care: RefreshCw, unsure: MessageCircle };
const FIRST: Answers = startAnswers('homepage');
const chip = (on: boolean) => `flex min-h-[48px] flex-1 cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sky-300 ${on ? 'border-sky-400 bg-sky-500/20 font-bold text-white' : 'border-white/15 bg-white/[0.04] text-slate-300 hover:border-white/35'}`;
const step = 'flex h-12 w-12 items-center justify-center rounded-xl border border-white/20 bg-white/[0.06] text-white transition-colors hover:border-sky-300 hover:bg-sky-500/15 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-white/20 disabled:hover:bg-white/[0.06]';

/** 金額を、前の額から数えて動かす。動きを減らす設定では、すぐに替える（読み上げには、動いている途中の数を渡さない） */
function useCount(to: number): number {
  const [n, setN] = useState(to);
  const shown = useRef(to);
  useEffect(() => {
    const from = shown.current, start = performance.now(), quick = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const tick = (t: number) => {
      const p = quick ? 1 : Math.min(1, (t - start) / 420);
      const v = p < 1 ? Math.round((from + (to - from) * (1 - (1 - p) ** 3)) / 1000) * 1000 : to;
      shown.current = v;
      setN(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return n;
}
function Money({ value, className }: { value: number; className: string }) {
  const n = useCount(value);
  return <span className={className}><span aria-hidden="true">{yen(n)}</span><span className="sr-only">{yen(value)}</span>〜</span>;
}

function Legend({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <legend className="mb-3 flex items-center gap-2.5 text-[15px] font-bold text-white">
      <span className="font-en flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-sky-400 text-xs font-bold text-[#071224]">{n}</span>
      <span>{children}</span>
    </legend>
  );
}

export default function DevEstimate({ home = false }: { home?: boolean }) {
  const [a, setA] = useState<Answers>(FIRST);
  const e = estimate(a)!;
  const size = a.kind ? SIZES[a.kind] : null;
  const build = isBuild(a.kind);
  const care = asksCare(a.kind);
  let n = 1;

  const three = (name: 'links' | 'data', labels: readonly string[]) => (
    <div className="flex gap-2">
      {labels.map((label, i) => (
        <label key={label} className={chip(a[name] === i)}>
          <input type="radio" name={`estimate-${name}`} className="sr-only" checked={a[name] === i} onChange={() => setA({ ...a, [name]: i as Level })} />
          {label}
        </label>
      ))}
    </div>
  );

  // 問い合わせ欄へ、選んだ内容を渡す。受け取るのは、試算の箱（EstimateCarry）と、下のフォーム（LarubotContactForm：
  // 「お問い合わせ内容」にこの文を入れた形で開き直す＝ここで初めて、選んだ内容が larubot.tokyo へ渡る）。移るのは、リンク（#contact）に任せる
  const consult = () => {
    if (home) { keepEstimate(inquiryText(a)); return; }
    try { window.dispatchEvent(new CustomEvent(ESTIMATE_EVENT, { detail: inquiryText(a) })); } catch { /* 渡せなくても、問い合わせ欄へは移れる */ }
  };

  const monthlyOnly = e.amount === null && a.kind === 'care' && e.monthly !== null;
  const main = e.amount ?? (monthlyOnly ? e.monthly : null);

  return (
    <div className="overflow-clip rounded-2xl border border-sky-400/30 bg-gradient-to-br from-[#0e2445] to-[#0b1220] text-white">
      {/* 見出しと 3 つの印は、並びきらない幅では 2 段に。見出しの側に幅を持たせておかないと、少し広いスマホ（415〜600px）で、見出しが 1 文字ずつの幅まで縮む */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-white/10 bg-sky-400/[0.07] px-5 py-4 md:px-8 md:py-5">
        <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-4">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-sky-400 text-[#071224]"><Calculator size={24} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-xl font-bold leading-snug md:text-2xl">{home ? 'ボタンを押すと、金額が変わります' : '見積もりシミュレーター'}</h3>
            <p className="mt-0.5 text-[13px] leading-relaxed text-slate-300">選んだ内容は、「この内容で相談する」を押すまで、どこにも送られません。</p>
          </div>
        </div>
        <ul className="flex flex-wrap gap-2 text-xs text-sky-100">
          {['約 30 秒', '連絡先の入力なし', '無料'].map((t) => <li key={t} className="rounded-full border border-sky-300/40 px-3 py-1">{t}</li>)}
        </ul>
      </div>

      <div className="px-5 py-6 md:px-8 md:py-8 lg:grid lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start lg:gap-8">
        <div className="space-y-8">
          <fieldset>
            <Legend n={n++}>何をしたいですか</Legend>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {TILES.map((k) => {
                const on = a.kind === k.key, Icon = ICON[k.key], wide = k.key === 'unsure';
                return (
                  <label key={k.key} className={`relative flex cursor-pointer rounded-2xl border transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sky-300 ${wide ? 'col-span-full items-center gap-3 px-4 py-3' : 'min-h-[118px] flex-col gap-2 p-3.5 sm:p-4'} ${on ? 'border-sky-400 bg-sky-500/20' : 'border-white/15 bg-white/[0.04] hover:border-white/35 hover:bg-white/[0.07]'}`}>
                    <input type="radio" name="estimate-kind" value={k.key} className="sr-only" checked={on} onChange={() => setA({ ...startAnswers(k.key), links: a.links, data: a.data })} />
                    <Icon size={wide ? 20 : 26} strokeWidth={1.8} className={on ? 'text-sky-300' : 'text-slate-400'} aria-hidden="true" />
                    <span className={wide ? 'flex flex-wrap items-baseline gap-x-3' : 'mt-auto block'}>
                      <span className="block text-[15px] font-bold leading-snug text-white">{k.short}</span>
                      <span className="mt-0.5 block text-xs leading-snug text-slate-400">{k.sub}</span>
                    </span>
                    {on && <span className={`flex h-5 w-5 items-center justify-center rounded-full bg-sky-400 text-[#071224] ${wide ? 'ml-auto' : 'absolute right-3 top-3'}`}><Check size={14} strokeWidth={3} aria-hidden="true" /></span>}
                  </label>
                );
              })}
            </div>
          </fieldset>

          {size && (
            <fieldset>
              <Legend n={n++}>{size.label}</Legend>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={step} aria-label="1 つ減らす" disabled={a.size <= 1} onClick={() => setA({ ...a, size: Math.max(1, a.size - 1) })}><Minus size={20} aria-hidden="true" /></button>
                <output className="min-w-[7rem] text-center text-xl font-bold text-white" aria-live="polite">{a.size} {size.unit}</output>
                <button type="button" className={step} aria-label="1 つ増やす" disabled={a.size >= size.max} onClick={() => setA({ ...a, size: Math.min(size.max, a.size + 1) })}><Plus size={20} aria-hidden="true" /></button>
                <span className="text-xs text-slate-400">だいたいで大丈夫です</span>
              </div>
            </fieldset>
          )}

          {build && (
            <>
              <fieldset>
                <Legend n={n++}>連携する外部サービス（決済・予約・メール配信など）</Legend>
                {three('links', LINKS)}
              </fieldset>
              <fieldset>
                <Legend n={n++}>いまのデータの移行（顧客・商品・記事など）</Legend>
                {three('data', DATA)}
              </fieldset>
            </>
          )}

          {care && (
            <fieldset>
              <Legend n={n++}>公開したあとの保守・運用</Legend>
              <label className={`flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm leading-snug transition-colors ${a.care ? 'border-sky-400 bg-sky-500/20 text-white' : 'border-white/15 bg-white/[0.04] text-slate-300 hover:border-white/35'}`}>
                <input type="checkbox" className="h-5 w-5 flex-shrink-0 accent-sky-500" checked={a.care} onChange={ev => setA({ ...a, care: ev.target.checked })} />
                <span>
                  保守・運用を付ける（月額 {incl(DEV_PRICES.care.monthly)}〜・税込）
                  <span className="mt-0.5 block text-xs text-slate-400">{build ? '納品物には標準でお付けしています。ご不要であれば外せます。' : '公開後の更新・障害が起きたときの対応を、続けて引き受けます。'}</span>
                </span>
              </label>
            </fieldset>
          )}

          {/* スマホ：選んでいるあいだも、金額が見えるように（会社のトップでは、左下の「動きを止める」のボタンに重ならない高さに） */}
          <a href="#estimate-result" className={`sticky ${home ? 'bottom-[76px]' : 'bottom-3'} z-10 flex items-center justify-between gap-3 rounded-xl border border-sky-400/60 bg-[#0b1a33]/95 px-4 py-3 shadow-lg shadow-black/40 backdrop-blur lg:hidden`}>
            <span className="whitespace-nowrap text-xs text-slate-300">目安</span>
            {main !== null ? <span className="flex items-baseline gap-1 whitespace-nowrap text-lg font-bold text-white">{monthlyOnly && <span className="text-xs">月額</span>}<Money value={taxed(main)} className="" /><span className="text-[11px] font-normal text-slate-300">税込</span></span> : <span className="text-sm font-bold text-white">ご相談のうえで</span>}
            <span className="whitespace-nowrap text-xs font-bold text-sky-300">くわしく ↓</span>
          </a>
        </div>

        <aside id="estimate-result" className="mt-6 scroll-mt-24 rounded-2xl border border-sky-400/40 bg-[#081328] p-5 md:p-6 lg:sticky lg:top-24 lg:mt-0">
          <div aria-live="polite">
            <p className="text-sm font-bold text-sky-300">{e.title || 'ご相談'}の目安</p>
            {main !== null ? (
              <>
                <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-white">
                  {monthlyOnly && <span className="text-base font-bold">月額</span>}
                  <Money value={taxed(main)} className="text-[2.6rem] font-bold leading-none tracking-tight tabular-nums" />
                  <span className="whitespace-nowrap text-xs text-slate-300">（税込・目安）</span>
                </p>
                <p className="mt-1.5 text-xs text-slate-400">税別 {yen(main)}〜</p>
              </>
            ) : (
              <p className="mt-2 text-lg font-bold leading-relaxed text-white">金額は、内容を伺ってからお出しします。</p>
            )}
            {e.monthly !== null && !monthlyOnly && (
              <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-sm text-slate-200"><span>保守・運用：毎月</span><span className="text-lg font-bold text-white">{incl(e.monthly)}〜</span><span className="text-xs text-slate-400">税込（税別 {yen(e.monthly)}〜）</span></p>
            )}
          </div>

          {e.first && (
            <div className="mt-4 rounded-xl border border-emerald-400/30 bg-emerald-400/[0.08] p-3.5">
              <p className="mb-1 text-xs font-bold text-emerald-300">小さく始める道</p>
              <p className="text-sm leading-relaxed text-slate-200">{e.first.text}</p>
              {e.first.href && (
                <a href={home && e.first.href.startsWith('#') ? `/services${e.first.href}` : e.first.href} {...(e.first.href.startsWith('#') ? {} : { target: '_blank', rel: 'noopener noreferrer' })} className="mt-2 inline-block text-sm font-bold text-emerald-300 underline underline-offset-4">
                  {e.first.label} →
                </a>
              )}
            </div>
          )}

          <a href={home ? '/services#contact' : '#contact'} onClick={consult} className="mt-5 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-sky-400 px-5 text-center text-[15px] font-bold text-[#071224] transition-colors hover:bg-sky-300">
            {ESTIMATE_BUTTON}
            <ArrowRight size={18} aria-hidden="true" />
          </a>
          <p className="mt-2 text-center text-xs leading-relaxed text-slate-400">押すと、選んだ内容を{home ? 'お問い合わせフォームに入れて開きます' : '下のお問い合わせフォームに入れます'}。フォームを送信するまで、ご相談にはなりません。</p>

          <div className="mt-5 space-y-3 border-t border-white/10 pt-4 text-xs leading-relaxed text-slate-300">
            <ul className="space-y-0.5">{e.chosen.map(c => <li key={c}>{c}</li>)}</ul>
            {e.basis.length > 0 && <ul className="space-y-0.5 text-slate-400">{e.basis.map(b => <li key={b}>{b}</li>)}</ul>}
            {e.factors.length > 0 && (
              <div>
                <p className="font-bold text-slate-200">金額が上がる要素</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">{e.factors.map(f => <li key={f}>{f}</li>)}</ul>
              </div>
            )}
            {e.notes.length > 0 && <ul className="space-y-1 text-slate-400">{e.notes.map(note => <li key={note}>{note}</li>)}</ul>}
            <p className="text-slate-400">{ESTIMATE_NOTE}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
