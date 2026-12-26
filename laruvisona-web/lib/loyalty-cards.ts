import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { appUrlFallback } from '@/lib/site-origin';
import { loyaltyTokenHash, type LoyaltyCardCommand } from '@/lib/loyalty-contract';

/**
 * ポイントカードの、発行したあとの 1 枚への操作（取り消す・特典を渡して 0 から・QR コードの出し直し・直す・消す）。2026-12-27
 * 前は「押す」しか無く、たまったカードはそのまま止まり（次の回を始められない）、押しまちがいも、名前のまちがいも直せず、消すこともできなかった。
 * 「押す」は、これまでどおり DB の関数（laruhp_loyalty_add_stamp）。ここは、数が変わっていないときだけ書く（2 台で同時に押しても、ずれない）
 */
export type LoyaltyCard = { id: string; site_id: string; customer_name: string; stamps: number; max_stamps: number; reward: string };
export type LoyaltyRules = { maxStamps: number; reward: string; cardName: string };
export type CardResult = { ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string };

const no = (status: number, error: string): CardResult => ({ ok: false, status, error });
const failed = no(500, '処理を完了できませんでした。時間をおいてもう一度お試しください');
const moved = no(409, 'ほかの端末で、スタンプの数が変わりました。画面を読み込み直してから、もう一度お試しください');

/** お店が決めた「カードの内容」（保存していないときは、初めの値） */
export function loyaltyRules(settings: unknown): LoyaltyRules {
  const raw = (settings as Record<string, unknown> | null)?.loyalty_config;
  const c = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const word = (v: unknown, max: number, fallback: string) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : fallback);
  return {
    maxStamps: Number.isInteger(c.maxStamps) && Number(c.maxStamps) >= 1 && Number(c.maxStamps) <= 50 ? Number(c.maxStamps) : 10,
    reward: word(c.reward, 200, '特典プレゼント'), cardName: word(c.cardName, 80, 'スタンプカード'),
  };
}

/** お客さまに渡すカードの URL。管理画面（/laruHP/…）の外に置く：ホーム画面に足したときに、LARU HP の管理画面が開かないように */
export const cardUrlOf = (id: string, token: string) => `${appUrlFallback()}/hp/card/${id}?token=${encodeURIComponent(token)}`;
export const newCardToken = () => randomBytes(32).toString('base64url');

export async function changeCard(db: SupabaseClient, card: LoyaltyCard, rules: LoyaltyRules, command: Exclude<LoyaltyCardCommand, { action: 'stamp' }>): Promise<CardResult> {
  const cards = db.from('loyalty_cards');
  if (command.action === 'undo') {
    if (card.stamps < 1) return no(409, '取り消せるスタンプがありません');
    const r = await cards.update({ stamps: card.stamps - 1, completed_at: null }).eq('id', card.id).eq('stamps', card.stamps).select('id');
    return r.error ? failed : r.data?.length ? { ok: true, body: { stamps: card.stamps - 1, maxStamps: card.max_stamps } } : moved;
  }
  if (command.action === 'redeem') {
    if (card.stamps < card.max_stamps) return no(409, 'まだ、たまっていません');
    // 次の回は、いまの「カードの内容」で始める
    const r = await cards.update({ stamps: 0, completed_at: null, max_stamps: rules.maxStamps, reward: rules.reward, card_name: rules.cardName }).eq('id', card.id).eq('stamps', card.stamps).select('id');
    return r.error ? failed : r.data?.length ? { ok: true, body: { stamps: 0, maxStamps: rules.maxStamps, reward: rules.reward } } : moved;
  }
  if (command.action === 'reissue') {
    const token = newCardToken();
    const r = await cards.update({ public_token_hash: loyaltyTokenHash(token) }).eq('id', card.id).select('id');
    return r.error || !r.data?.length ? failed : { ok: true, body: { cardUrl: cardUrlOf(card.id, token) } };
  }
  const r = await cards.update({ customer_name: command.customerName, customer_phone: command.customerPhone || null }).eq('id', card.id).select('id');
  return r.error || !r.data?.length ? failed : { ok: true, body: {} };
}
