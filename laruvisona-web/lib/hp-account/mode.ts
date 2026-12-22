// HP サービスのアカウントの形（つなぎ替えのスイッチ）。2026-12-15
//
//   supabase … 今の形（Supabase のログインと DB）。既定
//   larubot  … LARU アカウント（larubot.tokyo のログイン）と新しい DB（PostgREST）。LARUHP_ACCOUNTS=larubot のときだけ
//
// larubot にしたのに設定が足りないとき・知らない値のときは、今の Supabase へ黙って戻さない（例外。API は 503 で断る）。
// 戻すと、LARU アカウントでログインした人の要求を、別の DB・別の人の扱いで受けてしまうため。
export type AccountMode = 'supabase' | 'larubot';

export const ACCOUNT_MODE_ENV = 'LARUHP_ACCOUNTS';
const LARUBOT_REQUIRED = ['LARUBOT_ISSUER', 'LARUHP_PGRST_URL', 'LARUHP_PGRST_JWT_SECRET'] as const;

export class AccountConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`account_config_invalid: ${problems.join(', ')}`);
    this.name = 'AccountConfigError';
    this.problems = problems;
  }
}

export function accountMode(env: NodeJS.ProcessEnv = process.env): AccountMode {
  const v = (env[ACCOUNT_MODE_ENV] || '').trim();
  if (!v || v === 'supabase') return 'supabase';
  if (v !== 'larubot') throw new AccountConfigError([`${ACCOUNT_MODE_ENV} の値（larubot か supabase）`]);
  const missing = LARUBOT_REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new AccountConfigError(missing);
  return 'larubot';
}

/** 例外にせず、今の形を返す（設定の誤りは 'invalid'）。画面の出し分けなど、断る必要のない所で使う */
export function accountModeOrInvalid(env: NodeJS.ProcessEnv = process.env): AccountMode | 'invalid' {
  try { return accountMode(env); } catch { return 'invalid'; }
}
