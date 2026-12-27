/*
  LARU の紹介：振込先（銀行の口座）。2026-12-28
  ・置くときは暗号（AES-256-GCM。LARU_HP_SESSION_KEY。用途の印 ref-bank）。画面に戻すのは、銀行の名前と、番号の末尾 3 けただけ
  ・もとの番号を読むのは、運営が振り込むときの一覧（lib/referral/operator.ts）だけ
  ・名義は、振込に使える字（全角カタカナ・英大文字・数字・かっこ・ハイフン・ピリオド・空白）にそろえる
*/
import { seal, unseal, type SessionKeys } from '../hp-account/web-session';

export type Bank = { bank: string; branch: string; kind: '普通' | '当座' | '貯蓄'; number: string; holder: string };
const PURPOSE = 'ref-bank';
const KINDS = ['普通', '当座', '貯蓄'] as const;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const kata = (s: string): string => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).toUpperCase();
/** 小さい字は、振込では大きい字（キャ → キヤ）。長音の「ー」は使える */
const BIG: Record<string, string> = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ッ: 'ツ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ' };

export type BankResult = { ok: true; bank: Bank } | { ok: false; field: keyof Bank; error: string };
export function readBank(v: unknown): BankResult {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const no = (field: keyof Bank, error: string): BankResult => ({ ok: false, field, error });
  const bank = text(o.bank, 40), branch = text(o.branch, 40), kind = text(o.kind, 4) as Bank['kind'], number = text(o.number, 20).replace(/[\s-]/g, ''), holder = Array.from(kata(text(o.holder, 60))).map((c) => BIG[c] ?? c).join('');
  if (bank.length < 2) return no('bank', '銀行の名前を入れてください');
  if (!branch) return no('branch', '支店の名前（か番号）を入れてください');
  if (!KINDS.includes(kind)) return no('kind', '普通・当座・貯蓄から選んでください');
  if (!/^\d{1,8}$/.test(number)) return no('number', '口座の番号は、数字だけで入れてください（ゆうちょ銀行は、振込用の番号）');
  if (!holder) return no('holder', '口座の名義を、カタカナで入れてください');
  if (!/^[ァ-ヴーA-Z0-9().\- ]+$/.test(holder)) return no('holder', '名義は、通帳に書いてあるカタカナで入れてください（漢字は使えません）');
  return { ok: true, bank: { bank, branch, kind, number: number.padStart(7, '0'), holder } };
}
export const sealBank = (keys: SessionKeys, b: Bank): string => seal(keys, JSON.stringify(b), PURPOSE);
export function openBank(keys: SessionKeys, sealed: string | null | undefined): Bank | null {
  try { const r = readBank(JSON.parse(unseal(keys, sealed, PURPOSE) ?? 'null')); return r.ok ? r.bank : null; } catch { return null; }
}
/** 画面に出す分（銀行の名前と、番号の末尾 3 けた） */
export const bankHint = (b: Bank): string => `${b.bank}　${b.branch}　${b.kind}　末尾\u00a0${b.number.slice(-3)}`;
