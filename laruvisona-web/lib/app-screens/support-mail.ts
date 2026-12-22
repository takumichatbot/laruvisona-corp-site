/*
  アプリからの「お問い合わせ・報告」を、会社（株式会社LaruVisona）へメールで届ける。2026-12-22
  ・宛先は、会社のサイトのお問い合わせ（app/api/inquiry）と同じ。返信先は、ログインしている本人のメールアドレス
  ・回数は、人ごとに 1 時間 10 回まで（呼ぶ側が claimPublicRate で数える）
*/
import { Resend } from 'resend';

export type SupportMail = { replyTo: string; subject: string; text: string };
export type SupportResult = { ok: true } | { ok: false; reason: 'not_configured' | 'failed' };
export type SupportSender = (mail: SupportMail) => Promise<SupportResult>;

const companyAddress = () => process.env.INQUIRY_EMAIL || process.env.ADMIN_EMAIL || 'info@laruvisona.jp';

export const sendSupportMail: SupportSender = async (mail) => {
  if (!process.env.RESEND_API_KEY) return { ok: false, reason: 'not_configured' };
  try {
    const r = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: 'LARU アプリ <noreply@laruvisona.jp>', to: companyAddress(), replyTo: mail.replyTo, subject: mail.subject, text: mail.text,
    });
    return r.data?.id ? { ok: true } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
};

/** 送り手（単体の試験では、にせの送り手に差し替える） */
let sender: SupportSender = sendSupportMail;
export const supportSender = (): SupportSender => sender;
export function setSupportSender(next: SupportSender | null): void { sender = next ?? sendSupportMail; }
