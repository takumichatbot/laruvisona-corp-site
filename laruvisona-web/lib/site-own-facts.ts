/*
  サイトの中に書いてある、電話番号・住所・営業時間を読む。検索向けの情報（SEO設定）の空いている所へ、1 回押すだけで入れるため。2026-12-23
  ・電話：電話をかけるボタン（tel:）。文字の中に同じ番号があれば、その書き方（03-1234-5678）を使う
  ・住所：地図の節（アプリで住所から作った地図）
  ・営業時間：営業時間の節。1 行でも読めなければ、出さない（半分だけ伝えない）
  見本の文（【例】など）は使わない。
*/
import { mapPlaceOf } from './map-embed';
import { hoursFromRows } from './opening-hours';
import { isPlaceholderText } from './placeholder-text';

type AnyBlock = { type?: string; data?: Record<string, unknown> | null };
type AnyPage = { blocks?: unknown };
export type OwnFacts = { phone: string; place: string; hours: string[] };

const digits = (s: string) => s.normalize('NFKC').replace(/\D/g, '');
/** 電話番号らしい並び（ハイフン・かっこつき）を、文字の中から探す */
const PHONE = /0\d{1,4}[-(（ー－‐ ]?\d{1,4}[-)）ー－‐ ]?\d{3,4}/g;

export function ownFacts(pages: AnyPage[]): OwnFacts {
  const blocks = pages.flatMap((p) => (Array.isArray(p?.blocks) ? p.blocks as AnyBlock[] : [])).filter((b) => b && typeof b === 'object');
  let tel = '', place = '', hours: string[] = [];
  for (const b of blocks) {
    const d = b.data ?? {};
    if (!tel) for (const key of ['ctaLink', 'buttonLink']) { const m = typeof d[key] === 'string' ? /^tel:\+?([\d-]{9,17})$/i.exec((d[key] as string).trim()) : null; if (m) { tel = digits(m[1]); break; } }
    if (!place && b.type === 'map' && typeof d.embedUrl === 'string') { const p = mapPlaceOf(d.embedUrl); if (p && !isPlaceholderText(p)) place = p.trim(); }
    if (!hours.length && b.type === 'hours' && Array.isArray(d.schedule)) hours = hoursFromRows(d.schedule as Array<{ day?: unknown; hours?: unknown; closed?: unknown }>) ?? [];
  }
  if (tel.startsWith('81') && tel.length >= 11) tel = `0${tel.slice(2)}`;
  if (tel) {
    // 同じ番号を、サイトの文字ではどう書いているか
    const written = (JSON.stringify(blocks).normalize('NFKC').match(PHONE) ?? []).find((s) => digits(s) === tel && /\D/.test(s));
    if (written) tel = written.replace(/[(（]/g, '-').replace(/[)）]/g, '-').replace(/[ー－‐ ]/g, '-').replace(/-+/g, '-');
  }
  return { phone: isPlaceholderText(tel) ? '' : tel, place, hours };
}
