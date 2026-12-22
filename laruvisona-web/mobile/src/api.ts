import { bearerToken, currentAccount, refreshFor, usesLaru } from './auth';
import { CONFIG } from './config';
import { laruErrorText } from './laru-auth-core';
import { HP_SCREENS_CLIENT } from './laru-screens';

/*
  LARU アカウント：書き込みのたびに「画面を描いたときの会社」を X-LARU-CID で送る（larubot.tokyo 側の 6 回目の返事の 2-6）。
  サーバーは、いまのトークンの会社と違えば 409 で断る（会社を切り替えたあとに、前の会社の画面から書き込まない）。
  画面を描くとき（main.ts の begin）に setRenderedCompany で控える。
*/
let renderedCompany: string | null = null;
export function setRenderedCompany(cid: string | null): void { renderedCompany = cid; }

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: Record<string, unknown>) { super(message); }
}

/** トークンを更新できなかった（つながらない・larubot が答えられない）：ログインは残っているので、401 にはしない（status 0＝届かなかった） */
const unreachable = (e: unknown) => new ApiError(laruErrorText(e), 0, {});

/** 既存の管理 API を、いまのセッションのトークンで呼ぶ。401 なら 1 回だけ更新して呼び直す（それでも 401 ならログアウト扱い） */
export async function api(path: string, init: RequestInit = {}, retried = false): Promise<Record<string, unknown>> {
  const who = await currentAccount();
  const token = who ? await bearerToken().catch((e) => { throw unreachable(e); }) : null;
  if (!who || !token) throw new ApiError('ログインが必要です', 401, {});
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  // screens：このアプリが分かる「画面の記述」の版（2＝送る前の確かめ・終わったら戻る・入力を変えたときの文・ヒートマップ。3＝写真の「ほかの選び方」）。
  // HP のサーバーは、古い版のアプリには、確かめなしで動いてしまう操作を出さない
  headers.set('X-LARUHP-Client', HP_SCREENS_CLIENT);
  const method = (init.method || 'GET').toUpperCase();
  if (usesLaru() && method !== 'GET' && method !== 'HEAD' && renderedCompany) headers.set('X-LARU-CID', renderedCompany);
  let res: Response;
  try {
    res = await fetch(`${CONFIG.apiBase}${path}`, { ...init, headers, cache: 'no-store' });
  } catch {
    throw new ApiError('通信できませんでした。電波の良い所で、もう一度お試しください。', 0, {});
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401 && !retried) {
    // 1 回だけ更新して呼び直す。更新したログイン状態が、呼び始めたときと別の人なら呼び直さない（前の人の要求を次の人で通さない）
    if (await refreshFor(who.id).catch((e) => { throw unreachable(e); })) return api(path, init, true);
  }
  if (!res.ok) throw new ApiError(String(body.message || body.error || `エラー (${res.status})`), res.status, body);
  return body;
}
