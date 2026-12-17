// 決済の口座の登録（Stripe）から戻ったときに、どの画面へ戻すか。2026-12-17
//
// larubot の戻り口（/api/laru/payments/return）は 1 つで、クエリも付かない。予約の画面の「Stripeを接続する」から
// 出かけたときだけ、短い印（Cookie。戻り口のパスだけに送られる・1 時間）を残し、戻ったら予約の画面へ戻す。
// 印が無ければ、今までどおりショップの画面。印は戻ったときに消す。
import { appOrigin } from '@/lib/public-site-url';

export const PAYMENTS_BACK_COOKIE = 'laru_pay_back';
const PATH = '/api/laru/payments/return';
const BACK: Record<string, string> = {
  booking: '/laruHP/booking/schedule?connect=returned',
  shop: '/laruHP/shop?connect=returned',
};

const secure = () => (appOrigin().startsWith('https://') ? '; Secure' : '');

/** 出かけるとき（予約の画面から）：印を残す */
export function paymentsBackCookie(to: 'booking'): string {
  return `${PAYMENTS_BACK_COOKIE}=${to}; Path=${PATH}; Max-Age=3600; HttpOnly; SameSite=Lax${secure()}`;
}

/** 戻ったとき：印を消す */
export function clearPaymentsBack(): string {
  return `${PAYMENTS_BACK_COOKIE}=; Path=${PATH}; Max-Age=0; HttpOnly; SameSite=Lax${secure()}`;
}

/** 戻ったとき：戻す先（印が無い・知らない値ならショップ） */
export function paymentsBackPath(cookieHeader: string | null): string {
  for (const part of (cookieHeader || '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === PAYMENTS_BACK_COOKIE && v && Object.prototype.hasOwnProperty.call(BACK, v)) return BACK[v];
  }
  return BACK.shop;
}
