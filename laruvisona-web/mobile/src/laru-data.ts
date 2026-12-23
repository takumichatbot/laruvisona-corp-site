/*
  larubot.tokyo から読む、電話（LARU CALL）・チャット（LARUbot）・SEO（LARU SEO）の中身。2026-12-17
  決まりだけを持つ（通信は外から渡す。src/laru-auth.ts の laruAuth.request を渡す。試験は見本を渡す）。

  ・口の形は、larubot.tokyo 側の 21 回目の返事（出荷 330・2026-12-17）。答えの例は tests/fixtures/larubot-app-data-examples-20261217.json。
    形が変わったら、ここの読み取りだけを直す（別の名前も読めるようにしてあるのは、口ができる前の案の名残り）
  ・続きがあるかは next だけで見る（items が少ない・空でも、next があれば続きがある）。next は中身を読まずに before へ入れる
  ・sample＝見本（審査用の会社で、本物のデータが無いときに larubot が返す作り物）。画面に「見本」と出す
  ・名前・電話番号・会話の本文は、アプリが larubot から直接読むだけ（HP のサーバーは通さない・端末に残さない）
  ・「口がまだ無い（404）」「その会社・その人は使えない（403）」「読めなかった（通信・その他）」を分けて返す。
    画面は、紹介・わけ・やり直しを出し分ける（口が出る前のアプリでも壊れない）
  ・答えの知らない項目は読まずに捨てる。足りない項目は、無いものとして扱う（画面を壊さない）
  ・断られたときの error_description は、larubot が決めた日本語の文。そのまま画面に出す
*/
import { LaruAuthError, type HttpResult } from './laru-auth-core';
import { plainWords } from './plain-words';

export type LaruRequest = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, json?: Record<string, unknown>) => Promise<HttpResult>;

/**
 * unavailable＝口がまだ無い・denied＝この会社・この人は使えない（わけを出す）・error＝読めなかった（やり直せる）。
 * relogin＝この端末のログインが終わっている（ログインの画面へ戻す）
 */
/** conflict：ほかの人の操作と重なった（409。返信：別の担当者が対応中）。画面は文を出して、読み直す */
/** fields：入力がだめだった項目ごとの文（400 の fields。記事を直すときなど） */
/** offline：サーバーに届かなかった（つながらない）。サーバーが断ったものとは分ける */
/** retryAfter：回数の上限に当たったとき（429）に、次に読むまで待つ秒数（larubot の 38 回目の 1-4） */
export type DataFail = { ok: false; reason: 'unavailable' | 'denied' | 'error'; message: string; relogin?: true; conflict?: true; offline?: true; fields?: Record<string, string>; retryAfter?: number };
export type DataResult<T> = { ok: true; value: T } | DataFail;
export type Listing<T> = { items: T[]; next: string | null; counts: Record<string, number>; sample: boolean };

/**
 * larubot の対応の状態：open＝未対応・taken＝対応中（だれかが受け持っている）・done＝完了・
 * none＝対応不要（AI が通話の中で答え終えた電話など。未対応の数・一覧に入らない。handled も true。38 回目の 2-2）
 */
export type ReceptionStatus = 'open' | 'taken' | 'done' | 'none';
export type Reception = {
  id: string; at: string | null; callerName: string | null;
  /** 一覧ではマスクした形（090-****-0001）。中身では、見せてよいとき、そのままの番号 */
  callerNumber: string | null;
  title: string | null;
  /** 人の対応（折り返しなど）がまだ要るか */
  callback: boolean;
  /** 完了・対応不要のとき true */
  handled: boolean; durationSec: number | null;
  /** 無い答えのときは null（handled・callback から見る） */
  status: ReceptionStatus | null; statusLabel: string | null; callbackLabel: string | null;
  handledBy: string | null; handledAt: string | null;
};
export type ReceptionDetail = Reception & {
  summary: string; fields: Array<{ label: string; value: string }>;
  transcript: Array<{ who: 'caller' | 'ai' | 'staff'; text: string }> | null;
  /** 折り返し先の番号（そのまま）。無ければ null */
  callbackNumber: string | null;
  canHandle: boolean;
  /** 「対応不要」の電話を、担当者が未対応に戻せるか（can_reopen。39 回目の 2 章。閲覧だけの人は false）。戻すのは handled: false。一度戻すと、もう自動では対応不要にならない */
  canReopen: boolean;
  sample: boolean;
};
export type Conversation = {
  id: string; at: string | null; startedAt: string | null; channel: string | null;
  visitorName: string | null; preview: string | null; open: boolean; unread: boolean;
  /** この相手を止めている（これからの発言は、AI に渡らず・保存もされず・知らせも届かない。38 回目の 2-4） */
  blocked: boolean;
};
/** by＝担当者の表示名（付くことがある）。image＝larubot に預かっている画像の URL（1 時間だけ有効。保存しない） */
export type ChatMessage = { who: 'visitor' | 'ai' | 'staff'; text: string; at: string | null; by: string | null; image: string | null };
/** 会話の状態（larubot の 27 回目の G-2）：AI が対応中・未担当・対応中・お客様の返信待ち・完了 */
export type ChatStatus = 'ai' | 'waiting' | 'staff' | 'customer' | 'done';
export type ChatPerson = { id: string; name: string };
/** 社内メモ。id があれば直す・消すができる（larubot の 31 回目の 1-4。canEdit：書いた本人・canDelete：本人か会社の管理者） */
export type ChatMemo = { id: string | null; text: string; by: string | null; at: string | null; canEdit: boolean; canDelete: boolean };
export type ConversationDetail = Conversation & {
  messages: ChatMessage[]; canReply: boolean; sample: boolean;
  /**
   * 返信に画像を付けられる会話か：larubot の印 can_send_image（34 回目の 1 章・出荷 364）。印が届かない間は、
   * ホームページのチャット（channel が web）の会話だけ（31 回目の 1-2。LINE などの会話は 400 で何も送らない）。付けるときは uploads で預けた file_id を送る
   */
  canSendImage: boolean;
  /**
   * 担当者向けの操作（受け持つ・担当を変える・メモ・完了と再開・AI に戻す）が使える会話か：larubot の印 can_operate（34 回目の 1 章・出荷 364。
   * 審査用の会社の見本の会話も true）。印が届かない間は、status が届いた会話だけ true（古い形・LARU OS が動いていない会社では、操作のボタンを出さない）
   */
  ops: boolean; status: ChatStatus | null; statusLabel: string | null;
  assignee: (ChatPerson & { me: boolean }) | null; members: ChatPerson[]; memos: ChatMemo[];
  /** 「この相手を止める」「もう一度受け付ける」を出してよいか・どこまで止まるかの説明（確かめの画面に、そのまま出す。38 回目の 2-4） */
  canBlock: boolean; blockHelp: string | null;
};
export type CannedReply = { id: string; title: string; text: string };
/**
 * フォームの受付（LARUbot の Web フォームから届いた問い合わせ）の一覧の 1 件。口は larubot へのお願い（019）。
 * handled：対応済みか（larubot が分からないときは null＝未対応の印を出さない。案件が消された・CRM が無い・14 日より前）。preview：中身の書き出し
 * unread：この人が、まだ開いていない（受付の画面 bot.crm.form_receipt を開くと、larubot の側で既読になる）
 * canView：この人が中身を見られるか（false のとき、name と preview は届かない。行は出すが、開けない）。42 回目の 2
 */
export type FormReceipt = { id: string; at: string | null; form: string | null; name: string | null; preview: string | null; handled: boolean | null; unread: boolean; canView: boolean };
export type ArticleStatus = 'draft' | 'scheduled' | 'published';
/** 記事を直すときに送る項目（直すものだけ） */
export type ArticlePatch = { title?: string; description?: string; keyword?: string; body_html?: string };
export type Article = {
  id: string; title: string; status: ArticleStatus; keyword: string | null;
  /** larubot は、公開した時刻・公開の予定を持っていない（publishedAt・scheduledAt はいつも null）。日付は updatedAt か createdAt で出す */
  createdAt: string | null; updatedAt: string | null; publishedAt: string | null; scheduledAt: string | null; url: string | null;
};
/** canEdit・canDelete：直す・消すボタンを出してよいか（larubot の 28 回目。管理者とメンバーで true。閲覧だけの人は false） */
export type ArticleDetail = Article & { description: string; bodyHtml: string; canPublish: boolean; canEdit: boolean; canDelete: boolean; sample: boolean };

/* ── 読み取り（形が違うものは捨てる） ── */
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown, max = 500): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s.slice(0, max) : null;
};
const iso = (v: unknown): string | null => {
  const s = str(v, 40);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const first = (o: Obj, ...keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
/** https の URL だけ（アプリの中のブラウザで開く先。ほかの形は出さない） */
const httpsUrl = (v: unknown): string | null => {
  const s = str(v, 1000);
  if (!s) return null;
  try { const u = new URL(s); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; }
};

/** ID は文字として扱う（電話と SEO は数字・チャットは c_ で始まる 140 文字ほど・見本は sample- で始まる） */
const ID_MAX = 300;
const RECEPTION_STATUS: Record<string, ReceptionStatus> = { open: 'open', taken: 'taken', done: 'done', none: 'none' };
export function parseReception(v: unknown): Reception | null {
  const o = obj(v);
  const id = o ? str(o.id, ID_MAX) : null;
  if (!o || !id) return null;
  return {
    id,
    at: iso(first(o, 'at', 'started_at', 'created_at')),
    callerName: str(first(o, 'caller_name', 'name'), 80),
    callerNumber: str(first(o, 'caller_number', 'from_number'), 40),
    title: str(first(o, 'title', 'subject'), 120),
    callback: first(o, 'callback', 'needs_callback', 'needs_followup') === true,
    handled: first(o, 'handled', 'done') === true,
    durationSec: count(o.duration_sec),
    status: RECEPTION_STATUS[String(o.status ?? '').toLowerCase()] ?? null,
    statusLabel: str(o.status_label, 20),
    callbackLabel: str(o.callback_label, 60),
    handledBy: str(o.handled_by, 80),
    handledAt: iso(o.handled_at),
  };
}

const TALKER: Record<string, 'caller' | 'ai' | 'staff'> = { caller: 'caller', customer: 'caller', user: 'caller', ai: 'ai', assistant: 'ai', bot: 'ai', staff: 'staff', agent: 'staff', operator: 'staff' };
export function parseReceptionDetail(v: unknown): ReceptionDetail | null {
  const base = parseReception(v);
  const o = obj(v);
  if (!base || !o) return null;
  const fields = (Array.isArray(o.fields) ? o.fields : []).flatMap((f) => {
    const x = obj(f);
    const label = x ? str(x.label, 60) : null;
    const value = x ? str(x.value, 600) : null;
    return label && value ? [{ label, value }] : [];
  }).slice(0, 30);
  const transcript = Array.isArray(o.transcript)
    ? o.transcript.flatMap((m) => {
      const x = obj(m);
      const text = x ? str(x.text, 2000) : null;
      return x && text ? [{ who: TALKER[String(x.who ?? '').toLowerCase()] ?? 'caller', text }] : [];
    }).slice(0, 400)
    : null;
  return {
    ...base,
    summary: str(o.summary, 3000) ?? '',
    fields,
    transcript: transcript && transcript.length ? transcript : null,
    callbackNumber: str(o.callback_number, 40),
    canHandle: o.can_handle === true,
    canReopen: o.can_reopen === true,
    sample: o.sample === true,
  };
}

export function parseConversation(v: unknown): Conversation | null {
  const o = obj(v);
  const id = o ? str(o.id, ID_MAX) : null;
  if (!o || !id) return null;
  return {
    id,
    at: iso(first(o, 'at', 'last_message_at', 'updated_at', 'started_at')),
    startedAt: iso(first(o, 'started_at', 'created_at')),
    channel: str(o.channel, 30),
    visitorName: str(first(o, 'visitor_name', 'name'), 80),
    preview: str(first(o, 'preview', 'last_message'), 200),
    open: first(o, 'open', 'needs_human') === true,
    unread: o.unread === true,
    blocked: o.blocked === true,
  };
}

const SPEAKER: Record<string, ChatMessage['who']> = { visitor: 'visitor', user: 'visitor', customer: 'visitor', ai: 'ai', assistant: 'ai', bot: 'ai', staff: 'staff', agent: 'staff', operator: 'staff' };
export function parseConversationDetail(v: unknown): ConversationDetail | null {
  const base = parseConversation(v);
  const o = obj(v);
  if (!base || !o) return null;
  const messages = (Array.isArray(o.messages) ? o.messages : []).flatMap((m) => {
    const x = obj(m);
    const text = x ? str(x.text, 4000) : null;
    const image = x ? httpsUrl(x.image) : null;
    // 画像だけの発言（文が空）も残す
    return x && (text || image) ? [{ who: SPEAKER[String(x.who ?? '').toLowerCase()] ?? 'visitor', text: text ?? '', at: iso(x.at), by: str(x.by, 60), image }] : [];
  }).slice(-500);
  const status = typeof o.status === 'string' && (CHAT_STATUS as readonly string[]).includes(o.status) ? o.status as ChatStatus : null;
  const a = obj(o.assignee);
  const aid = a ? str(a.id, ID_MAX) : null;
  const person = (x: unknown): ChatPerson[] => { const p = obj(x); const id = p ? str(p.id, ID_MAX) : null; const name = p ? str(p.name, 60) : null; return id && name ? [{ id, name }] : []; };
  return {
    ...base, messages, canReply: o.can_reply === true, sample: o.sample === true,
    canSendImage: typeof o.can_send_image === 'boolean' ? o.can_send_image : base.channel === 'web',
    ops: typeof o.can_operate === 'boolean' ? o.can_operate : status !== null, status, statusLabel: str(o.status_label, 30),
    canBlock: o.can_block === true, blockHelp: str(o.block_help, 400),
    assignee: a && aid ? { id: aid, name: str(a.name, 60) ?? '', me: a.me === true } : null,
    members: (Array.isArray(o.members) ? o.members : []).flatMap(person).slice(0, 200),
    memos: (Array.isArray(o.memos) ? o.memos : []).flatMap((m) => {
      const x = obj(m); const text = x ? str(x.text, 4000) : null;
      const mid = x ? str(x.id, ID_MAX) : null;
      return x && text ? [{ id: mid, text, by: str(x.by, 60), at: iso(x.at), canEdit: !!mid && x.can_edit === true, canDelete: !!mid && x.can_delete === true }] : [];
    }).slice(-20),
  };
}
const CHAT_STATUS = ['ai', 'waiting', 'staff', 'customer', 'done'] as const;

const STATUS: Record<string, ArticleStatus> = { draft: 'draft', scheduled: 'scheduled', published: 'published', wp_synced: 'published' };
export function parseFormReceipt(v: unknown): FormReceipt | null {
  const o = obj(v);
  const id = o ? str(o.id, ID_MAX) : null;
  if (!o || !id) return null;
  return {
    id,
    at: iso(first(o, 'at', 'received_at', 'created_at')),
    form: str(first(o, 'form', 'form_title'), 100),
    name: str(first(o, 'name', 'visitor_name'), 80),
    preview: str(first(o, 'preview', 'summary', 'message'), 200),
    handled: typeof o.handled === 'boolean' ? o.handled : null,
    unread: o.unread === true,
    canView: o.can_view !== false,
  };
}

export function parseArticle(v: unknown): Article | null {
  const o = obj(v);
  const id = o ? str(o.id, ID_MAX) : null;
  const title = o ? str(o.title, 200) : null;
  if (!o || !id || !title) return null;
  return {
    id, title,
    status: STATUS[String(o.status ?? '').toLowerCase()] ?? 'draft',
    keyword: str(first(o, 'keyword', 'target_keyword'), 120),
    createdAt: iso(o.created_at),
    updatedAt: iso(o.updated_at),
    publishedAt: iso(o.published_at),
    scheduledAt: iso(o.scheduled_at),
    url: httpsUrl(o.url),
  };
}
export function parseArticleDetail(v: unknown): ArticleDetail | null {
  const base = parseArticle(v);
  const o = obj(v);
  if (!base || !o) return null;
  return {
    ...base,
    description: str(first(o, 'description', 'meta_description'), 600) ?? '',
    bodyHtml: typeof o.body_html === 'string' ? o.body_html.slice(0, 400_000) : '',
    canPublish: o.can_publish === true,
    canEdit: o.can_edit === true,
    canDelete: o.can_delete === true,
    sample: o.sample === true,
  };
}

function parseListing<T>(d: Obj, one: (v: unknown) => T | null): Listing<T> | null {
  if (!Array.isArray(d.items)) return null;
  const counts: Record<string, number> = {};
  const c = obj(d.counts);
  if (c) for (const [k, v] of Object.entries(c)) { const n = count(v); if (n !== null && /^[a-z_]{1,30}$/.test(k)) counts[k] = n; }
  return {
    items: d.items.flatMap((x) => { const v = one(x); return v ? [v] : []; }).slice(0, 100),
    next: str(d.next, 2000),
    counts,
    sample: d.sample === true,
  };
}

export function createLaruData(request: LaruRequest) {
  const base = (cid: string) => `/api/v1/companies/${encodeURIComponent(cid)}`;
  const query = (p: Record<string, string | number | null | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
    const s = q.toString();
    return s ? `?${s}` : '';
  };

  /** missing：404 の扱い。一覧は「口がまだ無い」、中身は「その 1 件が無い」 */
  async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, json: Record<string, unknown> | undefined,
    pick: (d: Obj) => T | null, missing: 'unavailable' | 'gone'): Promise<DataResult<T>> {
    let r: HttpResult;
    try {
      r = await request(method, path, json);
    } catch (e) {
      if (e instanceof LaruAuthError && e.code === 'login_required') return { ok: false, reason: 'error', message: 'もう一度ログインしてください。', relogin: true };
      return { ok: false, reason: 'error', message: '通信できませんでした。電波の良い所で、もう一度お試しください。', offline: true };
    }
    const desc = typeof r.data?.error_description === 'string' ? plainWords(r.data.error_description.trim().slice(0, 300)) : '';
    if ((r.status === 200 || r.status === 201) && r.data) {
      const v = pick(r.data);
      return v !== null ? { ok: true, value: v } : { ok: false, reason: 'error', message: '読み取れませんでした。時間をおいて開き直してください。' };
    }
    if (r.status === 404 || r.status === 405 || r.status === 501) {
      return missing === 'unavailable'
        ? { ok: false, reason: 'unavailable', message: desc }
        : { ok: false, reason: 'error', message: desc || '見つかりませんでした（消されたか、見られなくなっています）。' };
    }
    if (r.status === 403) return { ok: false, reason: 'denied', message: desc || 'この会社では、いまこの画面を使えません。' };
    // 入力がだめ（400）：項目ごとの文（fields）があれば、その項目の下に出せるように渡す
    if (r.status === 400 || r.status === 422) {
      const f = obj(r.data?.fields);
      const fields: Record<string, string> = {};
      if (f) for (const [k, v] of Object.entries(f)) { const t = str(v, 200); if (t && /^[a-z][a-z0-9_]{0,39}$/.test(k)) fields[k] = plainWords(t); }
      return { ok: false, reason: 'error', message: desc || '入力を確かめてください。', ...(Object.keys(fields).length ? { fields } : {}) };
    }
    if (r.status === 401) return { ok: false, reason: 'error', message: 'もう一度ログインしてください。' };
    if (r.status === 429) return { ok: false, reason: 'error', message: desc || '回数が多すぎます。少し待ってからお試しください。', ...(r.retryAfter ? { retryAfter: r.retryAfter } : {}) };
    if (r.status === 409) return { ok: false, reason: 'error', message: desc || 'ほかの方の操作と重なりました。読み直してから、もう一度お試しください。', conflict: true };
    return { ok: false, reason: 'error', message: desc || '読み込めませんでした。時間をおいて開き直してください。' };
  }

  return {
    /** state：all・open（だれも手を付けていない＝Web の未対応と同じ）・taken（対応中。larubot の 31 回目の 1-1） */
    receptions(cid: string, o: { state?: 'all' | 'open' | 'taken'; before?: string | null; limit?: number } = {}) {
      return call('GET', `${base(cid)}/call/receptions${query({ limit: o.limit ?? 30, state: o.state ?? 'all', before: o.before })}`, undefined,
        (d) => parseListing(d, parseReception), 'unavailable');
    },
    reception(cid: string, id: string) {
      return call('GET', `${base(cid)}/call/receptions/${encodeURIComponent(id)}`, undefined, parseReceptionDetail, 'gone');
    },
    setHandled(cid: string, id: string, handled: boolean) {
      return call('POST', `${base(cid)}/call/receptions/${encodeURIComponent(id)}/handled`, { handled }, parseReceptionDetail, 'gone');
    },
    conversations(cid: string, o: { state?: 'all' | 'open'; before?: string | null; limit?: number } = {}) {
      return call('GET', `${base(cid)}/chat/conversations${query({ limit: o.limit ?? 30, state: o.state ?? 'all', before: o.before })}`, undefined,
        (d) => parseListing(d, parseConversation), 'unavailable');
    },
    conversation(cid: string, id: string) {
      return call('GET', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}`, undefined, parseConversationDetail, 'gone');
    },
    /** 担当者として返信する（can_reply が true の会話だけ。画面はそのときだけ入力の欄を出す）。答えは、送ったあとの会話の中身 */
    /**
     * clientId：返信ごとの印（英数字 64 字まで）。送り直しても、お客さまに二重に届かない（larubot は同じ印を 1 回だけ送る。24 回目の 6-2）。
     * ほかの人が担当中なら 409（conflict）
     */
    reply(cid: string, id: string, text: string, clientId?: string, imageFileId?: string | null) {
      const json: Record<string, unknown> = { text };
      if (clientId && /^[A-Za-z0-9]{1,64}$/.test(clientId)) json.client_id = clientId;
      // 画像（larubot の uploads で預けた file_id。31 回目の 1-2）。文と画像のどちらかが要る（両方なら、文 → 画像の順に届く）
      if (imageFileId) json.file_id = imageFileId.slice(0, ID_MAX);
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/messages`, json, parseConversationDetail, 'gone');
    },
    /**
     * 担当者向けの操作（larubot の 27 回目の G-2。答えは、操作したあとの会話の中身）。
     * claim：自分が受け持つ（ほかの人が先に受け持っていたら 409）。reassign：担当をほかのメンバーに変える。
     * memo：社内メモ（4,000 字まで・お客様には出ない）。resolve：完了（reopen で再開）。release：AI の対応に戻す（担当を外す）。
     * 見本の会話・LARU OS が動いていない会社は 403
     */
    claim(cid: string, id: string) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/claim`, {}, parseConversationDetail, 'gone');
    },
    reassign(cid: string, id: string, userId: string) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/claim`, { user_id: userId, reassign: true }, parseConversationDetail, 'gone');
    },
    memo(cid: string, id: string, text: string) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/memo`, { text: text.slice(0, 4000) }, parseConversationDetail, 'gone');
    },
    /** 社内メモを直す（書いた本人だけ・403 は文のまま）・消す（本人か会社の管理者）。答えは操作したあとの会話の中身（31 回目の 1-4） */
    memoEdit(cid: string, id: string, memoId: string, text: string) {
      return call('PUT', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/memo/${encodeURIComponent(memoId)}`, { text: text.slice(0, 4000) }, parseConversationDetail, 'gone');
    },
    memoDelete(cid: string, id: string, memoId: string) {
      return call('DELETE', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/memo/${encodeURIComponent(memoId)}`, undefined, parseConversationDetail, 'gone');
    },
    resolve(cid: string, id: string, reopen = false) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/resolve`, reopen ? { reopen: true } : {}, parseConversationDetail, 'gone');
    },
    release(cid: string, id: string) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/release`, {}, parseConversationDetail, 'gone');
    },
    /**
     * 迷惑な相手を止める・もう一度受け付ける（undo）。答えは、操作したあとの会話の中身（38 回目の 2-4）。
     * 止めると、その会話は完了になり、返信・担当・再開は 409（社内メモは書ける）。見本の会話では、見本の印に書くだけ
     */
    block(cid: string, id: string, undo = false) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/block`, undo ? { undo: true } : {}, parseConversationDetail, 'gone');
    },
    /**
     * フォームの受付の一覧（すべてのフォームの分を、新しい順に）。larubot の出荷 383（2026-12-23）から本物の口がある。
     * 口が無い larubot（404）は unavailable（画面の記述から読む。src/form-receipts.ts）。受付を見られない人は 403＝denied（行を出さない）
     */
    formReceipts(cid: string, o: { state?: 'all' | 'open'; before?: string | null; limit?: number } = {}) {
      return call('GET', `${base(cid)}/chat/form_receipts${query({ limit: o.limit ?? 30, state: o.state ?? 'all', before: o.before })}`, undefined,
        (d) => parseListing(d, parseFormReceipt), 'unavailable');
    },
    /** 定型文の一覧（返信の欄に入れて使う。使えないプランの会社は 403＝denied） */
    canned(cid: string) {
      return call('GET', `${base(cid)}/chat/canned`, undefined, (d) => ({
        items: (Array.isArray(d.items) ? d.items : []).flatMap((x): CannedReply[] => {
          const c = obj(x); const id = c ? str(c.id, ID_MAX) : null; const title = c ? str(c.title, 100) : null; const text = c ? str(c.text, 4000) : null;
          return id && title && text ? [{ id, title, text }] : [];
        }).slice(0, 200),
        sample: d.sample === true,
      }), 'unavailable');
    },
    /** 既読にする（会話を開いたとき）。答えは {"unread": 0}（その会話の、まだ読んでいない数）。口がまだ無いあいだは unavailable（画面は止めない） */
    markRead(cid: string, id: string) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/read`, {}, (d) => ({ unread: typeof d.unread === 'number' && d.unread > 0 ? Math.floor(d.unread) : 0 }), 'unavailable');
    },
    articles(cid: string, o: { status?: 'all' | ArticleStatus; before?: string | null; limit?: number } = {}) {
      return call('GET', `${base(cid)}/seo/articles${query({ limit: o.limit ?? 30, status: o.status ?? 'all', before: o.before })}`, undefined,
        (d) => parseListing(d, parseArticle), 'unavailable');
    },
    article(cid: string, id: string) {
      return call('GET', `${base(cid)}/seo/articles/${encodeURIComponent(id)}`, undefined, parseArticleDetail, 'gone');
    },
    /** 記事を公開する（can_publish が true の記事だけ。画面はそのときだけボタンを出す）。答えは、公開したあとの記事の中身 */
    publish(cid: string, id: string) {
      return call('POST', `${base(cid)}/seo/articles/${encodeURIComponent(id)}/publish`, {}, parseArticleDetail, 'gone');
    },
    /**
     * 記事を直す（can_edit の記事だけ。larubot の 28 回目の 3 章）。送るのは直す項目だけ（送らない項目は変わらない）。
     * 本文は larubot が公開ページと同じ決まりで洗ってから保存する。答えは、直したあとの記事の中身
     */
    updateArticle(cid: string, id: string, patch: ArticlePatch) {
      const body: Record<string, unknown> = {};
      for (const k of ['title', 'description', 'keyword', 'body_html'] as const) if (typeof patch[k] === 'string') body[k] = patch[k];
      return call('PUT', `${base(cid)}/seo/articles/${encodeURIComponent(id)}`, body, parseArticleDetail, 'gone');
    },
    /**
     * 本文の選んだ所を AI で直す（larubot の 35 回目の 5-1。1 社 1 日 50 回）。保存はしない（アプリが本文に入れて、保存はいつもの口）。
     * 答えの html は larubot が公開ページと同じ決まりで洗ってある（アプリも、入れるときに決めた要素だけに作り直す）。見本の記事は元の文のまま（note）
     */
    aiRewrite(cid: string, id: string, html: string, instruction: string) {
      return call('POST', `${base(cid)}/seo/articles/${encodeURIComponent(id)}/ai/rewrite`, { html: html.slice(0, 4000), instruction: instruction.slice(0, 200) },
        (d) => (typeof d.html === 'string' && d.html.trim() ? { html: d.html.slice(0, 20000), note: str(d.note, 300) } : null), 'gone');
    },
    /** 本文に入れる画像を AI で作る（35 回目の 5-2。1 社 1 日 10 回）。保存はしない。画像の URL は https だけ（見本の記事は見本の画像・note） */
    aiImage(cid: string, id: string, prompt: string) {
      return call('POST', `${base(cid)}/seo/articles/${encodeURIComponent(id)}/ai/image`, { prompt: prompt.slice(0, 200) },
        (d) => { const url = httpsUrl(d.url); return url ? { url, alt: str(d.alt, 200) ?? '', note: str(d.note, 300) } : null; }, 'gone');
    },
    /** 記事を消す（can_delete の記事だけ。戻せない。画面は確かめてから呼ぶ） */
    deleteArticle(cid: string, id: string) {
      return call('DELETE', `${base(cid)}/seo/articles/${encodeURIComponent(id)}`, undefined, (d) => (d.deleted === true ? { deleted: true as const } : null), 'gone');
    },
  };
}
export type LaruData = ReturnType<typeof createLaruData>;
