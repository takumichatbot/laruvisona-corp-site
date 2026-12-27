/*
  サイトを作りはじめる所の、小さな決まりと部品。2026-12-23
  ・はじめての会社の「HP」のタブに出す紹介（作る手順）
  ・サイト作りの画面の、業種・見せ方の選び方と、できあがりの見本（いま選んでいる内容で、その場で作り直す。通信はしない）
  ・編集の画面の、例文（【例】など）が残っている所の見つけ方
*/
import { contactItems, formVia } from '@/lib/contact-items';
import { BLOCK_DEFS, INDUSTRY_CHOICES, isPhotoList, type FieldDef } from '@/lib/studio-schema';
import { DESIGN_PRESETS } from '@/lib/site-design';
import { hasPlaceholderText, isPlaceholderText } from '@/lib/placeholder-text';
import { placeholderPlaces, placesText } from '@/lib/publish-readiness';
import { sectionName } from '@/lib/readiness-targets';
import { exportToHTML } from '@/lib/html-export';
import { exampleFor, makeStarterSite } from '@/lib/studio-start';
import type { IntakeAnswers } from '@/lib/studio-schema';
import type { Block, Page } from '@/types/laruHP';
import { h } from './ui';

/** はじめてのサイトができるまで（HP のタブに出す） */
export const FIRST_SITE_STEPS = ['いくつかの質問に答える', 'お店のことを書くと、AI が文章にする', '写真を選んで、見え方を確かめる', '公開する'];

/* ── 選び方 ── */
type Picked = { el: HTMLElement; value: () => string; set: (v: string) => void };
/** 1 つ選ぶ並び（読み上げでは「ラジオボタン」。左右・上下のキーでも動く） */
function pickOne(o: { label: string; testid: string; cls: string; options: Array<{ value: string; body: Array<Node | string>; name: string }>; value: string; change: (v: string) => void }): Picked {
  let now = o.value;
  const box = h('div', { class: o.cls, role: 'radiogroup', 'aria-label': o.label, 'data-testid': o.testid });
  const buttons = o.options.map((x) => h('button', { type: 'button', role: 'radio', class: o.cls.startsWith('chips') ? 'chip' : undefined, 'data-value': x.value, 'aria-label': x.name, onClick: () => { set(x.value); o.change(x.value); } }, ...x.body));
  const paint = () => buttons.forEach((b, i) => {
    const on = o.options[i].value === now;
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.tabIndex = on || (!now && i === 0) ? 0 : -1;
  });
  const set = (v: string) => { now = v; paint(); };
  box.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = Math.max(0, o.options.findIndex((x) => x.value === now));
    const next = (i + step + o.options.length) % o.options.length;
    buttons[next].click(); buttons[next].focus();
  });
  box.append(...buttons);
  paint();
  return { el: box, value: () => now, set };
}

/** 業種（まだ選んでいない状態から始める。業種で、下書きの中身が決まるため） */
export const industryPicker = (change: (v: string) => void): Picked => pickOne({
  label: '業種', testid: 'cs-industry', cls: 'chips pick-chips', value: '', change,
  options: INDUSTRY_CHOICES.map((x) => ({ value: x.value, name: x.label, body: [x.label] })),
});
/** 短い言葉から 1 つ選ぶ */
export const choicePicker = (o: { label: string; testid: string; value: string; options: Array<{ value: string; label: string }>; change: (v: string) => void }): Picked => pickOne({
  label: o.label, testid: o.testid, cls: 'chips pick-chips', value: o.value, change: o.change, options: o.options.map((x) => ({ value: x.value, name: x.label, body: [x.label] })),
});
const FAMILY: Record<string, string> = { mincho: 'serif', kaisei: 'serif' };
/** 見せ方（色と書体の見本つき） */
export const lookPicker = (value: string, change: (v: string) => void): Picked => pickOne({
  label: '見せ方', testid: 'cs-look', cls: 'look-row', value, change,
  options: DESIGN_PRESETS.map((p) => {
    const swatch = h('span', { class: 'look-swatch', 'aria-hidden': 'true' }, 'あ', h('i', {}));
    swatch.style.background = p.design.bg; swatch.style.color = p.design.ink; swatch.style.fontFamily = FAMILY[p.fontFamily] ?? 'sans-serif';
    (swatch.lastElementChild as HTMLElement).style.background = p.design.accent;
    return { value: p.id, name: `${p.name}（${p.note}）`, body: [swatch, h('span', { class: 'look-name', text: p.name })] };
  }),
});
export const lookNote = (id: string): string => DESIGN_PRESETS.find((p) => p.id === id)?.note ?? '';

/** できあがりの見本の HTML。まだ書いていない欄は、その業種の書き方の例で埋める（保存する中身には入れない） */
export function starterPreview(intake: IntakeAnswers, look: string): string {
  const ex = exampleFor(intake.industry);
  const made = makeStarterSite({ ...intake, name: intake.name || ex.name, area: intake.area || (intake.name ? '' : ex.area), description: intake.description || ex.description }, look);
  return exportToHTML(made.pages, made.pages[0].seo!, { ...made.settings, animLevel: 'none' } as never, made.name);
}

/* ── 編集の画面：節の名前 ── */
/** 節の見出し（「対応内容」など。公開の準備・AI の画面と同じ呼び方）と、節の種類の名前（「商品・サービス」。見出しと同じなら null） */
export function sectionTitle(blocks: Block[], i: number, kind: string): { name: string; kind: string | null } {
  const name = sectionName(blocks, i);
  return { name, kind: name === kind ? null : kind };
}

/* ── 編集の画面：この画面では直せない並び（サービス・流れ・質問・営業時間・写真） ── */
const text = (v: unknown) => (typeof v === 'string' ? v : '');
export type ListPart = { key: string; label: string; count: number; summary: string; example: boolean };
/** 節の中の並びごとに、件数と、はじめの 3 つの名前 */
export function listParts(block: Block): ListPart[] {
  const data = (block.data ?? {}) as Record<string, unknown>;
  // 問い合わせ：届け方（メールで受け取る・LARUbot とつなぐ）と、入れてもらう項目。節の画面（hp.edit.block）で選ぶ・直す。2026-12-27
  if (block.type === 'contact') {
    const names = contactItems(data).map((x) => x.label), linked = formVia(data) === 'larubot';
    return [{ key: 'items', label: '届け方と、入れてもらう項目', count: names.length, example: false,
      summary: linked ? 'LARUbot とつなぐ' : names.length ? `メールで受け取る（${names.slice(0, 3).join('・')}${names.length > 3 ? ' ほか' : ''}）` : 'メールで受け取る（項目がありません）' }];
  }
  return (BLOCK_DEFS[block.type as string]?.fields ?? []).filter((f: FieldDef) => f.type === 'list').map((f: FieldDef) => {
    const rows = Array.isArray(data[f.key]) ? data[f.key] as unknown[] : [];
    const unit = isPhotoList(f) ? '枚' : '件';
    const label = block.type === 'tabs' ? '中身' : f.label.replace(/の一覧$/, '');
    if (block.type === 'hours') {
      const filled = (rows as Array<Record<string, unknown>>).filter((r) => r && (text(r.hours).trim() || r.closed === true));
      return { key: f.key, label: '曜日ごとの時間', count: filled.length, example: !filled.length,
        summary: filled.length ? filled.slice(0, 3).map((r) => `${text(r.day)} ${r.closed === true ? '休み' : text(r.hours)}`).join('・') + (filled.length > 3 ? ' ほか' : '') : 'まだ入っていません' };
    }
    const first = f.item?.find((x) => x.type === 'text' && x.key !== 'icon')?.key;
    const names = rows.map((r) => (r && typeof r === 'object' && first ? text((r as Record<string, unknown>)[first]).replace(/^【例】/, '').trim() : '')).filter(Boolean);
    const summary = names.length ? `${names.slice(0, 3).join('・')}${names.length > 3 ? ' ほか' : ''}` : rows.length ? `${rows.length} ${unit}` : 'まだありません';
    return { key: f.key, label, count: rows.length, summary, example: hasPlaceholderText(rows) };
  });
}
/** 欄に、例文のままの文が入っているか（写真の説明の「見本の写真」の印は、写真の方で知らせる） */
export const isExampleField = (key: string, value: unknown): boolean => !/^(?:alt|bgImageAlt)$/.test(key) && isPlaceholderText(value);
/** 例文のままの所（節の名前。公開の準備・AI の画面と同じ数え方） */
export const examplePlaces = (pages: Page[]): string[] => placeholderPlaces(pages);
/** その場所の名前を並べた文（「対応内容」「営業時間」 ほか 2 か所） */
export const exampleText = (names: string[]): string => placesText(names, 8);
