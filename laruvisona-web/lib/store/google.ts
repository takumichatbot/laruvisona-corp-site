// Google Play（Play Billing の定期購入・リアルタイム デベロッパー通知）の購入を確かめる。2026-12-16
//
// - 購入の状態は、いつも Google Play Developer API（purchases.subscriptionsv2.get）から読み直す（アプリや通知の中身を信じない）
// - 読み直した時刻（ミリ秒）を eventAt にする。通知は届く順番が前後するので、いつも最新の状態を送る形にする
// - 3 日以内に確認（acknowledge）しないと Google が返金するので、権利を反映したら確認する
// - 通知（Cloud Pub/Sub の push）は、Google の署名つきの OIDC トークン（宛先と送り手のサービスアカウント）を確かめる
// - 鍵（サービスアカウントの JSON）は環境変数 GOOGLE_PLAY_SERVICE_ACCOUNT_JSON にだけ置く。値はログに出さない
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { iso, type StoreSnapshot, type StoreState } from './snapshot';
import { StoreVerificationError } from './apple';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

export type GoogleConfig = {
  packageName: string;
  /** アクセストークンを返す（試験では差し替える） */
  accessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  /** やり直す前の待ち（ミリ秒。試験では 0） */
  retryWaitMs?: number;
};

/* ── 1 回きりの商品（LARU CALL の追加の件数・消耗型）── */
export type ProductPurchase = {
  /** 0 購入済み・1 取り消し・2 保留 */
  purchaseState?: number;
  /** 0 まだ消費していない・1 消費した */
  consumptionState?: number;
  acknowledgementState?: number;
  obfuscatedExternalAccountId?: string;
  orderId?: string;
  purchaseTimeMillis?: string;
  quantity?: number;
  /** 0 はテストの購入（ライセンス テスター） */
  purchaseType?: number;
};

export async function getGoogleProductPurchase(cfg: GoogleConfig, productId: string, purchaseToken: string): Promise<ProductPurchase> {
  if (!/^[A-Za-z0-9._:-]{10,4096}$/.test(purchaseToken)) throw new StoreVerificationError('google_token_malformed');
  return (await read(cfg, `${API}/${encodeURIComponent(cfg.packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`)) as ProductPurchase;
}

/** 消費する（同じ商品をまた買えるように）。larubot に件数を足せたあとに呼ぶ */
export async function consumeGoogleProduct(cfg: GoogleConfig, productId: string, purchaseToken: string): Promise<void> {
  await call(cfg, `${API}/${encodeURIComponent(cfg.packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:consume`, { method: 'POST' });
}

export function googleConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  const raw = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  let credentials: Record<string, unknown>;
  try { credentials = JSON.parse(raw); } catch { return null; }
  const auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/androidpublisher'] });
  return {
    packageName: env.GOOGLE_PLAY_PACKAGE_NAME || 'jp.laruvisona.laru',
    accessToken: async () => {
      const t = await auth.getAccessToken();
      if (!t) throw new StoreVerificationError('google_auth_failed');
      return t;
    },
  };
}

type LineItem = {
  productId?: string;
  expiryTime?: string;
  autoRenewingPlan?: { autoRenewEnabled?: boolean };
  offerDetails?: { basePlanId?: string; offerId?: string };
  offerPhase?: { freeTrial?: unknown; introductoryPrice?: unknown; basePrice?: unknown };
};
export type SubscriptionPurchaseV2 = {
  subscriptionState?: string;
  linkedPurchaseToken?: string;
  acknowledgementState?: string;
  testPurchase?: unknown;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  lineItems?: LineItem[];
};

async function call(cfg: GoogleConfig, url: string, init: RequestInit = {}) {
  const res = await (cfg.fetchImpl ?? fetch)(url, {
    ...init,
    headers: { authorization: `Bearer ${await cfg.accessToken()}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
    cache: 'no-store',
  });
  if (res.status === 404 || res.status === 410) throw new StoreVerificationError('google_purchase_not_found');
  if (!res.ok) throw new StoreVerificationError(`google_api_${res.status}`);
  const text = await res.text();
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/** あとで通る見込みのある断り（重なり・混雑・Google 側の一時の不調）。400 などは、やり直しても変わらない */
const RETRYABLE = /^google_api_(409|429|5\d\d)$/;
const pause = (cfg: GoogleConfig) => new Promise((r) => setTimeout(r, cfg.retryWaitMs ?? 300));

/** 読むだけの呼び出し。一時の不調なら、少し待ってもう 1 回だけ読む（買った直後の 1 回の不調で、アプリに「反映に時間がかかっています」を出さない） */
async function read(cfg: GoogleConfig, url: string) {
  try {
    return await call(cfg, url);
  } catch (e) {
    if (!(e instanceof StoreVerificationError) || !RETRYABLE.test(e.code)) throw e;
    await pause(cfg);
    return call(cfg, url);
  }
}

export async function getGoogleSubscription(cfg: GoogleConfig, purchaseToken: string): Promise<SubscriptionPurchaseV2> {
  if (!/^[A-Za-z0-9._:-]{10,4096}$/.test(purchaseToken)) throw new StoreVerificationError('google_token_malformed');
  return (await read(cfg, `${API}/${encodeURIComponent(cfg.packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`)) as SubscriptionPurchaseV2;
}

export async function acknowledgeGoogleSubscription(cfg: GoogleConfig, productId: string, purchaseToken: string): Promise<void> {
  await call(cfg, `${API}/${encodeURIComponent(cfg.packageName)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

/**
 * 確認（acknowledge）を、重なっても通るように行う。
 * 同じ購入について、Google からの知らせ（RTDN）の口とアプリからの受け渡しの口が、同時に走ることがある。
 * 2026-12-26 のテスト購入：2 つが同じ秒に届き、知らせの口は 200、その 0.02 秒あとにアプリからの口が 400 を返した
 * （買えていて、会社にも反映できていたのに、アプリには「反映に時間がかかっています」と出た）。
 * どちらの口も、確認の前に「確認がまだ」と読むので、同時に送った 2 つ目の確認が Google に断られた、と読んでいる
 * （断りの中身は記録していなかった。応答の大きさは「google_api_…」の形と合う。少しずれて重なったときは、2 つ目も通った＝同じ日の 14:33）。
 * 断られたら読み直し、もう確認ずみなら、それでよしとする。確認がまだで、あとで通る見込みのある断りなら、少し待ってもう 1 回だけ試す。
 * それでも確認できないときだけ、失敗にする（アプリ・Pub/Sub が、あとでやり直す）
 */
export async function confirmGoogleSubscription(cfg: GoogleConfig, productId: string, purchaseToken: string): Promise<'acknowledged' | 'already'> {
  return finishOnce(cfg, '確認',
    () => acknowledgeGoogleSubscription(cfg, productId, purchaseToken),
    async () => (await getGoogleSubscription(cfg, purchaseToken)).acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  ).then((r) => (r === 'done' ? 'acknowledged' : 'already'));
}

/**
 * 消費（consume）を、重なっても通るように行う。アプリの受け渡しは、同じ購入で 2 回重なることがある
 * （買った直後と、アプリに戻ったときの送り直し）。2 つ目が断られても、消費ずみなら、それでよしとする
 */
export async function finishGoogleProduct(cfg: GoogleConfig, productId: string, purchaseToken: string): Promise<'consumed' | 'already'> {
  return finishOnce(cfg, '消費',
    () => consumeGoogleProduct(cfg, productId, purchaseToken),
    async () => (await getGoogleProductPurchase(cfg, productId, purchaseToken)).consumptionState === 1,
  ).then((r) => (r === 'done' ? 'consumed' : 'already'));
}

/** 1 回で済む仕事（確認・消費）を行う。断られたら、もう済んでいるかを読み直す */
async function finishOnce(cfg: GoogleConfig, what: string, act: () => Promise<void>, isDone: () => Promise<boolean>): Promise<'done' | 'already'> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await act();
      return 'done';
    } catch (e) {
      if (!(e instanceof StoreVerificationError)) throw e;
      const done = await isDone().catch(() => null);
      if (done) {
        console.info(`[store/google] ${what}は、もう済んでいました（断り：${e.code}）`);
        return 'already';
      }
      if (done === null || attempt > 0 || !RETRYABLE.test(e.code)) throw e;
      await pause(cfg);
    }
  }
}

export function googleState(sub: SubscriptionPurchaseV2, item: LineItem | undefined, at: number, revoked = false): StoreState {
  if (revoked) return 'revoked';
  const expiry = item?.expiryTime ? Date.parse(item.expiryTime) : NaN;
  const usable = Number.isFinite(expiry) && expiry > at;
  switch (sub.subscriptionState) {
    case 'SUBSCRIPTION_STATE_PENDING': return 'pending';
    case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD': return 'grace';
    case 'SUBSCRIPTION_STATE_ON_HOLD':
    case 'SUBSCRIPTION_STATE_PAUSED': return 'billing_retry';
    case 'SUBSCRIPTION_STATE_ACTIVE':
    case 'SUBSCRIPTION_STATE_CANCELED': // 解約の予約：期間の終わりまでは使える
      if (!usable) return 'expired';
      return item?.offerPhase?.freeTrial !== undefined ? 'trial' : 'active';
    default: return 'expired';
  }
}

export function googleSnapshot(sub: SubscriptionPurchaseV2, purchaseToken: string, opts: { at: number; revoked?: boolean }): StoreSnapshot {
  const item = sub.lineItems?.[0];
  if (!item?.productId) throw new StoreVerificationError('google_purchase_incomplete');
  const expiry = item.expiryTime ? Date.parse(item.expiryTime) : null;
  return {
    store: 'google',
    storeRef: purchaseToken,
    productId: item.productId,
    basePlanId: item.offerDetails?.basePlanId ?? null,
    account: sub.externalAccountIdentifiers?.obfuscatedExternalAccountId?.toLowerCase() ?? null,
    state: googleState(sub, item, opts.at, opts.revoked),
    periodEnd: iso(expiry),
    autoRenew: item.autoRenewingPlan ? item.autoRenewingPlan.autoRenewEnabled === true : null,
    environment: sub.testPurchase ? 'sandbox' : 'production',
    eventAt: new Date(opts.at).toISOString(),
    replaces: sub.linkedPurchaseToken || null,
    needsAcknowledge: sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
  };
}

/* ── リアルタイム デベロッパー通知（Cloud Pub/Sub の push） ── */

export type RtdnConfig = { audience: string; serviceAccountEmail: string; verify?: (token: string) => Promise<{ email?: string; email_verified?: boolean; aud?: unknown } | null> };

export function rtdnConfigFromEnv(env: NodeJS.ProcessEnv = process.env): RtdnConfig | null {
  if (!env.GOOGLE_PLAY_RTDN_AUDIENCE || !env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT) return null;
  return { audience: env.GOOGLE_PLAY_RTDN_AUDIENCE, serviceAccountEmail: env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT };
}

const oauth = new OAuth2Client();
export async function verifyRtdnPush(cfg: RtdnConfig, authorization: string | null): Promise<void> {
  const token = /^Bearer (.+)$/.exec(authorization || '')?.[1];
  if (!token) throw new StoreVerificationError('rtdn_unauthorized');
  let claims: { email?: string; email_verified?: boolean } | null = null;
  try {
    claims = cfg.verify
      ? await cfg.verify(token)
      : ((await oauth.verifyIdToken({ idToken: token, audience: cfg.audience })).getPayload() ?? null);
  } catch { claims = null; }
  if (!claims || claims.email !== cfg.serviceAccountEmail || claims.email_verified !== true) throw new StoreVerificationError('rtdn_unauthorized');
}

export type RtdnMessage =
  | { packageName: string; eventTimeMillis: number; purchaseToken: string; subscriptionId: string | null; notificationType: number }
  | { test: true }
  /** 返金・取り消し（productType 1 は定期購入・2 は 1 回きりの商品） */
  | { voided: true; packageName: string; eventTimeMillis: number; purchaseToken: string; productType: number };

/** Pub/Sub の push の本文から、定期購入の通知を取り出す（それ以外の通知は null） */
export function parseRtdn(body: unknown): RtdnMessage | null {
  const data = (body as { message?: { data?: unknown } })?.message?.data;
  if (typeof data !== 'string') throw new StoreVerificationError('rtdn_malformed');
  let msg: Record<string, unknown>;
  try { msg = JSON.parse(Buffer.from(data, 'base64').toString('utf8')); } catch { throw new StoreVerificationError('rtdn_malformed'); }
  if (msg.testNotification) return { test: true };
  const v = msg.voidedPurchaseNotification as { purchaseToken?: unknown; productType?: unknown } | undefined;
  if (v) {
    if (typeof v.purchaseToken !== 'string' || typeof v.productType !== 'number' || typeof msg.packageName !== 'string') throw new StoreVerificationError('rtdn_malformed');
    return { voided: true, packageName: msg.packageName, eventTimeMillis: Number(msg.eventTimeMillis) || 0, purchaseToken: v.purchaseToken, productType: v.productType };
  }
  const s = msg.subscriptionNotification as { notificationType?: unknown; purchaseToken?: unknown; subscriptionId?: unknown } | undefined;
  if (!s) return null;
  if (typeof s.purchaseToken !== 'string' || typeof s.notificationType !== 'number' || typeof msg.packageName !== 'string') throw new StoreVerificationError('rtdn_malformed');
  return {
    packageName: msg.packageName,
    eventTimeMillis: Number(msg.eventTimeMillis) || 0,
    purchaseToken: s.purchaseToken,
    subscriptionId: typeof s.subscriptionId === 'string' ? s.subscriptionId : null,
    notificationType: s.notificationType,
  };
}

/** 通知の種類：12 は SUBSCRIPTION_REVOKED（返金・取り消し。読み直すと EXPIRED になるので、こちらで revoked にする） */
export const RTDN_REVOKED = 12;
