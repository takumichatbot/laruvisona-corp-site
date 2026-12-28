/* AI の予約の口（/api/laru/v1/companies/{cid}/booking…）の、名乗りの確かめと、断りの形。2026-12-28 */
import { NextResponse } from 'next/server';
import { postgrestConfigFromEnv, serviceDb } from '../db/postgrest';
import { serviceCaller } from '../laru-auth/service-call';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BookingFail } from './ai-booking';
import { readBody } from './server';

export const BOOKING_SCOPE = 'hp.booking';
export type AiCall = { db: SupabaseClient; cid: string; query: URLSearchParams; body: () => Promise<Record<string, unknown>> };
const HEAD = { 'Cache-Control': 'no-store' };
/** code：機械が見る名前・message：そのまま読み上げてもよい日本語 */
export async function aiBookingRoute(req: Request, rawCid: string, run: (c: AiCall) => Promise<{ status?: number; body: unknown }>): Promise<Response> {
  const cid = rawCid, who = await serviceCaller(req, cid, BOOKING_SCOPE);
  if (!who.ok) return who.response;
  const pg = postgrestConfigFromEnv();
  if (!pg) return NextResponse.json({ code: 'not_found' }, { status: 404, headers: HEAD });
  try {
    const r = await run({ db: serviceDb(pg) as unknown as SupabaseClient, cid, query: new URL(req.url).searchParams, body: async () => { try { return await readBody(req); } catch { throw new BookingFail(400, 'invalid', '送った中身を読めませんでした（JSON で送ってください）'); } } });
    return NextResponse.json(r.body, { status: r.status ?? 200, headers: HEAD });
  } catch (e) {
    if (e instanceof BookingFail) return NextResponse.json({ code: e.code, message: e.say, ...e.extra }, { status: e.status, headers: HEAD });
    console.error('[ai-booking]', e instanceof Error ? `${e.name} ${e.message}`.slice(0, 160) : 'unknown');
    return NextResponse.json({ code: 'unavailable', message: '予約の情報を確かめられませんでした。少し時間をおいてください' }, { status: 503, headers: HEAD });
  }
}
