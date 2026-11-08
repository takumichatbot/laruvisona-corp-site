import type { CapacitorConfig } from '@capacitor/cli';

/*
  LARU HP 管理アプリ（試作）。本番構成の決まり（2026-11-08）：
  ・同梱画面（dist）だけを WebView に読む。server.url は使わない（Capacitor の説明で本番用途ではないとされている）。
  ・allowNavigation は空（WebView を他のオリジンへ移さない）。サーバーの画面・プレビュー・外部ページは @capacitor/browser で開く。
  ・アプリ ID は仮。正式な識別子は開発者アカウントの名義が決まってから決める。
*/
const config: CapacitorConfig = {
  appId: 'jp.laruvisona.laruhp.poc',
  appName: 'LARU HP',
  webDir: 'dist',
  server: { androidScheme: 'https' },
  ios: { contentInset: 'never' },
  plugins: {
    // fetch・XHR は WebView のまま（CORS は API 側で、許可したアプリのオリジンだけに返す）
    CapacitorHttp: { enabled: false },
  },
};

export default config;
