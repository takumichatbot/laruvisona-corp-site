/*
  LARU の紹介：画面（Web の /laruHP/partner・アプリの hp.partner）が使う、読む・直す。2026-12-28
  できるのは、会社の管理者だけ（報酬と口座のことなので）。エージェンシーのクライアントの会社では使えない
*/
import { webLoginConfig } from '../hp-account/web-login';
import type { HpContext } from '../hp-account/context';
import { siteAdminRefusal } from '../hp-account/scope';
import { bankHint, readBank, sealBank } from './bank';
import { joinedMail, operatorJoined, operatorMailTo, sendRefMail, type RefSender } from './mail';
import { refLive, refOpen } from './open';
import { dayLabel, dueOn, monthLabel, REF, REF_NO_PROMISE, REF_SHORT, refUrl, refUrlShown, yen, yenIn } from './rules';
import { changeCode, changeMember, joinProgram, leaveProgram, putBank, RefError, refMember, refSummary, type RefDb, type RefSummary } from './store';
import { REF_IMAGES, refWords, type RefWord } from './words';

export type RefView = {
  live: boolean; joined: boolean; stopped: boolean;
  rules: ReadonlyArray<[string, string]>; promise: string; termsUrl: string;
  me: null | {
    name: string; email: string; places: string; bank: string | null; code: string; url: string; urlShown: string;
    numbers: { clicks: number; clicksAll: number; joined: number; paying: number };
    /** 今月の報酬（いまの分）と、その振込のこと */
    now: { label: string; amount: string; note: string };
    months: Array<{ month: string; label: string; count: number; reward: string }>;
    payouts: Array<{ label: string; amount: string; state: string; due: boolean }>;
    words: RefWord[]; images: Array<{ url: string; name: string; w: number; h: number }>;
  };
};
const STATE = { due: (d: string) => `${dayLabel(d)}までに振り込みます`, paid: (d: string) => `${dayLabel(d)}に振り込みました`, held: () => '確かめています' };

/** 今月の見込みの下に出す文。waiting：まだ振込に入れていない合計（今月の分も入っている） */
export function payNote(s: Pick<RefSummary, 'month' | 'waiting'>, bank: boolean): string {
  if (s.waiting >= REF.min) return bank ? `今月の末にしめて、${dayLabel(dueOn(s.month))}までに振り込みます` : '振り込み先の口座を登録してください';
  return s.waiting > 0 ? `合計が ${yenIn(REF.min)}に届いた月に、まとめて振り込みます（いま ${yenIn(s.waiting)}）` : `合計が ${yenIn(REF.min)}に届いた月に、まとめて振り込みます`;
}
export async function refView(db: RefDb, cid: string): Promise<RefView> {
  const { member, code } = await refMember(db, cid);
  const base = { live: refLive(), rules: REF_SHORT, promise: REF_NO_PROMISE, termsUrl: 'https://laruhp.com/partner/terms' };
  if (!member || member.state !== 'active') return { ...base, joined: false, stopped: member?.state === 'stopped', me: null };
  const s = await refSummary(db, cid), url = refUrl(code), month = s.months.find((m) => m.month === s.month)?.reward ?? 0;
  return {
    ...base, joined: true, stopped: false,
    me: {
      name: member.name, email: member.email, places: member.places, bank: member.bank_hint, code, url, urlShown: refUrlShown(code),
      numbers: { clicks: s.clicks.month, clicksAll: s.clicks.total, joined: s.joined, paying: s.paying },
      now: { label: `${monthLabel(s.month)}の報酬の見込み`, amount: yen(month), note: payNote(s, !!member.bank_hint) },
      months: s.months.map((m) => ({ month: m.month, label: monthLabel(m.month), count: m.count, reward: yen(m.reward) })),
      payouts: s.payouts.map((p) => ({ label: `${monthLabel(p.month)}まで`, amount: yen(p.amount), due: p.state === 'due', state: p.state === 'paid' && p.paid_on ? STATE.paid(p.paid_on) : p.state === 'held' ? STATE.held() : member.bank_hint ? STATE.due(p.due_on) : '振り込み先の口座を登録してください' })),
      words: refWords(url), images: REF_IMAGES.map((i) => ({ url: i.file, name: i.name, w: i.w, h: i.h })),
    },
  };
}

type Input = Record<string, unknown>;
export async function refChange(db: RefDb, who: { cid: string; sub: string; email: string | null }, body: Input, now: Date, send: RefSender = sendRefMail): Promise<{ view: RefView; said: string }> {
  const { cid, sub, email } = who, op = body.op;
  const done = async (said: string) => ({ view: await refView(db, cid), said });
  if (op === 'join') {
    if (!email) throw new RefError(400, '先に、LARU アカウントのメールアドレスの確認を済ませてください');
    const { member, code } = await joinProgram(db, { cid, sub, email, name: body.name, places: body.places, agree: body.agree });
    await Promise.all([send(member.email, joinedMail(member.name, code), `ref-join-${cid}-${member.agreed_at}`), send(operatorMailTo(), operatorJoined(member), `ref-join-op-${cid}-${member.agreed_at}`)]);
    return done('参加できました。あなたの紹介リンクができています');
  }
  const { member } = await refMember(db, cid);
  if (!member || member.state !== 'active') throw new RefError(409, '参加していません。画面を開き直してください');
  if (op === 'code') { await changeCode(db, cid, body.code); return done('リンクの文字を変えました。前のリンクも、そのまま使えます'); }
  if (op === 'member') { await changeMember(db, cid, { name: body.name, places: body.places }); return done('保存しました'); }
  if (op === 'bank') {
    const r = readBank(body), cfg = webLoginConfig();
    if (!r.ok) throw new RefError(400, r.error, r.field);
    if (!cfg.ok) throw new RefError(503, 'いま、口座を登録できません。少し時間をおいてお試しください。');
    await putBank(db, cid, sealBank(cfg.cfg.keys, r.bank), bankHint(r.bank));
    return done('振り込み先を登録しました');
  }
  if (op === 'bank-off') { await putBank(db, cid, null, null); return done('振り込み先を消しました'); }
  if (op === 'leave') {
    const rows = await leaveProgram(db, cid, now);
    return done(rows.length ? `参加をやめました。残りの ${yenIn(rows[0].amount)}は、${dayLabel(rows[0].due_on)}までに振り込みます` : '参加をやめました');
  }
  throw new RefError(400, 'できないことです');
}

/** その人が、紹介の画面を使えるか。使えないときは、断りの答え */
export function refRefusal(ctx: HpContext): Response | null {
  const no = (status: number, error: string, code: string) => Response.json({ error, code }, { status });
  if (ctx.scope.mode !== 'larubot' || !refOpen(ctx.user.email)) return no(404, 'まだ使えません', 'not_open');
  if (ctx.scope.agency) return no(409, 'エージェンシーのお客さまの会社では使えません。自分の会社に切り替えてください', 'agency_client');
  return siteAdminRefusal(ctx.scope);
}
