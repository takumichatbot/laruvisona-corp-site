'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  NAV_PRIMARY, NAV_GROUPS, NAV_FOOTER, NAV_ICON_PATHS,
  isCurrent, currentLabel,
  type NavItem, type NavIconName,
} from '@/lib/laruhp-nav';
import { LaruMark } from '@/components/laruhp/LaruHpLogo';
import { clientHref, readWebSession, webAccountsMode, type WebSession } from '@/lib/hp-account/web-client';

/**
 * ログイン後の画面の骨組み。
 *
 * これまで無かったもの:
 *   ・常に見えている道しるべ。23本のリンクはダッシュボードの本文の中、
 *     しかもサイト一覧の見出しと中身のあいだに挟まっていた。
 *     ほかの画面へ入ると、道しるべは消える。
 *   ・「いまどこにいるか」の表示。全画面で同じ題だった。
 *   ・戻る道。ブラウザの戻るしかなかった。
 *
 * 見た目の決めごとは app/laruHP/app-shell.css に置く。
 * 画面ごとに色や余白を作らず、そこの変数を使うこと。
 */

/**
 * 代理店（エージェンシーのプラン）のブランド：屋号・ロゴ・色を、枠の左上と色に出す（2026-12-17。/api/account/brand）。
 * タブの中で 1 回だけ読む（エージェンシー管理の画面で保存したら、laru-brand-changed で読み直す）。読めない・無いときは LARU HP のまま
 */
type ShellBrand = { brand_name: string | null; logo_url: string | null; accent: string | null } | null;
let brandRead: Promise<ShellBrand> | null = null;
function readShellBrand(force = false): Promise<ShellBrand> {
  if (!brandRead || force) {
    brandRead = fetch('/api/account/brand', { cache: 'no-store', credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { brand?: ShellBrand } | null) => d?.brand ?? null)
      .catch(() => null);
  }
  return brandRead;
}
const ACCENT_RE = /^#[0-9a-f]{6}$/i;

function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="shell-icon" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: NAV_ICON_PATHS[name] }}
    />
  );
}

function NavLink({
  item, current, unread, onNavigate,
}: { item: NavItem; current: boolean; unread: number; onNavigate?: () => void }) {
  const showBadge = item.badge === 'contacts' && unread > 0;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={current ? 'page' : undefined}
      className={`shell-nav-link${current ? ' is-current' : ''}`}
      data-tour={item.badge === 'contacts' ? 'contacts' : undefined}
    >
      <NavIcon name={item.icon} />
      <span className="shell-nav-label">{item.label}</span>
      {showBadge && (
        <span className="shell-nav-badge" aria-label={`未読 ${unread}件`}>
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Link>
  );
}

/** クライアントの会社を開いているときに、道しるべに出さないもの（クライアント管理は、エージェンシーの会社の画面） */
const AGENCY_ONLY = '/laruHP/agency';
function NavBody({ unread, onNavigate, client }: { unread: number; onNavigate?: () => void; client: boolean }) {
  const pathname = usePathname() || '';
  return (
    <>
      <div className="shell-nav-section">
        {NAV_PRIMARY.map(item => (
          <NavLink key={item.href} item={item} unread={unread}
            current={isCurrent(pathname, item.href)} onNavigate={onNavigate} />
        ))}
      </div>

      {NAV_GROUPS.map(group => (
        <div key={group.title} className="shell-nav-section">
          <p className="shell-nav-heading">
            <span>{group.title}</span>
            <small>{group.caption}</small>
          </p>
          {group.items.filter(item => !client || item.href !== AGENCY_ONLY).map(item => (
            <NavLink key={item.href} item={item} unread={unread}
              current={isCurrent(pathname, item.href)} onNavigate={onNavigate} />
          ))}
        </div>
      ))}

      <div className="shell-nav-section shell-nav-section-last">
        {NAV_FOOTER.map(item => (
          <NavLink key={item.href} item={item} unread={unread}
            current={isCurrent(pathname, item.href)} onNavigate={onNavigate} />
        ))}
      </div>
    </>
  );
}

export interface AppShellProps {
  children: React.ReactNode;
  /** 右上に出す、その画面固有のもの（通知の切り替えなど） */
  actions?: React.ReactNode;
  /** 見出し。渡さなければ経路から決める。 */
  title?: string;
  /** 見出しの下に1行。その画面が何をする所かを書く。 */
  lead?: string;
  /** 問い合わせの未読数。道しるべの印に使う。 */
  unreadContacts?: number;
  email?: string | null;
  /**
   * 画面いっぱいに詰めて出す。
   *
   * 問い合わせ画面のように、左に一覧・右に本文を並べて
   * **それぞれが別々に縦スクロールする**作りのとき。
   * 余白を外し、本体の高さを画面に固定する（ページ全体はスクロールしない）。
   * 中身に flex-1 と min-h-0 を持たせること。
   */
  fill?: boolean;
}

export default function AppShell({
  children, actions, title, lead, unreadContacts = 0, email, fill = false,
}: AppShellProps) {
  const pathname = usePathname() || '';
  const [open, setOpen] = useState(false);
  const heading = title || currentLabel(pathname) || 'LARU HP';
  // LARU アカウントの形：画面を開いたときの会社を覚える（書き換えに付ける会社。lib/hp-account/web-client.ts）。2026-12-17
  // エージェンシーのクライアントの会社を開いていれば、その名前を出す（2026-12-27）
  const [client, setClient] = useState<WebSession['client'] | null>(null);
  useEffect(() => {
    if (webAccountsMode() !== 'larubot') return;
    let alive = true;
    void readWebSession().then((s) => { if (alive) setClient(s.client ?? null); });
    return () => { alive = false; };
  }, []);
  const [brand, setBrand] = useState<ShellBrand>(null);
  useEffect(() => {
    let alive = true;
    const load = (force = false) => { void readShellBrand(force).then(b => { if (alive) setBrand(b); }); };
    load();
    const changed = () => load(true);
    window.addEventListener('laru-brand-changed', changed);
    return () => { alive = false; window.removeEventListener('laru-brand-changed', changed); };
  }, []);
  const accent = brand?.accent && ACCENT_RE.test(brand.accent) ? brand.accent : null;

  return (
    <div className={`shell laru-touch${fill ? ' is-fill' : ''}`} style={accent ? ({ '--ac': accent } as React.CSSProperties) : undefined}>
      {/* 引き出し（小さい画面）。開いているあいだだけ背景を覆う。 */}
      {open && (
        <button
          type="button" aria-label="メニューを閉じる"
          className="shell-scrim" onClick={() => setOpen(false)}
        />
      )}

      <aside className={`shell-side${open ? ' is-open' : ''}`}>
        <div className="shell-side-head">
          <Link href="/laruHP/dashboard" className="shell-brand" onClick={() => setOpen(false)} data-testid="shell-brand">
            {brand?.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={brand.logo_url} alt="" className="shell-brand-logo" />
            ) : (
              <span className="shell-brand-mark" aria-hidden="true" style={accent ? { background: accent } : undefined}>
                {brand?.brand_name ? Array.from(brand.brand_name)[0] : <LaruMark height={20} />}
              </span>
            )}
            {brand?.brand_name
              ? <span className="shell-brand-name">{brand.brand_name}</span>
              : <span className="shell-brand-name">LARU<b>HP</b></span>}
          </Link>
          <button
            type="button" className="shell-side-close" aria-label="メニューを閉じる"
            onClick={() => setOpen(false)}
          >
            <NavIcon name="close" />
          </button>
        </div>

        <nav className="shell-nav" aria-label="管理画面">
          <NavBody unread={unreadContacts} onNavigate={() => setOpen(false)} client={!!client} />
        </nav>

        <div className="shell-side-foot">
          {client?.name && <p className="shell-side-email" title={client.name} data-testid="shell-company">{client.name}</p>}
          {email && <p className="shell-side-email" title={email}>{email}</p>}
          {/* ログアウトは上段の操作に置いてある。
              ここに form を置くと /laruHP/auth/logout へ飛ぶが、その経路は存在しない。 */}
        </div>
      </aside>

      <div className="shell-main">
        {/* エージェンシーの会社の人が、クライアントの会社を開いている：どの会社かと、戻る道をいつも出す */}
        {client?.acting && (
          <div className="shell-client" data-testid="client-strip">
            <p><b>{client.name || 'クライアントの会社'}</b> を開いています</p>
            {/* 会社を替えるので、画面の中の移動ではなく、ページごと開き直す */}
            <a href={clientHref('/laruHP/agency', null)} data-testid="client-back">代理店の画面に戻る</a>
          </div>
        )}
        <header className="shell-top">
          <button
            type="button" className="shell-menu" aria-label="メニューを開く"
            aria-expanded={open} onClick={() => setOpen(true)}
          >
            <NavIcon name="menu" />
          </button>
          <div className="shell-top-title">
            <h1>{heading}</h1>
            {lead && <p>{lead}</p>}
          </div>
          <div className="shell-top-actions">{actions}</div>
        </header>

        <main className="shell-content">{children}</main>
      </div>
    </div>
  );
}
