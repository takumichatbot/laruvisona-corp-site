/*
  問い合わせの返信に使う定型文。サイトごとに 1 組（sites.settings_json の replyTemplates）。2026-12-31
  前は、足した文がそのブラウザの中にだけ残っていて、ほかのパソコンやアプリ、ほかのスタッフからは使えなかった。
  Web（components/ContactReplies.tsx）とアプリ（lib/app-screens/hp/contacts.ts）が、同じものを読み書きする。
*/
export type ReplyTemplate = { label: string; body: string };

export const REPLY_TEMPLATES_KEY = 'replyTemplates';
/** 1 つのサイトに置ける数・名前の長さ・文の長さ */
export const REPLY_LIMIT = { count: 20, label: 20, body: 2000 } as const;
/** まだ 1 度も直していないサイトに出す文 */
export const REPLY_DEFAULTS: ReplyTemplate[] = [
  { label: '初回返信', body: 'お問い合わせいただきありがとうございます。内容を確認しご連絡いたします。' },
  { label: '予約確定', body: 'ご予約いただきありがとうございます。日時を確定しました。ご不明な点はお気軽にご連絡ください。' },
  { label: 'フォロー', body: '先日はお問い合わせいただきありがとうございました。その後いかがでしょうか？' },
];

const row = (v: unknown): ReplyTemplate[] => {
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : {};
  const label = typeof o.label === 'string' ? o.label.replace(/\s+/g, ' ').trim().slice(0, REPLY_LIMIT.label) : '';
  const body = typeof o.body === 'string' ? o.body.trim().slice(0, REPLY_LIMIT.body) : '';
  return label && body ? [{ label, body }] : [];
};

/** サイトの設定から読む。1 度も保存していなければ、はじめの 3 つ。全部消したサイトは、空のまま */
export function replyTemplates(settings: unknown): ReplyTemplate[] {
  const v = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[REPLY_TEMPLATES_KEY] : undefined;
  return Array.isArray(v) ? v.flatMap(row).slice(0, REPLY_LIMIT.count) : REPLY_DEFAULTS;
}

/**
 * 1 つ足す・直す。同じ名前があれば、文を差し替える（同じ名前の札が並ばないように）。
 * was：直す前の名前（名前を変えるとき。並びの場所は、そのまま）
 */
export function putReply(list: ReplyTemplate[], label: string, body: string, was = ''): { list: ReplyTemplate[] } | { error: string; field: 'label' | 'body' } {
  const [one] = row({ label, body });
  if (!label.trim()) return { error: '定型文の名前を入れてください。', field: 'label' };
  if (!one) return { error: '定型文にする文を入れてください。', field: 'body' };
  const at = list.findIndex((t) => t.label === (was || one.label));
  if (at >= 0) return { list: list.map((t, i) => (i === at ? one : t)).filter((t, i) => i === at || t.label !== one.label) };
  if (list.length >= REPLY_LIMIT.count) return { error: `定型文は ${REPLY_LIMIT.count} 個までです。使わないものを消してから、足してください。`, field: 'label' };
  return { list: [...list, one] };
}

export const dropReply = (list: ReplyTemplate[], label: string): ReplyTemplate[] => list.filter((t) => t.label !== label);
