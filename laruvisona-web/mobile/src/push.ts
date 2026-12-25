import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { api } from './api';
import { appStore } from './store';

/*
  アプリの通知（APNs／FCM の端末トークン）。2026-11-08・2 回目
  ・受け取るのは、利用者が「この端末で受付の通知を受け取る」を選んだときだけ（アカウントごと・端末ごと）。
  ・端末トークンは「この端末」。サーバーでは、最後に登録した 1 人だけに結び付ける（/api/app-push：1 回の処理で前の人の結び付きを外す）。
  ・ログアウトの前に、この端末の結び付きを外す。選んでいない人がログインしたら、前の人の結び付きが残っていないよう外す。
  ・実際の配送はサーバー（lib/app-push-senders.ts：iOS は APNs、Android は FCM）。鍵の無い OS へは送らない。
    そのときは申し込みを出さない（GET /api/app-push が { ios, android } を返す。2026-12-02）。登録（register）も呼ばない。
*/
const OPT = (accountId: string) => `laruhp.app.push.optin:${accountId}`;
const TOKEN = 'laruhp.app.push.token';
const native = () => Capacitor.isNativePlatform();
/**
 * 手元の見本（ブラウザで、画面の流れだけを確かめるとき）。debug-local で VITE_STORE_SAMPLE=1 のビルドに、window.__laruPush があるときだけ使う。
 * release には入らない（MODE で分けているので、ビルドのときに消える）
 */
type PushSample = { enabled?: boolean; blocked?: boolean; allow?: boolean };
const sample = (): PushSample | null => (import.meta.env.MODE === 'debug-local' && import.meta.env.VITE_STORE_SAMPLE === '1' ? (window as unknown as { __laruPush?: PushSample }).__laruPush ?? null : null);
const platform = () => (Capacitor.getPlatform() === 'ios' ? 'ios' : 'android');

function obtainToken(timeoutMs = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    void PushNotifications.addListener('registration', (t) => { clearTimeout(timer); resolve(t.value); });
    void PushNotifications.addListener('registrationError', (e) => { clearTimeout(timer); reject(new Error(String(e.error))); });
    void PushNotifications.register();
  });
}
const withTimeout = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);

/** サーバーが、この端末の OS へ通知を送れるか（鍵があるか）。確かめられなければ送れないとみなす。
    Android は、Firebase の設定を入れてビルドしたアプリでなければ登録しない（vite.config.ts の VITE_ANDROID_FCM） */
async function serverCanSend(): Promise<boolean> {
  if (platform() === 'android' && import.meta.env.VITE_ANDROID_FCM !== '1') return false;
  try { return (await api('/api/app-push'))[platform()] === true; } catch { return false; }
}

/**
 * reason：browser＝ブラウザ（アプリではない）・not_ready＝サーバーがこの OS へまだ送れない（画面は通知の欄を出さない）
 * blocked：端末の「設定」で、このアプリの通知が止められている（アプリからは、もう許可を求められない。設定を開いて直してもらう）
 */
export async function pushStatus(accountId: string): Promise<{ supported: boolean; enabled: boolean; blocked: boolean; reason: 'browser' | 'not_ready' | null }> {
  const s = sample(); if (s && accountId) return { supported: true, enabled: !!s.enabled, blocked: !!s.blocked, reason: null };
  if (!native() || !accountId) return { supported: false, enabled: false, blocked: false, reason: 'browser' };
  if (!(await serverCanSend())) return { supported: false, enabled: false, blocked: false, reason: 'not_ready' };
  const [opt, blocked] = await Promise.all([appStore.get(OPT(accountId)).catch(() => null), pushBlocked()]);
  return { supported: true, enabled: opt === '1' && !blocked, blocked, reason: null };
}
export async function pushBlocked(): Promise<boolean> {
  return (await PushNotifications.checkPermissions().catch(() => null))?.receive === 'denied';
}
/** 端末の「設定」の、このアプリの所を開く（iPhone だけ。Android は、言葉で案内する） */
export const canOpenSettings = () => Capacitor.getPlatform() === 'ios' || Capacitor.getPlatform() === 'android';

export async function pushEnable(accountId: string): Promise<{ ok: boolean; message: string; blocked?: boolean }> {
  const s = sample(); if (s && accountId) { s.enabled = !!s.allow; s.blocked = !s.allow; return s.allow ? { ok: true, message: 'この端末で、通知を受け取ります。' } : { ok: false, blocked: true, message: '' }; }
  if (!native() || !accountId) return { ok: false, message: 'この画面では通知を使えません。' };
  if (!(await serverCanSend())) return { ok: false, message: 'この端末への通知は、まだ使えません。' };
  const perm = await PushNotifications.requestPermissions().catch(() => ({ receive: 'denied' as const }));
  if (perm.receive !== 'granted') return { ok: false, blocked: true, message: '' };   // わけと直し方は、画面が出す（設定を開くボタンと一緒に）
  try {
    const token = await obtainToken();
    await api('/api/app-push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, platform: platform() }) });
    await appStore.set(TOKEN, token);
    await appStore.set(OPT(accountId), '1');
    return { ok: true, message: 'この端末で、通知を受け取ります。' };
  } catch {
    return { ok: false, message: '通知の登録ができませんでした（受け取る設定にはなっていません）。時間をおいてもう一度お試しください。' };
  }
}

/** この端末で受け取るのをやめる。サーバーの結び付きを外せたときだけ、やめたことにする（外せないのに「届きません」と言わない） */
export async function pushDisable(accountId: string): Promise<{ ok: boolean; message: string }> {
  if (!native() || !accountId) return { ok: false, message: 'この画面では通知を使えません。' };
  try {
    const token = await appStore.get(TOKEN);
    if (token) await api('/api/app-push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    await appStore.remove(OPT(accountId));
    // Android（FCM）：端末の登録そのものも消す（オンにするまで、また作らない）。次にオンにしたときは、新しい登録になる
    if (platform() === 'android') { await PushNotifications.unregister().catch(() => undefined); await appStore.remove(TOKEN).catch(() => undefined); }
    return { ok: true, message: 'この端末では、通知を受け取りません。' };
  } catch {
    return { ok: false, message: '通知を止められませんでした。電波の良い所で、もう一度お試しください。' };
  }
}

/**
 * Android：通知のチャンネル（端末の「設定」に出る名前と、鳴り方・出方）。アプリの起動のたびに呼ぶ（同じ id なら、利用者が変えた設定はそのまま）。
 * id は AndroidManifest.xml の default_notification_channel_id と同じ。Firebase の設定の無いビルド・iPhone・ブラウザでは何もしない
 */
export const PUSH_CHANNEL = { id: 'laru_default', name: 'お知らせ', description: '電話の受付・チャット・予約・お問い合わせなどのお知らせ', importance: 4 } as const;
export async function pushChannel(): Promise<void> {
  if (!native() || Capacitor.getPlatform() !== 'android' || import.meta.env.VITE_ANDROID_FCM !== '1') return;
  await PushNotifications.createChannel({ ...PUSH_CHANNEL }).catch(() => undefined);
}

/** ログインのあと：選んだ人なら結び付け直す。選んでいない人なら、この端末に残る前の人の結び付きを外す */
export async function pushAfterLogin(accountId: string): Promise<void> {
  if (!native()) return;
  try {
    const token = await appStore.get(TOKEN);
    if ((await appStore.get(OPT(accountId))) === '1' && await serverCanSend()) {
      const t = await obtainToken().catch(() => token);
      if (t) { await api('/api/app-push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t, platform: platform() }) }); await appStore.set(TOKEN, t); }
    } else if (token) {
      await api('/api/app-push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    }
  } catch { /* 次のログインでもう一度 */ }
}

/** ログアウトの前：この端末の結び付きを外す（待つのは少しだけ。外せなくても、次の人のログインで外す） */
export async function pushBeforeLogout(): Promise<void> {
  if (!native()) return;
  const token = await appStore.get(TOKEN).catch(() => null);
  if (!token) return;
  await withTimeout(api('/api/app-push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }), 3000).catch(() => undefined);
}

/** 開いているときに通知が届いた（画面の上に出るのと同時に、いまの画面を新しくするため） */
export function onPushArrive(cb: () => void) {
  if (!native()) return;
  void PushNotifications.addListener('pushNotificationReceived', () => cb());
}

/** 通知を押して開いたとき：行き先（相対パス）だけを渡す。どこへ開くかは routes.ts が決める */
export function onPushTap(cb: (url: unknown) => void) {
  if (!native()) return;
  void PushNotifications.addListener('pushNotificationActionPerformed', (a) => cb((a.notification.data as Record<string, unknown> | undefined)?.url));
}
