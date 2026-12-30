/*
  画面の記述（larubot.tokyo が JSON で出す、設定・一覧・道具の画面の中身）を読む。2026-12-17
  決まりだけを持つ（通信は外から渡す。画面の組み立ては src/screens-view.ts）。

  ・形は、LARU HP 側から larubot 側へ出した 003（「全部そろえてから審査へ」）の 3 章。
    larubot の答えの例が届いたら、tests/fixtures に入れて、ここの読み取りだけを合わせる
  ・知らない種類のブロック・項目は、読まずに捨てる（画面を壊さない）。足りない項目は、無いものとして扱う
  ・呼んでよい口は、いまの会社の /api/v1/companies/{cid}/app/ の下だけ。ほかの道が書いてあっても呼ばない（押せるものを出さない）
  ・ブラウザで開く先は /in-app/ の下だけ。電話は、かけられる形の番号だけ。音・絵は https だけ
  ・保存のときは、その入力のまとまり（form）の「出している・変えられる」項目だけを送る。
    アプリが知らない項目・出していない項目は送らない（larubot は、送られなかった項目を変えない）
  ・secret（トークンなど）は、larubot が値を返さない。入れたときだけ送る
  ・文言は larubot が決める（管理画面と同じ言葉）。ここでは作らない
  ・HP の画面（サイトのホーム・問い合わせ・公開・設定など）は、HP のサーバーが同じ形で出す（2026-12-17）。
    呼んでよい口は /api/app/ の下だけ（Scope）。HP の記述だけ、外のページ（公開したサイトなど）を https の URL で指せる
*/
import { LaruAuthError, type HttpMethod, type HttpResult } from './laru-auth-core';
import type { DataFail, DataResult } from './laru-data';
import { plainWords } from './plain-words';

export type Method = HttpMethod;
export type ScreenRequest = (method: Method, path: string, json?: Record<string, unknown>) => Promise<HttpResult>;

export type Tone = 'info' | 'warn' | 'ok';
export type PlanService = 'call' | 'bot' | 'seo' | 'hp';
export type NativeTarget = 'call.reception' | 'chat.conversation' | 'seo.article' | 'hp.editor' | 'hp.preview' | 'hp.new-site';
/** 行き先 */
export type Ref =
  | { kind: 'screen'; screen: string; params: Record<string, string> }
  /** focus（hp.editor）：開いたときに出す所（photo＝最初の画面の写真・example＝例文が残っている最初の欄。知らない言葉なら、いちばん上から） */
  | { kind: 'native'; target: NativeTarget; id: string; focus?: string }
  | { kind: 'tel'; number: string }
  | { kind: 'plans'; service: PlanService }
  | { kind: 'web'; path: string }
  /** external：アプリの外で開く（LINE の公式の URL。LINE のアプリが入っていれば LINE が開く。larubot の 31 回目の 8 章） */
  | { kind: 'url'; url: string; external?: boolean }
  /**
   * ほかのサービスの画面。HP の記述から：電話・チャット・SEO（HP の版 4 から）・会社の設定（account。版 6 から）。
   * larubot の記述から：HP（予約など。larubot の版 3 から。サイトを書かなければ、HP のサーバーが選ぶ）
   */
  | { kind: 'laru'; service: LaruService; screen: string; params: Record<string, string> }
  /** ほかの会社（エージェンシーのクライアントの会社）に切り替えてから開く（HP の記述だけ。版 6 から）。then が無ければ、その会社のホーム */
  | { kind: 'company'; cid: string; then: Ref | null }
  /**
   * ファイルを開く（larubot の 32 回目の 1-3）：署名つきの URL（1 時間）。札のヘッダーは付けずに受け取り、アプリの中のブラウザで見せる（PDF・画像・CSV の
   * プレビューと共有）。name・type はファイルの名前と形（無いこともある）。信じる宛先（setFileOrigins）の URL だけ
   */
  | { kind: 'file'; url: string; name: string | null; type: string | null };

export type LaruService = 'call' | 'chat' | 'seo' | 'account' | 'hp';
/** ほかのサービスの画面への行き先。HP の記述からは電話・チャット・SEO・会社の設定へ、larubot の記述からは HP へ（自分の画面は、screen で開く） */
const FROM_HP: readonly LaruService[] = ['call', 'chat', 'seo', 'account'], FROM_LARUBOT: readonly LaruService[] = ['hp'];

/**
 * 呼んでよい場所。文字のときは larubot の会社（cid）：/api/v1/companies/{cid}/app/ の下。
 * HP は、HP のサーバーの base（/api/app/）の下。urls：外のページの URL を受けるか（https だけ・手元の検証では http も）
 */
export type Scope = string | { base: string; urls: 'https' | 'any' };
export const hpScope = (localHttp = false): Scope => ({ base: '/api/app/', urls: localHttp ? 'any' : 'https' });

/** 入力の値。group は中の項目の値のまとまり、repeat はまとまりの並び */
export type Value = string | number | boolean | null | string[] | { [key: string]: Value } | Array<{ [key: string]: Value }>;
export type Values = { [key: string]: Value };

export type Option = { value: string; label: string; help: string | null; audio: string | null };
type FieldBase = {
  key: string; label: string; help: string | null; required: boolean; readonly: boolean;
  /** ほかの項目（同じまとまりの中）が、その値のときだけ出す */
  showIf: { key: string; in: string[] } | null;
  /** ふだんは触らない項目（行き先の URL・色・高さなど）。フォームのいちばん下の「くわしい設定」にたたむ（HP の節の画面から。2026-12-22） */
  fine?: true;
};
export type Field = FieldBase & (
  | { type: 'text'; value: string; max: number | null; placeholder: string | null; input: 'text' | 'tel' | 'email' | 'url' | 'number' }
  | { type: 'textarea'; value: string; max: number | null; placeholder: string | null; lines: boolean; maxLines: number | null; suggest: Array<{ label: string; value: string }> }
  | { type: 'number'; value: number | null; min: number | null; max: number | null; step: number | null; unit: string | null }
  /** ai：オンにして保存すると、内容を外部の AI の会社へ送り始める欄（larubot の 38 回目の 2-1。オンにする保存の前に、同意を確かめる） */
  | { type: 'toggle'; value: boolean; ai?: true }
  | { type: 'select' | 'radio'; value: string | null; options: Option[] }
  | { type: 'multi'; value: string[]; options: Option[] }
  | { type: 'time' | 'date' | 'datetime'; value: string | null; min: string | null; max: string | null }
  | { type: 'color'; value: string | null }
  | { type: 'secret'; set: boolean; placeholder: string | null; max: number | null }
  /** sources：端末の写真のほかに選べる所（HP の写真の欄。stock：写真素材・ai：AI で作る・site：いまのホームページ）。知らない名前は出さない */
  | { type: 'image' | 'file'; fileId: string | null; url: string | null; accept: string | null; maxMb: number | null; sources: PhotoSource[]; industry: string | null; aspect: string | null }
  /** ファイルを何個か付ける（larubot の 32 回目の 1-2）。値は、預けた file_id の並び。max：個数の上限・maxMb：1 つの大きさの上限 */
  | { type: 'files'; value: string[]; accept: string | null; max: number | null; maxMb: number | null }
  | { type: 'richtext'; value: string; max: number | null }
  | { type: 'group'; fields: Field[] }
  /**
   * compact：1 件を 1 行に並べる（時間帯の「開始・終了」など、短い項目が 2〜3 個のとき）。
   * sortable：並べ替え（上へ・下へ）を出すか。並びに意味の無いもの（部署など）は false（larubot の 24 回目の返事）。既定は true
   */
  | { type: 'repeat'; fields: Field[]; items: Values[]; itemLabel: string | null; addLabel: string | null; min: number; max: number | null; compact: boolean; sortable: boolean; empty: string | null }
);

/** 押す前の確かめ（小さな画面で聞く） */
/** show：フォームを送る前の確かめに、入れた内容を出す項目の key（だれに・何を送るか。2026-12-27） */
export type Confirm = { title: string | null; text: string; ok: string | null; show?: string[] };
export type Action = {
  id: string | null; label: string; style: 'primary' | 'secondary' | 'danger';
  confirm: Confirm | null;
  /** 呼ぶ口（無ければ、行き先を開くだけ）。ai：内容を外部の AI の会社へ送る操作（記述の印のとおり。同意があるときだけ行う。src/ai-consent.ts） */
  call: { method: Method; path: string; body: Record<string, unknown>; ai?: true } | null;
  /** 押したときに聞く項目 */
  input: Field[];
  open: Ref | null;
  then: 'reload' | 'back';
};

export type Row = {
  id: string; title: string; sub: string | null; meta: string | null;
  badge: { text: string; tone: 'solid' | 'soft' | 'line' } | null;
  unread: boolean; open: Ref | null;
  /** 行を押したときに、そのまま行う操作（空き時間を選ぶ、など）。open があるときは、open を使う */
  press: Action | null;
  actions: Action[];
};
export type Filter = { key: string; label: string | null; options: Array<{ value: string; label: string }>; value: string };
export type KvKind = 'text' | 'tel' | 'email' | 'url' | 'date' | 'datetime' | 'badge';
export type TalkMessage = { who: 'them' | 'ai' | 'staff'; text: string; at: string | null; by: string | null; image: string | null };

type BlockBase = { title: string | null };
export type Block = BlockBase & (
  | { type: 'note'; tone: Tone; text: string; action: Action | null }
  /** open：数を押したときの行き先（その数の一覧・しぼり込み。無ければ、ただの数） */
  | { type: 'stats'; items: Array<{ label: string; value: string; hint: string | null; open?: Ref }> }
  | { type: 'kv'; rows: Array<{ label: string; value: string; kind: KvKind }> }
  /** unsaved：入力を変えたときに出す文（書いていなければ「保存していない変更があります。」。送るまとまりでは「まだ送信していません。」など） */
  | { type: 'form'; id: string; help: string | null; fields: Field[]; unsaved: string | null; submit: { label: string; method: Method; path: string; confirm: Confirm | null; ai?: true } | null }
  /** grid：空き時間のように、短い名前だけの行を、押せる小さな札で並べる（2026-12-27） */
  | { type: 'list'; grid?: boolean; id: string; items: Row[]; next: string | null; counts: Record<string, number>; filters: Filter[];
      search: { key: string; placeholder: string | null; value: string } | null; empty: string | null; add: Action | null; bulk: Action[] }
  | { type: 'text'; text: string }
  | { type: 'html'; html: string }
  | { type: 'talk'; messages: TalkMessage[] }
  | { type: 'copy'; label: string | null; text: string; help: string | null; share: boolean }
  | { type: 'audio'; items: Array<{ label: string; url: string }> }
  | { type: 'chart'; kind: 'bar' | 'line'; labels: string[]; series: Array<{ label: string; values: number[] }>; unit: string | null }
  /** marks：number＝順に進める手順（1・2・3）、check＝確かめの一覧（済み ✓・まだ ！） */
  | { type: 'steps'; marks: 'number' | 'check'; items: Array<{ title: string; text: string | null; done: boolean; action: Action | null }> }
  /**
   * 予約表など（larubot の 26 回目の 2-1）。value：いま選んでいる日・min／max：選べる範囲・today：今日（日本時間）。
   * nav：前の月・次の月（無い方向へは進めない）。prev も next も届かない古い形は null（前後の月を数えて出す）
   */
  | { type: 'calendar'; month: string; days: Array<{ date: string; state: string | null; count: number | null; label: string | null }>; open: Ref | null;
      value: string | null; min: string | null; max: string | null; today: string | null; nav: { prev: string | null; next: string | null } | null }
  | { type: 'image'; url: string; alt: string }
  | { type: 'buttons'; items: Action[] }
  | { type: 'tabs'; key: string; label: string | null; value: string; options: Array<{ value: string; label: string }> }
  | { type: 'qr'; text: string; caption: string | null }
  /** 入口のカード：ほかと枠を分けて、別の始め方を案内する（個人の方の「ブログ・アフィリエイト」など。HP の記述だけ）。images は飾り */
  | { type: 'card'; id: string; eyebrow: string | null; heading: string; text: string | null; points: string[]; images: string[]; action: Action; note: string | null }
  /** 押された所の濃淡。points は [横 %, 縦 %]（0〜100） */
  | { type: 'heat'; points: Array<[number, number]>; caption: string | null }
);
export type BlockOf<T extends Block['type']> = Extract<Block, { type: T }>;
/** その種類の項目の形（select と radio のように、同じ形を 2 つの種類で使うものがあるので、種類を「含む」形を取り出す） */
type HasType<F, T> = F extends { type: infer K } ? (T extends K ? F : never) : never;
export type FieldOf<T extends Field['type']> = HasType<Field, T>;

/** up：ひとつ上の画面（タブの最初の画面として開いたときも、見出しの左の「戻る」で行ける） */
export type Screen = { screen: string; title: string; sub: string | null; sample: boolean; blocks: Block[]; actions: Action[]; up?: { label: string; open: Ref } };
export type MenuService = 'call' | 'bot' | 'seo' | 'account';
/** words：さがすための言葉（画面には出さない。空白で区切った文字列。larubot の 41 回目の 3 章） */
export type MenuItem = { screen: string; title: string; sub: string | null; badge: number | null; locked: { reason: string } | null; words?: string };
/** search：メニューには並べていない画面（着信拒否・顧客の登録など）。さがしたときだけ出す（41 回目の 3 章） */
export type Menu = { sampleCompany: boolean; services: Array<{ service: MenuService; groups: Array<{ title: string | null; items: MenuItem[] }> }>; search?: Array<{ service: MenuService; item: MenuItem }> };
/** 保存・実行の答え */
/** back：終わったら、前の画面へ戻る（送信・追加のあとに、一覧へ戻る） */
export type Done = { message: string | null; screen: Screen | null; open: Ref | null; back: boolean };
/** 入力がだめだったとき（項目ごとの文） */
export type FormFail = DataFail & { fields?: Record<string, string> };
export type RunResult = { ok: true; value: Done } | FormFail;

/**
 * アプリが分かる「画面の記述」の版。サーバーへ知らせる（HP：X-LARUHP-Client、larubot：X-LARU-Client）。
 * サーバーは、新しい形を古い版のアプリへ出さないために使う。形を足したら、数を上げる
 */
/* larubot へ知らせる版。3：HP の画面への行き先（laru の hp）。2026-12-28 */
export const SCREENS_CLIENT = 'app; screens=3';
/**
 * HP のサーバーへ知らせる版。3：写真の欄の「ほかの選び方」（sources）。4：電話・チャット・SEO の画面への行き先（laru）。
 * 5：スライド・写真つきカード・ご利用の流れ・会社概要の節を、プレビューに描ける（サーバーは、5 からのアプリにだけ「節を足す」に出す。2026-12-23）。
 * 6：会社を切り替えて開く行き先（company）と、会社の設定・チームへの行き先（laru の account）。2026-12-27
 * 7：アフィリエイト（商品カード・比べる表の節を、プレビューに描ける。記事の本文は、見えるまま直せる欄）。2026-12-28
 * 8：入口のカード（card）と、ひとつ上の画面（up）。HP のタブの最初を、サイトの一覧にできる（エージェンシー・サイトが 2 つ以上）。2026-12-30
 */
export const HP_SCREENS_CLIENT = 'app; screens=8';

/** 写真の、端末のほかの選び方（出す順） */
export type PhotoSource = 'stock' | 'ai' | 'site';
const PHOTO_SOURCES: PhotoSource[] = ['stock', 'ai', 'site'];

/* ── 読み取りの小さな道具 ── */
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 500): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s.slice(0, max) : null;
};
/** 入力の値としての文字（前後の空白も、空も、そのまま） */
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = (v: unknown): number | null => { const n = num(v); return n !== null && n >= 0 ? Math.floor(n) : null; };
const iso = (v: unknown): string | null => {
  const s = str(v, 40);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const httpsUrl = (v: unknown): string | null => {
  const s = str(v, 1000);
  if (!s) return null;
  try { const u = new URL(s); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; }
};
/** 年月（2026-12）・年月日（2026-12-17）。形の違うもの・無い月日は読まない */
const ymOf = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.trim()) ? v.trim() : null);
const ymdOf = (v: unknown): string | null => {
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v.trim())) return null;
  const s = v.trim();
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const KEY = /^[A-Za-z0-9_.-]{1,60}$/;
const SCREEN = /^[A-Za-z0-9_.-]{1,80}$/;
const ID_MAX = 300;
const TEXT_MAX = 20_000;

const METHODS: readonly Method[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const rootOf = (scope: Scope): string | null => {
  if (typeof scope === 'string') return scope ? `/api/v1/companies/${encodeURIComponent(scope)}/app/` : null;
  return /^\/[A-Za-z0-9/_-]+\/$/.test(scope.base) ? scope.base : null;
};
/** 呼んでよい道：いまの会社の app の下だけ（別の会社・別の口・上へ戻る形は呼ばない） */
export function appPath(scope: Scope, v: unknown): string | null {
  const s = str(v, 600);
  const base = rootOf(scope);
  if (!s || !base) return null;
  if (!s.startsWith(base)) return null;
  const [path, ...rest] = s.split('?');
  const tail = path.slice(base.length);
  if (!tail || tail.startsWith('/') || !/^[A-Za-z0-9._~%/-]+$/.test(tail) || tail.includes('..') || tail.includes('//') || /%2e|%2f|%5c/i.test(tail)) return null;
  if (rest.length > 1) return null;
  if (rest.length === 1 && !/^[A-Za-z0-9._~%=&+,:-]*$/.test(rest[0])) return null;
  return s;
}
/** かけられる形の番号だけ */
const dialable = (v: unknown): string | null => {
  const digits = (str(v, 40) ?? '').replace(/[^\d+]/g, '');
  return /^\+?\d{9,15}$/.test(digits) ? digits : null;
};

/* ── ファイルの宛先（larubot の 32 回目の 1-3）。アプリが起きたときに、larubot のオリジンを入れる ── */
let fileOrigins: string[] = [];
export function setFileOrigins(list: string[]) {
  fileOrigins = list.flatMap((x) => { try { const u = new URL(x); return u.protocol === 'https:' || u.hostname === '127.0.0.1' || u.hostname === 'localhost' ? [u.origin] : []; } catch { return []; } });
}
const fileUrl = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > 2000) return null;
  try {
    const u = new URL(s);
    return fileOrigins.includes(u.origin) && !u.username && !u.password && (u.protocol === 'https:' || u.hostname === '127.0.0.1' || u.hostname === 'localhost') ? u.toString() : null;
  } catch { return null; }
};
/** LINE の公式の URL（https://line.me/ のはじまりだけ。larubot の 31 回目の 8 章：合言葉を入れた LINE のトークを開く） */
const lineUrl = (v: string): string | null => {
  try { const u = new URL(v.trim()); return u.protocol === 'https:' && u.hostname === 'line.me' && !u.username && !u.password && v.length <= 1000 ? u.toString() : null; } catch { return null; }
};

/* ── 行き先・押せるもの ── */
const NATIVE: readonly NativeTarget[] = ['call.reception', 'chat.conversation', 'seo.article', 'hp.editor', 'hp.preview', 'hp.new-site'];
const PLAN_SERVICES: readonly PlanService[] = ['call', 'bot', 'seo', 'hp'];
/** 行き先の値（20 個まで。文字と数だけ） */
function refParams(v: unknown): Record<string, string> {
  const params: Record<string, string> = {};
  const p = obj(v);
  if (p) for (const [k, val] of Object.entries(p).slice(0, 20)) { const s = str(val, ID_MAX); if (KEY.test(k) && s !== null) params[k] = s; }
  return params;
}
export function parseRef(v: unknown, scope: Scope = ''): Ref | null {
  const o = obj(v);
  if (!o) return null;
  if (typeof o.file === 'string') {
    const url = fileUrl(o.file);
    return url ? { kind: 'file', url, name: str(o.name, 160), type: str(o.type, 120) } : null;
  }
  // 外のページ：HP の記述だけ（https。手元の検証の HP は http の自分自身も）。larubot の記述では、LINE の公式の URL だけ（アプリの外で開く）
  if (typeof o.url === 'string') {
    if (typeof scope === 'string') { const url = lineUrl(o.url); return url ? { kind: 'url', url, external: true } : null; }
    const s = o.url.trim();
    if (s.length > 1000) return null;
    try {
      const u = new URL(s);
      const ok = u.protocol === 'https:' || (scope.urls === 'any' && u.protocol === 'http:');
      return ok && !u.username && !u.password ? { kind: 'url', url: u.toString() } : null;
    } catch { return null; }
  }
  if (typeof o.screen === 'string') return SCREEN.test(o.screen) ? { kind: 'screen', screen: o.screen, params: refParams(o.params) } : null;
  if (o.laru !== undefined) {
    const l = obj(o.laru), from = typeof scope === 'string' ? FROM_LARUBOT : FROM_HP;
    if (!l || typeof l.screen !== 'string' || !SCREEN.test(l.screen) || !from.includes(l.service as LaruService) || (l.service === 'hp' && !l.screen.startsWith('hp.'))) return null;
    return { kind: 'laru', service: l.service as LaruService, screen: l.screen, params: refParams(l.params) };
  }
  if (o.company !== undefined) {
    const cid = typeof scope === 'string' ? null : str(o.company, 200);
    if (!cid || !/^[A-Za-z0-9_:.-]+$/.test(cid)) return null;
    const then = o.then === undefined || o.then === null ? null : parseRef(o.then, scope);
    // 先の行き先が読めない・さらに会社を替えるものは、押せるものとして出さない（別の所を開かない）
    return o.then && (!then || then.kind === 'company') ? null : { kind: 'company', cid, then };
  }
  if (typeof o.native === 'string') {
    const id = str(o.id, ID_MAX);
    const focus = typeof o.focus === 'string' && /^[a-z][a-z0-9_-]{0,39}$/i.test(o.focus) ? o.focus : null;
    return NATIVE.includes(o.native as NativeTarget) && id ? { kind: 'native', target: o.native as NativeTarget, id, ...(focus ? { focus } : {}) } : null;
  }
  if (o.tel !== undefined) { const n = dialable(o.tel); return n ? { kind: 'tel', number: n } : null; }
  if (typeof o.plans === 'string') return PLAN_SERVICES.includes(o.plans as PlanService) ? { kind: 'plans', service: o.plans as PlanService } : null;
  if (typeof o.web === 'string') {
    const s = o.web.trim();
    return /^\/in-app\/[A-Za-z0-9._~%/-]+(\?[A-Za-z0-9._~%=&+,:-]*)?$/.test(s) && !s.includes('..') && !s.includes('//') ? { kind: 'web', path: s.slice(0, 400) } : null;
  }
  return null;
}

/** 押す前の確かめ：文だけ（文字）でも、題・文・押すものの名前（まとまり）でもよい */
function parseConfirm(v: unknown): Confirm | null {
  const c = obj(v);
  const text = c ? str(c.text, 300) : typeof v === 'string' ? str(v, 300) : null;
  const show = c ? arr(c.show).flatMap((k) => str(k, 60) ?? []).slice(0, 12) : [];
  return text ? { title: c ? str(c.title, 60) : null, text, ok: c ? str(c.ok, 20) : null, ...(show.length ? { show } : {}) } : null;
}
export function parseAction(cid: Scope, v: unknown): Action | null {
  const o = obj(v);
  const label = o ? str(o.label, 40) : null;
  if (!o || !label) return null;
  const open = parseRef(o.open, cid);
  let call: Action['call'] = null;
  if (o.path !== undefined || o.method !== undefined) {
    const path = appPath(cid, o.path);
    const method = String(o.method ?? 'POST').toUpperCase() as Method;
    if (!path || !METHODS.includes(method) || method === 'GET') return null;   // 呼べない口が書いてあるものは、出さない
    call = { method, path, body: obj(o.body) ?? {}, ...(o.ai === true ? { ai: true as const } : {}) };
  }
  if (!call && !open) return null;
  return {
    id: str(o.id, 60), label,
    style: oneOf(o.style, ['primary', 'secondary', 'danger'] as const, 'secondary'),
    confirm: parseConfirm(o.confirm),
    call,
    input: call ? parseFields(arr(o.input), 0).slice(0, 12) : [],
    open,
    then: o.then === 'back' ? 'back' : 'reload',
  };
}
const actions = (cid: Scope, v: unknown, max: number): Action[] => arr(v).flatMap((x) => { const a = parseAction(cid, x); return a ? [a] : []; }).slice(0, max);

/* ── 入力の項目 ── */
/** 資料の欄で、選べるものの種類が書いていないとき（larubot が受け取る種類と同じ） */
const FILE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/csv,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation';
/**
 * 端末の選ぶ画面に渡す、ファイルの種類。いつも書く（書かないと、iOS は「写真またはビデオを撮る」を出し、マイクの許可の文が無いアプリは、
 * ビデオを撮ろうとしたところで落ちる）。動画はどの画面も受け取らないので、動画と「何でも」は外す
 */
export function pickTypes(accept: string | null, image: boolean): string {
  const kept = (accept ?? '').split(',').map((x) => x.trim())
    .filter((x) => x && x !== '*' && x !== '*/*' && !/^video\//i.test(x) && !/^\.(mp4|m4v|mov|avi|webm|mkv|3gp)$/i.test(x));
  return kept.length ? kept.join(',') : image ? 'image/*' : FILE_TYPES;
}
function parseOptions(v: unknown): Option[] {
  return arr(v).flatMap((x) => {
    const o = obj(x);
    // 選ぶ値は、文字か数（空の文字も「選ばない」として使える）
    const value = o ? (typeof o.value === 'string' ? o.value.slice(0, 200) : typeof o.value === 'number' || typeof o.value === 'boolean' ? String(o.value) : null) : null;
    const label = o ? str(o.label, 120) : null;
    return o && value !== null && label ? [{ value, label, help: str(o.help, 300), audio: httpsUrl(o.audio) }] : [];
  }).slice(0, 300);
}
/**
 * 1 つ選ぶ項目の値：選び先にある値だけ。まだ選んでいない（null・選び先に無い値）ときは、
 * 「選ばない」の選び先（空の値）があれば、それを選んだものとして扱う（画面に出るものと、送る値をそろえる）
 */
const pickOne = (options: Option[], v: unknown): string | null => {
  const s = optValue(v);
  if (s !== null && options.some((x) => x.value === s)) return s;
  return options.some((x) => x.value === '') ? '' : null;
};
const optValue = (v: unknown): string | null => (typeof v === 'string' ? v.slice(0, 200) : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);

const FIELD_TYPES = ['text', 'textarea', 'number', 'toggle', 'select', 'radio', 'multi', 'time', 'date', 'datetime', 'color', 'secret', 'image', 'file', 'files', 'richtext', 'group', 'repeat'] as const;
const MAX_DEPTH = 3;
export function parseField(v: unknown, depth = 0): Field | null {
  const o = obj(v);
  if (!o || typeof o.key !== 'string' || !KEY.test(o.key)) return null;
  // tel・url・email の型は、文字の欄（入力の種類つき）として読む（larubot の 26・27 回目：予約のお電話番号・資料の URL）
  const raw = String(o.type ?? '');
  const alias = raw === 'tel' || raw === 'url' || raw === 'email' ? raw : null;
  const type = (alias ? 'text' : raw) as Field['type'];
  if (!(FIELD_TYPES as readonly string[]).includes(type)) return null;
  const si = obj(o.show_if);
  const showIn = si ? arr(si.in).flatMap((x) => { const s = optValue(x); return s !== null ? [s] : []; }).slice(0, 50) : [];
  const base: FieldBase = {
    key: o.key,
    label: str(o.label, 160) ?? '',
    help: str(o.help, 600),
    required: o.required === true,
    readonly: o.readonly === true,
    showIf: si && typeof si.key === 'string' && KEY.test(si.key) && showIn.length ? { key: si.key, in: showIn } : null,
    ...(depth === 0 && o.fine === true ? { fine: true as const } : {}),
  };
  const max = count(o.max);
  switch (type) {
    case 'text':
      return { ...base, type, value: text(o.value, 2000), max, placeholder: str(o.placeholder, 120), input: alias ?? oneOf(o.input, ['text', 'tel', 'email', 'url', 'number'] as const, 'text') };
    case 'textarea':
      return { ...base, type, value: text(o.value, TEXT_MAX), max, placeholder: str(o.placeholder, 200), lines: o.lines === true, maxLines: count(o.max_lines),
        suggest: arr(o.suggest).flatMap((x) => { const s = obj(x); const label = s ? str(s.label, 60) : null; const value = s ? str(s.value, 200) : null; return label && value ? [{ label, value }] : []; }).slice(0, 30) };
    case 'number':
      return { ...base, type, value: num(o.value), min: num(o.min), max: num(o.max), step: num(o.step), unit: str(o.unit, 12) };
    case 'toggle':
      return { ...base, type, value: o.value === true, ...(o.ai === true ? { ai: true as const } : {}) };
    case 'select':
    case 'radio': {
      const options = parseOptions(o.options);
      return { ...base, type, options, value: pickOne(options, o.value) };
    }
    case 'multi': {
      const options = parseOptions(o.options);
      const picked = arr(o.value).flatMap((x) => { const s = optValue(x); return s !== null && options.some((y) => y.value === s) ? [s] : []; });
      return { ...base, type, options, value: Array.from(new Set(picked)) };
    }
    case 'time':
    case 'date':
    case 'datetime':
      return { ...base, type, value: str(o.value, 40), min: str(o.min, 40), max: str(o.max, 40) };
    case 'color': {
      const c = str(o.value, 9);
      return { ...base, type, value: c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : null };
    }
    case 'secret':
      return { ...base, type, set: o.set === true, placeholder: str(o.placeholder, 120), max };
    case 'files':
      return { ...base, type, value: fileIds(o.value), accept: str(o.accept, 400), max: count(o.max), maxMb: num(o.max_mb) };
    case 'image':
    case 'file':
      return { ...base, type, fileId: str(first(o, 'file_id', 'value'), ID_MAX), url: httpsUrl(o.url), accept: str(o.accept, 120), maxMb: num(o.max_mb),
        sources: type === 'image' ? PHOTO_SOURCES.filter((x) => arr(o.sources).includes(x)) : [], industry: optValue(o.industry), aspect: str(o.aspect, 8) };
    case 'richtext':
      return { ...base, type, value: text(o.value, 400_000), max };
    case 'group':
      if (depth >= MAX_DEPTH) return null;
      return { ...base, type, fields: parseFields(arr(o.fields), depth + 1) };
    case 'repeat': {
      if (depth >= MAX_DEPTH) return null;
      const fields = parseFields(arr(o.fields), depth + 1);
      if (!fields.length) return null;
      const items = arr(o.value).flatMap((x) => { const it = obj(x); return it ? [fillItem(fields, it)] : []; }).slice(0, 200);
      // add_label：頭の「＋」は、アプリが付ける（書いてあっても、無くても、同じに出す）
      return { ...base, type, fields, items, itemLabel: str(o.item_label, 40), addLabel: str(typeof o.add_label === 'string' ? o.add_label.replace(/^[\s+＋]+/, '') : null, 40), min: count(o.min) ?? 0, max: count(o.max), sortable: o.sortable !== false,
        compact: o.compact === true && fields.length <= 3 && fields.every((x) => x.type !== 'group' && x.type !== 'repeat' && x.type !== 'textarea' && x.type !== 'richtext'),
        // 1 件も無いときの文（営業時間の「お休み」など）
        empty: str(o.empty, 60) };
    }
    default:
      return null;
  }
}
const first = (o: Obj, ...keys: string[]): unknown => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
/** 預けたファイルの札（file_id）の並び（文字だけ・重なりは 1 つに・20 個まで） */
const fileIds = (v: unknown): string[] => Array.from(new Set(arr(v).flatMap((x) => { const id = str(x, ID_MAX); return id ? [id] : []; }))).slice(0, 20);
function parseFields(list: unknown[], depth: number): Field[] {
  const seen = new Set<string>();
  return list.flatMap((x) => {
    const f = parseField(x, depth);
    if (!f || seen.has(f.key)) return [];
    seen.add(f.key);
    return [f];
  }).slice(0, 240);
}

/* ── 入力の値（画面が持つ形）── */
/** その項目の、はじめの値 */
export function valueOf(f: Field): Value {
  switch (f.type) {
    case 'secret': return '';
    case 'image':
    case 'file': return f.fileId;
    case 'group': return initialValues(f.fields);
    case 'repeat': return f.items.map((it) => ({ ...it }));
    case 'multi':
    case 'files': return [...f.value];
    default: return f.value;
  }
}
export function initialValues(fields: Field[]): Values {
  const out: Values = {};
  for (const f of fields) out[f.key] = valueOf(f);
  return out;
}
/** くり返しの 1 件ぶん：ひな形（fields）の形に、届いた値を当てはめる（知らない値・形の違う値は、ひな形の値にする） */
function fillValues(fields: Field[], got: Obj): Values {
  const out: Values = {};
  for (const f of fields) out[f.key] = coerce(f, got[f.key]);
  return out;
}
/**
 * くり返しの行の印（id）。larubot が行に付けた id は、項目に無くても、変えずに持ち続けて、そのまま送り返す
 * （どの担当者の行かを、larubot が見分けるため。23 回目の返事の 2-3 の 1）。アプリで足した行には無い
 */
const ROW_ID = 'id';
function rowId(fields: Field[], got: { [key: string]: unknown }): string | number | null {
  if (fields.some((f) => f.key === ROW_ID)) return null;            // id という項目があるなら、ふつうの項目として扱う
  const v = got[ROW_ID];
  return (typeof v === 'string' && v !== '' && v.length <= ID_MAX) || (typeof v === 'number' && Number.isFinite(v)) ? v : null;
}
function fillItem(fields: Field[], got: Obj): Values {
  const out = fillValues(fields, got);
  const id = rowId(fields, got);
  if (id !== null) out[ROW_ID] = id;
  return out;
}
function coerce(f: Field, v: unknown): Value {
  if (v === undefined) return valueOf(f);
  switch (f.type) {
    case 'text': return text(v, 2000);
    case 'textarea': return text(v, TEXT_MAX);
    case 'richtext': return text(v, 400_000);
    case 'number': return num(v);
    case 'toggle': return v === true;
    case 'select':
    case 'radio': return pickOne(f.options, v);
    case 'multi': return Array.from(new Set(arr(v).flatMap((x) => { const s = optValue(x); return s !== null && f.options.some((y) => y.value === s) ? [s] : []; })));
    case 'time':
    case 'date':
    case 'datetime': return str(v, 40);
    case 'color': { const c = str(v, 9); return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : null; }
    case 'secret': return '';
    case 'image':
    case 'file': return str(v, ID_MAX);
    case 'files': return fileIds(v);
    case 'group': { const g = obj(v); return g ? fillValues(f.fields, g) : initialValues(f.fields); }
    case 'repeat': return arr(v).flatMap((x) => { const it = obj(x); return it ? [fillItem(f.fields, it)] : []; }).slice(0, 200);
    default: return null;
  }
}
/** https:// を付け忘れた URL（example.com・www.example.com/a）に付ける。URL に見えないもの・もう付いているものは、そのまま */
export function withScheme(v: string): string {
  const t = v.trim();
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(t) ? `https://${t}` : v;
}
/** くり返しに 1 件足すときの、空の 1 件 */
export function blankItem(f: FieldOf<'repeat'>): Values {
  return initialValues(f.fields);
}

/**
 * くり返しの行の見出し。
 * ・item_label が、行の項目の key のとき（larubot）：その項目の値（選ぶ項目は、選んだものの名前）。
 *   numbered（足したり並べ替えたりできる並び）では、頭に番号を付ける。値が空の行は「2 件目」
 * ・それ以外の文字のとき（HP）：1 件の呼び名として「時間帯 1」のように出す
 */
export function rowHead(f: FieldOf<'repeat'>, item: Values, index: number, numbered: boolean): string {
  const head = f.itemLabel ? f.fields.find((x) => x.key === f.itemLabel) ?? null : null;
  if (!head) return `${f.itemLabel ?? f.label} ${index + 1}`;
  const v = item[head.key];
  let text = '';
  if (head.type === 'select' || head.type === 'radio') text = head.options.find((o) => o.value === v && o.value !== '')?.label ?? '';
  else if (typeof v === 'string') text = v.split('\n')[0].trim();
  else if (typeof v === 'number') text = String(v);
  text = Array.from(text).slice(0, 40).join('');
  if (!text) return `${index + 1} 件目`;
  return numbered ? `${index + 1}. ${text}` : text;
}

/**
 * 保存していない入力を、出し直した画面の同じまとまりへ戻す（同じ画面の、ほかのまとまりを保存したあと・行の操作のあと）。
 * 新しいひな形に合う値だけを戻す：読むだけの項目・無くなった項目・選べなくなった選び先は、新しい値のままにする
 */
export function applyDraft(fields: Field[], values: Values, draft: Values): void {
  for (const f of fields) {
    if (f.readonly || !Object.prototype.hasOwnProperty.call(draft, f.key)) continue;
    const d = draft[f.key];
    if (f.type === 'secret') { if (typeof d === 'string') values[f.key] = d; continue; }
    if (f.type === 'group') {
      const from = obj(d); const to = obj(values[f.key]);
      if (from && to) applyDraft(f.fields, to as Values, from as Values);
      continue;
    }
    if ((f.type === 'select' || f.type === 'radio') && d !== null && !f.options.some((o) => o.value === d)) continue;
    values[f.key] = coerce(f, d);
  }
}

/** 送る前の確かめに出す、入れた内容（項目の名前と中身）。隠れている項目・空の項目は出さない。選ぶ項目は、選んだ言葉で */
export function shownValues(fields: Field[], values: Values, keys: string[]): Array<[string, string]> {
  return keys.flatMap((key): Array<[string, string]> => {
    const f = fields.find((x) => x.key === key), v = values[key];
    if (!f || !isShown(f, values) || typeof v !== 'string' || !v.trim()) return [];
    const text = (f.type === 'select' || f.type === 'radio') ? f.options.find((o) => o.value === v)?.label ?? v : v;
    return [[f.label, text.trim()]];
  });
}
/** その項目を、いま出すか（show_if：同じまとまりの、ほかの項目の値で決まる） */
export function isShown(f: Field, scope: Values): boolean {
  if (!f.showIf) return true;
  const v = scope[f.showIf.key];
  const want = f.showIf.in;
  if (Array.isArray(v)) return v.some((x) => typeof x === 'string' && want.includes(x));
  if (typeof v === 'boolean') return want.includes(String(v));
  if (typeof v === 'number') return want.includes(String(v));
  return typeof v === 'string' ? want.includes(v) : want.includes('');
}

const isEmpty = (f: Field, v: Value): boolean => {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (f.type === 'toggle') return false;
  return false;
};
/** 行の数（空の行は数えない） */
export const lineCount = (s: string) => s.split('\n').filter((x) => x.trim()).length;
/** 長すぎる行（空の行を除いて数えた、何行目か。無ければ 0）。前後の空白は数えない */
export function longLine(s: string, max: number | null): number {
  if (max === null) return 0;
  const lines = s.split('\n').map((x) => x.trim()).filter(Boolean);
  const i = lines.findIndex((x) => Array.from(x).length > max);
  return i + 1;
}

/**
 * 送る前の確かめ（入れ忘れ・長さ・数の範囲）。くわしい確かめは larubot が行い、だめなら項目ごとの文を返す。
 * 鍵は「key」「group.key」「repeat.0.key」の形（画面は、その項目の下に出す）
 */
export function validate(fields: Field[], values: Values, prefix = ''): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (f.readonly || !isShown(f, values)) continue;
    const path = prefix + f.key;
    const v = values[f.key] ?? null;
    if (f.type === 'group') { Object.assign(errors, validate(f.fields, (obj(v) as Values | null) ?? {}, `${path}.`)); continue; }
    if (f.type === 'repeat') {
      const items = Array.isArray(v) ? (v as Values[]) : [];
      if (items.length < f.min) errors[path] = `${f.min} 件以上、入れてください。`;
      else if (f.max !== null && items.length > f.max) errors[path] = `${f.max} 件までです。`;
      items.forEach((it, i) => Object.assign(errors, validate(f.fields, obj(it) ? it : {}, `${path}.${i}.`)));
      continue;
    }
    if (f.type === 'secret') {
      if (f.required && !f.set && isEmpty(f, v)) errors[path] = '入れてください。';
      else if (f.max !== null && typeof v === 'string' && Array.from(v).length > f.max) errors[path] = `${f.max} 字までです。`;
      continue;
    }
    if (f.type === 'files') {
      const n = Array.isArray(v) ? v.length : 0;
      if (f.required && !n) errors[path] = 'ファイルを付けてください。';
      else if (f.max !== null && n > f.max) errors[path] = `${f.max} 個までです。`;
      continue;
    }
    if (f.required && isEmpty(f, v)) { errors[path] = f.type === 'select' || f.type === 'radio' || f.type === 'multi' ? '選んでください。' : '入れてください。'; continue; }
    if ((f.type === 'text' || f.type === 'textarea' || f.type === 'richtext') && typeof v === 'string') {
      // 1 行に 1 つ（lines）のときの max は、1 行の長さの上限（全体の長さではない。larubot の 23 回目の例の「重要語」＝30 行・1 行 20 字）
      const long = f.type === 'textarea' && f.lines ? longLine(v, f.max) : 0;
      if (long) errors[path] = `${long} 行目が長すぎます（1 行 ${f.max} 字まで）。`;
      else if (!(f.type === 'textarea' && f.lines) && f.max !== null && Array.from(v).length > f.max) errors[path] = `${f.max} 字までです。`;
      else if (f.type === 'textarea' && f.maxLines !== null && lineCount(v) > f.maxLines) errors[path] = `${f.maxLines} 行までです。`;
      else if (f.type === 'text' && v.trim() && f.input === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) errors[path] = 'メールアドレスの形で入れてください。';
      else if (f.type === 'text' && v.trim() && f.input === 'url' && !/^https?:\/\/\S+$/i.test(v.trim())) errors[path] = 'https:// から始まる URL を入れてください。';
    }
    if (f.type === 'number' && typeof v === 'number') {
      if (f.min !== null && v < f.min) errors[path] = `${f.min} 以上で入れてください。`;
      else if (f.max !== null && v > f.max) errors[path] = `${f.max} 以下で入れてください。`;
    }
  }
  return errors;
}

/**
 * 送る値：出している・変えられる項目だけ。secret は、入れたときだけ。
 * 出していない項目（show_if で隠れている）と、読むだけの項目は送らない（larubot は、送られなかった項目を変えない）
 */
export function bodyOf(fields: Field[], values: Values): Values {
  const out: Values = {};
  for (const f of fields) {
    if (f.readonly || !isShown(f, values)) continue;
    const v = values[f.key] ?? null;
    if (f.type === 'secret') { if (typeof v === 'string' && v !== '') out[f.key] = v; continue; }
    if (f.type === 'group') { out[f.key] = bodyOf(f.fields, (obj(v) as Values | null) ?? {}); continue; }
    if (f.type === 'repeat') {
      out[f.key] = (Array.isArray(v) ? (v as Values[]) : []).map((it) => {
        const row = obj(it) ? it : {};
        const id = rowId(f.fields, row);
        return id === null ? bodyOf(f.fields, row) : { [ROW_ID]: id, ...bodyOf(f.fields, row) };
      });
      continue;
    }
    if (f.type === 'text' && typeof v === 'string') { out[f.key] = v.trim(); continue; }
    out[f.key] = v;
  }
  return out;
}

/**
 * 変えた項目だけ（larubot の直す口：送られなかった項目は変えない。30 回目の予定は「始まりだけ変えたら、長さはそのまま」）。
 * はじめの値と比べる。消した値（空・null）も、変えた項目として送る
 */
export function changedBody(fields: Field[], values: Values): Values {
  const before = bodyOf(fields, initialValues(fields));
  const now = bodyOf(fields, values);
  const out: Values = {};
  for (const [k, v] of Object.entries(now)) if (JSON.stringify(v) !== JSON.stringify(before[k] ?? null)) out[k] = v;
  return out;
}

/**
 * AI へ送り始める欄（ai の印のある切り替え）を、この保存でオンにするか。was：いまの値（新しく作るときは null）。
 * もともとオンのままの保存では聞かない（いまも、会社の設定のとおりに動いているため）
 */
export function startsAi(fields: Field[], values: Values, was: Values | null): boolean {
  return fields.some((f) => {
    if (f.readonly || !isShown(f, values)) return false;
    const v = values[f.key], before = was?.[f.key];
    if (f.type === 'toggle') return f.ai === true && v === true && before !== true;
    if (f.type === 'group') return startsAi(f.fields, (obj(v) as Values | null) ?? {}, obj(before) as Values | null);
    if (f.type === 'repeat') {
      const old = Array.isArray(before) ? (before as Values[]) : [];
      return (Array.isArray(v) ? (v as Values[]) : []).some((row, i) => {
        const id = rowId(f.fields, row);
        return startsAi(f.fields, row, (id === null ? old[i] : old.find((x) => rowId(f.fields, x) === id)) ?? null);
      });
    }
    return false;
  });
}

/** 変えたか（はじめの値と比べる。項目の並びが同じなら、文字にして比べられる） */
export function isDirty(fields: Field[], values: Values): boolean {
  return JSON.stringify(bodyOf(fields, initialValues(fields))) !== JSON.stringify(bodyOf(fields, values));
}

/* ── ブロック ── */
const TALK: Record<string, TalkMessage['who']> = { visitor: 'them', caller: 'them', customer: 'them', user: 'them', them: 'them', ai: 'ai', assistant: 'ai', bot: 'ai', staff: 'staff', agent: 'staff', operator: 'staff' };
function parseRow(cid: Scope, v: unknown): Row | null {
  const o = obj(v);
  const id = o ? str(o.id, ID_MAX) : null;
  const title = o ? str(o.title, 200) : null;
  if (!o || !id || !title) return null;
  const b = obj(o.badge);
  const badgeText = b ? str(b.text, 24) : null;
  return {
    id, title,
    sub: str(o.sub, 300),
    meta: str(o.meta, 40),
    badge: badgeText ? { text: badgeText, tone: oneOf(b?.tone, ['solid', 'soft', 'line'] as const, 'soft') } : null,
    unread: o.unread === true,
    open: parseRef(o.open, cid),
    press: parseAction(cid, o.press),
    actions: actions(cid, o.actions, 6),
  };
}

export function parseBlock(cid: Scope, v: unknown): Block | null {
  const o = obj(v);
  if (!o) return null;
  const title = str(o.title, 80);
  switch (String(o.type ?? '')) {
    case 'note': {
      const t = str(o.text, 1200);
      return t ? { type: 'note', title, tone: oneOf(o.tone, ['info', 'warn', 'ok'] as const, 'info'), text: t, action: parseAction(cid, o.action) } : null;
    }
    case 'stats': {
      const items = arr(o.items).flatMap((x) => { const s = obj(x); const label = s ? str(s.label, 30) : null; const value = s ? str(s.value, 20) : null; const open = s ? parseRef(s.open, cid) : null; return s && label && value !== null ? [{ label, value, hint: str(s.hint, 60), ...(open ? { open } : {}) }] : []; }).slice(0, 8);
      return items.length ? { type: 'stats', title, items } : null;
    }
    case 'kv': {
      const rows = arr(o.rows).flatMap((x) => { const r = obj(x); const label = r ? str(r.label, 60) : null; const value = r ? str(r.value, 1200) : null; return r && label && value ? [{ label, value, kind: oneOf(r.kind, ['text', 'tel', 'email', 'url', 'date', 'datetime', 'badge'] as const, 'text') }] : []; }).slice(0, 60);
      return rows.length ? { type: 'kv', title, rows } : null;
    }
    case 'form': {
      const id = str(o.id, 60);
      const fields = parseFields(arr(o.fields), 0);
      if (!id || !fields.length) return null;
      const s = obj(o.submit);
      const path = s ? appPath(cid, s.path) : null;
      const method = String(s?.method ?? 'PUT').toUpperCase() as Method;
      const submit = s && path && METHODS.includes(method) && method !== 'GET' ? { label: str(s.label, 30) ?? '保存する', method, path, confirm: parseConfirm(s.confirm),
        ...(s.ai === true ? { ai: true as const } : {}) } : null;
      return { type: 'form', title, id, help: str(o.help, 600), fields, unsaved: str(o.unsaved, 60), submit };
    }
    case 'list': {
      const id = str(o.id, 60);
      if (!id || !Array.isArray(o.items)) return null;
      const counts: Record<string, number> = {};
      const c = obj(o.counts);
      if (c) for (const [k, n] of Object.entries(c)) { const x = count(n); if (x !== null && /^[a-z_]{1,30}$/.test(k)) counts[k] = x; }
      const filters = arr(o.filters).flatMap((x) => {
        const f = obj(x);
        if (!f || typeof f.key !== 'string' || !KEY.test(f.key)) return [];
        const options = arr(f.options).flatMap((y) => { const p = obj(y); const value = p ? optValue(p.value) : null; const label = p ? str(p.label, 30) : null; return value !== null && label ? [{ value, label }] : []; }).slice(0, 12);
        if (options.length < 2) return [];
        const value = optValue(f.value);
        return [{ key: f.key, label: str(f.label, 30), options, value: value !== null && options.some((p) => p.value === value) ? value : options[0].value }];
      }).slice(0, 3);
      const se = obj(o.search);
      return {
        type: 'list', title, id,
        items: o.items.flatMap((x) => { const r = parseRow(cid, x); return r ? [r] : []; }).slice(0, 100),
        next: str(o.next, 2000),
        counts, filters,
        search: se && typeof se.key === 'string' && KEY.test(se.key) ? { key: se.key, placeholder: str(se.placeholder, 60), value: text(se.value, 100) } : null,
        empty: str(o.empty, 200),
        add: parseAction(cid, o.add),
        bulk: actions(cid, o.bulk, 4).filter((a) => a.call !== null),
        ...(o.look === 'grid' ? { grid: true } : {}),
      };
    }
    case 'text': { const t = str(o.text, 6000); return t ? { type: 'text', title, text: t } : null; }
    case 'html': return typeof o.html === 'string' && o.html.trim() ? { type: 'html', title, html: o.html.slice(0, 400_000) } : null;
    case 'talk': {
      const messages = arr(o.messages).flatMap((x) => { const m = obj(x); const t = m ? str(m.text, 4000) : null; return m && t ? [{ who: TALK[String(m.who ?? '').toLowerCase()] ?? 'them', text: t, at: iso(m.at), by: str(m.by, 60), image: httpsUrl(m.image) }] : []; }).slice(-500);
      return messages.length ? { type: 'talk', title, messages } : null;
    }
    case 'copy': { const t = typeof o.text === 'string' && o.text.trim() ? o.text.slice(0, 8000) : null; return t ? { type: 'copy', title, label: str(o.label, 60), text: t, help: str(o.help, 400), share: o.share === true } : null; }
    case 'audio': {
      const items = arr(o.items).flatMap((x) => { const a = obj(x); const label = a ? str(a.label, 60) : null; const url = a ? httpsUrl(a.url) : null; return label && url ? [{ label, url }] : []; }).slice(0, 30);
      return items.length ? { type: 'audio', title, items } : null;
    }
    case 'chart': {
      const labels = arr(o.labels).map((x) => str(x, 20) ?? '').slice(0, 60);
      const series = arr(o.series).flatMap((x) => {
        const s = obj(x);
        const values = s ? arr(s.values).map((n) => num(n) ?? 0).slice(0, labels.length) : [];
        return s && values.length === labels.length && labels.length ? [{ label: str(s.label, 30) ?? '', values }] : [];
      }).slice(0, 4);
      return series.length ? { type: 'chart', title, kind: o.kind === 'line' ? 'line' : 'bar', labels, series, unit: str(o.unit, 10) } : null;
    }
    case 'steps': {
      const items = arr(o.items).flatMap((x) => { const s = obj(x); const t = s ? str(s.title, 80) : null; return s && t ? [{ title: t, text: str(s.text, 600), done: s.done === true, action: parseAction(cid, s.action) }] : []; }).slice(0, 30);
      return items.length ? { type: 'steps', title, marks: o.marks === 'check' ? 'check' : 'number', items } : null;
    }
    case 'calendar': {
      const month = ymOf(o.month);
      if (!month) return null;
      const days = arr(o.days).flatMap((x) => { const d = obj(x); const date = d ? ymdOf(d.date) : null; return d && date ? [{ date, state: str(d.state, 12), count: count(d.count), label: str(d.label, 12) }] : []; }).slice(0, 62);
      const nav = 'prev' in o || 'next' in o ? { prev: ymOf(o.prev), next: ymOf(o.next) } : null;
      return { type: 'calendar', title, month, days, open: parseRef(o.open, cid), value: ymdOf(o.value), min: ymdOf(o.min), max: ymdOf(o.max), today: ymdOf(o.today), nav };
    }
    case 'image': { const url = httpsUrl(o.url); return url ? { type: 'image', title, url, alt: str(o.alt, 120) ?? '' } : null; }
    case 'buttons': {
      const items = actions(cid, o.items, 6);
      return items.length ? { type: 'buttons', title, items } : null;
    }
    case 'tabs': {
      if (typeof o.key !== 'string' || !KEY.test(o.key)) return null;
      const options = arr(o.options).flatMap((y) => { const p = obj(y); const value = p ? optValue(p.value) : null; const label = p ? str(p.label, 30) : null; return value !== null && label ? [{ value, label }] : []; }).slice(0, 6);
      if (options.length < 2) return null;
      const value = optValue(o.value);
      return { type: 'tabs', title, key: o.key, label: str(o.label, 30), options, value: value !== null && options.some((p) => p.value === value) ? value : options[0].value };
    }
    case 'heat': {
      const pct = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null);
      const points = arr(o.points).flatMap((x): Array<[number, number]> => { const a = Array.isArray(x) ? x : []; const px = pct(a[0]); const py = pct(a[1]); return px === null || py === null ? [] : [[px, py]]; }).slice(0, 3000);
      return points.length ? { type: 'heat', title, points, caption: str(o.caption, 300) } : null;
    }
    case 'qr': { const t = typeof o.text === 'string' ? o.text.trim() : ''; return t && t.length <= 600 ? { type: 'qr', title, text: t, caption: str(o.caption, 300) } : null; }
    case 'card': {
      if (typeof cid === 'string') return null;   // HP の記述だけ
      const heading = str(o.heading, 60), [action] = actions(cid, [o.action], 1);
      if (!heading || !action || typeof o.id !== 'string' || !KEY.test(o.id)) return null;
      const lines = arr(o.points).flatMap((x) => { const t = str(x, 80); return t ? [t] : []; }).slice(0, 5);
      const images = arr(o.images).flatMap((x) => { const u = httpsUrl(x) ?? (cid.urls === 'any' && typeof x === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2):\d+\//.test(x) ? x : null); return u ? [u] : []; }).slice(0, 3);
      return { type: 'card', title: null, id: o.id, eyebrow: str(o.eyebrow, 40), heading, text: str(o.text, 300), points: lines, images, action, note: str(o.note, 200) };
    }
    default:
      return null;
  }
}

export function parseScreen(cid: Scope, v: unknown): Screen | null {
  const o = obj(v);
  const title = o ? str(o.title, 60) : null;
  if (!o || !title || !Array.isArray(o.blocks)) return null;
  const seen = new Set<string>();
  const blocks = o.blocks.flatMap((x) => {
    const b = parseBlock(cid, x);
    if (!b) return [];
    // 入力のまとまり・一覧の名前（id）は、画面の中で 1 つだけ
    if (b.type === 'form' || b.type === 'list') { if (seen.has(`${b.type}:${b.id}`)) return []; seen.add(`${b.type}:${b.id}`); }
    return [b];
  }).slice(0, 80);
  const above = typeof cid === 'string' ? null : obj(o.up), upTo = above ? parseRef(above.open, cid) : null;
  return { screen: str(o.screen, 80) ?? '', title, sub: str(o.sub, 400), sample: o.sample === true, blocks, actions: actions(cid, o.actions, 4), ...(upTo ? { up: { label: str(above!.label, 30) ?? '前の画面', open: upTo } } : {}) };
}

const MENU_SERVICES: readonly MenuService[] = ['call', 'bot', 'seo', 'account'];
function parseMenuItem(v: unknown): MenuItem | null {
  const it = obj(v);
  const title = it ? str(it.title, 60) : null;
  if (!it || !title || typeof it.screen !== 'string' || !SCREEN.test(it.screen)) return null;
  const locked = obj(it.locked);
  const words = str(it.words, 600);
  return { screen: it.screen, title, sub: str(it.sub, 120), badge: count(it.badge), locked: locked ? { reason: str(locked.reason, 200) ?? 'いまのプランでは使えません。' } : null, ...(words ? { words } : {}) };
}
export function parseMenu(v: unknown): Menu | null {
  const o = obj(v);
  if (!o || !Array.isArray(o.services)) return null;
  const seen = new Set<string>();
  const services = o.services.flatMap((x) => {
    const s = obj(x);
    const service = s ? (String(s.service ?? '') as MenuService) : null;
    if (!s || !service || !MENU_SERVICES.includes(service) || seen.has(service)) return [];
    seen.add(service);
    const groups = arr(s.groups).flatMap((g) => {
      const gg = obj(g);
      if (!gg) return [];
      const items = arr(gg.items).flatMap((i) => { const it = parseMenuItem(i); return it ? [it] : []; }).slice(0, 40);
      return items.length ? [{ title: str(gg.title, 40), items }] : [];
    }).slice(0, 12);
    return [{ service, groups }];
  });
  // メニューにもある画面は、二重に出さない
  const listed = new Set(services.flatMap((s) => s.groups.flatMap((g) => g.items.map((i) => i.screen))));
  const search = arr(o.search).flatMap((x) => {
    const service = String(obj(x)?.service ?? '') as MenuService;
    const item = MENU_SERVICES.includes(service) ? parseMenuItem(x) : null;
    if (!item || listed.has(item.screen)) return [];
    listed.add(item.screen);
    return [{ service, item }];
  }).slice(0, 100);
  return { sampleCompany: o.sample_company === true, services, ...(search.length ? { search } : {}) };
}

/* ── 通信 ── */
export function createLaruScreens(request: ScreenRequest) {
  const base = (cid: Scope) => (rootOf(cid) ?? '/').replace(/\/$/, '');
  const fail = (r: HttpResult, missing: 'unavailable' | 'gone'): FormFail => {
    const desc = typeof r.data?.error_description === 'string' ? plainWords(r.data.error_description.trim().slice(0, 300)) : '';
    if (r.status === 404 || r.status === 405 || r.status === 501) {
      return missing === 'unavailable' ? { ok: false, reason: 'unavailable', message: desc } : { ok: false, reason: 'error', message: desc || '見つかりませんでした（消されたか、見られなくなっています）。' };
    }
    if (r.status === 403) return { ok: false, reason: 'denied', message: desc || 'この会社では、いまこの画面を使えません。' };
    if (r.status === 401) return { ok: false, reason: 'error', message: 'もう一度ログインしてください。' };
    if (r.status === 429) return { ok: false, reason: 'error', message: desc || '回数が多すぎます。少し待ってからお試しください。' };
    if (r.status === 400 || r.status === 409 || r.status === 422) {
      const f = obj(r.data?.fields);
      const fields: Record<string, string> = {};
      if (f) for (const [k, m] of Object.entries(f).slice(0, 100)) { const s = str(m, 200); if (s && /^[A-Za-z0-9_.-]{1,120}$/.test(k)) fields[k] = plainWords(s); }
      return { ok: false, reason: 'error', message: desc || (Object.keys(fields).length ? '入力を確かめてください。' : 'できませんでした。もう一度お試しください。'), ...(Object.keys(fields).length ? { fields } : {}) };
    }
    return { ok: false, reason: 'error', message: desc || '読み込めませんでした。時間をおいて開き直してください。' };
  };
  async function send(method: Method, path: string, json?: Record<string, unknown>): Promise<HttpResult | DataFail> {
    try {
      return await request(method, path, json);
    } catch (e) {
      if (e instanceof LaruAuthError && e.code === 'login_required') return { ok: false, reason: 'error', message: 'もう一度ログインしてください。', relogin: true };
      return { ok: false, reason: 'error', message: '通信できませんでした。電波の良い所で、もう一度お試しください。', offline: true };
    }
  }
  const isFail = (r: HttpResult | DataFail): r is DataFail => (r as DataFail).ok === false;
  const UNREADABLE: DataFail = { ok: false, reason: 'error', message: '読み取れませんでした。時間をおいて開き直してください。' };

  return {
    async menu(cid: Scope): Promise<DataResult<Menu>> {
      if (!rootOf(cid)) return UNREADABLE;
      const r = await send('GET', `${base(cid)}/menu`);
      if (isFail(r)) return r;
      if (r.status !== 200 || !r.data) return fail(r, 'unavailable');
      const m = parseMenu(r.data);
      return m ? { ok: true, value: m } : UNREADABLE;
    },
    /** 画面の記述。params：行き先の値（id など）と、続き（before）・さがす（q）・しぼり込み */
    async screen(cid: Scope, screen: string, params: Record<string, string | null | undefined> = {}): Promise<DataResult<Screen>> {
      if (!SCREEN.test(screen) || !rootOf(cid)) return UNREADABLE;
      const q = new URLSearchParams();
      // 空の値も送る（しぼり込みの「すべて」：larubot の案件は、stage が無いと「最初の進行中の段」、空なら「すべて」。29 回目）
      for (const [k, v] of Object.entries(params)) if (KEY.test(k) && v !== undefined && v !== null) q.set(k, String(v).slice(0, 2000));
      const qs = q.toString();
      const r = await send('GET', `${base(cid)}/screens/${encodeURIComponent(screen)}${qs ? `?${qs}` : ''}`);
      if (isFail(r)) return r;
      if (r.status !== 200 || !r.data) return fail(r, 'gone');
      const s = parseScreen(cid, r.data);
      return s ? { ok: true, value: s } : UNREADABLE;
    },
    /** 保存・実行。答えの screen は、そのあとの画面の記述（無ければ、画面が読み直す） */
    async run(cid: Scope, call: { method: Method; path: string }, json: Record<string, unknown>): Promise<RunResult> {
      const path = appPath(cid, call.path);
      if (!path || call.method === 'GET') return { ok: false, reason: 'error', message: 'この操作は、いまは使えません。' };
      const r = await send(call.method, path, json);
      if (isFail(r)) return r;
      if (r.status < 200 || r.status > 204) return fail(r, 'gone');
      const d = r.data ?? {};
      return { ok: true, value: { message: str(d.message, 200), screen: d.screen ? parseScreen(cid, d.screen) : null, open: parseRef(d.open, cid), back: d.back === true } };
    },
  };
}
export type LaruScreens = ReturnType<typeof createLaruScreens>;
