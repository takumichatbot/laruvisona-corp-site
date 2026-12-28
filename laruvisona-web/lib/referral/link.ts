/*
  LARU の紹介：紹介リンク（laruhp.com/r/<文字>）。2026-12-28
  laruhp.com/r/<文字> → laruvisona.jp/laruHP/r/<文字>（ここで、来たことを覚える cookie を置く。登録と申し込みは laruvisona.jp でするため）→ 案内のページ
  ・cookie は、文字と押した時刻だけを暗号にしたもの（時刻を書き替えられない）。90 日で消える。だれが押したかは、どこにも控えない
  ・リンクの先を見に来るだけの機械（X・LINE などの絵の読み取り、検索エンジン）は、数えない
*/
import { seal, unseal, type SessionKeys } from '../hp-account/web-session';
import { REF, REF_CODE } from './rules';

export const refCookieName = (secure: boolean): string => (secure ? '__Host-laru_ref' : 'laru_ref');
const PURPOSE = 'ref';
export const sealRef = (keys: SessionKeys, code: string, at: Date): string => seal(keys, JSON.stringify({ c: code, t: at.getTime() }), PURPOSE);
export type RefMark = { code: string; at: Date };
/** cookie の中身。形が違う・日がたちすぎたものは null */
export function readRef(keys: SessionKeys, value: string | null | undefined, now: Date): RefMark | null {
  try {
    const o = JSON.parse(unseal(keys, value, PURPOSE) ?? 'null') as { c?: unknown; t?: unknown } | null;
    if (!o || typeof o.c !== 'string' || !REF_CODE.test(o.c) || typeof o.t !== 'number') return null;
    const age = now.getTime() - o.t;
    return age >= -60_000 && age <= REF.days * 86_400_000 ? { code: o.c, at: new Date(o.t) } : null;
  } catch { return null; }
}
export const REF_COOKIE_AGE = REF.days * 86_400;

/** 見に来るだけの機械。LINE の中のブラウザ（Line/…）は人なので含めない。CUBOT は端末の名前 */
const MACHINE = /(?<!cu)bot\b|crawl|spider|slurp|facebookexternalhit|facebookcatalog|line-poker|preview|embedly|quora link|pinterest\/0|whatsapp|telegram|skypeuri|headless|lighthouse|pagespeed|curl\/|wget|python|java\/|okhttp|axios|node-fetch|go-http/i;
export function countable(h: { get(name: string): string | null }): boolean {
  const ua = h.get('user-agent') ?? '';
  return !!ua && !MACHINE.test(ua) && !/prefetch|preview|prerender/i.test(`${h.get('purpose') ?? ''} ${h.get('sec-purpose') ?? ''} ${h.get('x-moz') ?? ''}`);
}

/**
 * 紹介リンクの行き先（?to=）。知らない言葉は、案内のトップ。
 * laru：larubot.tokyo のページ。そこから登録した人も数えられるように、印（laru_ref）を付けて送る（larubot が 90 日だけ覚えて、会社ができたときに
 * HP へ知らせる。app/api/laru/v1/referrals。larubot への文書 035 の 6 章・「Web の返事 21」）
 */
export const REF_TO: Readonly<Record<string, { path: string; name: string; laru?: true }>> = {
  '': { path: '/', name: 'LARU HP のトップ' },
  demo: { path: '/demo', name: '触れる見本' },
  plans: { path: '/plans', name: '料金' },
  bot: { path: '/', name: 'LARUbot（AI チャット）', laru: true },
  call: { path: '/laru-call', name: 'LARU CALL（AI の電話）', laru: true },
  seo: { path: '/laru-seo', name: 'LARU SEO（記事づくり）', laru: true },
};
export const refTarget = (to: string | null | undefined, mark = ''): string => {
  const t = REF_TO[Object.hasOwn(REF_TO, to ?? '') ? to ?? '' : ''];
  return `https://${t.laru ? 'larubot.tokyo' : 'laruhp.com'}${t.path}?utm_source=partner&utm_medium=referral${t.laru && mark ? `&laru_ref=${encodeURIComponent(mark)}` : ''}`;
};
