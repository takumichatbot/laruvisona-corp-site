/*
  公開したサイトの見た目（色・書体・角の丸み）を、公開 HTML の頭から読む。2026-12-27
  記事・ショップ・予約のページと、ブラウザのタブのアイコンが使う（前は、どのサイトでも同じ白と青で、お店のページに見えなかった）。
  下書きの設定ではなく、公開した時点の値を使う（保存しただけでは変わらない。lib/published-presentation.ts と同じ考え方）。
  色は lib/site-design.ts の designCss が書いた、読める組み合わせの値（--lhp-d-…）。見た目の設定を持たない以前のサイトは、差し色だけある。
*/
import { contrast, labelOn, readableTint } from './readable';
import { safeColor } from './site-design';

export type PublicLook = { ink: string; bg: string; accent: string; onAccent: string; accentInk: string; accentPaper: string; surface: string; line: string; radius: number; fontFamily: string; fontHref: string };

const FONT = /<link\b[^>]*href="(https:\/\/fonts\.googleapis\.com\/css2\?family=([A-Za-z0-9+]{2,60}):wght@[0-9;]{3,60}&(?:amp;)?display=swap)"/i;
const FALLBACK = "-apple-system,BlinkMacSystemFont,'Hiragino Kaku Gothic ProN','Segoe UI',sans-serif";

export function publicLook(html: string | null | undefined): PublicLook {
  const text = String(html ?? '');
  const at = text.search(/<body\b/i);
  const head = at >= 0 ? text.slice(0, at) : text.slice(0, 200_000);
  // :root の分だけを見る（濃い配色のサイトは、白い札の中だけの色も、同じ名前で決めているため）
  const root = [...head.matchAll(/:root\{([^{}]*)\}/g)].map((m) => m[1]).join(';');
  const v = (name: string, fallback: string) => safeColor([...root.matchAll(new RegExp(`(?:^|;)\\s*--${name}:([^;]{1,80})`, 'g'))].at(-1)?.[1], fallback);
  const accent = v('lhp-d-accent', v('lhp-accent', '#0369a1'));
  const font = FONT.exec(head);
  const family = font ? font[2].replace(/\+/g, ' ') : '';
  return {
    ink: v('lhp-text', v('lhp-d-ink', '#1f2937')), bg: v('lhp-d-bg', '#ffffff'), accent,
    onAccent: v('lhp-d-on-accent', labelOn(accent) ?? '#ffffff'), accentInk: v('lhp-accent-ink', accent), accentPaper: readableTint(accent, '#ffffff') ?? '#1f2937',
    surface: v('lhp-d-surface', '#f7f8fa'), line: v('lhp-rule', v('lhp-d-line', '#e5e7eb')),
    radius: Math.min(32, Math.max(0, Number(/--lhp-d-r:(\d{1,2})px/.exec(root)?.[1] ?? 12))),
    fontFamily: family ? `'${family}',${FALLBACK}` : FALLBACK,
    fontHref: font ? font[1].replace('&amp;', '&') : '',
  };
}

/** 公開した HTML の無いお店（予約のページだけを出している）：設定で選んだ色から。選んでいなければ、いつもの青 */
export function settingsLook(settings: unknown): PublicLook {
  const s = (settings && typeof settings === 'object' ? settings : {}) as { bookingLook?: { accent?: unknown }; design?: { accent?: unknown } };
  const accent = safeColor(s.bookingLook?.accent ?? s.design?.accent, '#0369a1'), base = publicLook('');
  return { ...base, accent, onAccent: labelOn(accent) ?? '#ffffff', accentInk: accent, accentPaper: readableTint(accent, '#ffffff') ?? '#1f2937' };
}

/** 下書きの設定から（記事を書く画面の見本。公開の前でも、サイトの色で見えるように）。設定が無ければ空 */
export function draftLook(settings: unknown): Record<string, string> {
  const d = (settings && typeof settings === 'object' ? (settings as { design?: unknown }).design : null) as Record<string, unknown> | null;
  if (!d || typeof d !== 'object') return {};
  const c = (k: string, f: string) => safeColor(d[k], f), accent = c('accent', '#0369a1'), bg = c('bg', '#ffffff');
  return { '--pl-ink': c('ink', '#1f2937'), '--pl-bg': bg, '--pl-accent': accent, '--pl-on-accent': c('onAccent', labelOn(accent) ?? '#ffffff'), '--pl-accent-ink': readableTint(accent, bg) ?? c('ink', '#1f2937'), '--pl-surface': c('surface', '#f7f8fa'), '--pl-line': c('line', '#e5e7eb'), '--pl-r': `${Math.min(32, Math.max(0, Number(d.radius) || 12))}px` };
}

/**
 * 画面の部品が使う CSS の変数（style に入れる）。
 * paper：白い札をならべる画面（ショップ・予約）。サイトの差し色と書体を使う。文字も、白い札の上ではっきり読めるときはサイトの色で、読めない（濃い配色の）サイトでは濃い色で
 */
const PAPER_INK = '#1f2937';
export const lookVars = (l: PublicLook, paper = false): Record<string, string> => ({
  '--pl-ink': paper ? ((contrast(l.ink, '#ffffff') ?? 0) >= 9 ? l.ink : PAPER_INK) : l.ink, '--pl-bg': l.bg, '--pl-accent': l.accent, '--pl-on-accent': l.onAccent, '--pl-accent-ink': paper ? l.accentPaper : l.accentInk,
  '--pl-surface': paper ? '#f7f8fa' : l.surface, '--pl-line': paper ? '#e2e6ea' : l.line, '--pl-r': `${l.radius}px`, '--pl-font': l.fontFamily,
});
