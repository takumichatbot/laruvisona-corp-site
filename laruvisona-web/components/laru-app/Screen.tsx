import type { CSSProperties } from 'react';
import screens from '@/lib/laru-app-screens.json';

/* アプリの画面の写し（public/laru-app/s・lib/laru-app-screens.json。撮り方は tools/isolated/v2/app-page-shots.mjs） */
export type Box = { x: number; y: number; w: number; h: number };
export type Hot = Box & { label: string; to: string };
type Entry = { hot: Hot[]; mark?: Record<string, Box>; top: string[] };
export const SCREENS = screens as unknown as Record<string, Entry>;
export type ScreenName = keyof typeof screens;
export const shotSrc = (name: string) => `/laru-app/s/${name}.webp`;
export const boxStyle = (b: Box): CSSProperties => ({ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` });

/** 1 枚の画面（時計の帯の地の色も、画面の上の色に合わせる）。children は、画面の上に重ねるもの（位置は割合） */
export default function Screen({ name, alt, on = true, eager = false, className = '', children }: { name: ScreenName; alt: string; on?: boolean; eager?: boolean; className?: string; children?: React.ReactNode }) {
  const top = SCREENS[name]?.top ?? ['#eef5fa', '#eef5fa', '#eef5fa'];
  return (
    <div className={`la-layer ${className}`} data-on={on ? 1 : 0} style={{ background: `linear-gradient(90deg, ${top.join(', ')}) top/100% 8% no-repeat, #f4f7f9` }}>
      <div className="la-area">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shotSrc(name)} alt={alt} width={780} height={1588} loading={eager ? 'eager' : 'lazy'} decoding="async" />
        {children}
      </div>
    </div>
  );
}
