import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { CONFIG } from './config';
import { secureStore } from './store';
import { createLaruAuth, LaruAuthError, type HttpResult, type LaruHttp } from './laru-auth-core';
import { SCREENS_CLIENT } from './laru-screens';

/*
  LARU アカウントのログインを、アプリにつなぐ所（2026-12-15）。決まりは src/laru-auth-core.ts。
  ・larubot への通信は、端末ではネイティブの HTTP（CapacitorHttp）。WebView から larubot を呼ばないので CORS は要らない
    （fetch・XHR の置き換えは capacitor.config.ts で切ったまま。ここだけ明示して使う）
  ・ブラウザ（手元の試験）では fetch（CSP の connect-src に larubot のオリジンを入れる。vite.config.ts）
  ・保存先は Keychain／Keystore（src/store.ts の secureStore）
  ・X-LARU-Client：アプリが分かる「画面の記述」の版を知らせる（larubot の 23 回目の返事の 2-3 の 4。無くても動く）。
    端末ではネイティブの HTTP なので、larubot の CORS の設定には関わらない
*/
function parse(text: unknown): Record<string, unknown> | null {
  if (text && typeof text === 'object') return text as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) return null;
  try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; }
}

/** 429 の Retry-After（秒）。大文字・小文字は、端末によって違う */
function retryAfterOf(status: number, header: (name: string) => string | null | undefined): { retryAfter?: number } {
  if (status !== 429 && status !== 503) return {};
  const n = Number(header('retry-after'));
  return Number.isFinite(n) && n > 0 && n <= 3600 ? { retryAfter: Math.ceil(n) } : {};
}
const http: LaruHttp = async (method, path, o = {}) => {
  const url = `${CONFIG.larubotBase}${path}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  // ブラウザ（手元の試験）では、手元の偽の larubot にだけ付ける（本物の larubot の CORS に、この名前が無いと、通信そのものが止まるため）
  if (Capacitor.isNativePlatform() || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(CONFIG.larubotBase)) headers['X-LARU-Client'] = SCREENS_CLIENT;
  if (o.bearer) headers.Authorization = `Bearer ${o.bearer}`;
  if (o.json) headers['Content-Type'] = 'application/json';
  if (o.form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  try {
    if (Capacitor.isNativePlatform()) {
      // 画面の口の実行（/app/ への POST・PUT など）は、時間のかかるものがある（競合の分析 1〜2 分・WordPress の確かめ 45 秒・名刺の読み取り・AI の下書き。
      // larubot の 32 回目の 1-6）。記事の本文の AI（手直し 5〜20 秒・画像 10〜30 秒。35 回目の 5 章）も。待ち時間を 130 秒にする。ほかは 20 秒
      const long = method !== 'GET' && (/\/app\//.test(path) || /\/seo\/articles\/[^/]+\/ai\/(rewrite|image)$/.test(path));
      const r = await CapacitorHttp.request({ method, url, headers, data: o.json ?? o.form, responseType: 'text', connectTimeout: 15_000, readTimeout: long ? 130_000 : 20_000 });
      const headers2 = (r.headers ?? {}) as Record<string, string>;
      return { status: r.status, data: parse(r.data), ...retryAfterOf(r.status, (name) => headers2[Object.keys(headers2).find((k) => k.toLowerCase() === name) ?? '']) } satisfies HttpResult;
    }
    const body = o.json ? JSON.stringify(o.json) : o.form ? new URLSearchParams(o.form).toString() : undefined;
    const r = await fetch(url, { method, headers, body, cache: 'no-store' });
    return { status: r.status, data: parse(await r.text()), ...retryAfterOf(r.status, (name) => r.headers.get(name)) };
  } catch {
    throw new LaruAuthError('network');
  }
};

export const laruAuth = createLaruAuth({
  http,
  store: {
    get: (k) => secureStore.getItem(k),
    set: (k, v) => secureStore.setItem(k, v),
    remove: (k) => secureStore.removeItem(k),
  },
});
