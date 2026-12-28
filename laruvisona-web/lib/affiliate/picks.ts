/* アフィリエイトの節（商品カード・比べる表）で、何を選べるか。制作スタジオ（ブラウザの中）とアプリの画面の両方で使う。2026-12-28 */
import type { FieldDef } from '../studio-schema';
import { AFF_KEY, readAffiliate } from './data';

/** 選べるもの（settings：サイトの設定。始めていなければ空） */
export function pickOptions(from: FieldDef['from'], settings: unknown): Array<{ value: string; label: string }> {
  const a = readAffiliate(settings);
  return from === 'aff-tables' ? (a?.tables ?? []).map((t) => ({ value: t.id, label: t.title || t.cols.join('・') })) : (a?.items ?? []).map((x) => ({ value: x.id, label: x.name }));
}
/** 'pick' の項目に、選べるものを入れる（ほかの項目は、そのまま） */
export const withPicks = (f: FieldDef, settings: unknown): FieldDef => (f.type === 'pick' ? { ...f, options: pickOptions(f.from, settings) } : f);
/** 選んである番号のうち、いまもあるもの */
export const picked = (value: unknown, options: Array<{ value: string }>): string[] => (Array.isArray(value) ? value : [value]).filter((x): x is string => typeof x === 'string' && options.some((o) => o.value === x));
export const affOnly = (settings: unknown): Record<string, unknown> => { const a = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[AFF_KEY] : undefined; return a ? { [AFF_KEY]: a } : {}; };
export const NO_PICKS = 'まだ、選べるものがありません。「アフィリエイト」で、もらったリンクを貼ると（表は、比べる表を作ると）、ここで選べます。';
