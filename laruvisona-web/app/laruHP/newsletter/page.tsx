'use client';
/*
  メール（/laruHP/newsletter）：サイトの「メールの登録」から登録した方へ、お知らせを一斉に送る。2026-12-31 作り直し
  前は、送ったあとに「何件に送ったか」が出る前に窓が閉じ、表の取り込みは 5 人しか入らず、「解除率」は後の送信の分まで数えていた。
  言葉と決まりは、アプリの「メール」と同じ（lib/mail-list.ts・lib/app-screens/hp/customers.ts）
*/
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, Pause } from 'lucide-react';
import AppShell from '@/components/laruhp/AppShell';
import Dialog from '@/components/laruhp/Dialog';
import { csvDecode, saveCsv } from '@/lib/csv';
import { MAIL_ADD_MAX, MAIL_SEGMENTS, addText, readPeople, type AddResult } from '@/lib/mail-list';
import { createClient } from '@/lib/supabase/client';

type Site = { id: string; name: string };
type Subscriber = { id: string; email: string; name: string | null; subscribed_at: string; unsubscribed_at: string | null };
type Campaign = { id: string; subject: string; sent_count: number; open_count: number; click_count: number; failed_count?: number; variant?: 'A' | 'B'; created_at: string };
type Segment = typeof MAIL_SEGMENTS[number]['value'];
type Note = { ok: boolean; text: string } | null;

const num = (n: number) => n.toLocaleString('ja-JP');
const pct = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : '—');
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' });

const CARD = 'rounded-2xl border border-gray-200 bg-white shadow-sm';
const MAIN = 'inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-600 px-4 text-sm font-bold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50';
const SUB = 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';
const INPUT = 'w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 outline-none focus:border-sky-500';
const Say = ({ note, className = '' }: { note: Note; className?: string }) => (note ? <p role={note.ok ? 'status' : 'alert'} className={`whitespace-pre-line rounded-xl border px-4 py-3 text-sm leading-relaxed ${note.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'} ${className}`}>{note.text}</p> : null);

export default function NewsletterPage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[]>([]), [siteId, setSiteId] = useState('');
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('');
  const [data, setData] = useState<{ id: string; subs: Subscriber[]; campaigns: Campaign[]; paused: boolean } | null>(null);
  const [note, setNote] = useState<Note>(null), [tab, setTab] = useState<'send' | 'people'>('send'), [open, setOpen] = useState<'write' | 'add' | null>(null), [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const { data: { user } } = await createClient().auth.getUser();
        if (!user) { router.push('/laruHP/auth/login?redirectTo=/laruHP/newsletter'); return; }
        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error(String(res.status));
        const list = ((await res.json()).sites || []) as Site[], q = new URL(window.location.href).searchParams, want = q.get('site') ?? q.get('siteId');
        setSites(list); setSiteId((list.find((s) => s.id === want) ?? list[0])?.id ?? '');
      } catch {
        setLoadError('読み込めませんでした。通信を確かめて、もう一度お試しください');
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const load = useCallback(async (id: string) => {
    try {
      const [a, b, c] = await Promise.all([fetch(`/api/newsletter/${id}/subscribers`), fetch(`/api/newsletter/campaigns?siteId=${id}`), fetch(`/api/newsletter/settings?siteId=${id}`)]);
      const [x, y, z] = await Promise.all([a.json(), b.json(), c.json()]);
      if (!a.ok || !b.ok || !c.ok || typeof z.paused !== 'boolean') throw new Error();
      setData({ id, subs: x.subscribers || [], campaigns: y.campaigns || [], paused: z.paused });
    } catch { setNote({ ok: false, text: '登録者と送信の履歴を読み込めませんでした。時間をおいて、開き直してください。' }); }
  }, []);
  useEffect(() => {
    if (!siteId) return;
    const t = setTimeout(() => void load(siteId), 0);
    return () => clearTimeout(t);
  }, [siteId, load]);

  const cur = data?.id === siteId ? data : null, active = useMemo(() => cur?.subs.filter((s) => !s.unsubscribed_at) ?? [], [cur]);
  const setPaused = async (paused: boolean) => {
    if (busy || (paused && !confirm('配信を一時停止しますか？\n再開するまで、このサイトから一斉のメールを送れなくなります。'))) return;
    setBusy(true); setNote(null);
    try {
      const res = await fetch('/api/newsletter/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteId, paused }) }), d = await res.json();
      if (!res.ok || d.paused !== paused) throw new Error(d.error || '');
      setData((v) => (v ? { ...v, paused } : v)); setNote({ ok: true, text: paused ? '配信を一時停止しました。' : '配信を再開しました。' });
    } catch (e) { setNote({ ok: false, text: (e as Error).message || (paused ? '配信を止められませんでした。もう一度お試しください。' : '配信を再開できませんでした。もう一度お試しください。') }); }
    finally { setBusy(false); }
  };
  const remove = async (s: Subscriber) => {
    if (!confirm(`${s.email} への配信を止めますか？\n止めたあとは、ここから元に戻せません（ご本人がもう一度登録すると、また届きます）。`)) return;
    setNote(null);
    try {
      const res = await fetch(`/api/newsletter/${siteId}/subscribers`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: s.email }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '');
      setData((v) => (v ? { ...v, subs: v.subs.map((x) => (x.id === s.id ? { ...x, unsubscribed_at: new Date().toISOString() } : x)) } : v)); setNote({ ok: true, text: `${s.email} への配信を止めました。` });
    } catch (e) { setNote({ ok: false, text: (e as Error).message || '配信を止められませんでした。まだ、メールが届く状態です。' }); }
  };

  return (
    <AppShell title="メール" lead="サイトの「メールの登録」から登録した方へ、お知らせを一斉に送ります。"
      actions={sites.length > 1 ? (
        <select value={siteId} onChange={(e) => { setSiteId(e.target.value); setNote(null); }} aria-label="サイトを選ぶ" className="min-h-[40px] max-w-[46vw] rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800">
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : undefined}>
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        {loadError && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <span className="flex-1">{loadError}</span>
            <button type="button" onClick={() => location.reload()} className="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-bold hover:bg-red-100">もう一度読み込む</button>
          </div>
        )}
        <Say note={note} />
        {(loading || (siteId && !cur && !note)) && <div aria-busy="true" className="space-y-4">{[96, 240].map((h) => <div key={h} style={{ height: h }} className="animate-pulse rounded-2xl border border-gray-200 bg-white" />)}</div>}
        {!loading && !loadError && !sites.length && (
          <section className={`${CARD} p-6`}><h2 className="mb-2 text-sm font-bold text-gray-900">まだサイトがありません</h2><p className="mb-4 text-sm leading-relaxed text-gray-600">サイトを作って「メールの登録」の節を置くと、登録した方へお知らせを送れます。</p><Link href="/laruHP/studio" className={MAIN}>サイトを作る</Link></section>
        )}
        {cur && (
          <>
            <section className={`${CARD} p-5 sm:p-6`}>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <dl className="flex gap-8">
                  <div><dt className="text-xs font-semibold text-gray-600">メールが届く人</dt><dd className="mt-1 text-2xl font-black text-gray-900">{num(active.length)}<span className="ml-1 text-sm font-semibold text-gray-600">人</span></dd></div>
                  <div><dt className="text-xs font-semibold text-gray-600">止めた人</dt><dd className="mt-1 text-2xl font-black text-gray-900">{num(cur.subs.length - active.length)}<span className="ml-1 text-sm font-semibold text-gray-600">人</span></dd></div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  {!cur.paused && <button type="button" className={SUB} disabled={busy} onClick={() => void setPaused(true)}>配信を一時停止する</button>}
                  <button type="button" className={MAIN} disabled={!active.length || cur.paused} onClick={() => { setNote(null); setOpen('write'); }}>メールを書く</button>
                </div>
              </div>
              {cur.paused && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><span className="flex items-center gap-2"><Pause size={16} aria-hidden="true" />配信を一時停止しています。</span><button type="button" className={SUB} disabled={busy} onClick={() => void setPaused(false)}>{busy ? '保存しています…' : '配信を再開する'}</button></div>}
              {!active.length && <p className="mt-4 text-sm leading-relaxed text-gray-600">まだ登録者がいません。制作スタジオで「メールの登録」の節を足して公開すると、サイトから登録できるようになります。お店で書いてもらった方は、「登録者」から足せます。</p>}
            </section>

            <div role="tablist" aria-label="メール" className="flex gap-1 border-b border-gray-200">
              {([['send', '送ったメール'], ['people', `登録者（${num(active.length)}）`]] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-[44px] border-b-2 px-4 text-sm font-bold ${tab === k ? 'border-sky-600 text-sky-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{l}</button>
              ))}
            </div>
            {tab === 'send' ? <History campaigns={cur.campaigns} subs={cur.subs} /> : <People subs={cur.subs} onAdd={() => { setNote(null); setOpen('add'); }} onRemove={remove} />}
          </>
        )}
      </div>
      {cur && open === 'write' && <Write siteId={siteId} active={active} onClose={() => setOpen(null)} onSent={(text) => { setOpen(null); setTab('send'); setNote({ ok: true, text }); window.scrollTo({ top: 0 }); void load(siteId); }} />}
      {cur && open === 'add' && <Add siteId={siteId} onClose={() => setOpen(null)} onAdded={(text) => { setOpen(null); setNote({ ok: true, text }); window.scrollTo({ top: 0 }); void load(siteId); }} />}
    </AppShell>
  );
}

/** 送ったメールと、その結果。止めた人は、そのメールから次のメールまでの間に止めた人だけを数える */
function History({ campaigns, subs }: { campaigns: Campaign[]; subs: Subscriber[] }) {
  const [at, setAt] = useState<string | null>(null);
  if (!campaigns.length) return <p className={`${CARD} px-5 py-10 text-center text-sm leading-relaxed text-gray-600`}>まだメールを送っていません。<br />送ると、開いた人とリンクを押した人の割合が、ここに出ます。</p>;
  const minute = (c: Campaign) => c.created_at.slice(0, 16), pair = (c: Campaign) => campaigns.some((x) => x.id !== c.id && x.variant !== c.variant && minute(x) === minute(c));
  return (
    <ul className="space-y-3">
      {campaigns.map((c) => {
        const next = campaigns.filter((x) => x.created_at > c.created_at && minute(x) !== minute(c)).at(-1)?.created_at ?? '9999', failed = c.failed_count ?? 0;
        const left = subs.filter((s) => s.unsubscribed_at && s.unsubscribed_at > c.created_at && s.unsubscribed_at <= next).length, many = c.sent_count >= 20 && left / c.sent_count >= 0.02;
        return (
          <li key={c.id} className={CARD}>
            <button type="button" aria-expanded={at === c.id} onClick={() => setAt((v) => (v === c.id ? null : c.id))} className="flex w-full items-center gap-3 px-5 py-4 text-left">
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-gray-900">{c.subject || '（件名なし）'}{pair(c) && `（件名 ${c.variant}）`}</span><span className="mt-0.5 block text-xs text-gray-600">{when(c.created_at)}・{num(c.sent_count)} 人に送信・{pct(c.open_count, c.sent_count)} が開いた</span></span>
              <ChevronDown size={18} aria-hidden="true" className={`flex-shrink-0 text-gray-400 transition-transform ${at === c.id ? 'rotate-180' : ''}`} />
            </button>
            {at === c.id && (
              <div className="border-t border-gray-100 px-5 py-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                  {([['開いた人', pct(c.open_count, c.sent_count), `${num(c.open_count)} 人`], ['リンクを押した人', pct(c.click_count, c.sent_count), `${num(c.click_count)} 人`], ['届けられた割合', pct(c.sent_count, c.sent_count + failed), failed ? `送れなかった ${num(failed)} 人` : `${num(c.sent_count)} 人`], ['このあと止めた人', `${num(left)} 人`, pair(c) ? '件名 A・B を合わせて' : pct(left, c.sent_count)]] as const).map(([l, v, h]) => (
                    <div key={l}><dt className="text-xs text-gray-600">{l}</dt><dd className="mt-0.5 text-lg font-bold text-gray-900">{v}</dd><dd className="text-xs text-gray-500">{h}</dd></div>
                  ))}
                </dl>
                {many && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">止めた人が、いつもより多めです。送る回数や、書く内容を見直してみてください。</p>}
                <p className="mt-3 text-xs leading-relaxed text-gray-500">数は、送ったあと少しずつ増えます。「開いた人」は、メールの画像を表示した人だけを数えます。</p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const SHOWN = 100;
function People({ subs, onAdd, onRemove }: { subs: Subscriber[]; onAdd: () => void; onRemove: (s: Subscriber) => void }) {
  const [state, setState] = useState<'active' | 'off' | 'all'>('active'), [q, setQ] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [many, setMany] = useState(SHOWN);
  const filtered = subs.filter((s) => (state === 'all' || (state === 'active') === !s.unsubscribed_at) && (!q.trim() || `${s.email} ${s.name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    && (!from || Date.parse(s.subscribed_at) >= Date.parse(`${from}T00:00:00+09:00`)) && (!to || Date.parse(s.subscribed_at) <= Date.parse(`${to}T23:59:59+09:00`)));
  const off = subs.filter((s) => s.unsubscribed_at).length;
  return (
    <section className={`${CARD} p-5`}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={MAIN} onClick={onAdd}>登録者を足す</button>
        <button type="button" className={SUB} disabled={!filtered.length} onClick={() => saveCsv(`mail_${new Date().toISOString().slice(0, 10)}.csv`, [['メールアドレス', 'お名前', '登録日', '状態'], ...filtered.map((s) => [s.email, s.name, dayOf(s.subscribed_at), s.unsubscribed_at ? '止めた人' : '届く人'])])}>この {num(filtered.length)} 人を表で保存（CSV）</button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="メールアドレス・お名前でさがす" aria-label="メールアドレス・お名前でさがす" className={`${INPUT} min-w-[200px] flex-1`} />
        <select value={state} onChange={(e) => setState(e.target.value as typeof state)} aria-label="登録の状態" className={`${INPUT} !w-auto`}><option value="active">届く人（{num(subs.length - off)}）</option><option value="off">止めた人（{num(off)}）</option><option value="all">全員（{num(subs.length)}）</option></select>
      </div>
      <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-sky-700">登録した日でしぼる</summary>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-600"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="この日から" className={`${INPUT} !w-auto`} />〜<input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="この日まで" className={`${INPUT} !w-auto`} />{(from || to) && <button type="button" className="min-h-[40px] px-2 text-xs font-semibold text-sky-700" onClick={() => { setFrom(''); setTo(''); }}>日付を消す</button>}</div>
      </details>
      {filtered.length ? (
        <ul className="mt-4 divide-y divide-gray-100 border-t border-gray-100">
          {filtered.slice(0, many).map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-gray-900">{s.email}</p><p className="mt-0.5 truncate text-xs text-gray-600">{[s.name, `${dayOf(s.subscribed_at)} に登録`, s.unsubscribed_at && `${dayOf(s.unsubscribed_at)} に止めた`].filter(Boolean).join('・')}</p></div>
              {s.unsubscribed_at ? <span className="flex-shrink-0 rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-600">止めた人</span>
                : <button type="button" onClick={() => onRemove(s)} className="min-h-[40px] flex-shrink-0 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50">配信を止める</button>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-4 border-t border-gray-100 py-8 text-center text-sm text-gray-600">{subs.length ? '条件に合う登録者は、いません。' : '登録者は、まだいません。'}</p>}
      {filtered.length > many && <button type="button" className={`${SUB} mt-3 w-full`} onClick={() => setMany((n) => n + SHOWN)}>続きを見る（あと {num(filtered.length - many)} 人）</button>}
    </section>
  );
}

const Label = ({ text, help, children }: { text: string; help?: ReactNode; children: ReactNode }) => <label className="block"><span className="mb-1.5 block text-xs font-bold text-gray-700">{text}</span>{children}{help && <span className="mt-1 block text-xs leading-relaxed text-gray-500">{help}</span>}</label>;

/** メールを書く → 確かめる → 送る。確かめるために、自分だけに 1 通送れる */
function Write({ siteId, active, onClose, onSent }: { siteId: string; active: Subscriber[]; onClose: () => void; onSent: (text: string) => void }) {
  const [sendSegment, setSendSegment] = useState<Segment>('all'), [subject, setSubject] = useState(''), [abTestMode, setAbTestMode] = useState(false), [subjectB, setSubjectB] = useState(''), [body, setBody] = useState('');
  const [step, setStep] = useState<'edit' | 'check'>('edit'), [sending, setSending] = useState<'me' | 'all' | null>(null), [note, setNote] = useState<Note>(null), [now] = useState(Date.now);
  // この送信のしるし。通信が切れて押し直しても、同じ人に 2 通届かない（API が、同じしるしを 1 回として扱う）
  const sendRequestId = useRef<string | null>(null);
  const countIn = (s: typeof MAIL_SEGMENTS[number]) => active.filter((x) => s.in(now - Date.parse(x.subscribed_at))).length;
  const to = MAIL_SEGMENTS.find((s) => s.value === sendSegment)!, people = countIn(to), ready = !!subject.trim() && !!body.trim() && (!abTestMode || !!subjectB.trim());
  const dirty = !!(subject.trim() || body.trim());

  const handleSend = async (test: boolean) => {
    if (!ready || sending) return;
    setSending(test ? 'me' : 'all'); setNote(null);
    sendRequestId.current ||= crypto.randomUUID();
    try {
      const res = await fetch('/api/newsletter/send', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteId, requestId: sendRequestId.current, subject: subject.trim(), subjectB: abTestMode ? subjectB.trim() : '', body: body.trim(), segment: sendSegment, ...(test ? { test: true } : {}) }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) { setNote({ ok: false, text: d.error || '送れませんでした。時間をおいて、もう一度お試しください。' }); return; }
      if (test) { setNote({ ok: true, text: `${d.to ?? 'ご自分のメールアドレス'} に、確かめのメールを送りました。登録した方には、まだ送っていません。` }); return; }
      const failed = Number(d.failed || 0), stopped = Number(d.stopped || 0), sent = Number(d.sent || 0);
      onSent([sent || failed ? `${num(sent)} 人に送りました${abTestMode ? `（件名 A ${num(d.groups?.A || 0)} 人・件名 B ${num(d.groups?.B || 0)} 人）` : ''}。` : '送る相手が、いませんでした。',
        failed ? `${num(failed)} 人には、送れませんでした。` : '', stopped ? `LARUbot のメールで配信を止めた方 ${num(stopped)} 人には、送っていません。` : ''].filter(Boolean).join('\n'));
    } catch { setNote({ ok: false, text: '送れたかどうかを確かめられませんでした。もう一度「送る」を押してください（同じ方に、2 通は届きません）。' }); }
    finally { setSending(null); }
  };
  const close = () => { if (!dirty || confirm('書いた内容を消して、閉じますか？')) onClose(); };

  return (
    <Dialog title={step === 'edit' ? 'メールを書く' : '送る前に、確かめてください'} onClose={close} busy={!!sending} wide>
      {step === 'edit' ? (
        <div className="space-y-4">
          <Label text="送る相手"><select value={sendSegment} onChange={(e) => setSendSegment(e.target.value as Segment)} className={INPUT}>{MAIL_SEGMENTS.map((s) => <option key={s.value} value={s.value}>{s.label}（{num(countIn(s))} 人）</option>)}</select></Label>
          <Label text={abTestMode ? '件名 A' : '件名'}><input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="例：年末年始の営業について" className={INPUT} /></Label>
          <label className="flex cursor-pointer items-start gap-3 text-sm text-gray-700"><input type="checkbox" checked={abTestMode} onChange={(e) => setAbTestMode(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-sky-600" /><span>件名を 2 つ用意して、比べる<span className="block text-xs leading-relaxed text-gray-500">半分ずつの方に、別の件名で送ります。どちらが多く開かれたかを、あとで見られます。</span></span></label>
          {abTestMode && <Label text="件名 B"><input value={subjectB} onChange={(e) => setSubjectB(e.target.value)} maxLength={200} placeholder="例：12/29〜1/3 はお休みです" className={INPUT} /></Label>}
          <Label text="本文" help="URL（https://…）は、押せるリンクになります。下には、配信を止めるリンクが自動で付きます。"><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={9} placeholder="いつもありがとうございます。" className={`${INPUT} resize-y leading-relaxed`} /></Label>
          <Say note={note} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={SUB} disabled={!ready || !!sending} onClick={() => void handleSend(true)}>{sending === 'me' ? '送っています…' : '自分だけに 1 通送る'}</button>
            <button type="button" className={MAIN} disabled={!ready || !people || !!sending} onClick={() => { setNote(null); setStep('check'); }}>送信内容を確認する</button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <dl className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm">
            {[['送る相手', `${to.label}（${num(people)} 人）`], [abTestMode ? '件名 A' : '件名', subject.trim()], ...(abTestMode ? [['件名 B', subjectB.trim()]] : [])].map(([l, v]) => <div key={l}><dt className="text-xs text-gray-600">{l}</dt><dd className="mt-0.5 font-semibold text-gray-900">{v}</dd></div>)}
            <div><dt className="text-xs text-gray-600">本文</dt><dd className="mt-0.5 max-h-52 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed text-gray-800">{body.trim()}</dd></div>
          </dl>
          <p className="text-sm leading-relaxed text-gray-700">送ったあとは、取り消せません。</p>
          <Say note={note} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={SUB} disabled={!!sending} onClick={() => setStep('edit')}>書き直す</button>
            <button type="button" className={MAIN} disabled={!!sending} onClick={() => void handleSend(false)}>{sending === 'all' ? `${num(people)} 人に送っています…` : `${num(people)} 人に送る`}</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** 登録者を足す：1 人でも、表（CSV）や貼り付けでまとめてでも */
function Add({ siteId, onClose, onAdded }: { siteId: string; onClose: () => void; onAdded: (text: string) => void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState<Note>(null);
  const read = useMemo(() => readPeople(text), [text]);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 5_000_000) { setNote({ ok: false, text: '大きすぎる表です。5MB までの CSV を選んでください。' }); return; }
    try { setText(csvDecode(await f.arrayBuffer())); setNote(null); } catch { setNote({ ok: false, text: '表を読めませんでした。CSV で保存し直してから、もう一度選んでください。' }); }
  };
  const save = async () => {
    if (!read.rows.length || busy) return;
    setBusy(true); setNote(null);
    const sum: AddResult = { added: 0, already: 0, stopped: 0 };
    try {
      for (let i = 0; i < read.rows.length; i += MAIL_ADD_MAX) {
        const res = await fetch(`/api/newsletter/${siteId}/subscribers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: read.rows.slice(i, i + MAIL_ADD_MAX) }) });
        const d = await res.json().catch(() => ({})) as Partial<AddResult> & { error?: string };
        if (!res.ok) throw new Error(d.error || '足せませんでした。時間をおいて、もう一度お試しください。');
        for (const k of ['added', 'already', 'stopped'] as const) sum[k] += d[k] ?? 0;
      }
      onAdded(addText(sum, read.bad));
    } catch (e) { setNote({ ok: false, text: `${sum.added ? `${num(sum.added)} 人までは足せました。` : ''}${(e as Error).message}` }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog title="登録者を足す" onClose={onClose} busy={busy} wide>
      <div className="space-y-4">
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">お知らせのメールを希望した方だけを足してください。希望していない方へ宣伝のメールを送ることは、法律で禁じられています。</p>
        <Label text="メールアドレスとお名前（1 行に 1 人）" help="お名前は、なくても大丈夫です。Excel の表から、そのまま貼り付けることもできます。"><textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder={'taro@example.com, 山田 太郎\nhanako@example.com'} className={`${INPUT} resize-y leading-relaxed`} /></Label>
        <label className={`${SUB} cursor-pointer`}>表（CSV）から読み込む<input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
        {!!text.trim() && <p role="status" className="text-sm text-gray-700">{read.rows.length ? <><b>{num(read.rows.length)} 人</b>を読み取りました（{read.rows.slice(0, 2).map((r) => (r.name ? `${r.name}・${r.email}` : r.email)).join('、')}{read.rows.length > 2 ? ' など' : ''}）。</> : 'メールアドレスが、まだ見つかりません。'}{read.bad > 0 && read.rows.length > 0 && ` メールアドレスの無い行が ${num(read.bad)} 行あります（足しません）。`}</p>}
        <Say note={note} />
        <div className="flex justify-end gap-2"><button type="button" className={SUB} disabled={busy} onClick={onClose}>やめる</button><button type="button" className={MAIN} disabled={!read.rows.length || busy} onClick={() => void save()}>{busy ? '足しています…' : read.rows.length ? `${num(read.rows.length)} 人を足す` : '足す'}</button></div>
      </div>
    </Dialog>
  );
}
