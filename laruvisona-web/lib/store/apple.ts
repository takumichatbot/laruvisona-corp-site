// App Store（StoreKit 2 の取引・App Store Server Notifications V2）の購入を確かめる。2026-12-16
//
// - 署名の確かめは Apple の公式の部品（@apple/app-store-server-library の SignedDataVerifier）。根は Apple Root CA - G3
// - 本番（Production）と Sandbox（TestFlight・審査・Sandbox のテスター）の両方を受ける。審査は Sandbox で買うので、本番の窓口でも受ける
// - Xcode の StoreKit テスト（署名が App Store のものではない）は、隔離環境（LARU_STORE_ALLOW_XCODE=1 かつ本番でない）だけで受ける
// - 状態は「今」（at）で決める。時刻（eventAt）は Apple が署名した時刻（ミリ秒）で、古いものは反映しない
import crypto from 'node:crypto';
import {
  AutoRenewStatus, Environment, OfferDiscountType, OfferType, SignedDataVerifier,
  type JWSRenewalInfoDecodedPayload, type JWSTransactionDecodedPayload, type ResponseBodyV2DecodedPayload,
} from '@apple/app-store-server-library';
import { APPLE_ROOT_CA_G3_PEM } from './apple-root';
import { iso, type StoreEnvironment, type StoreSnapshot, type StoreState } from './snapshot';

export type AppleConfig = {
  bundleId: string;
  /** App Store Connect の App の ID（数字）。本番の確かめに要る */
  appAppleId: number | null;
  roots: Buffer[];
  /** 証明書の失効（OCSP）と期限を今の時刻で見る。本番は true */
  onlineChecks: boolean;
  allowXcode: boolean;
};

export class StoreVerificationError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; this.name = 'StoreVerificationError'; }
}

export function appleConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AppleConfig {
  const id = Number(env.APPLE_APP_APPLE_ID);
  return {
    bundleId: env.APPLE_BUNDLE_ID || 'jp.laruvisona.laru',
    appAppleId: Number.isInteger(id) && id > 0 ? id : null,
    roots: [Buffer.from(APPLE_ROOT_CA_G3_PEM)],
    onlineChecks: env.NODE_ENV === 'production',
    allowXcode: env.LARU_STORE_ALLOW_XCODE === '1' && env.NODE_ENV !== 'production',
  };
}

function peek(jws: string): Record<string, unknown> {
  const part = String(jws).split('.')[1];
  if (!part) throw new StoreVerificationError('jws_malformed');
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>; }
  catch { throw new StoreVerificationError('jws_malformed'); }
}

function verifierFor(cfg: AppleConfig, environment: unknown): SignedDataVerifier {
  if (environment === Environment.PRODUCTION) {
    if (!cfg.appAppleId) throw new StoreVerificationError('apple_not_configured');
    return new SignedDataVerifier(cfg.roots, cfg.onlineChecks, Environment.PRODUCTION, cfg.bundleId, cfg.appAppleId);
  }
  if (environment === Environment.SANDBOX) return new SignedDataVerifier(cfg.roots, cfg.onlineChecks, Environment.SANDBOX, cfg.bundleId);
  if (environment === Environment.XCODE && cfg.allowXcode) return new SignedDataVerifier(cfg.roots, false, Environment.XCODE, cfg.bundleId);
  throw new StoreVerificationError('apple_environment_not_allowed');
}

async function verified<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (e) {
    if (e instanceof StoreVerificationError) throw e;
    const status = (e as { status?: unknown })?.status;
    throw new StoreVerificationError(`apple_verification_failed${typeof status === 'number' ? `_${status}` : ''}`);
  }
}

/** アプリから届いた StoreKit 2 の取引（jwsRepresentation）。更新の情報（signedRenewalInfo）は、あれば一緒に確かめる */
export async function verifyAppleTransaction(cfg: AppleConfig, signedTransaction: string, signedRenewalInfo?: string | null) {
  const v = verifierFor(cfg, peek(signedTransaction).environment);
  const tx = await verified(() => v.verifyAndDecodeTransaction(signedTransaction));
  const renewal = signedRenewalInfo ? await verified(() => v.verifyAndDecodeRenewalInfo(signedRenewalInfo)) : null;
  if (renewal && renewal.originalTransactionId !== tx.originalTransactionId) throw new StoreVerificationError('apple_renewal_mismatch');
  return { tx, renewal };
}

/** App Store Server Notifications V2（signedPayload）。取引と更新の情報も同じ確かめ方で開く */
export async function verifyAppleNotification(cfg: AppleConfig, signedPayload: string) {
  const env = (peek(signedPayload).data as { environment?: unknown } | undefined)?.environment;
  const v = verifierFor(cfg, env);
  const notification: ResponseBodyV2DecodedPayload = await verified(() => v.verifyAndDecodeNotification(signedPayload));
  const data = notification.data;
  const tx = data?.signedTransactionInfo ? await verified(() => v.verifyAndDecodeTransaction(data.signedTransactionInfo!)) : null;
  const renewal = data?.signedRenewalInfo ? await verified(() => v.verifyAndDecodeRenewalInfo(data.signedRenewalInfo!)) : null;
  return { notification, tx, renewal };
}

const envOf = (e: unknown): StoreEnvironment => (e === Environment.PRODUCTION ? 'production' : e === Environment.SANDBOX ? 'sandbox' : 'xcode');

export function appleState(tx: JWSTransactionDecodedPayload, renewal: JWSRenewalInfoDecodedPayload | null, at: number): StoreState {
  if (tx.revocationDate) return 'revoked';
  if (typeof tx.expiresDate === 'number' && tx.expiresDate > at) {
    return tx.offerType === OfferType.INTRODUCTORY_OFFER && tx.offerDiscountType === OfferDiscountType.FREE_TRIAL ? 'trial' : 'active';
  }
  if (renewal?.gracePeriodExpiresDate && renewal.gracePeriodExpiresDate > at) return 'grace';
  if (renewal?.isInBillingRetryPeriod) return 'billing_retry';
  return 'expired';
}

export function appleSnapshot(
  tx: JWSTransactionDecodedPayload,
  renewal: JWSRenewalInfoDecodedPayload | null,
  opts: { at: number; eventAt?: number | null },
): StoreSnapshot {
  if (!tx.originalTransactionId || !tx.productId) throw new StoreVerificationError('apple_transaction_incomplete');
  const signed = Math.max(tx.signedDate ?? 0, renewal?.signedDate ?? 0);
  const state = appleState(tx, renewal, opts.at);
  const periodEnd = state === 'grace' ? renewal?.gracePeriodExpiresDate : tx.expiresDate;
  return {
    store: 'apple',
    storeRef: tx.originalTransactionId,
    productId: tx.productId,
    basePlanId: null,
    account: typeof tx.appAccountToken === 'string' && tx.appAccountToken ? tx.appAccountToken.toLowerCase() : null,
    state,
    periodEnd: iso(periodEnd),
    autoRenew: renewal ? renewal.autoRenewStatus === AutoRenewStatus.ON : null,
    environment: envOf(tx.environment),
    eventAt: new Date(opts.eventAt ?? (signed || opts.at)).toISOString(),
    replaces: null,
    needsAcknowledge: false,
  };
}

/** DB に置く鍵：ストアの ID そのものではなくハッシュ（larubot 側へ渡す store_ref も同じ） */
export function storeRefHash(store: 'apple' | 'google', ref: string): string {
  return crypto.createHash('sha256').update(`${store}:${ref}`).digest('hex');
}
