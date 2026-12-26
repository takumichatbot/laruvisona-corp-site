/*
  新しい版の知らせ（2026-12-26）。HP のサーバー（GET /api/app/version・lib/app-version.ts）に、いまストアで手に入る版と、これより古いと使えない版を聞く。
    newer … ホームに「新しい版があります」を出す（「あとで」を押したら、その版については、もう出さない）
    must …… 更新するまで使えない画面を出す（お金・データを正しく扱えないときだけ、サーバーが上げる）
    ok ……… 何も出さない。聞けなかった・形が違う・ブラウザで開いているときも同じ（知らせのために、アプリを止めない）
  この端末の版は、OS に入っている版（App.getInfo）。ストアのページは、サーバーの答えのうち、LARU のページの形のものだけを開く
*/
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { CONFIG } from './config';
import { appStore } from './store';
import { NO_UPDATE as NONE, updateOf, type Update } from './app-update-core';

/** 手元の見本（ブラウザで、画面の流れだけを確かめるとき）：window.__laruApp = { version: '1.0', platform: 'ios' } */
type Sample = { version: string; platform: 'ios' | 'android' };
const sample = (): Sample | null => (import.meta.env.MODE === 'debug-local' && import.meta.env.VITE_STORE_SAMPLE === '1' ? (globalThis as { __laruApp?: Sample }).__laruApp ?? null : null);

const LATER = 'update-later';
const EVERY_MS = 6 * 60 * 60_000;
let last: { at: number; got: Promise<Update> } | null = null;
/** いまの様子（6 時間は、前に聞いた答えを使う） */
export function readUpdate(): Promise<Update> {
  if (last && Date.now() - last.at < EVERY_MS) return last.got;
  const got = (async (): Promise<Update> => {
    try {
      const mine = sample() ?? (Capacitor.isNativePlatform() ? { version: (await App.getInfo()).version, platform: Capacitor.getPlatform() } : null);
      if (!mine) return NONE;
      const res = await fetch(`${CONFIG.apiBase}/api/app/version`, { cache: 'no-store' });   // ログインの前でも聞ける（札は付けない）
      if (!res.ok) throw new Error(String(res.status));
      return updateOf(mine.version, (await res.json() as Record<string, unknown>)[mine.platform]);
    } catch { last = null; return NONE; }     // つながらなかった：次に開いたときに、もう一度
  })();
  last = { at: Date.now(), got };
  return got;
}
/** ホームに出してよいか（「あとで」を押した版は、出さない） */
export async function offerUpdate(): Promise<Update | null> {
  const u = await readUpdate();
  return u.state === 'newer' && (await appStore.get(LATER).catch(() => null)) !== u.latest ? u : null;
}
export const updateLater = (u: Update): Promise<void> => appStore.set(LATER, u.latest).catch(() => undefined);
