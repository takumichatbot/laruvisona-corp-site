/**
 * ストアアプリ（Capacitor の同梱画面）から既存の API を呼ぶための入口（2026-11-08・試作）。
 *
 * アプリの同梱画面は laruvisona.jp とは別のオリジン（iOS: capacitor://localhost、Android: https://localhost）で動くので、
 * cookie のセッションは使えない（使わない）。代わりに Supabase のアクセストークンを Authorization: Bearer で送る。
 *   ・サーバー側の検証は Supabase（GoTrue）に任せる（lib/supabase/server.ts createClient）。独自の認証は作らない。
 *   ・CORS は、許可したアプリのオリジンにだけ返す。credentials（cookie）は許可しない。
 *   ・Web 版（同じオリジンの cookie）の動きは変えない。
 */
const DEFAULT_APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];

/**
 * アプリからの API 呼び出しを受け付けるホスト（Host ヘッダー、ポート込み）。
 * 本来の管理ホスト（NEXT_PUBLIC_APP_URL）＋手元の検証用に足したもの（LARUHP_APP_API_HOSTS。Android エミュレーターの 10.0.2.2:3320 など）。
 */
export function appApiHosts(): string[] {
  const main = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
  const extra = (process.env.LARUHP_APP_API_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return [main, ...extra].filter(Boolean);
}

export function appOrigins(): string[] {
  const extra = (process.env.LARUHP_APP_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return [...DEFAULT_APP_ORIGINS, ...extra];
}

export function isAppOrigin(origin: string | null | undefined): origin is string {
  return !!origin && appOrigins().includes(origin);
}

/** Authorization: Bearer <JWT> の値。形が JWT でなければ null */
export function bearerToken(authorization: string | null | undefined): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec((authorization || '').trim());
  return m ? m[1] : null;
}

export function appCorsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    // X-LARU-CID：LARU アカウントの形で、書き込みのときに画面を描いたときの会社を送る（lib/laru-auth/company.ts）
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-LARUHP-Client, X-LARU-CID',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
