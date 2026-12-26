/*
  予約のメールに入れる、「予約の確認・変更」のページを開くための鍵。2026-12-27
  予約したときの鍵は、お客さまのブラウザが作り、サーバーには照合用の値（token_hash）しか無い。だからメールには確認のリンクを入れられず、
  「予約完了画面のリンクから」と書くだけだった（画面を閉じた人は、自分の予約を見ることも、変えることもできなかった）。
  メールの鍵は、予約の番号とサーバーの鍵から作る（控えは要らない。同じ予約なら、いつも同じ）。使えるのは、その予約 1 件だけ。
*/
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serverKey } from '../server-key';

/** サーバーの鍵が無いときは ''（そのときはメールにリンクを入れない） */
export function bookingMailKey(appointmentId: string): string {
  const secret = serverKey('booking', [process.env.BOOKING_LINK_SECRET]);
  return secret ? createHmac('sha256', secret).update(`laruhp-booking:v1:${appointmentId.toLowerCase()}`).digest('hex') : '';
}
export function isBookingMailKey(appointmentId: string, key: string): boolean {
  const mine = bookingMailKey(appointmentId);
  return !!mine && mine.length === key.length && timingSafeEqual(Buffer.from(mine), Buffer.from(key));
}
