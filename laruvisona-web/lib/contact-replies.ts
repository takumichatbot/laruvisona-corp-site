/*
  問い合わせに送った返信の控え（contacts.extra_fields の replies）。2026-12-27
  前は、返信を送っても中身がどこにも残らず、だれが・いつ・何と返したかが分からなかった（同じ人に 2 回返す・返していないと思う）。
  ・新しいものから 10 件まで。1 件 2,000 字まで
  ・届いたか（status）は、メール配信の会社からの知らせで入る（app/api/resend/webhook。控え番号 id で引く）
*/
export type SavedReply = { at: string; text: string; by: string; id: string; status: string };
export const REPLIES_KEPT = 10;
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

export function repliesOf(extra: unknown): SavedReply[] {
  const list = extra && typeof extra === 'object' && !Array.isArray(extra) ? (extra as Record<string, unknown>).replies : null;
  return (Array.isArray(list) ? list : []).flatMap((x) => {
    const o = x && typeof x === 'object' ? x as Record<string, unknown> : {};
    return typeof o.text === 'string' && typeof o.at === 'string' ? [{ at: o.at, text: o.text, by: s(o.by, 254), id: s(o.id, 100), status: s(o.status, 20) }] : [];
  });
}
/** 返信を 1 件足した、新しい extra_fields */
export function withReply(extra: Record<string, unknown> | null | undefined, r: { at: string; text: string; by: string; id: string }): Record<string, unknown> {
  return { ...(extra ?? {}), last_replied_at: r.at, replies: [{ ...r, text: r.text.slice(0, 2000), status: 'accepted' }, ...repliesOf(extra)].slice(0, REPLIES_KEPT) };
}
/** 届いた・戻ってきたの知らせを、その返信に書く */
export function withReplyStatus(extra: Record<string, unknown>, id: string, status: string): Record<string, unknown> {
  return { ...extra, replies: repliesOf(extra).map((r) => (r.id && r.id === id ? { ...r, status } : r)) };
}
/** 画面に出す言葉（accepted は、送ったが、届いたかの知らせがまだのもの） */
export const REPLY_STATUS: Record<string, string> = { accepted: '送りました', delivered: '届きました', bounced: '届きませんでした（宛先から戻ってきました）', complained: '迷惑メール扱いにされました' };
export const replyFailed = (r: SavedReply) => r.status === 'bounced' || r.status === 'complained';
