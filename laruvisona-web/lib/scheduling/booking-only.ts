/*
  「ホームページは公開せずに、予約のページだけを出している」の印（sites.settings_json.bookingOnly）の読み方。画面でもサーバーでも使う。
  付ける・外すのはサーバーだけ（./booking-page.ts。lib/laru-entitlement.ts の SERVER_OWNED_SETTING_KEYS）。2026-12-28
*/
export const isBookingOnly = (settings: unknown): boolean => !!settings && typeof settings === 'object' && (settings as { bookingOnly?: unknown }).bookingOnly === true;
/** 予約を受けてよいサイトか（公開しているか、予約のページだけを出しているか）。only は settings_json->>bookingOnly */
export const takesBookings = (s: { published?: boolean | null; only?: string | null; settings_json?: unknown } | null | undefined): boolean => !!s && (s.published === true || s.only === 'true' || isBookingOnly(s.settings_json));
