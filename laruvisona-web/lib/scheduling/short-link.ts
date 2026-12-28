/*
  予約の確認・変更のページを開く、短い URL（https://laruvisona.jp/y/…。58 字）。2026-12-28（larubot「Web の返事 20」の 3 章）
  電話で予約した方へ SMS で送る。メールに入れるリンク（lib/scheduling/mail.ts bookingLink）は、お店のページの長い URL のままで、SMS 1 通に入らない。
  中身は、予約の番号（uuid の 16 バイト）と、その番号とサーバーの鍵から作る 9 バイトの印。印が合わなければ、予約があるかどうかも答えない
*/
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serverKey } from '../server-key';
import { appOrigin } from '../public-site-url';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mark = (raw: Buffer): Buffer | null => {
  const secret = serverKey('booking', [process.env.BOOKING_LINK_SECRET]);
  return secret ? createHmac('sha256', secret).update('laruhp-booking-short:v1:').update(raw).digest().subarray(0, 9) : null;
};
/** 予約の番号 → 短い文字（34 字）。鍵が無いときは '' */
export function shortToken(id: string): string {
  if (!UUID.test(id)) return '';
  const raw = Buffer.from(id.replace(/-/g, ''), 'hex'), m = mark(raw);
  return m ? raw.toString('base64url') + m.toString('base64url') : '';
}
/** 短い文字 → 予約の番号。印が合わなければ null */
export function readShortToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{34}$/.test(token)) return null;
  const raw = Buffer.from(token.slice(0, 22), 'base64url'), given = Buffer.from(token.slice(22), 'base64url'), m = mark(raw);
  // 同じ番号に読める別の書き方（最後の文字の余り）は、受け取らない
  if (!m || raw.length !== 16 || given.length !== m.length || !timingSafeEqual(m, given) || raw.toString('base64url') !== token.slice(0, 22)) return null;
  const h = raw.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const manageUrl = (id: string): string => { const t = shortToken(id); return t ? `${appOrigin()}/y/${t}` : ''; };
