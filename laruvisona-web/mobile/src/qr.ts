/*
  QR コードのマス目を作る（qrcode-generator：QR コードの考案元の方が書いた、外の部品に頼らない実装）。2026-12-17
  ・誤り訂正は M（15%）。大きさ（型番）は、中身に合わせて自動
  ・URL の日本語は、読み取り機で開ける形（% の形・国際化ドメインは punycode）にしてから入れる
  ・この部品は、QR コードを出す画面を開いたときにだけ読み込む（src/screens-view.ts が import() で読む）
*/
import qrcode from 'qrcode-generator';

export function qrMatrix(text: string): boolean[][] | null {
  let data = text;
  try { if (/^https?:\/\//i.test(text)) data = new URL(text).toString(); } catch { /* URL でなければ、そのまま */ }
  try {
    const utf8 = qrcode.stringToBytesFuncs?.['UTF-8'];
    if (utf8) qrcode.stringToBytes = utf8;
    const qr = qrcode(0, 'M');
    qr.addData(data);
    qr.make();
    const n = qr.getModuleCount();
    return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
  } catch { return null; }
}
