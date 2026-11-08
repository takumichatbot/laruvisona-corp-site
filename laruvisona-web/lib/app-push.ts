import { createServiceClient } from '@/lib/supabase/server';

/**
 * アプリ（iOS／Android）への通知の送り側（2026-11-08・ストアアプリ試作）。
 * 送り手（APNs／FCM）は差し替え式。鍵の設定と実際の配送は未実装（今回は送らない）。試験では偽の送り手を渡す。
 * 送り先は、その人に結び付いている端末トークンだけ（/api/app-push で、1 つのトークンは 1 人にだけ結び付く）。
 * 行き先（url）は相対パスだけを入れる（アプリ側も許可した形しか開かない：mobile/src/routes.ts）。
 */
export type AppPushPayload = { title: string; body: string; url: string };
export type AppPushSender = (target: { token: string; platform: 'ios' | 'android' }, payload: AppPushPayload) => Promise<'sent' | 'unregistered'>;
type Db = ReturnType<typeof createServiceClient>;

const notConfigured: AppPushSender = async () => { throw new Error('app push sender is not configured'); };

export async function sendAppPushToUser(userId: string, payload: AppPushPayload, db: Db = createServiceClient(), sender: AppPushSender = notConfigured) {
  if (!payload.url.startsWith('/') || payload.url.startsWith('//')) throw new Error('relative url only');
  const { data, error } = await db.from('hp_app_push_tokens').select('id, token, platform').eq('user_id', userId).is('disabled_at', null);
  if (error) return { sent: 0, failed: 0, error: error.message };
  let sent = 0, failed = 0;
  for (const row of data ?? []) {
    try {
      const r = await sender({ token: row.token as string, platform: row.platform as 'ios' | 'android' }, payload);
      if (r === 'unregistered') { await db.from('hp_app_push_tokens').update({ disabled_at: new Date().toISOString() }).eq('id', row.id); failed++; }
      else sent++;
    } catch { failed++; }
  }
  return { sent, failed };
}
