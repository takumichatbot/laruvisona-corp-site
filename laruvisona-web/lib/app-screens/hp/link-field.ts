/*
  ボタンの行き先（最初の画面・ひと押し・ポップアップ）：「#contact」「tel:…」を手で書かなくてよいように、何をするかを選ぶ形にする。2026-12-22
  選び先：お問い合わせ・予約の節（どのページにあってもよい。lib/page-switch.ts がそのページを開く）・ほかのページ・電話・URL。どれでもない今の値は「いまのまま」
*/
import type { Block as SiteBlock, Page } from '@/types/laruHP';
import { fieldError, vText, type Field, type Option, type Values } from '../wire';
import { sObj, sText, type SiteRow } from './common';

const URL_MAX = 2000;
const linkTo = (key: string) => `${key}__to`;
const linkTel = (key: string) => `${key}__tel`;
const blocksOf = (p: Page): SiteBlock[] => (Array.isArray(p.blocks) ? p.blocks : []);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** page：この節のあるページ（自分のページは、選び先に出さない）。ポップアップのように、どのページにも出るものは null */
export function linkFields(site: SiteRow, pages: Page[], page: Page | null, key: string, value: unknown, ro: boolean): Field[] {
  const v = str(value).trim();
  const has = (type: string) => pages.some((p) => blocksOf(p).some((b) => b?.type === type));
  const options: Option[] = [];
  for (const [to, name, type] of [['#contact', 'お問い合わせの欄へ動く', 'contact'], ['#booking', '予約の欄へ動く', 'booking'], ['#meeting', '打ち合わせの予約へ動く', 'meeting']] as const) {
    if (has(type) || v === to) options.push({ value: to, label: has(type) ? name : `${name}（この節が、まだありません）` });
  }
  if (pages.length > 1) for (const p of pages) if (p.id !== page?.id || v === `#${p.id}`) options.push({ value: `#${p.id}`, label: `「${str(p.name) || '（名前なし）'}」のページを開く` });
  options.push({ value: 'tel', label: '電話をかける' }, { value: 'url', label: 'ほかのホームページを開く（URL）' });
  const to = /^tel:/i.test(v) ? 'tel' : /^https?:\/\//i.test(v) ? 'url' : options.some((o) => o.value === v) ? v : v ? 'keep' : null;
  if (to === 'keep') options.unshift({ value: 'keep', label: `いまのまま（${v.slice(0, 40)}）` });
  const base = ro ? { readonly: true } : {};
  return [
    { ...base, key: linkTo(key), label: 'ボタンを押したら', type: 'select', value: to, options },
    { ...base, key: linkTel(key), label: 'かける電話番号', type: 'text', input: 'tel', max: 20, value: to === 'tel' ? v.replace(/^tel:/i, '') : sText(sObj(site.settings_json, 'businessInfo'), 'phone'), placeholder: '03-1234-5678', show_if: { key: linkTo(key), in: ['tel'] } },
    { ...base, key, label: '開くページの URL', type: 'text', input: 'url', max: URL_MAX, value: to === 'url' ? v : '', placeholder: 'https://', show_if: { key: linkTo(key), in: ['url'] } },
  ];
}

/** 選んだ行き先を、保存する形（#contact・tel:…・https://…）に戻す。選んでいない・「いまのまま」は、変えない（undefined）。行き先の文字をそのまま送ってきたとき（以前の画面）は、そのまま */
export function linkValue(values: Values, key: string): string | undefined {
  const to = vText(values, linkTo(key));
  if (to === undefined) return vText(values, key);
  if (to === 'tel') {
    const n = (vText(values, linkTel(key)) ?? '').normalize('NFKC').replace(/[^\d+]/g, '');
    if (!/^\+?\d{9,15}$/.test(n)) throw fieldError(linkTel(key), '電話番号を入れてください。');
    return `tel:${n}`;
  }
  if (to === 'url') {
    const u = (vText(values, key) ?? '').trim();
    if (!/^https?:\/\/\S+$/i.test(u)) throw fieldError(key, 'https:// から始まる URL を入れてください。');
    return u;
  }
  return /^#[\w-]{1,80}$/.test(to) ? to : undefined;
}
