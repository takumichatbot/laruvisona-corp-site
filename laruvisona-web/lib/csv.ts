/*
  表（CSV）の書き出しと読み込み。管理画面の「表で保存」と、メールの登録者の取り込みで使う。2026-12-31
  ・書き出し：Excel で開いても文字が化けない（はじめに BOM）。お客さまが入れた「=…」などが、数式として動かないようにする
  ・読み込み：Excel が書き出す Shift_JIS も読む。引用符の中のカンマ・改行も、そのまま読む
*/
type Cell = string | number | null | undefined;

/** 電話番号（+81 90…）や、ふつうの数は、そのまま。それ以外で = + - @ から始まる文字は、頭に ' を付ける */
const PLAIN_NUMBER = /^[+-]?[\d(][\d\s().,-]*$/;
function cell(v: Cell): string {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t]/.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}
export const csvText = (rows: Cell[][]): string => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');

/** ブラウザで、表のファイルとして保存する */
export function saveCsv(fileName: string, rows: Cell[][]): void {
  const url = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
  a.href = url; a.download = fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** ファイルの中身を文字にする：UTF-8 として読めなければ、Shift_JIS（日本語の Excel） */
export function csvDecode(buf: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch { return new TextDecoder('shift_jis').decode(buf); }
}

/** 1 つずつの欄に分ける。区切りは、タブがあればタブ、なければカンマ */
export function csvRows(text: string): string[][] {
  const sep = text.split(/\r?\n/, 1)[0]?.includes('\t') ? '\t' : ',', rows: string[][] = [];
  let row: string[] = [], cur = '', quoted = false;
  const end = () => { row.push(cur.trim()); cur = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += c; }
    else if (c === '"' && !cur.trim()) { quoted = true; cur = ''; }
    else if (c === sep) end();
    else if (c === '\n') { end(); rows.push(row); row = []; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { end(); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}
