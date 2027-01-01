'use client';
import { Component, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useMotion } from '@/components/company/motion';
import { LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import { SAMPLE_CARDS, SAMPLE_OF_INDUSTRY } from '@/lib/samples/paths';
import { Arrow } from './Arrow';

const Water = dynamic(() => import('./HpWater'), { ssr: false });
class Guard extends Component<{ children: React.ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail(); }
  render() { return this.state.failed ? null : this.props.children; }
}
/** スマホでは、パソコンの絵を出さない（読み込みもしない） */
const NOTHING = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const SCREENS = SAMPLE_CARDS.map((s) => ({ slug: s.slug, pc: `/studio/samples/${s.slug}/pc-1600.webp`, sp: `/studio/samples/${s.slug}/sp-780.webp` }));
/** この見本の形で作りはじめる所（業種の見本は制作スタジオ、ブログの見本はアフィリエイトの入口。見本の一覧と同じ行き先） */
const startAt = (slug: string) => {
  const industry = Object.keys(SAMPLE_OF_INDUSTRY).find((k) => SAMPLE_OF_INDUSTRY[k] === slug);
  return `${LARUHP_APP_ORIGIN}${industry ? `/laruHP/studio?industry=${industry}&sample=${slug}` : '/laruHP/affiliate'}`;
};

/** 最初の画面。左に言葉、右に見本の画面（会社のトップと同じ水の輪の中）。下の帯で、見本を選ぶ */
export default function HpHero({ children }: { children: React.ReactNode }) {
  const { paused, still } = useMotion();
  const [active, setActive] = useState(0), [able, setAble] = useState(false), [ready, setReady] = useState(false), [failed, setFailed] = useState(false);
  const stage = useRef<HTMLDivElement>(null), buttons = useRef<(HTMLButtonElement | null)[]>([]), root = useRef<HTMLElement>(null), touched = useRef(false);
  const now = SAMPLE_CARDS[active];
  const onReady = useCallback(() => setReady(true), []), onFail = useCallback(() => { setFailed(true); setReady(false); }, []);
  useEffect(() => {
    if (still) return;
    const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2');
    if (!gl) return;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const timer = setTimeout(() => setAble(true), 120);
    return () => clearTimeout(timer);
  }, [still]);
  /* 触るまでは、ときどき次の見本へ。止める：動きを止める・端末の設定・選んだあと・画面の外・別のタブ */
  useEffect(() => {
    if (paused || !ready) return;
    const timer = setInterval(() => {
      const box = root.current?.getBoundingClientRect();
      if (touched.current || document.hidden || !box || box.bottom < innerHeight * 0.4) return;
      setActive((v) => (v + 1) % SAMPLE_CARDS.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [paused, ready]);
  const pick = (i: number) => { touched.current = true; setActive(i); };
  const live = able && !failed && !still;
  return (
    <>
      <section ref={root} className="lv-hero hv-hero" id="lp-opening" data-live={live && ready}>
        <div className="hv-dusk" aria-hidden="true" />
        {live && <Guard onFail={onFail}><Water screens={SCREENS} index={active} paused={paused} stage={stage} onReady={onReady} onFail={onFail} /></Guard>}
        <div className="lv-hero-copy hv-copy">{children}</div>
        <div className="hv-view" id="works">
          <div className="hv-stage" ref={stage}>
            {/* 水が描けるまで・描けない端末・動きを減らす設定では、この 2 枚がそのまま見える。輪の絵は、描けない端末と動きを減らす設定のときだけ読む */}
            <div className="hv-still" data-ring={still || failed || undefined}>
              <picture className="hv-still-pc">
                <source media="(max-width: 760px)" srcSet={NOTHING} />
                <img src={`/studio/samples/${now.slug}/pc-800.webp`} srcSet={`/studio/samples/${now.slug}/pc-800.webp 800w, /studio/samples/${now.slug}/pc-1600.webp 1600w`} sizes="640px" width={1600} height={1000} alt={`${now.kind}の見本「${now.name}」をパソコンで開いたところ`} fetchPriority={active === 0 ? 'high' : 'auto'} />
              </picture>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="hv-still-sp" src={`/studio/samples/${now.slug}/sp-780.webp`} width={780} height={1688} alt={`${now.kind}の見本「${now.name}」をスマホで開いたところ`} />
            </div>
            <Link className="hv-open" href={`https://laruhp.com/demo/${now.slug}`} aria-label={`見本「${now.name}」を開く`} prefetch={false} />
          </div>
          <div className="hv-caption">
            <p aria-live="polite"><strong>{now.name}</strong><span>{now.does}</span></p>
            <Link href={`https://laruhp.com/demo/${now.slug}`} prefetch={false}>この見本を触る<Arrow /></Link>
            {/* 制作スタジオは laruvisona.jp にある。相対で書くと、案内ページを開いただけで先読みがホストをまたいで失敗する（2026-12-28） */}
            <Link href={startAt(now.slug)} prefetch={false}>この業種で作る<Arrow /></Link>
          </div>
        </div>
        <div className="lv-hero-foot hv-foot">
          <span>写真から。言葉から。あなたの一枚へ。</span>
          <span>架空のお店・会社の見本です。写真は AI で作りました。</span>
        </div>
      </section>
      <div className="lv-product-ribbon lv-solid hv-ribbon">
        <p>押すと動く見本。<br /><strong>登録なしで、そのまま触れます。</strong></p>
        <div role="radiogroup" aria-label="見本の業種">
          {SAMPLE_CARDS.map((s, i) => (
            <button
              key={s.slug} ref={(el) => { buttons.current[i] = el; }} type="button" role="radio" aria-checked={active === i} tabIndex={active === i ? 0 : -1}
              onClick={() => pick(i)}
              onKeyDown={(e) => {
                const last = SAMPLE_CARDS.length - 1;
                const to = ['ArrowRight', 'ArrowDown'].includes(e.key) ? (i + 1) % SAMPLE_CARDS.length : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? (i + last) % SAMPLE_CARDS.length : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
                if (to < 0) return;
                e.preventDefault();
                pick(to);
                buttons.current[to]?.focus();
              }}
            >
              <sup>0{i + 1}</sup>{s.kind}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
