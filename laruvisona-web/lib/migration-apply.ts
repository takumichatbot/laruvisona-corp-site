/*
  いまのホームページから読み取った内容（確かめて・直したあとのもの）を、サイトの 1 ページ目に入れる。アプリの「いまのホームページから取り込む」。2026-12-22
  ・入っている項目だけを入れる。空の項目は、いまのサイトのまま
  ・同じ役目の節があれば、その中身を替える。無ければ、節を足す
  ・書いてある言葉のまま入れる（営業時間・値段を、推測で作らない）
  Web のビルダーの取り込みは lib/migration-block.ts（見出し・サービス・営業時間の節があるときだけ替える）
*/
import type { Block } from '@/types/laruHP';
import { defaultBlockData } from '@/lib/studio-schema';
import { phoneHref } from '@/lib/studio-start';
import { isPlaceholderText } from '@/lib/placeholder-text';
import { mapEmbedUrl, mapPlaceOf } from '@/lib/map-embed';

export type ImportService = { name: string; description: string; price: string };
export type ImportFacts = {
  catchphrase: string; description: string; phone: string; address: string;
  services: ImportService[]; hours: Array<{ day: string; hours: string }>;
};
type Data = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const DAY = '(?:月|火|水|木|金|土|日|祝|平日|週末|毎日|全日|祝日|祭日)';
/** 「月〜金 10:00〜19:00」を、曜日と時間に分ける。分けられなければ、曜日の欄は「営業時間」 */
export function splitHours(line: string): { day: string; hours: string } {
  const t = line.replace(/\s+/g, ' ').trim();
  const off = /^(定休日?|休業日?|休診日?|お?休み)\s*[：:／/]?\s*(.+)$/.exec(t);
  if (off) return { day: /^休診/.test(off[1]) ? '休診日' : '定休日', hours: off[2].trim() };
  const m = new RegExp(`^(${DAY}(?:曜日?)?(?:\\s*[・、,／/〜～~\\-－ー–]\\s*${DAY}(?:曜日?)?|${DAY}(?:曜日?)?)*)\\s*[：:]?\\s*(\\S.*)$`).exec(t);
  if (m) return { day: m[1].replace(/\s+/g, ''), hours: m[2].trim() };
  const l = /^([^\d：:]{1,12})[：:]\s*(.+)$/.exec(t);
  return l ? { day: l[1].trim(), hours: l[2].trim() } : { day: '営業時間', hours: t };
}

/** 住所を、郵便番号・市区町村まで・そのあと に分ける（検索に出す店の情報のため）。分けられなければ、全部を address に */
export function splitAddress(raw: string): { postalCode: string; city: string; address: string } {
  let t = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const p = /^〒?\s*(\d{3})-?(\d{4})\s*/.exec(t);
  if (p) t = t.slice(p[0].length);
  const m = /^((?:東京都|北海道|(?:京都|大阪)府|[^\d\s]{2,3}県)?\s*(?:[^\d\s]{1,6}?市[^\d\s]{1,4}?区|[^\d\s]{1,6}?市(?!郡)|[^\d\s]{1,6}?郡[^\d\s]{1,6}?[町村]|[^\d\s]{1,5}?[区町村]))\s*(.+)$/.exec(t);
  return { postalCode: p ? `${p[1]}-${p[2]}` : '', city: m ? m[1].replace(/\s+/g, '') : '', address: (m ? m[2] : t).trim() };
}

export const priceParts = (price: string): { price: string; period: string } => {
  const m = /^[¥￥]?\s*([\d,，.]+)\s*(円(?:.{0,12})?)?$/.exec(price.trim());
  return m ? { price: m[1].replace(/，/g, ','), period: m[2] ?? '円' } : { price: price.trim(), period: '' };
};
/** 2 つ並べる節の中で、見出しがその話題の側（左・右）。無ければ null */
const colOf = (b: Block, topic: RegExp): '1' | '2' | null => (b.type !== 'two-col' ? null : (['1', '2'] as const).find((n) => topic.test(str((b.data as Data)[`col${n}Title`]))) ?? null);

const TAIL = new Set(['contact', 'booking', 'meeting', 'map', 'hours', 'cta']);

/** look：足す節の色（サイト全体の配色の、薄い面と文字の色） */
export function applyImport(source: Block[], facts: ImportFacts, newId: () => string, look?: { surface: string; ink: string }): { blocks: Block[]; changed: string[] } {
  const blocks = structuredClone(source);
  const changed: string[] = [];
  const edit = (i: number, data: Data) => { blocks[i] = { ...blocks[i], data: { ...(blocks[i].data ?? {}), ...data } }; };
  const at = (type: string) => blocks.findIndex((b) => b?.type === type);
  /** 足す所：最後に並んでいる「問い合わせ・予約・地図・営業時間・ひと押し」の手前 */
  const insert = (type: Block['type'], data: Data) => {
    let i = blocks.length;
    while (i > 0 && TAIL.has(blocks[i - 1]?.type)) i--;
    blocks.splice(i === 0 ? blocks.length : i, 0, { id: newId(), type, data: { ...defaultBlockData(type), ...data } } as Block);
  };

  if (facts.catchphrase || facts.description) {
    const hero = at('hero');
    if (hero >= 0) edit(hero, { ...(facts.catchphrase ? { heading: facts.catchphrase } : {}), ...(facts.description ? { subheading: facts.description } : {}) });
    else blocks.unshift({ id: newId(), type: 'hero', data: { ...defaultBlockData('hero'), heading: facts.catchphrase, subheading: facts.description } } as Block);
    changed.push('最初の画面の文');
  }

  if (facts.services.length) {
    const list = at('services'), prices = at('price-table');
    if (list >= 0) edit(list, { items: facts.services.map((s) => ({ icon: '', title: s.name, description: s.description, price: s.price })) });
    else if (prices >= 0) {
      const before = ((blocks[prices].data as Data)?.plans as Data[] | undefined)?.[0];
      edit(prices, { plans: facts.services.map((s) => ({ features: [], highlighted: false, buttonText: str(before?.buttonText) || 'お問い合わせ', buttonLink: str(before?.buttonLink) || '#contact', name: s.name, description: s.description, ...priceParts(s.price) })) });
    } else insert('services', { items: facts.services.map((s) => ({ icon: '', title: s.name, description: s.description, price: s.price })) });
    changed.push('商品・サービス');
  }

  if (facts.hours.length) {
    const table = at('hours'), side = blocks.findIndex((b) => colOf(b, /営業|定休|診療/) !== null);
    if (table >= 0) edit(table, { schedule: facts.hours.map((h) => ({ day: h.day, hours: h.hours, closed: false })) });
    else if (side >= 0) edit(side, { [`col${colOf(blocks[side], /営業|定休|診療/)}Text`]: facts.hours.map((h) => `${h.day}　${h.hours}`).join('\n') });
    else insert('hours', { schedule: facts.hours.map((h) => ({ day: h.day, hours: h.hours, closed: false })) });
    changed.push('営業時間');
  }

  if (facts.address) {
    const side = blocks.findIndex((b) => colOf(b, /アクセス|所在地|住所|場所/) !== null);
    if (side >= 0) {
      const key = `col${colOf(blocks[side], /アクセス|所在地|住所|場所/)}Text`;
      const rest = str((blocks[side].data as Data)[key]).split('\n').filter((l) => l.trim() && !isPlaceholderText(l) && !l.includes(facts.address));
      edit(side, { [key]: [facts.address, ...rest.slice(1)].join('\n') });
    } else if (!JSON.stringify(blocks).includes(JSON.stringify(facts.address).slice(1, -1))) {
      const ask = facts.phone ? ['お電話', facts.phone] : at('contact') >= 0 ? ['お問い合わせ', 'このページのお問い合わせ欄からお送りください。'] : ['', ''];
      insert('two-col', { col1Title: 'アクセス', col1Text: facts.address, col2Title: ask[0], col2Text: ask[1] });
    }
    const map = at('map');
    const url = map >= 0 ? str((blocks[map].data as Data)?.embedUrl) : '';
    if (map >= 0 && (!url || mapPlaceOf(url) !== null)) edit(map, { embedUrl: mapEmbedUrl(facts.address) });   // 自分で入れた地図は、そのまま
    changed.push('住所・地図');
  }

  const dial = phoneHref(facts.phone);
  if (dial) {
    // 電話のボタン：すでに電話へつながる「ひと押し」があれば番号を替え、無ければ、お問い合わせの前に足す
    const call = { heading: 'お電話でのご相談', subtext: '', buttonText: `電話する（${facts.phone}）`, buttonLink: dial, ...(look ? { bgColor: look.surface, textColor: look.ink } : {}) };
    const cta = blocks.findIndex((b) => b.type === 'cta' && (/^tel:/.test(str((b.data as Data)?.buttonLink)) || !str((b.data as Data)?.heading).trim() || isPlaceholderText(str((b.data as Data)?.heading))));
    if (cta >= 0) edit(cta, /^tel:/.test(str((blocks[cta].data as Data)?.buttonLink)) ? { buttonText: call.buttonText, buttonLink: call.buttonLink } : call);
    else insert('cta', call);
    changed.push('電話番号');
  }
  return { blocks, changed };
}
