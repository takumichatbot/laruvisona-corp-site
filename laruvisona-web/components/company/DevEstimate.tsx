'use client';

import { useState } from 'react';
import { yen } from '@/lib/dev-prices';
import {
  DATA, ESTIMATE_BUTTON, ESTIMATE_EVENT, ESTIMATE_NOTE, KINDS, LINKS, SIZES,
  asksCare, estimate, inquiryText, isBuild, keepEstimate, startAnswers,
  type Answers, type Level,
} from '@/lib/dev-estimate';
import { DEV_PRICES } from '@/lib/dev-prices';

/*
  見積もりの試算（/services の「お手伝いできること」の下）。2026-12-23
  ・金額は、このページの料金（lib/dev-prices.ts）だけから出す。計算は lib/dev-estimate.ts
  ・連絡先は聞かない。選んだ内容は、どこにも送らない（通信をしない。計測の合図も出さない）
  ・スマホでは、選んでいるあいだも目安が見えるように、下に小さな帯を出す
  ・相談のボタンは、選んだ内容を同じページの問い合わせ欄（EstimateCarry）へ渡して、そこへ移る
  ・home：会社のトップに置くとき（2026-12-28 に戻した）。問い合わせ欄は /services にあるので、選んだ内容を持って、そちらへ移る
*/
const EMPTY: Answers = { kind: null, size: 1, links: 0, data: 0, care: true };
const card = (on: boolean) => `flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm leading-snug transition-colors ${on ? 'border-blue-400 bg-blue-500/10 text-white' : 'border-white/10 bg-[#0b1220] text-slate-200 hover:border-white/25'}`;
const chip = (on: boolean) => `flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-xl border px-3 py-2 text-sm transition-colors ${on ? 'border-blue-400 bg-blue-500/10 font-bold text-white' : 'border-white/10 bg-[#0b1220] text-slate-200 hover:border-white/25'}`;
const step = 'flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-[#0b1220] text-lg font-bold text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-35';

function Legend({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <legend className="mb-3 flex items-baseline gap-2.5 text-sm font-bold text-white">
      <span className="font-en text-xs tracking-widest text-blue-400">{String(n).padStart(2, '0')}</span>
      <span>{children}</span>
    </legend>
  );
}

export default function DevEstimate({ home = false }: { home?: boolean }) {
  const [a, setA] = useState<Answers>(EMPTY);
  const e = estimate(a);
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

  // スマホの帯に出す 1 行
  const short = !e ? '' : e.amount !== null ? `${yen(e.amount)}〜` : a.kind === 'care' && e.monthly !== null ? `月額 ${yen(e.monthly)}〜` : 'ご相談のうえで';

  return (
    <div className="rounded-2xl border border-blue-500/25 bg-gradient-to-br from-blue-900/20 to-[#0f172a] p-6 md:p-8">
      <h3 className="text-xl font-bold md:text-2xl">うちの場合、いくら？</h3>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">
        いくつか選ぶと、{home ? 'その場で' : '上の料金から'}目安を出します。連絡先の入力は要りません。選んだ内容は、「この内容で相談する」を押すまで、どこにも送られません。
      </p>

      <div className="mt-7 lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start lg:gap-8">
        <div className="space-y-8">
          <fieldset>
            <Legend n={n++}>何をしたいですか</Legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {KINDS.map(k => (
                <label key={k.key} className={card(a.kind === k.key)}>
                  <input
                    type="radio" name="estimate-kind" className="h-4 w-4 flex-shrink-0 accent-blue-500"
                    checked={a.kind === k.key}
                    onChange={() => setA({ ...startAnswers(k.key), links: a.links, data: a.data })}
                  />
                  <span>{k.ask}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {size && (
            <fieldset>
              <Legend n={n++}>{size.label}</Legend>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={step} aria-label="1 つ減らす" disabled={a.size <= 1} onClick={() => setA({ ...a, size: Math.max(1, a.size - 1) })}>−</button>
                <output className="min-w-[6.5rem] text-center text-lg font-bold text-white" aria-live="polite">{a.size} {size.unit}</output>
                <button type="button" className={step} aria-label="1 つ増やす" disabled={a.size >= size.max} onClick={() => setA({ ...a, size: Math.min(size.max, a.size + 1) })}>＋</button>
                <span className="text-xs text-slate-500">だいたいで大丈夫です</span>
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
              <label className={card(a.care)}>
                <input type="checkbox" className="h-4 w-4 flex-shrink-0 accent-blue-500" checked={a.care} onChange={ev => setA({ ...a, care: ev.target.checked })} />
                <span>
                  保守・運用を付ける（月額 {yen(DEV_PRICES.care.monthly)}〜）
                  <span className="mt-0.5 block text-xs text-slate-400">{build ? '納品物には標準でお付けしています。ご不要であれば外せます。' : '公開後の更新・障害が起きたときの対応を、続けてお受けします。'}</span>
                </span>
              </label>
            </fieldset>
          )}

          {/* スマホ：選んでいるあいだも、目安が見えるように（会社のトップでは、左下の「動きを止める」のボタンに重ならない高さに） */}
          {e && (
            <a href="#estimate-result" className={`sticky ${home ? 'bottom-[76px]' : 'bottom-3'} z-10 flex items-center justify-between gap-3 rounded-xl border border-blue-400/40 bg-[#0b1220]/95 px-4 py-3 shadow-lg shadow-black/40 backdrop-blur lg:hidden`}>
              <span className="text-xs text-slate-400">目安（税別）</span>
              <span className="text-base font-bold text-white">{short}</span>
              <span className="text-xs font-bold text-blue-300">内訳 ↓</span>
            </a>
          )}
        </div>

        <aside id="estimate-result" aria-live="polite" className="mt-6 scroll-mt-24 rounded-2xl border border-white/10 bg-[#0b1220] p-5 md:p-6 lg:sticky lg:top-24 lg:mt-0">
          <p className="mb-3 text-xs font-bold tracking-[0.2em] text-blue-400">目安</p>
          {!e ? (
            <p className="text-sm leading-relaxed text-slate-400">「何をしたいですか」を選ぶと、ここに目安が出ます。</p>
          ) : (
            <>
              <ul className="space-y-0.5 text-xs leading-relaxed text-slate-300">
                {e.chosen.map(c => <li key={c}>{c}</li>)}
              </ul>

              {e.first && (
                <div className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.06] p-3.5">
                  <p className="mb-1 text-[11px] font-bold text-emerald-300">小さく始める道</p>
                  <p className="text-sm leading-relaxed text-slate-200">{e.first.text}</p>
                  {e.first.href && (
                    <a href={home && e.first.href.startsWith('#') ? `/services${e.first.href}` : e.first.href} {...(e.first.href.startsWith('#') ? {} : { target: '_blank', rel: 'noopener noreferrer' })} className="mt-2 inline-block text-sm font-bold text-emerald-300 underline underline-offset-4">
                      {e.first.label} →
                    </a>
                  )}
                </div>
              )}

              <div className="mt-5">
                {e.amount !== null ? (
                  <p className="flex flex-wrap items-baseline gap-x-2 text-white"><span className="text-3xl font-bold">{yen(e.amount)}〜</span><span className="whitespace-nowrap text-xs text-slate-400">（税別・目安）</span></p>
                ) : a.kind === 'care' && e.monthly !== null ? (
                  <p className="flex flex-wrap items-baseline gap-x-2 text-white"><span className="text-sm font-bold">月額</span><span className="text-3xl font-bold">{yen(e.monthly)}〜</span><span className="whitespace-nowrap text-xs text-slate-400">（税別・目安）</span></p>
                ) : (
                  <p className="text-base font-bold text-white">金額は、内容を伺ってからお出しします。</p>
                )}
                {e.basis.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs leading-relaxed text-slate-400">
                    {e.basis.map(b => <li key={b}>{b}</li>)}
                  </ul>
                )}
              </div>

              {e.monthly !== null && a.kind !== 'care' && (
                <div className="mt-4 border-t border-white/10 pt-4">
                  <p className="text-xs text-slate-400">保守・運用（一度の費用とは別に、毎月）</p>
                  <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-white"><span className="text-sm font-bold">月額</span><span className="text-xl font-bold">{yen(e.monthly)}〜</span><span className="whitespace-nowrap text-xs text-slate-400">（税別・目安）</span></p>
                </div>
              )}

              {a.kind !== 'unsure' && (
                <div className="mt-4 border-t border-white/10 pt-4">
                  <p className="text-xs font-bold text-slate-300">金額が上がる要素</p>
                  {e.factors.length > 0 ? (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-slate-300">
                      {e.factors.map(f => <li key={f}>{f}</li>)}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">いまの選び方では、ありません。</p>
                  )}
                </div>
              )}

              {e.notes.length > 0 && (
                <ul className="mt-4 space-y-1 border-t border-white/10 pt-4 text-xs leading-relaxed text-slate-400">
                  {e.notes.map(note => <li key={note}>{note}</li>)}
                </ul>
              )}

              <p className="mt-4 border-t border-white/10 pt-4 text-xs leading-relaxed text-slate-400">{ESTIMATE_NOTE}</p>
              <a href={home ? '/services#contact' : '#contact'} onClick={consult} className="mt-4 block w-full rounded-xl bg-white px-6 py-3.5 text-center text-sm font-bold text-black transition-all hover:bg-blue-50">
                {ESTIMATE_BUTTON}
              </a>
              <p className="mt-2 text-center text-[11px] leading-relaxed text-slate-500">押すと、選んだ内容を{home ? 'お問い合わせフォームに入れて開きます' : '下のお問い合わせフォームに入れます'}。フォームを送信するまで、ご相談にはなりません。</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
