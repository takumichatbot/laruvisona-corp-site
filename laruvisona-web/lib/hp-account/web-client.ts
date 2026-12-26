/*
  LARU アカウントの形（NEXT_PUBLIC_LARUHP_ACCOUNTS=larubot）での、Web の管理画面のログインの状態（ブラウザ側）。2026-12-16
  ・管理画面は今まで Supabase のクライアント（lib/supabase/client.ts）でログインを確かめていた。LARU アカウントの形では、
    HP のサーバーのセッション（/api/laru/auth/session。HttpOnly の cookie。トークンは画面に出さない）で確かめる。
    返す形を Supabase のクライアントにそろえるので、画面の側は書き換えずに済む（getUser・getSession・signOut）
  ・書き換える要求（同じサイトの /api/ への POST・PUT・PATCH・DELETE）には、画面を開いたときの会社を X-LARU-CID で付ける。
    別のタブで会社を替えたあとに、前の会社の画面から書き込むと、サーバーが 409 で断る（lib/hp-account/scope.ts）
  ・エージェンシーの会社の人は、タブごとにクライアントの会社を開ける（2026-12-27）。URL の ?laru_co=<クライアントの会社の ID> で開き、
    そのタブからの /api/ への要求の全部に X-LARU-CLIENT を付ける（サーバーは、いまの会社のクライアントのときだけ、その会社として動く。context.ts）。
    larubot の画面の ?laru_co= と同じ名前。値を空にした ?laru_co= で、エージェンシーの会社に戻る
  ・画面から表を直接読む（.from）ことはしない。会社ごとの権限はサーバーの API が決める（呼ばれたら分かるように止める）
  ・メールアドレス・パスワードの変更とログインの画面は、LARU アカウント（larubot.tokyo）の側にある
  ・この画面の状態はタブの中だけ（どのクライアントの会社を開いているかだけ、タブの保存領域＝sessionStorage に置く。ほかのタブには効かない）
*/
import { liveChannel } from './web-live';

export const COMPANY_HEADER = 'X-LARU-CID';
export const ACCOUNT_CHANGE_MESSAGE = 'メールアドレス・パスワードの変更は、LARU アカウントの画面（larubot.tokyo）で行ってください。';
/** LARU アカウントの画面（メールアドレス・パスワード・アカウントの削除）。決まった URL を larubot から受け取るまでは入口 */
export const LARU_ACCOUNT_URL = process.env.NEXT_PUBLIC_LARU_ACCOUNT_URL || 'https://larubot.tokyo/';

export function webAccountsMode(): 'supabase' | 'larubot' {
  return process.env.NEXT_PUBLIC_LARUHP_ACCOUNTS === 'larubot' ? 'larubot' : 'supabase';
}

export type WebSession = {
  signedIn: boolean; id?: string; email?: string | null; cid?: string | null; perm?: string | null;
  /** クライアントの会社を開いているとき。acting：エージェンシーの会社のまま、このタブで開いている */
  client?: { name: string; agency: string; acting: boolean };
};

/* ── このタブで開いているクライアントの会社 ── */
export const CLIENT_HEADER = 'X-LARU-CLIENT';
export const CLIENT_PARAM = 'laru_co';
const CLIENT_KEY = 'laru_client';
const CID = /^[A-Za-z0-9_:.-]{1,200}$/;
let acting: string | null | undefined;
/** このタブで開いているクライアントの会社（無ければ null）。はじめに 1 回だけ、URL の ?laru_co= とタブの控えを読む */
export function actingClient(): string | null {
  if (typeof window === 'undefined' || webAccountsMode() !== 'larubot') return null;
  if (acting === undefined) {
    acting = null;
    const q = new URLSearchParams(window.location.search);
    try {
      if (q.has(CLIENT_PARAM)) {
        const v = q.get(CLIENT_PARAM) ?? '';
        acting = CID.test(v) ? v : null;
        if (acting) sessionStorage.setItem(CLIENT_KEY, acting); else sessionStorage.removeItem(CLIENT_KEY);
      } else {
        const v = sessionStorage.getItem(CLIENT_KEY);
        acting = v && CID.test(v) ? v : null;
      }
    } catch { /* タブの控えが使えない：この画面の間だけ */ }
  }
  return acting;
}
/** クライアントの会社として開く URL（client が null なら、エージェンシーの会社に戻る URL）。ページごと開き直すこと（画面の中の状態を残さない） */
export function clientHref(path: string, client: string | null): string {
  const u = new URL(path, 'https://x.invalid');
  u.searchParams.set(CLIENT_PARAM, client ?? '');
  return `${u.pathname}${u.search}${u.hash}`;
}
function forgetClient() { acting = null; try { sessionStorage.removeItem(CLIENT_KEY); } catch { /* 控えは無い */ } }
/** 新しいタブで開く、管理画面へのリンクに、いまのクライアントの会社を付ける（タブの控えは、新しいタブへ渡らないことがあるため） */
function carryClient(href: string, client: string): string | null {
  let u: URL;
  try { u = new URL(href, window.location.href); } catch { return null; }
  if (u.origin !== window.location.origin || !u.pathname.startsWith('/laruHP/') || u.searchParams.has(CLIENT_PARAM)) return null;
  u.searchParams.set(CLIENT_PARAM, client);
  return u.toString();
}
let linksPatched = false;
function patchLinks() {
  if (linksPatched) return;
  linksPatched = true;
  const h = (ev: MouseEvent) => {
    const client = actingClient();
    const a = client && ev.target instanceof Element ? ev.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!client || !a) return;
    if (ev.type === 'click' && a.target !== '_blank' && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey) return;   // このタブの中の移動：タブの控えで続く
    const next = carryClient(a.href, client);
    if (next) a.href = next;
  };
  for (const t of ['click', 'auxclick', 'contextmenu'] as const) document.addEventListener(t, h, true);
  const open = window.open.bind(window);
  window.open = (url?: string | URL, ...rest) => { const client = actingClient(); return open(client && url ? carryClient(String(url), client) ?? url : url, ...rest); };
}

let current: Promise<WebSession> | null = null;
let renderedCid: string | null = null;
let fetchPatched = false;

/** HP のサーバーのセッション（タブの中で 1 回だけ読む。force で読み直す） */
export function readWebSession(force = false): Promise<WebSession> {
  if (!current || force) {
    current = fetch('/api/laru/auth/session', { cache: 'no-store', credentials: 'same-origin' })
      .then(async (r): Promise<WebSession> => {
        if (r.ok) return (await r.json()) as WebSession;
        const j = r.status === 403 ? (await r.json().catch(() => ({}))) as { code?: string } : null;
        // このタブで開いていたクライアントの会社を、もう開けない（会社が消えた・入れなくなった・別の会社でログインし直した）：ふつうの画面に戻る
        if (j?.code === 'client_not_found') { forgetClient(); window.location.replace('/laruHP/dashboard'); return new Promise<WebSession>(() => { /* 開き直すまで、画面を動かさない */ }); }
        return { signedIn: false };
      })
      .catch((): WebSession => ({ signedIn: false }));
    void current.then((s) => { if (s.signedIn && s.cid) sendCompanyOnWrites(s.cid); });
  }
  return current;
}

/** 画面を開いたときの会社（このタブの中では替えない。会社を替えたら画面を読み込み直す） */
export function renderedCompany(): string | null { return renderedCid; }

function sendCompanyOnWrites(cid: string) {
  if (renderedCid === null) renderedCid = cid;
  patchFetch();
}

/**
 * LARU アカウントの形の /laruHP の画面すべてで、読み込んだときに呼ぶ（app/laruHP/layout.tsx の LaruWebWrites）。2026-12-17
 * セッションを読まない画面（ショップ・注文・予約の受付の設定など。createClient を使わない画面）でも、書き換えに会社を付ける。
 * 会社がまだ分からないときは、書き換えを送る前にセッションを読む（ログインしていなければ付けない。サーバーが 401 か 409 で断る）
 */
export function installCompanyOnWrites(): void {
  if (webAccountsMode() !== 'larubot') return;
  patchFetch();
  if (actingClient()) patchLinks();
}

function patchFetch() {
  if (fetchPatched || typeof window === 'undefined') return;
  fetchPatched = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: URL | null = null;
    let api = false;
    let write = false;
    try {
      const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      url = new URL(href, window.location.href);
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      api = url.origin === window.location.origin && url.pathname.startsWith('/api/');
      write = api && method !== 'GET' && method !== 'HEAD';
    } catch { /* 読めない形の URL は、そのまま送る */ }
    const client = api ? actingClient() : null;
    if (!url || (!write && !client)) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (client && !headers.has(CLIENT_HEADER)) headers.set(CLIENT_HEADER, client);
    if (write && !headers.has(COMPANY_HEADER)) {
      let cid = renderedCid;
      // ログイン・ログアウト・会社の切り替えの口は、会社が分からなくても待たずに送る
      if (cid === null && !url.pathname.startsWith('/api/laru/auth/')) {
        const s = await readWebSession();
        cid = s.signedIn && s.cid ? s.cid : null;
      }
      if (cid) headers.set(COMPANY_HEADER, cid);
    }
    return original(input, { ...init, headers });
  };
}

function goLogin(next?: string) {
  if (typeof window === 'undefined') return;
  const path = next ?? `${window.location.pathname}${window.location.search}`;
  // ログインは API（larubot のログインの画面への転送）なので、画面の移動ではなくページごと移る
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.href = `/api/laru/auth/login?${new URLSearchParams({ next: path.startsWith('/laruHP') ? path : '/laruHP/dashboard' })}`;
}

/** 画面がログアウトするとき：HP のセッションを消し、LARU アカウント（larubot）のログアウトへ */
export async function webSignOut(): Promise<void> {
  try {
    const r = await fetch('/api/laru/auth/logout', { method: 'POST', headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const j = (await r.json().catch(() => ({}))) as { logout_url?: string };
    current = null;
    forgetClient();
    if (j.logout_url && typeof window !== 'undefined') { window.location.href = j.logout_url; return; }
  } catch { /* 下でログインの画面へ */ }
  // セッションを消したあとは、ページごと読み込み直す（画面の中の状態を残さない）
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (typeof window !== 'undefined') window.location.href = '/laruHP/auth/login';
}

type ShimUser = { id: string; email?: string; app_metadata: Record<string, unknown>; user_metadata: Record<string, unknown>; aud: string; created_at: string };
const userOf = (s: WebSession): ShimUser | null => (s.signedIn && s.id
  ? { id: s.id, email: s.email ?? undefined, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' }
  : null);

/** Supabase のクライアントと同じ呼び方で使える、LARU アカウントの形の代わり（画面が使う分だけ） */
export function laruWebClient() {
  // 変更の知らせ（Realtime）は新しい DB に無い。開いている間だけ API を読み直して、新着・変わった行を同じ形で渡す（lib/hp-account/web-live.ts）
  const channel = () => liveChannel();
  return {
    auth: {
      getUser: async () => ({ data: { user: userOf(await readWebSession()) }, error: null }),
      getSession: async () => {
        const u = userOf(await readWebSession());
        return { data: { session: u ? { user: u, access_token: '', token_type: 'cookie' } : null }, error: null };
      },
      signOut: async () => { await webSignOut(); return { error: null }; },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() { /* 何もしない */ } } } }),
      updateUser: async () => ({ data: { user: null }, error: { message: ACCOUNT_CHANGE_MESSAGE, name: 'AuthError', status: 400 } }),
      signInWithPassword: async () => { goLogin(); return { data: { user: null, session: null }, error: null }; },
      signInWithOAuth: async () => { goLogin(); return { data: { provider: 'larubot', url: null }, error: null }; },
      signUp: async () => { goLogin('/laruHP/dashboard'); return { data: { user: null, session: null }, error: null }; },
      resetPasswordForEmail: async () => ({ data: null, error: { message: ACCOUNT_CHANGE_MESSAGE, name: 'AuthError', status: 400 } }),
      exchangeCodeForSession: async () => ({ data: { session: null, user: null }, error: { message: 'not_supported', name: 'AuthError', status: 400 } }),
    },
    channel,
    removeChannel: async (ch?: { unsubscribe?: () => Promise<unknown> }) => { await ch?.unsubscribe?.(); return 'ok' as const; },
    from: (table: string) => {
      throw new Error(`LARU アカウントの形では、画面から表（${table}）を直接読みません。サーバーの API を使ってください`);
    },
  };
}
