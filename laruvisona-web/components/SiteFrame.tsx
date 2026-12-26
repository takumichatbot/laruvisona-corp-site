import type { CSSProperties, ReactNode } from 'react';
import { lookVars, type PublicLook } from '@/lib/public-look';
import s from './site-frame.module.css';

/**
 * お客さまのサイトの、記事・ショップ・予約のページの枠。2026-12-27
 * 色と書体は、公開したサイトのもの（lib/public-look.ts）。店名を押すと、サイトのトップへ戻る。
 * paper：白い札をならべる画面（ショップ・予約）。地は、サイトの色をごく薄くした明るい色にして、文字は濃い色のままにする（濃い配色のサイトでも読めるように）。
 */
export default function SiteFrame({ look, siteName, home, note, paper = false, foot, children }: { look: PublicLook; siteName: string; home: string; note?: string; paper?: boolean; foot?: ReactNode; children: ReactNode }) {
  return (
    <div className={`${s.frame} ${paper ? s.paper : ''}`} style={lookVars(look, paper) as CSSProperties}>
      {/* サイトで選んだ書体（公開ページと同じ読み方） */}
      {look.fontHref && <link rel="stylesheet" href={look.fontHref} />}
      <header className={s.head}>
        <div className={s.wide}>
          <a href={home} className={s.brand}>{siteName}</a>
          {note && <span className={s.note}>{note}</span>}
        </div>
      </header>
      {children}
      <footer className={s.foot}>
        <div className={s.wide}>
          <a href={home}>← {siteName} のトップへ</a>
          {foot}
        </div>
      </footer>
    </div>
  );
}
