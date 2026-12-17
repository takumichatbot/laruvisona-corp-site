// Google の連携（Search Console）をアプリから始めたときの、終わりのページ。2026-12-17
// アプリの中のブラウザ（SFSafariViewController・Custom Tabs）から、アプリへ戻す（jp.laruvisona.laru://browser/return）。
// 自動で戻れない部品のために「アプリに戻る」のボタンも出す。アプリは戻ったら、Search Console の画面を読み直す。
// 結果（gsc=connected・error）の文だけを出す（理由の細かい値は出さない）
export const dynamic = 'force-dynamic';
const APP_RETURN_URL = 'jp.laruvisona.laru://browser/return';

export function GET(req: Request) {
  const ok = new URL(req.url).searchParams.get('gsc') === 'connected';
  const text = ok
    ? 'Google アカウントを連携しました。<br>アプリに戻って、使うサイト（プロパティ）を選んでください。'
    : 'Google との連携を終えられませんでした。<br>アプリに戻って、もう一度お試しください。';
  const page = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${APP_RETURN_URL}">
<title>LARU に戻る</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif;margin:0;padding:48px 24px;text-align:center;color:#0f172a;background:#fff}
p{line-height:1.8;margin:0 0 24px}a{display:inline-block;padding:14px 28px;border-radius:999px;background:#0EA5E9;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#0b1220;color:#e2e8f0}}</style></head>
<body><p>${text}</p>
<a id="back" href="${APP_RETURN_URL}">アプリに戻る</a></body></html>`;
  return new Response(page, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
}
