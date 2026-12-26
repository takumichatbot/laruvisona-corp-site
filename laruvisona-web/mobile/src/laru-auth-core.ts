/*
  LARU アカウントのログイン（アプリの中で完結する形。2026-12-15）の決まりだけを持つ部分。
  通信と保存先は外から渡す（src/laru-auth.ts がネイティブの HTTP と Keychain／Keystore を渡す。試験は見本を渡す）。

  ・larubot.tokyo のアプリ用の認証の API（larubot 側の 8 回目の返事の 1 章。送る項目は返事のとおりだけ）と、
    トークンの URL（7 回目の 2-5・2-6。アプリの API のコードの交換では redirect_uri を送らない）
  ・断られたときの error_description は、larubot が決めた日本語の文。そのまま画面に出す（無いときだけ、こちらの文）
  ・パスワードは larubot にだけ送り、端末に残さない（残すのは、使う人が「この iPhone に保存する」を選んだときだけ。Face ID で守った Keychain に置く＝src/keep.ts）
  ・更新トークンは安全な保存先にだけ置く。アクセストークンはメモリだけ（15 分。切れる 1 分前に更新）
  ・更新は同時に 1 本だけ（larubot が更新トークンを毎回入れ替えるため。2 本目は 1 本目の結果を待つ。同じ頃に 401 になった読み込みも、1 回の更新を使う）
  ・更新の答えが届かなかったら、すぐに、同じ（古い）更新トークンでもう 1 回だけ頼む。larubot は、入れ替えから 120 秒までは、すぐ前の
    更新トークンを受け直す（38 回目の返事の 1-3）。過ぎると使い回しとみなされて、その端末のログインが取り消される
  ・新しい更新トークンは、保存が終わってから使う
  ・更新が invalid_grant（取り消し・削除・期限切れ）ならログアウトの状態にする。通信の失敗ではログアウトにしない
*/
export const LARU_CLIENT_ID = 'laru-hp-app';
export const LARU_SESSION_KEY = 'app.laru.session';
export const DELETE_CONFIRM_WORD = '削除します';

/** retryAfter：待つ秒数（429 の Retry-After ヘッダー。無ければ入らない） */
export type HttpResult = { status: number; data: Record<string, unknown> | null; retryAfter?: number };
/** larubot の口の呼び方。保存・実行（画面の記述の口。src/laru-screens.ts）は PUT・PATCH・DELETE も使う */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type LaruHttp = (method: HttpMethod, path: string, o?: { json?: Record<string, unknown>; form?: Record<string, string>; bearer?: string }) => Promise<HttpResult>;
export type LaruStore = { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void> };

export type LaruAccess = { token: string; exp: number; sub: string; email: string; cid: string | null; perm: string | null };
/** otp の method：totp＝認証アプリ（リカバリーコードも可）、email＝まだ確認していないメールアドレスへ送った確認コード */
export type LaruStep = { kind: 'done' } | { kind: 'otp'; session: string; method: 'totp' | 'email' } | { kind: 'email_code'; session: string };
/**
 * 入っている会社。parent・stopped：エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2-4）。
 * parent は、その人が親の会社（エージェンシー）にも入っているときだけ付く（その会社だけに招待された担当者には付かない）
 */
export type LaruCompany = { cid: string; name: string; perm: string; current: boolean; parent?: string; stopped?: true };

/** larubot のプランの状態（19 回目の 3-1・3-2）。読めた項目だけを使う */
export type StoreState = { store?: string; product?: string; state?: string; period_end?: string; auto_renew?: boolean };
export type ServicePlan = {
  plan?: string | null; source?: string | null; manage?: string | null; limit?: 'ok' | 'reached' | string; store?: StoreState | null;
  /** larubot の /in-app/ にある、そのサービスの画面（例：["setup"]＝設定の画面がある）。無ければ、アプリは入口を出さない（LARU CALL の設定だけは、前からある） */
  in_app_screens?: string[] | null;
  /**
   * 今月のチャットの AI の返事（LARUbot だけ。「Web の返事 08」の 3 章。上限の無い会社・数を読めないときは null＝何も出さない）。
   * クライアントの会社では、エージェンシーの全部の会社の数（own が、この会社だけの数）。担当者には null
   */
  ai_replies?: AiReplies | null;
};
/** level：warn は 8 割から。resets_on：0 に戻る日（日本時間・2027-01-01 の形） */
export type AiReplies = { used: number; included: number; left: number; level: 'ok' | 'warn' | 'reached' | string; resets_on: string; own?: number };
export type CallPlan = ServicePlan & {
  in_app?: boolean; setup?: 'ready' | 'preparing' | 'none' | null;
  /** 番号の用意代（お申し込みのときの 1 回だけ）：due＝まだ払っていない・paid＝払った（番号の用意を待っている）・無い／null＝かからない */
  number_fee?: 'due' | 'paid' | null;
  /** 払う前に選んだ受付の番号（出す形のまま。例「050-1234-5678」）。選んでいない・larubot が返さないうちは、無い／null */
  number_choice?: string | null;
  calls?: { included: number; used: number; credits: number; left: number; period_end?: string } | null;
  options?: Record<string, ServicePlan & { label?: string; minutes?: { included: number; used: number; left: number; period_end?: string } | null }> | null;
  /**
   * AI からの発信（営業電話（AI）・フォローコール）を使っている会社だけ（larubot の 22 回目の返事の 3-2）。
   * screen：その人が、発信の画面（/in-app/call/outbound）を使えるか（会社の管理者だけ true）。無い会社には、入口を出さない
   * plan：followcall・sales_call_lite・sales_call・sales_call_pro のどれか（会社が持つ発信のオプションは 1 つだけ）。
   * tier_label：営業電話（AI）の段の名前（「Lite」「Standard」「Pro」）。label は、3 段とも「営業電話（AI）」のまま（23 回目の返事の 5-2）
   */
  outbound?: { plan?: string | null; label?: string | null; tier_label?: string | null; source?: string | null; manage?: string | null; screen?: boolean } | null;
};
export type CompanyServices = {
  bot?: ServicePlan | null; seo?: ServicePlan | null; call?: CallPlan | null;
  /** 審査用の会社（試しの会社の印）。契約が無くても、電話・SEO の口が見本を返す（larubot の 21 回目の返事の 9-2） */
  sample_company?: boolean;
  /**
   * クライアントの会社だけに付く（larubot の「Web の返事 10」の 2-2）：どのエージェンシーの会社の契約で使えるか。
   * state：active（使える）・stopped（この会社だけ、やめている）・ended（エージェンシーの契約が終わっている）
   */
  agency?: { cid: string; name: string; state: 'active' | 'stopped' | 'ended' } | null;
};
/** 削除の前に見せるもの（8 回目の 1-4）。deletes・leaves・timingText は larubot が決めた、そのまま出せる文 */
export type DeletionPreview = {
  owned: { cid: string; name: string }[];
  member: { cid: string; name: string; perm: string }[];
  deletes: string[];
  leaves: string[];
  timingText: string;
  filesWithinDays: number | null;
  confirmWord: string;
  requiresOtp: boolean;
};

export class LaruAuthError extends Error {
  code: string;
  /** larubot の error_description（決まった日本語の文）。無ければ空 */
  description: string;
  retryAfter: number | null;
  attemptsLeft: number | null;
  field: string | null;
  constructor(code: string, o: { description?: string; retryAfter?: number | null; attemptsLeft?: number | null; field?: string | null } = {}) {
    super(code);
    this.code = code;
    this.description = o.description ?? '';
    this.retryAfter = o.retryAfter ?? null;
    this.attemptsLeft = o.attemptsLeft ?? null;
    this.field = o.field ?? null;
  }
}

const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).map((x) => x.slice(0, 300)) : []);

/** 断られた答えから（8 回目の 1-0 のエラーの形：error・error_description・attempts_left・retry_after・field） */
function errorOf(r: HttpResult, fallback: string): LaruAuthError {
  const d = r.data ?? {};
  const code = typeof d.error === 'string' && d.error ? d.error : r.status === 429 ? 'rate_limited' : fallback;
  return new LaruAuthError(code, {
    description: typeof d.error_description === 'string' ? d.error_description.slice(0, 300) : '',
    retryAfter: numOrNull(d.retry_after) ?? r.retryAfter ?? null,
    attemptsLeft: numOrNull(d.attempts_left),
    field: typeof d.field === 'string' ? d.field : null,
  });
}

type Saved = { refresh: string; sub: string; email: string; cid: string | null };

const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function claimsOf(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1] ?? '';
  const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
  return JSON.parse(decodeURIComponent(Array.from(json, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join('')));
}

export function createLaruAuth(deps: { http: LaruHttp; store: LaruStore; now?: () => number }) {
  const now = deps.now ?? Date.now;
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  let access: LaruAccess | null = null;
  let saved: Saved | null | undefined;
  let refreshing: Promise<LaruAccess | null> | null = null;
  let verifier: string | null = null; // ログインの途中だけ持つ

  async function loadSaved(): Promise<Saved | null> {
    if (saved !== undefined) return saved;
    try {
      const raw = await deps.store.get(LARU_SESSION_KEY);
      const v = raw ? (JSON.parse(raw) as Saved) : null;
      saved = v && typeof v.refresh === 'string' && v.refresh ? v : null;
    } catch { saved = null; }
    return saved;
  }

  async function clearLocal(): Promise<boolean> {
    access = null; saved = null; verifier = null;
    try { await deps.store.remove(LARU_SESSION_KEY); return !(await deps.store.get(LARU_SESSION_KEY)); } catch { return false; }
  }

  async function newChallenge(): Promise<string> {
    verifier = b64u(crypto.getRandomValues(new Uint8Array(32)));
    return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  }

  async function adopt(data: Record<string, unknown> | null): Promise<LaruAccess> {
    const token = typeof data?.access_token === 'string' ? data.access_token : '';
    const refresh = typeof data?.refresh_token === 'string' ? data.refresh_token : '';
    if (!token || !refresh) throw new LaruAuthError('invalid_response');
    const c = claimsOf(token);
    const next: LaruAccess = {
      token,
      exp: typeof c.exp === 'number' ? c.exp * 1000 : now() + Number(data?.expires_in ?? 900) * 1000,
      sub: String(c.sub ?? ''),
      email: c.email_verified === true && typeof c.email === 'string' ? c.email : '',
      cid: typeof c.cid === 'string' ? c.cid : null,
      perm: typeof c.perm === 'string' ? c.perm : null,
    };
    // 前の人のログインに、別の人の更新トークンを重ねない（入れ替わったら前のものは捨てる）
    saved = { refresh, sub: next.sub, email: next.email, cid: next.cid };
    const row = JSON.stringify(saved);
    try { await deps.store.set(LARU_SESSION_KEY, row); }
    catch { await wait(300); await deps.store.set(LARU_SESSION_KEY, row); }   // 端末の保存は、まれに 1 回だけ失敗する。書けないままにすると、次に開いたときログインし直しになる
    access = next;
    return next;
  }

  async function finish(code: unknown): Promise<LaruStep> {
    const v = verifier;
    verifier = null;
    if (typeof code !== 'string' || !code || !v) throw new LaruAuthError('invalid_response');
    const r = await deps.http('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, code_verifier: v, client_id: LARU_CLIENT_ID } });
    if (r.status !== 200) throw errorOf(r, 'invalid_grant');
    await adopt(r.data);
    return { kind: 'done' };
  }

  function stepOf(r: HttpResult): Promise<LaruStep> | LaruStep {
    if (r.status !== 200) throw errorOf(r, 'server_error');
    if (r.data?.authorization_code) return finish(r.data.authorization_code);
    const session = typeof r.data?.auth_session === 'string' ? r.data.auth_session : '';
    if (r.data?.next === 'otp' && session) return { kind: 'otp', session, method: r.data.otp_method === 'email' ? 'email' : 'totp' };
    if (r.data?.next === 'email_code' && session) return { kind: 'email_code', session };
    throw new LaruAuthError('invalid_response');
  }

  // 更新（cid があれば、その会社に切り替える）。同時に 1 本だけ
  function refresh(cid?: string): Promise<LaruAccess | null> {
    const run = async (): Promise<LaruAccess | null> => {
      const s = await loadSaved();
      if (!s) { access = null; return null; }
      const form: Record<string, string> = { grant_type: 'refresh_token', refresh_token: s.refresh, client_id: LARU_CLIENT_ID };
      if (cid) form.cid = cid;
      const send = () => deps.http('POST', '/oauth/token', { form });
      // 答えが届かなかった（通信の失敗・時間切れ・サーバーの不調・読めない答え）：入れ替えだけが済んでいることがあるので、すぐに同じトークンでもう 1 回
      const lost = (x: HttpResult | null) => !x || x.status >= 500 || (x.status === 200 && !(x.data?.access_token && x.data?.refresh_token));
      const first = await send().catch((e) => { if (e instanceof LaruAuthError && e.code === 'network') return null; throw e; });
      const r = lost(first) ? await send() : first!;
      if (r.status === 200) return adopt(r.data);
      if (r.data?.error === 'invalid_target') throw new LaruAuthError('invalid_target');
      if (r.data?.error === 'invalid_grant') { await clearLocal(); return null; }
      throw new LaruAuthError('server_error');
    };
    const chained = (refreshing ?? Promise.resolve(null)).catch(() => null).then(run);
    const mine = chained.finally(() => { if (refreshing === mine) refreshing = null; });
    refreshing = mine;
    return mine;
  }

  async function bearer(): Promise<string> {
    const a = await current(false);
    if (!a) throw new LaruAuthError('login_required');
    return a.token;
  }

  async function current(force: boolean): Promise<LaruAccess | null> {
    if (!force && access && access.exp - 60_000 > now()) return access;
    if (refreshing) return refreshing;
    return refresh();
  }

  /**
   * その人の札で larubot の口を呼ぶ（電話・チャット・SEO の中身。決まりは src/laru-data.ts）。
   * 401 なら 1 回だけ札を更新して呼び直す（それでも 401 なら、そのまま返す）。更新できなければ login_required
   */
  async function request(method: HttpMethod, path: string, json?: Record<string, unknown>): Promise<HttpResult> {
    const send = (token: string) => deps.http(method, path, { bearer: token, ...(json ? { json } : {}) });
    const used = await bearer();
    const r = await send(used);
    if (r.status !== 401) return r;
    // ほかの読み込みが、もう更新を済ませていれば、それを使う（同じ頃に 401 になった読み込みの数だけ、更新を送らない）
    const a = access && access.token !== used && access.exp - 60_000 > now() ? access : await current(true);
    if (!a) throw new LaruAuthError('login_required');
    return send(a.token);
  }

  return {
    async signIn(email: string, password: string): Promise<LaruStep> {
      const code_challenge = await newChallenge();
      return stepOf(await deps.http('POST', '/api/app/v1/auth/login', { json: { email: email.trim(), password, code_challenge, code_challenge_method: 'S256' } }));
    },
    async submitOtp(session: string, code: string): Promise<LaruStep> {
      return stepOf(await deps.http('POST', '/api/app/v1/auth/otp', { json: { auth_session: session, code: code.trim() } }));
    },
    async signUp(p: { email: string; password: string; name: string; companyName: string; termsVersion: string }): Promise<LaruStep> {
      const code_challenge = await newChallenge();
      return stepOf(await deps.http('POST', '/api/app/v1/auth/signup', { json: {
        email: p.email.trim(), password: p.password, ...(p.name.trim() ? { name: p.name.trim() } : {}), company_name: p.companyName.trim(), terms_version: p.termsVersion,
        code_challenge, code_challenge_method: 'S256',
      } }));
    },
    async verifySignup(session: string, code: string): Promise<LaruStep> {
      return stepOf(await deps.http('POST', '/api/app/v1/auth/signup/verify', { json: { auth_session: session, code: code.trim() } }));
    },
    async requestPasswordReset(email: string): Promise<void> {
      const r = await deps.http('POST', '/api/app/v1/auth/password/forgot', { json: { email: email.trim() } });
      // 登録の無いメールアドレスでも、larubot は同じ答え（成功）を返す。成功のほかは「送れなかった」として出す（送れていないのに、次の画面へ進めない。2026-12-22）
      if (r.status < 200 || r.status > 299) throw errorOf(r, 'server_error');
    },
    async resetPassword(email: string, code: string, newPassword: string): Promise<void> {
      const r = await deps.http('POST', '/api/app/v1/auth/password/reset', { json: { email: email.trim(), code: code.trim(), password: newPassword } });
      if (r.status !== 204 && r.status !== 200) throw errorOf(r, 'invalid_code');
      await clearLocal(); // 再設定で、それまでのログインは larubot 側で取り消される
    },
    current,
    bearer,
    /** いまの会社（端末が持っているトークンの会社。通信しない）。まだ読み込んでいなければ null */
    companyNow(): string | null {
      return access?.cid ?? saved?.cid ?? null;
    },
    async account(): Promise<{ id: string; email: string } | null> {
      const s = await loadSaved();
      return s ? { id: s.sub, email: s.email } : null;
    },
    async companies(): Promise<LaruCompany[]> {
      const r = await deps.http('GET', '/api/v1/me/companies', { bearer: await bearer() });
      if (r.status !== 200 || !Array.isArray(r.data?.companies)) throw new LaruAuthError('server_error');
      return (r.data.companies as Record<string, unknown>[]).map((c) => ({
        cid: String(c.cid), name: String(c.name ?? ''), perm: String(c.perm ?? ''), current: c.current === true,
        ...(typeof c.parent_cid === 'string' && c.parent_cid ? { parent: c.parent_cid } : {}), ...(c.stopped === true ? { stopped: true as const } : {}),
      }));
    },
    /**
     * 会社のサービスごとのプラン（larubot の「プランの状態の口」・larubot.tokyo 側の 19 回目の 3 章）。
     * 会社のメンバーだけ読める。LARU CALL の残りの件数・オプションの残りの分数は、アプリ（ストア）の契約のときだけ入る。
     * usage=1：今月のチャットの AI の返事の数（bot.ai_replies）も付ける（「Web の返事 08」の 3 章。付けなければ、今までと同じ答え）
     */
    async companyPlans(cid: string): Promise<CompanyServices> {
      const r = await deps.http('GET', `/api/v1/companies/${encodeURIComponent(cid)}/plans?usage=1`, { bearer: await bearer() });
      if (r.status !== 200 || !r.data || typeof r.data.services !== 'object' || r.data.services === null) throw errorOf(r, 'server_error');
      const a = (r.data.agency && typeof r.data.agency === 'object' ? r.data.agency : null) as Record<string, unknown> | null;
      return { ...(r.data.services as CompanyServices), sample_company: r.data.sample_company === true,
        ...(a && typeof a.cid === 'string' ? { agency: { cid: a.cid, name: String(a.name ?? '').slice(0, 100), state: a.state === 'stopped' || a.state === 'ended' ? a.state : 'active' as const } } : {}) };
    },
    request,
    /**
     * larubot の /in-app/ の画面を、ログインし直さずに開くための、1 回だけ使える URL（「お願い」の F：POST /api/app/v1/web-session）。
     * 口がまだ無い・断られた・形が違うときは null（呼ぶ側は、ふつうの URL を開く。そのときは larubot のログインが出る）。
     * 返った URL をどこまで信じるか（larubot のオリジンだけ）は、呼ぶ側が確かめる
     */
    async webSession(path: string): Promise<string | null> {
      try {
        const r = await request('POST', '/api/app/v1/web-session', { path });
        return r.status === 200 && typeof r.data?.url === 'string' && r.data.url ? r.data.url.slice(0, 2000) : null;
      } catch { return null; }
    },
    async switchCompany(cid: string): Promise<LaruAccess> {
      const a = await refresh(cid);
      if (!a) throw new LaruAuthError('login_required');
      return a;
    },
    // この端末のログアウト：更新トークンを取り消してから、端末の保存を消す（取り消せなくても端末からは必ず消す）
    async logout(): Promise<{ local: boolean; server: 'revoked' | 'unknown' }> {
      const s = await loadSaved();
      let server: 'revoked' | 'unknown' = 'unknown';
      if (s) {
        try {
          const r = await deps.http('POST', '/oauth/revoke', { form: { token: s.refresh, token_type_hint: 'refresh_token', client_id: LARU_CLIENT_ID } });
          if (r.status === 200) server = 'revoked';
        } catch { /* 通信断など */ }
      }
      return { local: await clearLocal(), server };
    },
    async deletionPreview(): Promise<DeletionPreview> {
      const r = await deps.http('GET', '/api/app/v1/account/deletion-preview', { bearer: await bearer() });
      if (r.status !== 200 || !r.data) throw errorOf(r, 'server_error');
      const list = (v: unknown) => (Array.isArray(v) ? v : []).map((c: Record<string, unknown>) => ({ cid: String(c.cid), name: String(c.name ?? ''), perm: String(c.perm ?? '') }));
      const timing = (r.data.timing && typeof r.data.timing === 'object' ? r.data.timing : {}) as Record<string, unknown>;
      const requires = (r.data.requires && typeof r.data.requires === 'object' ? r.data.requires : {}) as Record<string, unknown>;
      return {
        owned: list(r.data.owned_companies).map(({ cid, name }) => ({ cid, name })),
        member: list(r.data.member_companies),
        deletes: strings(r.data.deletes),
        leaves: strings(r.data.leaves),
        timingText: typeof timing.text === 'string' ? timing.text.slice(0, 300) : '',
        filesWithinDays: numOrNull(timing.files_within_days),
        confirmWord: typeof r.data.confirm_word === 'string' && r.data.confirm_word ? r.data.confirm_word : DELETE_CONFIRM_WORD,
        requiresOtp: requires.otp === true,
      };
    },
    async deleteAccount(p: { password: string; otp?: string; confirm: string }): Promise<void> {
      const r = await deps.http('POST', '/api/app/v1/account/delete', { bearer: await bearer(), json: { password: p.password, ...(p.otp ? { otp: p.otp.trim() } : {}), confirm: p.confirm } });
      if (r.status !== 204 && r.status !== 200) throw errorOf(r, 'server_error');
      await clearLocal();
    },
    forgetLocal: clearLocal,
  };
}

export type LaruAuth = ReturnType<typeof createLaruAuth>;

/** 画面に出す言葉。larubot の error_description があればそれ（決まった日本語の文）、無ければ error から */
export function laruErrorText(e: unknown): string {
  if (e instanceof LaruAuthError && e.description) return e.description;
  const code = e instanceof LaruAuthError ? e.code : '';
  const wait = e instanceof LaruAuthError && e.retryAfter ? `（あと約 ${Math.max(1, Math.ceil(e.retryAfter / 60))} 分）` : '';
  switch (code) {
    case 'invalid_credentials': return 'メールアドレスまたはパスワードが正しくありません';
    case 'locked':
    case 'too_many_attempts': return `何度もまちがえたため、しばらくログインできません。時間をおいてお試しください${wait}`;
    case 'rate_limited': return `回数が多すぎます。少し待ってからお試しください${wait}`;
    case 'invalid_code': return '確認コードが正しくありません';
    case 'invalid_session': return '時間が経ったため、最初からやり直してください';
    case 'invalid_email': return 'メールアドレスの形を確かめてください';
    case 'weak_password': return 'パスワードは 8 文字以上にしてください';
    case 'already_registered':
    case 'email_in_use': return 'このメールアドレスは登録済みです。ログインしてください';
    case 'no_company': return '使える会社がありません。LARU アカウントの画面で会社を作るか、招待を受けてください';
    case 'invalid_token': return 'もう一度ログインしてください';
    case 'temporarily_unavailable': return 'いまは処理できませんでした（何も消していません）。時間をおいてもう一度お試しください';
    case 'invalid_target': return 'この会社には入っていません';
    case 'confirm_mismatch':
    case 'confirm_required': return `確認のため「${DELETE_CONFIRM_WORD}」と入力してください`;
    case 'invalid_request': return '入力に足りないところがあります';
    case 'network': return '通信できませんでした。電波の良い所で、もう一度お試しください。';
    case 'login_required': return 'もう一度ログインしてください';
    default: return 'うまくいきませんでした。時間をおいてもう一度お試しください';
  }
}
