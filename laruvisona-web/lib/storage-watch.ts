/*
  写真の置き場所の見張り（起動のあとと、6 時間ごと。/api/cron/config-check から）。2026-12-22
  ・本当に置いて読めるか（lib/storage.ts の probeStorage）。使えなければ、運営（ADMIN_EMAIL）へ 1 日 1 通まで知らせる
    （写真を上げられない・公開中の写真が出ないことに、お客さまより先に気づくため。鍵や接続先は、メールにもログにも書かない）
  ・Supabase Storage を置き場所にしている間（S3 に移すまで）：Supabase の無料の枠は、データベースへの要求が 1 週間少ないと、置き場所ごと止まる
    （https://supabase.com/docs/guides/platform/free-project-pausing）。本番のデータベースは別の所へ移したので、ここで軽い読み取りをしておく
*/
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { accountModeOrInvalid } from './hp-account/mode';
import { claimPublicRate } from './public-rate-limit';
import { probeStorage, storageFrom, storageProvider, type BucketApi } from './storage';

export type StorageWatch = { storage: 'ok' | 'read_only' | 'error'; oldDb: 'ok' | 'error' | 'not_used' };

/** 置き場所の Supabase のデータベースを、1 件だけ読む（数えるだけ。中身は読まない）。S3 のとき・今の形のときは何もしない */
async function wakeSupabase(env: NodeJS.ProcessEnv, connect: (url: string, key: string) => Pick<SupabaseClient, 'from'>): Promise<StorageWatch['oldDb']> {
  if (storageProvider(env) !== 'supabase' || accountModeOrInvalid(env) === 'supabase' || !env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return 'not_used';
  try {
    const { error } = await connect(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY).from('sites').select('id', { count: 'exact', head: true });
    return error ? 'error' : 'ok';
  } catch { return 'error'; }
}

async function tellOperator(db: SupabaseClient, state: string, why: string, env: NodeJS.ProcessEnv): Promise<'sent' | 'suppressed' | 'unavailable'> {
  const to = (env.ADMIN_EMAIL || '').split(',').map((v) => v.trim()).filter(Boolean)[0];
  if (!to || !env.RESEND_API_KEY) return 'unavailable';
  const rate = await claimPublicRate(db, 'ops-storage-alert', 'site-images', 1, 86_400);
  if (rate !== 'allowed') return rate === 'limited' ? 'suppressed' : 'unavailable';
  const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  const what = state === 'read_only' ? '写真を読むことはできますが、新しく置けません' : '写真を置くことも、読むこともできません';
  try {
    const sent = await new Resend(env.RESEND_API_KEY).emails.send({
      from: 'LARU HP <noreply@laruvisona.jp>', to, subject: '【要確認】LARU HP の写真の置き場所が使えません',
      html: `<p>${what}。お客さまのサイトの写真に関わるので、早めに確かめてください。</p>
<p>確かめた時刻：${esc(new Date(Date.now() + 9 * 3600_000).toISOString().replace('T', ' ').slice(0, 16))}（日本時間）<br>わけ：${esc(why || '不明')}</p>
<p>置き場所が Supabase のときは、Supabase の画面で、プロジェクトが止まっていないか（Paused）・容量がいっぱいでないかを見てください。止まっていれば「Resume project」で戻ります。</p>
<p>このお知らせは、1 日に 1 通までです。</p>`,
    });
    return sent.error ? 'unavailable' : 'sent';
  } catch { return 'unavailable'; }
}

export async function watchStorage(db: SupabaseClient, env: NodeJS.ProcessEnv = process.env, deps: {
  bucket?: () => BucketApi; connect?: Parameters<typeof wakeSupabase>[1]; waitMs?: number;
} = {}): Promise<StorageWatch> {
  let state: StorageWatch['storage'] = 'error', why = '';
  try {
    const r = await probeStorage((deps.bucket ?? (() => storageFrom(db, 'site-images', env)))(), deps.waitMs);
    state = r.state; why = r.why;
  } catch (e) { why = e instanceof Error ? e.message : 'error'; }
  const oldDb = await wakeSupabase(env, deps.connect ?? ((url, key) => createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })));
  if (state !== 'ok') console.error('[storage-watch] 写真の置き場所', state, why, `知らせ=${await tellOperator(db, state, why, env)}`);
  return { storage: state, oldDb };
}
