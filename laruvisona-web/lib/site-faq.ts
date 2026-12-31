/*
  「よくある質問」の節の、質問の出どころ：ここに書く（前から）／LARUbot の Q&A から出す（2026-12-28。larubot の「Web の返事 22」の 6 章）
  チャットと電話の AI が答えている質問と、サイトの「よくある質問」が別々だと、営業時間を変えたときに片方が古いまま残る。出どころを 1 つにできるようにした。
  ・公開した HTML には、置き場（data-lhp-faq="laru"）を入れておき、配信のときに、サーバーが質問と答えの文字まで書き込む（fillFaq）。読みに行くのは ./site-faq-read.ts
  ・出す質問が 1 つも無い・読めないときは、節ごと出さない（見出しだけの、空の節を見せない）
  ・訳したページには出さない（質問は日本語なので、言葉が混ざる）
*/
import { escapeHtml } from './safe-markup';

export type SiteQa = { q: string; a: string };
/** 節の値：source。空＝ここに書く */
export const FAQ_FROM_LARU = 'laru';
/** LARUbot の Q&A から出している節か。下に書いてあった質問は残してあるが、サイトには出ていない（「ここに書く」に戻すと、また出る） */
export const faqFromLaru = (b: { type?: string; data?: unknown }): boolean => b.type === 'faq' && (b.data as { source?: unknown } | null | undefined)?.source === FAQ_FROM_LARU;
/** どの質問を出すかを選ぶ画面（larubot）。クライアントの会社を開いているタブでは、同じ会社を開く */
export const faqPickWeb = (client: string | null = null): string => `https://larubot.tokyo/qa/site${client ? `?${new URLSearchParams({ laru_co: client })}` : ''}`;
/** アプリの画面（larubot の「ホームページに出す質問」。画面の記述の版 4 から） */
export const faqPickApp = () => ({ laru: { service: 'chat' as const, screen: 'bot.qa.site' } });
export const FAQ_SOON = '公開したページでは、ここに、LARUbot の Q&A で「サイトに出す」にした質問と答えが並びます。';
export type FaqState = { state: 'ok' | 'off' | 'down'; items: SiteQa[] };

/** 質問と答えのならび（節の中身。ここに書いた分も、LARUbot の分も、同じ形） */
export const faqRows = (items: SiteQa[]): string => items.map((x) => `
    <details class="lhp-faq-item">
      <summary class="lhp-faq-q">Q. ${escapeHtml(x.q)}</summary>
      <div class="lhp-faq-a">A. ${escapeHtml(x.a)}</div>
    </details>`).join('');
/** 公開した HTML に入れておく置き場 */
export const faqBox = (): string => `<div class="lhp-faq" data-lhp-faq="${FAQ_FROM_LARU}"><p class="lhp-empty">${escapeHtml(FAQ_SOON)}</p></div>`;
// 節の属性（動きの印・節の番号・書体の印）は、書き出しのときに足されるので、どれが付いていてもよい
const SECTION = /<section\b([^>]*\bdata-lhp-faqs\b[^>]*)>((?:(?!<\/section>)[\s\S])*?)<div class="lhp-faq" data-lhp-faq="laru">[\s\S]*?<\/div>\s*<\/section>/g;
export const hasFaqBox = (html: string): boolean => html.includes(' data-lhp-faq="laru"');
/** 置き場に、質問と答えを書き込む。1 つも無ければ、節ごと出さない */
export const fillFaq = (html: string, items: SiteQa[]): string => html.replace(SECTION, (_m, attrs: string, head: string) => (items.length ? `<section${attrs}>${head}<div class="lhp-faq" data-lhp-faq="laru" data-ready="1">${faqRows(items)}\n  </div>\n</section>` : ''));
/** 編集の画面のプレビュー：いま出ている質問を入れる。まだ無いときは、説明の文のまま */
export const previewFaq = (html: string, items: SiteQa[]): string => (items.length && hasFaqBox(html) ? fillFaq(html, items) : html);

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()).slice(0, max).join('') : '');
/** larubot の答え { title, items: [{ q, a }] }。片方が空のものは出さない。50 まで */
export function readFaq(body: unknown): SiteQa[] | null {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  return items.map((x) => { const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>; return { q: clean(o.q, 200).replace(/\n+/g, ' '), a: clean(o.a, 2000) }; }).filter((x) => x.q && x.a).slice(0, 50);
}
/** 編集の画面の案内（Web もアプリも同じ文） */
export const faqNote = (s: FaqState | null): { tone: 'info' | 'warn'; text: string } => (!s || s.state === 'down' ? { tone: 'warn', text: 'LARUbot の Q&A を、いま読めませんでした。時間をおいて、もう一度お試しください（公開中のサイトには、前に読めた分が出ています）。' }
  : s.items.length ? { tone: 'info', text: `いま、${s.items.length} 件の質問を出しています。チャットと電話の AI と同じ答えです。LARUbot で直すと、ここも 10 分ほどで替わります。` }
    : { tone: 'warn', text: 'サイトに出す質問が、まだ選ばれていません。LARUbot の Q&A で「サイトに出す」を選ぶと、ここに出ます。それまで、この節はサイトに出ません。' });
