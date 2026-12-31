/*
  アプリの画面の口（/api/app/…）から、今ある管理 API を「同じ要求の中で」呼ぶ（2026-12-17）。

  アプリの画面の記述は、Web の管理画面と同じ API の上に作る：
  ・権限（会社・admin／member／閲覧のみ）、プランの線引き、入力の確かめ、保存のあとの仕事（メール・公開の作り直しなど）を、二重に書かない
  ・Web とアプリで、同じ操作の結果が食い違わない

  呼び方：API の route の関数（GET・POST…）を、そのまま呼ぶ（通信はしない）。
  だれが呼んだかは、各 API が今までどおり hpContext() で確かめる（Next の「いまの要求」のヘッダーを読むので、同じ人・同じ会社になる）。
  書き込みのときの会社の取り違え止め（X-LARU-CID）も、元の要求のヘッダーをそのまま渡すので効く。

  呼べる API は、下の表にあるものだけ（アプリの画面の記述が使うもの）。
*/
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
type RouteModule = Partial<Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', Handler>>;
type Loader = () => Promise<unknown>;

/** [道の形, 読み込み]。道の形の [id] などは、その位置の値を params に入れる */
const TABLE: Array<[string, Loader]> = [
  ['/api/sites', () => import('@/app/api/sites/route')],
  ['/api/sites/analytics', () => import('@/app/api/sites/analytics/route')],
  ['/api/sites/[id]', () => import('@/app/api/sites/[id]/route')],
  ['/api/sites/[id]/ab-results', () => import('@/app/api/sites/[id]/ab-results/route')],
  ['/api/sites/[id]/publish', () => import('@/app/api/sites/[id]/publish/route')],
  ['/api/sites/[id]/duplicate', () => import('@/app/api/sites/[id]/duplicate/route')],
  ['/api/sites/[id]/versions', () => import('@/app/api/sites/[id]/versions/route')],
  ['/api/sites/[id]/versions/[versionId]', () => import('@/app/api/sites/[id]/versions/[versionId]/route')],
  ['/api/sites/[id]/domain', () => import('@/app/api/sites/[id]/domain/route')],
  ['/api/sites/[id]/domain/verify', () => import('@/app/api/sites/[id]/domain/verify/route')],
  ['/api/sites/[id]/domain/primary', () => import('@/app/api/sites/[id]/domain/primary/route')],
  ['/api/sites/[id]/pagespeed', () => import('@/app/api/sites/[id]/pagespeed/route')],
  ['/api/sites/[id]/export-html', () => import('@/app/api/sites/[id]/export-html/route')],
  ['/api/sites/[id]/seo-status', () => import('@/app/api/sites/[id]/seo-status/route')],
  ['/api/sites/[id]/numbers', () => import('@/app/api/sites/[id]/numbers/route')],
  ['/api/sites/[id]/article-target', () => import('@/app/api/sites/[id]/article-target/route')],
  ['/api/sites/[id]/form', () => import('@/app/api/sites/[id]/form/route')],
  ['/api/sites/[id]/posts', () => import('@/app/api/sites/[id]/posts/route')],
  ['/api/sites/[id]/affiliate', () => import('@/app/api/sites/[id]/affiliate/route')],
  ['/api/sites/[id]/replies', () => import('@/app/api/sites/[id]/replies/route')],
  ['/api/sites/[id]/members', () => import('@/app/api/sites/[id]/members/route')],
  ['/api/sites/[id]/faq', () => import('@/app/api/sites/[id]/faq/route')],
  ['/api/sites/[id]/price-day', () => import('@/app/api/sites/[id]/price-day/route')],
  ['/api/sites/[id]/schedule', () => import('@/app/api/sites/[id]/schedule/route')],
  ['/api/sites/[id]/schedule/slots', () => import('@/app/api/sites/[id]/schedule/slots/route')],
  ['/api/sites/[id]/schedule/page', () => import('@/app/api/sites/[id]/schedule/page/route')],
  ['/api/sites/[id]/schedule/payments', () => import('@/app/api/sites/[id]/schedule/payments/route')],
  ['/api/sites/[id]/shop/payments', () => import('@/app/api/sites/[id]/shop/payments/route')],
  ['/api/sites/[id]/webhook-logs', () => import('@/app/api/sites/[id]/webhook-logs/route')],
  ['/api/sites/[id]/notify-test', () => import('@/app/api/sites/[id]/notify-test/route')],
  ['/api/posts/[postId]', () => import('@/app/api/posts/[postId]/route')],
  ['/api/contacts', () => import('@/app/api/contacts/route')],
  ['/api/contacts/roster', () => import('@/app/api/contacts/roster/route')],
  ['/api/crm/reply', () => import('@/app/api/crm/reply/route')],
  ['/api/account/profile', () => import('@/app/api/account/profile/route')],
  ['/api/account/brand', () => import('@/app/api/account/brand/route')],
  ['/api/account/contract', () => import('@/app/api/account/contract/route')],
  ['/api/agency', () => import('@/app/api/agency/route')],
  ['/api/agency/clients/[id]', () => import('@/app/api/agency/clients/[id]/route')],
  ['/api/agency/companies', () => import('@/app/api/agency/companies/route')],
  ['/api/agency/companies/[cid]', () => import('@/app/api/agency/companies/[cid]/route')],
  ['/api/agency/sites/[id]', () => import('@/app/api/agency/sites/[id]/route')],
  ['/api/agency/admin-domain', () => import('@/app/api/agency/admin-domain/route')],
  ['/api/digest/settings', () => import('@/app/api/digest/settings/route')],
  ['/api/products', () => import('@/app/api/products/route')],
  ['/api/orders', () => import('@/app/api/orders/route')],
  ['/api/orders/refund', () => import('@/app/api/orders/refund/route')],
  ['/api/loyalty', () => import('@/app/api/loyalty/route')],
  ['/api/popup', () => import('@/app/api/popup/route')],
  ['/api/sequences', () => import('@/app/api/sequences/route')],
  ['/api/sequences/enroll', () => import('@/app/api/sequences/enroll/route')],
  ['/api/newsletter/campaigns', () => import('@/app/api/newsletter/campaigns/route')],
  ['/api/newsletter/send', () => import('@/app/api/newsletter/send/route')],
  ['/api/newsletter/settings', () => import('@/app/api/newsletter/settings/route')],
  ['/api/newsletter/subscribe', () => import('@/app/api/newsletter/subscribe/route')],
  ['/api/newsletter/[siteId]/subscribers', () => import('@/app/api/newsletter/[siteId]/subscribers/route')],
  ['/api/heatmap', () => import('@/app/api/heatmap/route')],
  ['/api/search-console/data', () => import('@/app/api/search-console/data/route')],
  ['/api/search-console/settings', () => import('@/app/api/search-console/settings/route')],
  ['/api/larubot/conversations', () => import('@/app/api/larubot/conversations/route')],
  ['/api/hp/members/manage', () => import('@/app/api/hp/members/manage/route')],
  ['/api/hp/meetings', () => import('@/app/api/hp/meetings/route')],
  ['/api/hp/calendar-members', () => import('@/app/api/hp/calendar-members/route')],
  ['/api/ai/summarize', () => import('@/app/api/ai/summarize/route')],
  ['/api/ai/blog-generate', () => import('@/app/api/ai/blog-generate/route')],
  ['/api/ai/translate', () => import('@/app/api/ai/translate/route')],
  ['/api/ai/chat-analysis', () => import('@/app/api/ai/chat-analysis/route')],
  ['/api/ai/lead-score', () => import('@/app/api/ai/lead-score/route')],
  ['/api/ai/site-audit', () => import('@/app/api/ai/site-audit/route')],
  ['/api/ai/review-reply', () => import('@/app/api/ai/review-reply/route')],
  ['/api/ai/section-proposal', () => import('@/app/api/ai/section-proposal/route')],
  ['/api/ai/scan-url', () => import('@/app/api/ai/scan-url/route')],
  ['/api/ai/draft-fill', () => import('@/app/api/ai/draft-fill/route')],
  ['/api/ai/affiliate', () => import('@/app/api/ai/affiliate/route')],
  ['/api/instagram', () => import('@/app/api/instagram/route')],
  ['/api/google/places', () => import('@/app/api/google/places/route')],
  ['/api/google/reviews', () => import('@/app/api/google/reviews/route')],
  ['/api/images/upload', () => import('@/app/api/images/upload/route')],
  ['/api/referral', () => import('@/app/api/referral/route')],
  ['/api/laru/payments', () => import('@/app/api/laru/payments/route')],
  ['/api/laru/payments/connect', () => import('@/app/api/laru/payments/connect/route')],
];

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** text：JSON でない答え（HTML の書き出しなど）の、そのままの文字 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ApiResult = { status: number; ok: boolean; data: any; text?: string };
/**
 * 今ある管理 API を呼ぶ。body は JSON（FormData のときは、そのまま送る）。
 * ownCompany：読むための要求（GET）の中で、続けて小さな書き込みをするとき（開いた問い合わせを既読にする、など）。
 *   アプリは、読む要求には「画面を描いたときの会社」（X-LARU-CID）を付けない。その画面は、いまのトークンの会社として読んでいるので、
 *   同じ会社を付けて呼ぶ（別の会社の行には、もともと届かない）
 */
export type InternalApi = (method: ApiMethod, path: string, body?: unknown, opts?: { ownCompany?: boolean }) => Promise<ApiResult>;

export function matchRoute(pathname: string, table: ReadonlyArray<readonly [string, unknown]> = TABLE): { index: number; params: Record<string, string> } | null {
  const parts = pathname.split('/');
  for (let i = 0; i < table.length; i++) {
    const shape = table[i][0].split('/');
    if (shape.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let j = 0; j < shape.length; j++) {
      const m = /^\[(\w+)\]$/.exec(shape[j]);
      if (m) {
        // 道の中の値：空・区切り・上へ戻る形は受けない
        let v: string;
        try { v = decodeURIComponent(parts[j]); } catch { ok = false; break; }
        if (!v || v.includes('/') || v === '.' || v === '..') { ok = false; break; }
        params[m[1]] = v;
      } else if (shape[j] !== parts[j]) { ok = false; break; }
    }
    if (ok) return { index: i, params };
  }
  return null;
}

/** 元の要求から、中の API へ渡すヘッダー（長さ・中身の種類は、作り直す） */
function forwardHeaders(from: Headers, json: boolean): Headers {
  const h = new Headers();
  from.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === 'content-length' || k === 'content-type' || k === 'transfer-encoding' || k === 'content-encoding') return;
    h.set(key, value);
  });
  if (json) h.set('content-type', 'application/json');
  return h;
}

export function createInternalApi(req: Request, o: { cid?: string | null; table?: Array<[string, Loader]> } = {}): InternalApi {
  const table = o.table ?? TABLE;
  return async (method, path, body, opts) => {
    const url = new URL(path, req.url);
    const hit = matchRoute(url.pathname, table);
    if (!hit) throw new Error(`app-screens: 表に無い API です（${url.pathname}）`);
    const mod = (await table[hit.index][1]()) as RouteModule;
    const handler = mod[method];
    if (!handler) return { status: 405, ok: false, data: null };
    const form = typeof FormData !== 'undefined' && body instanceof FormData;
    const headers = forwardHeaders(req.headers, body !== undefined && !form);
    if (opts?.ownCompany && o.cid) headers.set('x-laru-cid', o.cid);
    const init: RequestInit = { method, headers };
    if (body !== undefined && method !== 'GET') init.body = form ? (body as FormData) : JSON.stringify(body);
    const res = await handler(new Request(url, init), { params: Promise.resolve(hit.params) });
    let data: unknown = null;
    const text = await res.text().catch(() => '');
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    return { status: res.status, ok: res.status >= 200 && res.status < 300, data, ...(data === null && text ? { text } : {}) };
  };
}
