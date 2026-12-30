import type { CSSProperties, ReactNode } from 'react';
import { lookVars, type PublicLook } from '@/lib/public-look';
import { BAR_CSS, BAR_JS } from '@/lib/quick-bar';
import type { MenuLink } from '@/lib/site-menu';
import s from './site-frame.module.css';

/**
 * お客さまのサイトの、記事・ショップ・予約のページの枠。2026-12-27
 * 色と書体は、公開したサイトのもの（lib/public-look.ts）。店名を押すと、サイトのトップへ戻る。
 * menu：サイトのメニュー（lib/site-menu.ts）。記事に直接来た人が、ほかのページへ行けるように。スマホでは「メニュー」を押すと出る
 * bar：スマホの下に出すボタン（公開したサイトと同じもの。lib/quick-bar.ts の siteBar）
 * paper：白い札をならべる画面（ショップ・予約）。地は、サイトの色をごく薄くした明るい色にして、文字は濃い色のままにする（濃い配色のサイトでも読めるように）。
 * solo：ホームページを公開していないお店（予約のページだけ）。戻るトップが無いので、下にはお店の連絡先を出す
 */
export default function SiteFrame({ look, siteName, home, note, menu = [], paper = false, foot, bar = '', solo, className = '', children }: { look: PublicLook; siteName: string; home: string; note?: string; menu?: MenuLink[]; paper?: boolean; solo?: { phone: string; address: string }; foot?: ReactNode; bar?: string; /** 記事のページの形（components/PostArticle.tsx） */ className?: string; children: ReactNode }) {
  return (
    <div className={[s.frame, paper && s.paper, className].filter(Boolean).join(' ')} style={lookVars(look, paper) as CSSProperties}>
      {/* サイトで選んだ書体（公開ページと同じ読み方） */}
      {look.fontHref && <link rel="stylesheet" href={look.fontHref} />}
      <header className={s.head}>
        <div className={s.wide}>
          <a href={home} className={s.brand}>{siteName}</a>
          {note && <span className={s.note}>{note}</span>}
          {menu.length > 0 && (
            <>
              <nav className={s.menu} aria-label="メニュー">{menu.map((m) => <a key={m.href + m.name} href={m.href}>{m.name}</a>)}</nav>
              <details className={s.menuSp}>
                <summary>メニュー</summary>
                <nav aria-label="メニュー">{menu.map((m) => <a key={m.href + m.name} href={m.href}>{m.name}</a>)}</nav>
              </details>
            </>
          )}
        </div>
      </header>
      {children}
      <footer className={s.foot}>
        <div className={s.wide}>
          {solo ? <span>{siteName}{solo.address && <><br />{solo.address}</>}{solo.phone && <><br /><a href={`tel:${solo.phone.replace(/[^0-9+]/g, '')}`}>{solo.phone}</a></>}</span> : <a href={home}>← {siteName} のトップへ</a>}
          {foot}
        </div>
      </footer>
      {bar && (
        <>
          <style dangerouslySetInnerHTML={{ __html: `${BAR_CSS}\n.${s.frame}{--lhp-d-bg:var(--pl-bg);--lhp-d-ink:var(--pl-ink);--lhp-d-line:var(--pl-line)}` }} />
          <div dangerouslySetInnerHTML={{ __html: bar }} />
          <script dangerouslySetInnerHTML={{ __html: BAR_JS }} />
        </>
      )}
    </div>
  );
}
