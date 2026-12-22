// 運営（ADMIN_EMAIL）への知らせ：お客さまより先に気づくため。同じことは 1 日 1 通まで。2026-12-22
// 鍵・接続先・お客さまの名前は、書かないこと（呼ぶ側の決まり）
import type { SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { claimPublicRate } from './public-rate-limit';

const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export async function tellOperator(db: SupabaseClient, what: { key: string; subject: string; lines: string[] }, env: NodeJS.ProcessEnv = process.env): Promise<'sent' | 'suppressed' | 'unavailable'> {
  const to = (env.ADMIN_EMAIL || '').split(',').map((v) => v.trim()).filter(Boolean)[0];
  if (!to || !env.RESEND_API_KEY) return 'unavailable';
  const rate = await claimPublicRate(db, 'ops-alert', what.key, 1, 86_400);
  if (rate !== 'allowed') return rate === 'limited' ? 'suppressed' : 'unavailable';
  try {
    const at = new Date(Date.now() + 9 * 3600_000).toISOString().replace('T', ' ').slice(0, 16);
    const sent = await new Resend(env.RESEND_API_KEY).emails.send({
      from: 'LARU HP <noreply@laruvisona.jp>', to, subject: `【要確認】${what.subject}`,
      html: [...what.lines, `確かめた時刻：${at}（日本時間）。このお知らせは、1 日に 1 通までです。`].map((x) => `<p>${esc(x)}</p>`).join('\n'),
    });
    return sent.error ? 'unavailable' : 'sent';
  } catch { return 'unavailable'; }
}
