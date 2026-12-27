/*
  LARU の紹介：運営の画面（/laruHP/admin/partner）の読む・直す。2026-12-28
  ・振り込みの一覧（だれに・いくら・いつまで・口座）と、「振り込んだ」。押すと、相手にメールが届く
  ・参加している人の一覧（紹介する場所・押された数・登録・報酬）。中身を見た日を控える・止める・戻す
    （アフィリエイト広告を頼む側の会社は、紹介の中身を確かめて、直してもらえるようにしておく決まり。消費者庁の管理の指針）
  口座の番号を読むのは、ここだけ
*/
import { webLoginConfig } from '../hp-account/web-login';
import { openBank, type Bank } from './bank';
import { paidMail, sendRefMail, type RefSender } from './mail';
import { jstDay } from './rules';
import { memberMail, operatorMembers, operatorPayouts, RefError, setMember, setPayout, type OperatorMember, type RefDb, type RefPayout } from './store';

export type OperatorPayoutRow = RefPayout & { bank: Bank | null; email: string };
export type OperatorView = { today: string; payouts: OperatorPayoutRow[]; members: OperatorMember[] };
export async function operatorView(db: RefDb, now: Date): Promise<OperatorView> {
  const [payouts, members] = await Promise.all([operatorPayouts(db), operatorMembers(db)]), cfg = webLoginConfig();
  return { today: jstDay(now), members, payouts: payouts.map(({ bank_enc, ...p }) => ({ ...p, bank: cfg.ok && p.state !== 'paid' ? openBank(cfg.cfg.keys, bank_enc) : null })) };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, DAY = /^\d{4}-\d{2}-\d{2}$/, CID = /^[A-Za-z0-9_:.-]{1,200}$/;
export async function operatorChange(db: RefDb, body: Record<string, unknown>, now: Date, send: RefSender = sendRefMail): Promise<{ said: string }> {
  const id = typeof body.id === 'string' ? body.id : '', note = typeof body.note === 'string' ? body.note : undefined;
  if (body.op === 'paid') {
    const day = typeof body.day === 'string' && DAY.test(body.day) ? body.day : jstDay(now);
    if (!UUID.test(id) || day > jstDay(now) || day < '2026-12-01') throw new RefError(400, '振り込んだ日を確かめてください', 'day');
    const p = await setPayout(db, id, { state: 'paid', paidOn: day, note });
    if (!p) throw new RefError(409, 'もう「振り込んだ」になっています');
    const m = await memberMail(db, p.cid);
    const sent = m ? await send(m.email, paidMail({ ...p, paid_on: day }), `ref-paid-${p.id}`) : false;
    return { said: sent ? '「振り込んだ」にして、相手にメールを送りました' : '「振り込んだ」にしました（メールは送れていません）' };
  }
  if (body.op === 'hold' || body.op === 'due') {
    if (!UUID.test(id)) throw new RefError(400, '行を確かめてください');
    const p = await setPayout(db, id, { state: body.op === 'hold' ? 'held' : 'due', note });
    if (!p) throw new RefError(409, 'もう、その状態です');
    return { said: body.op === 'hold' ? '確かめるまで、振り込みを待つことにしました' : '振り込む一覧に戻しました' };
  }
  if (body.op === 'checked' || body.op === 'stop' || body.op === 'resume' || body.op === 'note') {
    const cid = typeof body.cid === 'string' && CID.test(body.cid) ? body.cid : '';
    if (!cid) throw new RefError(400, '参加している人を確かめてください');
    const m = await setMember(db, cid, { note, ...(body.op === 'checked' ? { checked: true } : {}), ...(body.op === 'stop' ? { state: 'stopped' as const } : body.op === 'resume' ? { state: 'active' as const } : {}) });
    if (!m) throw new RefError(404, '参加している人が見つかりません');
    return { said: body.op === 'checked' ? '紹介の中身を見た日を控えました' : body.op === 'stop' ? '参加を止めました（リンクを押しても数えず、振り込みも待ちます）' : body.op === 'resume' ? '参加を戻しました' : 'メモを保存しました' };
  }
  throw new RefError(400, 'できないことです');
}
/** 振り込みに使う表（CSV。Excel で開けるように、頭に BOM） */
export function payoutCsv(rows: OperatorPayoutRow[]): string {
  const cell = (v: string) => { const s = /^[=+\-@\t]/.test(v) ? `'${v}` : v; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['振り込む日まで', '銀行', '支店', '種類', '口座番号', '名義（カナ）', '金額', 'お名前', 'しめた月'];
  return `\uFEFF${[head, ...rows.filter((r) => r.state === 'due' && r.bank).map((r) => [r.due_on, r.bank!.bank, r.bank!.branch, r.bank!.kind, r.bank!.number, r.bank!.holder, String(r.amount), r.name, r.month.slice(0, 7)])].map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`;
}
