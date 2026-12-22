/*
  写真の置き場所の見張り（起動のあとと、6 時間ごと。/api/cron/config-check から）。2026-12-22
  ・本当に置いて読めるか（lib/storage.ts の probeStorage）。使えなければ、運営（ADMIN_EMAIL）へ 1 日 1 通まで知らせる
    （写真を上げられない・公開中の写真が出ないことに、お客さまより先に気づくため。鍵や接続先は、メールにもログにも書かない）
  ・Supabase Storage を置き場所にしている間（S3 に移すまで）：Supabase の無料の枠は、データベースへの要求が 1 週間少ないと、置き場所ごと止まる
    （https://supabase.com/docs/guides/platform/free-project-pausing）。本番のデータベースは別の所へ移したので、ここで軽い読み取りをしておく
    S3 に替えたあとも、前の写真の URL が残っているもの（書き出した HTML・送ったメールなど）のために続ける。やめるときは LARUHP_OLD_STORAGE=off
*/
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { accountModeOrInvalid } from './hp-account/mode';
import { tellOperator } from './ops-alert';
import { probeStorage, storageFrom, type BucketApi } from './storage';

export type StorageWatch = { storage: 'ok' | 'read_only' | 'error'; oldDb: 'ok' | 'error' | 'not_used' };

/** 前の置き場所の Supabase のデータベースを、1 件だけ読む（数えるだけ。中身は読まない）。今の形（Supabase が本番の DB）のときは何もしない */
async function wakeSupabase(env: NodeJS.ProcessEnv, connect: (url: string, key: string) => Pick<SupabaseClient, 'from'>): Promise<StorageWatch['oldDb']> {
  if (env.LARUHP_OLD_STORAGE === 'off' || accountModeOrInvalid(env) === 'supabase' || !env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return 'not_used';
  try {
    const { error } = await connect(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY).from('sites').select('id', { count: 'exact', head: true });
    return error ? 'error' : 'ok';
  } catch { return 'error'; }
}

/** 運営へ：写真の置き場所が使えない */
const alertStorage = (db: SupabaseClient, state: string, why: string, env: NodeJS.ProcessEnv) => tellOperator(db, {
  key: 'storage', subject: 'LARU HP の写真の置き場所が使えません',
  lines: [
    `${state === 'read_only' ? '写真を読むことはできますが、新しく置けません' : '写真を置くことも、読むこともできません'}。お客さまのサイトの写真に関わるので、早めに確かめてください。`,
    `わけ：${why || '不明'}`,
    '置き場所が Supabase のときは、Supabase の画面で、プロジェクトが止まっていないか（Paused）・容量がいっぱいでないかを見てください。止まっていれば「Resume project」で戻ります。',
  ],
}, env);

export async function watchStorage(db: SupabaseClient, env: NodeJS.ProcessEnv = process.env, deps: {
  bucket?: () => BucketApi; connect?: Parameters<typeof wakeSupabase>[1]; waitMs?: number;
} = {}): Promise<StorageWatch> {
  let state: StorageWatch['storage'] = 'error', why = '';
  try {
    const r = await probeStorage((deps.bucket ?? (() => storageFrom(db, 'site-images', env)))(), deps.waitMs);
    state = r.state; why = r.why;
  } catch (e) { why = e instanceof Error ? e.message : 'error'; }
  const oldDb = await wakeSupabase(env, deps.connect ?? ((url, key) => createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })));
  if (state !== 'ok') console.error('[storage-watch] 写真の置き場所', state, why, `知らせ=${await alertStorage(db, state, why, env)}`);
  return { storage: state, oldDb };
}
