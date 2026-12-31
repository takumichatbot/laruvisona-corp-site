'use client';
/*
  はじめての人への案内（ダッシュボード）。
  2026-12-27 の直し：
  ・画面に無い所（スマホで閉じている道しるべ・担当者には出さないボタン）は、はじめから数に入れない（1 / 4 の次が 4 / 4 になっていた）
  ・枠は、画面が動くたびに測り直す（あとから届いた中身で下へずれて、別の所を指していた）
  ・説明は、いつも画面の中に出す（下のほうの項目で、説明が画面の外へ出て、暗いまま進めなくなっていた）
*/
import { useEffect, useState } from 'react';

interface Step {
  target: string;
  title: string;
  body: string;
  placement: 'top' | 'bottom';
}

const STEPS: Step[] = [
  {
    target: '[data-tour="sites"]',
    title: 'あなたのサイト',
    body: 'いまの様子が出ます。編集・公開・URL のコピーは、ここからです。公開までにすることも、この下に出ます。',
    placement: 'bottom',
  },
  {
    target: '[data-tour="new-site"]',
    title: '新しいサイトを作る',
    body: 'いくつかの質問に答えると、下書きができます。見ながら直して、公開できます。',
    placement: 'bottom',
  },
  {
    target: '[data-tour="contacts"]',
    title: '問い合わせ',
    body: 'サイトに届いた連絡を、ここで読んで返します。まだ読んでいない数が、赤い印で出ます。',
    placement: 'bottom',
  },
  {
    target: '[data-tour="search-console"]',
    title: 'Google 検索での見つかり方',
    body: 'Google とつなぐと、検索に出た回数や、よく検索された言葉が、ここに出ます。',
    placement: 'top',
  },
];

const STORAGE_KEY = 'laruhp_tour_done';
const POP_W = 280, POP_H = 170, MARGIN = 12, EDGE = 8;
type Box = { left: number; top: number; width: number; height: number };

/** いま画面にある（幅があって、横にはみ出していない）所だけ */
function visible(target: string): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(target);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth ? el : null;
}

/** hidden：プランを選ぶ窓などが開いているあいだは、上に重ねない（閉じたら、続きから出す） */
export default function OnboardingTour({ hidden = false }: { hidden?: boolean }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const step = steps[at] ?? null;

  useEffect(() => {
    let done = true;
    try { done = !!localStorage.getItem(STORAGE_KEY); } catch { /* 控えを使えない：毎回は出さない */ }
    if (done) return;
    const t = setTimeout(() => setSteps(STEPS.filter((s) => visible(s.target))), 800);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!step) return;
    visible(step.target)?.scrollIntoView({ block: 'center' });
    const measure = () => {
      const el = visible(step.target);
      if (!el) return;
      const r = el.getBoundingClientRect();
      setBox((b) => (b && b.left === r.left && b.top === r.top && b.width === r.width && b.height === r.height ? b : { left: r.left, top: r.top, width: r.width, height: r.height }));
    };
    const frame = requestAnimationFrame(measure);
    const sized = new ResizeObserver(measure);
    sized.observe(document.body);
    window.addEventListener('scroll', measure, { capture: true, passive: true });
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame); sized.disconnect();
      window.removeEventListener('scroll', measure, { capture: true }); window.removeEventListener('resize', measure);
    };
  }, [step]);

  const finish = () => {
    try { localStorage.setItem(STORAGE_KEY, new Date().toISOString()); } catch { /* 控えられない：この画面の間だけ閉じる */ }
    setSteps([]);
  };
  const next = () => { if (at >= steps.length - 1) finish(); else setAt(at + 1); };

  if (!step || !box || hidden) return null;

  const below = box.top + box.height + MARGIN, above = box.top - POP_H - MARGIN;
  const room = window.innerHeight - POP_H - EDGE;
  const wanted = step.placement === 'top' ? (above >= EDGE ? above : below) : (below <= room ? below : above);
  const top = Math.max(EDGE, Math.min(wanted, room));
  const left = Math.max(EDGE, Math.min(box.left + box.width / 2 - POP_W / 2, window.innerWidth - POP_W - EDGE));

  return (
    <>
      {/* Highlight overlay */}
      <div className="fixed inset-0 z-[90] pointer-events-none" aria-hidden="true">
        <svg width="100%" height="100%" className="absolute inset-0">
          <defs>
            <mask id="spotlight">
              <rect width="100%" height="100%" fill="white"/>
              <rect
                x={box.left - 4}
                y={box.top - 4}
                width={box.width + 8}
                height={box.height + 8}
                rx="8"
                fill="black"
              />
            </mask>
          </defs>
          <rect width="100%" height="100%" fill="rgba(0,0,0,0.55)" mask="url(#spotlight)"/>
        </svg>
      </div>

      {/* Popover */}
      <div
        role="dialog"
        aria-label={`使い方の案内（${at + 1} / ${steps.length}）`}
        data-testid="onboarding-tour"
        className="fixed z-[91] w-[280px] bg-white rounded-2xl shadow-2xl p-4 border border-gray-200"
        style={{ top, left }}
        onKeyDown={(e) => { if (e.key === 'Escape') finish(); }}
      >
        {/* Step indicator */}
        <div className="flex items-center justify-between mb-2">
          <div className="flex gap-1">
            {steps.map((s, i) => (
              <div
                key={s.target}
                className={`h-1 rounded-full transition-all ${i === at ? 'w-4 bg-sky-500' : 'w-1.5 bg-gray-200'}`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={finish}
            className="text-gray-500 hover:text-gray-700 text-xs transition-colors"
          >
            スキップ
          </button>
        </div>

        <h4 className="font-bold text-gray-900 text-sm mb-1">{step.title}</h4>
        <p className="text-xs text-gray-600 leading-relaxed mb-4">{step.body}</p>

        <div className="flex justify-between items-center">
          <span className="text-[11px] text-gray-500">{at + 1} / {steps.length}</span>
          <button
            type="button"
            onClick={next}
            className="bg-sky-700 text-white text-xs font-bold px-4 py-1.5 rounded-lg hover:bg-sky-600 transition-colors"
          >
            {at === steps.length - 1 ? '完了' : '次へ'}
          </button>
        </div>
      </div>
    </>
  );
}
