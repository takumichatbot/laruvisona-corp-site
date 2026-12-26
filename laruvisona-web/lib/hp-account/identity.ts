// LARU アカウントのアクセストークンから、HP の API を使う本人を決める（つなぎ替え・2026-12-15）。
//
//   1. larubot のトークン（ES256・typ=at+jwt・aud に laru-hp）を確かめる（lib/laru-auth/larubot-token.ts）
//   2. larubot からの知らせで取り消されていないか（利用者の削除・会社の削除・所属の変更。SQL の laruhp_token_allowed）
//   3. HP の DB に、その人の profiles を作る・最後のログインを記録する（SQL の laruhp_ensure_profile）
//
// 断り方：トークンが正しくない・取り消された → 401（アプリは更新トークンで取り直し、だめならログアウト）。
//         larubot の鍵が読めない・DB に聞けない → 503（一時的。ログアウトさせない）。
import type { CompanyPerm, LarubotIdentity } from '@/lib/laru-auth/larubot-token';

export type HpAccount = {
  sub: string;            // profiles.id（larubot の利用者から作った UUID）
  lbUid: number;
  email: string | null;   // 確かめたメールだけ
  cid: string | null;     // いま開いている会社（larubot の会社の public_id）
  perm: CompanyPerm | null;
  iat: number;
};

export type AccountDeps = {
  verify: (token: string) => Promise<LarubotIdentity>;
  tokenAllowed: (sub: string, cid: string | null, iat: number) => Promise<boolean>;
  ensureProfile: (account: HpAccount) => Promise<void>;
  /** その会社が、エージェンシーの「クライアントの会社」なら、エージェンシーの会社の ID（ふつうの会社は null。読めなければ例外） */
  clientOf?: (cid: string) => Promise<string | null>;
};

export type AccountResult =
  | { ok: true; account: HpAccount }
  | { ok: false; status: 401 | 503; code: 'token_invalid' | 'token_revoked' | 'account_unavailable' | 'larubot_unavailable' };

/** 鍵が読めない・つながらない（larubot 側の一時的な不調）。トークンの誤りとは分ける */
export function isTemporaryVerifyError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.message === 'jwks_unavailable' || e.name === 'TypeError' || e.name === 'AbortError' || e.name === 'TimeoutError';
}

const ACCOUNT_REFUSED = new Set(['profile_user_deleted', 'profile_larubot_user_mismatch']);

export async function accountFromAccessToken(token: string, deps: AccountDeps): Promise<AccountResult> {
  let id: LarubotIdentity;
  try { id = await deps.verify(token); }
  catch (e) {
    return isTemporaryVerifyError(e)
      ? { ok: false, status: 503, code: 'larubot_unavailable' }
      : { ok: false, status: 401, code: 'token_invalid' };
  }
  // 取り消し（知らせ）と比べるため、発行の時刻の無いトークンは受けない
  if (typeof id.iat !== 'number') return { ok: false, status: 401, code: 'token_invalid' };
  const account: HpAccount = { sub: id.sub, lbUid: id.lbUid, email: id.email, cid: id.companyPublicId, perm: id.perm, iat: id.iat };

  let allowed: boolean;
  try { allowed = await deps.tokenAllowed(account.sub, account.cid, account.iat); }
  catch { return { ok: false, status: 503, code: 'account_unavailable' }; }
  if (!allowed) return { ok: false, status: 401, code: 'token_revoked' };

  try { await deps.ensureProfile(account); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (ACCOUNT_REFUSED.has(msg)) {
      if (msg === 'profile_larubot_user_mismatch') console.error('[hp-account] profiles の larubot の利用者が食い違っています', { sub: account.sub });
      return { ok: false, status: 401, code: 'token_revoked' };
    }
    return { ok: false, status: 503, code: 'account_unavailable' };
  }
  return { ok: true, account };
}

/**
 * 同じ人の profiles を、要求のたびに書かない（最後のログインの記録は 10 分おきで足りる）。
 * 取り消しの確かめは、続けて来る要求（一覧と受付を同時に読む等）のために 10 秒だけ覚える（通った結果だけ）。
 * 覚えるのはこの起動の中だけ（複数の起動の間では分けない）。
 */
export function remember<A extends unknown[], R>(
  ttlMs: number,
  key: (...a: A) => string,
  fn: (...a: A) => Promise<R>,
  opts: { keep?: (r: R) => boolean; now?: () => number; max?: number } = {},
): (...a: A) => Promise<R> {
  const now = opts.now ?? Date.now;
  const max = opts.max ?? 5000;
  const seen = new Map<string, { until: number; value: R }>();
  return async (...a: A) => {
    const k = key(...a);
    const hit = seen.get(k);
    if (hit && hit.until > now()) return hit.value;
    const value = await fn(...a);
    if (!opts.keep || opts.keep(value)) {
      if (seen.size >= max) seen.clear();
      seen.set(k, { until: now() + ttlMs, value });
    }
    return value;
  };
}
