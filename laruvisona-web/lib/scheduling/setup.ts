import { siteLink, type PublicSite } from '../public-site-url';
import { defaultBlockData } from '../studio-schema';
import type { Block } from '@/types/laruHP';

export function bookingPublicUrl(site: PublicSite): string {
  return new URL(siteLink(site, 'reserve')).href;
}

const isBooking = (b: Block) => b.type === 'booking';
/** その節が「空いている時間から選んでもらう」になっているか */
export const isScheduleBlock = (b: Block) => isBooking(b) && (b.data as { mode?: unknown } | undefined)?.mode === 'schedule';
/** 前の「固定枠カレンダー」の予約の欄が、サイトにあるか（blocks_json のまま渡す） */
export function usesFixedSlots(raw: unknown): boolean {
  const pages = Array.isArray(raw) ? [{ blocks: raw }] : (raw as { pages?: Array<{ blocks?: unknown }> } | null | undefined)?.pages;
  return (Array.isArray(pages) ? pages : []).some((p) => Array.isArray(p?.blocks) && (p.blocks as Block[]).some((b) => isBooking(b) && (b.data as { mode?: unknown } | undefined)?.mode === 'calendar'));
}
export const hasSchedule = (pages: Array<{ blocks?: Block[] }>): boolean => pages.some((p) => (p.blocks ?? []).some(isScheduleBlock));

/**
 * 「空いている時間から選んでもらう」予約の欄を、サイトに置く。
 * 予約の節があれば（どのページにあっても）、その節の受け方だけを替える。文・色・場所はそのまま。無ければ、1 ページ目の最後に足す（色は、サイトの配色）。
 * 何回押しても増えない。at：替えた・足した節のあるページと節（編集の画面が、そこを開くため）
 */
export function installSchedule<P extends { blocks?: Block[] }>(pages: P[], newId: string): { pages: P[]; at: { page: number; block: string } | null } {
  const where = pages.findIndex((p) => (p.blocks ?? []).some(isBooking));
  if (where >= 0) {
    const turn = (b: Block): Block => (isBooking(b) && !isScheduleBlock(b) ? { ...b, data: { ...b.data, mode: 'schedule' } } : b);
    return { pages: pages.map((p) => ((p.blocks ?? []).some((b) => isBooking(b) && !isScheduleBlock(b)) ? { ...p, blocks: p.blocks!.map(turn) } : p)), at: { page: where, block: pages[where].blocks!.find(isBooking)!.id } };
  }
  if (!pages.length) return { pages, at: null };
  const block: Block = { id: newId, type: 'booking', data: { ...defaultBlockData('booking'), mode: 'schedule' } };
  return { pages: pages.map((p, i) => (i ? p : { ...p, blocks: [...(p.blocks ?? []), block] })), at: { page: 0, block: newId } };
}
