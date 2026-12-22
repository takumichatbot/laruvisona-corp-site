// アプリから、外のブラウザで続ける手続き（Google の連携など）に渡す札。2026-12-17
//
// アプリはトークン（Bearer）でログインしていて、アプリの中のブラウザ（SFSafariViewController・Custom Tabs）には
// HP のセッション（Cookie）が無い。そこで、アプリの API（ログイン済み）が、その人だけに使える短い札を作り、
// ブラウザで開く URL に付ける。札は次のときだけ通る：
//   ・HP のサーバーの鍵（LARU_HP_SESSION_KEY から作った、札だけに使う鍵）の署名が合う
//   ・用途（purpose）が合う・期限（10 分）の内
// 1 回だけ使うこと（同じ札を 2 回使わせない）は、使う側が public_rate_limits で確かめる（claimTicketOnce）。
// 札に入れるのは人の ID（profiles.id）と用途と期限だけ。秘密の値は入れない。
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { claimPublicRate } from '@/lib/public-rate-limit';

export type TicketPurpose = 'gsc';
/** Google の連携をアプリから始めたときの札を、コールバックまで持ち回る Cookie（パスは /api/auth/google だけ） */
export const GSC_TICKET_COOKIE = 'g_oauth_app';
const TTL_MS = 10 * 60 * 1000;
const b64 = (b: Buffer) => b.toString('base64url');

function keyOf(): Buffer | null {
  const raw = process.env.LARU_HP_SESSION_KEY;
  if (!raw || raw.length < 16) return null;
  // セッションの暗号の鍵そのものは使わず、札だけの鍵を作る（用途を混ぜない）
  return createHash('sha256').update(`laru-hp-browser-ticket:${raw}`).digest();
}

/** 札を作る（鍵が無い環境では null） */
export function makeTicket(userId: string, purpose: TicketPurpose, now = Date.now()): string | null {
  const key = keyOf();
  if (!key) return null;
  const body = b64(Buffer.from(JSON.stringify({ u: userId, p: purpose, e: now + TTL_MS, n: b64(randomBytes(12)) })));
  return `${body}.${b64(createHmac('sha256', key).update(body).digest())}`;
}

/** 札を読む（だめなら null）。nonce：1 回だけ使うための印 */
export function readTicket(ticket: string | null | undefined, purpose: TicketPurpose, now = Date.now()): { userId: string; nonce: string } | null {
  const key = keyOf();
  if (!key || typeof ticket !== 'string' || ticket.length > 600) return null;
  const [body, sig, ...rest] = ticket.split('.');
  if (!body || !sig || rest.length) return null;
  const want = createHmac('sha256', key).update(body).digest();
  let got: Buffer;
  try { got = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let p: { u?: unknown; p?: unknown; e?: unknown; n?: unknown };
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (p.p !== purpose || typeof p.u !== 'string' || !/^[0-9a-f-]{36}$/i.test(p.u) || typeof p.e !== 'number' || p.e < now || typeof p.n !== 'string') return null;
  return { userId: p.u, nonce: p.n };
}

/** 同じ札は 1 回だけ（10 分の枠で 1 回） */
export async function claimTicketOnce(db: Parameters<typeof claimPublicRate>[0], purpose: TicketPurpose, nonce: string): Promise<boolean> {
  return (await claimPublicRate(db, `ticket-${purpose}`, nonce, 1, 600)) === 'allowed';
}
