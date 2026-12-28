'use client';
/*
  LARU を紹介する（/laruHP/partner）。2026-12-28（オーナーが見た画像の形）
  参加する前：決まりと、参加の欄。参加したあと：今月の見込み・紹介リンク・押された/登録/契約中・そのまま使える文と画像・明細・振り込み先
  読み書きは /api/referral（lib/referral/service.ts）。アプリの hp.partner と同じ中身
*/
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import { createClient } from '@/lib/supabase/client';
import { Err, Field, Go, num, s, Say, send, Sheet, Text, Wait } from '@/components/affiliate/kit';
import type { RefView } from '@/lib/referral/service';
import p from './partner.module.css';

type View = RefView & { said?: string };
type Me = NonNullable<RefView['me']>;
type Act = (op: string, body?: Record<string, unknown>) => Promise<{ ok: true; said: string } | { ok: false; error: string; field?: string }>;
const TO: ReadonlyArray<[string, string]> = [['', 'LARU HP'], ['demo', '触れる見本'], ['plans', 'LARU HP の料金'], ['bot', 'LARUbot'], ['call', 'LARU CALL'], ['seo', 'LARU SEO']];

export default function PartnerPage() {
  const router = useRouter();
  const [view, setView] = useState<View | null>(null), [error, setError] = useState(''), [closed, setClosed] = useState(false), [said, setSaid] = useState(''), [open, setOpen] = useState<'' | 'code' | 'bank' | 'member' | 'leave'>('');
  const load = useCallback(async () => {
    const r = await send<View>('/api/referral');
    if (r.ok) { setView(r.data); setError(''); } else if (r.status === 401) router.push('/laruHP/auth/login?next=/laruHP/partner'); else if (r.status === 404) setClosed(true); else setError(r.error);
  }, [router]);
  useEffect(() => { void (async () => {
    try { const { data: { user } } = await createClient().auth.getUser(); if (!user) { router.push('/laruHP/auth/login?next=/laruHP/partner'); return; } } catch { /* つぎの読み込みで分かる */ }
    await load();
  })(); }, [load, router]);
  const say = (t: string) => { setSaid(t); window.setTimeout(() => setSaid((x) => (x === t ? '' : x)), 6000); };
  const act: Act = async (op, body = {}) => {
    const r = await send<View>('/api/referral', { op, ...body });
    if (!r.ok) return { ok: false, error: r.error, field: r.field };
    setView(r.data); setOpen(''); say(r.data.said ?? '保存しました'); return { ok: true, said: r.data.said ?? '' };
  };
  const me = view?.me;
  return (
    <AppShell title="LARU を紹介する" lead="紹介リンクから来たお客さまが契約すると、報酬を受け取れます。">
      <div className={s.wrap}>
        <Err text={error} />
        {closed ? <section className={s.win}><p className={s.note}>この画面は、まだ使えません。</p></section> : !view && !error ? <section className={s.win}><Wait>読み込んでいます</Wait></section> : null}
        {view && !view.live && <p className={s.info} style={{ margin: 0 }}>公開の前です。いまは、運営の人にだけ見えています。リンクを押しても、まだ数えません。</p>}
        {view && !me && (view.stopped ? <p className={s.warn} style={{ margin: 0 }}>いまは、参加を止めています。info@laruvisona.jp へご連絡ください。</p> : <Join view={view} act={act} />)}
        {view && me && <Main view={view} me={me} setOpen={setOpen} say={say} />}
      </div>
      <Say text={said} />
      {me && open === 'code' && <CodeSheet me={me} act={act} onClose={() => setOpen('')} />}
      {me && open === 'bank' && <BankSheet me={me} act={act} onClose={() => setOpen('')} />}
      {me && open === 'member' && <MemberSheet me={me} act={act} onClose={() => setOpen('')} />}
      {me && open === 'leave' && <LeaveSheet act={act} onClose={() => setOpen('')} />}
    </AppShell>
  );
}

const Rules = ({ view }: { view: View }) => <ul className={p.rules}>{view.rules.map(([k, v]) => <li key={k}><b>{k}</b>{v}</li>)}</ul>;

function Join({ view, act }: { view: View; act: Act }) {
  const [name, setName] = useState(''), [places, setPlaces] = useState(''), [agree, setAgree] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState<{ error: string; field?: string } | null>(null);
  const go = async () => { setBusy(true); setBad(null); const r = await act('join', { name, places, agree }); setBusy(false); if (!r.ok) setBad(r); };
  const at = (f: string) => (bad?.field === f ? bad.error : undefined);
  return (
    <section className={`${s.win} ${p.join}`}>
      <div><h2>使ってみてよかったら、紹介してください。</h2><p className={s.note} style={{ margin: '0 0 22px', fontSize: 15 }}>あなたのリンクから来たお客さまが、LARU の有料プランを契約すると、報酬をお支払いします。</p><Rules view={view} /></div>
      <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Field label="お名前（振り込みの相手の名前）" help="会社で参加するときは、会社の名前" error={at('name')}><Text value={name} onChange={setName} bad={!!at('name')} maxLength={80} autoComplete="name" /></Field>
        <Field label="紹介する場所" help="サイトや SNS の URL、アカウントの名前。いくつでも" error={at('places')}><Text value={places} onChange={setPlaces} bad={!!at('places')} area={3} maxLength={1000} placeholder={'https://example.com\nX　@example'} /></Field>
        <label className={p.agree}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span><a href={view.termsUrl} target="_blank" rel="noopener noreferrer">参加の決まり</a>を読んで、同意します（18 歳以上の方）</span></label>
        {bad && (!bad.field || bad.field === 'agree') ? <Err text={bad.error} /> : null}
        <Go big busy={busy} onClick={() => void go()}>参加する</Go>
        <p className={s.note}>{view.promise}</p>
      </form>
    </section>
  );
}

function CopyButton({ text, say, label = 'コピー', kind = 1 }: { text: string; say: (t: string) => void; label?: string; kind?: 1 | 2 }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setDone(true); window.setTimeout(() => setDone(false), 2400); } catch { say('コピーできませんでした。文字を長押しして、写してください'); } };
  return <Go kind={kind} onClick={() => void copy()}>{done ? 'コピーしました' : label}</Go>;
}

function Main({ view, me, setOpen, say }: { view: View; me: Me; setOpen: (o: 'code' | 'bank' | 'member' | 'leave') => void; say: (t: string) => void }) {
  const [to, setTo] = useState(''), words = useRef<HTMLElement>(null);
  const url = to ? `${me.url}?to=${to}` : me.url, shown = to ? `${me.urlShown}?to=${to}` : me.urlShown, canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && matchMedia('(pointer:coarse)').matches;
  return <>
    <div className={p.cols}>
      <div className={p.side}>
        <section className={p.pay} aria-label={me.now.label}><p>{me.now.label}</p><b>{me.now.amount}</b><p>{me.now.note}</p>{!me.bank && <Go kind={2} onClick={() => setOpen('bank')}>振り込み先を登録する</Go>}</section>
        <section className={s.win}>
          <div className={s.hd}><h2>あなたの紹介リンク</h2><Go kind={3} onClick={() => setOpen('code')}>文字を変える</Go></div>
          <div className={p.link}><b>{shown}</b><span>{canShare && <Go kind={2} onClick={() => void navigator.share({ url }).catch(() => undefined)}>共有</Go>}<CopyButton text={url} say={say} /></span></div>
          <div className={p.to} role="group" aria-label="リンクの行き先"><span>行き先</span>{TO.map(([v, n]) => <button key={v} type="button" aria-pressed={to === v} onClick={() => setTo(v)}>{n}</button>)}</div>
        </section>
        <section className={s.win}><dl className={p.nums}><div><dt>押された（今月）</dt><dd>{num(me.numbers.clicks)}</dd></div><div><dt>登録</dt><dd>{num(me.numbers.joined)}</dd></div><div><dt>契約中</dt><dd>{num(me.numbers.paying)}</dd></div></dl></section>
      </div>
      <section className={s.win}><div className={s.hd}><h2>決まり</h2><a href={view.termsUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--ac)', fontSize: 14, fontWeight: 700 }}>全部読む</a></div><Rules view={view} /><p className={s.note} style={{ marginTop: 18 }}>{view.promise}</p></section>
    </div>
    <section className={s.win} ref={words}>
      <div className={s.hd}><div><h2>そのまま使える紹介の文と画像</h2><p>「PR」の文字は、消さずに使ってください。使ってみた感想を、ひとこと足すのがおすすめです。</p></div></div>
      <ul className={p.words}>{me.words.map((w) => <li key={w.id}><h3>{w.where}</h3><p>{w.text}</p><CopyButton kind={2} text={w.text} say={say} label="文をコピー" /></li>)}</ul>
      <ul className={p.pics} style={{ marginTop: 20 }}>{me.images.map((i) => <li key={i.url}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={i.url} alt={`紹介の画像　${i.name}`} width={i.w} height={i.h} loading="lazy" /><a href={i.url} download>{i.name}を保存</a></li>)}</ul>
      <p className={s.note} style={{ marginTop: 18 }}>LARU HP で作ったブログでは、<Link href="/laruHP/affiliate">アフィリエイト</Link>の「リンクを貼る」に紹介リンクを貼ると、商品カードで出せます。</p>
    </section>
    <div className={p.cols}>
      <section className={s.win}>
        <div className={s.hd}><h2>月ごとの報酬</h2></div>
        {me.months.length ? <div className={s.scroll}><table className={s.table}><thead><tr><th scope="col">月</th><th scope="col" className={s.r}>お支払いの数</th><th scope="col" className={s.r}>報酬</th></tr></thead><tbody>{me.months.map((m) => <tr key={m.month}><td><b>{m.label}</b></td><td className={s.r}>{num(m.count)} 件</td><td className={s.r}><b>{m.reward}</b></td></tr>)}</tbody></table></div>
          : <p className={s.note}>まだ、報酬はありません。契約したお客さまが、はじめて料金を払った月から出ます。</p>}
        {me.payouts.length > 0 && <><h3 className={s.lab} style={{ marginTop: 22 }}>振り込み</h3><ul className={s.list}>{me.payouts.map((x) => <li key={x.label}><div><b>{x.amount}</b><small>{x.label}の分　{x.state}</small></div></li>)}</ul></>}
      </section>
      <section className={s.win}>
        <div className={s.hd}><h2>振り込み先とお名前</h2></div>
        <ul className={s.list}>
          <li><div><b>{me.bank ?? '口座は、まだ登録されていません'}</b><small>振り込み先</small></div><Go kind={2} onClick={() => setOpen('bank')}>{me.bank ? '変える' : '登録する'}</Go></li>
          <li><div style={{ minWidth: 0 }}><b>{me.name}</b><small style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{me.places}</small></div><Go kind={2} onClick={() => setOpen('member')}>変える</Go></li>
        </ul>
        <p className={s.note} style={{ marginTop: 14 }}>口座の番号は、暗号にして預かります。画面に出るのは、末尾の 3 けただけです。</p>
      </section>
    </div>
    <div className={p.end}><span>お問い合わせ：<a href="mailto:info@laruvisona.jp">info@laruvisona.jp</a></span><Go kind={3} onClick={() => setOpen('leave')}>参加をやめる</Go></div>
  </>;
}

type SheetProps = { me: Me; act: Act; onClose: () => void };
function CodeSheet({ me, act, onClose }: SheetProps) {
  const [code, setCode] = useState(me.code), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const go = async () => { setBusy(true); setBad(''); const r = await act('code', { code }); setBusy(false); if (!r.ok) setBad(r.error); };
  return <Sheet title="リンクの文字を変える" lead="前のリンクも、そのまま使えます（9 回まで変えられます）。" dirty={code !== me.code} onClose={onClose} foot={<Go busy={busy} disabled={code === me.code} onClick={() => void go()}>この文字にする</Go>}>
    <Field label="laruhp.com/r/ のあとの文字" help="半角の小文字・数字・ハイフンで、3〜30 文字" error={bad}><Text value={code} onChange={(v) => setCode(v.toLowerCase())} bad={!!bad} maxLength={30} autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="url" /></Field>
  </Sheet>;
}
function BankSheet({ me, act, onClose }: SheetProps) {
  const [v, setV] = useState({ bank: '', branch: '', kind: '普通', number: '', holder: '' }), [busy, setBusy] = useState(false), [bad, setBad] = useState<{ error: string; field?: string } | null>(null);
  const set = (k: keyof typeof v) => (x: string) => setV((o) => ({ ...o, [k]: x })), at = (f: string) => (bad?.field === f ? bad.error : undefined);
  const go = async () => { setBusy(true); setBad(null); const r = await act('bank', v); setBusy(false); if (!r.ok) setBad(r); };
  return <Sheet title="振り込み先" lead={me.bank ? `いまの口座：${me.bank}` : '報酬を振り込む、日本の銀行の口座を入れてください。'} dirty={!!(v.bank || v.number || v.holder)} onClose={onClose} foot={<>{me.bank && <button type="button" className={`${s.b3} ${s.bad}`} onClick={() => void act('bank-off')}>口座を消す</button>}<Go busy={busy} onClick={() => void go()}>この口座にする</Go></>}>
    <Field label="銀行の名前" error={at('bank')}><Text value={v.bank} onChange={set('bank')} bad={!!at('bank')} maxLength={40} placeholder="例：○○銀行" /></Field>
    <Field label="支店の名前（か、支店の番号）" error={at('branch')}><Text value={v.branch} onChange={set('branch')} bad={!!at('branch')} maxLength={40} /></Field>
    <Field label="口座の種類" error={at('kind')}><select className={s.in} value={v.kind} onChange={(e) => set('kind')(e.target.value)}>{['普通', '当座', '貯蓄'].map((k) => <option key={k}>{k}</option>)}</select></Field>
    <Field label="口座の番号" help="ゆうちょ銀行は、「振込用」の番号（7 けた）を入れてください" error={at('number')}><Text value={v.number} onChange={set('number')} bad={!!at('number')} maxLength={20} inputMode="numeric" autoComplete="off" /></Field>
    <Field label="口座の名義（カタカナ）" help="通帳に書いてあるとおりに。ひらがなは、カタカナに直します" error={at('holder')}><Text value={v.holder} onChange={set('holder')} bad={!!at('holder')} maxLength={60} autoComplete="off" /></Field>
    {bad && !bad.field ? <Err text={bad.error} /> : null}
    <p className={s.note}>口座の番号は暗号にして預かり、報酬の振り込みにだけ使います。</p>
  </Sheet>;
}
function MemberSheet({ me, act, onClose }: SheetProps) {
  const [name, setName] = useState(me.name), [places, setPlaces] = useState(me.places), [busy, setBusy] = useState(false), [bad, setBad] = useState<{ error: string; field?: string } | null>(null), dirty = name !== me.name || places !== me.places;
  const go = async () => { setBusy(true); setBad(null); const r = await act('member', { name, places }); setBusy(false); if (!r.ok) setBad(r); };
  return <Sheet title="お名前と、紹介する場所" dirty={dirty} onClose={onClose} foot={<Go busy={busy} disabled={!dirty} onClick={() => void go()}>保存する</Go>}>
    <Field label="お名前（振り込みの相手の名前）" error={bad?.field === 'name' ? bad.error : undefined}><Text value={name} onChange={setName} maxLength={80} /></Field>
    <Field label="紹介する場所" help="場所を増やしたら、ここにも足してください" error={bad?.field === 'places' ? bad.error : undefined}><Text value={places} onChange={setPlaces} area={5} maxLength={1000} /></Field>
    {bad && !bad.field ? <Err text={bad.error} /> : null}
  </Sheet>;
}
function LeaveSheet({ act, onClose }: { act: Act; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const go = async () => { setBusy(true); const r = await act('leave'); setBusy(false); if (!r.ok) setBad(r.error); };
  return <Sheet title="参加をやめますか？" onClose={onClose} foot={<><Go kind={2} onClick={onClose}>やめない</Go><Go busy={busy} onClick={() => void go()}>参加をやめる</Go></>}>
    <p>やめると、紹介リンクを押した人を数えなくなり、これからのお支払いの報酬もなくなります。</p><p>まだ振り込んでいない報酬が 1,000 円からあれば、その分は、翌月の末までに振り込みます。</p><p className={s.note}>もう一度、参加し直すこともできます。リンクの文字も、同じものが使えます。</p><Err text={bad} />
  </Sheet>;
}
