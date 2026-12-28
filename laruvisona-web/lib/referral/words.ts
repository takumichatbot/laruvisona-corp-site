/*
  LARU の紹介：そのまま使える紹介の文。2026-12-28
  ・どれも、はじめに広告（PR）だと分かる言葉が入る。消さずに使ってもらう
  ・料金と条件は lib/laruhp-facts.ts から（サイトの料金の画面と同じ値。変わったら、ここも変わる）
  ・「稼げる」「必ず」「いちばん」のような言葉は使わない。使った人の感想は、本人が足す
*/
import { MONTHLY, TERMS } from '../laruhp-facts';
import { priceText } from '@/lib/consumption-tax';

export type RefWord = { id: string; where: string; text: string };
const fee = `月 ${priceText(MONTHLY.hp)}`;
/** url：その人の紹介リンク */
export function refWords(url: string): RefWord[] {
  return [
    { id: 'post', where: 'X・Instagram など', text: `【PR】ホームページを自分で作れる LARU HP。\nお店のことを話すと下書きができて、写真と言葉を直せば形になります。作って保存するまでは無料。公開するときから${fee}です。\nまずは見本を触ってみてください。\n${url}` },
    { id: 'blog', where: 'ブログの記事の中', text: `※この記事には、広告（PR）のリンクがあります。\n\nLARU HP は、お店や教室のホームページを、自分で作って直せるサービスです。業種を選ぶか、お店のことを話すと、下書きができます。写真を入れ替えて、言葉を直したら、あとは公開するだけです。\n\n作って保存するまでは無料。公開は${fee}からで、月払いは初月 0 円です（最低 ${TERMS.minimumMonths} か月の利用期間があります）。\n\n見本のサイトは、登録しなくても触れます。\n${url}` },
    { id: 'talk', where: '知り合いへ（LINE・メール）', text: `ホームページを作りたいと言っていたので、送ります。LARU HP です。見本を触れて、作って保存するまでは無料です。\n${url}\n※紹介のリンクです。契約になると、わたしに報酬が入ります。` },
  ];
}
/** そのまま使える画像（public/partner。どれも「PR」の文字入り） */
export const REF_IMAGES: ReadonlyArray<{ file: string; name: string; w: number; h: number }> = [
  { file: '/partner/laru-hp-1200x630.png', name: '横長（X・ブログ）', w: 1200, h: 630 },
  { file: '/partner/laru-hp-1080x1080.png', name: '正方形（Instagram）', w: 1080, h: 1080 },
];
