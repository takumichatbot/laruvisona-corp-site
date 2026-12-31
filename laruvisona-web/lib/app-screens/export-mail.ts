/*
  アプリからの「書き出し」：ファイル（CSV・JSON・HTML）を、ログインしている本人のメールアドレスへ添付で送る。2026-12-17
  Web の管理画面はブラウザでダウンロードするが、アプリ（スマホ）では、メールで受け取る方が使いやすく、どの端末でも同じに動く。
  ・宛先は、いつも本人（ログインしている人のメールアドレス）だけ。ほかの宛先は受けない
  ・回数は、人ごとに 1 時間 10 回まで（呼ぶ側が claimPublicRate で数える）
*/
import { Resend } from 'resend';
import { csvText } from '@/lib/csv';

export type ExportFile = { name: string; mime: string; content: string };
export type ExportMail = { to: string; subject: string; text: string; file: ExportFile };
export type ExportResult = { ok: true } | { ok: false; reason: 'not_configured' | 'failed' | 'too_large' };
export type ExportSender = (mail: ExportMail) => Promise<ExportResult>;

/** 添付の大きさの上限（メールの上限より十分小さく） */
export const EXPORT_MAX_BYTES = 8 * 1024 * 1024;

/** 行の並びを CSV にする（Web の「表で保存」と同じ形。lib/csv.ts） */
export const csvOf = csvText;

export const sendExportMail: ExportSender = async (mail) => {
  if (!process.env.RESEND_API_KEY) return { ok: false, reason: 'not_configured' };
  const content = Buffer.from(mail.file.content, 'utf8');
  if (content.length > EXPORT_MAX_BYTES) return { ok: false, reason: 'too_large' };
  try {
    const r = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: 'LARU HP <noreply@laruvisona.jp>', to: mail.to, subject: mail.subject, text: mail.text,
      attachments: [{ filename: mail.file.name, content }],
    });
    return r.data?.id ? { ok: true } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
};

/** 送り手（単体の試験では、にせの送り手に差し替える） */
let sender: ExportSender = sendExportMail;
export const exportSender = (): ExportSender => sender;
export function setExportSender(next: ExportSender | null): void { sender = next ?? sendExportMail; }
