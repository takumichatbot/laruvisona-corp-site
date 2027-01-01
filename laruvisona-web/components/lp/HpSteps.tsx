'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Arrow } from './Arrow';

/** 作り方の 3 つの段（会社のトップの「製品のタブ」と同じ組み方）。絵は、制作スタジオの実際の画面 */
const STEPS = [
  { id: 'tell', name: 'お店のことを入れる', word: '話す。', text: '店名と業種、サイトで叶えたいことを入れるところから始めます。', pc: '/lp/make-1-pc.webp', sp: '/lp/make-1-sp.webp', alt: 'お店のことを入れる画面' },
  { id: 'look', name: '見せ方を選ぶ', word: '選ぶ。', text: '写真や文章は、完成イメージを見ながら編集できます。HTMLやCSSの知識は必要ありません。', pc: '/lp/make-2-pc.webp', sp: '/lp/make-2-sp.webp', alt: '見せ方を選ぶ画面' },
  { id: 'open', name: '整えて、公開する', word: '整える。', text: '変更を取り消したり、残した案と見比べたりしながら整えて、そのまま保存・公開できます。', pc: '/lp/make-3-pc.webp', sp: '/lp/make-3-sp.webp', alt: '整えて公開する画面' },
] as const;

export default function HpSteps({ studio }: { studio: string }) {
  const [at, setAt] = useState(0), tabs = useRef<(HTMLButtonElement | null)[]>([]), s = STEPS[at];
  return (
    <>
      <div className="lv-product-tabs hv-steps" role="tablist" aria-label="作り方">
        {STEPS.map((x, i) => (
          <button
            key={x.id} ref={(e) => { tabs.current[i] = e; }} type="button" role="tab" id={`hv-tab-${x.id}`} aria-controls="hv-step" aria-selected={i === at} tabIndex={i === at ? 0 : -1}
            onClick={() => setAt(i)}
            onKeyDown={(e) => {
              const to = e.key === 'ArrowRight' ? (i + 1) % STEPS.length : e.key === 'ArrowLeft' ? (i + STEPS.length - 1) % STEPS.length : e.key === 'Home' ? 0 : e.key === 'End' ? STEPS.length - 1 : -1;
              if (to < 0) return;
              e.preventDefault();
              setAt(to);
              tabs.current[to]?.focus();
            }}
          >
            <span className="lv-tab-number">0{i + 1}</span>
            <strong>{x.name}</strong>
            <span className="lv-tab-plus" aria-hidden="true">{i === at ? '−' : '+'}</span>
          </button>
        ))}
      </div>
      <div className="lv-product-panel hv-step" role="tabpanel" id="hv-step" aria-labelledby={`hv-tab-${s.id}`} tabIndex={0}>
        <div className="lv-product-art lv-hp-art">
          <span className="lv-art-word" aria-hidden="true">{s.word}</span>
          <div className="lv-browser"><Image key={s.pc} src={s.pc} alt={`${s.alt}（パソコン）`} width={1600} height={1000} sizes="(max-width: 760px) 66vw, 46vw" /></div>
          <div className="lv-phone"><Image key={s.sp} src={s.sp} alt={`${s.alt}（スマホ）`} width={624} height={1200} sizes="(max-width: 760px) 27vw, 11vw" /></div>
          <span className="lv-art-note">実際の制作画面</span>
        </div>
        <div className="lv-product-copy">
          <h3>{s.name}</h3>
          <p>{s.text}</p>
          <Link className="lv-text-link" href={studio}>作りはじめる<Arrow /></Link>
        </div>
      </div>
    </>
  );
}
