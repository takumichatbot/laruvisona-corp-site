/* HP の画面の記述：サイトの中身（ページ・節・デザイン・AI の文案）。2026-12-17

  アプリの「編集する」（アプリの中の画面）は、1 ページ目の文章と写真をすぐ直すためのもの。
  ここは、Web の制作スタジオ（app/laruHP/studio）と同じことをアプリでするための画面：
  ・ページ：足す・名前と URL・並べ替え・消す
  ・節（ブロック）：足す（種類を選ぶ）・全部の項目（文章・写真・色・選ぶもの・繰り返しの項目）・並べ替え・複製・消す
  ・デザイン：雰囲気（見本）・色の組み合わせ・書体・色・文字と余白・形・写真の見せ方
  ・AI：節の文章の案（/api/ai/section-proposal。スタジオと同じ確かめ。採るかは見てから決める）
  項目と初めの中身は、スタジオと同じ表（lib/studio-schema.ts の BLOCK_DEFS・defaultBlockData）。
  保存はその場で（下書きは持たない）。画面が読んだ版を送り、ほかで変わっていれば 409 で断る。公開は、サイトのホームの「公開」から
*/
import { randomUUID } from 'node:crypto';
import type { Block as SiteBlock, Page } from '@/types/laruHP';
import { BLOCK_DEFS, BLOCK_GUIDES, blockLabel, blockSummary, defaultBlockData, fieldValue, isPhotoList, optionsOf, type FieldDef } from '@/lib/studio-schema';
import { DESIGN_PRESETS, DEFAULT_DESIGN, normalizeDesign, SITE_FONTS, type SiteDesign } from '@/lib/site-design';
import { readableTheme } from '@/lib/readable';
import { STUDIO_PALETTES } from '@/lib/studio-palettes';
import { editStudioBlock } from '@/lib/studio-image';
import { colorRolesOf, ROLE_LABEL, type ColorRole, type RoleKey } from '@/lib/theme-roles';
import { aiFields, applySectionProposal, type SectionProposal } from '@/lib/studio-ai';
import { appOrigin } from '@/lib/public-site-url';
import { mapEmbedUrl, mapPlaceOf, mapSearchUrl } from '@/lib/map-embed';
import { pagePaths } from '@/lib/page-switch';
import { addPage, editPage, PageError, removePage } from '@/lib/site-pages';
import { canWrite, failFrom, need, type Env, type Module, type OpEnv } from '../registry';
import {
  AppFail, doPath, fieldError, notFound, oneLine, toScreen, vText,
  type Action, type Block, type Field, type Screen, type Values,
} from '../wire';
import { bareUrl, loadSite, publicUrl, sObj, sText, type SiteRow } from './common';
import { barRow } from './quick-bar';
import { CONTACT_OWN, contactField, contactParts, contactValues, linkNow } from './contact-form';
import { linkFields, linkValue } from './link-field';
import { photoPlace, type PhotoPlace } from './photo-source';
import { NO_PICKS, picked, withPicks } from '@/lib/affiliate/picks';
import { meetingsLive } from '@/lib/meetings';
import { PRICE_BLOCKS, PRICE_HINT, priceDayApp, priceDayWeb, type PriceDayState } from '@/lib/price-day';
import { faqFromLaru, faqNote, faqPickApp, faqPickWeb, type FaqState } from '@/lib/site-faq';
import { meetingParts, meetingValues } from './meeting';
import { isPlaceType } from './place';
import { AB_CLEAR } from '@/lib/ab-test';

/* ── サイトの中身（ページの並び）。1 ページの古い形（配列）は、アプリの編集と同じく「トップページ」1 枚として扱い、保存は v2 ── */
export type Doc = { pages: Page[]; rest: Record<string, unknown> };
export function docOf(site: SiteRow): Doc {
  const raw = site.blocks_json as unknown;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as { pages?: unknown }).pages)) {
    const { pages, ...rest } = structuredClone(raw) as { pages: Page[] } & Record<string, unknown>;
    return { pages, rest };
  }
  return { pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks: Array.isArray(raw) ? structuredClone(raw) as SiteBlock[] : [] } as Page], rest: {} };
}
const blocksOf = (p: Page): SiteBlock[] => (Array.isArray(p.blocks) ? p.blocks : []);
/** A/B テストの B 案（lib/ab-test.ts と同じ印） */
const isB = (b: SiteBlock) => (b?.data as Record<string, unknown> | undefined)?.abVariant === 'b';

export const CONFLICT = 'ほかの画面か端末で、このサイトが更新されています。画面を読み込み直してから、もう一度お試しください（この変更は保存していません）。';
/** settings：同じ保存で変える設定（settings_json の、書いた鍵だけ） */
export async function saveDoc(e: Env, site: SiteRow, version: string | null, doc: Doc, settings?: Record<string, unknown>): Promise<void> {
  const r = await e.api('PUT', `/api/sites/${site.id}`, { blocks_json: { ...doc.rest, v: 2, pages: doc.pages }, ...(settings ? { settings_json_patch: settings } : {}), ...(version ? { expected_version: version } : {}) });
  if (r.status === 409 && r.data?.code === 'version_conflict') throw new AppFail(409, CONFLICT, { code: 'version_conflict' });
  need(r, 'サイトを保存できませんでした');
}
export const saved = (site: SiteRow, what = '保存しました') => (site.published ? `${what}。公開中のサイトへ反映するには、公開し直してください。` : `${what}。`);

function pageOf(doc: Doc, e: Env): { page: Page; index: number } {
  const index = doc.pages.findIndex((p) => p && p.id === e.params.page);
  if (index < 0) throw notFound('ページが見つかりませんでした（消されたか、ほかの画面で変わっています）。');
  return { page: doc.pages[index], index };
}
function blockOf(page: Page, e: Env): { block: SiteBlock; index: number } {
  const blocks = blocksOf(page);
  const index = blocks.findIndex((b) => b && b.id === e.params.block);
  if (index < 0) throw notFound('節が見つかりませんでした（消されたか、ほかの画面で変わっています）。');
  return { block: blocks[index], index };
}
function needWrite(e: Env) {
  if (!canWrite(e.ctx)) throw new AppFail(403, 'この会社では、閲覧だけができます（直すのは管理者とメンバー）。');
}

/* ── 項目（スタジオの表）を、アプリの項目にする ── */
const HEX = /^#[0-9a-fA-F]{6}$/;
const TEXT_MAX = 2000;
const LONG_MAX = 5000;
const LIST_MAX = 50;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
/** 写真の URL を、アプリで見られる形に（https はそのまま。/ から始まる古い形は、このサイトの URL を付ける） */
function viewUrl(u: string): string | null {
  if (/^https:\/\//.test(u)) return u;
  if (/^\/[^/]/.test(u)) return `${appOrigin()}${u}`;
  return null;
}
/** 文字だけの並び（写真の並び・選べる時間など）の 1 件の項目 */
const stringItem = (f: FieldDef, photo?: PhotoPlace): Field => (isPhotoList(f)
  ? { key: 'value', label: '写真', type: 'image', accept: 'image/*', max_mb: 10, ...(photo ?? {}) }
  : { key: 'value', label: f.label, type: 'text', max: 200 });

function toField(f: FieldDef, value: unknown, ro: boolean, photo?: PhotoPlace): Field {
  const base = { key: f.key, label: f.label, ...(f.hint ? { help: f.hint } : {}), ...(ro ? { readonly: true } : {}), ...(f.showIf ? { show_if: f.showIf } : {}) };
  switch (f.type) {
    case 'text': return { ...base, type: 'text', value: str(value), max: TEXT_MAX, ...(f.placeholder ? { placeholder: f.placeholder } : {}) };
    case 'multiline': return { ...base, type: 'textarea', value: str(value), max: LONG_MAX, ...(f.placeholder ? { placeholder: f.placeholder } : {}) };
    case 'color': return { ...base, type: 'color', value: HEX.test(str(value)) ? str(value) : null };
    case 'image': { const u = str(value); return { ...base, type: 'image', file_id: u || null, url: u ? viewUrl(u) : null, accept: 'image/*', max_mb: 10, ...(photo && !ro ? photo : {}) }; }
    case 'select': {
      const options = optionsOf(f, value).map((o) => ({ value: o.value, label: o.label, ...(o.help ? { help: o.help } : {}) }));
      const v = str(value);
      // 選び先に説明があるものは、説明ごと並べて出す
      return { ...base, type: options.some((o) => o.help) ? 'radio' : 'select', value: options.some((o) => o.value === v) ? v : null, options };
    }
    case 'toggle': return { ...base, type: 'toggle', value: value === true };
    case 'number': {
      const n = typeof value === 'number' ? value : value === '' || value == null ? null : Number(value);
      return { ...base, type: 'number', value: n !== null && Number.isFinite(n) ? n : null, ...(f.min !== undefined ? { min: f.min } : {}), ...(f.max !== undefined ? { max: f.max } : {}) };
    }
    // アフィリエイトの商品・表から選ぶ（選べるものは withPicks が入れる）
    case 'pick': {
      const options = f.options ?? [], on = picked(value, options);
      const help = options.length ? f.hint : NO_PICKS;
      const one = { type: 'select' as const, options };
      return !f.many ? { ...base, help, ...one, value: on[0] ?? null }
        : { ...base, help, type: 'repeat', fields: [{ key: 'value', label: '商品', ...one, value: null }], value: on.map((v, i) => ({ id: `i${i}`, value: v })), add_label: '商品を足す', max: options.length ? 12 : 0 };
    }
    case 'list': {
      const rows = Array.isArray(value) ? value : [];
      if (f.ofStrings) {
        return { ...base, type: 'repeat', fields: [stringItem(f, ro ? undefined : photo)], value: rows.map((x, i) => ({ id: `i${i}`, value: str(x) })), add_label: isPhotoList(f) ? '写真を足す' : '足す', max: LIST_MAX };
      }
      // 1 件の見出しは、名前の欄（アイコンの文字ではなく）。アイコンは、めったに使わないので最後に
      const item = [...(f.item ?? [])].sort((x, y) => Number(x.key === 'icon') - Number(y.key === 'icon'));
      const first = item.find((x) => x.type === 'text' && x.key !== 'icon');
      return {
        ...base, type: 'repeat', fields: item.map((x) => toField(x, f.itemDefault?.[x.key], ro, photo)),   // 値：足した 1 件の、はじめの値
        value: rows.map((x, i) => {
          const o = x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
          return { id: `i${i}`, ...Object.fromEntries(item.map((d) => [d.key, rowValue(d, o[d.key])])) };
        }),
        ...(first ? { item_label: first.key } : {}), add_label: '足す', max: LIST_MAX,
      };
    }
  }
}
/** 繰り返しの 1 件の中の値（アプリの項目の値の形） */
function rowValue(d: FieldDef, v: unknown): unknown {
  if (d.type === 'toggle') return v === true;
  if (d.type === 'number') { const n = typeof v === 'number' ? v : v === '' || v == null ? null : Number(v); return n !== null && Number.isFinite(n) ? n : null; }
  if (d.type === 'color') return HEX.test(str(v)) ? str(v) : null;
  return str(v);
}

/* ── アプリから届いた値を、スタジオの形に戻す（表にある項目だけ。ほかの中身はそのまま） ── */
function cleanText(v: string, max: number, key: string): string {
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  if (t.length > max) throw fieldError(key, `${max} 字までです。`);
  return t;
}
function imageValue(v: unknown, key: string, before?: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof before === 'string' && v === before) return before;   // 変えていない写真は、古い形でもそのまま
  if (typeof v !== 'string' || v.length > 2048) throw fieldError(key, '写真を選び直してください。');
  if (/^https:\/\//.test(v) || /^\/[^/]/.test(v)) return v;
  throw fieldError(key, '写真を選び直してください。');
}
function parseValue(f: FieldDef, v: unknown, key: string, before: unknown): unknown {
  switch (f.type) {
    case 'text': return cleanText(str(v), TEXT_MAX, key);
    case 'multiline': return cleanText(str(v), LONG_MAX, key);
    case 'color': {
      const c = str(v);
      if (!c) return typeof before === 'string' ? before : '';
      if (!HEX.test(c)) throw fieldError(key, '色を選び直してください。');
      return c;
    }
    case 'image': return imageValue(v, key, before);
    case 'select': {
      const s = str(v);
      if (!s) return typeof before === 'string' ? before : '';
      if (!optionsOf(f, before).some((o) => o.value === s)) throw fieldError(key, '選び直してください。');
      return s;
    }
    case 'toggle': return v === true;
    case 'number': {
      if (v === null || v === undefined || v === '') return typeof before === 'number' ? before : null;
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n)) throw fieldError(key, '数で入れてください。');
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) throw fieldError(key, `${f.min ?? ''}〜${f.max ?? ''} の数で入れてください。`);
      return n;
    }
    case 'pick': {
      const on = picked(Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? (x as Values).value : x)) : v, f.options ?? []);
      return f.many ? [...new Set(on)].slice(0, 12) : on[0] ?? '';
    }
    case 'list': {
      if (!Array.isArray(v)) throw fieldError(key, '入れ直してください。');
      const rows = v.filter((x): x is Values => !!x && typeof x === 'object' && !Array.isArray(x));
      if (rows.length > LIST_MAX) throw fieldError(key, `${LIST_MAX} 件までです。`);
      const old = Array.isArray(before) ? before : [];
      if (f.ofStrings) {
        const oldOf = (r: Values) => { const m = typeof r.id === 'string' ? /^i(\d{1,3})$/.exec(r.id) : null; return m ? old[Number(m[1])] : undefined; };
        return rows.map((r) => (isPhotoList(f) ? imageValue(r.value, key, oldOf(r)) : cleanText(str(r.value), 200, key))).filter((x) => x !== '');
      }
      const item = f.item ?? [];
      return rows.map((r) => {
        const m = typeof r.id === 'string' ? /^i(\d{1,3})$/.exec(r.id) : null;
        const prev = m && old[Number(m[1])] && typeof old[Number(m[1])] === 'object' ? old[Number(m[1])] as Record<string, unknown> : null;
        const out: Record<string, unknown> = { ...(prev ?? f.itemDefault ?? {}) };
        for (const d of item) if (Object.hasOwn(r, d.key)) out[d.key] = parseValue(d, r[d.key], key, prev ? prev[d.key] : f.itemDefault?.[d.key]);
        return out;
      });
    }
  }
}

/* ── 色：サイト全体の配色に合わせている欄（lib/theme-roles.ts） ── */
/** その欄が、いまどの色に合わせているか。合わせていなければ null（配色の設定が無いサイトでは、節に入っている色で出る） */
function themeColor(site: SiteRow, block: SiteBlock, key: string): { role: ColorRole; color: string } | null {
  const role = colorRolesOf(block.data as Record<string, unknown>)[key as RoleKey];
  const design = (site.settings_json as Record<string, unknown> | null | undefined)?.design;
  if (!role || !design) return null;
  const color = str(normalizeDesign(design)[role]);
  return HEX.test(color) ? { role, color } : null;
}
/** 画面に出す項目。配色に合わせている色は、いま見えている色を出して、そのことを書く */
function blockField(site: SiteRow, block: SiteBlock, raw: FieldDef, ro: boolean): Field {
  const f = withPicks(raw, site.settings_json);
  const theme = f.type === 'color' ? themeColor(site, block, f.key) : null;
  const field = toField(theme ? { ...f, hint: `いまは、サイト全体の「${ROLE_LABEL[theme.role]}」に合わせています。ここで選ぶと、この節だけの色になります` } : f, theme ? theme.color : fieldValue(block, f), ro, photoPlace(block.type, site.industry));
  return { ...field, ...(FINE_FIELD.test(f.key) ? { fine: true } : {}) };
}
/** ふだんは触らない項目：動く背景・写真の見せ場・色・寄せ・高さ・埋め込みの URL・入力欄の薄い文字（アプリの編集の画面の「くわしい設定」と同じ考え方） */
const FINE_FIELD = /(?:Url|Video|Webm|Position|PositionSp|Color)$|^(?:align|height|placeholder)$/;
/** ボタンの行き先は、何をするかを選ぶ形にする（./link-field） */
const LINK_FIELDS = new Set(['ctaLink', 'buttonLink']);
function linkValues(fields: FieldDef[], values: Values): Values {
  const out: Values = { ...values };
  for (const f of fields) {
    if (!LINK_FIELDS.has(f.key)) continue;
    const v = linkValue(values, f.key);
    if (v === undefined) delete out[f.key]; else out[f.key] = v;
  }
  return out;
}

/* ── 画面 ── */
async function editScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const doc = docOf(site);
  const write = canWrite(e.ctx);
  const n = doc.pages.length;
  const blocks: Block[] = [
    { type: 'note', tone: 'info', text: site.published
      ? 'ここで直した内容は、すぐに保存されます。公開中のサイトへ出すには、サイトのホームの「公開」から公開し直してください。'
      : 'ここで直した内容は、すぐに保存されます。サイトに出すには、サイトのホームの「公開」から公開してください。' },
    {
      type: 'list', id: 'pages', title: 'ページ',
      items: doc.pages.map((p, i) => ({
        id: p.id, title: str(p.name) || '（名前なし）', sub: `${pagePaths(doc.pages)[i]}・節 ${blocksOf(p).length}`,
        open: toScreen('hp.edit.page', { site: site.id, page: p.id }),
        ...(write && n > 1 ? { actions: [
          ...(i > 0 ? [{ label: '上へ', method: 'POST' as const, path: doPath('edit.page.move', { site: site.id, page: p.id, dir: 'up' }), then: 'reload' as const }] : []),
          ...(i < n - 1 ? [{ label: '下へ', method: 'POST' as const, path: doPath('edit.page.move', { site: site.id, page: p.id, dir: 'down' }), then: 'reload' as const }] : []),
        ] } : {}),
      })),
      ...(write ? { add: { label: 'ページを足す', method: 'POST' as const, path: doPath('edit.page.add', { site: site.id }), then: 'reload' as const,
        input: [
          { key: 'name', label: 'ページの名前', type: 'text', required: true, max: 40, placeholder: '例：メニュー' },
          { key: 'path', label: 'ページの URL（英数字とハイフン）', type: 'text', required: true, max: 40, placeholder: '例：menu', help: '公開の URL の後ろに付きます（例：https://…/menu）' },
        ] } } : {}),
    },
    { type: 'list', id: 'design', title: 'サイト全体', items: [
      { id: 'design', title: 'デザイン', sub: '雰囲気・色・書体・文字の大きさ・余白・ボタンの形', open: toScreen('hp.edit.design', { site: site.id }) },
      barRow(site),
      ...(write ? [{ id: 'import', title: 'いまのホームページから取り込む', sub: 'URL を入れると、店の紹介・電話・住所・営業時間・サービスを読み取って入れます', open: toScreen('hp.import', { site: site.id }) }] : []),
    ] },
  ];
  return { screen: 'hp.edit', title: 'ページとデザイン', sub: site.name, blocks };
}

async function pageScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const doc = docOf(site);
  const { page, index } = pageOf(doc, e);
  const write = canWrite(e.ctx);
  const list = blocksOf(page);
  const path = pagePaths(doc.pages)[index];
  const q = { site: site.id, page: page.id };
  const blocks: Block[] = [
    {
      type: 'list', id: 'blocks', title: '節（上から順に）', empty: 'まだ節がありません。「節を足す」から足してください。',
      items: list.map((b, i) => ({
        id: b.id, title: isB(b) ? `${blockLabel(b)}（B 案）` : blockLabel(b), sub: oneLine(blockSummary(b), 40) || undefined,
        open: toScreen('hp.edit.block', { ...q, block: b.id }),
        ...(write ? { actions: [
          ...(i > 0 ? [{ label: '上へ', method: 'POST' as const, path: doPath('edit.block.move', { ...q, block: b.id, dir: 'up' }), then: 'reload' as const }] : []),
          ...(i < list.length - 1 ? [{ label: '下へ', method: 'POST' as const, path: doPath('edit.block.move', { ...q, block: b.id, dir: 'down' }), then: 'reload' as const }] : []),
        ] } : {}),
      })),
      // 節を足す：種類を選んで足し、足した節の画面を開く（戻るとこのページ）
      ...(write ? { add: { label: '節を足す', method: 'POST' as const, path: doPath('edit.block.add', q),
        input: [{ key: 'type', label: '足す節（いちばん下に足します）', type: 'select' as const, required: true, value: null,
          options: Object.entries(BLOCK_DEFS).filter(([type]) => addable(e, type)).map(([type, d]) => ({ value: type, label: d.label, help: d.purpose })) }] } } : {}),
    },
    {
      type: 'form', id: 'page', title: 'このページの設定',
      fields: [
        { key: 'name', label: 'ページの名前', type: 'text', value: str(page.name), required: true, max: 40, readonly: !write },
        { key: 'path', label: 'ページの URL', type: 'text', value: path, max: 41, readonly: !write || index === 0,
          help: index === 0 ? '最初のページは、サイトの URL のままで開きます。' : `英数字とハイフン（例：/menu）。公開すると ${bareUrl(`${publicUrl(site) ?? ''}${path}`)} で開けます。${site.published ? '変えて公開し直すと、前の URL では開けなくなります。' : ''}` },
        { key: 'seoTitle', label: '検索結果に出す題（このページ）', type: 'text', value: str(page.seo?.title), max: 70, readonly: !write },
        { key: 'seoDescription', label: '検索結果に出す説明（このページ）', type: 'textarea', value: str(page.seo?.description), max: 200, readonly: !write },
      ],
      ...(write ? { submit: { label: 'ページの設定を保存', method: 'PUT' as const, path: doPath('edit.page.save', q) } } : {}),
    },
  ];
  if (write && index > 0) {
    blocks.push({ type: 'buttons', items: [{ label: 'このページを消す', style: 'danger', method: 'DELETE', path: doPath('edit.page.delete', q), then: 'back',
      confirm: { title: `「${str(page.name)}」を消しますか？`, text: 'このページの節も消えます。公開中のサイトは、公開し直すまで変わりません。', ok: '消す' } }] });
  }
  return { screen: 'hp.edit.page', title: str(page.name) || 'ページ', sub: site.name, blocks };
}

/**
 * 2026-12-23 に足した節（スライド・写真つきカード・ご利用の流れ・会社概要）。
 * アプリのプレビューは、アプリの中に入っている部品で描く。この 4 つを描けるのは、screens=5 からのアプリ（それより前の版では、プレビューに出ない）。
 * 前の版のアプリには、「節を足す」に出さない（足したのにプレビューに出ない、とならないように）。Web で足してあった節は、直せるようにして、ひとこと添える。
 */
const NEW_PARTS: Readonly<Record<string, number>> = {
  slides: 5, cards: 5, steps: 5, 'info-table': 5,
  // アフィリエイトの商品カード・比べる表（2026-12-28）
  'aff-cards': 7, 'aff-table': 7,
  // 打ち合わせの予約（LARUbot の日程調整。2026-12-28）
  meeting: 7,
};
/** このアプリのプレビューが、その節を描けるか */
const draws = (e: Env, type: string): boolean => (e.ver ?? 1) >= (NEW_PARTS[type] ?? 1);
/** 「節を足す」に出すか（打ち合わせの予約は、larubot の日程調整が使えるようになってから。lib/meetings.ts） */
const addable = (e: Env, type: string): boolean => draws(e, type) && (type !== 'meeting' || meetingsLive());

async function blockScreen(e: Env, o: { draft?: SiteBlock; note?: Block[] } = {}): Promise<Screen> {
  const { site } = await loadSite(e);
  const doc = docOf(site);
  const { page } = pageOf(doc, e);
  const { block, index } = blockOf(page, e);
  const shown = o.draft ?? block;
  const write = canWrite(e.ctx);
  const def = BLOCK_DEFS[block.type];
  const q = { site: site.id, page: page.id, block: block.id };
  const blocks: Block[] = [...(o.note ?? [])];
  // 地図：住所を入れるだけで作れるようにする（埋め込みの URL は、パソコンの Google マップでないと取れない）。いちばん上に置く
  if (block.type === 'map') {
    const url = str((block.data as Record<string, unknown>)?.embedUrl);
    const place = mapPlaceOf(url);
    blocks.push({ type: 'kv', rows: [{ label: '印の場所', value: place ?? (url ? 'Google マップで取った地図' : 'まだありません（住所を入れると、地図ができます）') }] });
    const make: Action[] = write ? [{ label: '住所から地図を作る', style: 'primary', method: 'POST', path: doPath('edit.block.map', q), then: 'reload',
      input: [{ key: 'place', label: '住所・場所の名前', type: 'text', required: true, max: 200, value: place ?? placeOf(site), placeholder: '例：東京都足立区千住1-1-1', help: '番地まで入れると、正しい場所に印が付きます' }] }] : [];
    // プレビューでは地図が動かないので、公開の前に、印の場所を確かめられるようにする
    if (place) make.push({ label: 'Google マップで場所を確かめる', open: { url: mapSearchUrl(place) } });
    if (make.length) blocks.push({ type: 'buttons', items: make });
  }
  if (def) {
    // 問い合わせ：届け方（メールで受け取る・LARUbot とつなぐ）の、いまの様子（./contact-form）
    const contact = block.type === 'contact' ? await contactParts(e, site, block, write) : null;
    if (contact) blocks.push(...contact.top);
    // 打ち合わせの予約：LARUbot の日程調整のリンクから選ぶ（./meeting）
    const meeting = block.type === 'meeting' ? await meetingParts(e, shown) : null;
    if (meeting) blocks.push(...meeting.top);
    blocks.push({
      type: 'form', id: 'block', help: def.purpose,
      fields: def.fields.filter((f) => !contact?.without.has(f.key) && (!f.old || !!(shown.data as Record<string, unknown> | undefined)?.[f.old])).flatMap((f) => (LINK_FIELDS.has(f.key) ? linkFields(site, doc.pages, page, f.key, (shown.data as Record<string, unknown> | undefined)?.[f.key], !write) : [contact ? contactField(contact, f, (g, own) => blockField(site, own ? { ...shown, data: { ...shown.data, ...own } } as SiteBlock : shown, g, !write || contact.locked.has(f.key))) : blockField(site, shown, meeting ? meeting.field(f) : f, !write)])),
      ...(write ? { submit: { label: '保存', method: 'PUT' as const, path: doPath('edit.block.save', q) } } : {}),
      ...(o.draft ? { unsaved: 'AI の案は、まだ保存していません。' } : {}),
    });
    // よくある質問：LARUbot の Q&A から出しているとき、いま出ている質問の数と、選ぶ画面（lib/site-faq.ts）
    if (faqFromLaru(shown)) {
      const r = await e.api('GET', `/api/sites/${site.id}/faq`).catch(() => null), note = faqNote(r?.ok ? r.data as FaqState : null);
      blocks.push({ type: 'note', tone: note.tone, text: note.text, action: { label: '出す質問を選ぶ', open: (e.ver ?? 1) >= 4 ? faqPickApp() : { url: faqPickWeb() } } });
    }
    // 料金を書く節：LARUbot で決めた「料金を変える日」の知らせと、決める画面（lib/price-day.ts）
    if (PRICE_BLOCKS.has(block.type) && e.ctx.scope.mode === 'larubot') {
      const r = await e.api('GET', `/api/sites/${site.id}/price-day?fresh=1`).catch(() => null), day = r?.ok ? r.data as PriceDayState : null;
      if (day?.note) blocks.unshift({ type: 'note', tone: day.note.when === 'after' ? 'warn' : 'info', title: day.note.title, text: day.note.text });
      else if (day?.use) blocks.push({ type: 'note', tone: 'info', text: PRICE_HINT.text, action: { label: PRICE_HINT.label, open: (e.ver ?? 1) >= 4 ? priceDayApp() : { url: priceDayWeb() } } });
    }
    // 中身をほかの画面で用意する節（記事・商品・登録した人・会員・Instagram・空いている時間から選ぶ予約）：その画面へ進めるようにする
    const guide = BLOCK_GUIDES[block.type] ?? (block.type === 'booking'
      ? { text: '「空いている時間から選んでもらう」にするときは、「予約管理」で、営業時間・担当者・メニューを決めて、受け付けを始めます。', label: '予約管理を開く', app: 'hp.booking' } : null);
    if (guide) blocks.push({ type: 'note', tone: 'info', text: guide.text, action: { label: guide.label, open: toScreen(guide.app, { site: site.id }) } });
  } else {
    blocks.push({ type: 'note', tone: 'info', text: 'この節の中身は、パソコンの「これまでの編集画面」で直せます。ここでは、並べ替えと削除ができます。' });
  }
  if (!draws(e, block.type)) {
    blocks.unshift({ type: 'note', tone: 'info', text: 'この節は、公開したページには出ます。このアプリのプレビューに出すには、アプリを最新の版に更新してください。' });
  }
  if (isB(block)) {
    blocks.unshift({ type: 'note', tone: 'info', text: 'この節は B 案です。公開すると、同じ種類の A 案の代わりに、訪問者の半分に出ます。どちらが良いかは「A/Bテスト」の画面で比べて決められます。',
      action: { label: 'A/Bテストを見る', open: toScreen('hp.abtest', { site: site.id }) } });
  }
  if (write) {
    const n = blocksOf(page).length;
    const ai = def && Object.keys(aiFields(block)).length ? await aiAvailable(e) : null;
    const items: Action[] = [];
    if (ai === true) items.push({ label: 'AI に文章の案を出してもらう', open: toScreen('hp.edit.ai', q) });
    // B 案を作る（A/B テスト）：この節の写しを B 案として、すぐ下に足す。同じ種類の B 案が、もうこのページにあれば出さない
    if (def && !isB(block) && !blocksOf(page).some((o) => o.type === block.type && isB(o))) {
      items.push({ label: 'B 案を作る（A/Bテスト）', method: 'POST', path: doPath('edit.block.variant', q),
        confirm: { title: 'B 案を作りますか？', text: 'この節の写しを B 案として、すぐ下に足します。B 案を直して公開し直すと、訪問者の半分に B 案が出ます。', ok: '作る' } });
    }
    if (index > 0) items.push({ label: '上へ', method: 'POST', path: doPath('edit.block.move', { ...q, dir: 'up' }), then: 'reload' });
    if (index < n - 1) items.push({ label: '下へ', method: 'POST', path: doPath('edit.block.move', { ...q, dir: 'down' }), then: 'reload' });
    items.push({ label: '複製する', method: 'POST', path: doPath('edit.block.copy', q), then: 'back' });
    items.push({ label: 'この節を消す', style: 'danger', method: 'DELETE', path: doPath('edit.block.delete', q), then: 'back',
      confirm: { title: `「${blockLabel(block)}」を消しますか？`, text: '公開中のサイトは、公開し直すまで変わりません。', ok: '消す' } });
    blocks.push({ type: 'buttons', items });
    if (ai === false) blocks.push({ type: 'note', tone: 'info', text: 'AI の文章の案は、制作のできるご契約で使えます（いまは手で直せます）。' });
  }
  return { screen: 'hp.edit.block', title: isB(block) ? `${blockLabel(block)}（B 案）` : blockLabel(block), sub: str(page.name), blocks };
}

/** SEO設定に入れてある住所（地図の初めの値） */
function placeOf(site: SiteRow): string {
  const info = sObj(site.settings_json, 'businessInfo');
  return `${sText(info, 'city')}${sText(info, 'address')}`.slice(0, 200);
}

/** AI の文章の案が使えるか（null：この画面では聞けなかった） */
async function aiAvailable(e: Env): Promise<boolean | null> {
  const r = await e.api('GET', '/api/ai/section-proposal');
  if (!r.ok) return null;
  if (r.data?.available === true) return true;
  return r.data?.reason === 'contract' ? false : null;
}

async function aiScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const { page } = pageOf(docOf(site), e);
  const { block } = blockOf(page, e);
  needWrite(e);
  return {
    screen: 'hp.edit.ai', title: 'AI に文章の案を出してもらう', sub: blockLabel(block),
    blocks: [{
      type: 'form', id: 'ai',
      help: 'この節の文章だけを直した案を出します（料金・URL・写真は変えません）。案を見てから、使うかを決められます。',
      fields: [
        { key: 'prompt', label: 'どう直したいか', type: 'textarea', max: 500, placeholder: '例：もっと親しみやすく。初めての人にも分かるように' },
        { key: 'facts', label: '使う情報（公開してよい事実）', type: 'textarea', max: 800, placeholder: '例：駅から徒歩3分。土日も営業。女性スタッフのみ',
          help: '書いた事実だけを使います。書いていない数字・資格・実績は書きません。' },
      ],
      submit: { label: '案を出してもらう', method: 'POST', path: doPath('edit.ai', { site: site.id, page: page.id, block: block.id }), ai: true },
    }],
  };
}

/* ── デザイン（サイト全体） ── */
const SELECTS = {
  space: [{ value: 'tight', label: 'つめる' }, { value: 'normal', label: 'ふつう' }, { value: 'roomy', label: 'ひろめ' }, { value: 'airy', label: 'とてもひろい' }],
  buttonShape: [{ value: 'square', label: '角のまま' }, { value: 'soft', label: 'すこし丸い' }, { value: 'pill', label: 'まるい' }],
  titleRule: [{ value: 'none', label: 'なし' }, { value: 'short', label: '短い線' }, { value: 'underline', label: '下線' }],
  photoRatio: [{ value: '1:1', label: '正方形' }, { value: '4:5', label: 'たて長（4:5）' }, { value: '3:4', label: 'たて長（3:4）' }, { value: '4:3', label: 'よこ長（4:3）' }, { value: '16:9', label: 'よこ長（16:9）' }],
  heroLayout: [{ value: 'center', label: '中央に文字' }, { value: 'left', label: '左に文字' }, { value: 'split', label: '左に文字・右に写真' }],
  animLevel: [{ value: 'none', label: 'なし' }, { value: 'subtle', label: 'ひかえめ' }, { value: 'full', label: 'しっかり' }],
} as const;
const COLORS: Array<[keyof SiteDesign, string, string?]> = [
  ['ink', '文字の色'], ['bg', '地の色'], ['accent', '差し色', 'ボタンや強調に使います'], ['surface', '薄い面の色', 'カードや帯の地色'], ['line', '罫線の色'],
];
const NUMBERS: Array<[keyof SiteDesign, string, number, number, number]> = [
  ['bodyScale', '本文の大きさ', 0.85, 1.25, 0.01], ['headingScale', '見出しの大きさ', 0.8, 1.4, 0.05],
  ['bodyLeading', '行の高さ', 1.5, 2.3, 0.05], ['radius', '角の丸み（px）', 0, 32, 1],
];

async function designScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const s = (site.settings_json ?? {}) as Record<string, unknown>;
  const ro = !canWrite(e.ctx);
  const d = s.design ? normalizeDesign(s.design) : null;
  const fields: Field[] = [
    { key: 'preset', label: '雰囲気（見本）', type: 'select', value: '', readonly: ro,
      help: d ? 'いまの文章と写真はそのまま、見た目だけ入れ替わります。選んで保存すると、下の色や大きさも見本のものになります。'
        : 'この作品は、まだ「サイト全体」の設定を使っていません。見本を選んで保存すると、色・余白・角の丸み・写真の切り取り方が、見本の設定に置き換わります。',
      options: [{ value: '', label: 'いまのまま' }, ...DESIGN_PRESETS.map((p) => ({ value: p.id, label: `${p.name}${s.designPreset === p.id ? '（いま）' : ''}`, help: p.note }))] },
  ];
  if (d) {
    fields.push({ key: 'palette', label: '色の組み合わせ', type: 'select', value: '', readonly: ro, help: '写真・文章・書体はそのまま。色だけ入れ替わります。',
      options: [{ value: '', label: 'いまのまま' }, ...STUDIO_PALETTES.map((p) => ({ value: p.name, label: p.name }))] });
  }
  fields.push({ key: 'fontFamily', label: '書体', type: 'select', value: SITE_FONTS.some((f) => f.value === s.fontFamily) ? String(s.fontFamily) : '', readonly: ro,
    options: [...(SITE_FONTS.some((f) => f.value === s.fontFamily) ? [] : [{ value: '', label: '標準（いまのまま）' }]), ...SITE_FONTS.map((f) => ({ value: f.value, label: f.label }))] });
  if (d) {
    // ふだんは、雰囲気・色の組み合わせ・差し色だけで足りる。1 つずつの色・大きさ・形は「くわしい設定」に（fine）
    for (const [key, label, help] of COLORS) fields.push({ key, label, type: 'color', value: String(d[key]), readonly: ro, ...(help ? { help } : {}), ...(key === 'accent' ? {} : { fine: true }) });
    for (const [key, label, min, max, step] of NUMBERS) fields.push({ key, label, type: 'number', value: Number(d[key]), min, max, step, readonly: ro, fine: true });
    fields.push({ key: 'space', label: '節と節のあいだ', type: 'select', value: d.space, readonly: ro, options: [...SELECTS.space], fine: true });
    fields.push({ key: 'buttonShape', label: 'ボタンの形', type: 'select', value: d.buttonShape, readonly: ro, options: [...SELECTS.buttonShape], fine: true });
    fields.push({ key: 'titleRule', label: '見出しの飾り線', type: 'select', value: d.titleRule, readonly: ro, options: [...SELECTS.titleRule], fine: true });
    fields.push({ key: 'photoRatio', label: '写真の比率', type: 'select', value: d.photoRatio, readonly: ro, help: '並べた写真の切り取り方', options: [...SELECTS.photoRatio], fine: true });
  }
  fields.push({ key: 'heroLayout', label: '最初の画面の組み方', type: 'select', value: typeof s.heroLayout === 'string' ? s.heroLayout : 'center', readonly: ro, options: [...SELECTS.heroLayout] });
  fields.push({ key: 'animLevel', label: '動き', type: 'select', value: typeof s.animLevel === 'string' ? s.animLevel : 'subtle', readonly: ro, help: '読みづらいと感じたら「なし」にしてください', options: [...SELECTS.animLevel] });
  return {
    screen: 'hp.edit.design', title: 'デザイン', sub: site.name,
    blocks: [{ type: 'form', id: 'design', help: 'ここで決めた色や余白が、すべての節に効きます。', fields,
      ...(ro ? {} : { submit: { label: '保存', method: 'PUT' as const, path: doPath('edit.design.save', { site: site.id }) } }) }],
  };
}

/* ── 操作 ── */
function move<T>(list: T[], i: number, dir: string): T[] {
  const j = dir === 'up' ? i - 1 : dir === 'down' ? i + 1 : -1;
  if (j < 0 || j >= list.length) throw new AppFail(400, 'これ以上は動かせません。');
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
/** 足す場所：最後に並んでいる「問い合わせ・予約・地図・営業時間・ひと押し」の手前（見出しと中身のあいだには入れない） */
const TAIL = new Set(['contact', 'booking', 'meeting', 'map', 'hours', 'cta']);
function beforeTail(list: SiteBlock[]): number {
  let at = list.length;
  while (at > 0 && TAIL.has(list[at - 1]?.type)) at--;
  if (at < list.length && list[at - 1]?.type === 'heading') at--;
  return at === 0 ? list.length : at;
}
/** ページの決まり（lib/site-pages.ts。Web の制作スタジオと同じ）で断られたら、その項目の下に出す */
function paged<T>(run: () => T): T {
  try { return run(); } catch (x) { if (!(x instanceof PageError)) throw x; if (x.field) throw fieldError(x.field, x.message); throw new AppFail(400, x.message); }
}

const ops: Module['ops'] = {
  'edit.page.add': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const name = vText(e.values, 'name') ?? '';
      doc.pages = paged(() => addPage(doc.pages, { name, path: vText(e.values, 'path') ?? '', id: `page-${randomUUID().slice(0, 8)}`, blockId: `b-${randomUUID()}` }));
      await saveDoc(e, site, version, doc);
      return { message: saved(site, `「${name.trim()}」を足しました`) };
    },
  },
  'edit.page.save': {
    method: 'PUT',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index } = pageOf(doc, e);
      const next: Page = { ...paged(() => editPage(doc.pages, page.id, { name: vText(e.values, 'name'), path: vText(e.values, 'path') }))[index] };
      const title = vText(e.values, 'seoTitle');
      const description = vText(e.values, 'seoDescription');
      if (title !== undefined || description !== undefined) {
        next.seo = { ...(page.seo ?? {}), ...(title !== undefined ? { title: cleanText(title.trim(), 70, 'seoTitle') } : {}), ...(description !== undefined ? { description: cleanText(description.trim(), 200, 'seoDescription') } : {}) } as Page['seo'];
      }
      doc.pages[index] = next;
      await saveDoc(e, site, version, doc);
      return { message: saved(site) };
    },
  },
  'edit.page.move': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { index } = pageOf(doc, e);
      doc.pages = move(doc.pages, index, e.params.dir ?? '');
      await saveDoc(e, site, version, doc);
      return { message: saved(site, '並べ替えました') };
    },
  },
  'edit.page.delete': {
    method: 'DELETE',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page } = pageOf(doc, e);
      doc.pages = paged(() => removePage(doc.pages, page.id));
      await saveDoc(e, site, version, doc);
      return { message: saved(site, `「${str(page.name)}」を消しました`), back: true };
    },
  },
  'edit.block.add': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const type = vText(e.values, 'type') ?? e.params.type ?? '';
      if (!Object.hasOwn(BLOCK_DEFS, type) || (type === 'meeting' && !meetingsLive())) throw fieldError('type', '足す節を選んでください。');
      if (!draws(e, type)) throw fieldError('type', 'この節を足すには、アプリを最新の版に更新してください。');
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index } = pageOf(doc, e);
      if (blocksOf(page).length >= 60) throw new AppFail(400, '1 ページの節は 60 個までです。');
      const id = `b-${randomUUID()}`;
      doc.pages[index] = { ...page, blocks: [...blocksOf(page), { id, type, data: defaultBlockData(type) } as SiteBlock] };
      await saveDoc(e, site, version, doc);
      // 足した節の画面を開く（戻ると、このページの画面）
      return { message: `「${BLOCK_DEFS[type].label}」を足しました。中身を入れてください。`, open: toScreen('hp.edit.block', { site: site.id, page: page.id, block: id }) };
    },
  },
  // ブログ・ショップ・メール・会員管理・Instagram の画面から：その機能の節を、トップページに足す（place.ts）
  'edit.block.place': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const type = e.params.type;
      if (!isPlaceType(type)) throw new AppFail(400, '足す節を選んでください。');
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const page = doc.pages[0];
      if (!page) throw notFound('ページが見つかりませんでした。');
      const list = blocksOf(page);
      const there = list.find((b) => b?.type === type);
      if (there) return { message: `「${BLOCK_DEFS[type].label}」の節は、もうあります。`, open: toScreen('hp.edit.block', { site: site.id, page: page.id, block: there.id }) };
      if (list.length >= 60) throw new AppFail(400, '1 ページの節は 60 個までです。');
      const id = `b-${randomUUID()}`;
      const blocks = [...list];
      blocks.splice(beforeTail(list), 0, { id, type, data: defaultBlockData(type) } as SiteBlock);
      doc.pages[0] = { ...page, blocks };
      await saveDoc(e, site, version, doc);
      return { message: saved(site, `「${str(page.name) || 'トップページ'}」に「${BLOCK_DEFS[type].label}」の節を足しました`), open: toScreen('hp.edit.block', { site: site.id, page: page.id, block: id }) };
    },
  },
  'edit.block.save': {
    method: 'PUT',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { block, index } = blockOf(page, e);
      const def = BLOCK_DEFS[block.type];
      if (!def) throw new AppFail(400, 'この節は、ここでは直せません。');
      // 1 項目ずつ、Web の制作スタジオと同じ決まりで直す（lib/studio-image.ts：選び直した色は配色から外す・替えた写真の、前の写真の控えを外す）
      let next = { ...block, data: { ...(block.data ?? {}) } } as SiteBlock;
      const values = linkValues(def.fields, e.values);
      // 問い合わせの「届け方」と「入れてもらう項目」（./contact-form）
      let after: (() => Promise<string>) | null = null;
      if (block.type === 'contact') ({ next, after } = await contactValues(e, site, next, values, (f, v, before) => parseValue(f, v, f.key, before)));
      for (const f of def.fields) {
        if (!Object.hasOwn(values, f.key) || (block.type === 'contact' && CONTACT_OWN.has(f.key)) || (block.type === 'meeting' && f.key === 'link')) continue;
        const before = (next.data as Record<string, unknown>)[f.key];
        const value = parseValue(withPicks(f, site.settings_json), values[f.key], f.key, before);
        if (f.type === 'color' && value === themeColor(site, block, f.key)?.color) continue;   // 配色に合わせている色を、そのまま送ってきた
        if (before === undefined && (value === '' || value === false)) continue;               // 空のままの項目を、書き足さない
        if (JSON.stringify(value) !== JSON.stringify(before)) next = editStudioBlock(next, f.key, value);
      }
      if (block.type === 'meeting') next = await meetingValues(e, next, values.link);
      const blocks = [...blocksOf(page)];
      blocks[index] = next;
      doc.pages[pi] = { ...page, blocks };
      await saveDoc(e, site, version, doc);
      return { message: after ? await after() : saved(site) };
    },
  },
  // LARUbot とつなげなかったときの、つなぎ直し
  'edit.contact.link': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site } = await loadSite(e);
      const { block } = blockOf(pageOf(docOf(site), e).page, e);
      return { message: await linkNow(e, site, block.id, 'LARUbot とつなぎました。') };
    },
  },
  'edit.block.map': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const place = (vText(e.values, 'place') ?? '').replace(/\s+/g, ' ').trim();
      if (!place) throw fieldError('place', '住所か、場所の名前を入れてください。');
      if (place.length > 200) throw fieldError('place', '200 字までです。');
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { block, index } = blockOf(page, e);
      if (block.type !== 'map') throw new AppFail(400, 'この節には、地図を入れられません。');
      const blocks = [...blocksOf(page)];
      blocks[index] = { ...block, data: { ...(block.data ?? {}), embedUrl: mapEmbedUrl(place) } } as SiteBlock;
      doc.pages[pi] = { ...page, blocks };
      await saveDoc(e, site, version, doc);
      return { message: saved(site, '地図を作りました') };
    },
  },
  'edit.block.move': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { index } = blockOf(page, e);
      doc.pages[pi] = { ...page, blocks: move(blocksOf(page), index, e.params.dir ?? '') };
      await saveDoc(e, site, version, doc);
      return { message: saved(site, '並べ替えました') };
    },
  },
  'edit.block.copy': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { block, index } = blockOf(page, e);
      if (blocksOf(page).length >= 60) throw new AppFail(400, '1 ページの節は 60 個までです。');
      const blocks = [...blocksOf(page)];
      blocks.splice(index + 1, 0, { ...structuredClone(block), id: `b-${randomUUID()}` });
      doc.pages[pi] = { ...page, blocks };
      await saveDoc(e, site, version, doc);
      return { message: saved(site, '複製しました（すぐ下に足しました）'), back: true };
    },
  },
  'edit.block.variant': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { block, index } = blockOf(page, e);
      if (!BLOCK_DEFS[block.type] || isB(block)) throw new AppFail(400, 'この節からは B 案を作れません。');
      if (blocksOf(page).some((o) => o.type === block.type && isB(o))) throw new AppFail(409, 'この種類の B 案は、このページにもうあります。');
      const id = `b-${randomUUID()}`;
      const blocks = [...blocksOf(page)];
      blocks.splice(index + 1, 0, { ...structuredClone(block), id, data: { ...structuredClone(block.data ?? {}), abVariant: 'b' } } as SiteBlock);
      doc.pages[pi] = { ...page, blocks };
      await saveDoc(e, site, version, doc, { ...AB_CLEAR });
      return { message: 'B 案を作りました。直してから、公開し直してください。', open: toScreen('hp.edit.block', { site: site.id, page: page.id, block: id }) };
    },
  },
  'edit.block.delete': {
    method: 'DELETE',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { block, index } = blockOf(page, e);
      const blocks = [...blocksOf(page)];
      blocks.splice(index, 1);
      doc.pages[pi] = { ...page, blocks };
      await saveDoc(e, site, version, doc);
      return { message: saved(site, `「${blockLabel(block)}」を消しました`), back: true };
    },
  },
  // AI の文章の案：案を見せる（まだ保存しない）。使うと決めたら edit.ai.adopt
  'edit.ai': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const { site } = await loadSite(e);
      const { page } = pageOf(docOf(site), e);
      const { block } = blockOf(page, e);
      const prompt = (vText(e.values, 'prompt') ?? '').trim();
      const facts = (vText(e.values, 'facts') ?? '').trim();
      if (!prompt && !facts) throw fieldError('prompt', 'どう直したいか、か、使う情報を書いてください。');
      const r = await e.api('POST', '/api/ai/section-proposal', { block: { id: block.id, type: block.type, data: block.data }, siteId: site.id, ...(prompt ? { prompt } : {}), ...(facts ? { facts } : {}) });
      if (!r.ok) {
        if (r.status === 400 && r.data?.needFacts) throw fieldError('facts', typeof r.data.error === 'string' ? r.data.error : '使う情報を書いてください。');
        throw failFrom(r, '案を出せませんでした。時間をおいて、もう一度お試しください。');
      }
      const proposal = r.data?.proposal as SectionProposal | null;
      const missing = Array.isArray(r.data?.missing) ? (r.data.missing as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
      const keys = proposal ? Object.keys(proposal.changes ?? {}) : [];
      const next = proposal && keys.length ? applySectionProposal(block, proposal, keys) : null;
      if (!proposal || !next) {
        return { message: '案は出ませんでした。', screen: { screen: 'hp.edit.ai', title: 'AI の案', sub: blockLabel(block), blocks: [
          { type: 'note', tone: 'warn', text: missing.length ? `案を出すには、次の情報が要ります：${missing.join('・')}` : '今回は、直せる案が出ませんでした。書き方を変えて、もう一度お試しください。' },
        ] } };
      }
      const def = BLOCK_DEFS[block.type];
      const label = (k: string) => {
        const [top, i, sub] = k.split('.');
        const f = def?.fields.find((x) => x.key === top);
        if (!sub) return f?.label ?? k;
        return `${f?.label ?? top}（${Number(i) + 1} 件目）の${f?.item?.find((x) => x.key === sub)?.label ?? sub}`;
      };
      return { message: '案ができました。まだ保存していません。', screen: { screen: 'hp.edit.ai', title: 'AI の案', sub: blockLabel(block), blocks: [
        { type: 'note', tone: 'info', text: 'まだ保存していません。よければ「この案を使う」を押してください（変わる所だけ並べています）。' },
        ...keys.map((k): Block => ({ type: 'kv', title: label(k), rows: [{ label: '案', value: proposal.changes[k] }, ...(proposal.before[k] ? [{ label: 'いま', value: proposal.before[k] }] : [])] })),
        ...(missing.length ? [{ type: 'note' as const, tone: 'info' as const, text: `もっと良くするには：${missing.join('・')}` }] : []),
        { type: 'buttons', items: [{ label: 'この案を使う', style: 'primary', method: 'POST', path: doPath('edit.ai.adopt', { site: site.id, page: page.id, block: block.id }), body: { proposal }, then: 'back' }] },
      ] } };
    },
  },
  'edit.ai.adopt': {
    method: 'POST',
    async run(e: OpEnv) {
      needWrite(e);
      const proposal = e.body.proposal as SectionProposal | undefined;
      if (!proposal || typeof proposal !== 'object' || !proposal.changes || typeof proposal.changes !== 'object') throw new AppFail(400, '案を出し直してください。');
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const { page, index: pi } = pageOf(doc, e);
      const { block, index } = blockOf(page, e);
      const keys = Object.keys(proposal.changes).filter((k) => typeof proposal.changes[k] === 'string' && proposal.changes[k].length <= LONG_MAX);
      const next = applySectionProposal(block, proposal, keys);
      if (!next) throw new AppFail(409, 'この節の文章が、案を出したあとに変わっています。案を出し直してください。');
      const blocks = [...blocksOf(page)];
      blocks[index] = next;
      doc.pages[pi] = { ...page, blocks };
      await saveDoc(e, site, version, doc);
      return { message: saved(site, 'AI の案を使いました'), back: true };
    },
  },
  'edit.design.save': {
    method: 'PUT',
    async run(e: OpEnv) {
      needWrite(e);
      const { site, version } = await loadSite(e);
      const s = (site.settings_json ?? {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      const presetId = vText(e.values, 'preset') ?? '';
      const preset = presetId ? DESIGN_PRESETS.find((p) => p.id === presetId) : undefined;
      if (presetId && !preset) throw fieldError('preset', '選び直してください。');
      const font = vText(e.values, 'fontFamily');
      if (font !== undefined && font !== '' && !SITE_FONTS.some((f) => f.value === font)) throw fieldError('fontFamily', '選び直してください。');
      let message = '保存しました';
      if (preset) {
        // 見本を選んだとき：見本の見た目に入れ替える（ほかの細かい項目は、次から）
        Object.assign(patch, { design: { ...preset.design }, designStyle: preset.designStyle, fontFamily: preset.fontFamily, accentColor: preset.design.accent, designPreset: preset.id });
        message = `雰囲気を「${preset.name}」にしました`;
      } else {
        const cur = s.design ? normalizeDesign(s.design) : null;
        if (cur) {
          const paletteName = vText(e.values, 'palette') ?? '';
          const palette = paletteName ? STUDIO_PALETTES.find((p) => p.name === paletteName) : undefined;
          if (paletteName && !palette) throw fieldError('palette', '選び直してください。');
          const next: Record<string, unknown> = { ...cur };
          if (palette) {
            Object.assign(next, { bg: palette.bg, ink: palette.ink, surface: palette.surface, accent: palette.accent, line: palette.line, onAccent: palette.onAccent });
            message = `色を「${palette.name}」にしました`;
          } else {
            for (const [key] of COLORS) {
              const v = vText(e.values, key);
              if (v === undefined || v === '') continue;
              if (!HEX.test(v)) throw fieldError(key, '色を選び直してください。');
              next[key] = v;
            }
          }
          for (const [key, , min, max] of NUMBERS) {
            const v = e.values[key];
            if (v === undefined || v === null || v === '') continue;
            if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw fieldError(key, `${min}〜${max} の数で入れてください。`);
            next[key] = v;
          }
          for (const key of ['space', 'buttonShape', 'titleRule', 'photoRatio'] as const) {
            const v = vText(e.values, key);
            if (v === undefined || v === '') continue;
            if (!SELECTS[key].some((o) => o.value === v)) throw fieldError(key, '選び直してください。');
            next[key] = v;
          }
          const design = normalizeDesign(next);
          if (JSON.stringify(design) !== JSON.stringify(cur)) patch.design = design;
          if (design.accent !== cur.accent) patch.accentColor = design.accent;
          // 文字と地の色が近いと読めないので、公開のページでは読める濃さにして出す（lib/readable.ts）。保存する色は選んだまま。そのことを伝える
          if (patch.design && readableTheme(design).ink.toLowerCase() !== design.ink.toLowerCase()) message = `${message}。文字の色が地の色と近いので、ページでは読める色にして出します`;
        }
        if (font && font !== s.fontFamily) patch.fontFamily = font;
      }
      for (const key of ['heroLayout', 'animLevel'] as const) {
        const v = vText(e.values, key);
        if (v === undefined || v === '') continue;
        if (!SELECTS[key].some((o) => o.value === v)) throw fieldError(key, '選び直してください。');
        if (v !== s[key]) patch[key] = v;
      }
      if (!Object.keys(patch).length) return { message: '変更はありません。' };
      const r = await e.api('PUT', `/api/sites/${site.id}`, { settings_json_patch: patch, ...(version ? { expected_version: version } : {}) });
      if (r.status === 409 && r.data?.code === 'version_conflict') throw new AppFail(409, CONFLICT, { code: 'version_conflict' });
      need(r, 'デザインを保存できませんでした');
      return { message: saved(site, message) };
    },
  },
};

export const editorModule: Module = {
  screens: {
    'hp.edit': editScreen, 'hp.edit.page': pageScreen, 'hp.edit.block': (e) => blockScreen(e),
    'hp.edit.ai': aiScreen, 'hp.edit.design': designScreen,
  },
  ops,
};

/** 試験のため（中身の形の変換） */
export const editorInternals = { docOf, toField, parseValue, DEFAULT_DESIGN };
