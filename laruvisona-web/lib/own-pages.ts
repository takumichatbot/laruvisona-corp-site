/*
  会社（株式会社LaruVisona）のページか、お客さまのサイト（公開 HP）か。2026-12-27
  共通のレイアウト（app/layout.tsx）は、お客さまのサイトにもかかる。会社の構造化データ（Organization・WebSite）・会社の GA4・
  流入の記録・なめらかなスクロールが、お客さまのサイトにも出ていた（独自ドメインのサイトの持ち主が LaruVisona に見える・来た人の情報が会社の GA4 へ送られる）。
  ・お客さまのサイトは /hp/<slug>…。独自ドメインとサブドメインは、proxy が /hp/<slug>… へ渡す（サーバーで見える道は /hp/…）
  ・ブラウザで見える道は「/」なので、ブラウザではホストも見る。代理店の管理ドメイン（/laruHP/…）は、会社の管理画面なので会社のページ
*/
const OWN_HOST = /^(?:(?:www\.)?laruvisona\.jp|(?:www\.)?laruhp\.com|localhost|127\.0\.0\.1|[a-z0-9-]+\.onrender\.com)$/i;

export function isOwnPage(path: string | null | undefined, host: string | null): boolean {
  const p = path ?? '';
  if (/^\/hp(?:\/|$)/.test(p)) return false;
  // 業種別の見本のサイト（laruhp.com/demo/<slug>。中の住所は /hp-sample/<slug>）：お客さまのサイトと同じ見え方にする（会社のチャット・計測・なめらかなスクロールを付けない）
  if (/^\/(?:hp-sample|demo)\/./.test(p)) return false;
  return host === null || OWN_HOST.test(host) || /^\/laruHP(?:\/|$)/.test(p);
}
