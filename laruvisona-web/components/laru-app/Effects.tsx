'use client';

import { useEffect, useState } from 'react';
import { LARU_APP } from '@/lib/laru-app';

/** 読み進めた所から、そっと出す（.la-rv）。動きを減らす設定の人・JS が動かない所では、はじめから見えている */
export function Reveal() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.la');
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const all = Array.from(root.querySelectorAll<HTMLElement>('.la-rv'));
    const seen = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { e.target.classList.add('is-in'); seen.unobserve(e.target); } }, { rootMargin: '0px 0px -12% 0px', threshold: 0.08 });
    for (const el of all) { if (el.getBoundingClientRect().top < window.innerHeight * 0.9) el.classList.add('is-in'); else seen.observe(el); }
    root.dataset.js = '1';
    return () => seen.disconnect();
  }, []);
  return null;
}

/** 上の帯（パソコン・タブレット）：下へ読んでいるあいだは出さず、上へ戻ろうとしたときに出す */
export function BackHead({ children }: { children: React.ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let last = window.scrollY, ask = 0;
    const look = () => {
      ask = 0;
      const y = window.scrollY, line = (document.querySelector('.la-hero') as HTMLElement | null)?.offsetHeight ?? 800;
      if (y < line * 0.9) setOn(false); else if (y < last - 6) setOn(true); else if (y > last + 6) setOn(false);
      last = y;
    };
    const onScroll = () => { if (!ask) ask = requestAnimationFrame(look); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(ask); };
  }, []);
  return <div className="la-back" data-on={on ? 1 : 0} inert={!on}>{children}</div>;
}

/** スマホの下に出す入口（いちばん上の場面を過ぎてから、最後の入口が見えるまで）。端末に合ったストアへ。右下のチャットの窓の場所はあける */
export function StickyCta({ icon }: { icon: string }) {
  const [on, setOn] = useState(false);
  const [to, setTo] = useState<{ href: string; label: string }>({ href: '#get', label: 'アプリを入手' });
  useEffect(() => {
    const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua), android = /Android/.test(ua);
    const store = ios ? LARU_APP.ios : android ? LARU_APP.android : null;
    const hero = document.querySelector('.la-hero'), get = document.getElementById('get'), sample = document.querySelector('.la-try-phone');
    if (!hero || !get) return;
    let past = false, end = false, busy = false;   // busy：さわれる見本を使っているあいだは、しまう（下の列に重なるため）
    const seen = new IntersectionObserver((list) => {
      for (const e of list) { if (e.target === hero) past = !e.isIntersecting; else if (e.target === sample) busy = e.isIntersecting; else end = e.isIntersecting; }
      if (store?.released) setTo({ href: store.url, label: ios ? 'App Store で入手' : 'Google Play で入手' });
      setOn(past && !end && !busy);
    }, { rootMargin: '0px 0px -8% 0px' });
    seen.observe(hero); seen.observe(get); if (sample) seen.observe(sample);
    return () => seen.disconnect();
  }, []);
  return (
    <a className="la-sticky" data-on={on ? 1 : 0} href={to.href} tabIndex={on ? 0 : -1} aria-hidden={!on}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={icon} alt="" width={36} height={36} /><span><b>LARU</b><small>アプリは無料</small></span><i>{to.label}</i>
    </a>
  );
}
