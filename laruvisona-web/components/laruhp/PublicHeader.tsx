'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Arrow } from '@/components/lp/Arrow';
import { HELP_LIVE, HELP_URL } from '@/lib/help/live';
import { LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import '@/components/immersive/company.css';
import './public.css';

/*
  LARU HP の公開ページ（laruhp.com）の上の帯。トップも、料金・質問・記事・規約も、ぜんぶこの 1 つ（2027-01-02）。
  前は、ページごとに帯の色・ボタンの名前・ロゴが違っていて、別の会社のページに見えた。見た目は会社のトップ（laruvisona.jp）と同じ
*/
export function HpLogo() {
  return (
    <Link className="lv-logo hv-logo" href="https://laruhp.com/" aria-label="LARU HP ホーム">
      <Image src="/images/laruvisona_mark.svg" width={34} height={38} alt="" />
      <span>LARU<b>HP</b></span>
    </Link>
  );
}

export type HpMenu = ReadonlyArray<readonly [href: string, label: string]>;
const PAGES: HpMenu = [
  ['https://laruhp.com/demo', '作れるサイト'],
  ['https://laruhp.com/plans', '料金'],
  ['https://laruhp.com/faq', 'よくある質問'],
  ...(HELP_LIVE ? [[HELP_URL, '使い方'] as const] : []),
  ['https://laruhp.com/articles', '作成ガイド'],
  ['https://laruhp.com/contact', 'お問い合わせ'],
];

/**
 * menu：トップだけは、ページの中の段へ。signedIn：料金のページで、ログインしている人には管理画面へ戻る道を出す。
 * quiet：規約・プライバシー・特商法。ロゴだけにする（スマホアプリの購入の画面からも開くページなので、ここに料金や申し込みへの案内を置かない）
 */
export default function PublicHeader({ menu = PAGES, shown = 4, start = `${LARUHP_APP_ORIGIN}/laruHP/studio`, signedIn = false, quiet = false }: { menu?: HpMenu; shown?: number; start?: string; signedIn?: boolean; quiet?: boolean }) {
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null);
  const login = `${LARUHP_APP_ORIGIN}/laruHP/auth/login`, home = `${LARUHP_APP_ORIGIN}/laruHP/dashboard`;
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  if (quiet) return <header className="lv-header hv-header"><HpLogo /></header>;
  return (
    <header className="lv-header hv-header">
      <HpLogo />
      <nav aria-label="ページの案内" className="lv-desktop-nav">
        {menu.slice(0, shown).map(([href, label]) => <Link key={href} href={href}>{label}</Link>)}
      </nav>
      {signedIn
        ? <Link className="lv-header-estimate hv-start hv-home" href={home}>管理画面へ戻る</Link>
        : <>
          <Link className="hv-login" href={login}>ログイン</Link>
          <Link className="lv-header-estimate hv-start" href={start}>作りはじめる</Link>
        </>}
      <button ref={button} type="button" className="lv-menu-toggle" aria-label={open ? 'メニューを閉じる' : 'メニューを開く'} aria-expanded={open} aria-controls="hv-menu" onClick={() => setOpen(!open)}><span /><span /></button>
      {open && (
        <nav className="lv-mobile-nav" id="hv-menu" aria-label="スマホの案内">
          {menu.map(([href, label]) => <Link key={href} href={href} onClick={() => setOpen(false)}>{label}<Arrow /></Link>)}
          {!signedIn && <Link href={login}>ログイン<Arrow /></Link>}
          <Link href={signedIn ? home : start}>{signedIn ? '管理画面へ戻る' : '作りはじめる'}<Arrow /></Link>
        </nav>
      )}
    </header>
  );
}
