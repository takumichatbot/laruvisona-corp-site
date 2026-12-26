// どの機能が、いまのサーバーの設定（環境変数）で動く形になっているか。2026-12-22
// 見るのは「あるか・足りる長さか」だけ。値・長さ・一部の文字は、答えにもログにも出さない（app/api/cron/config-check）
import { appPushAvailability } from './app-push-senders';
import { probeSecret } from './domain-probe-proof';
import { accountModeOrInvalid } from './hp-account/mode';
import { newsletterSecret } from './newsletter-tracking';
import { renderTarget } from './render-domains';
import { serverKey } from './server-key';

type Env = Record<string, string | undefined>;
export function featureConfig(env: Env = process.env): Record<string, boolean> {
  const all = (...names: string[]) => names.every((n) => !!env[n]);
  const any = (...names: string[]) => names.some((n) => !!env[n]);
  const connect = all('STRIPE_SECRET_KEY', 'STRIPE_CONNECT_WEBHOOK_SECRET');
  const push = appPushAvailability(env);
  return {
    mail: all('RESEND_API_KEY'),
    newsletter: all('RESEND_API_KEY') && newsletterSecret(env).length >= 32,
    companyMail: any('INQUIRY_EMAIL', 'ADMIN_EMAIL'),
    members: !!(env.MEMBER_JWT_SECRET || env.JWT_SECRET || serverKey('members', [], env)),
    analytics: !!serverKey('analytics', [env.ANALYTICS_SIGNING_SECRET, env.SUPABASE_SERVICE_ROLE_KEY], env),
    aiClaude: all('ANTHROPIC_API_KEY'),
    aiGemini: any('GEMINI_API_KEY', 'GOOGLE_AI_API_KEY'),
    photosUnsplash: all('UNSPLASH_ACCESS_KEY'),
    googleReviews: all('GOOGLE_PLACES_API_KEY'),
    googleSearchConsole: all('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'),
    pageSpeedKey: any('PAGESPEED_API_KEY', 'GOOGLE_PLACES_API_KEY'),   // lib/pagespeed.ts の speedKey
    domains: all('RENDER_API_KEY', 'RENDER_SERVICE_ID'),
    domainTarget: !!renderTarget(env),
    domainProbe: !!probeSecret(),
    // 写真の置き場所：S3 にするか、LARU アカウントの形で Supabase Storage を使うと書いてあるか（lib/storage.ts の storageFrom と同じ条件）
    storage: env.LARUHP_STORAGE === 's3' ? all('LARUHP_S3_BUCKET', 'LARUHP_S3_ACCESS_KEY_ID', 'LARUHP_S3_SECRET_ACCESS_KEY')
      : (accountModeOrInvalid(env as NodeJS.ProcessEnv) === 'supabase' || (env.LARUHP_STORAGE ?? '').trim() === 'supabase') && all('NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'),
    stripe: all('STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'),
    stripeConnect: connect,
    shopPayments: connect && env.HP_SHOP_PAYMENTS_ENABLED === '1',
    bookingPrepay: connect && env.HP_BOOKING_PREPAY_ENABLED === '1',
    plansHp: all('STRIPE_LITE_PRICE_ID', 'STRIPE_PRICE_ID', 'STRIPE_BUNDLE_BOT_PRICE_ID', 'STRIPE_BUNDLE_FULL_PRICE_ID', 'STRIPE_AGENCY_PRICE_ID'),
    firstMonthCoupon: all('STRIPE_FIRST_MONTH_COUPON_ID'),
    webPush: all('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'),
    appPushIos: push.ios,
    appPushAndroid: push.android,
    larubotLink: all('LARUBOT_ISSUER', 'LARU_HP_PRIVATE_JWKS'),
    seoTargets: all('LARU_HP_API_SECRET'),
    appStoreId: all('APPLE_APP_APPLE_ID'),
    storeSandbox: all('LARUHP_STORE_SANDBOX_CIDS'),
    // 運営のアドレスが決まっているか（「+」付きの別名のアカウントは、TestFlight の試しの購入をそのまま写す。lib/adminAuth.ts の isAdminAlias）
    ownerTest: any('ADMIN_EMAIL', 'NEXT_PUBLIC_ADMIN_EMAIL'),
  };
}
