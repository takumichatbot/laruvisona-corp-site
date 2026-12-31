/*
  問い合わせの表（CSV）の中身。Web の「表で保存」と、アプリの「書き出し」で同じ列にする。2026-12-31
  前は、アプリの表に、フォームで足した項目（ご希望の日・人数 など）が入っていなかった
*/
import { customerItems } from './contact-contract';

export type CsvContact = {
  created_at?: string | null; type?: string | null; name?: string | null; email?: string | null; phone?: string | null; message?: string | null;
  crm_tags?: string[] | null; crm_note?: string | null; extra_fields?: unknown;
  /** 「お客さま」の名簿に移した分（タグとメモは、名簿が正しいので出さない） */
  roster?: string | null;
};
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '');
const oneLine = (s: string | null | undefined) => (s ?? '').replace(/\r?\n/g, ' ');

/** memo：タグとメモの列を、いつも付ける（名簿を使っていない会社）。使っている会社では、HP に残っている分があるときだけ付ける */
export function contactRows<T extends CsvContact>(list: T[], o: { site: (c: T) => string; status: (c: T) => string; memo: boolean }): string[][] {
  const labels = [...new Set(list.flatMap((c) => customerItems(c.extra_fields).map((x) => x.label)))].slice(0, 60);
  const memo = o.memo || list.some((c) => !c.roster && ((c.crm_tags ?? []).length || c.crm_note));
  return [
    ['日時', '種類', 'サイト', '名前', 'メール', '電話', '内容', '対応状態', ...(memo ? ['タグ', 'メモ'] : []), ...labels],
    ...list.map((c) => [
      time(c.created_at), c.type === 'booking' ? '予約' : '問い合わせ', o.site(c), c.name ?? '', c.email ?? '', c.phone ?? '', oneLine(c.message), o.status(c),
      ...(memo ? [c.roster ? '' : (c.crm_tags ?? []).join('|'), c.roster ? '' : oneLine(c.crm_note)] : []),
      ...labels.map((l) => oneLine(customerItems(c.extra_fields).filter((x) => x.label === l).map((x) => x.value).join(' / '))),
    ]),
  ];
}
