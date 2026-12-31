import { SERVER_OWNED_SETTING_KEYS } from './laru-entitlement';

/**
 * サイトの「中身」を、比べられる 1 本の文字列にする（2026-11-08・ストアアプリ）。
 * サーバーの版（lib/site-version.ts の sha256）と、アプリ側の「この内容は自分が確かめたものか」の比較の両方で使う。
 * ブラウザでも動くように、ここでは暗号の部品を使わない。
 */
// 中身（公開の見た目・編集内容）に関わらない設定は除く：連携の控え（サーバー所有）と、共有プレビューの鍵。
// AI のサイト診断の控え（last_audit）も除く：診断しただけで「未公開の変更があります」にしない・開いている編集の画面を断らない（2026-12-27）
// LARUbot・LARU SEO の入切も除く（公開ページが配信のときに付ける。編集の途中で契約したときに、サーバーが入れることがあるため。2026-12-22）
// A/B テストの数・印・メモ（AB_KEYS）も除く：訪問者が来るたびに見た数が増えるので、入れておくと、テストの間は、開いている編集の画面の保存が
//   「ほかの画面で更新されています」で断られ続ける（2026-12-31）
// メールの一時停止・ポップアップ・訳した文も除く：保存すると公開中のサイトにすぐ出るもので、制作スタジオでは直さない
export const AB_KEYS = ['abStats', 'abWinner', 'abTestStartedAt', 'abTestAutoEndDays', 'abVariantANote', 'abVariantBNote'] as const;
export const NON_CONTENT_SETTING_KEYS: ReadonlySet<string> = new Set<string>([...SERVER_OWNED_SETTING_KEYS, ...AB_KEYS, 'newsletter_paused', 'popups', 'translations', 'previewToken', 'larubot', 'laruseo', 'larubotOwn', 'laruseoOwn', 'last_audit', 'last_audit_at']);

/** キーの順番に左右されない JSON（jsonb は保存時にキーを並べ替えるため） */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export type VersionedSite = { name?: unknown; blocks_json?: unknown; seo_json?: unknown; settings_json?: unknown };

/** 公開の見た目と編集内容に関わるもの（名前・ブロック・検索設定・設定（サーバー所有の連携情報を除く）） */
export function siteContentMaterial(site: VersionedSite): string {
  const settings = (site.settings_json && typeof site.settings_json === 'object' ? site.settings_json : {}) as Record<string, unknown>;
  const ownSettings = Object.fromEntries(Object.entries(settings).filter(([k]) => !NON_CONTENT_SETTING_KEYS.has(k)));
  return canonicalJson({ name: site.name ?? null, blocks_json: site.blocks_json ?? null, seo_json: site.seo_json ?? null, settings_json: ownSettings });
}
