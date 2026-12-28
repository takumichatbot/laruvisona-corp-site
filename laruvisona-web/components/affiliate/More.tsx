'use client';
/* 分からない所を聞く・次に書く記事・使っている AI から受け取る・WordPress から移す・サイトのこと。2026-12-28 */
import { useEffect, useState } from 'react';
import type { NextIdea } from '@/lib/affiliate/write';
import { Photo } from './Photo';
import { Copy, day, Err, Field, Go, num, s, send, Sheet, Text, type Act, type View } from './kit';

export function AskBox() {
  const [q, setQ] = useState(''), [a, setA] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ask = async () => { if (!q.trim() || busy) return; setBusy(true); setError(''); setA(''); const r = await send<{ answer: string }>('/api/ai/affiliate', { kind: 'ask', question: q }); setBusy(false); if (r.ok) setA(r.data.answer); else setError(r.error); };
  return (
    <div className={s.ask}>
      <form onSubmit={(e) => { e.preventDefault(); void ask(); }}><Text value={q} onChange={setQ} maxLength={300} aria-label="分からない所を AI に聞く" placeholder="分からない所を AI に聞く（例：独自ドメインって何？）" /><button type="submit" className={s.b2} disabled={busy || !q.trim()}>{busy ? <span className={s.busy} aria-label="考えています" /> : '聞く'}</button></form>
      {a && <p className={s.answer} role="status">{a}</p>}<Err text={error} />
    </div>
  );
}
export function NextBox({ view, onPick }: { view: View; onPick: (title: string) => void }) {
  const [list, setList] = useState<NextIdea[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [searched, setSearched] = useState(true);
  const ask = async () => { setBusy(true); setError(''); const r = await send<{ next: NextIdea[]; searched: boolean }>('/api/ai/affiliate', { kind: 'next', siteId: view.site.id }); setBusy(false); if (r.ok) { setList(r.data.next); setSearched(r.data.searched); } else setError(r.error); };
  return (
    <div className={s.box}>
      <h3>次に書くとよい記事</h3>
      {list ? <ul className={s.list}>{list.map((x) => <li key={x.title}><span><b>{x.title}</b><small>{x.why}</small></span>{view.can.write && <Go kind={3} onClick={() => onPick(x.title)}>書く</Go>}</li>)}</ul> : <p>読まれた記事と、検索された言葉から考えます。</p>}
      {list && !searched && <p className={s.note} style={{ marginTop: 8 }}>Google の検索の数をつなぐと（設定の「検索の数字」）、さがしている人の多い言葉からも考えられます。</p>}
      <Err text={error} />
      <div style={{ marginTop: 10 }}><Go kind={2} busy={busy} onClick={() => void ask()}>{list ? '別の案を出す' : '案を出す'}</Go></div>
    </div>
  );
}

type Key = { key: string; url: string; mcp: string; words: string };
export function InboxSheet({ view, act, onClose, onDone }: { view: View; act: Act; onClose: () => void; onDone: (say: string, post?: string) => void }) {
  const [key, setKey] = useState<Key | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [text, setText] = useState(''), [again, setAgain] = useState(false);
  const on = !!view.aff.inbox;
  const make = async () => { setBusy('on'); setError(''); setAgain(false); const r = await act<Key>('inbox', { on: true }); setBusy(''); if (r.ok) setKey(r.data); else setError(r.error); };
  const stop = async () => { setBusy('off'); const r = await act('inbox', { on: false }); setBusy(''); setKey(null); if (!r.ok) setError(r.error); };
  const paste = async () => { setBusy('paste'); setError(''); const r = await act<{ id: string; title: string }>('draft', { text }); setBusy(''); if (r.ok) onDone(`「${r.data.title}」を、下書きに入れました。`, r.data.id); else setError(r.error); };
  return (
    <Sheet title="使っている AI から、下書きを受け取る" lead="Muse・ChatGPT・Claude などが書いた記事が、下書きに入ります。公開するのは、いつも自分です。" dirty={!!text.trim()} onClose={onClose}>
      <Err text={error} />
      <div className={s.box}><h3>貼る（どの AI でも）</h3><p>AI の書いた記事を、そのまま貼ります。題と本文に分けて、下書きにします。</p>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}><Text area={5} value={text} onChange={setText} aria-label="AI の書いた記事" placeholder="ここに貼る" /><span><Go busy={busy === 'paste'} disabled={text.trim().length < 20} onClick={() => void paste()}>下書きに入れる</Go></span></div></div>
      <div className={s.box}><h3>つなぐ（書いた記事が、自動で届く）</h3>
        {key ? <div style={{ display: 'grid', gap: 12, marginTop: 8 }}>
          <p className={s.warn} style={{ margin: 0 }}>下の合言葉は、いまだけ出ます。閉じると、もう見られません（作り直しはできます）。</p>
          <Copy label="Muse・ChatGPT・Claude などに渡す文" value={key.words} />
          <Copy label="MCP でつなぐときの URL" value={key.mcp} />
          <p className={s.note}>MCP の URL は、ChatGPT や Claude の「コネクタ」「プラグイン」に登録すると使えます。合言葉が入っているので、ほかの人に見せないでください。</p>
        </div> : <><p>{on ? `${day(view.aff.inbox!.at)} に作った合言葉で、つながっています。` : 'このサイトだけの合言葉を作って、AI に渡します。できるのは、下書きに入れることと、題の一覧を読むことだけです。'}</p>
          {view.can.admin ? <div className={s.acts} style={{ marginTop: 10 }}>{again ? <><Go busy={busy === 'on'} onClick={() => void make()}>作り直す（前の合言葉は使えなくなります）</Go><Go kind={2} onClick={() => setAgain(false)}>やめる</Go></> : <Go kind={on ? 2 : 1} busy={busy === 'on'} disabled={!view.started} onClick={() => (on ? setAgain(true) : void make())}>{on ? '合言葉を作り直す' : '合言葉を作る'}</Go>}{on && <Go kind={3} busy={busy === 'off'} onClick={() => void stop()}>止める</Go>}</div> : <p className={s.note}>合言葉を作れるのは、会社の管理者だけです。</p>}
          {!view.started && <p className={s.note}>先に、テーマを決めてください。</p>}</>}
      </div>
    </Sheet>
  );
}

export function MoveSheet({ view, act, load, onClose, onDone }: { view: View; act: Act; load: () => Promise<unknown>; onClose: () => void; onDone: (say: string) => void }) {
  const wp = view.aff.wp, [url, setUrl] = useState(wp?.url ?? ''), [seen, setSeen] = useState<{ url: string; total: number; titles: string[] } | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const running = wp?.state === 'run', drafts = view.posts.filter((p) => p.from === 'WordPress' && !p.published).length;
  useEffect(() => { if (!running) return; const t = window.setInterval(() => void load(), 3000); return () => window.clearInterval(t); }, [running, load]);
  const go = async (what: string, say?: string) => { setBusy(what); setError(''); const r = await act<{ url: string; total: number; titles: string[]; published?: number }>('wordpress', { url: seen?.url ?? url, ...(what === 'look' ? {} : { do: what }) }); setBusy(''); if (!r.ok) { setError(r.error); return; } if (what === 'look') setSeen(r.data); else if (what === 'publish') onDone(`${r.data.published ?? 0} 本、公開しました。`); else if (say) onDone(say); };
  return (
    <Sheet title="WordPress から移す" lead="記事と写真・商品のリンクを、下書きとして入れます。もとのブログは、そのまま残ります。" onClose={onClose}>
      <Err text={error} />
      {wp && <div className={s.box}><h3>{running ? '移しています' : wp.state === 'done' ? '移し終わりました' : '止まっています'}</h3><p>{wp.url}</p>
        <div className={s.bar} role="progressbar" aria-valuemin={0} aria-valuemax={wp.total} aria-valuenow={wp.done} aria-label="移した記事"><i style={{ width: `${wp.total ? Math.round((wp.done / wp.total) * 100) : 0}%` }} /></div>
        <p>{num(wp.total)} 本のうち、{num(wp.done)} 本。{wp.failed ? `入れられなかったもの ${num(wp.failed)} 本。` : ''}{wp.note}</p>
        <div className={s.acts} style={{ marginTop: 10 }}>{running ? <><p className={s.note} style={{ flex: '1 1 200px' }}>この画面を閉じても、続きます。</p><Go kind={2} busy={busy === 'stop'} onClick={() => void go('stop')}>止める</Go></> : wp.done < wp.total && <Go busy={busy === 'start'} onClick={() => void go('start')}>続きから移す</Go>}
          {!running && drafts > 0 && view.can.admin && <Go busy={busy === 'publish'} onClick={() => void go('publish')}>{`移した ${num(drafts)} 本を、まとめて公開する`}</Go>}</div></div>}
      {!running && <><Field label="いまのブログの URL" help="WordPress で作ったブログなら、パスワードは要りません。公開している記事だけを読みます。"><Text type="url" inputMode="url" value={url} onChange={(v) => { setUrl(v); setSeen(null); }} placeholder="https://example.com" /></Field>
        {seen ? <div className={s.box}><h3>{num(seen.total)} 本、見つかりました</h3><ul className={s.list}>{seen.titles.slice(0, 5).map((t) => <li key={t}><b>{t}</b></li>)}</ul><div style={{ marginTop: 12 }}><Go big busy={busy === 'start'} onClick={() => void go('start')}>下書きとして移す</Go></div></div>
          : <Go kind={2} busy={busy === 'look'} disabled={!/\S+\.\S+/.test(url)} onClick={() => void go('look')}>読めるか確かめる</Go>}</>}
      <p className={s.info}>自分のブログだけを移してください。移したあとは、前の URL を開いた人を、新しい記事へ送ります（同じ独自ドメインをつないだとき）。</p>
    </Sheet>
  );
}

export function AuthorBox({ view, act, onDone }: { view: View; act: Act; onDone: (say: string) => void }) {
  const a = view.aff, [open, setOpen] = useState(false), [name, setName] = useState(a.author.name), [text, setText] = useState(a.author.text), [photo, setPhoto] = useState(a.author.photo), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async () => { setBusy(true); setError(''); const r = await act('profile', { author: { name, text, photo } }); setBusy(false); if (r.ok) { setOpen(false); onDone('保存しました。'); } else setError(r.error); };
  return (
    <div className={s.box}>
      <h3>書いている人</h3>
      {a.author.name || a.author.text
        // eslint-disable-next-line @next/next/no-img-element -- 選んだ写真を、そのままの URL で出す
        ? <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>{a.author.photo && <img className={s.thumb} src={a.author.photo} alt="" />}<p><b style={{ color: 'var(--ink)' }}>{a.author.name}</b><br />{a.author.text}</p></div>
        : <p>記事の横に出ます。だれが使って書いたのかが分かると、読む人が安心します。</p>}
      {view.can.write && <div style={{ marginTop: 10 }}><Go kind={2} onClick={() => setOpen(true)}>{a.author.name ? '直す' : '書く'}</Go></div>}
      {open && <Sheet title="書いている人" lead="記事の横に出ます。" dirty={name !== a.author.name || text !== a.author.text || photo !== a.author.photo} onClose={() => setOpen(false)} foot={<Go big busy={busy} onClick={() => void save()}>保存する</Go>}>
        <Err text={error} />
        <Field label="名前" help="本名でなくて大丈夫です。"><Text value={name} onChange={setName} maxLength={40} placeholder="例：mio" /></Field>
        <Field label="どんな人か" help="記事の話に関わることを、短く。"><Text area={4} value={text} onChange={setText} maxLength={300} placeholder="例：一人暮らし 6 年目。台所の道具は、半年使ってから書いています。" /></Field>
        <Photo value={photo} onChange={setPhoto} label="写真（省略可）" help="顔でなくても大丈夫です。机や手元の写真でも。" />
      </Sheet>}
    </div>
  );
}
