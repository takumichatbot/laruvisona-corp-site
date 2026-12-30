'use client';
/* 自動で投稿：動き方と曜日・時刻を決める・話をためる・できた記事を見る。2026-12-28（しくみは lib/affiliate/auto.ts） */
import { useState } from 'react';
import { AUTO_LEADS, DAY_NAMES, MADE_NAME, MODES, slotText, soonText, thinStory, whenText, type AutoMode, type StockItem } from '@/lib/affiliate/auto';
import { STORY, STORY_KEYS, TALK_MAX, type Story, type Told } from '@/lib/affiliate/write';
import { Err, Field, Go, num, s, send, Sheet, Text, Wait, type Act, type View } from './kit';
import a from './auto.module.css';

export type AutoOpen = { k: 'auto' } | { k: 'stock'; edit?: StockItem } | { k: 'talk' };
const SHOW = 5;
const gist = (x: Story) => STORY_KEYS.filter((k) => k !== 'topic').map((k) => x[k]).filter(Boolean).join('　');

export function AutoBox({ view, act, setOpen, onPost, say }: { view: View; act: Act; setOpen: (o: AutoOpen) => void; onPost: (id: string) => void; say: (t: string) => void }) {
  const { auto } = view, write = view.can.write, on = auto.mode !== 'off', first = auto.stock.find((x) => !x.short), now = new Date();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [all, setAll] = useState(false);
  const stop = async () => { if (!auto.wait) return; setBusy(true); setError(''); const r = await act<{ title: string }>('auto_stop', { post: auto.wait.post }); setBusy(false); if (r.ok) say(`「${r.data.title}」の公開をやめて、下書きに戻しました。`); else setError(r.error); };
  const stock = all ? auto.stock : auto.stock.slice(0, SHOW), made = auto.made.slice(0, SHOW);
  return (
    <section className={s.win} aria-labelledby="auto-title">
      <div className={s.hd}><div><h2 id="auto-title">自動で投稿</h2><p>{AUTO_LEADS}</p></div>{write && <Go kind={on ? 2 : 1} onClick={() => setOpen({ k: 'auto' })}>{on ? '動き方を変える' : '動き方を決める'}</Go>}</div>
      <Err text={error} />
      {on && <div className={a.next}>
        <div><em>{MODES.find((m) => m.id === auto.mode)!.name}</em><b>{whenText(auto)}</b></div>
        <p>{!auto.next ? '次の回は、まだ決まっていません。' : first ? <>次は <strong>{slotText(auto.next)}</strong>。「{first.story.topic}」の話を、記事にします。</> : <>次は <strong>{slotText(auto.next)}</strong>。記事にする話が、まだありません。</>}</p>
      </div>}
      {auto.wait && <div className={a.wait}><div><em>{soonText(auto.wait.at, now)} に公開します</em><b>{auto.wait.title}</b></div><div className={s.acts}><Go kind={2} onClick={() => onPost(auto.wait!.post)}>読む・直す</Go>{write && <Go kind={2} busy={busy} onClick={() => void stop()}>公開をやめる</Go>}</div></div>}
      <div className={s.duo} style={{ marginTop: on || auto.wait ? 18 : 0 }}>
        <div className={s.box}>
          <h3>話のストック{auto.stock.length > 0 && <span className={a.n}>{num(auto.stock.length)}</span>}</h3>
          {auto.stock.length ? <ul className={s.list}>{stock.map((x) => <li key={x.id}><button type="button" className={a.row} onClick={() => setOpen({ k: 'stock', edit: x })} disabled={!write}><b>{x.story.topic}</b><small>{gist(x.story)}</small></button>{x.short ? <span className={s.gone}>話を足す</span> : on && x.id === first?.id ? <span className={`${s.tag} ${s.on}`}>次</span> : auto.mode === 'auto' && thinStory(x.story) ? <span className={s.tag}>短め</span> : null}</li>)}</ul>
            : <p>使っている物の話を、短くためておきます。まとめて話すと、AI が話ごとに分けます。</p>}
          {auto.stock.length > SHOW && <Go kind={3} onClick={() => setAll((v) => !v)}>{all ? 'たたむ' : `全部見る（あと ${num(auto.stock.length - SHOW)}）`}</Go>}
          {write && <div className={s.acts} style={{ marginTop: 12 }}><Go kind={auto.stock.length ? 2 : 1} onClick={() => setOpen({ k: 'talk' })}>まとめて話す</Go><Go kind={2} onClick={() => setOpen({ k: 'stock' })}>1 つ足す</Go></div>}
        </div>
        <div className={s.box}>
          <h3>できた記事</h3>
          {made.length ? <ul className={s.list}>{made.map((m) => <li key={m.slot}><span><b>{m.title || m.topic || slotText(m.slot)}</b><small>{[slotText(m.slot), m.why].filter(Boolean).join('　')}</small></span>{m.post ? <Go kind={3} onClick={() => onPost(m.post)}>{m.state === 'live' ? '見る' : '読む'}</Go> : null}<span className={m.state === 'held' || m.state === 'failed' ? s.gone : `${s.tag}${m.state === 'live' ? ` ${s.on}` : ''}`}>{MADE_NAME[m.state]}</span></li>)}</ul>
            : <p>{on ? 'はじめの 1 本ができると、ここにならびます。' : '動き方を決めると、できた記事が、ここにならびます。'}</p>}
        </div>
      </div>
    </section>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
export function AutoSheet({ view, act, onClose, onDone }: { view: View; act: Act; onClose: () => void; onDone: (say: string) => void }) {
  const { auto } = view, can = (m: AutoMode) => m !== 'auto' || (view.can.admin && auto.full);
  const [mode, setMode] = useState<AutoMode>(auto.mode), [days, setDays] = useState<number[]>(auto.days), [hour, setHour] = useState(auto.hour), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const dirty = mode !== auto.mode || (mode !== 'off' && (days.join() !== auto.days.join() || hour !== auto.hour));
  const save = async () => {
    setBusy(true); setError(''); const r = await act<{ back: string[] }>('auto', { mode, days, hour }); setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    const back = r.data.back?.length ? `公開を待っていた「${r.data.back[0]}」は、下書きに戻しました。` : '';
    onDone(mode === 'off' ? `自動で投稿を止めました。${back}` : `${whenText({ days, hour })} に決めました。${back || (auto.stock.length ? '' : '次は、話をためてください。')}`);
  };
  return (
    <Sheet title="自動で投稿の、動き方" lead={AUTO_LEADS} dirty={dirty} onClose={onClose} foot={<Go big busy={busy} disabled={!dirty || (mode !== 'off' && !days.length)} onClick={() => void save()}>これで決める</Go>}>
      <Err text={error} />
      <div className={s.opts} role="group" aria-label="動き方">{MODES.map((m) => <button key={m.id} type="button" className={s.opt} aria-pressed={mode === m.id} disabled={!can(m.id)} onClick={() => setMode(m.id)}><span><b>{m.name}</b><small>{m.say}</small>{!can(m.id) && <small className={a.no}>{view.can.admin ? 'サイトを公開すると、選べます。' : '選べるのは、会社の管理者だけです。'}</small>}</span><span /></button>)}</div>
      {mode !== 'off' && <>
        <div><span className={s.lab} id="auto-days">曜日</span><div className={a.days} role="group" aria-labelledby="auto-days">{[1, 2, 3, 4, 5, 6, 0].map((d) => <button key={d} type="button" aria-pressed={days.includes(d)} aria-label={`${DAY_NAMES[d]}曜日`} onClick={() => setDays((l) => (l.includes(d) ? l.filter((x) => x !== d) : [...l, d].sort()))}>{DAY_NAMES[d]}</button>)}</div><p className={s.help}>週に 1〜2 本が、続けやすい数です。話は 1 本に 1 つ使います。</p></div>
        <Field label="時刻" help={mode === 'auto' ? '記事は、前の日の同じ時刻に作って知らせます。' : 'この時刻に記事を作って、知らせます。'}><select className={s.in} style={{ maxWidth: 160 }} value={hour} onChange={(e) => setHour(Number(e.target.value))}>{HOURS.map((h) => <option key={h} value={h}>{h}:00</option>)}</select></Field>
      </>}
      {mode === 'auto' && <p className={s.info}>言い切りの言葉が入っている・短すぎるなど、読んで確かめたほうがよい記事は、公開せずに下書きで止めて知らせます。</p>}
      {mode !== 'off' && <p className={s.note}>知らせは、LARU のアプリへ届きます。アプリを使っていないときは、メールで届きます。</p>}
    </Sheet>
  );
}

/** まとめて話す：話ごとに分けて、読んでもらってから、ためる */
export function TalkSheet({ act, onClose, onDone }: { act: Act; onClose: () => void; onDone: (say: string) => void }) {
  const [talk, setTalk] = useState(''), [list, setList] = useState<Array<Told & { key: number }> | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const chars = Array.from(talk.trim()).length, ok = (x: Story) => !!x.topic?.trim() && Array.from(x.used?.trim() ?? '').length >= 8, ready = !!list?.length && list.every((x) => ok(x.story));
  const split = async () => { setBusy('talk'); setError(''); const r = await send<{ stories: Told[] }>('/api/ai/affiliate', { kind: 'talk', talk }); setBusy(''); if (r.ok) setList(r.data.stories.map((x, key) => ({ ...x, key }))); else setError(r.error); };
  const put = async () => { setBusy('put'); setError(''); const r = await act<{ count: number }>('stock_put', { list: list!.map((x) => ({ story: x.story })) }); setBusy(''); if (r.ok) onDone(`${list!.length} つの話を、ストックに入れました（いま ${r.data.count}）。`); else setError(r.error); };
  const edit = (key: number, k: keyof Story, v: string) => setList((l) => l!.map((x) => (x.key === key ? { ...x, story: { ...x.story, [k]: v } } : x)));
  if (busy === 'talk') return <Sheet title="話ごとに分けています" onClose={onClose} dirty><Wait>言葉は、そのまま使います。<br />10 秒ほどかかります。</Wait></Sheet>;
  if (list) return (
    <Sheet title={`${list.length} つの話に分けました`} lead="足りない所は、ここで書き足せます。写真と商品は、ためたあとで付けられます。" dirty onClose={onClose} foot={<><Go kind={2} onClick={() => setList(null)}>話に戻る</Go><Go big busy={busy === 'put'} disabled={!ready} onClick={() => void put()}>{`${list.length} つを、ストックに入れる`}</Go></>}>
      <Err text={error} />
      {list.map((x) => <div key={x.key} className={a.told}>
        <header><Text value={x.story.topic ?? ''} onChange={(v) => edit(x.key, 'topic', v)} maxLength={STORY.topic.max} aria-label="何について書くか" bad={!x.story.topic?.trim()} /><Go kind={3} onClick={() => setList((l) => l!.filter((y) => y.key !== x.key))}>外す</Go></header>
        {STORY_KEYS.filter((k) => k !== 'topic' && (k === 'used' || x.story[k] !== undefined)).map((k) => <Field key={k} label={STORY[k].label} error={k === 'used' && !ok({ ...x.story, topic: 'x' }) ? 'いつから・何に使っているかを、もう少し書いてください。' : ''}><Text area={2} value={x.story[k] ?? ''} onChange={(v) => edit(x.key, k, v)} maxLength={STORY[k].max} placeholder={STORY[k].example} /></Field>)}
      </div>)}
      {!list.length && <p className={s.empty}>話が、無くなりました。「話に戻る」で、もう一度分けられます。</p>}
    </Sheet>
  );
  return (
    <Sheet title="まとめて話す" lead="使っている物の話を、いくつでも続けて入れてください。AI が、話ごとに分けます。" dirty={!!talk.trim()} onClose={onClose} foot={<><p>{num(chars)} / {num(TALK_MAX)} 字</p><Go big disabled={chars < 20 || chars > TALK_MAX} onClick={() => void split()}>話ごとに分ける</Go></>}>
      <Err text={error} />
      <Field label="使っている物・してみたことの話" help="スマホなら、キーボードのマイクの印で、話して入れられます。5 分話すと、何本分かの話になります。"><Text area={14} autoFocus value={talk} onChange={setTalk} placeholder={'例：粉引きの鉢を、引っ越しのときに買って 3 年。うどんと丼に、週に 4 回くらい使っている。レンジに入れられないのだけ困る。\nあと、鉄のフライパン。6 年目。最初はくっついたけど、油をならしたら平気になった。\n弁当箱は、曲げわっぱ。ご飯がべちゃっとしない。洗ってすぐ拭かないと、黒くなる。'} /></Field>
      <p className={s.info}>順番や言い回しは、気にしなくて大丈夫です。どの物の、何の話かが分かれば、分けられます。</p>
    </Sheet>
  );
}
