/*
  「予約だけ使う」で作るサイトの、初めの中身（Web とアプリで同じ）。2026-12-28
  公開はしない（予約のページだけを出す。./booking-page.ts）。あとでホームページも作るときに、そのまま続きから作れるように、予約の欄だけ置いておく
*/
import { INDUSTRIES } from '../laruhp-facts';
import { defaultBlockData } from '../studio-schema';

export type BookingStart = { name: string; industry: string; phone: string; address: string };
export const BOOKING_INDUSTRIES: ReadonlyArray<{ id: string; name: string }> = INDUSTRIES;
export const bookingSite = (f: BookingStart) => ({
  name: f.name.trim(), ...(f.industry ? { industry: f.industry } : {}),
  blocks_json: [{ id: 'booking-1', type: 'booking', data: { ...defaultBlockData('booking'), mode: 'schedule' } }],
  settings_json: { businessInfo: { ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), ...(f.address.trim() ? { address: f.address.trim() } : {}) } },
});
