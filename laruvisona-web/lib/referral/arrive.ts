/*
  LARU の紹介：紹介リンクから来た会社を控える。2026-12-28
  呼ぶのは、ログインの戻り（lib/hp-account/web-routes.ts）と、Web のお申し込みの前（lib/hp-account/stripe-company.ts）。
  登録もログインも、larubot の画面から laruvisona.jp に戻ってくるので、そこで cookie を読める。ここでうまくいかなくても、ログインと申し込みは止めない
*/
import { cookies } from 'next/headers';
import { postgrestConfigFromEnv, serviceDb } from '../db/postgrest';
import { webLoginConfig } from '../hp-account/web-login';
import { readRef, refCookieName } from './link';
import { refJoin, type JoinAnswer, type RefDb } from './store';

export async function noteArrival(who: { cid: string | null; sub: string | null }): Promise<JoinAnswer | 'none'> {
  try {
    const login = webLoginConfig(), pg = postgrestConfigFromEnv();
    if (!who.cid || !login.ok || !pg) return 'none';
    const mark = readRef(login.cfg.keys, (await cookies()).get(refCookieName(login.cfg.secure))?.value, new Date());
    if (!mark) return 'none';
    return await refJoin(serviceDb(pg) as unknown as RefDb, { cid: who.cid, sub: who.sub, code: mark.code, at: mark.at });
  } catch (e) { console.error('[referral] 紹介を控えられませんでした', e instanceof Error ? e.message.slice(0, 120) : ''); return 'error'; }
}
