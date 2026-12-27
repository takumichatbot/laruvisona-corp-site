/* HP の画面の記述：問い合わせの節の「届け方」と「入れてもらう項目」。2026-12-27（larubot の「Web の返事 13」）

  節の画面（./editor の hp.edit.block）が使う。決まりは lib/contact-items.ts、larubot とのやりとりは /api/sites/[id]/form。
  ・はじめは「メールで受け取る」。項目は、いま出ているものを並べる（直して保存したときに、はじめて節に入る）
  ・「LARUbot とつなぐ」にして保存すると、そのままつなぐ。届いた分とお返事は、LARUbot の画面で見る・直す
  ・「メールで受け取る」に戻すと、LARUbot で直した項目を写す。どちらも、サイトに出るのは公開し直したとき
*/
import type { Block as SiteBlock } from '@/types/laruHP';
import { CHOICE_TYPES, formVia, linkContact, MAX_ITEMS, unlinkContact, type ItemRow } from '@/lib/contact-items';
import { VIA_HELP } from '@/lib/site-form';
import { BLOCK_DEFS, fieldValue, type FieldDef } from '@/lib/studio-schema';
import type { Env, OpEnv } from '../registry';
import { count, doPath, fieldError, shortTime, toScreen, type Block, type Values } from '../wire';
import type { SiteRow } from './common';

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

/** この節で自分で扱う項目（./editor の、ふつうの読み書きにはかけない） */
export const CONTACT_OWN = new Set(['via', 'items']);

/** 節の画面に足すもの。without：出さない項目・locked：いじれない項目 */
export async function contactParts(e: Env, site: SiteRow, block: SiteBlock, write: boolean): Promise<{ top: Block[]; without: Set<string>; locked: Set<string> }> {
  const now = await read(e, site, block.id), linked = formVia(block.data) === 'larubot', top: Block[] = [];
  const without = new Set(now?.available ? [] : ['via', 'hideCredit']), locked = new Set(now?.paid ? [] : ['hideCredit']);
  if (!linked) {
    if (now) {
      top.push({ type: 'kv', rows: [{ label: '届け先', value: now.notify || 'まだありません' }] });
      if (write) top.push({ type: 'buttons', items: [{ label: '届け先を変える', open: toScreen('hp.site', { site: site.id }) }] });
    }
    if (dataOf(block).multiStep && !Array.isArray(dataOf(block).items)) top.push({ type: 'note', tone: 'info', text: 'いまは、3 つの手順に分けた欄です。「入れてもらう項目」を直すと、1 枚の欄になります。' });
    return { top, without, locked };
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
    const to = { laru: { service: 'chat' as const, screen: 'bot.crm.forms' } };
    top.push(laru
      ? { type: 'buttons', items: [{ label: 'フォームの受付を見る', style: 'primary', open: to }, ...(write ? [{ label: '項目・自動のお返事などを直す', open: to }] : [])] }
      : { type: 'note', tone: 'info', text: '届いた分と、項目・自動のお返事は、「チャット」→「メニュー」→「Web フォーム」で見る・直すことができます。' });
  }
  top.push({ type: 'note', tone: 'info', text: VIA_HELP.note });
  return { top, without, locked };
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
export async function contactValues(e: OpEnv, site: SiteRow, block: SiteBlock, values: Values, parse: (f: FieldDef, v: unknown, before: unknown) => unknown): Promise<{ next: SiteBlock; after: (() => Promise<string>) | null }> {
  const was = formVia(block.data), via = values.via === 'larubot' || values.via === 'mail' ? values.via : was, shown = fieldValue(block, ITEMS);
  let data = { ...dataOf(block) };
  if (was === 'mail' && Array.isArray(values.items)) {
    const rows = checked(parse(ITEMS, values.items, shown) as ItemRow[]);
    if (JSON.stringify(rows) !== JSON.stringify(shown)) data = { ...data, items: rows };
  }
  const put = (d: Record<string, unknown>) => ({ ...block, data: d }) as SiteBlock;
  if (via === was) return { next: put(data), after: null };
  const again = site.published ? '公開し直すと、サイトのフォームが替わります。' : 'サイトに出るのは、公開したときからです。';
  if (via === 'larubot') return { next: put(linkContact(data, e.now.getTime().toString(36))), after: () => linkNow(e, site, block.id, `LARUbot とつなぎました。${again}`) };
  const now = await read(e, site, block.id), f = now?.form;
  const kept = !now || now.unavailable ? 'LARUbot で直した項目は、いま読めなかったので、写していません。' : f?.dropped.length ? `「${f.dropped.join('」「')}」は、ふつうのフォームには入れられないので、外しました。` : '';
  return { next: put(unlinkContact(data, f?.items ?? null)), after: async () => `メールで受け取る形に戻しました。${kept}${again}` };
}

/** larubot にフォームを用意する */
export async function linkNow(e: OpEnv, site: SiteRow, block: string, done: string): Promise<string> {
  const r = await e.api('POST', `/api/sites/${site.id}/form`, { block });
  return r.ok ? done : '保存しました。LARUbot とは、まだつながっていません。少し時間をおいて、「もう一度つなぐ」を押してください。';
}
