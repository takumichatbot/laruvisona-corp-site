// HP のサーバーから larubot.tokyo へのサーバー同士の API（laru-hp-server）。
// 決まりは larubot.tokyo 側の 10 回目の返事（2026-12-16・出荷 318）。7 回目の返事の 2-8 で決めたものの本番の形。
//
// - 札は client_credentials＋private_key_jwt（5 分）。切れる 30 秒前まで使い回し、取り直しは同時に 1 本だけ
// - 401（invalid_token）のときは 1 回だけ取り直して送り直す
// - エラーは {error, error_description}（LarubotApiError）。429 は Retry-After を読む。送る項目は決まったものだけ
//     POST /api/hp/v1/companies/status          消えた会社の確かめ（1 日 1 回・500 件ずつ）  hp.companies.read
//     GET  /api/hp/v1/companies/{cid}/payments   決済の口座の読み取り（HP の控えは 5 分まで）  hp.payments.read
//     POST /api/hp/v1/entitlement                 HP の権利の連携（会社の単位）                hp.entitlement.write
//     POST /api/hp/v1/store/eligibility           アプリ内課金：買えるかの確かめ              hp.store.write（14〜16 回目の返事）
//     POST /api/hp/v1/store/subscriptions         アプリ内課金：定期購入の状態の反映          hp.store.write
//     POST /api/hp/v1/store/credits               アプリ内課金：LARU CALL の追加の件数        hp.store.write
//     GET・POST /api/hp/v1/companies/{cid}/clients・PATCH …/clients/{cid}  エージェンシーのクライアントの会社  hp.clients.write（「Web の返事 10」の 2 章）
//     GET  /api/hp/v1/companies/{cid}/schedules   日程調整のリンクの一覧（「打ち合わせの予約」の節で選ぶ）     hp.schedules.read（「Web の返事 15」の 5 章・「Web の返事 21」の 1 章）
//     POST /api/hp/v1/companies/{cid}/customers   HP に来た方を「お客さま」の名簿に入れる・消す・配信停止を伝える  hp.forms.write（「Web の返事 20・21・22」。形は lib/laru-customers.ts）
//     POST …/customers/look（名簿での段階を読む）・POST …/mail/stopped（LARUbot のメールで止めた方）             hp.forms.write（「Web の返事 22」）
//     POST /api/hp/v1/companies/{cid}/sms   電話で受けた、メールの無いお客さまへのお知らせ       hp.forms.write（「Web の返事 20」。使う所は lib/scheduling/sms.ts）
//     GET  /api/hp/v1/companies/{cid}/calendar/members・busy、POST …/calendar/events・PUT・DELETE …/events/{ref}  担当者の予定表（Google・Outlook）  hp.forms.write（「Web の返事 20」。使う所は lib/scheduling/staff-calendar.ts）
//     GET  /api/hp/v1/companies/{cid}/price-changes   これから料金が変わる日と、変わる答えの数（まだ来ていない日だけ）  hp.forms.write（「Web の返事 24」の 4 章。使う所は lib/price-day-sync.ts）
//     GET・PUT・DELETE /api/hp/v1/companies/{cid}/forms/{ref}・GET …/receipts  サイトの問い合わせの欄にする Web フォーム  hp.forms.write（「Web の返事 12」・文書 031 の 2 章）
// - 口座をつなぐ口（POST /api/v1/payments/connect/link）は、サーバーの札ではなく利用者のアクセストークンで呼ぶ（connectLink）
import type { CustomerItem, MailChoice } from '../laru-customers';
import { parseMeetings, type MeetingLinks } from '../meetings';
import { readPriceDays, type PriceDay } from '../price-day';
import { hpKeysFromEnv, type HpKey } from './hp-keys';
import { larubotConfigFromEnv } from './larubot-token';
import { HP_SERVER_CLIENT_ID, HP_SERVER_SCOPE, clientCredentials, larubotEndpoints, OAuthError, type LarubotEndpoints } from './oauth-client';

export type PaymentsStateName = 'none' | 'pending' | 'ready' | 'restricted';
export type PaymentsState = {
  cid: string;
  state: PaymentsStateName;
  /** 連結アカウントの ID（none のときは null）。HP の Checkout で使う。画面・記録には出さない */
  account: string | null;
  chargesEnabled: boolean;
  /** 「登録を続ける」（口座をつなぐ口）を出してよいか */
  canContinue: boolean;
};
export type EntitlementUpdate = { cid: string; plan?: string; state: 'active' | 'cancelled'; eventAt: string };
export type EntitlementResult = {
  cid: string;
  applied: boolean;
  reason: 'applied' | 'stale' | 'duplicate';
  entitlement: { plan: string | null; bot: boolean; seo: boolean; seoPlan?: string; call?: string };
};

export class LarubotApiError extends OAuthError {
  readonly description: string | null;
  readonly retryAfter: number | null;
  /** どの項目がだめだったか（larubot の fields）。ログで原因を見るため。画面には出さない */
  readonly fields: string | null;
  constructor(code: string, status: number, description: string | null = null, retryAfter: number | null = null, fields: string | null = null) {
    super(code, status);
    this.name = 'LarubotApiError';
    this.description = description;
    this.retryAfter = retryAfter;
    this.fields = fields;
  }
}

/* ── エージェンシーのクライアントの会社（larubot の「Web の返事 10」の 2-1・2026-12-27） ── */
export const CLIENTS_SCOPE = 'hp.clients.write';
export type RemoteClient = {
  cid: string; name: string; ref: string; state: 'active' | 'stopped';
  createdAt: string | null; stoppedAt: string | null;
  /** その会社だけに入れた担当者の数（招待中は数えない） */
  members: number;
  /** その会社の、今月の AI の返事と記事の数 */
  usage: { aiReplies: number; articles: number };
};
export type ClientsMeter = { used: number; included: number | null; left: number | null; resetsOn: string | null };
export type RemoteClients = {
  /** エージェンシーのプランが有効か。false のあいだは、作る・また使うができない */
  available: boolean; limit: number; count: number;
  /** エージェンシーの会社と、全部のクライアントの会社を合わせた今月の数 */
  usage: { aiReplies: ClientsMeter | null; articles: ClientsMeter | null };
  clients: RemoteClient[];
};
const CLIENT_CID = /^[A-Za-z0-9_:.-]{1,200}$/;
const numOr = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : or);
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
export function parseClient(v: unknown): RemoteClient | null {
  const o = objOf(v);
  if (typeof o.cid !== 'string' || !CLIENT_CID.test(o.cid)) return null;
  const u = objOf(o.usage);
  const s = (x: unknown) => (typeof x === 'string' && x ? x : null);
  return {
    cid: o.cid, name: (s(o.name) ?? '').slice(0, 100), ref: (s(o.ref) ?? '').slice(0, 64), state: o.state === 'stopped' ? 'stopped' : 'active',
    createdAt: s(o.created_at), stoppedAt: s(o.stopped_at), members: numOr(o.members, 0),
    usage: { aiReplies: numOr(u.ai_replies, 0), articles: numOr(u.articles, 0) },
  };
}
export function parseClients(r: Record<string, unknown>): RemoteClients {
  if (!Array.isArray(r.clients)) throw new LarubotApiError('invalid_response', 200);
  const clients = r.clients.map(parseClient).filter((c): c is RemoteClient => !!c);
  const meter = (v: unknown): ClientsMeter | null => {
    const o = objOf(v);
    if (typeof o.used !== 'number') return null;
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    return { used: o.used, included: n(o.included), left: n(o.left), resetsOn: typeof o.resets_on === 'string' ? o.resets_on : null };
  };
  const u = objOf(r.usage);
  return {
    available: r.available === true, limit: numOr(r.limit, 999), count: numOr(r.count, clients.filter((c) => c.state === 'active').length),
    usage: { aiReplies: meter(u.ai_replies), articles: meter(u.articles) }, clients,
  };
}

/* ── サイトの問い合わせの欄にする Web フォーム（larubot の「Web の返事 12」・2026-12-27） ── */
export const FORMS_SCOPE = 'hp.forms.write';
/** 日程調整のリンクの一覧（larubot「Web の返事 21」の 1 章。12/28 の夜から通る。それまでは hp.forms.write だけ） */
export const SCHEDULES_SCOPE = 'hp.schedules.read';
/** LARUbot・LARU CALL・LARU SEO を Web で契約した会社の、受け取れたお支払いを読む scope（文書 035 の 5 章。larubot は 2026-12-28 19:30 から） */
export const CHARGES_SCOPE = 'hp.charges.read';
/** once：番号の用意代・追加の件数などの、1 回だけの物。amount・refunded は税別の円で、refunded は返した額の合計（あとから増える） */
export type Charge = { id: string; service: 'bot' | 'call' | 'seo'; once: boolean; paidAt: string; amount: number; refunded: number };
/** 読めない行は、捨てて数える（数え漏れに気づけるように） */
export function parseCharge(v: unknown): Charge | null {
  const x = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}, yen = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null);
  const amount = yen(x.amount), refunded = yen(x.refunded ?? 0), at = typeof x.paid_at === 'string' ? Date.parse(x.paid_at) : NaN;
  if (typeof x.id !== 'string' || !x.id || x.id.length > 120 || (x.service !== 'bot' && x.service !== 'call' && x.service !== 'seo') || (x.kind !== 'subscription' && x.kind !== 'once') || amount === null || refunded === null || Number.isNaN(at)) return null;
  return { id: x.id, service: x.service, once: x.kind === 'once', paidAt: new Date(at).toISOString(), amount, refunded };
}
export type RemoteForm = {
  /** 部品（<laru-form form-id>）に渡す番号 */
  id: string; ref: string; active: boolean;
  /** 項目・自動のお返事などを直す画面と、届いたお問い合わせの一覧（どちらも LARUbot の Web。ログインして開く） */
  editUrl: string; inboxUrl: string;
  /** いまの項目（送ったときと同じ形）と、その版。項目を送るときは、最後に受け取った版も付ける決まり（食い違えば 409 fields_changed） */
  fields: Record<string, unknown>[] | null; fieldsRev: string | number | null;
  /** いまのお知らせ先（答えに入っていなければ null） */
  notify: string[] | null;
  /** フォームの下の LARU の名前を、出しているか */
  credit: boolean | null;
  /** 届いた数と、いちばん新しい時刻（中身は返らない） */
  receipts: { total: number; lastAt: string | null } | null;
  /** いまの題・ボタンの文字・送ったあとの文（答えに入っていなければ null） */
  words: { title: string | null; button: string | null; message: string | null };
  /** 送ったあと：別のページへ移る（redirect）・お礼の文（message）と、続けて選んでもらう打ち合わせの番号 */
  after: { type: string; schedule: string };
};
export function parseForm(r: Record<string, unknown>): { created: boolean; form: RemoteForm } {
  const f = objOf(r.form), n = objOf(f.receipts), said = (v: unknown) => (typeof v === 'string' ? v : null), link = (v: unknown) => (typeof v === 'string' && /^https:\/\//.test(v) ? v.slice(0, 500) : '');
  if (typeof f.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(f.id)) throw new LarubotApiError('invalid_response', 200);
  return { created: r.created === true, form: { id: f.id, ref: typeof f.ref === 'string' ? f.ref : '', active: f.active !== false, editUrl: link(f.edit_url), inboxUrl: link(f.inbox_url),
    fields: Array.isArray(f.fields) ? f.fields.map(objOf) : null, fieldsRev: typeof f.fields_rev === 'string' || typeof f.fields_rev === 'number' ? f.fields_rev : null,
    notify: Array.isArray(objOf(f.notify).emails) ? (objOf(f.notify).emails as unknown[]).filter((x): x is string => typeof x === 'string' && !!x) : null,
    credit: typeof objOf(f.credit).on === 'boolean' ? objOf(f.credit).on as boolean : null,
    receipts: typeof n.total === 'number' && n.total >= 0 ? { total: n.total, lastAt: typeof n.last_at === 'string' && Number.isFinite(Date.parse(n.last_at)) ? n.last_at : null } : null,
    words: { title: said(f.title), button: said(f.button), message: said(objOf(f.after).message) },
    after: { type: said(objOf(f.after).type) ?? '', schedule: said(objOf(f.after).schedule) ?? '' } } };
}

/* ── 担当者の予定表（Google・Outlook） ── */
/** 名簿での、その方（読むだけ）。here：名簿にいる */
export type CustomerSeen = { here: boolean; stage: string; tags: string[]; follow: string; followNote: string };
export type CalendarMember = { id: number; name: string; state: string };
export type CalendarEvent = { ref: string; member: number; start: string; end: string; title: string; description: string; location: string };

/** 日付の書き方（受け取られなかったら、次を試す） */
const DAY_FORMS: ReadonlyArray<(day: string) => string> = [(d) => d, (d) => `${d}T00:00:00+09:00`, (d) => new Date(`${d}T00:00:00+09:00`).toISOString().replace('.000Z', 'Z')];
const STATUS_BATCH = 500;
/** 名簿へ一度に送れる数 */
export const CUSTOMERS_BATCH = 100;
const STATES: PaymentsStateName[] = ['none', 'pending', 'ready', 'restricted'];
const REASONS = ['applied', 'stale', 'duplicate'] as const;

export async function larubotApiError(res: Response): Promise<LarubotApiError> {
  let body: { error?: unknown; error_description?: unknown; fields?: unknown } = {};
  try { body = (await res.json()) as typeof body; } catch { /* JSON でない */ }
  const code = typeof body.error === 'string' && /^[a-z_]{1,64}$/.test(body.error)
    ? body.error
    : res.status >= 500 ? 'server_error' : `http_${res.status}`;
  const description = typeof body.error_description === 'string' ? body.error_description.slice(0, 300) : null;
  const ra = Number(res.headers.get('retry-after'));
  const fields = body.fields && typeof body.fields === 'object' ? JSON.stringify(body.fields).slice(0, 300) : null;
  return new LarubotApiError(code, res.status, description, res.headers.has('retry-after') && Number.isFinite(ra) && ra >= 0 ? ra : null, fields);
}

export function parsePayments(r: Record<string, unknown>, cid: string): PaymentsState {
  if (!STATES.includes(r.state as PaymentsStateName)) throw new LarubotApiError('invalid_response', 200);
  const state = r.state as PaymentsStateName;
  const account = typeof r.account === 'string' && r.account ? r.account : null;
  if (state !== 'none' && !account) throw new LarubotApiError('invalid_response', 200);
  return { cid, state, account: state === 'none' ? null : account, chargesEnabled: r.charges_enabled === true, canContinue: r.can_continue === true };
}

/** larubot が答えないときに待つ長さ。アプリの通信は 60 秒で切れるので、その前に終える（購入は send_error に残して送り直す） */
const LARUBOT_TIMEOUT_MS = 15_000;

export function createHpServerClient(config: { issuer: string; key: HpKey; clientId?: string; fetchImpl?: typeof fetch; now?: () => number }) {
  const ep = larubotEndpoints(config.issuer);
  const fetchImpl = config.fetchImpl ?? fetch;
  const now = config.now ?? Date.now;
  const auth = { clientId: config.clientId ?? HP_SERVER_CLIENT_ID, key: config.key };
  /**
   * 札は scope ごとに控える。クライアントの会社の scope（hp.clients.write）は、ふだんの札とは別に取る：
   * 使うのはエージェンシーの画面だけで、larubot の側でその scope が使えないときに、ほかの口（権利・ストア・公開先）まで止めないため
   */
  const held = new Map<string, { cached: { token: string; exp: number } | null; inflight: Promise<string> | null }>();
  let dayForm = 0;
  const slot = (scope: string) => { let h = held.get(scope); if (!h) { h = { cached: null, inflight: null }; held.set(scope, h); } return h; };

  async function token(force = false, scope = HP_SERVER_SCOPE): Promise<string> {
    const h = slot(scope);
    if (!force && h.cached && h.cached.exp - 30_000 > now()) return h.cached.token;
    if (h.inflight) return h.inflight;
    h.inflight = clientCredentials(ep, auth, scope, { fetchImpl, now })
      .then((t) => {
        h.cached = { token: t.accessToken, exp: now() + t.expiresIn * 1000 };
        return t.accessToken;
      })
      .finally(() => {
        h.inflight = null;
      });
    return h.inflight;
  }

  async function call(path: string, init: { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown }, o: { scope?: string; timeout?: number } = {}): Promise<Record<string, unknown>> {
    const scope = o.scope ?? HP_SERVER_SCOPE;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetchImpl(`${ep.hpApi}${path}`, {
        method: init.method,
        headers: { authorization: `Bearer ${await token(attempt > 0, scope)}`, accept: 'application/json', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: 'no-store',
        signal: AbortSignal.timeout(o.timeout ?? LARUBOT_TIMEOUT_MS),
      });
      if (res.status === 204) return {};
      if (res.ok) {
        const r = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!r || typeof r !== 'object' || Array.isArray(r)) throw new LarubotApiError('invalid_response', res.status);
        return r;
      }
      const err = await larubotApiError(res);
      if (res.status === 401 && attempt === 0) { slot(scope).cached = null; continue; } // 札が取り消された・切れた：1 回だけ取り直す
      throw err;
    }
    throw new LarubotApiError('invalid_token', 401);
  }
  const clientsPath = (agency: string, client?: string) => `/companies/${encodeURIComponent(agency)}/clients${client ? `/${encodeURIComponent(client)}` : ''}`;
  const formPath = (cid: string, ref: string, rest = '') => `/companies/${encodeURIComponent(cid)}/forms/${encodeURIComponent(ref)}${rest}`;
  const calendarPath = (cid: string, what: string) => `/companies/${encodeURIComponent(cid)}/calendar/${what}`;
  const oneClient = (r: Record<string, unknown>): RemoteClient => { const c = parseClient(r); if (!c) throw new LarubotApiError('invalid_response', 200); return c; };

  return {
    /**
     * 運営の確かめ（/api/laru/server-check）だけ：札を 1 回だけ取り直し、残りの秒を返す。
     * 札は控えるので、続けて呼ぶ口（probe）は同じ札を使う（札の口を何度も呼ばない。11 回目の返事の 1 章）
     */
    async freshToken(): Promise<{ expiresIn: number }> {
      await token(true);
      return { expiresIn: Math.max(0, Math.round(((slot(HP_SERVER_SCOPE).cached?.exp ?? now()) - now()) / 1000)) };
    },
    /** エージェンシーのクライアントの会社（「Web の返事 10」の 2-1）。画面で待っているので、読むのは短く待つ */
    async clients(agency: string): Promise<RemoteClients> {
      return parseClients(await call(clientsPath(agency), { method: 'GET' }, { scope: CLIENTS_SCOPE, timeout: 6_000 }));
    },
    /** 作る。同じ ref でもう一度送っても、二重にはできない（larubot が、前に作った会社を返す）。sub は操作した人（エージェンシーの会社の管理者だけ） */
    async createClient(agency: string, q: { sub: string; name: string; ref: string }): Promise<RemoteClient> {
      return oneClient(await call(clientsPath(agency), { method: 'POST', body: { sub: q.sub, name: q.name, ref: q.ref } }, { scope: CLIENTS_SCOPE }));
    },
    /** 名前を直す・やめる（stopped）・また使う（active） */
    async changeClient(agency: string, client: string, q: { sub: string; name?: string; state?: 'active' | 'stopped' }): Promise<RemoteClient> {
      return oneClient(await call(clientsPath(agency, client), { method: 'PATCH', body: { sub: q.sub, ...(q.name !== undefined ? { name: q.name } : {}), ...(q.state ? { state: q.state } : {}) } }, { scope: CLIENTS_SCOPE }));
    },
    /** サイトのフォームを作る・替える。送った項目だけが替わる（無ければ作る） */
    async putForm(cid: string, ref: string, body: Record<string, unknown>): Promise<{ created: boolean; form: RemoteForm }> {
      return parseForm(await call(formPath(cid, ref), { method: 'PUT', body }, { scope: FORMS_SCOPE, timeout: 8_000 }));
    },
    /** いまのフォーム（無ければ null） */
    async getForm(cid: string, ref: string): Promise<RemoteForm | null> {
      try { return parseForm(await call(formPath(cid, ref), { method: 'GET' }, { scope: FORMS_SCOPE, timeout: 8_000 })).form; }
      catch (e) { if (e instanceof LarubotApiError && e.status === 404) return null; throw e; }
    },
    /** サイトを消した・別の会社へ移した：フォームを止める（larubot に無ければ、済んだ扱い） */
    async deleteForm(cid: string, ref: string): Promise<void> {
      try { await call(formPath(cid, ref), { method: 'DELETE' }, { scope: FORMS_SCOPE, timeout: 8_000 }); }
      catch (e) { if (!(e instanceof LarubotApiError && e.status === 404)) throw e; }
    },
    /** 日程調整のリンクの一覧（1 本も無い会社は空）。画面で待っているので、短く待つ */
    async meetings(cid: string): Promise<MeetingLinks> {
      const get = (scope: string) => call(`/companies/${encodeURIComponent(cid)}/schedules`, { method: 'GET' }, { scope, timeout: 6_000 });
      try { return parseMeetings(await get(SCHEDULES_SCOPE)); }
      catch (e) {
        // この scope が、larubot でまだ使えないとき：フォームの scope で読む（larubot の出荷と、こちらの出荷の順を気にしなくてよいように）
        if (!(e instanceof OAuthError && e.code === 'invalid_scope') && !(e instanceof LarubotApiError && e.status === 403)) throw e;
        return parseMeetings(await get(FORMS_SCOPE));
      }
    },
    /**
     * HP に来た方を、会社の「お客さま」の名簿に入れる（100 件ずつ。同じ ref は 1 つ＝送り直すと、その 1 件が替わる）。
     * 入れられなかった物（連絡先の形など）があっても 200 で、1 件ごとに分かる。refused：その ref
     */
    async customers(cid: string, items: Array<CustomerItem | MailChoice>): Promise<{ sent: number; refused: Array<{ ref: string; fields: unknown }> }> {
      const refused: Array<{ ref: string; fields: unknown }> = [];
      for (let i = 0; i < items.length; i += CUSTOMERS_BATCH) {
        // 1 分に 300 回まで。何千人もいる会社の前からの分を送るときも、越えないように
        if (i) await new Promise((done) => setTimeout(done, 220));
        const part = items.slice(i, i + CUSTOMERS_BATCH);
        const r = await call(`/companies/${encodeURIComponent(cid)}/customers`, { method: 'POST', body: { items: part } }, { scope: FORMS_SCOPE });
        for (const x of (Array.isArray(r.items) ? r.items : Array.isArray(r.results) ? r.results : []).map(objOf)) if (x.ok === false) refused.push({ ref: String(x.ref ?? ''), fields: x.fields ?? x.error ?? null });
      }
      return { sent: items.length - refused.length, refused };
    },
    /** 名簿から、その 1 件を消す（HP で問い合わせを消した・サイトを消した）。ほかの記録がある方は残る。何度呼んでも同じ */
    async dropCustomers(cid: string, refs: string[]): Promise<void> {
      for (let i = 0; i < refs.length; i += CUSTOMERS_BATCH) {
        if (i) await new Promise((done) => setTimeout(done, 220));
        await call(`/companies/${encodeURIComponent(cid)}/customers`, { method: 'POST', body: { items: refs.slice(i, i + CUSTOMERS_BATCH).map((ref) => ({ ref, deleted: true })) } }, { scope: FORMS_SCOPE });
      }
    },
    /** 名簿での、いまの段階・タグ・フォローの日（読むだけ。「Web の返事 22」の 2 章）。名簿にいない方は customer が null。画面で待っているので、短く待つ */
    async lookCustomers(cid: string, refs: string[]): Promise<Map<string, CustomerSeen>> {
      const out = new Map<string, CustomerSeen>();
      for (let i = 0; i < refs.length; i += CUSTOMERS_BATCH) {
        const r = await call(`/companies/${encodeURIComponent(cid)}/customers/look`, { method: 'POST', body: { refs: refs.slice(i, i + CUSTOMERS_BATCH) } }, { scope: FORMS_SCOPE, timeout: 3_000 });
        if (!Array.isArray(r.items)) throw new LarubotApiError('invalid_response', 200);
        for (const x of r.items.map(objOf)) if (typeof x.ref === 'string') out.set(x.ref, {
          here: x.customer !== null && x.customer !== undefined, stage: typeof x.stage === 'string' ? x.stage : '', tags: Array.isArray(x.tags) ? x.tags.filter((t): t is string => typeof t === 'string') : [],
          follow: typeof x.follow === 'string' ? x.follow : '', followNote: typeof x.follow_note === 'string' ? x.follow_note : '',
        });
      }
      return out;
    },
    /** お知らせのメールを、LARUbot のほうで止めた方（この中の、だれか）。送る直前に聞く（「Web の返事 22」の 1 章の 4） */
    async mailStopped(cid: string, emails: string[]): Promise<string[]> {
      const out: string[] = [];
      for (let i = 0; i < emails.length; i += 1000) {
        const r = await call(`/companies/${encodeURIComponent(cid)}/mail/stopped`, { method: 'POST', body: { emails: emails.slice(i, i + 1000) } }, { scope: FORMS_SCOPE, timeout: 10_000 });
        if (!Array.isArray(r.stopped)) throw new LarubotApiError('invalid_response', 200);
        for (const x of r.stopped) if (typeof x === 'string') out.push(x.toLowerCase());
      }
      return out;
    },
    /** その日（日本時間）からの、受け取れたお支払いの全部。larubot を使っていない会社は 0 件。odd：読めなかった行の数 */
    async charges(cid: string, from: string): Promise<{ items: Charge[]; odd: number }> {
      const items: Charge[] = [], seen = new Set<string>(); let odd = 0, cursor = '';
      for (;;) {
        let r: Record<string, unknown>;
        try { r = await call(`/companies/${encodeURIComponent(cid)}/charges?${new URLSearchParams({ from, ...(cursor ? { cursor } : {}) })}`, { method: 'GET' }, { scope: CHARGES_SCOPE, timeout: 10_000 }); }
        catch (e) { if (e instanceof LarubotApiError && e.status === 404 && !cursor) return { items, odd }; throw e; }
        if (!Array.isArray(r.items)) throw new LarubotApiError('invalid_response', 200);
        for (const v of r.items) { const c = parseCharge(v); if (!c) odd++; else items.push(c); }
        cursor = typeof r.next === 'string' ? r.next : '';
        if (!cursor) return { items, odd };
        if (seen.has(cursor) || seen.size >= 100) throw new LarubotApiError('invalid_response', 200); // 同じ続きが返ってくる：止まらなくなるのを防ぐ
        seen.add(cursor);
      }
    },
    /** これから料金が変わる日（近い順。無ければ空）。その日になると、一覧から消える */
    async priceChanges(cid: string): Promise<PriceDay[]> {
      try {
        const days = readPriceDays(await call(`/companies/${encodeURIComponent(cid)}/price-changes`, { method: 'GET' }, { scope: FORMS_SCOPE, timeout: 4_000 }));
        if (!days) throw new LarubotApiError('invalid_response', 200);
        return days;
      } catch (e) { if (e instanceof LarubotApiError && e.status === 404) return []; throw e; }
    },
    /** 電話で受けた、メールの無いお客さまへのメッセージ（送るのは larubot）。status：sent・already・unknown（送れたか分からない＝もう頼まない） */
    async sms(cid: string, q: { ref: string; kind: string; when: string; service: string; staff: string; url?: string }): Promise<{ status: string }> {
      const r = await call(`/companies/${encodeURIComponent(cid)}/sms`, { method: 'POST', body: q }, { scope: FORMS_SCOPE });
      return { status: typeof r.status === 'string' ? r.status : typeof r.state === 'string' ? r.state : 'unknown' };
    },
    /** 予定表をつなげる、会社の人（つないでいない人も。state：ok つながっている・not_connected・reconnect つなぎ直しが要る・unreadable） */
    async calendarMembers(cid: string): Promise<CalendarMember[]> {
      const r = await call(calendarPath(cid, 'members'), { method: 'GET' }, { scope: FORMS_SCOPE, timeout: 6_000 });
      return (Array.isArray(r.items) ? r.items : []).map(objOf).flatMap((x) => {
        const id = Number(x.id);
        return Number.isInteger(id) && id > 0 ? [{ id, name: typeof x.name === 'string' ? x.name.trim().slice(0, 80) : '', state: typeof x.state === 'string' ? x.state : 'not_connected' }] : [];
      });
    },
    /** その人の、予定が入っている時間（いつから・いつまで、だけ）。from・to：日付（日本時間。to の日は含まない）。except：この ref の予定は数えない */
    async calendarBusy(cid: string, q: { member: number; from: string; to: string; except?: string }): Promise<Array<{ start: number; end: number }>> {
      const ask = (f: (day: string) => string) => call(`${calendarPath(cid, 'busy')}?${new URLSearchParams({ member: String(q.member), from: f(q.from), to: f(q.to), ...(q.except ? { except: q.except } : {}) })}`, { method: 'GET' }, { scope: FORMS_SCOPE, timeout: 5_000 });
      // 日付の書き方：本物の larubot は、時刻つきの形を 400 で断った（2026-12-28 19:57 の本番のログ）。受け取られた書き方を覚えて、次からはそれで聞く
      let r: Record<string, unknown> | null = null;
      for (let i = 0; !r; i++) {
        const n = (dayForm + i) % DAY_FORMS.length;
        try { r = await ask(DAY_FORMS[n]); dayForm = n; }
        catch (e) {
          if (!(e instanceof LarubotApiError && e.status === 400) || i === DAY_FORMS.length - 1 || /"member"/.test(e.fields ?? '')) throw e;
          console.warn('[larubot] 予定の口が、この日付の書き方を断りました', DAY_FORMS[n]('2027-01-06'), e.description ?? '', e.fields ?? '');
        }
      }
      const list = Array.isArray(r.busy) ? r.busy : Array.isArray(r.items) ? r.items : null;
      // 形が違うのに「予定なし」と読むと、予定のある時間に予約が入る
      if (!list) throw new LarubotApiError('invalid_response', 200);
      // state が ok のときだけ信じる。ほかは「空いている」ではなく「分からない」（「Web の返事 22」の 1 章）。つないでいない人は、見るものが無いだけなので、読めない扱いにしない
      const state = typeof r.state === 'string' ? r.state : 'ok';
      if (state === 'not_connected') return [];
      if (state !== 'ok') throw new LarubotApiError(`calendar_${state}`.slice(0, 60), 200);
      return list.map(objOf).map((x) => {
        const start = Date.parse(String(x.start ?? x.from ?? '')), end = Date.parse(String(x.end ?? x.to ?? ''));
        // 1 件でも時刻が読めなければ、「予定なし」と読まない（2026-12-28 の 21:30 まで、時刻の名前が違っていて、いつも空いて見えていた）
        if (!Number.isFinite(start) || !Number.isFinite(end)) throw new LarubotApiError('invalid_response', 200);
        return { start, end };
      }).filter((x) => x.end > x.start);
    },
    /** 予定表に入れる・直す（同じ ref は 1 つ。無ければ作られる。中身は、いつも全部送る）。答えの state が ok のときだけ、本当に書けている。その人がもう会社にいなければ 404 */
    async putCalendarEvent(cid: string, ev: CalendarEvent): Promise<{ state: string }> {
      const r = await call(`${calendarPath(cid, 'events')}/${encodeURIComponent(ev.ref)}`, { method: 'PUT', body: ev }, { scope: FORMS_SCOPE, timeout: 10_000 }), state = objOf(r.event).state ?? r.state;
      return { state: typeof state === 'string' ? state : 'unknown' };
    },
    /** 予定表から消す（無ければ、済んだ扱い） */
    async deleteCalendarEvent(cid: string, ref: string): Promise<void> {
      try { await call(`${calendarPath(cid, 'events')}/${encodeURIComponent(ref)}`, { method: 'DELETE' }, { scope: FORMS_SCOPE, timeout: 10_000 }); }
      catch (e) { if (!(e instanceof LarubotApiError && e.status === 404)) throw e; }
    },
    /** 消えた（閉じた・larubot に無い）会社の cid を、送った順で返す。500 件ずつ送る */
    async companiesGone(cids: string[]): Promise<string[]> {
      const gone: string[] = [];
      const uniq = [...new Set(cids.filter((c) => typeof c === 'string' && c))];
      for (let i = 0; i < uniq.length; i += STATUS_BATCH) {
        const r = await call('/companies/status', { method: 'POST', body: { cids: uniq.slice(i, i + STATUS_BATCH) } });
        if (!Array.isArray(r.gone)) throw new LarubotApiError('invalid_response', 200);
        for (const c of r.gone) if (typeof c === 'string') gone.push(c);
      }
      return gone;
    },
    /** 決済の口座の状態（larubot が記録した値）。売るのは state が ready のときだけ */
    async payments(cid: string): Promise<PaymentsState> {
      return parsePayments(await call(`/companies/${encodeURIComponent(cid)}/payments`, { method: 'GET' }), cid);
    },
    /** HP の権利（会社の単位）。古いもの・同じものは larubot が何もしない（reason が stale・duplicate） */
    async entitlement(u: EntitlementUpdate): Promise<EntitlementResult> {
      if (u.state === 'active' && !u.plan) throw new LarubotApiError('invalid_plan', 0);
      const r = await call('/entitlement', {
        method: 'POST',
        body: { cid: u.cid, ...(u.plan ? { plan: u.plan } : {}), state: u.state, event_at: u.eventAt },
      });
      const e = (r.entitlement ?? {}) as Record<string, unknown>;
      if (!REASONS.includes(r.reason as (typeof REASONS)[number])) throw new LarubotApiError('invalid_response', 200);
      return {
        cid: typeof r.cid === 'string' ? r.cid : u.cid,
        applied: r.applied === true,
        reason: r.reason as EntitlementResult['reason'],
        // 法人向けのセットのときだけ：電話と記事の段（「Web の返事 23」の 2 章）
        entitlement: { plan: typeof e.plan === 'string' ? e.plan : null, bot: e.bot === true, seo: e.seo === true, ...(typeof e.seo_plan === 'string' ? { seoPlan: e.seo_plan } : {}), ...(typeof e.call === 'string' ? { call: e.call } : {}) },
      };
    },
    /**
     * 運営の確かめ（/api/laru/server-check）だけ：権利の連携の口に、札と scope が通ることを、larubot の状態を変えずに確かめる。
     * わざと読めない state を送り、larubot が 400 invalid_state で断ることを見る（何も反映されない）
     */
    /** ストアの口（storeApi）が使う、本文つきの POST */
    async post(path: string, body: unknown): Promise<Record<string, unknown>> {
      return call(path, { method: 'POST', body });
    },
    async entitlementReachable(cid: string): Promise<string> {
      try {
        await call('/entitlement', { method: 'POST', body: { cid, state: 'check', event_at: new Date(now()).toISOString() } });
        return 'accepted';
      } catch (e) {
        if (e instanceof LarubotApiError) return e.code;
        throw e;
      }
    },
  };
}
export type HpServerClient = ReturnType<typeof createHpServerClient>;

/* ── アプリ内課金（larubot.tokyo 側の 14〜16 回目の返事・出荷 321・322。scope hp.store.write）── */
export type StoreName = 'apple' | 'google';
export type StoreEnvironment = 'production' | 'sandbox';
/** numberFee：LARU CALL の番号の用意代（はじめの 1 回だけ）が、この会社にかかるとき 'due'（2026-12-26） */
export type StoreEligibility = { allowed: boolean; reason: string; description: string | null; current: Record<string, unknown> | null; numberFee: 'due' | null };
export type StoreSubscriptionUpdate = {
  cid: string; product: string; store: StoreName;
  state: 'trial' | 'active' | 'grace' | 'billing_retry' | 'expired' | 'revoked';
  periodEnd: string | null; autoRenew: boolean; eventAt: string; storeRef: string; environment: StoreEnvironment;
};
export type StoreApplied = { cid: string; applied: boolean; reason: 'applied' | 'stale' | 'duplicate'; entitlement: { service: string | null; plan: string | null; source: string | null } };
export type StoreCreditsUpdate = {
  cid: string; product: string; quantity: number; store: StoreName; storeRef: string;
  state: 'purchased' | 'revoked'; eventAt: string; environment: StoreEnvironment;
};
export type StoreCreditsResult = { cid: string; applied: boolean; reason: 'applied' | 'stale' | 'duplicate'; credits: { added: number | null; left: number | null } };

/** larubot のストアの口（窓口＝HP のサーバーから呼ぶ）。HP の札の作り方・答えの形・429 の扱いは、ほかの口と同じ */
export function storeApi(client: { post: (path: string, body: unknown) => Promise<Record<string, unknown>> }) {
  const reasonOf = (r: Record<string, unknown>) => {
    if (!REASONS.includes(r.reason as (typeof REASONS)[number])) throw new LarubotApiError('invalid_response', 200);
    return r.reason as (typeof REASONS)[number];
  };
  return {
    /** 買えるかの確かめ（3-1）。store を付ける（同じストアの中の段の変更は change_in_store で通る・16 回目の 4 章） */
    async eligibility(q: { cid: string; sub: string; product: string; store: StoreName }): Promise<StoreEligibility> {
      const r = await client.post('/store/eligibility', q);
      if (typeof r.allowed !== 'boolean' || typeof r.reason !== 'string') throw new LarubotApiError('invalid_response', 200);
      return {
        allowed: r.allowed, reason: r.reason,
        description: typeof r.error_description === 'string' ? r.error_description : null,
        current: r.current && typeof r.current === 'object' ? (r.current as Record<string, unknown>) : null,
        numberFee: r.number_fee === 'due' ? 'due' : null,
      };
    },
    /** 状態の反映（3-2）。使えない状態（billing_retry・expired・revoked）のときは period_end を省ける */
    async subscription(u: StoreSubscriptionUpdate): Promise<StoreApplied> {
      const r = await client.post('/store/subscriptions', {
        cid: u.cid, product: u.product, store: u.store, state: u.state,
        ...(u.periodEnd ? { period_end: u.periodEnd } : {}),
        auto_renew: u.autoRenew, event_at: u.eventAt, store_ref: u.storeRef, environment: u.environment,
      });
      const e = (r.entitlement ?? {}) as Record<string, unknown>;
      const s = (v: unknown) => (typeof v === 'string' ? v : null);
      return { cid: s(r.cid) ?? u.cid, applied: r.applied === true, reason: reasonOf(r), entitlement: { service: s(e.service), plan: s(e.plan), source: s(e.source) } };
    },
    /** 追加の件数（LARU CALL の消耗型。16 回目の 3 章）。返金は同じ store_ref で revoked */
    async credits(u: StoreCreditsUpdate): Promise<StoreCreditsResult> {
      const r = await client.post('/store/credits', {
        cid: u.cid, product: u.product, quantity: u.quantity, store: u.store, store_ref: u.storeRef,
        state: u.state, event_at: u.eventAt, environment: u.environment,
      });
      const c = (r.credits ?? {}) as Record<string, unknown>;
      const n = (v: unknown) => (typeof v === 'number' ? v : null);
      return { cid: typeof r.cid === 'string' ? r.cid : u.cid, applied: r.applied === true, reason: reasonOf(r), credits: { added: n(c.added), left: n(c.left) } };
    },
  };
}

// 環境変数から作る。larubot のログイン（LARUBOT_ISSUER）と HP の鍵（LARU_HP_PRIVATE_JWKS）の両方があるときだけ。
// 札の控えは、この起動の中で 1 つを使い回す
let sharedClient: { key: string; client: HpServerClient } | null = null;
export function hpServerClientFromEnv(env: NodeJS.ProcessEnv = process.env): HpServerClient | null {
  const larubot = larubotConfigFromEnv(env);
  let keys: HpKey[] | null = null;
  try { keys = hpKeysFromEnv(env); } catch { keys = null; }
  if (!larubot || !keys) return null;
  const key = `${larubot.issuer}|${keys[0].kid}`;
  if (sharedClient?.key !== key) sharedClient = { key, client: createHpServerClient({ issuer: larubot.issuer, key: keys[0] }) };
  return sharedClient.client;
}

/* ── 口座をつなぐ口（利用者のアクセストークンで呼ぶ） ── */

export const PAYMENTS_RETURN_PATH = '/api/laru/payments/return';
export const PAYMENTS_RETURN_APP_PATH = '/api/laru/payments/return/app';
/** larubot に登録した戻り先（Web は laru-hp-web、アプリは laru-hp-app のトークンのとき） */
export function paymentsReturnTo(origin: string, via: 'web' | 'app'): string {
  return `${origin.replace(/\/$/, '')}${via === 'web' ? PAYMENTS_RETURN_PATH : PAYMENTS_RETURN_APP_PATH}`;
}

// Stripe の登録の画面だけを開かせる（larubot の答えがおかしくても、ほかの場所へは送らない）。
// 隔離環境の偽物の larubot では、その larubot と同じ場所（偽物の Stripe の画面）
function allowedOnboardingUrl(url: string, issuer: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'https:' && (u.hostname === 'connect.stripe.com' || u.hostname === 'dashboard.stripe.com')) return true;
  try { return u.origin === new URL(issuer).origin; } catch { return false; }
}

export async function connectLink(
  ep: LarubotEndpoints,
  userAccessToken: string,
  returnTo: string,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<{ url: string; expiresAt: number | null }> {
  const res = await (deps.fetchImpl ?? fetch)(ep.paymentsConnect, {
    method: 'POST',
    headers: { authorization: `Bearer ${userAccessToken}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ return_to: returnTo }),
    cache: 'no-store',
    signal: AbortSignal.timeout(LARUBOT_TIMEOUT_MS),
  });
  if (!res.ok) throw await larubotApiError(res);
  const r = (await res.json().catch(() => null)) as { url?: unknown; expires_at?: unknown } | null;
  if (!r || typeof r.url !== 'string' || !allowedOnboardingUrl(r.url, ep.issuer)) throw new LarubotApiError('invalid_response', 200);
  const exp = Number(r.expires_at);
  return { url: r.url, expiresAt: Number.isFinite(exp) && exp > 0 ? exp : null };
}

/* ── 口座の状態の控え（larubot 側の決まり：5 分まで。ここでは 1 分。戻ってきたときは控えを使わない） ── */

const PAYMENTS_TTL_MS = 60_000;
const paymentsCache = new Map<string, { value: PaymentsState; exp: number }>();
export async function cachedPayments(client: HpServerClient, cid: string, opts: { fresh?: boolean; now?: () => number } = {}): Promise<PaymentsState> {
  const t = (opts.now ?? Date.now)();
  const hit = paymentsCache.get(cid);
  if (!opts.fresh && hit && hit.exp > t) return hit.value;
  const value = await client.payments(cid);
  paymentsCache.set(cid, { value, exp: t + PAYMENTS_TTL_MS });
  if (paymentsCache.size > 2000) for (const [k, v] of paymentsCache) if (v.exp <= t) paymentsCache.delete(k);
  return value;
}
export function forgetPayments(cid: string) {
  paymentsCache.delete(cid);
}
