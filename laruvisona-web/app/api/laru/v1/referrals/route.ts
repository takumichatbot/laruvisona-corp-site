// 紹介リンクから larubot.tokyo に来て、会社を作った人がいたとき：larubot が 1 回だけ知らせる口（larubot への文書 035 の 6 章・「Web の返事 21」）。2026-12-28
//   POST /api/laru/v1/referrals { cid, sub, ref, at }   札の scope は hp.referral。ref は、紹介リンクで渡した印（laru_ref。中身は HP だけが読める）
// - 答えは、いつも 202（印が古い・使えない・もう付いているときも同じ。larubot の登録は止めない。使えたかどうかは、札を持つ相手にも言わない）
// - いくつものリンクを押していたときは、最後に押したほう（lib/referral/terms.ts。larubot も、あとから来た印で上書きする）
import { NextResponse } from 'next/server';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { webLoginConfig } from '@/lib/hp-account/web-login';
import { serviceCaller } from '@/lib/laru-auth/service-call';
import { readRef } from '@/lib/referral/link';
import { refLive } from '@/lib/referral/open';
import { refJoin, type RefDb } from '@/lib/referral/store';
import { readBody } from '@/lib/scheduling/server';

export const dynamic = 'force-dynamic';
export const REFERRAL_SCOPE = 'hp.referral';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try { body = await readBody(req); } catch { /* 下の名乗りで断る（会社が分からない） */ }
  const cid = typeof body.cid === 'string' ? body.cid : '', who = await serviceCaller(req, cid, REFERRAL_SCOPE);
  if (!who.ok) return who.response;
  const done = NextResponse.json({ ok: true }, { status: 202, headers: { 'Cache-Control': 'no-store' } }), login = webLoginConfig(), pg = postgrestConfigFromEnv();
  const mark = login.ok ? readRef(login.cfg.keys, typeof body.ref === 'string' ? body.ref : null, new Date()) : null;
  if (!mark || !pg || !refLive()) return done;
  const sub = typeof body.sub === 'string' && UUID.test(body.sub) ? body.sub : null, r = await refJoin(serviceDb(pg) as unknown as RefDb, { cid, sub, code: mark.code, at: mark.at });
  console.info('[referral] larubot.tokyo からの登録', cid, r);
  return done;
}
