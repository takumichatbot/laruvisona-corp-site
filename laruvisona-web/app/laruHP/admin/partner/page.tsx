'use client';
/*
  運営：LARU の紹介（/laruHP/admin/partner）。2026-12-28（自社用の画面。メニューには出さない。運営ダッシュボードから開く）
  上：振り込み（これから払う分・確かめている分・払った分）。下：参加している人（紹介する場所・数・報酬・中身を見た日）
  読み書きは /api/admin/referral（lib/referral/operator.ts）。運営の人だけ
*/
import { useCallback, useEffect, useMemo, useState } from 'react';
import AppShell from '@/components/laruhp/AppShell';
import { Err, Field, Go, num, s, Say, send, Sheet, Text, Wait } from '@/components/affiliate/kit';
import type { OperatorPayoutRow, OperatorView } from '@/lib/referral/operator';
import { dayLabel, monthLabel, yen } from '@/lib/referral/rules';
import type { OperatorMember } from '@/lib/referral/store';

const STATE: Record<OperatorMember['state'], string> = { active: '参加中', stopped: '止めている', left: 'やめた' };
const at = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }) : 'まだ');

export default function OperatorPartnerPage() {
  const [view, setView] = useState<OperatorView | null>(null), [error, setError] = useState(''), [said, setSaid] = useState(''), [pay, setPay] = useState<OperatorPayoutRow | null>(null), [who, setWho] = useState<OperatorMember | null>(null), [old, setOld] = useState(false), [find, setFind] = useState('');
  const load = useCallback(async () => {
    const r = await send<OperatorView>('/api/admin/referral');
    if (r.ok) { setView(r.data); setError(''); } else setError(r.status === 403 ? '運営の人だけが見られます。' : r.error);
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  const act = async (body: Record<string, unknown>) => {
    const r = await send<{ said: string }>('/api/admin/referral', body);
    if (r.ok) { setPay(null); setWho(null); setSaid(r.data.said); window.setTimeout(() => setSaid(''), 6000); await load(); }
    return r.ok ? '' : r.error;
  };
  const due = view?.payouts.filter((p) => p.state === 'due') ?? [], held = view?.payouts.filter((p) => p.state === 'held') ?? [], paid = view?.payouts.filter((p) => p.state === 'paid') ?? [], ready = due.filter((p) => p.bank);
  const people = useMemo(() => (view?.members ?? []).filter((m) => `${m.name} ${m.email} ${m.code} ${m.places}`.toLowerCase().includes(find.trim().toLowerCase())), [view, find]);
  return (
    <AppShell title="LARU の紹介（運営）" lead="振り込みと、参加している人。自社用の画面です。">
      <div className={s.wrap}>
        <Err text={error} />
        {!view && !error ? <section className={s.win}><Wait>読み込んでいます</Wait></section> : null}
        {view && <>
          <section className={s.win}>
            <div className={s.hd}><div><h2>これから振り込む分</h2><p>{due.length ? `${due.length} 件・合計 ${yen(due.reduce((t, p) => t + p.amount, 0))}` : 'いまは、ありません'}</p></div>{ready.length > 0 && <a className={s.b2} href="/api/admin/referral?csv=1" style={{ textDecoration: 'none' }}>振り込みの表（CSV）</a>}</div>
            {due.length > 0 && <Payouts rows={due} today={view.today} onPay={setPay} />}
            {held.length > 0 && <><h3 className={s.lab} style={{ marginTop: 22 }}>確かめるまで待っている分</h3><Payouts rows={held} today={view.today} onPay={setPay} /></>}
            {paid.length > 0 && <div style={{ marginTop: 18 }}><Go kind={3} onClick={() => setOld((v) => !v)}>{old ? '払った分を閉じる' : `払った分を見る（${paid.length} 件）`}</Go>{old && <ul className={s.list}>{paid.map((p) => <li key={p.id}><div><b>{p.name}　{yen(p.amount)}</b><small>{monthLabel(p.month)}までの分</small></div><small>{p.paid_on ? `${dayLabel(p.paid_on)}に振り込み` : ''}</small></li>)}</ul>}</div>}
          </section>
          <section className={s.win}>
            <div className={s.hd}><div><h2>参加している人</h2><p>{view.members.length} 人。紹介する場所を、ときどき開いて、広告だと分かるか・公式に見えないか・大げさな言い方が無いかを確かめます。</p></div></div>
            <div className={s.tools}><input className={s.in} type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="名前・メール・リンクの文字でさがす" aria-label="参加している人をさがす" /></div>
            {people.length ? <div className={s.scroll}><table className={s.table}><thead><tr><th scope="col">人</th><th scope="col">様子</th><th scope="col" className={s.r}>押された</th><th scope="col" className={s.r}>登録</th><th scope="col" className={s.r}>報酬</th><th scope="col">中身を見た日</th><th scope="col"><span className={s.sr}>開く</span></th></tr></thead>
              <tbody>{people.map((m) => <tr key={m.cid}><td><b>{m.name}</b><br /><small>{m.email}　/r/{m.code}</small></td><td><span className={m.state === 'active' ? `${s.tag} ${s.on}` : s.gone}>{STATE[m.state]}</span></td><td className={s.r}>{num(m.clicks)}</td><td className={s.r}>{num(m.joined)}</td><td className={s.r}>{yen(m.reward)}</td><td>{at(m.checked_at)}</td><td className={s.r}><Go kind={2} onClick={() => setWho(m)}>見る</Go></td></tr>)}</tbody></table></div> : <p className={s.note}>まだ、いません。</p>}
          </section>
        </>}
      </div>
      <Say text={said} />
      {pay && view && <PaySheet p={pay} today={view.today} act={act} onClose={() => setPay(null)} />}
      {who && <WhoSheet m={who} act={act} onClose={() => setWho(null)} />}
    </AppShell>
  );
}

function Payouts({ rows, today, onPay }: { rows: OperatorPayoutRow[]; today: string; onPay: (p: OperatorPayoutRow) => void }) {
  return <ul className={s.list}>{rows.map((p) => <li key={p.id}><div style={{ minWidth: 0 }}><b>{p.name}　{yen(p.amount)}</b>
    <small style={{ overflowWrap: 'anywhere' }}>{p.bank ? `${p.bank.bank}　${p.bank.branch}　${p.bank.kind}　${p.bank.number}　${p.bank.holder}` : '口座が、まだ登録されていません'}</small><small style={p.due_on < today ? { color: '#b42318' } : undefined}>{dayLabel(p.due_on)}まで（{monthLabel(p.month)}までの分）{p.note ? `　メモ：${p.note}` : ''}</small></div>
    <Go kind={p.bank && p.state === 'due' ? 1 : 2} onClick={() => onPay(p)}>{p.state === 'held' ? '見る' : '振り込んだ'}</Go></li>)}</ul>;
}
type Act = (body: Record<string, unknown>) => Promise<string>;
function PaySheet({ p, today, act, onClose }: { p: OperatorPayoutRow; today: string; act: Act; onClose: () => void }) {
  const [day, setDay] = useState(today), [note, setNote] = useState(p.note), [busy, setBusy] = useState(''), [bad, setBad] = useState('');
  const go = async (op: string) => { setBusy(op); setBad(await act({ op, id: p.id, day, note })); setBusy(''); };
  return <Sheet title={`${p.name}　${yen(p.amount)}`} lead={p.bank ? `${p.bank.bank}　${p.bank.branch}　${p.bank.kind}　${p.bank.number}　${p.bank.holder}` : '口座が、まだ登録されていません'} onClose={onClose}
    foot={<>{p.state === 'held' ? <Go kind={2} busy={busy === 'due'} onClick={() => void go('due')}>振り込む一覧に戻す</Go> : <Go kind={2} busy={busy === 'hold'} onClick={() => void go('hold')}>確かめるまで待つ</Go>}<Go busy={busy === 'paid'} disabled={!p.bank} onClick={() => void go('paid')}>振り込んだ</Go></>}>
    <Field label="振り込んだ日" help="押すと、相手に「振り込みました」のメールが届きます。銀行での振り込みが済んでから押してください"><input className={s.in} type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} /></Field>
    <Field label="メモ（運営だけ）"><Text value={note} onChange={setNote} area={2} maxLength={1000} /></Field><Err text={bad} />
  </Sheet>;
}
function WhoSheet({ m, act, onClose }: { m: OperatorMember; act: Act; onClose: () => void }) {
  const [note, setNote] = useState(m.note), [busy, setBusy] = useState(''), [bad, setBad] = useState('');
  const go = async (op: string) => { setBusy(op); setBad(await act({ op, cid: m.cid, note })); setBusy(''); };
  return <Sheet title={m.name} lead={`${m.email}　・　laruhp.com/r/${m.code}`} dirty={note !== m.note} onClose={onClose} foot={<>{m.state === 'stopped' ? <Go kind={2} busy={busy === 'resume'} onClick={() => void go('resume')}>参加を戻す</Go> : m.state === 'active' ? <button type="button" className={`${s.b3} ${s.bad}`} onClick={() => void go('stop')}>参加を止める</button> : null}<Go kind={2} busy={busy === 'note'} onClick={() => void go('note')}>メモを保存</Go><Go busy={busy === 'checked'} onClick={() => void go('checked')}>中身を見た</Go></>}>
    <div><span className={s.lab}>紹介する場所</span><p style={{ margin: 0, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{m.places}</p></div>
    <ul className={s.list}><li><b>参加した日</b><span>{at(m.agreed_at)}（決まりの版 {m.terms}）</span></li><li><b>まだ振り込みに入れていない報酬</b><span>{yen(m.waiting)}</span></li><li><b>振り込み先</b><span>{m.bank_hint ?? 'まだ'}</span></li><li><b>最後に中身を見た日</b><span>{at(m.checked_at)}</span></li></ul>
    <Field label="メモ（運営だけ）"><Text value={note} onChange={setNote} area={3} maxLength={1000} /></Field><Err text={bad} />
    <p className={s.note}>止めると、リンクを押した人を数えなくなり、振り込みも待つ形になります。先に、直してほしい所をメールで伝えてください。</p>
  </Sheet>;
}
