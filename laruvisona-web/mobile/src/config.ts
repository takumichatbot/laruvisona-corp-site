/** 接続先。ビルド時に決める（本番・検証・手元を取り違えないよう、画面にも小さく出す） */
export const CONFIG = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  /** 既存の管理 API（laruvisona.jp）。同梱画面から Bearer で呼ぶ */
  apiBase: import.meta.env.VITE_API_BASE as string,
  envLabel: (import.meta.env.VITE_ENV_LABEL as string) || '',
  /**
   * ログインの仕組み（2026-12-15）。supabase＝今の HP のアカウント（既定）、laru＝LARU アカウント（larubot.tokyo）。
   * laru は、HP のつなぎ替え（HP の API が LARU アカウントのトークンを受ける）が済むまでは手元の試験だけで使う
   */
  authMode: ((import.meta.env.VITE_AUTH_MODE as string) === 'laru' ? 'laru' : 'supabase') as 'laru' | 'supabase',
  /** LARU アカウントの本家（larubot.tokyo）。authMode が laru のときだけ使う */
  larubotBase: ((import.meta.env.VITE_LARUBOT_BASE as string) || '').replace(/\/$/, ''),
  /**
   * 新規登録で送る規約の版（larubot 側の 8 回目の 1-2：アプリで見せた larubot の利用規約・プライバシーポリシーの版の文字列）。
   * larubot.tokyo/terms の最終改定日（2026-12-17）と /privacy の最終更新日（2026-12-22）の、新しいほう（larubot の 38 回目の 2-3）。改定されたら直す（ストアへ出す前にも見る）
   */
  laruTermsVersion: (import.meta.env.VITE_LARU_TERMS_VERSION as string) || '2026-12-22',
};
