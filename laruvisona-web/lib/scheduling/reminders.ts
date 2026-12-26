import { dateLabel } from './config';

export type BookingReminder = {
  reminder_id:string; claim_token:string; kind:'24h'|'2h'; site_id:string;
  appointment_id:string; appointment_revision:number; customer_name:string;
  customer_email:string; service_name:string; staff_name:string;
  starts_at:string; site_name:string;
};

/* 本格予約のお知らせの文は lib/scheduling/mail.ts（reminderBookingMail）。ここに残っているのは、以前の固定枠の予約の分 */

export type LegacyBookingReminder = {
  reservation_id:string; claim_token:string; site_id:string; customer_name:string;
  customer_email:string; service_name:string; starts_at:string; site_name:string;
};

export function legacyBookingReminderMessage(row:LegacyBookingReminder){
  const siteName=row.site_name.replace(/[\r\n\u0000-\u001f\u007f]+/g,' ').trim();
  return {
    subject:`【ご予約リマインダー】${siteName}`,
    text:[
      `${row.customer_name} 様`,'',`${siteName}のご予約が近づいています。`,
      `日時: ${dateLabel(row.starts_at)}`,
      ...(row.service_name?[`メニュー: ${row.service_name}`]:[]),
      `予約番号: ${row.reservation_id}`,'',
      '変更・キャンセルはお早めにお店へ直接お問い合わせください。',
    ].join('\n'),
  };
}
