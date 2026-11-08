import { createHash } from 'node:crypto';
import { siteContentMaterial, type VersionedSite } from './site-content';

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
export { canonicalJson, type VersionedSite } from './site-content';

/** 公開の見た目と編集内容に関わるもの（lib/site-content.ts）から作る */
export function siteContentVersion(site: VersionedSite): string {
  return createHash('sha256').update(siteContentMaterial(site)).digest('hex').slice(0, 32);
}

/** 送られてきた期待する版。無ければ undefined（以前の画面：従来どおり後勝ち） */
export function readExpectedVersion(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : undefined;
}

export const VERSION_CONFLICT_MESSAGE = '別の画面や端末で、このサイトが更新されています。この画面の変更は消していません。最新の内容を読み込んで確かめてから、もう一度保存してください';
