'use client';
/* はじめる：テーマを決める（AI に案をもらえる）・サイトを作る。2026-12-28 */
import { useState } from 'react';
import { BLOG_LOOKS, introOf, starterSite } from '@/lib/affiliate/starter';
import type { Idea } from '@/lib/affiliate/write';
import { Err, Field, Go, s, send, Sheet, Text, Wait, type Act, type View } from './kit';

function Ideas({ onPick }: { onPick: (i: Idea) => void }) {
  const [likes, setLikes] = useState(''), [ideas, setIdeas] = useState<Idea[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [at, setAt] = useState(-1);
  const ask = async () => { setBusy(true); setError(''); const r = await send<{ ideas: Idea[] }>('/api/ai/affiliate', { kind: 'ideas', likes }); setBusy(false); setAt(-1); if (r.ok) setIdeas(r.data.ideas); else setError(r.error); };
  return (
    <details className={s.box}>
      <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#0369a1', minHeight: 32 }}>思いつかないときは、AI と決める</summary>
      <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
        <Field label="好きなこと・長く使っている物・毎日していること" help="1 つでも大丈夫です。くわしいほど、合う案が出ます。"><Text area={3} value={likes} onChange={setLikes} maxLength={600} placeholder="例：一人暮らし 6 年目。鉄のフライパンと器が好き。毎朝、弁当を作っている" /></Field>
        <span><Go kind={2} busy={busy} disabled={likes.trim().length < 4} onClick={() => void ask()}>案をもらう</Go></span>
        <Err text={error} />
        {busy ? <Wait>5 つ考えています。10 秒ほどかかります。</Wait> : <div className={s.opts}>{ideas.map((x, i) => <button key={x.theme} type="button" className={s.opt} aria-pressed={at === i} onClick={() => { setAt(i); onPick(x); }}><span><b>{x.theme}</b><small>{[x.reader && `読む人：${x.reader}`, x.why].filter(Boolean).join('。')}</small>{x.posts.length > 0 && <small>はじめの記事：{x.posts.join('／')}</small>}</span><span className={s.tag}>{at === i ? '選びました' : 'これにする'}</span></button>)}</div>}
      </div>
    </details>
  );
}
const THEME = '読む人が「自分のことだ」と思えるくらい、狭いほうが続きます。', READER = '1 人の顔を思い浮かべると、書きやすくなります。';
export function ThemeSheet({ view, act, onClose, onDone }: { view: View; act: Act; onClose: () => void; onDone: (say: string) => void }) {
  const [theme, setTheme] = useState(view.aff.theme), [reader, setReader] = useState(view.aff.reader), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async () => { setBusy(true); setError(''); const r = await act('profile', { theme, reader, ...(view.aff.about ? {} : { about: introOf(theme, reader) }) }); setBusy(false); if (r.ok) onDone('テーマを決めました。'); else setError(r.error); };
  return (
    <Sheet title="テーマを決める" lead="あとから変えられます。" dirty={theme !== view.aff.theme || reader !== view.aff.reader} onClose={onClose} foot={<Go big busy={busy} disabled={!theme.trim()} onClick={() => void save()}>これで決める</Go>}>
      <Err text={error} />
      <Field label="何の話を書きますか" help={THEME}><Text value={theme} onChange={setTheme} maxLength={80} placeholder="例：一人暮らしの台所道具" /></Field>
      <Field label="だれに向けて書きますか（省略可）" help={READER}><Text value={reader} onChange={setReader} maxLength={80} placeholder="例：はじめて一人暮らしをする人" /></Field>
      <Ideas onPick={(i) => { setTheme(i.theme); setReader(i.reader); }} />
    </Sheet>
  );
}

/** サイトがまだ無い人・別に作りたい人 */
export function MakeSheet({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [theme, setTheme] = useState(''), [reader, setReader] = useState(''), [name, setName] = useState(''), [look, setLook] = useState(BLOG_LOOKS[0].id), [who, setWho] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function make() {
    setBusy(true); setError('');
    const about = introOf(theme, reader), r = await send<{ site?: { id: string } }>('/api/sites', starterSite({ name, theme, reader, about, look, author: { name: who } }));
    if (!r.ok || !r.data.site) { setBusy(false); setError(r.ok ? 'サイトを作れませんでした。' : r.error); return; }
    const p = await send(`/api/sites/${r.data.site.id}/affiliate`, { op: 'profile', theme, reader, about, author: { name: who } });
    setBusy(false);
    if (!p.ok) { setError(`サイトはできました。テーマは、まだ保存できていません：${p.error}`); return; }
    onMade(r.data.site.id);
  }
  return (
    <Sheet title="サイトを作る" lead="形は、こちらで用意します。文も色も、あとから全部直せます。" dirty={!!(theme || name)} onClose={onClose} foot={<><p>無料で作れます。公開と独自ドメインには、有料のプランが要ります。</p><Go big busy={busy} disabled={!theme.trim() || !name.trim()} onClick={() => void make()}>この内容で作る</Go></>}>
      <Err text={error} />
      <Ideas onPick={(i) => { setTheme(i.theme); setReader(i.reader); if (i.name) setName(i.name); }} />
      <Field label="何の話を書きますか" help={THEME}><Text value={theme} onChange={setTheme} maxLength={80} placeholder="例：一人暮らしの台所道具" /></Field>
      <Field label="だれに向けて書きますか（省略可）" help={READER}><Text value={reader} onChange={setReader} maxLength={80} placeholder="例：はじめて一人暮らしをする人" /></Field>
      <Field label="サイトの名前"><Text value={name} onChange={setName} maxLength={60} placeholder="例：ひとりの台所" /></Field>
      <Field label="書く人の名前（省略可）" help="本名でなくて大丈夫です。"><Text value={who} onChange={setWho} maxLength={40} placeholder="例：mio" /></Field>
      <div><span className={s.lab}>見た目</span><div className={s.opts}>{BLOG_LOOKS.map((l) => { const d = l.design as Record<string, string>; return (
        <button key={l.id} type="button" className={s.opt} aria-pressed={look === l.id} onClick={() => setLook(l.id)}>
          <span><b>{l.name}</b><small>{l.say}</small></span>
          <span aria-hidden="true" style={{ display: 'grid', alignContent: 'space-between', width: 96, height: 62, padding: 8, borderRadius: 10, background: d.surface, border: `1px solid ${d.line}` }}><i style={{ width: 52, height: 7, borderRadius: 4, background: d.ink }} /><i style={{ display: 'flex', gap: 4 }}>{[0, 1, 2].map((n) => <i key={n} style={{ flex: 1, height: 22, borderRadius: Math.min(7, Number(d.radius) / 2), background: n === 1 ? d.accent : d.bg, border: `1px solid ${d.line}` }} />)}</i></span>
        </button>); })}</div></div>
    </Sheet>
  );
}
