/*
  LARU HP に来た方を、LARU の「お客さま」の名簿（larubot）に入れるときの形。2026-12-28
  larubot の「Web の返事 20・21」：POST /api/hp/v1/companies/{cid}/customers。同じ ref は 1 つ（送り直すと、その 1 件が替わる）

  ・問い合わせ（HP のふつうのフォーム）・予約・注文・会員の 4 つ。電話・チャット・LARUbot のフォームで来た方は、larubot が自分で入れるので送らない
  ・予約の ref の番号は、予約の口（/api/laru/v1/…/booking/appointments）の id と同じ＝電話やチャットの AI が取った予約と、同じ 1 件になる
  ・メールアドレスも電話番号も無い方は、名簿に入れられないので送らない
  ここは形だけ。読む・送るは lib/hp-account/customers-sync.ts
*/
import { followDay, foldCrm } from './contact-contract';
import { isHeldName } from './scheduling/ai-booking';
import { dateLabel, jstDay } from './scheduling/config';
import { BLOCK } from './scheduling/shop-booking';

export type CustomerKind = 'inquiry' | 'booking' | 'order' | 'member';
export type CustomerItem = {
  ref: string; kind: CustomerKind; at: string;
  name?: string; email?: string; phone?: string; company?: string;
  /** 名簿の「これまで」に出る 1 行・金額（円）・HP の管理画面のその 1 件 */
  title?: string; amount?: number; url?: string; cancelled?: true;
  /** お知らせのメールを、送ってよいか（HP で止めた：false・もう一度登録した：true。書かなければ、いまのまま。lib/mail-stop.ts） */
  mail?: boolean;
  /** HP の問い合わせに付けていた段階・タグ・メモ・連絡する日を、名簿へ移す（「Web の返事 22」の 1 章の 5）。会社の人が名簿で変えた物は変わらない。何度送っても同じ */
  move?: CustomerMove;
};
/** 名簿に入れない方（ニュースレターに登録しただけの方）の「お知らせを止める」と、もう一度の登録。again は登録した時刻＝それより前に止めた分は、LARUbot のメールで止めた方でも戻る（「Web の返事 23」の 3 章） */
export type MailChoice = { ref: `subscriber:${string}`; email: string; mail: boolean; again?: string };
export type CustomerMove = { stage?: string; tags?: string[]; memo?: string; follow?: string };

type Row = Record<string, unknown>;
const objOf = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');
const iso = (v: unknown): string => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return new Date(Number.isFinite(t) ? t : 0).toISOString(); };
const yen = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);
const page = (base: string, path: string, q: Record<string, string>): string => `${base}/laruHP/${path}?${new URLSearchParams(q)}`;

/** 連絡先が 1 つも無ければ null。空の項目は、付けない */
function item(x: { ref: string; kind: CustomerKind; at: unknown; name: unknown; email: unknown; phone: unknown; company?: string; title: string; amount?: number; url: string; cancelled?: boolean }): CustomerItem | null {
  const email = text(x.email, 254), phone = text(x.phone, 40), name = text(x.name, 100);
  if (!/^[^\s@]+@[^\s@]+$/.test(email) && !/\d{6,}/.test(phone.replace(/\D/g, ''))) return null;
  return {
    ref: x.ref, kind: x.kind, at: iso(x.at), ...(name && !isHeldName(name) ? { name } : {}), ...(email.includes('@') ? { email } : {}), ...(phone ? { phone } : {}),
    ...(x.company ? { company: x.company } : {}), ...(x.title ? { title: x.title } : {}), ...(x.amount ? { amount: x.amount } : {}), url: x.url, ...(x.cancelled ? { cancelled: true as const } : {}),
  };
}

/** 問い合わせの欄で、会社名を入れてもらう項目（lib/contact-items.ts の toLaruFields と同じ見分け方） */
const COMPANY = /^company$|会社名|屋号|法人名|貴社名/;
export function inquiryItem(r: Row, base: string): CustomerItem | null {
  const extra = objOf(r.extra_fields), booking = r.type === 'booking';
  // 予約（空いている時間から選ぶ形）の控え：予約として送る
  if (extra.appointment_id) return null;
  const company = text(Object.entries(extra).find(([k, v]) => COMPANY.test(k) && typeof v === 'string' && v.trim())?.[1], 100);
  const kind = text(extra.inquiry_type, 40), said = text(r.message, 60), head = booking ? '予約のリクエスト' : 'お問い合わせ';
  return item({ ref: `contact:${r.id}`, kind: booking ? 'booking' : 'inquiry', at: r.created_at, name: r.name, email: r.email, phone: r.phone, company,
    title: `${head}${kind ? `（${kind}）` : ''}${said ? `：${said}` : ''}`, url: page(base, 'contacts', { site: String(r.site_id), id: String(r.id) }) });
}
/**
 * 引っ越しで送る中身。無ければ undefined
 *   段階：対応中・失注は、同じ名前で。「完了」は、その問い合わせが済んだ印（成約かどうかは分からない）なので送らない。HP の問い合わせに、そのまま残る
 *   連絡する日：済んだ・失注の問い合わせの分は、もう数えていない日なので送らない
 */
export function moveOf(r: Row): CustomerMove | undefined {
  const c = foldCrm(r as { crm_status?: string | null; crm_note?: string | null; crm_followup_at?: string | null; extra_fields?: unknown }), state = c.crm_status ?? 'new';
  const tags = (Array.isArray(r.crm_tags) ? r.crm_tags : []).map((t) => text(t, 40)).filter(Boolean), memo = typeof c.crm_note === 'string' ? Array.from(c.crm_note.trim()).slice(0, MOVE_MEMO).join('') : '', follow = state === 'done' || state === 'lost' ? '' : followDay(c.crm_followup_at);
  const out: CustomerMove = { ...(state === 'in_progress' ? { stage: '対応中' } : state === 'lost' ? { stage: '失注' } : {}), ...(tags.length ? { tags } : {}), ...(memo ? { memo } : {}), ...(follow ? { follow } : {}) };
  return Object.keys(out).length ? out : undefined;
}
/** 名簿のメモに入る長さ。これより長いメモは、HP の問い合わせにも残して見せる */
export const MOVE_MEMO = 2000;
/** 予約。支払いを待っているあいだ・期限が切れたものは、まだ（もう）予約ではないので送らない。お店が入れた「受け付けない時間」も、人ではないので送らない */
export function appointmentItem(r: Row, base: string): CustomerItem | null {
  if ((r.status !== 'confirmed' && r.status !== 'canceled') || r.service_id === BLOCK) return null;
  const when = String(r.starts_at), staff = text(r.staff_name, 40);
  return item({ ref: `booking:${r.id}`, kind: 'booking', at: r.created_at, name: r.name, email: r.email, phone: r.phone, amount: yen(r.price), cancelled: r.status === 'canceled',
    title: `${text(r.service_name, 80)}（${dateLabel(when)}${Number(r.party) > 0 ? `・${Number(r.party)} 名` : ''}${staff ? `・${staff}` : ''}）`, url: page(base, 'booking/schedule', { siteId: String(r.site_id), date: jstDay(new Date(when)), id: String(r.id) }) });
}
export function orderItem(r: Row, base: string): CustomerItem | null {
  const items = (Array.isArray(r.items) ? r.items : []).map(objOf), first = text(items[0]?.name, 80) || 'ご注文';
  return item({ ref: `order:${r.id}`, kind: 'order', at: r.created_at, name: r.customer_name, email: r.customer_email, phone: r.customer_phone, amount: yen(r.amount), cancelled: r.status === 'canceled' || r.status === 'refunded',
    title: items.length > 1 ? `${first} ほか ${items.length - 1} 点` : first, url: page(base, 'orders', { siteId: String(r.site_id), id: String(r.id) }) });
}
export function memberItem(r: Row, base: string): CustomerItem | null {
  return item({ ref: `member:${r.id}`, kind: 'member', at: r.created_at, name: r.name, email: r.email, phone: '', title: '会員登録', url: page(base, 'members', { siteId: String(r.site_id) }) });
}
