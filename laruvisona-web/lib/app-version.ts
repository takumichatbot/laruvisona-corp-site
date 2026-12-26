/**
 * LARU アプリの版（2026-12-26）。アプリが起動のときに読み（GET /api/app/version）、古い版のままの人に知らせる。
 *   latest … いまストアで手に入る版。**新しい版がストアに出た日に**上げる（審査の途中で上げない。更新しに行っても、まだ無いため）。古い版の人のホームに「新しい版があります」と出る
 *   min …… これより古い版は、更新するまで使えない。前の版のままだと困ることが起きたとき（お金・データが正しく扱えないなど）だけ上げる
 * 版の番号は、App Store・Google Play に出す番号（1.0.1 など）。ストアのページは、株式会社LaruVisona の LARU のもの
 */
export type AppVersionInfo = { latest: string; min: string; url: string };
export const APP_VERSIONS: { ios: AppVersionInfo; android: AppVersionInfo } = {
  ios: { latest: '1.0', min: '1.0', url: 'https://apps.apple.com/jp/app/id6846971432' },
  android: { latest: '1.0.1', min: '1.0.1', url: 'https://play.google.com/store/apps/details?id=jp.laruvisona.laru' },
};
