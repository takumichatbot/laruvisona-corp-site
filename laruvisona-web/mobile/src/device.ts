import { Capacitor, registerPlugin } from '@capacitor/core';

/*
  端末ごとの違い（2026-12-25・Android 版）。
  ・呼び名：iPhone・iPad では「この iPhone 」、Android では「この端末」（機種の名前は、いろいろあるので書かない）
  ・文字の大きさ（Android）：端末の「フォントサイズ」の設定を聞く（android/…/LaruDevicePlugin.java）。iOS は src/text-size.ts が測る
  ・通知の設定を開く：iOS は app-settings:、Android は、このアプリの通知の設定の画面
*/
interface LaruDevicePlugin {
  textScale(): Promise<{ scale: number }>;
  openNotificationSettings(): Promise<void>;
}
const LaruDevice = registerPlugin<LaruDevicePlugin>('LaruDevice');

export const isAndroid = (): boolean => Capacitor.getPlatform() === 'android';

/** 端末の呼び名。あとに日本語を続ける（英字のあとには、空きを入れる：「iPhone の中」「端末の中」） */
export const deviceWord = (): string => (isAndroid() ? '端末' : `${/iPad/.test(navigator.userAgent) ? 'iPad' : 'iPhone'} `);
/** 「この iPhone 」「この iPad 」「この端末」。あとに「に保存する」などを続ける */
export const thisDevice = (): string => (isAndroid() ? 'この端末' : `この ${deviceWord()}`);

/** Android：端末の「フォントサイズ」の設定（標準は 1.0）。読めなければ null */
export const androidTextScale = (): Promise<number | null> =>
  LaruDevice.textScale().then((r) => (Number.isFinite(r.scale) && r.scale > 0 ? r.scale : null), () => null);

/** この端末の設定のうち、このアプリの通知の所を開く */
export async function openNotificationSettings(): Promise<void> {
  if (isAndroid()) { await LaruDevice.openNotificationSettings().catch(() => undefined); return; }
  location.href = 'app-settings:';
}
