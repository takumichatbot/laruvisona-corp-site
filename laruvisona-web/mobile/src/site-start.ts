/*
  サイトを作りはじめる所の、小さな決まりと部品。2026-12-23
  ・はじめての会社の「HP」のタブに出す紹介（作る手順）
  ・サイト作りの画面の、業種・見せ方の選び方と、できあがりの見本（いま選んでいる内容で、その場で作り直す。通信はしない）
  ・編集の画面の、例文（【例】など）が残っている所の見つけ方
*/
import { contactItems, formVia } from '@/lib/contact-items';
import { BLOCK_DEFS, isPhotoList, type FieldDef } from '@/lib/studio-schema';
import { ALL_INDUSTRIES, cleanTrade, groupedIndustries, industryOf, isBlogWord, OTHER_INDUSTRY, searchIndustries, topIndustries, type Industry } from '@/lib/industries';
import { DESIGN_PRESETS } from '@/lib/site-design';
import { hasPlaceholderText, isPlaceholderText } from '@/lib/placeholder-text';
import { placeholderPlaces, placesText } from '@/lib/publish-readiness';
import { sectionName } from '@/lib/readiness-targets';
import { exportToHTML } from '@/lib/html-export';
import { exampleFor, makeStarterSite } from '@/lib/studio-start';
import type { IntakeAnswers } from '@/lib/studio-schema';
import type { StartSample } from '@/lib/samples/start';
import type { Block, Page } from '@/types/laruHP';
import { h } from './ui';
import { previewPage } from './preview-html';

/** はじめてのサイトができるまで（HP のタブに出す） */
export const FIRST_SITE_STEPS = ['いくつかの質問に答える', '仕事のことを書くと、AI が文章にする', '写真を選んで、見え方を確かめる', '公開する'];

/* ── 選び方 ── */
type Picked = { el: HTMLElement; value: () => string; set: (v: string) => void };
type Option = { value: string; body: Array<Node | string>; name: string; cls?: string };
/** 1 つ選ぶ並び（読み上げでは「ラジオボタン」。左右・上下のキーでも動く） */
function pickOne(o: { label: string; testid: string; cls: string; options: Option[]; value: string; change: (v: string) => void }): Picked & { options: (list: Option[]) => void } {
  let now = o.value, options: Option[] = [], buttons: HTMLElement[] = [];
  const box = h('div', { class: o.cls, role: 'radiogroup', 'aria-label': o.label, 'data-testid': o.testid });
  const paint = () => buttons.forEach((b, i) => {
    const on = options[i].value === now;
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.tabIndex = on || (!now && i === 0) ? 0 : -1;
  });
  const set = (v: string) => { now = v; paint(); };
  box.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = Math.max(0, options.findIndex((x) => x.value === now));
    const next = (i + step + options.length) % options.length;
    buttons[next].click(); buttons[next].focus();
  });
  const fill = (list: Option[]) => {
    options = list;
    buttons = list.map((x) => h('button', { type: 'button', role: 'radio', class: x.cls ?? (o.cls.startsWith('chips') ? 'chip' : undefined), 'data-value': x.value, 'aria-label': x.name, onClick: () => { set(x.value); o.change(x.value); } }, ...x.body));
    box.replaceChildren(...buttons);
    paint();
  };
  fill(o.options);
  return { el: box, value: () => now, set, options: fill };
}

/**
 * 業種（まだ選んでいない状態から始める。業種で、下書きの中身が決まるため）。2026-12-30 から、数が増えたので：
 * はじめは、使う人の多い 8 つ。「もっと見る」で、まとまりごとに全部。さがす欄は、名前・言い換え・読みで探す（lib/industries.ts。Web の制作スタジオと同じ）。
 * 一覧に無い仕事は、書いた言葉のまま作れる（trade）。ブログを探している人には、専用の始め方（blog）を出す
 */
export function industryPicker(change: (v: string) => void, blog: () => void): Picked & { trade: () => string } {
  let now = '', own = '', open = false;
  const box = h('div', { role: 'radiogroup', 'aria-label': '業種', 'data-testid': 'cs-industry' });
  const said = h('p', { class: 'visually-hidden', role: 'status' });
  const input = h('input', { type: 'search', class: 'input menu-search', placeholder: '例：カフェ、エンジニア', 'aria-label': '業種をさがす', enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '40', 'data-testid': 'cs-find' }) as HTMLInputElement;
  const more = h('button', { type: 'button', class: 'link pick-more', 'data-testid': 'cs-more', onClick: () => { open = !open; draw(); } });
  const radios = () => Array.from(box.querySelectorAll<HTMLElement>('[role="radio"]'));
  const pick = (v: string, trade = '') => {
    const folds = open || !!input.value; now = v; own = trade; open = false; input.value = ''; input.blur(); draw(); change(v);
    if (!folds) return;
    // 長い一覧・さがした結果から選んだら、たたむ（次の欄がすぐ下に来る）。選んだ物を、見える所へ出す
    const on = box.querySelector<HTMLElement>('[aria-checked="true"]'), root = box.parentElement;
    if (root && root.getBoundingClientRect().top < 90) root.scrollIntoView({ block: 'start' });
    on?.focus({ preventScroll: true });
  };
  const chip = (x: Pick<Industry, 'value' | 'label'>, trade = '') => {
    const on = now === x.value && own === trade;
    return h('button', { type: 'button', role: 'radio', class: 'chip', 'data-value': x.value, 'aria-checked': on ? 'true' : 'false', 'aria-label': x.label, onClick: () => pick(x.value, trade) }, x.label);
  };
  const chips = (...list: Array<HTMLElement | null>) => h('div', { class: 'chips pick-chips' }, ...list);
  const draw = () => {
    const q = cleanTrade(input.value), top = topIndustries(), mine = own ? chip({ value: OTHER_INDUSTRY, label: own }, own) : null;
    more.hidden = !!q;
    more.textContent = open ? 'よく使う業種だけにする' : `もっと見る（全部で ${ALL_INDUSTRIES.length}）`;
    more.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (q) {
      const found = searchIndustries(q), blogs = isBlogWord(q);
      said.textContent = found.length ? `${found.length} 件見つかりました` : blogs ? 'ブログのサイトを作れます' : '見つかりませんでした。書いた言葉のままで作れます';
      const make = blogs || found.some((x) => x.label === q) ? null : h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', class: 'chip own', 'data-testid': 'cs-own', onClick: () => pick(OTHER_INDUSTRY, q) }, `「${q}」で作る`);
      box.replaceChildren(...(blogs ? [h('button', { type: 'button', class: 'blog-hit', 'data-testid': 'cs-blog', onClick: blog }, h('b', { text: 'ブログ・アフィリエイトのサイトを作る' }), h('span', { text: 'お店や会社でなくても作れます。' }))] : []), chips(...found.map((x) => chip(x)), make));
    } else if (open) box.replaceChildren(...(mine ? [chips(mine)] : []), ...groupedIndustries().flatMap((g) => [h('p', { class: 'pick-group', text: g.label }), chips(...g.items.map((x) => chip(x)))]));
    else { const at = industryOf(now); box.replaceChildren(chips(mine, at && !own && !top.includes(at) ? chip(at) : null, ...top.map((x) => chip(x)))); }
    const all = radios(), on = all.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    all.forEach((b, i) => { b.tabIndex = i === Math.max(0, on) ? 0 : -1; });
  };
  // 左右・上下のキーでも動く（読み上げでは「ラジオボタン」）
  box.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0, all = radios(), at = all.indexOf(document.activeElement as HTMLElement);
    if (!step || at < 0) return;
    e.preventDefault();
    const next = all[(at + step + all.length) % all.length]; all.forEach((b) => { b.tabIndex = b === next ? 0 : -1; }); next.focus();
  });
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();   // ここで return を押しても、まとめて送らない（いちばん近い業種を選ぶ）
    const q = cleanTrade(input.value), found = searchIndustries(q);
    if (found[0]) pick(found[0].value); else if (q && !isBlogWord(q)) pick(OTHER_INDUSTRY, q); else input.blur();
  });
  draw();
  return { el: h('div', { class: 'pick-industry' }, input, said, box, more), value: () => now, trade: () => own, set: (v) => { now = v; own = ''; draw(); } };
}
/** 短い言葉から 1 つ選ぶ */
export const choicePicker = (o: { label: string; testid: string; value: string; options: Array<{ value: string; label: string }>; change: (v: string) => void }): Picked => pickOne({
  label: o.label, testid: o.testid, cls: 'chips pick-chips', value: o.value, change: o.change, options: o.options.map((x) => ({ value: x.value, name: x.label, body: [x.label] })),
});
const FAMILY: Record<string, string> = { mincho: 'serif', kaisei: 'serif' };
type Starts = typeof import('@/lib/samples/start');
let starts: Starts | null = null;
/** 見本のサイトの中身（lib/samples/start.ts）を読んでおく。大きいので、業種を選んだときに読む。読めなくても、いつもの見せ方は選べる */
export const readStarts = async (): Promise<Starts | null> => (starts ??= await import('@/lib/samples/start').catch(() => null));
const SAMPLE = 'sample:';
const swatchOf = (look: { bg: string; ink: string; accent: string }, family: string) => {
  const swatch = h('span', { class: 'look-swatch', 'aria-hidden': 'true' }, 'あ', h('i', {}));
  swatch.style.background = look.bg; swatch.style.color = look.ink; swatch.style.fontFamily = FAMILY[family] ?? 'sans-serif';
  (swatch.lastElementChild as HTMLElement).style.background = look.accent;
  return swatch;
};
/** 見せ方（色と書体の見本つき）。業種に見本のサイトがあれば（industry を呼ぶ）、「見本と同じ形」も選べる */
export function lookPicker(value: string, change: (v: string) => void): Picked & { industry: (id: string) => void } {
  const usual: Option[] = DESIGN_PRESETS.map((p) => ({ value: p.id, name: `${p.name}（${p.note}）`, body: [swatchOf(p.design, p.fontFamily), h('span', { class: 'look-name', text: p.name })] }));
  const row = pickOne({ label: '見せ方', testid: 'cs-look', cls: 'look-row', value, change, options: usual });
  return { ...row, industry: (id) => {
    const s: StartSample | null = starts?.sampleForIndustry(id) ?? null, now = row.value();
    row.options(s ? [{ value: SAMPLE + s.slug, name: `見本「${s.name}」と同じ形（${s.pages} ページ）`, cls: 'look-sample', body: [
      swatchOf({ bg: String(s.design.bg), ink: String(s.design.ink), accent: String(s.design.accent) }, s.fontFamily),
      h('span', { class: 'look-name' }, `見本「${s.name}」と同じ形`, h('small', { text: `${s.pages} ページ。写真・色・書体も同じ` }))] }, ...usual] : usual);
    // 業種を選び直して、その見本が無くなったら、いつもの見せ方に戻す
    if (now.startsWith(SAMPLE) && now !== (s ? SAMPLE + s.slug : '')) { row.set(value); change(value); }
  } };
}
export const lookNote = (id: string): string => (id.startsWith(SAMPLE) ? '見本のサイトと同じページの分け方・写真・色・書体で始めて、言葉をお店のものに替えます。' : DESIGN_PRESETS.find((p) => p.id === id)?.note ?? '');

/** 選んだ見せ方で、はじめのサイトを作る */
export const startSite = (intake: IntakeAnswers, look: string) => (look.startsWith(SAMPLE) ? starts?.makeFromSample(look.slice(SAMPLE.length), intake) : null) ?? makeStarterSite(intake, look);
/** できあがりの見本の HTML。まだ書いていない欄は、その業種の書き方の例で埋める（保存する中身には入れない） */
export function starterPreview(intake: IntakeAnswers, look: string): string {
  const ex = exampleFor(intake.industry);
  const made = startSite({ ...intake, name: intake.name || ex.name, area: intake.area || (intake.name ? '' : ex.area), description: intake.description || ex.description }, look);
  const html = exportToHTML(made.pages, made.pages[0].seo!, { ...made.settings, animLevel: 'none' } as never, made.name);
  return made.pages.length > 1 ? previewPage(html, 0) : html;   // ページがいくつもある形は、最初のページだけを見せる（ほかは、押すと見られる）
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
export const exampleText = (names: string[], pages: string[] = []): string => placesText(names, pages.length > 1 ? 14 : 8, pages);

/* ── ページがいくつもあるサイト（編集の画面で、直すページを選ぶ）── */
/** その節があるページの番号。いま開いているページから探す（節の番号が、ページどうしで重なっている昔のサイトのため）。無ければ -1 */
export function pageOfBlock(pages: ReadonlyArray<{ blocks: ReadonlyArray<{ id: string }> }>, blockId: string, now = 0): number {
  const has = (i: number) => !!pages[i]?.blocks.some((b) => b.id === blockId);
  return has(now) ? now : pages.findIndex((_, i) => has(i));
}
/** 次に例文が残っているページの番号（いまのページの次から、ひと回り）。ほかのページに無ければ -1 */
export function nextExamplePage(pages: Page[], now: number): number {
  for (let k = 1; k < pages.length; k++) { const i = (now + k) % pages.length; if (examplePlaces([pages[i]]).length) return i; }
  return -1;
}
/** ページの呼び名（名前の無いページは「ページ 2」） */
export const pageLabel = (page: { name?: string }, i: number): string => String(page.name ?? '').trim() || `ページ ${i + 1}`;
