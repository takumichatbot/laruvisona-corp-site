/*
  写真の大きさの使い分け。2026-12-23
  置いた写真は長い辺 2000px まで縮めているが、スマホにもその 1 枚をそのまま渡していた（1 枚 300〜700KB。写真の多いページは、遅い電波では待たされる）。
  置くときに小さい版（幅 1320px・640px）も作り、公開ページでは、画面に合う版だけを読んでもらう（srcset）。
  幅の決め方：iPhone は画面の幅 × 3 倍の写真を選ぶ（390〜440 の 3 倍で 1170〜1320）。写真を 2 列に並べる所は、その半分（640）
  ・置いた写真の名前に、本当の幅を書く：1766….w2000.webp → 小さい版は 1766….w2000-1320.webp・1766….w2000-640.webp（lib/photo-store.ts）
  ・Unsplash の写真は、URL の w（幅）を変えるだけでよい
  ・名前に幅の無い写真（以前に置いたもの・よその写真）は、そのまま 1 枚だけ
  書き出し（lib/html-export.ts）はブラウザの中（制作の画面のプレビュー）でも動くので、ここには画像の処理を置かない。
*/
export const PHOTO_STEPS = [640, 1320] as const;
/** 小さい版を作る幅（元の幅とあまり変わらないものは作らない） */
export const smallerWidths = (width: number): number[] => PHOTO_STEPS.filter((s) => s <= width * 0.85);
const OWN = /^((?:https?:\/|\/studio\/samples)\/[^\s"'<>()]+\.w(\d{3,4}))\.webp$/;
const STOCK = /^(?:images|plus)\.unsplash\.com$/;

/** 写真の名前に書いてある明るさ（0〜99。lib/photo-tone.ts）。書いてない写真（以前に置いたもの・よその写真）は null */
export const photoTone = (url: string): number | null => { const m = OWN.exec(url) && /\.t(\d\d)\.w\d{3,4}\.webp$/.exec(url); return m ? Number(m[1]) : null; };
/**
 * 白い文字が読める（コントラスト 4.5 以上）、いちばん薄い膜の濃さ。膜の色は rgba(9,20,32)か、それより明るくない、サイトの配色の色（lib/readable.ts の veilOf）。
 * 白との差が 4.5 になる明るさは 0.466。膜をかけた明るさ＝写真 ×（1 − 濃さ）＋ 0.075 × 濃さ
 */
export const veilFor = (tone: number): number => Number(Math.min(0.66, Math.max(0.16, (tone / 100 - 0.466) / (tone / 100 - 0.075) + 0.04 || 0)).toFixed(2));

export type PhotoVersion = { url: string; w: number };
/** その写真の、ある版の並び（小さい順）。1 つしか無いときは空 */
export function photoVersions(url: string): PhotoVersion[] {
  const own = OWN.exec(url);
  if (own) {
    const width = Number(own[2]);
    const small = smallerWidths(width);
    return small.length ? [...small.map((w) => ({ url: `${own[1]}-${w}.webp`, w })), { url, w: width }] : [];
  }
  if (!url.includes('unsplash.com/')) return [];
  try {
    const u = new URL(url);
    if (!STOCK.test(u.hostname)) return [];
    const width = Number(u.searchParams.get('w')) || 0;
    if (width < 600 || width > 4000) return [];
    const at = (w: number) => { const v = new URL(u); v.searchParams.set('w', String(w)); if (v.searchParams.has('h')) v.searchParams.set('h', String(Math.round(Number(u.searchParams.get('h')) * w / width))); return { url: v.toString(), w }; };
    return [...smallerWidths(width).map(at), { url, w: width }];
  } catch { return []; }
}
/** <img> の srcset の値（逃がす前）。版が 1 つなら '' */
export const srcsetOf = (url: string): string => photoVersions(url).map((v) => `${v.url} ${v.w}w`).join(', ');
/** 幅 want px で足りる所で使う、いちばん小さい版の URL */
export const photoFor = (url: string, want: number): string => photoVersions(url).find((v) => v.w >= want)?.url ?? url;
/** 公開ページのスクリプトの中で使う、同じ仕事の関数（商品の一覧。自分で置いた写真だけ） */
export const PHOTO_FOR_JS = `function lhpPhoto(u,want){var m=/^(https?:\\/\\/[^\\s"'<>()]+\\.w(\\d{3,4}))\\.webp$/.exec(u||'');if(!m)return u;for(var i=0,s=[${PHOTO_STEPS.join(',')}];i<s.length;i++)if(s[i]>=want&&s[i]<=m[2]*0.85)return m[1]+'-'+s[i]+'.webp';return u}`;
