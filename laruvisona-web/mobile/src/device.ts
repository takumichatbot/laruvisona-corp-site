import { Capacitor, registerPlugin } from '@capacitor/core';

/*
  端末ごとの違い（2026-12-25・Android 版）。
  ・呼び名：iPhone・iPad では「この iPhone 」、Android では「この端末」（機種の名前は、いろいろあるので書かない）
  ・文字の大きさ（Android）：端末の「フォントサイズ」の設定を聞く（android/…/LaruDevicePlugin.java）。iOS は src/text-size.ts が測る
  ・通知の設定を開く：iOS は app-settings:、Android は、このアプリの通知の設定の画面
  ・文と URL を、ほかのアプリ（LINE・メールなど）へ送る：iOS は WebView の共有、Android は部品（Android の WebView には、共有の口が無い）
*/
interface LaruDevicePlugin {
  textScale(): Promise<{ scale: number }>;
  openNotificationSettings(): Promise<void>;
  shareText(o: { text: string }): Promise<void>;
  shown(): Promise<void>;
}
const LaruDevice = registerPlugin<LaruDevicePlugin>('LaruDevice');

export const isAndroid = (): boolean => Capacitor.getPlatform() === 'android';

/** はじめの画面が出たことを、端末の側へ知らせる：重ねてある起動の画面（iOS は SceneDelegate・Android は MainActivity）を外してもらう。ブラウザでは何もしない */
export function tellShown(): void {
  try {
    const ios = (window as unknown as { webkit?: { messageHandlers?: { laruStart?: { postMessage(x: string): void } } } }).webkit?.messageHandlers?.laruStart;
    if (ios) ios.postMessage('shown');
    else if (isAndroid()) void LaruDevice.shown().catch(() => undefined);
  } catch { /* 知らせられなくても、端末の側が 6 秒で外す */ }
}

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

/** 端末の共有の画面（LINE・メール・メッセージなど）を出せるか */
export const canShareText = (): boolean => isAndroid() || typeof navigator.share === 'function';
/** 文か URL を、端末の共有の画面へ渡す。やめたときは「出せた」と同じ（出せなかったときだけ false） */
export async function shareText(text: string): Promise<boolean> {
  try {
    if (isAndroid()) await LaruDevice.shareText({ text });
    else await navigator.share(/^https:\/\/\S+$/.test(text) ? { url: text } : { text });
    return true;
  } catch (e) { return (e as Error)?.name === 'AbortError'; }
}
