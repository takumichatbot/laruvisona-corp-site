export type ContactSubmission = {
  siteId: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  type: 'contact' | 'booking';
  extraFields: Record<string, string>;
  /** サイトの A/B テストで、この訪問者に見せた案（公開のページが送る。lib/ab-test.ts） */
  abVariant: 'a' | 'b' | null;
  /** 項目を自分で決めた欄（lib/contact-items.ts）から届いた、そのほかの項目。見出しと中身の組。いままでの欄では null */
  items: Array<{ label: string; value: string }> | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(value: unknown, name: string, max: number, required = false): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw Error(`${name}を確認してください`);
  const result = value.trim();
  if ((required && !result) || result.length > max) throw Error(`${name}を確認してください`);
  return result;
}

export function parseContactSubmission(input: unknown): ContactSubmission {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('入力を確認してください');
  const v = input as Record<string, unknown>;
  if (typeof v.siteId !== 'string' || !UUID.test(v.siteId)) throw Error('サイトを確認してください');
  // 項目を自分で決めた欄：お名前・メールの欄が無いこともある（電話だけで受ける・アンケートなど）。何か 1 つは入っていること
  const items = v.items == null ? null : readItems(v.items);
  const name = text(v.name, 'お名前', 100, !items);
  const email = text(v.email, 'メールアドレス', 254, !items).toLowerCase();
  if (email ? !EMAIL.test(email) : !items) throw Error('メールアドレスを確認してください');
  const phone = text(v.phone, '電話番号', 40);
  const message = text(v.message, '内容', 10000);
  const type = v.type == null || v.type === 'contact' ? 'contact' : v.type === 'booking' ? 'booking' : null;
  if (!type) throw Error('お問い合わせ種別を確認してください');

  const extraFields: Record<string, string> = {};
  if (v.extraFields != null) {
    if (typeof v.extraFields !== 'object' || Array.isArray(v.extraFields)) throw Error('追加項目を確認してください');
    const entries = Object.entries(v.extraFields as Record<string, unknown>);
    if (entries.length > 20) throw Error('追加項目が多すぎます');
    for (const [key, value] of entries) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key)) throw Error('追加項目を確認してください');
      extraFields[key] = text(value, '追加項目', 1000);
    }
  }
  const abVariant = v.abVariant === 'a' || v.abVariant === 'b' ? v.abVariant : null;
  if (items && (type === 'booking' || (!name && !email && !phone && !message && !items.length))) throw Error('入力を確認してください');
  return { siteId: v.siteId, name, email, phone, message, type, extraFields, abVariant, items };
}
/** 見出しと中身の組（30 個まで・見出し 100 字・中身 2000 字まで） */
function readItems(v: unknown): Array<{ label: string; value: string }> {
  if (!Array.isArray(v) || v.length > 30) throw Error('追加項目を確認してください');
  return v.map((x) => {
    const o = (x && typeof x === 'object' && !Array.isArray(x) ? x : {}) as Record<string, unknown>;
    return { label: singleLine(text(o.label, '追加項目', 100, true)), value: text(o.value, '追加項目', 2000) };
  }).filter((x) => x.value);
}

/** HP が問い合わせに付ける控えの名前（送った結果・返信の控えなど）。項目の見出しに同じ文字があっても、控えと取り違えない */
const OWN_KEYS = new Set(['owner_email_status', 'customer_email_status', 'line_status', 'notification_at', 'webhook_status', 'webhook_at', 'webhook_code', 'owner_email_id', 'customer_email_id',
  'crm_status', 'crm_note', 'followup_at', 'last_replied_at', 'replies', 'ab_variant', 'slot_id', 'prepaid', 'laru_form', '__proto__', 'constructor', 'prototype']);
/** お客さまが入れた、そのほかの項目（送った結果などの、HP が付けた控えは除く）。以前の欄の値は「会社名: 山田商店」の形なので、見出しと中身に分ける */
export function customerItems(extra: unknown): Array<{ label: string; value: string }> {
  return Object.entries(extra && typeof extra === 'object' ? extra as Record<string, unknown> : {}).flatMap(([k, v]) => {
    if (OWN_KEYS.has(k) || typeof v !== 'string' || !v) return [];
    const m = /^[a-zA-Z0-9_-]+$/.test(k) ? /^([^:]{1,60}): ([\s\S]+)$/.exec(v) : null;
    return [m ? { label: m[1], value: m[2] } : { label: k, value: v }];
  });
}
/** 見出しのまま「追加の項目」に入れる（同じ見出しが 2 つあれば「（2）」を付ける） */
export function putItem(extra: Record<string, unknown>, label: string, value: string, max = 2000): void {
  const base = !label || OWN_KEYS.has(label) ? `項目：${label || 'その他'}` : label;
  let key = base;
  for (let n = 2; Object.hasOwn(extra, key); n++) key = `${base}（${n}）`;
  extra[key] = value.slice(0, max);
}

/**
 * 同じ内容の送り直し（押し直し・通信が切れての再送）を、2 件にしない時間。
 * 長くしない：お店の人が、届け先を直してから、同じ文でもう一度ためすことがある（そのときは、ちゃんと届くように）
 */
export const AGAIN_MS = 2 * 60_000;
/** お店へのメールを送れなかった分は、送り直しを受け付ける（もう一度、知らせを試す） */
export const mailFailed = (extra: unknown): boolean => ['failed', 'not_configured', 'bounced', 'complained'].includes(String((extra as Record<string, unknown> | null)?.owner_email_status ?? ''));
type SavedContact = { type?: unknown; name?: unknown; email?: unknown; phone?: unknown; message?: unknown; extra_fields?: unknown };
/** 保存してある 1 件が、いま届いたものと同じか（送った結果などの、HP が付けた控えは見ない） */
export function sameSubmission(saved: SavedContact, now: { type: string; name: string; email: string; phone: string; message: string }, extra: Record<string, unknown>): boolean {
  const t = (v: unknown) => String(v ?? '');
  if (t(saved.type) !== now.type || t(saved.name) !== now.name || t(saved.email) !== now.email || t(saved.phone) !== now.phone || t(saved.message) !== now.message) return false;
  const own = (o: unknown) => JSON.stringify(Object.entries(o && typeof o === 'object' ? o as Record<string, unknown> : {}).filter(([k, v]) => !OWN_KEYS.has(k) && v !== '').map(([k, v]) => [k, t(v)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  return own(saved.extra_fields) === own(extra);
}

export function validContactId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

type CrmStatus = 'new' | 'in_progress' | 'done' | 'lost';
export function parseContactUpdate(input: unknown): { id: string; updates: Record<string, unknown> } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('入力を確認してください');
  const v = input as Record<string, unknown>;
  if (!validContactId(v.id)) throw Error('問い合わせを確認してください');
  const updates: Record<string, unknown> = {};
  if (v.read !== undefined) {
    if (typeof v.read !== 'boolean') throw Error('既読状態を確認してください');
    updates.read = v.read;
  }
  if (v.crm_status !== undefined) {
    if (!['new', 'in_progress', 'done', 'lost'].includes(String(v.crm_status))) throw Error('対応状態を確認してください');
    updates.crm_status = v.crm_status as CrmStatus;
  }
  if (v.crm_tags !== undefined) {
    if (!Array.isArray(v.crm_tags) || v.crm_tags.length > 20) throw Error('タグを確認してください');
    updates.crm_tags = v.crm_tags.map(tag => text(tag, 'タグ', 40, true));
  }
  if (v.crm_note !== undefined) updates.crm_note = v.crm_note === null ? null : text(v.crm_note, 'メモ', 10000);
  if (v.crm_followup_at !== undefined) {
    if (v.crm_followup_at === null || v.crm_followup_at === '') updates.crm_followup_at = null;
    else if (typeof v.crm_followup_at === 'string' && v.crm_followup_at.length <= 40 && Number.isFinite(Date.parse(v.crm_followup_at))) updates.crm_followup_at = v.crm_followup_at;
    else throw Error('次に連絡する日時を確かめてください');
  }
  if (!Object.keys(updates).length) throw Error('変更内容がありません');
  return { id: v.id, updates };
}

/**
 * 対応状態・メモ・連絡する日は、列（crm_status・crm_note・crm_followup_at）の 1 か所だけ。問い合わせの画面・CRM の画面・アプリが、同じ値を見る（2026-12-28）。
 * 前の CRM の画面は、同じものを extra_fields に別に持っていた（問い合わせの画面で「対応中」にしても、CRM では「未対応」のまま）。
 * その値が残っている行は、読むときに列へ重ね、次に保存したときに列へ移す。残っていなければ null
 */
const OLD_STATUS: Record<string, CrmStatus> = { 未対応: 'new', 対応中: 'in_progress', 成約: 'done', NG: 'lost' };
type CrmRow = { crm_status?: string | null; crm_note?: string | null; crm_followup_at?: string | null; extra_fields?: unknown };
type CrmMoved = { crm_status: string; crm_note: string | null; crm_followup_at: string | null; extra_fields: Record<string, unknown> };
export function oldCrm(row: CrmRow): CrmMoved | null {
  const extra = row.extra_fields;
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return null;
  const { crm_status: state, crm_note: note, followup_at: follow, ...rest } = extra as Record<string, unknown>;
  if (state === undefined && note === undefined && follow === undefined) return null;
  const memo = typeof note === 'string' ? note.trim() : '', mine = row.crm_note ?? '';
  const at = typeof follow === 'string' && follow ? Date.parse(follow) : NaN;
  return {
    crm_status: row.crm_status && row.crm_status !== 'new' ? row.crm_status : OLD_STATUS[String(state)] ?? 'new',
    // 両方にメモがあるときは、どちらも残す（区切りは、問い合わせの画面の対応の記録と同じ）
    crm_note: (memo && !mine.includes(memo) ? [mine, memo].filter(Boolean).join('\n---\n') : mine).slice(0, 10_000) || null,
    crm_followup_at: row.crm_followup_at ?? (Number.isFinite(at) ? new Date(at).toISOString() : null),
    extra_fields: rest,
  };
}
export const foldCrm = <T extends CrmRow>(row: T): T => ({ ...row, ...oldCrm(row) });

/** 連絡する日を過ぎている（完了・失注にしたものは、もう数えない） */
export const followOver = (c: { crm_status?: string | null; crm_followup_at?: string | null }, now = new Date()): boolean =>
  !!c.crm_followup_at && Date.parse(c.crm_followup_at) <= now.getTime() && c.crm_status !== 'done' && c.crm_status !== 'lost';
/** 連絡する日の欄（日付だけ）と、保存してある日時（日本時間）。日付を変えていなければ、アプリで決めた時刻もそのまま残す。変えたら、その日の朝 9 時 */
export const followDay = (at: string | null | undefined): string => (at && Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at) + 9 * 3_600_000).toISOString().slice(0, 10) : '');
export const followAt = (day: string, before: string | null | undefined): string | null => (!day ? null : day === followDay(before) ? before! : `${day}T09:00:00+09:00`);

export function escapeContactHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export async function readRequestText(req: Request, maxBytes = 100000): Promise<string> {
  if (Number(req.headers.get('content-length')) > maxBytes) throw Error('too_large');
  const reader = req.body?.getReader();
  if (!reader) throw Error('invalid');
  const decoder = new TextDecoder();
  let json = '';
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw Error('too_large');
    }
    json += decoder.decode(value, { stream: true });
  }
  json += decoder.decode();
  return json;
}

export async function readContactBody(req: Request, maxBytes = 100000): Promise<Record<string, unknown>> {
  const parsed = JSON.parse(await readRequestText(req, maxBytes));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid');
  return parsed as Record<string, unknown>;
}
