'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Icon from './Icon';
import Phone from './Phone';
import { createWater, type WaterState } from './water';

/*
  いちばん上の場面：電話・チャット・HP・SEO の 4 つのしずくが、1 つずつスマートフォンに届く。
  届くと、本物のアプリと同じ文の知らせが出て、しずくは、まわりの水の輪に溶ける。4 つそろうと、アプリのホームが開く。
  ・開いた直後は、4 つの知らせが並んだ形（JS が動く前も同じ）。そこから輪がほどけて 4 つのしずくになり、1 つずつ届き直す
  ・動きを減らす設定の人・WebGL の無い端末・止めた人にも、同じ中身（4 つの知らせ）が見える
  ・画面の外にあるとき・別のタブにいるときは、描かない。重い端末では、細かさを下げる
*/
type Service = { key: string; label: string; product: string; tint: [number, number, number]; color: string; icon: ReactNode; notice: { title: string; body: string[] } };

/** 知らせの文は、アプリが端末に出すもの（lib/laru-auth/activity-push.ts・app/api/contact/route.ts）と同じ */
const SERVICES: Service[] = [
  { key: 'call', label: '電話', product: 'LARU CALL', tint: [0.24, 0.86, 0.72], color: '#2DD4BF', icon: <Icon name="call" />, notice: { title: 'LARU CALL', body: ['電話の受付が 1 件あります。'] } },
  { key: 'chat', label: 'チャット', product: 'LARUbot', tint: [0.36, 0.58, 1], color: '#60A5FA', icon: <Icon name="chat" />, notice: { title: 'LARUbot', body: ['チャットで、担当者を待っている', 'お客さまがいます。'] } },
  { key: 'hp', label: 'HP', product: 'LARU HP', tint: [0.3, 0.8, 1], color: '#38BDF8', icon: <Icon name="hp" />, notice: { title: 'さくら住まい工房にお問い合わせ', body: ['新しい受付内容をアプリで', '確認してください。'] } },
  { key: 'seo', label: 'SEO', product: 'LARU SEO', tint: [0.68, 0.52, 1], color: '#A78BFA', icon: <Icon name="seo" />, notice: { title: 'LARU SEO', body: ['記事ができました。'] } },
];

const LOOP = 18.5, ARRIVE = [1.5, 3.2, 4.9, 6.6], FALL = 1.15, OPEN = 9.6, RELEASE = 16.4;
/** 輪の、しずくが溶ける所（角度。0＝右・-90°＝手前のまん中） */
const LAND = [-Math.PI + 0.22, -0.22, -0.78, -Math.PI + 0.78];
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const TILT = -1.26;

type Layout = { w: number; h: number; cx: number; cy: number; hw: number; hh: number; corner: number; small: boolean; station: Array<[number, number]>; r: number; ringY: number; ringR: number; ringT: number };

export default function Hero({ children, icon }: { children: ReactNode; icon: string }) {
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const phone = useRef<HTMLDivElement>(null);
  const marks = useRef<Array<HTMLDivElement | null>>([]);
  const labels = useRef<Array<HTMLDivElement | null>>([]);
  /** 0〜4：届いた知らせの数。5：アプリのホーム */
  const [step, setStep] = useState(4);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const wake = useRef<() => void>(() => {});

  useEffect(() => { pausedRef.current = paused; wake.current(); }, [paused]);

  useEffect(() => {
    const run = (): (() => void) | undefined => {
      const host = root.current, cv = canvas.current, ph = phone.current;
      if (!host || !cv || !ph) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)');
      let off = false;                                                    // 水を描けない（写しの輪とガラス玉で見せる）
      const water = createWater(cv, SERVICES.map((s) => s.tint), () => { off = true; host.dataset.water = 'off'; });
      host.dataset.water = water ? 'on' : 'off';
      let L: Layout | null = null, raf = 0, last = 0, t = RELEASE - 0.6, shown = 4, first = true, visible = true, ratio = 1, slow = 0, frames = 0, spent = 0;
      off = !water;
      let tx = 0, ty = 0, mx = 0, my = 0;

      const measure = () => {
        const a = host.getBoundingClientRect(), b = ph.getBoundingClientRect();
        const small = a.width < 820, hw = b.width / 2, hh = b.height / 2;
        const cx = b.left - a.left + hw, cy = b.top - a.top + hh;
        const room = Math.min(cx, a.width - cx);                        // 横の余り（スマホで、しずくが切れないように）
        const r = small ? Math.min(27, Math.max(18, (room - hw) * 0.36)) : Math.min(46, hw * 0.29);
        const out = Math.min(hw + (small ? r + 9 : hw * 0.62), room - r - 4);
        L = {
          w: a.width, h: a.height, cx, cy, hw, hh, corner: b.width * 0.155, small, r,
          station: [[-out, hh * 0.42], [out, hh * 0.3], [out * (small ? 1 : 0.94), -hh * 0.16], [-out * (small ? 1 : 0.94), -hh * 0.06]],
          ringY: -hh * 0.6, ringR: Math.min(hw * 1.62, room - 14), ringT: small ? 8.5 : 12.5,
        };
        ratio = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.6) * (slow === 0 ? 1 : slow === 1 ? 0.72 : 0.5);
        water?.resize(a.width, a.height, ratio);
        host.style.setProperty('--r', `${r.toFixed(1)}px`);
        labels.current.forEach((el, i) => { if (el && L) el.style.transform = `translate(${cx + L.station[i][0]}px, ${cy - L.station[i][1]}px)`; });
      };

      /** t 秒の時の、しずくと輪 */
      const pose = (at: number, time: number): WaterState | null => {
        if (!L) return null;
        const { station, r, ringR, ringT } = L;
        // アプリが開いたら、輪は足もとへ下りる（画面の文字に重ねない）
        const sink = easeOut(clamp((at - OPEN) / 1.5)) * (1 - easeOut(clamp((at - RELEASE) / 1.2)));
        const ringY = L.ringY - sink * L.hh * 0.39;
        const back = clamp((at - RELEASE) / 1.5);                      // 輪がほどけて、しずくに戻る
        const drops: WaterState['drops'] = [], melt: WaterState['melt'] = [];
        for (let i = 0; i < 4; i++) {
          const bob = Math.sin(time * 0.9 + i * 1.7) * 5, sway = Math.cos(time * 0.7 + i * 2.1) * 4;
          const from: [number, number, number] = [station[i][0] + sway + mx * (10 + i * 2), station[i][1] + bob - my * (8 + i * 2), 30];
          const land = LAND[i], to: [number, number, number] = [ringR * Math.cos(land), ringY + Math.cos(TILT) * ringR * Math.sin(land), Math.sin(TILT) * ringR * Math.sin(land)];
          const k = clamp((at - ARRIVE[i]) / FALL);
          const after = at - ARRIVE[i] - FALL;
          if (back > 0) {
            const e = easeOut(clamp((back - i * 0.06) / 0.8));
            drops.push([to[0] + (from[0] - to[0]) * e, to[1] + (from[1] - to[1]) * e, to[2] + (from[2] - to[2]) * e, r * clamp(e * 1.6)]);
          } else if (after < 0) {
            const e = k * k * k * 0.6 + k * k * 0.4;
            drops.push([from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e + Math.sin(k * Math.PI) * 26, from[2] + (to[2] - from[2]) * e, r * (1 - 0.18 * e)]);
          } else drops.push([...to, r * 0.82 * (1 - clamp(after / 0.5))]);
          const s = Math.max(0, after);
          melt.push([land + s * 0.16 * (i % 3 === 0 ? 1 : -1), 0.28 + 7 * (1 - Math.exp(-s * 0.42)), after < -0.02 ? 0 : (0.3 + 0.8 * Math.exp(-s * 1.5)) * clamp(0.35 + s * 3) * (1 - easeOut(back))]);
        }
        return { center: [L.cx, L.cy], half: [L.hw, L.hh], corner: L.corner, t: time, drops, melt, ring: [ringY, ringR, ringT], tilt: TILT + Math.sin(time * 0.35) * 0.05 + my * 0.06 };
      };
      const stepAt = (at: number) => (at >= RELEASE ? 0 : at >= OPEN ? 5 : ARRIVE.filter((a) => at >= a + FALL * 0.94).length);
      const paint = (at: number, time: number) => {
        const s = pose(at, time);
        if (!s || !L) return;
        if (!off) water?.draw(s);
        s.drops.forEach((d, i) => {
          const el = marks.current[i];
          if (!el || !L) return;
          const big = d[3] / L.r;
          el.style.transform = `translate(${L.cx + d[0]}px, ${L.cy - d[1]}px) scale(${Math.max(0.01, big).toFixed(3)})`;
          el.style.opacity = String(clamp((big - 0.5) * 2.4));
          // 名前は、しずくが自分の場所にいるときだけ出す（動いているしずくに重ねない）
          const [sx, sy] = L.station[i], away = d[3] < L.r * 0.7 || Math.hypot(d[0] - sx, d[1] - sy) > L.r * 0.9;
          labels.current[i]?.setAttribute('data-away', away ? '1' : '0');
        });
      };
      const frame = (now: number) => {
        raf = 0;
        if (!visible) return;
        const gap = last ? (now - last) / 1000 : 0; last = now;
        const dt = Math.min(gap, 0.05);
        if (!pausedRef.current) t += dt;
        mx += (tx - mx) * 0.05; my += (ty - my) * 0.05;
        if (first && t >= RELEASE) first = false;
        const at = t % LOOP, next = first ? 4 : stepAt(at);
        if (next !== shown) { shown = next; setStep(next); }
        paint(at, t);
        // 重い端末：はじめの 60 コマの平均で、細かさを下げる（2 回まで）
        if (gap && gap < 0.4) { frames++; spent += gap; }
        if (frames === 60) {
          const ms = (spent / frames) * 1000; frames = 0; spent = 0;
          if (water && !off && ms > 26) { if (slow < 2) { slow++; measure(); } else if (ms > 42) { off = true; host.dataset.water = 'off'; } }   // それでも重ければ、写しに替える
        }
        if (!pausedRef.current) raf = requestAnimationFrame(frame);
      };
      const go = () => { if (!raf && visible && !still.matches) { last = 0; raf = requestAnimationFrame(frame); } };
      wake.current = go;
      const rest = () => { cancelAnimationFrame(raf); raf = 0; setStep(4); paint(0, 0.6); };   // 動かさない：4 つの知らせが並んだ形
      // 手元の確かめ用：?t=8 で、その時の形のまま止める（本番の組み立てには入らない）
      const at0 = process.env.NODE_ENV !== 'production' ? Number(new URLSearchParams(window.location.search).get('t') || NaN) : NaN;
      const start = () => { measure(); if (Number.isFinite(at0)) { t = at0; setStep(stepAt(at0)); paint(at0, at0); visible = false; } else if (still.matches) rest(); else go(); };
      const onMove = (e: PointerEvent) => { if (e.pointerType !== 'mouse') return; const a = host.getBoundingClientRect(); tx = ((e.clientX - a.left) / a.width) * 2 - 1; ty = ((e.clientY - a.top) / a.height) * 2 - 1; };
      const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting && !document.hidden && !Number.isFinite(at0); if (visible) go(); }, { rootMargin: '80px' });
      const onVis = () => { visible = !document.hidden && host.getBoundingClientRect().bottom > -80; if (visible) go(); };
      const size = new ResizeObserver(() => { measure(); if (still.matches || pausedRef.current) paint(still.matches ? 0 : t % LOOP, still.matches ? 0.6 : t); });
      seen.observe(host); size.observe(host); size.observe(ph);
      document.addEventListener('visibilitychange', onVis); host.addEventListener('pointermove', onMove, { passive: true }); still.addEventListener('change', start);
      host.dataset.ready = '1';
      start();
      return () => {
        cancelAnimationFrame(raf); seen.disconnect(); size.disconnect(); document.removeEventListener('visibilitychange', onVis); host.removeEventListener('pointermove', onMove); still.removeEventListener('change', start);
        water?.dispose(); wake.current = () => {};
      };
    };
    // 水を描く用意は、最初の表示のあとで（用意に時間のかかる端末でも、文と知らせが先に出る）
    let stop: (() => void) | undefined;
    const idle = typeof window.requestIdleCallback === 'function';
    const id = idle ? window.requestIdleCallback(() => { stop = run(); }, { timeout: 1200 }) : window.setTimeout(() => { stop = run(); }, 160);
    return () => { if (idle) window.cancelIdleCallback(id); else window.clearTimeout(id); stop?.(); };
  }, []);

  const open = step === 5;
  return (
    <section ref={root} className="la-hero" aria-labelledby="la-title">
      <div className="la-beams" aria-hidden="true"><i /><i /><i /><i /></div>
      <div className="la-hero-in">
        <div className="la-hero-text">{children}</div>
        <div className="la-stage">
          <p className="la-sr">スマートフォンに、電話の受付・チャットの呼び出し・ホームページのお問い合わせ・SEO の記事の知らせが、1 つずつ届いている画面（見本）</p>
          <div ref={phone} className="la-hero-phone" data-step={step} aria-hidden="true" style={{ '--hit': SERVICES[clamp(step - 1, 0, 3)].color } as React.CSSProperties}>
            <span key={step} className="la-hit" />
            <Phone time="14:41" tone={open ? 'dark' : 'light'}>
              <div className="la-lock" data-open={open ? 1 : 0}>
                <p className="la-lock-date">12月26日 土曜日</p>
                <p className="la-lock-time">14:41</p>
                <ul className="la-notices">
                  {SERVICES.map((s, i) => (
                    <li key={s.key} className="la-notice" data-on={step > i ? 1 : 0} style={{ '--c': s.color, '--i': i } as React.CSSProperties}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={icon} alt="" width={38} height={38} />
                      <span><b>{s.notice.title}</b><span>{s.notice.body.map((x) => <span key={x} className="la-nb">{x}</span>)}</span></span>
                      <time>今</time>
                    </li>
                  ))}
                </ul>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="la-home" data-open={open ? 1 : 0} src="/laru-app/s/home.webp" alt="" width={780} height={1588} decoding="async" fetchPriority="low" />
            </Phone>
            <span className="la-hero-ring" />
          </div>
        </div>
      </div>
      <canvas ref={canvas} className="la-water" aria-hidden="true" />
      <div className="la-marks" aria-hidden="true">
        {SERVICES.map((s, i) => <div key={s.key} ref={(el) => { marks.current[i] = el; }} className="la-mark" style={{ '--c': s.color } as React.CSSProperties}>{s.icon}</div>)}
        {SERVICES.map((s, i) => <div key={`${s.key}-l`} ref={(el) => { labels.current[i] = el; }} className="la-label" style={{ '--c': s.color } as React.CSSProperties}><span><b>{s.label}</b><i>{s.product}</i></span></div>)}
      </div>
      <button type="button" className="la-pause" onClick={() => setPaused((x) => !x)} aria-pressed={paused}>
        <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">{paused ? <path d="M4.500 2.800v10.400l8.500-5.200z" /> : <path d="M4 3h2.800v10H4zM9.200 3H12v10H9.200z" />}</svg>
        <span>{paused ? '動きを再開' : '動きを止める'}</span>
      </button>
    </section>
  );
}
