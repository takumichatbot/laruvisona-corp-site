/*
  前に公開したページ（保存してある HTML）に残っている、まちがいの元を、配信のときに止める。公開し直すのを待たない。

  ・数字の数え上げ（2026-12-28 にやめた。lib/html-export.ts）：料金の「5,000円〜8,000円」が「50,008,000円」に、「98.5点」が「99点」になったまま止まっていた。
    料金の後ろの「/月」なども、大きな文字に替わっていた
*/
const COUNTED = /document\.querySelectorAll\('\.lhp-price-amount,\.lhp-stat-num,\.lhp-three-col-title'\)/g;
/** 数え上げる数字を「無し」にする（ほかの演出は、そのまま） */
export const withoutNumberCount = (html: string): string => (html.includes('.lhp-stat-num,') ? html.replace(COUNTED, 'Array()') : html);
