/*
  フォームの受付：LARUbot の Web フォームから届いた問い合わせを、すぐ見つけられる所に出すための読み取り。2026-12-23
  （オーナーの試用：届いているのに、「メニュー → Web フォーム → フォームを選ぶ」の先にしか無く、見つけられなかった）

  読み方は 2 つ：
  ・larubot に一覧の口（GET …/chat/form_receipts。larubot へのお願い 019）があれば、それを使う（src/laru-data.ts。未対応の数・しぼり込み・続きがある）
  ・口が無い間は、larubot の画面の記述から読む：フォームの一覧（bot.crm.forms）→ それぞれのフォーム（bot.crm.form）の「受付」の一覧。
    対応したかどうかは届かないので、この端末でまだ見ていない受付を「新着」と数える（端末に残すのは受付の番号だけ。名前や中身は残さない）
*/
import type { DataResult } from './laru-data';
import type { Ref, Row, Scope, Screen } from './laru-screens';

/** フォームの一覧の画面（larubot のメニューに、これがある会社だけに出す） */
export const FORMS_SCREEN = 'bot.crm.forms';
const FORM_SCREEN = 'bot.crm.form';
/** フォームの画面の中の、受付の一覧の名前 */
const RECEIPTS_LIST = 'receipts';
/** 受付まで読むフォームの数（larubot を呼びすぎない。これより多い分は「フォームを作る・直す」から見てもらう） */
export const FORMS_MAX = 5;
/** 端末に控える受付の番号の数 */
const SEEN_MAX = 300;

type ScreenRef = Extract<Ref, { kind: 'screen' }>;
/** フォーム 1 つと、その受付（新しい順）。read：受付まで読めたか */
export type FormShelf = { id: string; title: string; ref: ScreenRef; rows: Row[]; read: boolean };
/** rest：受付まで読まなかったフォームの数（forms が空で rest があるときは、一覧の形を読めなかった） */
export type FormBook = { sample: boolean; forms: FormShelf[]; rest: number };
type Reader = { screen(scope: Scope, name: string, params: Record<string, string>): Promise<DataResult<Screen>> };

export async function readFormBook(client: Reader, cid: string, max = FORMS_MAX): Promise<DataResult<FormBook>> {
  const top = await client.screen(cid, FORMS_SCREEN, {});
  if (!top.ok) return top;
  const rows = listsOf(top.value).flatMap((b) => b.items);
  const all = rows.flatMap((r) => {
    const ref = r.open?.kind === 'screen' && r.open.screen === FORM_SCREEN ? r.open : null;
    return ref ? [{ id: ref.params.id ?? r.id, title: r.title, ref }] : [];
  });
  // 行はあるのに、フォームの画面への行き先が読めない（larubot の形が変わったとき）：「まだ無い」とは言わず、フォームの一覧から見てもらう
  if (!all.length && rows.length) return { ok: true, value: { sample: top.value.sample, forms: [], rest: rows.length } };
  const forms = all.slice(0, max);
  const got = await Promise.all(forms.map((f) => client.screen(cid, FORM_SCREEN, f.ref.params)));
  // ログインが終わっていた・1 つも読めなかった：その失敗を返す（一部だけなら、読めた分を出す）
  const bad = got.find((r) => !r.ok && r.relogin) ?? (got.length && got.every((r) => !r.ok) ? got[0] : null);
  if (bad && !bad.ok) return bad;
  return { ok: true, value: {
    sample: top.value.sample || got.some((r) => r.ok && r.value.sample),
    forms: forms.map((f, i) => {
      const r = got[i];
      return { ...f, rows: r.ok ? listsOf(r.value).find((b) => b.id === RECEIPTS_LIST)?.items ?? [] : [], read: r.ok };
    }),
    rest: all.length - forms.length,
  } };
}
const listsOf = (sc: Screen) => sc.blocks.flatMap((b) => (b.type === 'list' ? [b] : []));

/* ── 新着（この端末でまだ見ていない受付） ── */
export const seenKey = (cid: string) => `forms-seen:${cid}`;
export const receiptKey = (f: FormShelf, r: Row) => `${f.id}/${r.id}`;
/** 控え（JSON の配列）を読む。控えが無い・壊れているときは null */
export function readSeen(raw: string | null): Set<string> | null {
  if (raw === null) return null;
  try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? new Set(v.filter((x): x is string => typeof x === 'string')) : null; } catch { return null; }
}
/** 見た受付を控える（いまの一覧にあるものを先に。古いものから落とす） */
export function writeSeen(book: FormBook, before: Set<string> | null): string {
  const now = book.forms.flatMap((f) => f.rows.map((r) => receiptKey(f, r)));
  return JSON.stringify([...new Set([...now, ...(before ?? [])])].slice(0, SEEN_MAX));
}
/** まだ見ていない受付の番号。はじめて（控えが無い）は、どれが新しいか分からないので 0 件。見本も数えない */
export function freshKeys(book: FormBook, seen: Set<string> | null): Set<string> {
  if (!seen || book.sample) return new Set();
  return new Set(book.forms.flatMap((f) => f.rows.map((r) => receiptKey(f, r))).filter((k) => !seen.has(k)));
}

/** 端末で組み立てる画面：フォームごとの受付の一覧（larubot の行を、ほかの画面と同じ部品で出す） */
export function bookScreen(book: FormBook, fresh: Set<string>): Screen {
  return {
    screen: 'app.form-receipts', title: 'フォームの受付', sub: null, sample: book.sample, actions: [],
    blocks: book.forms.map((f, i) => ({
      type: 'list' as const, id: `form-${i}`, title: f.title, next: null, counts: {}, filters: [], search: null, add: null, bulk: [],
      items: f.rows.map((r) => (fresh.has(receiptKey(f, r)) ? { ...r, unread: true, badge: r.badge ?? { text: '新着', tone: 'solid' as const } } : r)),
      empty: f.read ? 'まだ受付はありません。' : '読み込めませんでした。画面を下に引くと、もう一度読み込みます。',
    })),
  };
}
