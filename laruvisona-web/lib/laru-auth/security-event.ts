// larubot.tokyo からの知らせ（Security Event Token・RFC 8417）を確かめる。
//
// 値は larubot.tokyo 側の 6 回目の返事（2026-12-15）の 2-1 で決まったもの。
// - larubot が HP の受け口へ POST で送る（RFC 8935）。Content-Type は application/secevent+jwt、本文は JWT
// - 署名は ES256（ヘッダーに kid）。鍵はアクセストークンと同じ JWKS。ヘッダーの typ は secevent+jwt
// - iss は https://larubot.tokyo、aud は laru-hp。iat・jti（知らせごとに一意）・toe（起きた時刻）・events（下の 3 つのどれか 1 つ）
// - exp は付かない（再送が数日にわたるため）
// - 受け取れたら 202（同じ jti の 2 回目も 202）。署名・iss・aud が合わないときは 400
// - 同じ jti は 30 日控えて 2 回処理しない。届く順番は決まらない（どの順でも同じ結果にする。SQL の laruhp_security_event）
import { isUuid } from './jwt';
import { COMPANY_PERMS, SKEW_SECONDS, type CompanyPerm, type LarubotSignatureVerifier } from './larubot-token';

export const SECURITY_EVENT_CONTENT_TYPE = 'application/secevent+jwt';
export const LARU_EVENT = {
  companyDeleted: 'https://larubot.tokyo/events/company-deleted',
  membershipChanged: 'https://larubot.tokyo/events/membership-changed',
  userDeleted: 'https://larubot.tokyo/events/user-deleted',
  /** 会社で起きたこと（電話の受付・予約・担当者の呼び出し・フォーム・記事ができた）。larubot.tokyo 側の 28 回目の 4 章（2026-12-18） */
  activity: 'https://larubot.tokyo/events/activity',
  /**
   * 会社の公開している中身が変わった（いまは LARU SEO の記事だけ＝service が seo）。larubot.tokyo 側の「Web の返事 03」（2026-12-25）への答え。
   * 記事を直した・公開した・公開をやめた・消したとき。slug があればその記事、無ければ「その会社の記事のどれか」。
   * HP は、会社のサイト（laruvisona.jp/blog）の作り置きを、次に開かれたときに作り直す（lib/blog-refresh.ts）。通知は出さない
   */
  contentChanged: 'https://larubot.tokyo/events/content-changed',
  /**
   * 法人向けセットの電話が、月の件数をこえた分（HP の文書 040 の 3 章・larubot の「Web の返事 23」の 2 章の⑥。2026-12-31）。
   * 数える期間が終わった次の朝に、こえていなくても（over: 0）来る。セットが終わったときは、そこまでの分がすぐに来る。請求は lib/hp-account/call-over.ts
   */
  callOverage: 'https://larubot.tokyo/events/call-overage',
} as const;

/** 知らせの種類とサービス（28 回目の 4 章の表）。知らない組み合わせは、受け取って控えるだけ（通知は出さない） */
export const ACTIVITY_TYPES = {
  reception: 'call',
  booking: 'call',
  needs_human: 'chat',
  form: 'chat',
  article_ready: 'seo',
  // あなた宛てのメールが、管理者の監査モードで見られた（35 回目の 6 章）。audience は見られた本人だけ。安全の知らせなので、設定では止められない
  mail_viewed: 'account',
  // 月の上限（larubot の「Web の返事 07」の 1 章：8 割に達したときと、達したときに 1 回ずつ、会社の方へ知らせる）。id は 80（8 割）か 100（達した）
  ai_limit: 'chat', // チャットの AI の返事の回数
  call_limit: 'call', // 電話の受付の件数（含む件数が上限のご契約）
  // larubot の「Web の返事 08」の 4 章（2026-12-26）
  chat_message: 'chat', // 担当者が入っている会話に、お客さまが書いた（その会話の担当者だけ。id＝会話の ID）
  visit_request: 'chat', // 来店のご希望が入った（AI が予約を決めずに、担当者へ回した。id＝来店希望の番号）
  booking_change: 'chat', // チャットで取れた予約を「変えたい」「取り消したい」と言われた（id＝来店希望の番号）
  // アプリで申し込んだ LARU CALL の、番号の用意（larubot へのお願い 028 の 1 章。会社の管理者へ 1 回ずつ。id は使わない）
  number_fee_due: 'call', // 番号の用意代のお支払いが、まだ（払うまで、番号の用意は始まらない）
  number_ready: 'call', // 受付の番号の用意ができた
  // お客さまの名簿で決めた「次に連絡する日」の朝（larubot の「Web の返事 22」の 1 章の 5。担当の方だけ。id＝その日 YYYY-MM-DD）
  follow_day: 'chat',
} as const;
/** 上限の知らせの id。ほかの値は、知らない種類として控えるだけ（文を決められないものを、端末に出さない） */
const LIMIT_IDS = new Set(['80', '100']);
const isLimit = (t: string) => t === 'ai_limit' || t === 'call_limit';
export type ActivityType = keyof typeof ACTIVITY_TYPES;
export type ActivityService = (typeof ACTIVITY_TYPES)[ActivityType];

type Base = { jti: string; iat: number; toe: number };
export type LaruSecurityEvent =
  | (Base & { kind: 'company-deleted'; cid: string })
  | (Base & { kind: 'membership-changed'; cid: string; sub: string; perm: CompanyPerm | null })
  | (Base & { kind: 'user-deleted'; sub: string })
  /** audience：見られる人の sub（小文字）。全員なら 'all'。名前・番号・用件は入っていない */
  | (Base & { kind: 'activity'; cid: string; service: ActivityService; type: ActivityType; id: string; audience: 'all' | string[] })
  /** slug：変わった記事。null は「その会社の記事のどれか（一覧ごと）」 */
  | (Base & { kind: 'content-changed'; cid: string; service: 'seo'; slug: string | null })
  /** start・end は日本時間の日付（YYYY-MM-DD） */
  | (Base & { kind: 'call-overage'; cid: string; start: string; end: string; included: number; used: number; over: number })
  | (Base & { kind: 'unknown'; type: string }); // 知らない種類：受け取って控えるだけ（larubot が後から足しても、送り直しを繰り返させない）

// RFC 8935 の答えの err（400 のとき）
export type SecurityEventError = 'invalid_request' | 'invalid_key' | 'invalid_issuer' | 'invalid_audience';
export function securityEventErrorCode(message: string): SecurityEventError {
  if (message === 'set_issuer_invalid') return 'invalid_issuer';
  if (message === 'set_audience_invalid') return 'invalid_audience';
  if (/^jwt_(alg_not_allowed|kid_missing|kid_unknown|key_not_allowed|signature_invalid)$|^jwks_unavailable$/.test(message)) return 'invalid_key';
  return 'invalid_request';
}

const CID_RE = /^[A-Za-z0-9_:.-]{1,200}$/;
/** 知らせの 1 件の ID（受付の番号・会話の ID・記事の ID・予約の番号・フォームの受付番号）。アプリの routes.ts と同じ形 */
const ACTIVITY_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
/** 記事の slug（lib/laruseo-articles.ts の isValidSlug と同じ形。ここへ持ち込むと、記事の整形の部品まで読み込むので、形だけ写す） */
const SLUG_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** 日付（YYYY-MM-DD はそのまま。時刻つきは日本時間の日付に） */
function jstDay(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : null;
  const t = /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:?\d{2})$/.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t + 9 * 3600_000).toISOString().slice(0, 10) : null;
}

export function createSecurityEventVerifier(config: {
  issuer: string;
  audience: string;
  keys: LarubotSignatureVerifier;
  now?: () => number;
}) {
  const now = config.now ?? Date.now;
  return async function verifySecurityEvent(token: string): Promise<LaruSecurityEvent> {
    const { header, payload } = await config.keys(token);
    if (String(header.typ ?? '').toLowerCase().replace(/^application\//, '') !== 'secevent+jwt') throw new Error('set_type_invalid');
    if (payload.iss !== config.issuer) throw new Error('set_issuer_invalid');
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(config.audience)) throw new Error('set_audience_invalid');
    const t = Math.floor(now() / 1000);
    if (typeof payload.iat !== 'number' || payload.iat - SKEW_SECONDS > t) throw new Error('set_iat_invalid');
    if (typeof payload.jti !== 'string' || payload.jti.length < 1 || payload.jti.length > 200) throw new Error('set_jti_invalid');
    if (typeof payload.toe !== 'number' || !Number.isFinite(payload.toe) || payload.toe - SKEW_SECONDS > t) throw new Error('set_toe_invalid');
    const events = payload.events;
    if (!events || typeof events !== 'object' || Array.isArray(events)) throw new Error('set_events_invalid');
    const keys = Object.keys(events);
    if (keys.length !== 1) throw new Error('set_events_invalid');
    const type = keys[0];
    const e = (events as Record<string, unknown>)[type];
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error('set_events_invalid');
    const body = e as Record<string, unknown>;
    const base: Base = { jti: payload.jti, iat: payload.iat, toe: payload.toe };
    const cid = () => {
      if (typeof body.cid !== 'string' || !CID_RE.test(body.cid)) throw new Error('set_cid_invalid');
      return body.cid;
    };
    const sub = () => {
      if (!isUuid(body.sub)) throw new Error('set_sub_invalid');
      return body.sub.toLowerCase();
    };
    switch (type) {
      case LARU_EVENT.companyDeleted:
        return { ...base, kind: 'company-deleted', cid: cid() };
      case LARU_EVENT.membershipChanged: {
        const perm = body.perm ?? null;
        if (perm !== null && !COMPANY_PERMS.includes(perm as CompanyPerm)) throw new Error('set_perm_invalid');
        return { ...base, kind: 'membership-changed', cid: cid(), sub: sub(), perm: perm as CompanyPerm | null };
      }
      case LARU_EVENT.userDeleted:
        return { ...base, kind: 'user-deleted', sub: sub() };
      case LARU_EVENT.activity: {
        const t = String(body.type ?? '');
        const service = String(body.service ?? '');
        // 知らない種類（あとから足された種類）：受け取って控えるだけ。larubot に送り直しを繰り返させない
        if (!Object.hasOwn(ACTIVITY_TYPES, t) || ACTIVITY_TYPES[t as ActivityType] !== service) return { ...base, kind: 'unknown', type: `${type}#${t.slice(0, 40)}` };
        if (typeof body.id !== 'string' && typeof body.id !== 'number') throw new Error('set_activity_id_invalid');
        const id = String(body.id);
        if (!ACTIVITY_ID_RE.test(id)) throw new Error('set_activity_id_invalid');
        if (isLimit(t) && !LIMIT_IDS.has(id)) return { ...base, kind: 'unknown', type: `${type}#${t}` };
        let audience: 'all' | string[];
        if (body.audience === 'all') audience = 'all';
        else if (Array.isArray(body.audience) && body.audience.length <= 1000 && body.audience.every((x) => isUuid(x))) audience = [...new Set((body.audience as string[]).map((x) => x.toLowerCase()))];
        else throw new Error('set_audience_list_invalid');
        return { ...base, kind: 'activity', cid: cid(), service: service as ActivityService, type: t as ActivityType, id, audience };
      }
      case LARU_EVENT.contentChanged: {
        const service = String(body.service ?? '');
        // 知らないサービス（あとから足された分）：受け取って控えるだけ
        if (service !== 'seo') return { ...base, kind: 'unknown', type: `${type}#${service.slice(0, 40)}` };
        const raw = body.slug ?? null;
        if (raw !== null && (typeof raw !== 'string' || !SLUG_RE.test(raw))) throw new Error('set_slug_invalid');
        return { ...base, kind: 'content-changed', cid: cid(), service: 'seo', slug: raw };
      }
      case LARU_EVENT.callOverage: {
        const p = (body.period && typeof body.period === 'object' ? body.period : {}) as Record<string, unknown>, start = jstDay(p.start), end = jstDay(p.end);
        const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null), included = count(body.included), used = count(body.used), over = count(body.over);
        if (!start || !end || end < start) throw new Error('set_period_invalid');
        // over は「使った件数 − 入っている件数」。合わない数は、請求に使わない
        if (included === null || used === null || over === null || over !== Math.max(0, used - included)) throw new Error('set_count_invalid');
        return { ...base, kind: 'call-overage', cid: cid(), start, end, included, used, over };
      }
      default:
        return { ...base, kind: 'unknown', type: type.slice(0, 200) };
    }
  };
}

// SQL の laruhp_security_event に渡す形。会社で起きたこと（activity）は、同じ知らせを 2 回出さないための控えだけ
// （SQL は種類を 4 つしか知らないので「知らない種類」として控える。中身は種類だけで、会社・人・ID は残さない）
export function securityEventRpcArgs(e: LaruSecurityEvent) {
  if (e.kind === 'activity') {
    return { p_jti: e.jti, p_kind: 'unknown', p_toe: new Date(e.toe * 1000).toISOString(), p_cid: null, p_sub: null, p_perm: null, p_payload: { type: `${LARU_EVENT.activity}#${e.type}` } };
  }
  // 中身が変わった：同じ知らせを 2 回数えないための控えだけ（会社・記事は残さない）
  if (e.kind === 'content-changed') {
    return { p_jti: e.jti, p_kind: 'unknown', p_toe: new Date(e.toe * 1000).toISOString(), p_cid: null, p_sub: null, p_perm: null, p_payload: { type: `${LARU_EVENT.contentChanged}#${e.service}` } };
  }
  // こえた分：控えには種類だけ（同じ期間を 2 回請求しないのは、会社の控えと Stripe の行の印で守る）
  if (e.kind === 'call-overage') {
    return { p_jti: e.jti, p_kind: 'unknown', p_toe: new Date(e.toe * 1000).toISOString(), p_cid: null, p_sub: null, p_perm: null, p_payload: { type: LARU_EVENT.callOverage } };
  }
  return {
    p_jti: e.jti,
    p_kind: e.kind,
    p_toe: new Date(e.toe * 1000).toISOString(),
    p_cid: 'cid' in e ? e.cid : null,
    p_sub: 'sub' in e ? e.sub : null,
    p_perm: e.kind === 'membership-changed' ? e.perm : null,
    p_payload: e.kind === 'unknown' ? { type: e.type } : {},
  };
}
