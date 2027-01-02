/*
  日本語の見出しと短い文を、文節の切れ目でだけ折り返す（2026-12-28）。

  日本語は、どの文字の間でも改行できる。そのままだと、スマホの幅で「指名につながる入／口へ。」のように、言葉の途中で折れる。
  Chrome は word-break:auto-phrase（文節で折り返す）を持っているが、iPhone の Safari には、まだ無い（2026-12 の時点で 27.3 まで）。
  お客さまのサイトを見る人の多くは iPhone なので、サーバーで切れ目を見つけて、そこに幅の無い空白（U+200B）を入れ、
  その要素だけ word-break:keep-all（それ以外では折らない）にする。どのブラウザでも同じ所で折れる。
  （<wbr> だと、文字の並びがそこで分かれて、iPhone の読み上げが、見出しを切れ切れに読むことがある。BudouX の既定も U+200B）

  ・切れ目は、BudouX の日本語のモデル（lib/phrase-model.ts）と、ICU の単語の区切り（Intl.Segmenter）の両方で決める
    （モデルだけだと「家族みんなが笑／顔に」のように、まれに言葉の中を切る）
  ・公開した HTML（published_html）は書き換えない。配信のときに入れる＝前に公開したサイトにも、公開し直さずに効く
  ・訳したページには入れない（翻訳は、文を丸ごと探して置き換える。lib/translate-site.ts）
  Web では、サーバーでだけ使う（表が 20KB あるので、ブラウザへ送らない）。アプリは、プレビューを端末の中で組むので、アプリにも入れてある（dev/laru-app の mobile/src/main.ts）。
*/
import { PHRASE_MODEL } from './phrase-model';

const M = Object.fromEntries(Object.entries(PHRASE_MODEL).map(([k, v]) => [k, new Map(Object.entries(v))])) as Record<string, Map<string, number>>;
const TOTAL = Object.values(M).reduce((a, g) => { for (const n of g.values()) a += n; return a; }, 0);
const at = (g: string, k: string) => M[g]?.get(k) ?? 0;
/** 単語の区切り。古い Android System WebView（86 まで）には無い：そのときは切れ目を入れず、ふつうに折り返す（アプリの中のプレビュー） */
const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
const JA = /[\u3040-\u30ff\u4e00-\u9fff々〆ー]/;
/** 文字の種類（長い文節を、もう少し細かく折ってよい場所を探すため） */
const kind = (c: string) => (/[\u30a0-\u30ffー]/.test(c) ? 'k' : /[\u4e00-\u9fff々]/.test(c) ? 'h' : /[\u3040-\u309f]/.test(c) ? 'r' : /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ]/.test(c) ? 'a' : 'x');
/** カタカナだけ・漢字だけの単語 */
const SAME = [/^[\u30a0-\u30ff]+$/, /^[\u4e00-\u9fff々]+$/];
/** これより長い文節（「ホームページ作成サービスの」）は、中の単語の区切りでも折ってよい（スマホの大きな見出しは、1 行に 8〜9 文字） */
const LONG = 8;
/**
 * 長い文節の中で、折ってよい単語の区切りか。a・b：前と後ろの単語。run：同じ種類の文字（カタカナ・漢字）が、ここまで続いた長さ。
 * ICU は「オー｜ガ｜ニック｜コットン」「外壁｜塗装｜専門｜店」のように細かく切るので、続きを足して、「オーガニック／コットン」「外壁塗装／専門店」にする。
 * ひらがなの前・数字のすぐ後（「50｜年」）では折らない
 */
function between(a: string, b: string, run: number): boolean {
  if (/[・／＋+&＆×]$/.test(a)) return true;
  const x = kind(a.slice(-1)), y = kind(b[0]);
  if (x === 'x' || y === 'x' || y === 'r' || /[0-9０-９]$/.test(a)) return false;
  if (x === 'k' && y === 'k') return run > 2 && b.length > 2 && run + b.length > 6;
  if (x === 'h' && y === 'h') return run > 3 && b.length > 1;
  return (a.length > 1 || x !== 'h') && b.length > 1 && (x !== 'r' || a.length > 1);
}
/** 行の頭に来てはいけない文字・行の終わりに来てはいけない文字 */
const NO_HEAD = /[、。，．・：；？！?!）］｝」』】〉》”’…ー―〜～ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ々%％)\]}|｜]/, NO_TAIL = /[（［｛「『【〈《“‘([{¥￥#＃@＠]/;

/** 折り返してよい場所の印（幅の無い空白） */
export const ZWSP = '\u200b';
/** 印を入れた文に付ける見た目（印の所でだけ折る。1 行に入らない長い言葉は、どこでも折る） */
export const PHRASE = { wordBreak: 'keep-all', overflowWrap: 'anywhere' } as const;
/** 折り返してよい場所（文字の番号）。日本語が無い文は、空 */
export function phraseCuts(text: string): number[] {
  if (!words || !JA.test(text)) return [];
  // inside：言葉の中の場所 → その言葉の頭。edges：単語の区切り → 長い文節の中なら折ってよいか
  const c = Array.from(text), n = c.length, inside = new Map<number, number>(), edges = new Map<number, boolean>();
  let p = 0, before = '', run = 0;
  for (const { segment: w } of words.segment(text)) {
    const len = Array.from(w).length; if (before) edges.set(p, between(before, w, run));
    for (let i = 1; i < len; i++) inside.set(p + i, p);
    p += len; const same = SAME.find((r) => r.test(w)); run = same ? (same.test(before) ? run : 0) + len : 0; before = w;
  }
  const ok = (i: number) => i > 0 && i < n && !NO_HEAD.test(c[i]) && !NO_TAIL.test(c[i - 1]) && !/[\s\u200b]/.test(c[i]) && !/[\s\u200b]/.test(c[i - 1]);
  const cuts = new Set<number>();
  for (let i = 1; i < n; i++) {
    let s = -TOTAL;
    if (i > 2) s += 2 * (at('UW1', c[i - 3]) + at('TW1', c[i - 3] + c[i - 2] + c[i - 1]));
    if (i > 1) s += 2 * (at('UW2', c[i - 2]) + at('BW1', c[i - 2] + c[i - 1]) + at('TW2', c[i - 2] + c[i - 1] + c[i]));
    s += 2 * (at('UW3', c[i - 1]) + at('UW4', c[i]) + at('BW2', c[i - 1] + c[i]));
    if (i + 1 < n) s += 2 * (at('UW5', c[i + 1]) + at('BW3', c[i] + c[i + 1]) + at('TW3', c[i - 1] + c[i] + c[i + 1]));
    if (i + 2 < n) s += 2 * (at('UW6', c[i + 2]) + at('TW4', c[i] + c[i + 1] + c[i + 2]));
    // 言葉の中を切る答え（「家族みんなが笑／顔に」）は、その言葉の頭へずらす。「｜」で区切った題は、その後ろで折る
    const j = inside.get(i) ?? i;
    if (s > 0 && ok(j)) cuts.add(j); else if (ok(i) && /[|｜]/.test(c[i - 1])) cuts.add(i);
  }
  const spaces = c.flatMap((x, i) => (/\s/.test(x) ? [i + 1] : [])), all = new Set(cuts), bounds = [...new Set([0, ...cuts, ...spaces, n])].sort((x, y) => x - y);
  for (let k = 1; k < bounds.length; k++) {
    const a = bounds[k - 1], b = bounds[k]; if (b - a <= LONG) continue;
    for (const [e, fine] of edges) if (fine && e > a + 1 && e < b - 1 && ok(e)) all.add(e);
  }
  return [...all].sort((x, y) => x - y);
}

/** 数字と、すぐ後ろの言葉（「6 箱」「1 個」「90 円」）のあいだの空白では、折らない（折らない空白 U+00A0 に替える） */
const tied = (c: readonly string[], i: number): boolean => c[i] === ' ' && /[0-9０-９]/.test(c[i - 1] ?? '') && JA.test(c[i + 1] ?? '');

/** 文に、折り返してよい場所の印を入れる。React で組む見出しに使う（style={PHRASE} と一緒に） */
export function phrased(text: string): string {
  const cuts = new Set(phraseCuts(text)), c = Array.from(text);
  return c.map((x, i) => (cuts.has(i) ? ZWSP : '') + (tied(c, i) ? '\u00a0' : x)).join('');
}

/* ── 公開ページの HTML ── */
const HEAD = /^h[1-4]$/;
/** これまで word-break:auto-phrase（Chrome だけ）にしていた、短い文（lib/html-export.ts の「和文の折り返し」と同じ並び） */
const SHORT = /(?:^|\s)(?:lhp-hero-sub|lhp-section-sub|lhp-section-title|lhp-news-title|lhp-slide-text|lhp-slide-title|lhp-price-name|lhp-price-desc|lhp-form-hint|aff-cell|aff-name)(?:\s|$)/, BOX = /(?:^|\s)(?:lhp-card|lhp-col|lhp-step|lhp-cta)(?:\s|$)/;
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/, RAW = /^(?:script|style|textarea|template|svg|math|select|noscript|title|rt|button)$/;
/** 文の途中に入る札（ここをまたいでも、1 つの文として切れ目を探す） */
const INLINE = /^(?:a|b|strong|em|i|u|s|span|small|mark|sub|sup|ruby|font|time|code|label|abbr|del|ins)$/;
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi;
const NAMED: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': '\u00a0' };

/** 1 つの文（途中に札をはさんでもよい）の、文字の所にだけ印を入れる */
function cutParts(parts: Array<{ text: boolean; raw: string }>): boolean {
  // 文字の並び（実体参照は 1 文字に数える）と、もとの場所
  const chars: Array<{ c: string; part: number; raw: string }> = [];
  parts.forEach((q, part) => {
    if (!q.text) return;
    let last = 0;
    const push = (s: string) => { for (const ch of s) chars.push({ c: ch, part, raw: ch }); };
    for (const m of q.raw.matchAll(ENTITY)) { push(q.raw.slice(last, m.index)); const one = NAMED[m[0].toLowerCase()] ?? '\u25a1'; chars.push({ c: one, part, raw: m[0] }); last = m.index + m[0].length; }
    push(q.raw.slice(last));
  });
  const line = chars.map((x) => x.c), cuts = new Set(phraseCuts(line.join('')));
  if (!cuts.size && !line.some((_, i) => tied(line, i))) return false;
  const out = parts.map((q) => (q.text ? '' : q.raw));
  chars.forEach((x, i) => { out[x.part] += (cuts.has(i) ? ZWSP : '') + (tied(line, i) ? '&nbsp;' : x.raw); });
  parts.forEach((q, i) => { q.raw = out[i]; });
  return true;
}

export const PHRASE_CSS = '<style data-lhp-phrase>[data-ph]{word-break:keep-all!important;overflow-wrap:anywhere}</style>';

/** 公開ページの HTML の、見出しと短い文に、折り返してよい場所を入れる。ほかの所（本文・スクリプト・フォーム）には触らない */
export function phraseHtml(html: string): string {
  if (!html || html.includes('data-lhp-phrase')) return html;
  const out: string[] = [], stack: Array<{ tag: string; box: boolean }> = [];
  let target: { tag: string; depth: number; open: number } | null = null, run: Array<{ text: boolean; raw: string }> = [], hit = false, any = false;
  const flush = () => { if (run.some((r) => r.text) && cutParts(run)) hit = true; for (const r of run) out.push(r.raw); run = []; };
  const put = (raw: string, text: boolean) => { if (!raw) return; if (target) run.push({ text, raw }); else out.push(raw); };
  let last = 0; TAG.lastIndex = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    put(html.slice(last, m.index), true); last = TAG.lastIndex;
    const tag = (m[2] ?? '').toLowerCase(), closing = m[1] === '/';
    if (!tag) { put(m[0], false); continue; }
    if (!closing && RAW.test(tag) && !/\/\s*$/.test(m[3])) {
      // 中身に触らない札：終わりまで飛ばす
      const end = html.toLowerCase().indexOf(`</${tag}`, last), stop = end < 0 ? html.length : html.indexOf('>', end) + 1 || html.length;
      put(m[0] + html.slice(last, stop), false); last = stop; TAG.lastIndex = stop; continue;
    }
    if (closing) {
      const i = stack.map((s) => s.tag).lastIndexOf(tag);
      if (i >= 0) stack.length = i;
      if (target && stack.length <= target.depth) {
        flush(); if (hit) { out[target.open] = out[target.open].replace(/^<([\w-]+)/, '<$1 data-ph'); any = true; }
        target = null; hit = false; out.push(m[0]); continue;
      }
      if (target && !INLINE.test(tag)) flush();
      put(m[0], false); continue;
    }
    const cls = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(m[3]), names = cls ? cls[1] ?? cls[2] ?? '' : '';
    if (!target && (HEAD.test(tag) || SHORT.test(names) || (tag === 'p' && stack.some((s) => s.box)))) {
      target = { tag, depth: stack.length, open: out.length }; hit = false; out.push(m[0]); stack.push({ tag, box: false }); continue;
    }
    if (target && !INLINE.test(tag)) flush();
    put(m[0], false);
    if (!VOID.test(tag) && !/\/\s*$/.test(m[3])) stack.push({ tag, box: BOX.test(names) });
  }
  if (target) flush();
  out.push(html.slice(last));
  if (!any) return html;
  const body = out.join('');
  return /<\/head>/i.test(body) ? body.replace(/<\/head>/i, () => `${PHRASE_CSS}</head>`) : PHRASE_CSS + body;
}
