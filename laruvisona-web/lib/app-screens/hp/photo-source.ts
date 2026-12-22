/*
  写真の欄に出す「ほかの選び方」（アプリ）。2026-12-22
  人の顔・施術の前後・売る商品は、本物の写真でないと、見た人をだますことになる。そこには、写真素材と AI を出さない（自分のホームページの写真だけ）
*/
import type { PhotoAspect, PhotoSource } from '../wire';

export type PhotoPlace = { sources: PhotoSource[]; aspect: PhotoAspect; industry?: string };
const ALL: PhotoSource[] = ['stock', 'ai', 'site'];
const REAL_ONLY = new Set(['team', 'before-after', 'testimonials', 'shop-grid', 'shop-item']);

export function photoPlace(blockType: string, industry: string | null | undefined): PhotoPlace {
  const aspect: PhotoAspect = blockType === 'hero' ? '16:9' : blockType === 'instagram' ? '1:1' : '4:3';
  return { sources: REAL_ONLY.has(blockType) ? ['site'] : ALL, aspect, ...(industry ? { industry } : {}) };
}
/** 記事の画像・SNS に出す画像（横長） */
export const widePhoto = (industry: string | null | undefined): PhotoPlace => ({ sources: ALL, aspect: '16:9', ...(industry ? { industry } : {}) });
/** 売る商品の写真 */
export const productPhoto = (): PhotoPlace => ({ sources: ['site'], aspect: '1:1' });
