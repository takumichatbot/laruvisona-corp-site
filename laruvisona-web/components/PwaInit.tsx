'use client';

import { useEffect } from 'react';
import { isLaruHpHost } from '@/lib/laruhp-host';

/**
 * Service Worker の登録だけを行う。
 *
 * 以前はここで Notification.requestPermission() を無条件に呼んでいた。
 * このコンポーネントは /laruHP のレイアウトに置かれているため、
 * 広告や検索から来た人がランディングページを開いた瞬間、まだ何も理解しないうちに
 * 「通知を許可しますか？」が出ていた。ユーザー操作を伴わない通知許可の要求は
 * ブラウザ側でも抑制の対象で、LPでは離脱要因にしかならない。
 *
 * 通知が必要なのはログイン後の管理画面なので、許可を求めるのは
 * 利用者が明示的に「通知を受け取る」を押したときだけにする。
 * そのための関数を requestPushPermission() として公開しておく。
 */
export default function PwaInit() {
  useEffect(() => {
    if (isLaruHpHost(window.location.hostname)) return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 失敗しても何もしない */ });
  }, []);

  return null;
}

/**
 * 通知の購読。必ず利用者の操作（ボタン押下）から呼ぶこと。
 * 勝手に呼ばない。
 */
export async function requestPushPermission(): Promise<'granted' | 'denied' | 'unsupported' | 'failed'> {
  if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window)) {
    return 'unsupported';
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
    });
    const response = await fetch('/api/pwa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub }),
    });
    if (!response.ok) {
      await sub.unsubscribe().catch(() => false);
      return 'failed';
    }
    return 'granted';
  } catch {
    return 'failed';
  }
}

export async function disablePushNotifications(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    const response = await fetch('/api/pwa', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub?.endpoint || '' }),
    });
    if (!response.ok) return false;
    if (sub) await sub.unsubscribe();
    return true;
  } catch { return false; }
}

/**
 * ログアウトの前に呼ぶ（2026-11-08）。この端末の通知の登録を外し、端末側の購読も外す。
 * サーバーで外せなくても（通信断など）端末側の購読は外す。端末側を外せば、通知サービスが宛先を無効にするので、
 * 次に送ったときに 404/410 となり、サーバー側の行も無効になる（lib/push-notification.ts）。
 * すでに送られて OS が配信を待っている通知までは取り消せない。
 */
export async function releasePushOnSignOut(timeoutMs = 3000): Promise<{ server: boolean; device: boolean }> {
  const result = { server: false, device: false };
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return result;
  try {
    const reg = await Promise.race([navigator.serviceWorker.getRegistration(), new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs))]);
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return { server: true, device: true };
    try {
      const res = await fetch('/api/pwa', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }), signal: AbortSignal.timeout(timeoutMs),
      });
      result.server = res.ok;
    } catch { /* 通信断でも端末側は外す */ }
    result.device = await sub.unsubscribe().catch(() => false);
  } catch { /* 外せなくてもログアウトは止めない */ }
  return result;
}

/**
 * ログインした直後に呼ぶ（2026-11-08）。この端末に残っている通知の購読が、いまの人のものでなければ外す。
 * （前の人がログアウトせずにセッション切れで替わった場合など）。いまの人のものなら、そのまま。
 */
export async function releaseForeignPushAfterSignIn(timeoutMs = 3000): Promise<'none' | 'kept' | 'released'> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return 'none';
  try {
    const reg = await Promise.race([navigator.serviceWorker.getRegistration(), new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs))]);
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return 'none';
    const res = await fetch('/api/pwa', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }), signal: AbortSignal.timeout(timeoutMs),
    });
    const body = res.ok ? await res.json().catch(() => ({})) : {};
    if (body.owned === true) return 'kept';
    await sub.unsubscribe().catch(() => false);
    return 'released';
  } catch { return 'none'; }
}
