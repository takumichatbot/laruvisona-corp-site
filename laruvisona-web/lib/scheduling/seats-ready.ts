/*
  DB に、予約の人数と席の表（90_newdb_changes.sql の 21）が当たっているか。2026-12-28
  先にサーバーを出して、あとから DB に足す。足すまでは、設定の画面に新しい項目を出さず、保存も受けない（いままでの予約は、どちらの形でも動く）
*/
import type { SupabaseClient } from '@supabase/supabase-js';

type Db = Pick<SupabaseClient, 'from'>;
let ready = false, asked = 0;
/** 一度「ある」と分かれば、もう聞かない。無いうちは、1 分に 1 回だけ聞く */
export async function seatsReady(db: Db, now = Date.now()): Promise<boolean> {
  if (ready || now - asked < 60_000) return ready;
  const r = await db.from('hp_appointments').select('party').limit(1);
  // 列が無い（42703・PGRST204）とき以外の失敗は、分からないまま（すぐ、もう一度聞けるように、控えない）
  if (!r.error) ready = true; else if (['42703', 'PGRST204'].includes(r.error.code ?? '')) asked = now;
  return ready;
}
/** 検査のために、控えを空にする */
export const forgetSeatsReady = (): void => { ready = false; asked = 0; };
