/*
  電話で受けた、メールアドレスの無いお客さまへのお知らせ（ショートメッセージ）。2026-12-28（larubot の「Web の返事 20」）

  送るのは larubot（電話番号の持ち主が、通話の中で「送ってよい」と答えた方だけ）。HP は、日時が変わった・取り消された・前の日になった、を伝える
  ・予約を取ったすぐあとのメッセージは、larubot が自分で送る。メールアドレスのある方には、HP がメールを送るので、頼まない
  ・答えが「送れたか分からない（unknown）」のときは、もう頼まない（同じ文が 2 通届かないように）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { LarubotApiError, hpServerClientFromEnv, type HpServerClient } from '../laru-auth/hp-server-client';
import { manageUrl } from './short-link';
import { siteCompany } from './staff-calendar';

export type SmsKind = 'changed' | 'cancelled' | 'reminder';
export type SmsDeps = { larubot?: Pick<HpServerClient, 'sms'> | null };
type Db = Pick<SupabaseClient, 'from' | 'rpc'>;
type Who = { id: string; email?: string | null; phone?: string | null; service_name: string; staff_name: string; starts_at: string };
const jst = (iso: string): string => `${new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`;

/** AI の電話が受けた予約の、通話の番号（ref）。電話でない・番号が無ければ '' */
async function callRef(db: Db, site: string, id: string): Promise<string> {
  const r = await db.from('hp_booking_events').select('snapshot').eq('site_id', site).eq('appointment_id', id).eq('revision', 1).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  const s = (r.data?.snapshot ?? {}) as { via?: unknown; ref?: unknown };
  return s.via === 'call' && typeof s.ref === 'string' ? s.ref : '';
}
/** done：頼んだ（か、送れない決まりの方だった）・none：この方には送るものが無い・later：いまは頼めない（あとで、もう一度） */
export async function smsNotice(db: Db, site: string, a: Who, kind: SmsKind, d: SmsDeps = {}): Promise<'done' | 'none' | 'later'> {
  if (a.email || !a.phone) return 'none';
  try {
    const ref = await callRef(db, site, a.id);
    if (!ref) return 'none';
    const larubot = d.larubot === undefined ? hpServerClientFromEnv() : d.larubot, cid = larubot ? await siteCompany(db, site) : null;
    if (!larubot || !cid) return 'none';
    const url = manageUrl(a.id), r = await larubot.sms(cid, { ref, kind, when: jst(a.starts_at), service: a.service_name, staff: a.staff_name, ...(url ? { url } : {}) });
    if (r.status !== 'sent' && r.status !== 'already') console.warn('[scheduling] お客さまへのメッセージが、送れたか分かりません', site, a.id, kind, r.status);
    return 'done';
  } catch (e) {
    const known = e instanceof LarubotApiError;
    console.warn('[scheduling] お客さまへのメッセージを頼めません', site, a.id, kind, known ? `${e.status} ${e.code}` : (e as Error)?.message);
    // 送れない決まりの方（送ってよいと伺っていない・携帯の番号ではない・上限など）：何度頼んでも同じ
    return known && e.status >= 400 && e.status < 500 && e.status !== 429 ? 'done' : 'later';
  }
}
