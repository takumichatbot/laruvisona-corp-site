// 問い合わせ・予約の知らせを、メール・アプリのほかへ送る口（LINE の公式アカウント・Webhook）。2026-12-22 に app/api/contact から分けた
// ・LINE：設定 lineNotifyToken に「チャネルアクセストークン（改行）送り先の ID」で入っている（Messaging API の push）
// ・Webhook：お店が自由に入れる URL なので、内部のネットワークへ飛ばされないよう safeFetch を通す
import { safeFetch } from './safe-fetch';

export type LineChannel = { token: string; to: string };
export const LINE_TARGET = /^[UCR][0-9a-f]{32}$/;
export function lineChannelOf(raw: unknown): LineChannel | null {
  const [token, to] = String(raw ?? '').split('\n').map((s) => s.trim());
  return token && to ? { token, to } : null;
}
export async function pushLine(ch: LineChannel, text: string): Promise<{ ok: boolean; status: number }> {
  try {
    const r = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ch.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: ch.to, messages: [{ type: 'text', text }] }),
      signal: AbortSignal.timeout(8_000),
    });
    return { ok: r.ok, status: r.status };
  } catch { return { ok: false, status: 0 }; }
}
/** 送れなかったわけを、お店の人の言葉で（LINE の答えの番号から） */
export function lineProblem(status: number): string {
  if (status === 401 || status === 403) return 'チャネルアクセストークンが違うか、期限が切れています。LINE Developers で、長期のトークンを発行し直してください。';
  if (status === 400 || status === 404) return '送り先の ID が違うか、その人（グループ）が、お店の公式アカウントを友だちに追加していません。';
  if (status === 429) return 'LINE の今月の通数を使い切っています。';
  return 'LINE につながりませんでした。時間をおいて、もう一度お試しください。';
}

export type WebhookBody = { type: string; siteName: string; name: string; email: string; phone: string | null; message: string | null; extraFields: unknown };
/** 送って、相手の答えの番号を返す。つながらないときは code が error */
export async function postWebhook(url: string, body: WebhookBody): Promise<{ ok: boolean; code: string }> {
  try {
    const r = await safeFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, { timeoutMs: 8000, maxRedirects: 2 });
    return { ok: r.ok, code: String(r.status) };
  } catch { return { ok: false, code: 'error' }; }
}
