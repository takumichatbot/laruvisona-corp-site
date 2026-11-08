import { createHash } from 'node:crypto';
import { SERVER_OWNED_SETTING_KEYS } from './laru-entitlement';

/**
 * サイトの「中身の版」（2026-11-08）。
 *
 * 編集画面（Web・アプリ）が、読んだ版を覚えて保存・公開のときに送り返す。
 * サーバーは、いま保存されている版と比べて、違えば書かずに 409 を返す。
 * これで「A が開いたあとに B が保存した内容を、A の保存で黙って消す」「A が確かめていない B の内容を、A の公開で出す」を防ぐ。
 *
 * updated_at ではなく中身から作るのは、
 *   ・公開（published_html の書き込み）や、連携の控え（サーバー所有の設定）の更新でも updated_at が進み、
 *     中身が同じなのに食い違いと判定してしまうため
 *   ・保存の応答を受け取れずに同じ内容を送り直したとき、「もう保存済み」と分かるようにするため
 * 書き込み自体は、読んだ行の updated_at を条件にした 1 回の UPDATE で行う（比べてから書くまでの間の割り込みも検出する）。
 */
// 中身（公開の見た目・編集内容）に関わらない設定は除く：連携の控え（サーバー所有）と、共有プレビューの鍵
const SERVER_OWNED = new Set<string>([...SERVER_OWNED_SETTING_KEYS, 'previewToken']);

/** キーの順番に左右されない JSON（jsonb は保存時にキーを並べ替えるため） */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export type VersionedSite = { name?: unknown; blocks_json?: unknown; seo_json?: unknown; settings_json?: unknown };

/** 公開の見た目と編集内容に関わるもの（名前・ブロック・検索設定・設定（サーバー所有の連携情報を除く））から作る */
export function siteContentVersion(site: VersionedSite): string {
  const settings = (site.settings_json && typeof site.settings_json === 'object' ? site.settings_json : {}) as Record<string, unknown>;
  const ownSettings = Object.fromEntries(Object.entries(settings).filter(([k]) => !SERVER_OWNED.has(k)));
  const material = canonicalJson({ name: site.name ?? null, blocks_json: site.blocks_json ?? null, seo_json: site.seo_json ?? null, settings_json: ownSettings });
  return createHash('sha256').update(material).digest('hex').slice(0, 32);
}

/** 送られてきた期待する版。無ければ undefined（以前の画面：従来どおり後勝ち） */
export function readExpectedVersion(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : undefined;
}

export const VERSION_CONFLICT_MESSAGE = '別の画面や端末で、このサイトが更新されています。この画面の変更は消していません。最新の内容を読み込んで確かめてから、もう一度保存してください';
