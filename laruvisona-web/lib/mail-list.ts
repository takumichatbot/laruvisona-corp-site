/*
  お知らせのメールの、登録者と送る相手。Web（/laruHP/newsletter）・アプリ（hp.newsletter）・API で同じ決まりを使う。2026-12-31
  前は、表の取り込みが 1 人ずつサイトの登録の口（1 時間に 5 人まで）を通っていたので、6 人目から入らなかった。
  しかも、配信を止めた方まで、また届く状態に戻していた。お店が足すときは、専用の口（/api/newsletter/[siteId]/subscribers の POST）で、
  止めた方は止めたままにする。
*/
import { csvRows } from './csv';

const DAY = 86_400_000;
export const MAIL_SEGMENTS: Array<{ value: 'all' | 'new' | 'mid' | 'veteran'; label: string; in: (ageMs: number) => boolean }> = [
  { value: 'all', label: '全員', in: () => true },
  { value: 'new', label: 'この 30 日に登録した人', in: (a) => a >= 0 && a <= 30 * DAY },
  { value: 'mid', label: '登録から 30〜90 日の人', in: (a) => a > 30 * DAY && a <= 90 * DAY },
  { value: 'veteran', label: '登録から 90 日より長い人', in: (a) => a > 90 * DAY },
];

export type MailPerson = { email: string; name: string };
export const MAIL_ADDRESS = /^[^\s@,、]+@[^\s@,、]+\.[^\s@,、]+$/;
/** 1 回の保存で送る数（画面は、これより多いときに分けて送る） */
export const MAIL_ADD_MAX = 500;

/**
 * 表か、貼り付けた文から、メールアドレスとお名前を読む。
 * 1 行に 1 人。メールアドレスは、どの列にあってもよい。お名前の列は、見出し（名前・氏名・name）があればそこ、無ければメールの次の欄
 */
export function readPeople(text: string): { rows: MailPerson[]; bad: number } {
  const all = csvRows(text), clean = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();
  if (!all.length) return { rows: [], bad: 0 };
  const isAddress = (v: string) => MAIL_ADDRESS.test(v.toLowerCase()) && v.length <= 254;
  const headed = !all[0].some((v) => v.includes('@')), head = headed ? all[0].map((h) => h.toLowerCase()) : [];
  const nameAt = head.findIndex((h) => /名前|氏名|お名|name/.test(h) && !/mail|メール|会社|company/.test(h));
  const seen = new Set<string>(), rows: MailPerson[] = [];
  let bad = 0;
  for (const cols of headed ? all.slice(1) : all) {
    // 「山田 太郎 taro@example.com」のように、1 つの欄に続けて書いてあるときも読む
    let at = cols.findIndex(isAddress), email = at >= 0 ? cols[at] : '', name = '';
    if (at < 0) {
      at = cols.findIndex((c) => c.split(/[\s　<>＜＞、]+/).some(isAddress));
      if (at < 0) { bad++; continue; }
      const parts = cols[at].split(/[\s　<>＜＞、]+/).filter(Boolean);
      email = parts.find(isAddress)!; name = parts.filter((p) => p !== email).join(' ');
    }
    email = email.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    if (nameAt >= 0) name = clean(cols[nameAt]);
    else if (!name) name = clean(cols[at + 1]) && !/^\d{4}[-/年]/.test(clean(cols[at + 1])) ? clean(cols[at + 1]) : at > 0 ? clean(cols[at - 1]) : '';
    rows.push({ email, name: name.slice(0, 100) });
  }
  return { rows, bad };
}

/** 足した結果の一文（Web・アプリ） */
export type AddResult = { added: number; already: number; stopped: number };
export function addText(r: AddResult, bad = 0): string {
  const out = [r.added ? `${r.added.toLocaleString('ja-JP')} 人を足しました。` : '新しく足した方は、いません。'];
  if (r.already) out.push(`もう登録されている方が ${r.already.toLocaleString('ja-JP')} 人いました。`);
  if (r.stopped) out.push(`前に配信を止めた方 ${r.stopped.toLocaleString('ja-JP')} 人は、止めたままです（ご本人がサイトから登録し直すと、また届きます）。`);
  if (bad) out.push(`メールアドレスを読めなかった行が ${bad.toLocaleString('ja-JP')} 行ありました。`);
  return out.join('');
}
