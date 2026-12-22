/*
  HP の画面の記述：機能をサイトに出す節が、まだ無いときの案内と、その場で足すボタン。2026-12-22
  ブログ・ショップ・メール・会員管理・Instagram は、サイトに節（記事の一覧・商品の一覧・登録の欄など）が無いと、お客さまに届かない。
  節を足す操作は editor.ts の edit.block.place（トップページの、問い合わせなどの手前に足して、その節の画面を開く）
*/
import { hasBlockType } from '@/lib/site-blocks';
import { canWrite, type Env } from '../registry';
import { doPath, type Block } from '../wire';
import type { SiteRow } from './common';

const PLACES = {
  news: { text: 'サイトに、記事の一覧がまだありません。足すと、公開した記事が新しい順にならびます。', label: '記事の一覧をサイトに足す' },
  'shop-grid': { text: 'サイトに、商品の一覧がまだありません。足すと、サイトを見た人が、その場で買えるようになります。', label: '商品の一覧をサイトに足す' },
  newsletter: { text: 'サイトに、メールの登録の欄がまだありません。足すと、登録してくれた人へお知らせを送れます。', label: '登録の欄をサイトに足す' },
  'member-gate': { text: 'サイトに、会員限定の節がまだありません。足すと、サイトを見た人が会員の登録をできるようになります。', label: '会員限定の節をサイトに足す' },
  instagram: { text: 'サイトに、Instagram の節がまだありません。足すと、新しい投稿が自動でならびます。', label: 'Instagram の節をサイトに足す' },
} as const;
export type PlaceType = keyof typeof PLACES;
export const isPlaceType = (v: unknown): v is PlaceType => typeof v === 'string' && Object.hasOwn(PLACES, v);

/** 節がまだ無いときだけ、案内を出す（site は中身ごと読んだもの。直せない人には出さない） */
export function placeNote(e: Env, site: SiteRow, type: PlaceType): Block[] {
  if (!canWrite(e.ctx) || hasBlockType(site.blocks_json, type)) return [];
  const p = PLACES[type];
  return [{ type: 'note', tone: 'info', text: p.text, action: { label: p.label, method: 'POST', path: doPath('edit.block.place', { site: site.id, type }) } }];
}
