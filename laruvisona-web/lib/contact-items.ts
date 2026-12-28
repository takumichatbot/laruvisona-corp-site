/*
  問い合わせの欄の「入れてもらう項目」。2026-12-27（larubot の「Web の返事 13」：「メールで受け取る」と「LARUbot とつなぐ」の 2 つから選ぶ）
  ・項目は、節の中身の items に入る。無いときは、はじめの 4 つ（お名前・メール・電話・内容）と、以前の編集画面で足した項目
  ・「メールで受け取る」：HP の欄（lib/html-export.ts）が、この項目をそのまま出す
  ・「LARUbot とつなぐ」：つなぐときに、LARUbot のフォームの形にして渡す（toLaruFields）。そのあとは LARUbot の画面で直す。
    戻すときは、向こうで直した項目を写す（fromLaruFields）
*/
type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');

export const ITEM_TYPES = [
  { value: 'name', label: 'お名前' }, { value: 'email', label: 'メールアドレス' }, { value: 'tel', label: '電話番号' },
  { value: 'text', label: '短い文（1 行）' }, { value: 'textarea', label: '長い文' }, { value: 'date', label: '日付' }, { value: 'datetime', label: '日付と時刻' },
  { value: 'select', label: '1 つ選ぶ（一覧から）' }, { value: 'radio', label: '1 つ選ぶ（並べて出す）' }, { value: 'checkbox', label: 'いくつでも選ぶ' }, { value: 'consent', label: '同意の印' },
  { value: 'notice', label: '説明の文（入れてもらう所は無し）' },
] as const;
export type ItemType = (typeof ITEM_TYPES)[number]['value'];
/** 選ぶものが要る種類 */
export const CHOICE_TYPES: string[] = ['select', 'radio', 'checkbox'];
export type ContactItem = {
  label: string; type: ItemType; required: boolean;
  /** 選ぶもの（select・radio・checkbox） */
  choices: string[];
  placeholder: string; help: string;
  /** 同意の印の、読んでもらうページ */
  url: string;
  /** LARUbot のフォームでの名前（戻したあとで、もう一度つないだときに同じ名前になるように） */
  key: string;
  /** この選択のときだけ出す（以前の編集画面の、種別で出る項目・LARUbot で付けた条件）。value：選ぶもの（いくつかのどれかなら、1 行に 1 つ） */
  when?: { key: string; value: string };
};
/** 出す条件の、選ぶもの（このどれかを選んだとき） */
export const whenValues = (w: { value: string }): string[] => w.value.split('\n');
export const MAX_ITEMS = 30;
const TYPES = new Set<string>(ITEM_TYPES.map((t) => t.value));
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const lines = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/\r?\n/)).map((x) => text(x, 100)).filter(Boolean))].slice(0, 30);
const item = (o: Partial<ContactItem> & { label: string; type: ItemType }): ContactItem => ({ required: false, choices: [], placeholder: '', help: '', url: '', key: '', ...o });

/** 編集の画面に出す形（選ぶものは、1 行に 1 つの文） */
export type ItemRow = { label: string; type: string; required: boolean; choices: string; placeholder: string; url: string; [k: string]: unknown };
export const itemRow = (x: ContactItem): ItemRow => ({ label: x.label, type: x.type, required: x.required, choices: x.choices.join('\n'), placeholder: x.placeholder, url: x.url, ...(x.help ? { help: x.help } : {}), ...(x.key ? { key: x.key } : {}), ...(x.when ? { when: x.when } : {}) });

/** 保存してある 1 件を読む。見出しの無いもの・選ぶものの無い「選ぶ」は、出さない（null） */
export function readItem(v: unknown): ContactItem | null {
  const o = objOf(v), w = objOf(o.when), type = String(o.type ?? '');
  const label = text(o.label, type === 'notice' ? 300 : 100);
  if (!TYPES.has(type) || !label) return null;
  const choices = lines(o.choices);
  if (CHOICE_TYPES.includes(type) && !choices.length) return null;
  const url = typeof o.url === 'string' && /^(https?:\/\/|\/(?!\/)|#)/.test(o.url.trim()) ? o.url.trim().slice(0, 500) : '';
  return item({ label, type: type as ItemType, required: o.required === true && type !== 'notice', choices, placeholder: text(o.placeholder, 100), help: text(o.help, 300), url, key: typeof o.key === 'string' && KEY.test(o.key) ? o.key : '',
    ...(typeof w.key === 'string' && KEY.test(w.key) && lines(w.value).length ? { when: { key: w.key, value: lines(w.value).join('\n') } } : {}) });
}

const NAME = item({ label: 'お名前', type: 'name', required: true, placeholder: '山田 花子', key: 'name' });
const EMAIL = item({ label: 'メールアドレス', type: 'email', required: true, placeholder: 'example@example.com', key: 'email' });
const PHONE = item({ label: '電話番号', type: 'tel', placeholder: '090-0000-0000', key: 'phone' });
const MESSAGE = item({ label: 'お問い合わせ内容', type: 'textarea', required: true, placeholder: 'ご相談の内容をお書きください', key: 'message' });
/** 以前の編集画面で足した項目 */
const BUDGET = ['〜5万円', '5〜10万円', '10〜30万円', '30万円以上'];
function oldItem(name: string, key: string, when?: ContactItem['when']): ContactItem {
  const w = when ? { when } : {};
  if (name === 'company') return item({ label: '会社名・屋号', type: 'text', key, ...w });
  if (name === 'date') return item({ label: '希望日時', type: 'datetime', key, ...w });
  if (name === 'budget') return item({ label: 'ご予算', type: 'select', choices: BUDGET, key, ...w });
  if (name === 'prefer_contact') return item({ label: 'ご連絡方法', type: 'select', choices: ['メール', '電話'], key, ...w });
  return item({ label: text(name, 100), type: 'text', key, ...w });
}
/** items を自分で決めているか（決めていなければ、いままでの欄のまま出す） */
export const hasOwnItems = (data: unknown): boolean => Array.isArray(objOf(data).items);
/** この節の、入れてもらう項目 */
export function contactItems(data: unknown): ContactItem[] {
  const d = objOf(data);
  if (Array.isArray(d.items)) {
    const seen = new Set<string>();
    const all = d.items.map(readItem).filter((x): x is ContactItem => !!x).slice(0, MAX_ITEMS).map((x, i) => {
      // 名前は、重ならないように決める（送るときの目印。お店には、見出しで届く）
      let key = x.key || `x${i + 1}`;
      for (let n = 2; seen.has(key); n++) key = `${x.key || `x${i + 1}`}_${n}`;
      seen.add(key);
      return { ...x, key };
    });
    // 種別で出る項目：もとの「種別」や選ぶものを消したら、いつも出す（出てこない項目にしない）
    return all.map(({ when, ...x }) => (when && all.some((s) => s.key === when.key && s.key !== x.key && whenValues(when).some((v) => s.choices.includes(v))) ? { ...x, when } : x));
  }
  const out = [NAME, EMAIL, PHONE];
  const types = lines(d.typeOptions);
  if (types.length) {
    out.push(item({ label: 'お問い合わせ種別', type: 'select', choices: types, key: 'inquiry_type' }));
    let n = 0;
    for (const [value, names] of Object.entries(objOf(d.conditionalFields))) if (types.includes(text(value, 100))) for (const name of lines(names)) out.push(oldItem(name, `cond_${++n}`, { key: 'inquiry_type', value: text(value, 100) }));
  }
  for (const name of lines(d.extraFields)) if (['company', 'date', 'budget', 'prefer_contact'].includes(name)) out.push(oldItem(name, name));
  return [...out, MESSAGE].slice(0, MAX_ITEMS);
}

/* ── 届け方 ── */
export type FormVia = 'mail' | 'larubot';
export const formVia = (data: unknown): FormVia => (objOf(data).via === 'larubot' ? 'larubot' : 'mail');
const digest = (rows: ItemRow[]): string => { let h = 0; for (const c of JSON.stringify(rows)) h = (Math.imul(h, 31) + c.codePointAt(0)!) | 0; return (h >>> 0).toString(36); };
const rowsOf = (data: unknown): ItemRow[] => contactItems(data).map(itemRow);
/**
 * 「LARUbot とつなぐ」にする。stamp：つないだ印（つなぐたびに替わる。替わっていたら、HP の項目を LARUbot に渡す）。
 * 「メールで受け取る」に戻しただけで、項目を直していないときは、前の印に戻す（LARUbot で直した項目・ファイルを付ける項目を、上書きしない）
 */
export function linkContact(data: Obj, stamp: string): Obj {
  const { viaBack, ...d } = data, back = objOf(viaBack);
  const same = typeof back.at === 'string' && back.items === digest(rowsOf(d));
  return { ...d, via: 'larubot', viaAt: same ? back.at : stamp };
}
/** 「メールで受け取る」に戻す。rows：LARUbot で直してあった項目（直していなければ null＝HP の項目のまま） */
export function unlinkContact(data: Obj, rows: ItemRow[] | null): Obj {
  const { via, viaAt, ...d } = data;
  void via;
  const next: Obj = rows ? { ...d, items: rows } : d;
  return { ...next, ...(typeof viaAt === 'string' ? { viaBack: { at: viaAt, items: digest(rowsOf(next)) } } : {}) };
}
/** フォームの下の LARU の名前を消すか（有料プランの方が選べる。公開できるのは有料プランだけなので、書いてあればそのまま使う） */
export const creditOff = (data: unknown): boolean => objOf(data).hideCredit === true;
/** 送ってもらったあとに、続けて日時を選んでもらう打ち合わせ（LARUbot の日程調整のリンクの番号）。無ければ空。larubot の「Web の返事 21」 */
export const meetAfter = (data: unknown): string => { const v = objOf(data).afterMeet; return typeof v === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(v) ? v : ''; };
/** 公開した HTML の <form> に付ける印：つないでいる節の番号・名前を消すか・続けて選んでもらう打ち合わせ */
export const laruMark = (blockId: unknown, data: unknown): string => ` data-lhp-laru="${String(blockId ?? '').replace(/[&<>"']/g, '')}"${creditOff(data) ? ' data-lhp-credit="off"' : ''}${meetAfter(data) ? ` data-lhp-after="${meetAfter(data)}"` : ''}`;

/* ── LARUbot の Web フォームの形（「Web の返事 13」の 4 章・「Web の返事 14」の 3 章） ── */
export type LaruField = {
  key: string; type: string; label: string; required?: true; placeholder?: string; help?: string; options?: string[];
  to?: 'name' | 'email' | 'phone' | 'company'; show_when?: { key: string; values: string[] }; url?: string;
};
const onlyFor = (values: string[]) => `「${values.join('」か「')}」を選んだ方だけ、お書きください。`;
const TYPED = ['name', 'email', 'tel', 'text', 'textarea'];
/** 同意の印の、読んでもらうページ。自分のサイトの中（/ から始まる）は、サイトの URL を付ける */
const fullUrl = (url: string, base: string): string => (/^https?:\/\//.test(url) ? url : url.startsWith('/') && base ? `${base.replace(/\/$/, '')}${url}` : '');

export function toLaruFields(items: ContactItem[], base = ''): LaruField[] {
  return items.map((x, i): LaruField => {
    const to = x.type === 'name' ? 'name' : x.type === 'email' ? 'email' : x.type === 'tel' ? 'phone' : x.type === 'text' && /会社名|屋号|法人名|貴社名/.test(x.label) ? 'company' : undefined;
    // 「その選択のときだけ出す」（show_when）：もとになる項目は、上に並んでいないと断られる。下にあるときは、いつも出して、ひとこと添える
    const values = x.when ? whenValues(x.when) : [], above = x.when && items.slice(0, i).find((s) => s.key === x.when?.key && CHOICE_TYPES.includes(s.type));
    const only = above ? values.filter((v) => above.choices.includes(v)) : [];
    const help = [x.when && !only.length ? onlyFor(values) : '', x.help].filter(Boolean).join(' ');
    const url = x.type === 'consent' ? fullUrl(x.url, base) : '';
    return {
      key: x.key, type: x.type === 'name' ? 'text' : x.type, label: x.label,
      ...(x.required && (!x.when || only.length) ? { required: true as const } : {}), ...(x.placeholder && TYPED.includes(x.type) ? { placeholder: x.placeholder } : {}), ...(help ? { help } : {}),
      ...(CHOICE_TYPES.includes(x.type) ? { options: x.choices } : {}), ...(to ? { to } : {}),
      ...(only.length ? { show_when: { key: x.when!.key, values: only } } : {}), ...(url ? { url } : {}),
    };
  });
}
/**
 * LARUbot の画面で直した項目を、HP の欄の項目に（「メールで受け取る」に戻すとき）。before：いま HP にある項目（渡したときのもの）。
 * HP の欄に無い種類（ファイルを付ける）は入れない＝dropped に見出しを返す
 */
export function fromLaruFields(fields: unknown, before: ContactItem[] = [], base = ''): { items: ItemRow[]; dropped: string[] } {
  const items: ItemRow[] = [], dropped: string[] = [], old = new Map(before.map((x) => [x.key, x]));
  let named = false;
  for (const f of Array.isArray(fields) ? fields.map(objOf) : []) {
    const key = typeof f.key === 'string' ? f.key : '', was = old.get(key), label = text(f.label, 300), type = String(f.type ?? ''), only = objOf(f.show_when);
    if (!label) continue;
    let help = text(f.help, 300), url = f.url, when: ContactItem['when'] = typeof only.key === 'string' && lines(only.values).length ? { key: only.key, value: lines(only.values).join('\n') } : undefined;
    // 渡せなかった条件（もとになる項目が下にある）は、添えたひとことから戻す
    if (!when && was?.when) { const note = onlyFor(whenValues(was.when)); if (help.startsWith(note)) { help = help.slice(note.length).trim(); when = was.when; } }
    if (was?.url && fullUrl(was.url, base) === (typeof url === 'string' ? url : '')) url = was.url;
    // お名前：入れる先が name のもの。無ければ、見出しで見分ける（1 つだけ）
    const isName = type === 'text' && !named && (f.to === 'name' || key === 'name' || /お名前|氏名/.test(label));
    if (isName) named = true;
    // 条件を渡せなかった項目は、「必須」を外して渡してある（HP では、出ているときだけ必須）
    const x = readItem({ label, type: isName ? 'name' : type, required: f.required === true || (!!when && !only.key && was?.required === true), choices: f.options, placeholder: f.placeholder, help, url, key, when });
    if (x) items.push(itemRow(x)); else dropped.push(label);
  }
  return { items: items.slice(0, MAX_ITEMS), dropped };
}
/** 2 つの項目の並びが同じか（LARUbot で何も直していなければ、HP の欄はそのままにする） */
export const sameItems = (a: ItemRow[], b: ItemRow[]): boolean => JSON.stringify(a.map((x) => itemRow(readItem(x) ?? NAME))) === JSON.stringify(b.map((x) => itemRow(readItem(x) ?? NAME)));
