import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/server';
import { configuredAppPushSender } from '@/lib/app-push-senders';

/**
 * アプリ（iOS／Android）への通知の送り側（2026-11-08・ストアアプリ試作。2026-12-02 に実際の送り手をつないだ）。
 * 送り手は lib/app-push-senders.ts（iOS は APNs、Android は FCM HTTP v1）。鍵（環境変数）が無い OS へは送らない。
 * 試験では偽の送り手を渡す（渡したときは、どちらの OS へも送る）。
 * 送り先は、その人に結び付いている端末トークンだけ（/api/app-push で、1 つのトークンは 1 人にだけ結び付く）。
 * 行き先（url）は相対パスだけを入れる（アプリ側も許可した形しか開かない：mobile/src/routes.ts）。
 * 端末側でもう使えないトークン（送り手が 'unregistered' を返す）は、結び付きを止める（disabled_at）。
 */
export type AppPushPayload = { title: string; body: string; url: string };
export type AppPushSender = (target: { token: string; platform: 'ios' | 'android' }, payload: AppPushPayload) => Promise<'sent' | 'unregistered'>;

export async function sendAppPushToUser(userId: string, payload: AppPushPayload, db: SupabaseClient = createServiceClient(), sender?: AppPushSender) {
  if (!payload.url.startsWith('/') || payload.url.startsWith('//')) throw new Error('relative url only');
  const configured = sender ? { send: sender, platforms: { ios: true, android: true } } : configuredAppPushSender();
  if (!configured) return { sent: 0, failed: 0, skipped: 0, unavailable: true };
  const { data, error } = await db.from('hp_app_push_tokens').select('id, token, platform').eq('user_id', userId).is('disabled_at', null);
  if (error) return { sent: 0, failed: 0, skipped: 0, error: error.message };
  let sent = 0, failed = 0, skipped = 0;
  for (const row of data ?? []) {
    const platform = row.platform as 'ios' | 'android';
    if (!configured.platforms[platform]) { skipped++; continue; }   // その OS の鍵が無い（送らない）
    try {
      const r = await configured.send({ token: row.token as string, platform }, payload);
      if (r === 'unregistered') { await db.from('hp_app_push_tokens').update({ disabled_at: new Date().toISOString() }).eq('id', row.id); failed++; }
      else sent++;
    } catch (e) {
      failed++;
      console.error('[app-push] 送れませんでした', platform, (e as Error)?.message?.slice(0, 80));
    }
  }
  return { sent, failed, skipped };
}
