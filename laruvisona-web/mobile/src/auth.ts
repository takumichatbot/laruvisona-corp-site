import { createClient, type Session } from '@supabase/supabase-js';
import { CONFIG } from './config';
import { appStore, secureStore } from './store';
import { laruAuth } from './laru-auth';
import { LARU_SESSION_KEY, LaruAuthError } from './laru-auth-core';
import { dropLogin } from './keep';

/** LARU アカウント（larubot.tokyo）でログインするビルドか（src/config.ts の authMode） */
export const usesLaru = () => CONFIG.authMode === 'laru';

/*
  ログインの状態（2026-11-08・2 回目）
  ・端末の保存先は Keychain／Keystore（src/store.ts）。Web 版の cookie とは別のログイン状態。
  ・試作の 1 回目は Preferences（平文）に置いていた。残っていれば、起動時に安全な保存先へ移して消す。
*/
export const SESSION_KEY = 'app.session';
const LEGACY_KEY = 'laruhp.app.session';   // 1 回目（Preferences）の置き場所

export const supabase = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
  auth: { storage: secureStore, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: SESSION_KEY },
});

/**
 * 入れ直したあとに、前のログインへ勝手に戻らないようにする（2026-12-01）。
 * iOS の Keychain は、アプリを消しても残る（入れ直すと前の人のログイン情報が読めてしまう）。
 * アプリの保存領域（Preferences）は消えるので、そこに「入れた印」が無ければ、入れ直し（または初回）とみなして Keychain のログイン情報を消す。
 * ただし、このアプリの物が保存領域に既にあるなら、前の版からの更新（入れ直しではない）とみなし、ログインは消さずに印だけ付ける。
 */
const INSTALL_MARK = 'laruhp.app.installed';
export async function forgetSessionAfterReinstall(): Promise<boolean> {
  try {
    if (await appStore.get(INSTALL_MARK)) return false;
    const updated = (await appStore.keys()).some((k) => k.startsWith('laruhp.'));
    if (!updated) {
      await secureStore.removeItem(SESSION_KEY).catch(() => undefined);
      await secureStore.removeItem(`${SESSION_KEY}-code-verifier`).catch(() => undefined);
      await secureStore.removeItem(`${SESSION_KEY}-user`).catch(() => undefined);
      await secureStore.removeItem(LARU_SESSION_KEY).catch(() => undefined);
      await dropLogin();   // 「この iPhone に保存する」の控え
    }
    await appStore.set(INSTALL_MARK, '1');
    return !updated;
  } catch { return false; }
}

export async function migrateLegacySession(): Promise<void> {
  try {
    const old = await appStore.get(LEGACY_KEY);
    if (!old) return;
    if (!(await secureStore.getItem(SESSION_KEY))) await secureStore.setItem(SESSION_KEY, old);
    await appStore.remove(LEGACY_KEY);
  } catch { /* 移せなければ、平文の側は消してログインし直してもらう */ await appStore.remove(LEGACY_KEY).catch(() => undefined); }
}

export async function currentSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/** いまログインしている人（どちらの仕組みでも同じ形）。LARU は端末に控えた分だけを見る（通信しない） */
export async function currentAccount(): Promise<{ id: string; email: string } | null> {
  if (usesLaru()) return laruAuth.account();
  const s = await currentSession();
  return s ? { id: s.user.id, email: s.user.email ?? '' } : null;
}

/** LARU アカウントの、いまの会社（端末が持っている分。通信しない）。Supabase のときは null */
export function currentCompanyNow(): string | null {
  return usesLaru() ? laruAuth.companyNow() : null;
}

/**
 * API に付けるトークン。LARU は切れる 1 分前に更新する（更新は同時に 1 本だけ）。
 * null は「ログインが終わっている」だけ。通信できない・larubot が答えられないときは投げる（つながらないだけで、ログアウトの扱いにしない）
 */
export async function bearerToken(): Promise<string | null> {
  if (usesLaru()) {
    try { return await laruAuth.bearer(); } catch (e) {
      if (e instanceof LaruAuthError && e.code === 'login_required') return null;
      throw e;
    }
  }
  return (await currentSession())?.access_token ?? null;
}

/** 401 のときに 1 回だけ更新する。更新したあとが、呼び始めたときと別の人なら false（前の人の要求を次の人で通さない）。通信できないときは投げる */
export async function refreshFor(accountId: string): Promise<boolean> {
  if (usesLaru()) {
    const a = await laruAuth.current(true);
    return !!a && a.sub === accountId;
  }
  const { data, error } = await supabase.auth.refreshSession();
  return !error && data.session?.user.id === accountId;
}

/**
 * この端末だけのログアウト（Web や別の端末のログイン状態は終わらせない：scope=local）。
 * ・server：認証サーバーでこのログイン状態を終えられたか（'revoked'）、通信できず確かめられなかったか（'unknown'）
 * ・local：端末の認証情報を消せたか。サーバー側が確かめられなくても、端末からは必ず消す（前の利用者に勝手に戻らない）
 * 参考：https://supabase.com/docs/guides/auth/signout
 */
export async function signOutThisDevice(): Promise<{ local: boolean; server: 'revoked' | 'unknown' }> {
  if (usesLaru()) return laruAuth.logout();
  let server: 'revoked' | 'unknown' = 'unknown';
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (!error) server = 'revoked';
  } catch { /* 通信断など */ }
  let local = false;
  try {
    await secureStore.removeItem(SESSION_KEY);
    await secureStore.removeItem(`${SESSION_KEY}-code-verifier`).catch(() => undefined);
    await secureStore.removeItem(`${SESSION_KEY}-user`).catch(() => undefined);
    local = !(await secureStore.getItem(SESSION_KEY));
  } catch { local = false; }
  return { local, server };
}
