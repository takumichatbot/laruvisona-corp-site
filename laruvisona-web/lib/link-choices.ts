/*
  ボタンやリンクの行き先を、選んで決める形にする（「#contact」「tel:…」を、手で書かなくてよいように）。アプリ（lib/app-screens/hp/link-field.ts）と、Web の制作スタジオで同じ選び方。2026-12-28
  選び先：お問い合わせ・予約の節（どのページにあってもよい。lib/page-switch.ts がそのページを開く）・ほかのページ・電話・URL
*/
import type { Page } from '@/types/laruHP';
import { BLOCK_DEFS } from './studio-schema';

export type LinkChoice = { value: string; label: string };
const str = (v: unknown) => (typeof v === 'string' ? v : '');
/** pageId：この節のあるページ（自分のページは、選び先に出さない）。どのページにも出るもの（ポップアップなど）は null */
export function linkChoices(pages: Page[], pageId: string | null, value: unknown): { to: string | null; options: LinkChoice[] } {
  const v = str(value).trim();
  const has = (type: string) => pages.some((p) => (Array.isArray(p.blocks) ? p.blocks : []).some((b) => b?.type === type));
  const options: LinkChoice[] = [];
  for (const [to, name, type] of [['#contact', 'お問い合わせの欄へ動く', 'contact'], ['#booking', '予約の欄へ動く', 'booking'], ['#meeting', '打ち合わせの予約へ動く', 'meeting']] as const) {
    if (has(type) || v === to) options.push({ value: to, label: has(type) ? name : `${name}（この節が、まだありません）` });
  }
  // 名前の付いた節（はじめの形で作った「アクセス」「商品」など）。前は「いまのまま（#start-access）」と出て、どこへ動くのか分からなかった
  for (const p of pages) for (const b of Array.isArray(p.blocks) ? p.blocks : []) {
    const d = (b?.data ?? {}) as Record<string, unknown>, anchor = str(d.anchorId).trim();
    if (!/^[\w-]{1,80}$/.test(anchor) || options.some((o) => o.value === `#${anchor}`)) continue;
    options.push({ value: `#${anchor}`, label: `「${(str(d.heading) || str(d.col1Title) || str(d.text) || BLOCK_DEFS[b.type]?.label || '節').replace(/\s+/g, ' ').slice(0, 20)}」の所へ動く` });
  }
  if (pages.length > 1) for (const p of pages) if (p.id !== pageId || v === `#${p.id}`) options.push({ value: `#${p.id}`, label: `「${str(p.name) || '（名前なし）'}」のページを開く` });
  options.push({ value: 'tel', label: '電話をかける' }, { value: 'url', label: 'ほかのホームページを開く（URL）' });
  const to = /^tel:/i.test(v) ? 'tel' : /^https?:\/\//i.test(v) ? 'url' : options.some((o) => o.value === v) ? v : v ? 'keep' : null;
  if (to === 'keep') options.unshift({ value: 'keep', label: `いまのまま（${v.slice(0, 40)}）` });
  return { to, options };
}
/** 電話番号を tel: の形に。番号の形でなければ null */
export function telLink(raw: string): string | null {
  const n = raw.normalize('NFKC').replace(/[^\d+]/g, '');
  return /^\+?\d{9,15}$/.test(n) ? `tel:${n}` : null;
}
