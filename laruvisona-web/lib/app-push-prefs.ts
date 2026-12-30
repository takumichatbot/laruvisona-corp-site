// アプリの通知：種類ごとの受け取り（人ごと。新しい DB の 90 の 18：laruhp_push_prefs）。2026-12-18
// muted に入れた種類は、その人の端末へ出さない。表が無い DB（今の形の Supabase）では、どれも受け取る扱い（通知を止めない）
import type { SupabaseClient } from '@supabase/supabase-js';

/** 種類と、アプリの設定に出す名前（並び順もこのまま） */
export const PUSH_KINDS = [
  { kind: 'reception', service: 'call', label: '電話の受付' },
  { kind: 'booking', service: 'call', label: '予約（電話・チャット）' },
  { kind: 'needs_human', service: 'chat', label: 'チャットの担当者への知らせ' },
  { kind: 'form', service: 'chat', label: 'Web フォームの受付' },
  { kind: 'article_ready', service: 'seo', label: '記事ができた・もうすぐ公開（SEO・ブログ）' },
  { kind: 'hp_contact', service: 'hp', label: 'HP の問い合わせ' },
  { kind: 'hp_booking', service: 'hp', label: 'HP の予約' },
  { kind: 'hp_order', service: 'hp', label: 'HP の注文' },
] as const;
export type PushKind = (typeof PUSH_KINDS)[number]['kind'];
const KINDS = new Set<string>(PUSH_KINDS.map((k) => k.kind));
export const isPushKind = (v: unknown): v is PushKind => typeof v === 'string' && KINDS.has(v);

/** その人が止めている種類（読めないときは空＝どれも受け取る） */
export async function mutedKinds(db: SupabaseClient, userId: string): Promise<PushKind[]> {
  const { data, error } = await db.from('laruhp_push_prefs').select('muted').eq('user_id', userId).limit(1);
  if (error || !data?.length) return [];
  const m = (data[0] as { muted?: unknown }).muted;
  return Array.isArray(m) ? m.filter(isPushKind) : [];
}

/** この種類を止めている人（読めないときは、だれも止めていない扱い） */
export async function usersMuting(db: SupabaseClient, userIds: string[], kind: PushKind): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const { data, error } = await db.from('laruhp_push_prefs').select('user_id').in('user_id', userIds).contains('muted', [kind]);
  if (error) return new Set();
  return new Set((data ?? []).map((r) => String((r as { user_id: unknown }).user_id)));
}

export async function saveMuted(db: SupabaseClient, userId: string, muted: PushKind[]) {
  const list = [...new Set(muted.filter(isPushKind))];
  const { error } = await db.from('laruhp_push_prefs').upsert({ user_id: userId, muted: list }, { onConflict: 'user_id' });
  return error ? { error: error.message } : { ok: true as const, muted: list };
}
