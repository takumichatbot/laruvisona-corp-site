/*
  アプリの「画面の記述」（2026-12-17）。

  LARU のアプリは、設定・一覧・道具の画面を「サーバーが JSON で出した記述」から、アプリ自身の部品で組み立てる
  （アプリ側：mobile/src/laru-screens.ts が読み、mobile/src/screens-view.ts が組み立てる）。
  電話・チャット・SEO は larubot.tokyo が、HP はこのサーバーが出す。形は同じ（LARU HP 側から larubot 側への 003 の 3 章）。

  ここは、このサーバーが出すときの型（送る形）と、小さな道具だけ。
  ・鍵の名前は、アプリが読む名前のまま（show_if・max_lines・item_label・add_label・file_id・max_mb）
  ・呼べる口は /api/app/ の下だけ（アプリは、それ以外の道が書いてある押せるものを出さない）
  ・文言は、Web の管理画面と同じ言葉を使う（アプリでは作らない）
*/

export type Method = 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type PlanService = 'call' | 'bot' | 'seo' | 'hp';
/** アプリが自分の画面で開くもの（HP：編集・プレビュー） */
export type NativeTarget = 'hp.editor' | 'hp.preview' | 'hp.new-site';

/** 行き先 */
export type Ref =
  | { screen: string; params?: Record<string, string> }
  /** focus（hp.editor）：開いたときに出す所。photo＝最初の画面の写真・example＝例文が残っている最初の欄。知らない版のアプリは、いちばん上から出す */
  | { native: NativeTarget; id: string; focus?: string }
  | { tel: string }
  | { plans: PlanService }
  /** 外のページ（公開したサイト・決済の手続きなど）。https だけ。アプリの中のブラウザで開く */
  | { url: string }
  /** 電話・チャット・SEO の画面（larubot が出す記述）。画面の記述の版 4 から（前のアプリでは、この行き先の付いたボタンは出ない）。account（会社の設定・チーム）は版 6 から */
  | { laru: { service: 'call' | 'chat' | 'seo' | 'account'; screen: string; params?: Record<string, string> } }
  /**
   * ほかの会社に切り替えてから開く（エージェンシーのクライアントの会社。2026-12-27）。then が無ければ、その会社のホーム。画面の記述の版 6 から（COMPANY_VER）。
   * アプリは larubot の札を切り替える：電話・チャット・SEO のタブも、その会社のものになる
   */
  | { company: string; then?: Exclude<Ref, { company: string }> };
/** 行き先に「会社を切り替えて開く」を使える版 */
export const COMPANY_VER = 6;

/** 写真の、端末のほかの選び方。stock：写真素材（Unsplash）、ai：AI で作る、site：いまのホームページから取り込む。2026-12-22 */
export type PhotoSource = 'stock' | 'ai' | 'site';
export type PhotoAspect = '16:9' | '4:3' | '1:1';
export type Option = { value: string; label: string; help?: string };
type FieldBase = {
  key: string; label: string; help?: string; required?: boolean; readonly?: boolean;
  /** 同じまとまりの、ほかの項目が、その値のときだけ出す */
  show_if?: { key: string; in: string[] };
  /** ふだんは触らない項目（行き先の URL・色・高さなど）。アプリは、フォームのいちばん下の「くわしい設定」にたたむ（知らない版のアプリでは、ふつうに出る。2026-12-22） */
  fine?: boolean;
};
export type Field = FieldBase & (
  | { type: 'text'; value?: string; max?: number; placeholder?: string; input?: 'text' | 'tel' | 'email' | 'url' }
  | { type: 'textarea'; value?: string; max?: number; placeholder?: string; lines?: boolean; max_lines?: number; suggest?: Array<{ label: string; value: string }> }
  | { type: 'number'; value?: number | null; min?: number; max?: number; step?: number; unit?: string }
  | { type: 'toggle'; value?: boolean }
  | { type: 'select' | 'radio'; value?: string | null; options: Option[] }
  | { type: 'multi'; value?: string[]; options: Option[] }
  | { type: 'time' | 'date' | 'datetime'; value?: string | null; min?: string; max?: string }
  | { type: 'color'; value?: string | null }
  | { type: 'secret'; set?: boolean; placeholder?: string }
  /** sources：端末の写真のほかに選べる所（image だけ。アプリの「ほかの選び方」）。industry：写真素材で初めに出す言葉を決める業種、aspect：AI で作る写真の形 */
  | { type: 'image' | 'file'; file_id?: string | null; url?: string | null; accept?: string; max_mb?: number; sources?: PhotoSource[]; industry?: string; aspect?: PhotoAspect }
  | { type: 'richtext'; value?: string; max?: number }
  | { type: 'group'; fields: Field[] }
  /** compact：1 件を 1 行に並べる（時間帯の「開始・終了」など、短い項目が 2〜3 個のとき） */
  | { type: 'repeat'; fields: Field[]; value?: Array<Record<string, unknown>>; item_label?: string; add_label?: string; min?: number; max?: number; compact?: boolean; empty?: string }
);

export type Action = {
  id?: string; label: string; style?: 'primary' | 'secondary' | 'danger';
  /** show：フォームを送る前の確かめに、入れた内容を出す項目の key（ラベルと値。知らない版のアプリでは、文だけ。2026-12-27） */
  confirm?: string | { title?: string; text: string; ok?: string; show?: string[] };
  method?: Method; path?: string; body?: Record<string, unknown>;
  /** 押したときに聞く項目（答えは values で届く） */
  input?: Field[];
  open?: Ref;
  then?: 'reload' | 'back';
  /** 内容を外部の AI の会社へ送る操作。アプリは、押した人が「AI に送る内容」に同意しているかを、先に確かめる（2026-12-22） */
  ai?: boolean;
};

export type Badge = { text: string; tone?: 'solid' | 'soft' | 'line' };
/** press：行を押したときに、そのまま行う操作（空き時間を選ぶ、など）。open と両方あるときは、open を使う */
export type Row = { id: string; title: string; sub?: string; meta?: string; badge?: Badge; unread?: boolean; open?: Ref; press?: Action; actions?: Action[] };
export type Filter = { key: string; label?: string; options: Array<{ value: string; label: string }>; value: string };
export type KvKind = 'text' | 'tel' | 'email' | 'url' | 'date' | 'datetime' | 'badge';

type BlockBase = { title?: string };
export type Block = BlockBase & (
  | { type: 'note'; tone?: 'info' | 'warn' | 'ok'; text: string; action?: Action }
  /** open：数を押したときの行き先（その数の一覧。読まないアプリでは、ただの数のまま） */
  | { type: 'stats'; items: Array<{ label: string; value: string; hint?: string; open?: Ref }> }
  | { type: 'kv'; rows: Array<{ label: string; value: string; kind?: KvKind }> }
  /** submit.confirm：送る前の確かめ（一斉に送る、など。入力の確かめを通ってから、小さな画面で聞く） */
  /** unsaved：入力を変えたときに出す文（書かなければ「保存していない変更があります。」） */
  | { type: 'form'; id: string; help?: string; fields: Field[]; unsaved?: string; submit?: { label?: string; method: Method; path: string; confirm?: Action['confirm']; ai?: boolean } }
  /** look 'grid'：空き時間のように、題だけの行を小さな札で並べる（知らない前の版のアプリは、いつもの縦の並び） */
  | { type: 'list'; look?: 'grid'; id: string; items: Row[]; next?: string | null; counts?: Record<string, number>; filters?: Filter[];
      search?: { key: string; placeholder?: string; value?: string }; empty?: string; add?: Action; bulk?: Action[] }
  | { type: 'text'; text: string }
  | { type: 'html'; html: string }
  | { type: 'talk'; messages: Array<{ who: 'them' | 'ai' | 'staff'; text: string; at?: string | null; by?: string }> }
  /** share：人に送るもの（公開の URL・紹介の文）。端末の共有の画面（LINE・メールなど）を出すボタンも置く。知らない版のアプリでは、コピーだけ（2026-12-28） */
  | { type: 'copy'; label?: string; text: string; help?: string; share?: boolean }
  | { type: 'chart'; kind: 'bar' | 'line'; labels: string[]; series: Array<{ label: string; values: number[] }>; unit?: string }
  /** marks：number＝順に進める手順（既定）、check＝確かめの一覧（済み ✓・まだ ！） */
  | { type: 'steps'; marks?: 'number' | 'check'; items: Array<{ title: string; text?: string; done: boolean; action?: Action }> }
  // today・value：今日と、選んでいる日（日本の日付）。min より前は押せない
  | { type: 'calendar'; month: string; today?: string; value?: string; min?: string; days: Array<{ date: string; state?: string; count?: number; label?: string }>; open?: Ref }
  | { type: 'image'; url: string; alt?: string }
  /** 押せるものの並び（画面の途中に置く） */
  | { type: 'buttons'; items: Action[] }
  /** 切り替え（期間など）。選ぶと、その値（key=value）で同じ画面を読み直す */
  | { type: 'tabs'; key: string; label?: string; value: string; options: Array<{ value: string; label: string }> }
  /** 押された所の濃淡（アプリが描く）。points は [横 %, 縦 %]（0〜100。画面の幅と高さに対する割合） */
  | { type: 'heat'; points: Array<[number, number]>; caption?: string }
  /**
   * 入口のカード：ほかと枠を分けて、別の始め方を案内する（個人の方の「ブログ・アフィリエイト」など）。画面の記述の版 8 から（CARD_VER。前の版では、同じ行き先の一覧を出す）。
   * images は飾りの小さな絵（https。読み上げない）
   */
  | { type: 'card'; id: string; eyebrow?: string; heading: string; text?: string; points?: string[]; images?: string[]; action: Action; note?: string }
  /** QR コード（アプリが描く）。text は、読み取ったときに開く URL など */
  | { type: 'qr'; text: string; caption?: string }
);

/** up：ひとつ上の画面（タブの最初の画面として開いたときも、見出しの左の「戻る」で行ける。サイトのホーム → サイトの一覧）。版 8 から */
export type Screen = { screen: string; title: string; sub?: string; blocks: Block[]; actions?: Action[]; up?: { label: string; open: Ref } };
/** 入口のカード（card）・ひとつ上の画面（up）・HP のタブの最初をサイトの一覧にすることを、アプリが分かる版（2026-12-30） */
export const CARD_VER = 8;
export type MenuItem = { screen: string; title: string; sub?: string; badge?: number; locked?: { reason: string } };
export type MenuGroup = { title?: string; items: MenuItem[] };
export type Menu = { services: Array<{ service: 'hp'; groups: MenuGroup[] }> };
/** 保存・実行の答え。back：終わったら、前の画面へ戻る（送信・追加のあとに、一覧へ戻るとき。戻った画面は読み直す） */
export type Done = { message?: string; screen?: Screen; open?: Ref; back?: boolean };

/** 断り（項目ごとの文も）。投げると、口が JSON の答えにする */
export type FailStatus = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503;
export class AppFail extends Error {
  status: FailStatus;
  description: string;
  extra: { fields?: Record<string, string>; code?: string };
  constructor(status: FailStatus, description: string, extra: { fields?: Record<string, string>; code?: string } = {}) {
    super(description);
    this.status = status;
    this.description = description;
    this.extra = extra;
  }
}
export const invalid = (description: string, fields?: Record<string, string>) => new AppFail(400, description, fields ? { fields } : {});
export const fieldError = (key: string, text: string) => new AppFail(400, '入力を確かめてください。', { fields: { [key]: text } });
export const notFound = (description = '見つかりませんでした（消されたか、見られなくなっています）。') => new AppFail(404, description);

/* ── 道の組み立て ── */
export const APP_BASE = '/api/app';
const query = (q: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
/** 保存・実行の口（/api/app/do/{op}?…） */
export const doPath = (op: string, q: Record<string, string | number | null | undefined> = {}) => `${APP_BASE}/do/${op}${query(q)}`;
export const toScreen = (screen: string, params: Record<string, string | null | undefined> = {}): Ref => {
  const p: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p[k] = v;
  return Object.keys(p).length ? { screen, params: p } : { screen };
};

/* ── 値の読み取り（アプリから届く values） ── */
export type Values = Record<string, unknown>;
export const vText = (v: Values, key: string): string | undefined => (typeof v[key] === 'string' ? (v[key] as string) : undefined);
export const vBool = (v: Values, key: string): boolean | undefined => (typeof v[key] === 'boolean' ? (v[key] as boolean) : undefined);
export const vNum = (v: Values, key: string): number | null | undefined => (v[key] === null ? null : typeof v[key] === 'number' && Number.isFinite(v[key] as number) ? (v[key] as number) : undefined);
export const vList = (v: Values, key: string): string[] | undefined => (Array.isArray(v[key]) ? (v[key] as unknown[]).filter((x): x is string => typeof x === 'string') : undefined);
export const vItems = (v: Values, key: string): Values[] | undefined => (Array.isArray(v[key]) ? (v[key] as unknown[]).filter((x): x is Values => !!x && typeof x === 'object' && !Array.isArray(x)) : undefined);
export const vGroup = (v: Values, key: string): Values | undefined => (v[key] && typeof v[key] === 'object' && !Array.isArray(v[key]) ? (v[key] as Values) : undefined);

/* ── 表示の小さな道具 ── */
const TOKYO = 'Asia/Tokyo';
/** 12/17 14:05（日本の時刻） */
export function shortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('ja-JP', { timeZone: TOKYO, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day} ${p.hour}:${p.minute}`;
}
/** 2026年12月17日（日本の日付） */
export function longDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('ja-JP', { timeZone: TOKYO, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}年${p.month}月${p.day}日`;
}
/** 日本の日付（2026-12-17） */
export function tokyoYmd(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TOKYO, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export const yen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
export const count = (n: number) => n.toLocaleString('ja-JP');
/** 1 行にして、長ければ切る（一覧の小さな文） */
export function oneLine(s: unknown, max = 80): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
/** 本文に出す文字を HTML にする（html のブロックに、利用者の入れた文字を置くとき） */
export function escapeHtml(s: unknown): string {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
