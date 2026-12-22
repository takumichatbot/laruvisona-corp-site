import { splitAddress } from '@/lib/migration-apply';
import { hoursFromRows } from '@/lib/opening-hours';

const sText = (o: Record<string, unknown>, k: string) => (typeof o[k] === 'string' ? (o[k] as string).trim() : '');

/**
 * 検索に出す店の情報（settings_json.businessInfo。「SEO設定」）の、空の所だけを埋める。
 * 使う所：いまのホームページから取り込む・お店のことを書いて AI にまとめてもらう（どちらも、本人が確かめたあとの内容）。2026-12-23
 */
export function businessInfoFill(info: Record<string, unknown>, facts: { phone?: string; address?: string; description?: string; hours?: Array<{ day: string; hours: string }> }): Record<string, string | string[]> {
  const fill: Record<string, string | string[]> = {};
  if (!sText(info, 'phone') && facts.phone) fill.phone = facts.phone;
  if (!sText(info, 'address') && !sText(info, 'city') && facts.address) {
    const a = splitAddress(facts.address);
    Object.assign(fill, { address: a.address.slice(0, 160), ...(a.city ? { city: a.city.slice(0, 80) } : {}), ...(a.postalCode && !sText(info, 'postalCode') ? { postalCode: a.postalCode } : {}) });
  }
  if (!sText(info, 'description') && facts.description) fill.description = facts.description.slice(0, 160);
  if (!(Array.isArray(info.openingHours) && info.openingHours.length) && facts.hours?.length) { const h = hoursFromRows(facts.hours); if (h) fill.openingHours = h; }
  return fill;
}
