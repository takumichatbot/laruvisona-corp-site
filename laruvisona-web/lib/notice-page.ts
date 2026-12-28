import { NextResponse } from 'next/server';

/** メールの中のリンクを押した方に見せる、ひとことだけのページ（配信を止めた、など）。検索にも履歴の送り元にも残さない */
export function noticePage(title: string, message: string, status: number) {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${title}</title></head><body style="margin:0;background:#f8fafc;color:#172033;font-family:-apple-system,BlinkMacSystemFont,'Hiragino Sans',sans-serif"><main style="min-height:100vh;display:grid;place-items:center;padding:24px"><section style="max-width:440px;background:white;border:1px solid #e2e8f0;border-radius:20px;padding:36px;text-align:center"><h1 style="font-size:22px;margin:0 0 12px">${title}</h1><p style="font-size:14px;line-height:1.7;color:#64748b;margin:0">${message}</p></section></main></body></html>`;
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' } });
}
