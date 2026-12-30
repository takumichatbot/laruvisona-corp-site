/*
  LARU の紹介：LARUbot・LARU CALL・LARU SEO を Web で契約した分を、報酬の明細にする。2026-12-28（文書 035 の 5 章・「Web の返事 22」の 3 章）
  お支払いは larubot の側にあるので、毎晩、紹介された会社の「受け取れたお支払いの一覧」を読んで、足りない分を足す。
  ・0 円の月と、1 回だけの物（番号の用意代・追加の件数）は数えない。12 か月の数えはじめにも、しない
  ・返した額（refunded）は、返した合計で届く。前に引いた分との差だけを、気づいた月の明細から引く
  ・アプリで買った分と、LARU HP のプランに付いてくる分は、この一覧に入っていない（HP の記録で数える）
*/
import type { HpServerClient } from '../laru-auth/hp-server-client';
import { jstDay } from './rules';
import { refPaid, refRefund, refRows, type RefCustomer, type RefDb } from './store';

export type ChargesNoted = { added: number; back: number; odd: number };
export async function noteCharges(db: RefDb, larubot: Pick<HpServerClient, 'charges'>, c: Pick<RefCustomer, 'cid' | 'joined_at'>, now: Date): Promise<ChargesNoted> {
  const { items, odd } = await larubot.charges(c.cid, jstDay(new Date(c.joined_at))), out: ChargesNoted = { added: 0, back: 0, odd };
  const list = items.filter((x) => !x.once && x.amount > 0).sort((a, b) => a.paidAt.localeCompare(b.paidAt)); // 古い順：はじめてのお支払いの日から、12 か月を数える
  if (!list.length) return out;
  const rows = await refRows(db, c.cid, 'larubot'), known = new Set(rows.map((r) => r.source_ref));
  for (const x of list) {
    if (!known.has(x.id) && (await refPaid(db, { cid: c.cid, source: 'larubot', ref: x.id, service: x.service, paid: x.amount, at: x.paidAt })) === 'ok') out.added++;
    if (!x.refunded) continue;
    const before = rows.reduce((s, r) => s + (r.paid < 0 && r.source_ref.startsWith(`${x.id}:r:`) ? -r.paid : 0), 0), more = Math.min(x.refunded, x.amount) - before;
    if (more > 0 && (await refRefund(db, { source: 'larubot', of: x.id, ref: `t${x.refunded}`, amount: more, at: now.toISOString() })) === 'ok') out.back++;
  }
  return out;
}
