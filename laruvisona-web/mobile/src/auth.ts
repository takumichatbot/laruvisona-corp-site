import { createClient, type Session } from '@supabase/supabase-js';
import { Preferences } from '@capacitor/preferences';
import { CONFIG } from './config';

/* セッションは端末の保存領域へ（Web 版の cookie とは別。同じアカウントで、別のログイン状態）。
   試作では @capacitor/preferences（iOS: UserDefaults、Android: SharedPreferences）。
   本番では Keychain／Keystore を使う保存先に替える（docs の残課題）。 */
const storage = {
  getItem: async (key: string) => (await Preferences.get({ key })).value,
  setItem: async (key: string, value: string) => { await Preferences.set({ key, value }); },
  removeItem: async (key: string) => { await Preferences.remove({ key }); },
};

export const supabase = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
  auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'laruhp.app.session' },
});

export async function currentSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  return data.session;
}
