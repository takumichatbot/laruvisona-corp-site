import Link from 'next/link';
import BrandFonts from '@/components/BrandFonts';
import PublicFooter from './PublicFooter';
import PublicHeader from './PublicHeader';

/**
 * LARU HP の公開ページ（料金・質問・記事・規約・お問い合わせ…）の入れもの。
 *
 * 上の帯・題の段（濃い水の色）・本文（紙の色）・下の一覧。見た目は会社のトップ（laruvisona.jp）と紹介ページ（laruhp.com）と同じ。2027-01-02
 * 本文の中は、いままでの Tailwind の指定のまま。色・角・太さだけを、public.css の .hv-body で会社の値に置きかえている。
 *
 * width：本文と題の左の端をそろえるための幅（px）
 */
export default function PublicFrame({ crumbs, title, lead, actions, width = 1024, signedIn = false, quiet = false, wide = false, children }: {
  /** いまの場所。最後の 1 つは、このページ（リンクにしない） */
  crumbs: ReadonlyArray<readonly [label: string, href?: string]>;
  title: React.ReactNode;
  lead?: React.ReactNode;
  actions?: React.ReactNode;
  width?: number;
  signedIn?: boolean;
  /** 規約・プライバシー・特商法：上の帯はロゴだけ */
  quiet?: boolean;
  /** 本文の幅を、ページの側で決める（段ごとに背景を変えるページ） */
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="hv-page">
      <BrandFonts />
      <div className="lv-experience hv-top">
        <a className="lv-skip" href="#hv-body">本文へ移動</a>
        <PublicHeader signedIn={signedIn} quiet={quiet} />
        <div className="hv-band">
          <div className="hv-band-in" style={{ maxWidth: width }}>
            <nav className="hv-crumbs" aria-label="いまの場所">
              <Link href="https://laruhp.com/">LARU HP</Link>
              {crumbs.map(([label, href]) => <span key={label}><i aria-hidden="true">/</i>{href ? <Link href={href}>{label}</Link> : label}</span>)}
            </nav>
            <h1>{title}</h1>
            {lead && <div className="hv-band-lead">{lead}</div>}
            {actions && <div className="hv-band-actions">{actions}</div>}
          </div>
        </div>
      </div>
      <main id="hv-body" className={wide ? 'hv-body hv-body-wide' : 'hv-body'}>
        {wide ? children : <div className="hv-body-in" style={{ maxWidth: width }}>{children}</div>}
      </main>
      <PublicFooter />
    </div>
  );
}
