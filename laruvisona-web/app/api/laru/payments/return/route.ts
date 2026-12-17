// Stripe の登録の画面から、larubot の戻り口を通って戻る先（Web・laru-hp-web）。larubot.tokyo 側の 10 回目の返事の 5 章。
// larubot はクエリを付けずに 303 で送ってくる。ここでは口座の状態を決めず、ショップの画面へ戻して、画面が状態を読み直す
// （登録が終わったとは限らない。can_continue なら「登録を続ける」）。LARU アカウントの形のときだけ（今の形では 404）
// 2026-12-17：戻り先を「旧決済リンク」（/laruHP/payments）からショップ（/laruHP/shop）へ替えた（販売の設定は、ショップにある）
import { accountModeOrInvalid } from '@/lib/hp-account/mode';

export const dynamic = 'force-dynamic';

export function GET() {
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  return new Response(null, { status: 303, headers: { location: '/laruHP/shop?connect=returned', 'cache-control': 'no-store' } });
}
