/*
  larubot のフォーム（larubot.tokyo/f/<フォームの ID>）の URL と、ページの中に出す部品。2026-12-23（部品は 2026-12-27）

  「お問い合わせ内容」の欄に、初めの文を入れる引数 laru_message（larubot 側の出荷 387・「Web の返事 02」の 1）。
  ・入る先は、フォームの最初の「複数行」の項目だけ。お名前・メール・電話・選ぶ項目には入らない
  ・500 字まで（長い分は、larubot 側が後ろを切る）。改行は残る
  ・入るのは、開いたとき（読み込み）の 1 回だけ。フォームの上に、あらかじめ入れてあることが出る。自由に書き直せる
  ・連絡先などの個人の情報は、入れない（URL は通信の記録に残る）。入れるのは、試算の内容（何を・大きさ・目安の金額）だけ
*/
/** ページの中にフォームを出す部品（<laru-form>）のファイル。1 ページに 1 回でよい（larubot の「Web の返事 12」） */
export const LARU_FORM_SCRIPT = 'https://larubot.tokyo/static/form.js';
export const LARU_MESSAGE_PARAM = 'laru_message';
export const LARU_MESSAGE_MAX = 500;

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * フォームへ渡す文に整える：制御文字を外す（改行は残す）・500 字まで。
 * 長いときは、行の切れ目で切る（行の途中で終わる文を、相手に送らせない）。1 行目だけで長いときは、そのまま 500 字で切る。
 */
export function messageForForm(text: string): string {
  const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(CONTROL, '').trim();
  if (Array.from(clean).length <= LARU_MESSAGE_MAX) return clean;
  const kept: string[] = [];
  let used = 0;
  for (const line of clean.split('\n')) {
    const need = Array.from(line).length + (kept.length ? 1 : 0);
    if (used + need > LARU_MESSAGE_MAX) break;
    kept.push(line);
    used += need;
  }
  return kept.length ? kept.join('\n').trimEnd() : Array.from(clean).slice(0, LARU_MESSAGE_MAX).join('');
}

/** フォームの URL。message があれば、「お問い合わせ内容」に初めの文を入れる形にする */
export function larubotFormUrl(formId: string, message = ''): string {
  const base = `https://larubot.tokyo/f/${encodeURIComponent(formId)}`;
  const text = messageForForm(message);
  return text ? `${base}?${LARU_MESSAGE_PARAM}=${encodeURIComponent(text)}` : base;
}
