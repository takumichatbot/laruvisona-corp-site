/* HP の画面の記述：問い合わせの節の「届け方」と「入れてもらう項目」。2026-12-27（larubot の「Web の返事 13」）

  節の画面（./editor の hp.edit.block）が使う。決まりは lib/contact-items.ts、larubot とのやりとりは /api/sites/[id]/form。
  ・はじめは「メールで受け取る」。項目は、いま出ているものを並べる（直して保存したときに、はじめて節に入る）
  ・「LARUbot とつなぐ」にして保存すると、そのままつなぐ。届いた分とお返事は、LARUbot の画面で見る・直す
  ・「メールで受け取る」に戻すと、LARUbot で直した項目を写す。どちらも、サイトに出るのは公開し直したとき
*/
import type { Block as SiteBlock } from '@/types/laruHP';
import { CHOICE_TYPES, formVia, linkContact, MAX_ITEMS, unlinkContact, type ItemRow } from '@/lib/contact-items';
import { siteFormRef } from '@/lib/hp-account/site-form-sync';
import { afterChoices, afterData, afterNote, meetingId, withAfter } from '@/lib/meetings';
import { VIA_HELP } from '@/lib/site-form';
import { BLOCK_DEFS, fieldValue, type FieldDef } from '@/lib/studio-schema';
import type { Env, OpEnv } from '../registry';
import { count, doPath, fieldError, shortTime, toScreen, type Block, type Values } from '../wire';
import type { SiteRow } from './common';
import { openMeetings, readMeetings } from './meeting';

type Answer = {
  available?: boolean; paid?: boolean; notify?: string | null; unavailable?: boolean;
  form?: null | { active: boolean; receipts: { total: number; lastAt: string | null } | null; items: ItemRow[] | null; dropped: string[] };
};
const ITEMS = BLOCK_DEFS.contact.fields.find((f) => f.key === 'items') as FieldDef;
const dataOf = (b: SiteBlock) => (b.data ?? {}) as Record<string, unknown>;
const read = async (e: Env, site: SiteRow, block: string): Promise<Answer | null> => {
  const r = await e.api('GET', `/api/sites/${site.id}/form?block=${encodeURIComponent(block)}`);
  return r.ok ? r.data as Answer : null;
};

type Parse = (f: FieldDef, v: unknown, before: unknown) => unknown;
/** この節で自分で扱う項目（./editor の、ふつうの読み書きにはかけない） */
export const CONTACT_OWN = new Set(['via', 'items', 'afterMeet']);

/** 節の画面に足すもの。linked：つないでいるか・without：出さない項目・locked：いじれない項目・rows：「入れてもらう項目」に出すもの（つないでいて、LARUbot で直してあるとき。null＝HP の項目のまま）・after：「送ってもらったあと」で選べるもの・meet：いま選んである打ち合わせ */
export type ContactParts = { top: Block[]; linked: boolean; without: Set<string>; locked: Set<string>; rows: ItemRow[] | null; after: Array<{ value: string; label: string }>; meet: string };
export async function contactParts(e: Env, site: SiteRow, block: SiteBlock, write: boolean): Promise<ContactParts> {
  const now = await read(e, site, block.id), linked = formVia(block.data) === 'larubot', top: Block[] = [];
  const without = new Set(now?.available ? [] : ['via', 'hideCredit']), locked = new Set(now?.paid ? [] : ['hideCredit']), rows = linked ? now?.form?.items ?? null : null;
  // 送ってもらったあとに、続けて日時を選んでもらう（つないでから選べる。LARUbot の日程調整のリンク）
  const meetings = linked ? await readMeetings(e) : null, after = linked ? afterChoices(meetings?.items ?? [], dataOf(block)) : [], meet = meetingId(afterData(dataOf(block)));
  if (after.length < 2) without.add('afterMeet');
  if (!linked) {
    if (now) {
      top.push({ type: 'kv', rows: [{ label: '届け先', value: now.notify || 'まだありません' }] });
      if (write) top.push({ type: 'buttons', items: [{ label: '届け先を変える', open: toScreen('hp.site', { site: site.id }) }] });
    }
    if (dataOf(block).multiStep && !Array.isArray(dataOf(block).items)) top.push({ type: 'note', tone: 'info', text: 'いまは、3 つの手順に分けた欄です。「入れてもらう項目」を直すと、1 枚の欄になります。' });
    return { top, linked, without, locked, rows, after, meet };
  }
  const f = now?.form, laru = (e.ver ?? 1) >= 4;
  if (!f) {
    top.push({ type: 'note', tone: 'warn', text: !now || now.unavailable ? 'LARUbot とのつながりを、いま確かめられません。少し時間をおいて、この画面を開き直してください。' : 'LARUbot とは、まだつながっていません。それまでは、いままでのフォームで受け付けて、メールで届きます。',
      ...(write && now && !now.unavailable ? { action: { label: 'もう一度つなぐ', method: 'POST' as const, path: doPath('edit.contact.link', { site: site.id, page: e.params.page, block: block.id }), then: 'reload' as const } } : {}) });
  } else {
    top.push({ type: 'kv', title: 'LARUbot とのつながり', rows: [
      { label: '受け付け', value: f.active ? '受け付けています' : site.published ? '公開し直すと、始まります' : 'サイトを公開すると、始まります' },
      ...(f.receipts ? [{ label: '届いた数', value: `${count(f.receipts.total)} 件${f.receipts.lastAt ? `（最後は ${shortTime(f.receipts.lastAt)}）` : ''}` }] : []),
    ] });
    // 直す方は、そのフォームの画面を直接開く（ref：HP が付けた番号。larubot の「Web の返事 14」の 4 章）
    const to = (screen: string, params?: Record<string, string>) => ({ laru: { service: 'chat' as const, screen, ...(params ? { params } : {}) } });
    top.push(laru
      ? { type: 'buttons', items: [{ label: 'フォームの受付を見る', style: 'primary', open: to('bot.crm.forms') }, ...(write ? [{ label: '項目・自動のお返事などを直す', open: to('bot.crm.form', { ref: siteFormRef(site.id, block.id) }) }] : [])] }
      : { type: 'note', tone: 'info', text: '届いた分と、項目・自動のお返事は、「チャット」→「メニュー」→「Web フォーム」で見る・直すことができます。' });
  }
  const next = afterNote(meetings, dataOf(block));
  if (next) top.push({ type: 'note', ...next, ...openMeetings(e) });
  top.push({ type: 'note', tone: 'info', text: VIA_HELP.note });
  return { top, linked, without, locked, rows, after, meet };
}

/** 1 つの項目の出し方（make：ふつうの出し方。own：節の中身の代わりに出すもの） */
export function contactField<T>(c: ContactParts, f: FieldDef, make: (f: FieldDef, own?: Record<string, unknown>) => T): T {
  // 項目：つないでいるあいだだけ、しまう（「メールで受け取る」を選ぶと出てくる）。まだつないでいないときは、「LARUbot とつなぐ」を選んでも出しておく
  // ＝この項目でフォームを作る。アプリは、隠れている項目を送らないので、しまうと、同じ保存で直した分が消える
  if (f.key === 'items') return c.linked ? make(f, c.rows ? { items: c.rows } : undefined) : make({ ...f, showIf: undefined });
  // 選べる方には、いつ消えるかを添える（選べない方には、選べる条件。studio-schema の hint）
  if (f.key === 'hideCredit' && !c.locked.has(f.key)) return make({ ...f, hint: '公開し直すと、サイトから消えます' });
  if (f.key === 'afterMeet') return make({ ...f, options: c.after }, { afterMeet: c.meet });
  return make(f);
}

/** 項目の並びを確かめる。まるごと空の 1 件は、無かったことにする */
function checked(rows: ItemRow[]): ItemRow[] {
  const out = rows.filter((r) => String(r.label ?? '').trim() || String(r.choices ?? '').trim());
  if (!out.length) throw fieldError('items', '項目を、1 つ以上入れてください。');
  if (out.length > MAX_ITEMS) throw fieldError('items', `${MAX_ITEMS} 件までです。`);
  rows.forEach((r, i) => {
    if (!out.includes(r)) return;
    if (!String(r.label ?? '').trim()) throw fieldError(`items.${i}.label`, '見出しを入れてください。');
    if (CHOICE_TYPES.includes(String(r.type)) && !String(r.choices ?? '').trim()) throw fieldError(`items.${i}.choices`, '選ぶものを、1 行に 1 つ入れてください。');
  });
  return out;
}

/**
 * 届け方と項目を、節に入れる。after：保存したあとに続けてすること（答えに出す文を返す）。無ければ null
 * parse：アプリの値を、制作スタジオと同じ形にする（./editor の parseValue）
 */
export async function contactValues(e: OpEnv, site: SiteRow, block: SiteBlock, values: Values, parse: Parse): Promise<{ next: SiteBlock; after: (() => Promise<string>) | null }> {
  const was = formVia(block.data), via = values.via === 'larubot' || values.via === 'mail' ? values.via : was, shown = fieldValue(block, ITEMS);
  let data = { ...dataOf(block) };
  if (was === 'mail' && Array.isArray(values.items)) {
    const rows = checked(parse(ITEMS, values.items, shown) as ItemRow[]);
    if (JSON.stringify(rows) !== JSON.stringify(shown)) data = { ...data, items: rows };
  }
  const put = (d: Record<string, unknown>) => ({ ...block, data: d }) as SiteBlock;
  if (via === was) return { next: put(via === 'larubot' ? await meetChosen(e, data, values.afterMeet) : data), after: null };
  const again = site.published ? '公開し直すと、サイトのフォームが替わります。' : 'サイトに出るのは、公開したときからです。';
  if (via === 'larubot') return { next: put(linkContact(data, e.now.getTime().toString(36))), after: () => linkNow(e, site, block.id, `LARUbot とつなぎました。${again}`) };
  const now = await read(e, site, block.id), f = now?.form, there = f?.items ?? null;
  const kept = !now || now.unavailable ? 'LARUbot で直した項目は、いま読めなかったので、写していません。' : f?.dropped.length ? `「${f.dropped.join('」「')}」は、ふつうのフォームには入れられないので、外しました。` : '';
  // 「メールで受け取る」を選ぶと、項目の一覧が出る（contactParts の rows）。そこで直してから保存した分は、写したものの上に入れる
  // 戻した印は、直す前の形で付ける（もう一度つないだときに、ここで直した分が LARUbot に届くように）
  const back = unlinkContact(data, there), mine = Array.isArray(values.items) ? edited(values.items, [shown as ItemRow[], there ?? shown as ItemRow[]], parse) : null;
  return { next: put(mine ? { ...back, items: mine } : back), after: async () => `メールで受け取る形に戻しました。${kept}${again}` };
}
/** 「送ってもらったあと」で選んだ打ち合わせを、節に入れる。いま読めないとき：選んであった分は、そのまま（一覧に無い番号は受けない） */
async function meetChosen(e: OpEnv, data: Record<string, unknown>, sent: unknown): Promise<Record<string, unknown>> {
  const was = meetingId(afterData(data)), id = typeof sent === 'string' ? sent : sent === null ? '' : was;
  if (id === was) return data;
  if (!id) return withAfter(data, null);
  const l = (await readMeetings(e))?.items.find((x) => x.id === id);
  if (!l) throw fieldError('afterMeet', '選び直してください。');
  return withAfter(data, l);
}
/** 画面に出していた並び（seen のどれか）から、直してあれば、その並び。直していなければ null */
function edited(sent: unknown[], seen: ItemRow[][], parse: Parse): ItemRow[] | null {
  let out: ItemRow[] | null = null;
  for (const before of seen) {
    out = checked(parse(ITEMS, sent, before) as ItemRow[]);
    if (JSON.stringify(out) === JSON.stringify(before)) return null;
  }
  return out;
}

/** larubot にフォームを用意する */
export async function linkNow(e: OpEnv, site: SiteRow, block: string, done: string): Promise<string> {
  const r = await e.api('POST', `/api/sites/${site.id}/form`, { block });
  return r.ok ? done : '保存しました。LARUbot とは、まだつながっていません。少し時間をおいて、「もう一度つなぐ」を押してください。';
}
