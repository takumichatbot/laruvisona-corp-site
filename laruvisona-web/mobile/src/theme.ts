/*
  見た目（ホワイト／ダーク）。2026-12-14
  ・標準はホワイト（端末がダークモードでもホワイト）。設定で「ダーク」「端末に合わせる」を選べる。
  ・選んだものはこの端末に残す（アカウントには結びつけない。秘密ではない）。
  ・アプリでは、時刻や電池の表示（ステータスバー）の文字色も合わせる。ブラウザ（試験）では何もしない。
*/
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { appStore } from './store';

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'laru.app.theme';
let pref: ThemePref = 'light';
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export const themePref = () => pref;
export function effectiveTheme(): 'light' | 'dark' {
  return pref === 'system' ? (media?.matches ? 'dark' : 'light') : pref;
}

function apply() {
  const t = effectiveTheme();
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
  if (Capacitor.isNativePlatform()) {
    // Style.Light＝明るい背景用（暗い文字）、Style.Dark＝暗い背景用（明るい文字）
    void StatusBar.setStyle({ style: t === 'dark' ? Style.Dark : Style.Light }).catch(() => undefined);
  }
}

/** 起動のとき：残してある設定を読んで当てる（読めなければ標準のホワイト） */
export async function loadTheme(): Promise<void> {
  try {
    const v = await appStore.get(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') pref = v;
  } catch { /* 読めなければ標準のまま */ }
  apply();
  media?.addEventListener?.('change', () => { if (pref === 'system') apply(); });
}

export async function setTheme(p: ThemePref): Promise<void> {
  pref = p;
  apply();
  try { await appStore.set(KEY, p); } catch { /* 残せなくても、この起動の間は当たっている */ }
}
