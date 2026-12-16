/*
  larubot.tokyo から読む、電話（LARU CALL）・チャット（LARUbot）・SEO（LARU SEO）の中身。2026-12-17
  決まりだけを持つ（通信は外から渡す。src/laru-auth.ts の laruAuth.request を渡す。試験は見本を渡す）。

  ・口の形は「LARU HP 側から larubot.tokyo 側へのお願い（2026-12-17）」の案。larubot 側の返事で変わった所は、ここの読み取りだけを直す
  ・名前・電話番号・会話の本文は、アプリが larubot から直接読むだけ（HP のサーバーは通さない・端末に残さない）
  ・「口がまだ無い（404）」「その会社・その人は使えない（403）」「読めなかった（通信・その他）」を分けて返す。
    画面は、紹介・わけ・やり直しを出し分ける（口が出る前のアプリでも壊れない）
  ・答えの知らない項目は読まずに捨てる。足りない項目は、無いものとして扱う（画面を壊さない）
  ・断られたときの error_description は、larubot が決めた日本語の文。そのまま画面に出す
*/
import { LaruAuthError, type HttpResult } from './laru-auth-core';

export type LaruRequest = (method: 'GET' | 'POST', path: string, json?: Record<string, unknown>) => Promise<HttpResult>;

/**
 * unavailable＝口がまだ無い・denied＝この会社・この人は使えない（わけを出す）・error＝読めなかった（やり直せる）。
 * relogin＝この端末のログインが終わっている（ログインの画面へ戻す）
 */
export type DataFail = { ok: false; reason: 'unavailable' | 'denied' | 'error'; message: string; relogin?: true };
export type DataResult<T> = { ok: true; value: T } | DataFail;
export type Listing<T> = { items: T[]; next: string | null; counts: Record<string, number> };

export type Reception = {
  id: string; at: string | null; callerName: string | null; callerNumber: string | null;
  title: string | null; callback: boolean; handled: boolean; durationSec: number | null;
};
export type ReceptionDetail = Reception & {
  summary: string; fields: Array<{ label: string; value: string }>;
  transcript: Array<{ who: 'caller' | 'ai' | 'staff'; text: string }> | null;
  handledBy: string | null; handledAt: string | null; canHandle: boolean;
};
export type Conversation = {
  id: string; at: string | null; startedAt: string | null; channel: string | null;
  visitorName: string | null; preview: string | null; open: boolean; unread: boolean;
};
export type ChatMessage = { who: 'visitor' | 'ai' | 'staff'; text: string; at: string | null };
export type ConversationDetail = Conversation & { messages: ChatMessage[]; canReply: boolean };
export type ArticleStatus = 'draft' | 'scheduled' | 'published';
export type Article = {
  id: string; title: string; status: ArticleStatus; keyword: string | null;
  updatedAt: string | null; publishedAt: string | null; scheduledAt: string | null; url: string | null;
};
export type ArticleDetail = Article & { description: string; bodyHtml: string; canPublish: boolean };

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

export function parseReception(v: unknown): Reception | null {
  const o = obj(v);
  const id = o ? str(o.id, 100) : null;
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
    handledBy: str(o.handled_by, 80),
    handledAt: iso(o.handled_at),
    canHandle: o.can_handle === true,
  };
}

export function parseConversation(v: unknown): Conversation | null {
  const o = obj(v);
  const id = o ? str(o.id, 100) : null;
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
    return x && text ? [{ who: SPEAKER[String(x.who ?? '').toLowerCase()] ?? 'visitor', text, at: iso(x.at) }] : [];
  }).slice(-500);
  return { ...base, messages, canReply: o.can_reply === true };
}

const STATUS: Record<string, ArticleStatus> = { draft: 'draft', scheduled: 'scheduled', published: 'published', wp_synced: 'published' };
export function parseArticle(v: unknown): Article | null {
  const o = obj(v);
  const id = o ? str(o.id, 100) : null;
  const title = o ? str(o.title, 200) : null;
  if (!o || !id || !title) return null;
  return {
    id, title,
    status: STATUS[String(o.status ?? '').toLowerCase()] ?? 'draft',
    keyword: str(first(o, 'keyword', 'target_keyword'), 120),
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
  };
}

function parseListing<T>(d: Obj, one: (v: unknown) => T | null): Listing<T> | null {
  if (!Array.isArray(d.items)) return null;
  const counts: Record<string, number> = {};
  const c = obj(d.counts);
  if (c) for (const [k, v] of Object.entries(c)) { const n = count(v); if (n !== null && /^[a-z_]{1,30}$/.test(k)) counts[k] = n; }
  return {
    items: d.items.flatMap((x) => { const v = one(x); return v ? [v] : []; }).slice(0, 100),
    next: str(d.next, 500),
    counts,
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
  async function call<T>(method: 'GET' | 'POST', path: string, json: Record<string, unknown> | undefined,
    pick: (d: Obj) => T | null, missing: 'unavailable' | 'gone'): Promise<DataResult<T>> {
    let r: HttpResult;
    try {
      r = await request(method, path, json);
    } catch (e) {
      if (e instanceof LaruAuthError && e.code === 'login_required') return { ok: false, reason: 'error', message: 'もう一度ログインしてください。', relogin: true };
      return { ok: false, reason: 'error', message: '通信できませんでした。電波の良い所で、もう一度お試しください。' };
    }
    const desc = typeof r.data?.error_description === 'string' ? r.data.error_description.trim().slice(0, 300) : '';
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
    if (r.status === 401) return { ok: false, reason: 'error', message: 'もう一度ログインしてください。' };
    if (r.status === 429) return { ok: false, reason: 'error', message: desc || '回数が多すぎます。少し待ってからお試しください。' };
    return { ok: false, reason: 'error', message: desc || '読み込めませんでした。時間をおいて開き直してください。' };
  }

  return {
    receptions(cid: string, o: { state?: 'all' | 'open'; before?: string | null; limit?: number } = {}) {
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
    reply(cid: string, id: string, text: string) {
      return call('POST', `${base(cid)}/chat/conversations/${encodeURIComponent(id)}/messages`, { text }, parseConversationDetail, 'gone');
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
  };
}
export type LaruData = ReturnType<typeof createLaruData>;
