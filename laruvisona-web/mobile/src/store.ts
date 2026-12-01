import { Preferences } from '@capacitor/preferences';
import { SecureStorage, KeychainAccess } from '@aparajita/capacitor-secure-storage';
import { Capacitor } from '@capacitor/core';

/*
  端末内の保存先（2026-11-08・2 回目）
  ・appStore：保存していない編集の控えなど（秘密ではない）。@capacitor/preferences。
  ・secureStore：ログインの情報（アクセストークン・更新トークン）。iOS は Keychain、Android は Keystore で暗号化した領域
    （@aparajita/capacitor-secure-storage）。iCloud キーチェーンへは同期しない。端末を初めて解錠したあとから読める（裏で更新するため）。
    ブラウザ（試験）では localStorage になる。ネイティブで使えないときは、平文の保存先へ黙って逃げない（例外のまま＝ログインを保てない）。
*/
export const appStore = {
  get: async (k: string) => (await Preferences.get({ key: k })).value,
  set: async (k: string, v: string) => { await Preferences.set({ key: k, value: v }); },
  remove: async (k: string) => { await Preferences.remove({ key: k }); },
  keys: async () => (await Preferences.keys()).keys,
};

let ready: Promise<void> | null = null;
function init() {
  ready ??= (async () => {
    await SecureStorage.setKeyPrefix('laruhp.');
    await SecureStorage.setSynchronize(false);
    await SecureStorage.setDefaultKeychainAccess(KeychainAccess.afterFirstUnlockThisDeviceOnly);
  })();
  return ready;
}
export const secureStore = {
  getItem: async (k: string) => { await init(); return SecureStorage.getItem(k); },
  setItem: async (k: string, v: string) => { await init(); await SecureStorage.setItem(k, v); },
  removeItem: async (k: string) => { await init(); await SecureStorage.removeItem(k); },
};
export const isNative = () => Capacitor.isNativePlatform();
