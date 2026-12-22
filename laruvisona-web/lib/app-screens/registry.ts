/*
  アプリの画面の記述：画面と操作の登録（2026-12-17）。
  機能ごとの部品（lib/app-screens/hp/*.ts）が、画面（screens）と操作（ops）を持つ。口（app/api/app/…）は、名前で引いて動かすだけ。
*/
import type { HpContext } from '@/lib/hp-account/context';
import type { ApiResult, InternalApi } from './internal-api';
import { AppFail, type Done, type Method, type Screen, type Values } from './wire';

export type Env = {
  /** 今ある管理 API を、同じ人・同じ会社として呼ぶ */
  api: InternalApi;
  ctx: HpContext;
  /** 行き先の値・さがす・しぼり込み・続き（URL の ? の後ろ） */
  params: Record<string, string>;
  now: Date;
  /** アプリが分かる「画面の記述」の版（書いていないアプリは 1。lib/app-screens/serve.ts の screensVersion） */
  ver?: number;
};
export type OpEnv = Env & {
  /** 入力のまとまり・押したときに聞いた項目の値 */
  values: Values;
  /** 一覧でまとめて選んだもの */
  ids: string[];
  /** そのほか、押せるものの body に書いてあった値 */
  body: Record<string, unknown>;
};
export type ScreenFn = (e: Env) => Promise<Screen>;
export type Op = { method: Method; run: (e: OpEnv) => Promise<Done> };
export type Module = { screens?: Record<string, ScreenFn>; ops?: Record<string, Op> };

const NAME = /^[A-Za-z0-9_.-]{1,80}$/;

export function createRegistry(modules: Module[]) {
  const screens = new Map<string, ScreenFn>();
  const ops = new Map<string, Op>();
  for (const m of modules) {
    for (const [name, fn] of Object.entries(m.screens ?? {})) {
      if (!NAME.test(name) || screens.has(name)) throw new Error(`app-screens: 画面の名前が重なっています（${name}）`);
      screens.set(name, fn);
    }
    for (const [name, op] of Object.entries(m.ops ?? {})) {
      if (!NAME.test(name) || ops.has(name)) throw new Error(`app-screens: 操作の名前が重なっています（${name}）`);
      ops.set(name, op);
    }
  }
  return {
    screenNames: () => Array.from(screens.keys()),
    opNames: () => Array.from(ops.keys()),
    hasScreen: (name: string) => screens.has(name),
    async screen(name: string, e: Env): Promise<Screen> {
      const fn = NAME.test(name) ? screens.get(name) : undefined;
      if (!fn) throw new AppFail(404, 'この画面は、いまは使えません。');
      return fn(e);
    },
    async run(name: string, method: string, e: OpEnv): Promise<Done> {
      const op = NAME.test(name) ? ops.get(name) : undefined;
      if (!op || op.method !== method) throw new AppFail(404, 'この操作は、いまは使えません。');
      return op.run(e);
    },
  };
}
export type Registry = ReturnType<typeof createRegistry>;

/* ── 今ある API の答えを、断りに直す ── */
const hasJapanese = (s: string) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(s);
const FALLBACK: Record<number, string> = {
  400: '入力を確かめてください。',
  401: 'もう一度ログインしてください。',
  403: 'この会社では、いまこの操作はできません。',
  404: '見つかりませんでした（消されたか、見られなくなっています）。',
  405: 'この操作は、いまは使えません。',
  409: 'ほかの画面で変わっています。読み込み直してから、もう一度お試しください。',
  413: '大きすぎます。小さくしてから、もう一度お試しください。',
  429: '回数が多すぎます。少し待ってからお試しください。',
};
/** 断りの文を、言い切る形にそろえる。こちらの都合の失敗（5xx・つながらない）で、次にすることが書いていなければ足す */
function sentence(text: string, retry: boolean): string {
  const t = text.trim();
  const s = /[。！？!?]$/.test(t) ? t : `${t}。`;
  return retry && !/もう一度|時間をおいて|しばらく|お問い合わせ|ください/.test(s) ? `${s}時間をおいて、もう一度お試しください。` : s;
}
/** 今ある API がだめだったとき：その API の日本語の文（error・message）を、そのまま断りの文にする */
export function failFrom(r: ApiResult, fallback?: string): AppFail {
  const d = r.data && typeof r.data === 'object' ? r.data as Record<string, unknown> : {};
  const said = [d.error, d.message].find((x): x is string => typeof x === 'string' && hasJapanese(x));
  const status = ([400, 401, 403, 404, 409, 413, 429] as const).find((s) => s === r.status) ?? (r.status === 405 ? 404 : r.status === 402 ? 403 : r.status === 422 ? 400 : 503);
  const text = said ?? fallback ?? FALLBACK[r.status] ?? 'いまは、できませんでした。';
  return new AppFail(status, sentence(text, r.status >= 500 || r.status === 0).slice(0, 300), typeof d.code === 'string' ? { code: d.code } : {});
}
/** だめなら断りを投げ、よければ中身を返す */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function need(r: ApiResult, fallback?: string): any {
  if (!r.ok) throw failFrom(r, fallback);
  return r.data ?? {};
}

/* ── 会社の中の権限（出す・出さないを決めるだけ。止めるのは API） ── */
export const canWrite = (ctx: HpContext) => ctx.scope.mode !== 'larubot' || ctx.scope.perm === 'admin' || ctx.scope.perm === 'member';
export const isAdmin = (ctx: HpContext) => ctx.scope.mode !== 'larubot' || ctx.scope.perm === 'admin';
