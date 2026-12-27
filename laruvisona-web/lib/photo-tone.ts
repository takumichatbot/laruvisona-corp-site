/*
  写真の明るさ。最初の画面で、写真の上に文字を置くときの「膜」の濃さを決めるのに使う。2026-12-28
  前は、真っ白な写真でも白い文字が読めるように、どの写真にも同じ濃い膜（約 66%）をかけていた。夜や森の写真まで、くすんで見えていた。
  置くとき（lib/photo-store.ts）に測って、写真の名前に書いておく（….t56.w2000.webp）。公開ページもプレビューも、名前を読むだけで済む（lib/photo-sizes.ts の photoTone）
*/
import sharp from 'sharp';

const linear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const gray = (l: number) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);

/** 文字が乗る所（上下と端を除いた真ん中）の、明るいほうから 5% の所の明るさ。0（黒）〜99（白）。測れなければ null */
export async function measureTone(input: Buffer): Promise<number | null> {
  try {
    const { width: w = 0, height: h = 0 } = await sharp(input).metadata();
    if (w < 50 || h < 50) return null;
    const box = { left: Math.round(w * 0.04), top: Math.round(h * 0.18), width: Math.round(w * 0.92), height: Math.round(h * 0.68) };
    const px = await sharp(input).extract(box).resize(160, 120, { fit: 'fill' }).flatten({ background: '#ffffff' }).toColourspace('srgb').removeAlpha().raw().toBuffer();
    const all: number[] = [];
    for (let i = 0; i + 2 < px.length; i += 3) all.push(0.2126 * linear(px[i]) + 0.7152 * linear(px[i + 1]) + 0.0722 * linear(px[i + 2]));
    all.sort((a, b) => a - b);
    return Math.min(99, Math.max(0, Math.round(gray(all[Math.floor(all.length * 0.95)]) * 100)));
  } catch { return null; }
}
