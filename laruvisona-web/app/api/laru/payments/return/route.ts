// Stripe の登録の画面から、larubot の戻り口を通って戻る先（Web・laru-hp-web）。larubot.tokyo 側の 10 回目の返事の 5 章。
// larubot はクエリを付けずに 303 で送ってくる。ここでは口座の状態を決めず、画面へ戻して、画面が状態を読み直す
// （登録が終わったとは限らない。can_continue なら「登録を続ける」）。LARU アカウントの形のときだけ（今の形では 404）
// 2026-12-17：戻り先を「旧決済リンク」（/laruHP/payments）からショップ（/laruHP/shop）へ替えた（販売の設定は、ショップにある）
// 2026-12-17：予約の画面から出かけたとき（印の Cookie。lib/hp-account/payments-back.ts）は、予約の画面へ戻す
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { clearPaymentsBack, paymentsBackPath } from '@/lib/hp-account/payments-back';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const headers = new Headers({ location: paymentsBackPath(req.headers.get('cookie')), 'cache-control': 'no-store' });
  headers.append('set-cookie', clearPaymentsBack());
  return new Response(null, { status: 303, headers });
}
