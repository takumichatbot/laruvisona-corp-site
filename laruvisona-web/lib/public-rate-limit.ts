import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export type PublicRateResult = 'allowed' | 'limited' | 'unavailable';

// db は rpc が呼べるもの（今の形は Supabase、LARU アカウントの形は新しい DB の PostgREST。どちらも同じ書き方）
export async function claimPublicRate(
  db: Pick<SupabaseClient, 'rpc'> | { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  scope: string,
  identity: string,
  limit: number,
  windowSeconds = 3600,
): Promise<PublicRateResult> {
  const secret = process.env.PUBLIC_RATE_LIMIT_SECRET || process.env.ADMIN_SECRET || '';
  if (!secret || !/^[a-z0-9-]{1,40}$/.test(scope) || !identity || limit < 1 || limit > 1000
    || windowSeconds < 60 || windowSeconds > 86_400) {
    return 'unavailable';
  }
  const keyHash = createHmac('sha256', secret).update(`${scope}\0${identity}`).digest('hex');
  const result = await db.rpc('laruhp_public_claim_rate', {
    p_key_hash: keyHash,
    p_scope: scope,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (result.error || typeof result.data !== 'boolean') return 'unavailable';
  return result.data ? 'allowed' : 'limited';
}
