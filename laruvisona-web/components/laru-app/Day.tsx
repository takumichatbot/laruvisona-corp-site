'use client';

import { useEffect, useRef, useState } from 'react';
import Phone from './Phone';
import Screen, { SCREENS, boxStyle, type ScreenName } from './Screen';
import { service, type AppServiceKey } from '@/lib/laru-app';
import { COMPANY_PHONE } from '@/lib/company-contact';

/*
  「ある日の、さくら住まい工房。」：1 日の流れで、4 つのサービスの使いどころを見せる。
  パソコンでは、右のスマートフォンが付いてきて、読んでいる所に合わせて画面が替わる。スマホでは、文のすぐ下に 1 台ずつ置く。
  画面は本物のアプリの写し。印（囲み）は、文で触れている所
*/
type Step = { key: AppServiceKey; time: string; day?: string; title: string[]; body: string[]; shots: Array<{ name: ScreenName; mark?: string; alt: string }>; clock: string; extra?: { text: string; label: string; href: string } };
const STEPS: Step[] = [
  {
    key: 'call', time: '14:16', clock: '14:20', title: ['足場の上。', '電話には、', 'AI が出ました。'],
    body: ['ご用件・お名前・折り返し先をうかがって、受付票にして届けます。AI のまとめを読んで、そのまま折り返すだけ。番号を書き写す手間もありません。'],
    shots: [{ name: 'reception', mark: 'call', alt: '電話の受付票の画面。ご用件「外壁の塗り替えの見積もり」、お名前、折り返し先、ご希望の日時、AI のまとめと、電話をかけるボタンがある' }],
    extra: { text: '実際の AI 受付を、電話で体験できます。', label: `${COMPANY_PHONE.display} にかける`, href: COMPANY_PHONE.href },
  },
  {
    key: 'chat', time: '14:29', clock: '14:41', title: ['サイトの質問には、', 'もう AI が', '答えています。'],
    body: ['「担当の方と直接お話しできますか？」。AI で終わらない相談は、担当者に引き継がれます。会話を読んで「自分が受け持つ」を押せば、そのまま返信できます。'],
    shots: [{ name: 'conversation', mark: 'take', alt: 'チャットの会話の画面。お客さまと AI のやり取りの上に、「自分が受け持つ」のボタンがある' }],
  },
  {
    key: 'hp', time: '18:40', clock: '18:40', title: ['今日の現場の', '写真を、', 'ホームページに。'],
    body: ['写真を選ぶ。言葉を整える。見た目を確かめて、公開する。パソコンを開かずに、スマートフォンだけで終わります。'],
    shots: [{ name: 'hp-edit', mark: 'photo', alt: 'ホームページの編集の画面。大きく出すことば・店名とひとこと・写真を直せる' }, { name: 'hp-preview', alt: 'ホームページのプレビューの画面。直した言葉と写真が、公開される形で見える' }],
  },
  {
    key: 'seo', time: '8:05', day: '翌朝', clock: '8:05', title: ['記事の下書きが、', 'できていました。'],
    body: ['決めた曜日と時刻に、AI がキーワードから記事を書きます。読んで、直して、公開。検索の順位も、アプリの中で見られます。'],
    shots: [{ name: 'article', mark: 'publish', alt: 'SEO の記事の画面。AI が書いた下書きと、「この記事を公開する」のボタンがある' }],
  },
];

function Shots({ step, on, phase }: { step: Step; on: boolean; phase: number }) {
  return (
    <>
      {step.shots.map((s, i) => {
        const show = on && Math.min(phase, step.shots.length - 1) === i;
        const box = s.mark ? SCREENS[s.name]?.mark?.[s.mark] : undefined;
        return <Screen key={s.name} name={s.name} alt={show ? s.alt : ''} on={show}>{box ? <span className="la-ringmark" data-on={show ? 1 : 0} style={boxStyle(box)} aria-hidden="true" /> : null}</Screen>;
      })}
    </>
  );
}

export default function Day() {
  const [at, setAt] = useState(0);
  const [phase, setPhase] = useState(0);
  const items = useRef<Array<HTMLLIElement | null>>([]);
  useEffect(() => {
    const seen = new IntersectionObserver((list) => {
      for (const e of list) if (e.isIntersecting) { setAt(Number((e.target as HTMLElement).dataset.i)); setPhase(0); }
    }, { rootMargin: '-46% 0px -46% 0px' });
    items.current.forEach((el) => el && seen.observe(el));
    return () => seen.disconnect();
  }, []);
  // 画面が 2 枚ある所（編集 → プレビュー）：開いてしばらくしたら、1 回だけ次へ
  useEffect(() => {
    if (STEPS[at].shots.length < 2) return;
    const timer = setTimeout(() => setPhase(1), 2600);
    return () => clearTimeout(timer);
  }, [at]);

  const now = STEPS[at], sv = service(now.key);
  return (
    <div className="la-day-grid">
      <ol className="la-steps">
        {STEPS.map((s, i) => {
          const v = service(s.key);
          return (
            <li key={s.key} ref={(el) => { items.current[i] = el; }} data-i={i} className="la-step" data-on={i === at ? 1 : 0} style={{ '--c': v.color, '--s': v.soft } as React.CSSProperties}>
              <div className="la-step-text">
                <p className="la-time">{s.day ? <small>{s.day}</small> : null}<time>{s.time}</time></p>
                <h3>{s.title.map((x) => <span key={x} className="la-nb">{x}</span>)}</h3>
                {s.body.map((b) => <p key={b} className="la-step-body">{b}</p>)}
                {s.extra ? <p className="la-step-extra"><span>{s.extra.text}</span><a href={s.extra.href}>{s.extra.label}</a></p> : null}
                <p className="la-step-svc"><b>{v.product}</b><span>{v.tagline}</span><a href={v.more} target="_blank" rel="noopener noreferrer">{v.product} をくわしく<span className="la-sr">（新しいタブで開きます）</span></a></p>
              </div>
              <div className="la-step-phone">
                <div className="la-stand"><Phone time={s.clock}>{s.shots.map((x, k) => (k === s.shots.length - 1 && s.shots.length > 1 ? null : <Screen key={x.name} name={x.name} alt={x.alt}>{x.mark && SCREENS[x.name]?.mark?.[x.mark] ? <span className="la-ringmark" data-on="1" style={boxStyle(SCREENS[x.name].mark![x.mark])} aria-hidden="true" /> : null}</Screen>))}</Phone></div>
                {s.shots.length > 1 ? <div className="la-stand la-stand-2"><Phone time={s.clock}><Screen name={s.shots[1].name} alt={s.shots[1].alt} /></Phone></div> : null}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="la-follow" aria-hidden="true">
        <div className="la-follow-in" style={{ '--c': sv.color, '--s': sv.soft, '--ring': `url(/laru-app/ring-${sv.key}.webp)` } as React.CSSProperties}>
          <span className="la-aura" /><span className="la-ring la-ring-back" />
          <Phone time={now.clock}>{STEPS.map((s, i) => <Shots key={s.key} step={s} on={i === at} phase={i === at ? phase : 0} />)}</Phone>
          <span className="la-ring la-ring-front" />
        </div>
      </div>
    </div>
  );
}
