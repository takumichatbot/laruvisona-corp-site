import { supabase, currentSession } from './auth';
import { CONFIG } from './config';

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: Record<string, unknown>) { super(message); }
}

/** 既存の管理 API を、いまのセッションのトークンで呼ぶ。401 なら 1 回だけ更新して呼び直す（それでも 401 ならログアウト扱い） */
export async function api(path: string, init: RequestInit = {}, retried = false): Promise<Record<string, unknown>> {
  const session = await currentSession();
  if (!session) throw new ApiError('ログインが必要です', 401, {});
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${session.access_token}`);
  headers.set('X-LARUHP-Client', 'app');
  let res: Response;
  try {
    res = await fetch(`${CONFIG.apiBase}${path}`, { ...init, headers, cache: 'no-store' });
  } catch {
    throw new ApiError('通信できませんでした。電波の良い所で、もう一度お試しください', 0, {});
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401 && !retried) {
    const { error } = await supabase.auth.refreshSession();
    if (!error) return api(path, init, true);
  }
  if (!res.ok) throw new ApiError(String(body.message || body.error || `エラー (${res.status})`), res.status, body);
  return body;
}
