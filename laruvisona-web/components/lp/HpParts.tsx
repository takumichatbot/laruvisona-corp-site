'use client';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { MotionProvider, useMotion } from '@/components/company/motion';

const ClosingWater = dynamic(() => import('@/components/immersive/WaterScene'), { ssr: false });
/** ページの入れもの。動きの止め方・見出しの出方・最後の段の水（粒が集まって LARU のマークになる）は、会社のトップと同じ */
function Shell({ children }: { children: React.ReactNode }) {
  const { paused, still } = useMotion(), root = useRef<HTMLDivElement>(null), [near, setNear] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const reveal = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) e.target.setAttribute('data-entered', 'true'); }, { threshold: 0.08 });
    el.querySelectorAll('.lv-section-heading').forEach((e) => reveal.observe(e));
    // 最後の段の水は、近くまで来てから用意する（先に読まない）
    const end = document.getElementById('lv-contact'), wait = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); wait.disconnect(); } }, { rootMargin: '900px' });
    if (end) wait.observe(end);
    return () => { reveal.disconnect(); wait.disconnect(); };
  }, []);
  return (
    <div ref={root} className="lv-experience lhp-landing" data-paused={paused ? 'true' : 'false'}>
      {near && <ClosingWater paused={paused} reduced={still} />}
      {children}
    </div>
  );
}
export default function HpShell({ children }: { children: React.ReactNode }) {
  return <MotionProvider><Shell>{children}</Shell></MotionProvider>;
}
