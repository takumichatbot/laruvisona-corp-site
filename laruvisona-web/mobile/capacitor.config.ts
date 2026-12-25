import type { CapacitorConfig } from '@capacitor/cli';

/*
  LARU アプリ（LaruVisona のサービスをまとめて扱うアプリ。今の画面は LARU HP の管理）。本番構成の決まり（2026-11-08）：
  ・同梱画面（dist）だけを WebView に読む。server.url は使わない（Capacitor の説明で本番用途ではないとされている）。
  ・allowNavigation は使わない（WebView を他のオリジンへ移さない）。アプリから外部のページは開かない。
  ・アプリ ID は jp.laruvisona.laru、名前は LARU（2026-12-09。LARUbot・LARU CALL・LARU SEO・LARU HP をまとめるアプリにするため。
    その前は jp.laruvisona.laruhp・LARU HP、試作は jp.laruvisona.laruhp.poc。どれもストアには出していない）。開発者アカウントは法人名義＝株式会社LaruVisona。
    ストアに一度出すと変えられない（iOS の bundle ID・Android の applicationId と同じ値）。
  ・LARUHP_APP_TARGET=debug-local のときだけ、Android の WebView に手元の http（10.0.2.2）への接続を許す（allowMixedContent）。
    release では付けない（mobile/scripts/check-release.mjs が、同期後の設定に残っていないかを確かめる）。
*/
const target = process.env.LARUHP_APP_TARGET;
if (target !== 'debug-local' && target !== 'release') {
  throw new Error('LARUHP_APP_TARGET を debug-local か release に設定してから npx cap sync してください');
}

const config: CapacitorConfig = {
  appId: 'jp.laruvisona.laru',
  appName: 'LARU',
  webDir: 'dist',
  // Capacitor の記録（プラグインへ渡した中身＝ログインのメールアドレスやパスワードも書かれる）は、release では出さない。
  // 何も書かなくても、デバッグできないビルドでは出ない（既定の 'debug'）が、ここで決めておく。2026-12-25：Android の確かめで、debug のビルドの記録に出るのを見た
  loggingBehavior: target === 'release' ? 'none' : 'debug',
  server: { androidScheme: 'https' },
  ios: { contentInset: 'never' },
  android: target === 'debug-local' ? { allowMixedContent: true } : {},
  plugins: {
    // fetch・XHR は WebView のまま（CORS は API 側で、許可したアプリのオリジンだけに返す）
    CapacitorHttp: { enabled: false },
    // 通知：アプリを開いている間も、画面の上に出して音を鳴らす（新しい受付などを見逃さない。2026-12-18）
    PushNotifications: { presentationOptions: ['badge', 'sound', 'banner', 'list'] },
  },
};

export default config;
