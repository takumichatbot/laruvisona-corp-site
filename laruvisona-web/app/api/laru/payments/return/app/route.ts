// Stripe の登録の画面から、larubot の戻り口を通って戻る先（アプリ・laru-hp-app）。larubot.tokyo 側の 10 回目の返事の 5 章。
//
// アプリは Stripe の画面を、アプリの外のブラウザの部品（iPhone は ASWebAuthenticationSession か SFSafariViewController、
// Android は Custom Tabs）で開いている。ここからアプリへ戻す（jp.laruvisona.laru://payments/return）。
// 自動で戻れない部品のために「アプリに戻る」のボタンも出す。アプリは戻ったら口座の状態を読み直す（/api/laru/payments?fresh=1）。
// LARU アカウントの形のときだけ（今の形では 404）
import { accountModeOrInvalid } from '@/lib/hp-account/mode';

export const dynamic = 'force-dynamic';
const APP_RETURN_URL = 'jp.laruvisona.laru://payments/return';

const PAGE = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${APP_RETURN_URL}">
<title>LARU に戻る</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif;margin:0;padding:48px 24px;text-align:center;color:#0f172a;background:#fff}
p{line-height:1.8;margin:0 0 24px}a{display:inline-block;padding:14px 28px;border-radius:999px;background:#0EA5E9;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#0b1220;color:#e2e8f0}}</style></head>
<body><p>決済の登録の画面から戻りました。<br>アプリに戻って、状態を確かめてください。</p>
<a id="back" href="${APP_RETURN_URL}">アプリに戻る</a></body></html>`;

export function GET() {
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  return new Response(PAGE, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
}
