/** 接続先。ビルド時に決める（本番・検証・手元を取り違えないよう、画面にも小さく出す） */
export const CONFIG = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  /** 既存の管理 API（laruvisona.jp）。同梱画面から Bearer で呼ぶ */
  apiBase: import.meta.env.VITE_API_BASE as string,
  envLabel: (import.meta.env.VITE_ENV_LABEL as string) || '',
};
