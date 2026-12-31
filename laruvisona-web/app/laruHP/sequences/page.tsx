'use client';
/*
  自動で送るメール（/laruHP/sequences）。2026-12-28 作り直し
  ・よく使う形（来店のお礼・予約した方へのご案内・問い合わせのお礼）から作れる。作ったあとも直せる（前は、消して作り直すしかなかった）
  ・「来店の次の日」を足した。予約表（空いている時間から選んでもらう形）の予約でも動く（前は、日時の希望を送ってもらう形だけだった）
  決まり（いつ始まる・いつ止まる）は lib/sequences.ts・文の形は lib/sequence-contract.ts
*/
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, Mail, Pencil, Plus, Trash2, X } from 'lucide-react';
import AppShell from '@/components/laruhp/AppShell';
import { createClient } from '@/lib/supabase/client';
import { SEQUENCE_TRIGGERS, type SequenceRecord, type SequenceStep, type SequenceTemplate, type SequenceTrigger } from '@/lib/sequence-contract';

type Site = { id: string; name: string };
type Person = { id: string; name: string; email: string };
type View = { sequences: SequenceRecord[]; templates: SequenceTemplate[]; schedule: boolean; linked: boolean };
type Draft = { id: string | null; name: string; trigger: SequenceTrigger; steps: SequenceStep[] };

const wait = (h: number) => (h === 0 ? 'すぐ' : h % 24 === 0 ? `${h / 24}日後` : `${h}時間後`);
/** 何通めを、いつ送るか（来店の次の日に送るものの 1 通めは「次の日」） */
const when = (s: { trigger: SequenceTrigger; steps: SequenceStep[] }) => s.steps.map((x, i) => (i === 0 && s.trigger === 'visit' ? '次の日' : wait(x.delay)));
const inputCls = 'w-full bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-sky-500 transition-colors';
const label = 'text-xs font-semibold text-gray-600 mb-1.5 block';
const card = 'bg-white border border-gray-200 rounded-2xl shadow-sm';
const BLANK: Draft = { id: null, name: '', trigger: 'manual', steps: [{ delay: 0, subject: '', body: '{{name}}様\n\n' }] };
const say = async (r: Response, fallback: string) => { const d = await r.json().catch(() => null) as { message?: string; error?: string } | null; return d?.message || (d?.error && !/^[a-z_]+$/.test(d.error) ? d.error : '') || fallback; };

/** 何時間後か（表は時間で持つ。画面では、日と時間で選べるように） */
function Delay({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  const [unit, setUnit] = useState<'day' | 'hour'>(value % 24 === 0 && value > 0 ? 'day' : 'hour'), n = unit === 'day' ? Math.round(value / 24) : value;
  return (
    <div className="flex items-center gap-2 text-xs text-gray-600 flex-wrap">
      <span>前のメールの</span>
      <input type="number" inputMode="numeric" min={1} max={unit === 'day' ? 365 : 8760} value={n || ''} aria-label="前のメールの何日後・何時間後か" onChange={(e) => onChange(Math.max(0, Math.min(8760, Math.round(Number(e.target.value) || 0) * (unit === 'day' ? 24 : 1))))} className={`${inputCls} !w-20 text-center`} />
      <select value={unit} aria-label="単位" onChange={(e) => { const u = e.target.value as 'day' | 'hour'; setUnit(u); onChange(u === 'day' ? Math.max(24, Math.round(value / 24) * 24) : value); }} className={`${inputCls} !w-auto`}><option value="day">日</option><option value="hour">時間</option></select>
      <span>後に送る</span>
    </div>
  );
}

function Notes({ trigger, view }: { trigger: SequenceTrigger; view: View }) {
  const t = trigger === 'visit' ? ['予約の終わった次の日の、朝 10 時ごろに送ります。1 通めのお礼は、同じ方には 30 日に 1 回までです。', '取り消した予約には送りません。ご来店が無かったときは、その日のうちに、予約を取り消してください。', '2 通め以降は、次の予約が入った方には送りません。']
    : trigger === 'booking' ? ['ご予約の確認のメールは、別に届きます。ここには、行き方や持ち物など、確認と重ならないことを書いてください。', '予約が取り消されたら、残りのメールは止まります。']
    : trigger === 'manual' ? ['「動かす」にしたあと、お客さまを選んで送ります。'] : [];
  return (
    <>
      {t.length > 0 && <ul className="text-xs text-gray-600 leading-relaxed list-disc pl-4 space-y-0.5">{t.map((x) => <li key={x}>{x}</li>)}</ul>}
      {trigger === 'visit' && !view.schedule && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">「空いている時間から選んでもらう」予約の受け付けを始めると、動きます。<Link href="/laruHP/booking/schedule" className="font-bold text-amber-900 underline">予約管理を開く</Link></p>}
      {trigger === 'contact_form' && view.linked && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">お問い合わせの欄を LARUbot とつないでいるので、届いた方へのお返事は、LARUbot の「自動のお返事」が送ります。ここの「問い合わせが届いたとき」は動きません。</p>}
    </>
  );
}

function Editor({ start, view, siteId, onClose, onSaved }: { start: Draft; view: View; siteId: string; onClose: () => void; onSaved: (text: string) => void }) {
  const [d, setD] = useState<Draft>(start), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const step = (i: number, patch: Partial<SequenceStep>) => setD((x) => ({ ...x, steps: x.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const save = async () => {
    const bad = !d.name.trim() ? '名前を入れてください。' : d.steps.findIndex((s) => !s.subject.trim() || !s.body.trim());
    if (typeof bad === 'string' || bad >= 0) { setError(typeof bad === 'string' ? bad : `${bad + 1} 通めの件名と本文を入れてください。`); return; }
    setBusy(true); setError('');
    try {
      const body = { name: d.name.trim(), trigger: d.trigger, steps: d.steps.map((s, i) => ({ ...s, delay: i ? s.delay : 0 })) };
      const r = await fetch(d.id ? `/api/sequences?siteId=${siteId}&sequenceId=${d.id}` : '/api/sequences', { method: d.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d.id ? body : { siteId, ...body }) });
      if (r.ok) onSaved(d.id ? '保存しました。' : '作りました。「動かす」を押すと、送り始めます。'); else setError(await say(r, '保存できませんでした。時間をおいて、もう一度お試しください。'));
    } catch { setError('通信できませんでした。電波を確かめて、もう一度お試しください。'); }
    setBusy(false);
  };
  return (
    <section className={`${card} p-5 sm:p-6 space-y-5`} data-editor>
      <div className="flex items-center justify-between"><h2 className="font-bold text-sm text-gray-900">{d.id ? '直す' : '新しい自動メール'}</h2><button type="button" onClick={onClose} aria-label="閉じる" className="text-gray-500 hover:text-gray-700 p-2 -m-2"><X size={17} aria-hidden="true" /></button></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div><label htmlFor="seq-name" className={label}>名前（お客さまには見えません）</label><input id="seq-name" value={d.name} maxLength={100} onChange={(e) => setD({ ...d, name: e.target.value })} className={inputCls} placeholder="例：来店のお礼" /></div>
        <div><label htmlFor="seq-when" className={label}>いつ送り始めるか</label><select id="seq-when" value={d.trigger} onChange={(e) => setD({ ...d, trigger: e.target.value as SequenceTrigger })} className={inputCls}>{Object.entries(SEQUENCE_TRIGGERS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      </div>
      <Notes trigger={d.trigger} view={view} />
      <ol className="space-y-4">
        {d.steps.map((s, i) => (
          <li key={i} className="border border-gray-200 rounded-xl p-4 bg-gray-50 space-y-3">
            <div className="flex items-center gap-3">
              <span className="w-6 h-6 rounded-full bg-sky-600 text-white grid place-items-center text-xs font-black flex-shrink-0">{i + 1}</span>
              <div className="flex-1 min-w-0">{i === 0 ? <span className="text-xs text-gray-700">{d.trigger === 'visit' ? '来店の次の日の、朝 10 時ごろに送る' : 'すぐに送る'}</span> : <Delay value={s.delay} onChange={(h) => step(i, { delay: h })} />}</div>
              {d.steps.length > 1 && <button type="button" onClick={() => setD((x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) }))} aria-label={`${i + 1} 通めを消す`} className="text-gray-400 hover:text-red-600 p-2 -m-2"><X size={15} aria-hidden="true" /></button>}
            </div>
            <input value={s.subject} maxLength={200} onChange={(e) => step(i, { subject: e.target.value })} aria-label={`${i + 1} 通めの件名`} placeholder="件名" className={inputCls} />
            <textarea value={s.body} rows={Math.min(14, Math.max(6, s.body.split('\n').length + 1))} onChange={(e) => step(i, { body: e.target.value })} aria-label={`${i + 1} 通めの本文`} placeholder="本文" className={`${inputCls} leading-relaxed`} />
          </li>
        ))}
      </ol>
      <button type="button" disabled={d.steps.length >= 20} onClick={() => setD((x) => ({ ...x, steps: [...x.steps, { delay: 72, subject: '', body: '{{name}}様\n\n' }] }))} className="w-full border border-dashed border-gray-300 text-gray-600 hover:border-sky-300 hover:text-sky-700 text-xs font-semibold py-3 rounded-xl transition-colors disabled:opacity-50"><Plus size={14} aria-hidden="true" className="inline mr-1" />メールを足す</button>
      <p className="text-xs text-gray-500 leading-relaxed"><code className="bg-gray-100 px-1 rounded">{'{{name}}'}</code> は、お客さまのお名前に替わります。予約のページや口コミの URL だけの行は、ボタンになって届きます。メールの下には、お店の名前・電話番号・住所と、「このお知らせを止める」が自動で付きます。</p>
      {error && <p role="alert" className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>}
      <div className="flex gap-3"><button type="button" onClick={onClose} className="flex-1 border border-gray-200 text-gray-700 font-bold py-3 rounded-xl text-sm hover:bg-gray-50">やめる</button><button type="button" onClick={() => void save()} disabled={busy} className="flex-1 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl text-sm">{busy ? '保存しています' : d.id ? '保存する' : '作る'}</button></div>
    </section>
  );
}

export default function SequencesPage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[] | null>(null), [siteId, setSiteId] = useState(''), [view, setView] = useState<View | null>(null), [people, setPeople] = useState<Person[]>([]);
  const [open, setOpen] = useState(''), [draft, setDraft] = useState<Draft | null>(null), [drop, setDrop] = useState<SequenceRecord | null>(null), [to, setTo] = useState(''), [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async (id: string) => {
    const [a, b] = await Promise.all([fetch(`/api/sequences?siteId=${id}`), fetch(`/api/contacts?siteId=${encodeURIComponent(id)}&limit=1000`)]);
    if (!a.ok) { setMsg({ ok: false, text: await say(a, '読み込めませんでした。ページを開き直してください。') }); return; }
    setView(await a.json() as View);
    const c = b.ok ? await b.json() as { contacts?: Person[] } : {};
    setPeople((c.contacts ?? []).filter((x) => x.email).map((x) => ({ id: x.id, name: x.name, email: x.email })));
  }, []);
  useEffect(() => { void (async () => {
    try {
      const { data: { user } } = await createClient().auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login'); return; }
      const r = await fetch('/api/sites'), list = ((await r.json()).sites ?? []) as Site[], want = new URL(window.location.href).searchParams.get('siteId');
      setSites(list); const id = (list.find((x) => x.id === want) ?? list[0])?.id ?? ''; setSiteId(id); if (id) await load(id);
    } catch { setMsg({ ok: false, text: '読み込めませんでした。ページを開き直してください。' }); }
  })(); }, [router, load]);

  const send = async (key: string, run: () => Promise<Response>, done: string, fallback: string) => {
    setBusy(key); setMsg(null);
    try { const r = await run(); setMsg(r.ok ? { ok: true, text: done } : { ok: false, text: await say(r, fallback) }); if (r.ok) await load(siteId); } catch { setMsg({ ok: false, text: '通信できませんでした。電波を確かめて、もう一度お試しください。' }); }
    setBusy('');
  };
  const json = { 'Content-Type': 'application/json' };
  const toggle = (s: SequenceRecord) => send(`t${s.id}`, () => fetch(`/api/sequences?sequenceId=${s.id}&siteId=${siteId}`, { method: 'PATCH', headers: json, body: JSON.stringify({ active: !s.active }) }), s.active ? '止めました。' : '動かしました。', '替えられませんでした。時間をおいて、もう一度お試しください。');
  const enroll = (s: SequenceRecord) => send(`e${s.id}`, () => fetch('/api/sequences/enroll', { method: 'POST', headers: json, body: JSON.stringify({ siteId, sequenceId: s.id, contactId: to }) }), '送り始めました。', '送り始められませんでした。').then(() => setTo(''));
  const remove = async () => { if (!drop) return; const s = drop; setDrop(null); await send(`d${s.id}`, () => fetch(`/api/sequences?sequenceId=${s.id}&siteId=${siteId}`, { method: 'DELETE' }), '消しました。', '消せませんでした。時間をおいて、もう一度お試しください。'); };
  const edit = (d: Draft) => { setMsg(null); setDraft(d); };
  const small = 'text-xs px-4 py-2.5 rounded-xl border font-bold transition-colors disabled:opacity-50';

  return (
    <AppShell title="自動で送るメール">
      {drop && (
        <div role="dialog" aria-modal="true" aria-label="自動メールを消す" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl text-center">
            <Trash2 className="h-7 w-7 text-red-600 mx-auto mb-3" aria-hidden="true" />
            <h3 className="font-bold text-gray-900 mb-1">「{drop.name}」を消しますか？</h3>
            <p className="text-sm text-gray-600 mb-5">まだ送っていないメールは、送られなくなります。元には戻せません。</p>
            <div className="flex gap-2"><button type="button" onClick={() => setDrop(null)} className="flex-1 text-sm text-gray-700 border border-gray-200 py-2.5 rounded-xl">やめる</button><button type="button" onClick={() => void remove()} className="flex-1 text-sm bg-red-600 hover:bg-red-500 text-white font-bold py-2.5 rounded-xl">消す</button></div>
          </div>
        </div>
      )}
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-5">
        <p className="text-sm text-gray-600 leading-relaxed">予約や問い合わせのあとに、決めた順でメールを送ります。一度作れば、あとは自動です。</p>
        {(sites?.length ?? 0) > 1 && <select value={siteId} aria-label="サイト" onChange={(e) => { setSiteId(e.target.value); setView(null); setDraft(null); setOpen(''); void load(e.target.value); }} className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-900 max-w-full">{sites!.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        {msg && <div role="status" className={`text-xs font-semibold px-4 py-3 rounded-xl border ${msg.ok ? 'bg-green-50 text-green-800 border-green-200' : 'bg-red-50 text-red-700 border-red-200'}`}>{msg.text}</div>}
        {sites && !sites.length && <div className={`${card} p-10 text-center text-sm text-gray-600`}>まだサイトがありません。<Link href="/laruHP/studio" className="font-bold text-sky-700 hover:underline">サイトを作る</Link></div>}
        {!view && !msg && (sites === null || !!sites.length) && <p className="text-sm text-gray-500 text-center py-16">読み込み中です…</p>}

        {view && (draft ? <Editor key={draft.id ?? draft.name} start={draft} view={view} siteId={siteId} onClose={() => setDraft(null)} onSaved={(text) => { setDraft(null); setMsg({ ok: true, text }); void load(siteId); }} /> : (
          <>
            <section className={`${card} p-5 sm:p-6`}>
              <h2 className="font-bold text-sm text-gray-900 mb-4">作ったメール</h2>
              {!view.sequences.length ? <p className="text-sm text-gray-600 text-center py-6"><Mail className="mx-auto mb-3 h-10 w-10 text-sky-500" aria-hidden="true" />まだありません。下の「よく使う形」から、すぐに作れます。</p> : (
                <ul className="space-y-3">
                  {view.sequences.map((s) => (
                    <li key={s.id} className="border border-gray-200 rounded-2xl overflow-hidden">
                      <button type="button" aria-expanded={open === s.id} onClick={() => { setOpen(open === s.id ? '' : s.id); setTo(''); }} className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-gray-50 transition-colors">
                        <span className="flex-1 min-w-0">
                          <span className="flex items-center gap-2 mb-0.5"><b className="text-sm text-gray-900 truncate">{s.name}</b><span className={`text-[11px] px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${s.active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>{s.active ? '動いています' : '止めています'}</span></span>
                          <span className="block text-xs text-gray-600">{SEQUENCE_TRIGGERS[s.trigger]}・{when(s).join(' → ')}</span>
                        </span>
                        <ChevronDown size={16} aria-hidden="true" className={`text-gray-500 flex-shrink-0 transition-transform ${open === s.id ? 'rotate-180' : ''}`} />
                      </button>
                      {open === s.id && (
                        <div className="border-t border-gray-100 bg-gray-50 px-4 py-4 space-y-4">
                          <p className="text-xs text-gray-700">{(s.sentCount ?? 0) > 0 ? `これまでに ${s.sentCount} 通${s.lastSentAt ? `（最後は ${new Date(s.lastSentAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}）` : ''}` : 'まだ 1 通も送っていません'}・送っている途中 {s.enrolledCount} 人</p>
                          {s.active && s.enrolledCount > 0 && !(s.sentCount ?? 0) && <p className="text-xs text-amber-800">30 分ほどたっても変わらないときは、お問い合わせください。</p>}
                          <ol className="space-y-1.5">{s.steps.map((x, i) => <li key={i} className="text-xs text-gray-700"><span className="inline-block min-w-[4.5rem] text-gray-500">{when(s)[i]}</span><b>{x.subject}</b></li>)}</ol>
                          <Notes trigger={s.trigger} view={view} />
                          {s.active && (people.length ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><select value={to} aria-label="送る相手" onChange={(e) => setTo(e.target.value)} className={inputCls}><option value="">お客さまを選んで送る</option>{people.map((x) => <option key={x.id} value={x.id}>{x.name || '（お名前なし）'}（{x.email}）</option>)}</select><button type="button" onClick={() => void enroll(s)} disabled={!to || !!busy} className={`${small} border-sky-200 text-sky-800 bg-white hover:bg-sky-50`}>この方に送り始める</button></div>
                          ) : s.trigger === 'manual' && <p className="text-xs text-gray-600">お客さまの名前とメールアドレスが届くと、ここで選べます。</p>)}
                          <div className="flex gap-2 flex-wrap">
                            <button type="button" onClick={() => void toggle(s)} disabled={!!busy} className={`${small} ${s.active ? 'border-amber-300 text-amber-900 bg-white hover:bg-amber-50' : 'border-sky-600 bg-sky-600 text-white hover:bg-sky-500'}`}>{s.active ? '止める' : '動かす'}</button>
                            <button type="button" onClick={() => edit({ id: s.id, name: s.name, trigger: s.trigger, steps: s.steps })} className={`${small} border-gray-300 text-gray-800 bg-white hover:bg-gray-50`}><Pencil size={12} aria-hidden="true" className="inline mr-1.5" />直す</button>
                            <button type="button" onClick={() => setDrop(s)} className={`${small} border-red-200 text-red-700 bg-white hover:bg-red-50`}>消す</button>
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={`${card} p-5 sm:p-6`}>
              <h2 className="font-bold text-sm text-gray-900 mb-1">よく使う形から作る</h2>
              <p className="text-xs text-gray-600 mb-4">文はもう入っています。直してから使えます。</p>
              <ul className="space-y-2.5">
                {view.templates.map((t) => (
                  <li key={t.name}><button type="button" onClick={() => edit({ id: null, name: t.name, trigger: t.trigger, steps: t.steps })} className="w-full text-left border border-gray-200 hover:border-sky-400 rounded-xl px-4 py-3.5 transition-colors"><span className="block w-full"><b className="block text-sm text-gray-900">{t.name}</b><span className="block text-xs text-gray-600 mt-0.5 leading-relaxed">{t.hint}</span></span></button></li>
                ))}
                <li><button type="button" onClick={() => edit(BLANK)} className="w-full text-left border border-dashed border-gray-300 hover:border-sky-400 rounded-xl px-4 py-3.5 text-sm font-bold text-sky-700 transition-colors"><Plus size={14} aria-hidden="true" className="inline mr-1.5" />何も無いところから作る</button></li>
              </ul>
            </section>
          </>
        ))}
      </div>
    </AppShell>
  );
}
