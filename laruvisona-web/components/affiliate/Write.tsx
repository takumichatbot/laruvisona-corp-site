'use client';
/* 使ってみた話を、記事にする・ためる。AI は整えるだけ：書いていない数字や体験は、入れない（lib/affiliate/write.ts）。2026-12-28 */
import { useState } from 'react';
import { THIN_SAY, thinStory, type StockItem } from '@/lib/affiliate/auto';
import { renderMarkdown } from '@/lib/markdown';
import { STORY, STORY_KEYS, type Story, type StoryKey, type Written } from '@/lib/affiliate/write';
import { markdownAds } from '@/lib/affiliate/page';
import { CardStyle, Err, Field, Go, s, send, Sheet, Text, Wait, type Act, type View } from './kit';
import { Photo } from './Photo';

/** stock：話のストックに入れる画面（自動で投稿）。edit：ためてある話を直す */
export function StorySheet({ view, act, topic, stock, edit, onClose, onMade, onKept }: { view: View; act: Act; topic?: string; stock?: boolean; edit?: StockItem; onClose: () => void; onMade: (id: string, say: string) => void; onKept: (say: string) => void }) {
  const [story, setStory] = useState<Story>(edit?.story ?? (topic ? { topic } : {})), [items, setItems] = useState<string[]>(edit?.items ?? []), [photo, setPhoto] = useState(edit?.photo ?? '');
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [field, setField] = useState(''), [w, setW] = useState<Written | null>(null), [title, setTitle] = useState('');
  const set = (k: StoryKey) => (v: string) => { setStory((x) => ({ ...x, [k]: v })); if (field === k) { setField(''); setError(''); } };
  async function write() {
    setBusy('write'); setError(''); setField('');
    const r = await send<Written>('/api/ai/affiliate', { kind: 'write', siteId: view.site.id, story, items });
    setBusy('');
    if (!r.ok) { setError(r.error); setField(r.field ?? ''); return; }
    setW(r.data); setTitle(r.data.titles[0] ?? '');
  }
  async function keep() {
    if (!w) return;
    setBusy('keep'); setError('');
    const r = await send<{ post?: { id: string } }>(`/api/sites/${view.site.id}/posts`, { title, content: w.content, category: w.category, ...(photo ? { image_url: photo } : {}), published: false, published_at: new Date().toISOString() });
    setBusy('');
    if (r.ok && r.data.post) onMade(r.data.post.id, '下書きに入れました。読んで、直してから公開してください。'); else setError(r.ok ? '下書きを保存できませんでした。' : r.error);
  }
  /** 話のまま、ためておく。決めた曜日に、記事になる */
  async function put() {
    setBusy('stock'); setError(''); setField('');
    const r = await act<{ count: number }>('stock_put', { ...(edit ? { id: edit.id } : {}), story, items, photo });
    setBusy('');
    if (r.ok) onKept(edit ? '話を直しました。' : `ストックに入れました（いま ${r.data.count}）。`); else { setError(r.error); setField(r.field ?? ''); }
  }
  async function away(op: 'stock_drop' | 'stock_first', say: string) { setBusy(op); const r = await act(op, { id: edit!.id }); setBusy(''); if (r.ok) onKept(say); else setError(r.error); }
  const filled = !!story.topic?.trim() && !!story.used?.trim(), dirty = JSON.stringify([story, items, photo]) !== JSON.stringify([edit?.story ?? (topic ? { topic } : {}), edit?.items ?? [], edit?.photo ?? '']);
  if (busy === 'write') return <Sheet title="記事に整えています" onClose={onClose} dirty><Wait>話してもらったことだけで、記事を書いています。<br />20〜40 秒かかります。</Wait></Sheet>;
  if (w) return (
    <Sheet wide title="こんな記事になりました" lead="まだ、公開していません。下書きに入れたあとで、文も写真も直せます。" dirty onClose={onClose} foot={<><Go kind={2} onClick={() => setW(null)}>話を足して、作り直す</Go><Go big busy={busy === 'keep'} disabled={!title.trim()} onClick={() => void keep()}>下書きに入れて、直す</Go></>}>
      <Err text={error} />
      {w.titles.length > 1 && <div><span className={s.lab}>題を選ぶ</span><div className={s.opts}>{w.titles.map((t) => <button key={t} type="button" className={s.opt} aria-pressed={title === t} onClick={() => setTitle(t)}><b>{t}</b><span /></button>)}</div></div>}
      <Field label="記事の題"><Text value={title} onChange={setTitle} maxLength={160} /></Field>
      {w.dropped > 0 && <p className={s.info}>話に出ていない数字や、言い切りの入った文を {w.dropped} つ外しました。</p>}
      {w.missing.length > 0 && <div className={s.box}><h3>足すと、もっとよくなること</h3><ul className={s.list}>{w.missing.map((m) => <li key={m}><b>{m}</b></li>)}</ul><p className={s.note} style={{ marginTop: 8 }}>「話を足して、作り直す」で、答えを書き足せます。</p></div>}
      <CardStyle /><div className={`${s.preview} ${s.prose}`} dangerouslySetInnerHTML={{ __html: renderMarkdown(w.content, markdownAds({ ...view.aff, inbox: null, from: {}, moved: {} }, { live: true, preview: true })) }} />
    </Sheet>
  );
  return (
    <Sheet title={edit ? 'ためた話を直す' : stock ? '話をためる' : '使ってみた話を、記事にする'} lead={stock || edit ? '短い言葉のままで大丈夫です。順番が来たら、AI が記事に整えます。' : '短い言葉のままで大丈夫です。AI が、読みやすい記事に整えます。'} dirty={dirty} onClose={onClose}
      foot={stock || edit ? <><p>{edit ? '' : '話していないことは、記事に書きません。'}</p><Go big busy={busy === 'stock'} disabled={!filled || !dirty} onClick={() => void put()}>{edit ? '保存する' : 'ストックに入れる'}</Go></>
        : <><p>話していないことは、記事に書きません。</p><Go kind={2} busy={busy === 'stock'} disabled={!filled} onClick={() => void put()}>あとで記事にする</Go><Go big disabled={!filled} onClick={() => void write()}>記事にしてもらう</Go></>}>
      <Err text={error} />
      {edit?.short && <p className={s.warn}>この話だけでは、記事になりませんでした。使ったようすを、もう少し書き足してください。</p>}
      {STORY_KEYS.map((k, i) => <Field key={k} label={`${STORY[k].label}${STORY[k].need ? '' : '（省略可）'}`} help={STORY[k].help} error={field === k ? error : ''}><Text area={k === 'topic' ? undefined : k === 'used' || k === 'more' ? 4 : 3} autoFocus={i === (topic ? 1 : 0)} value={story[k] ?? ''} onChange={set(k)} maxLength={STORY[k].max} placeholder={STORY[k].example} bad={field === k} /></Field>)}
      {(stock || edit) && !edit?.short && filled && thinStory(story) ? <p className={s.info} role="status">{THIN_SAY}</p> : null}
      <p className={s.note}>スマホなら、キーボードのマイクの印で、話して入れられます。</p>
      {view.aff.items.length > 0 && <div><span className={s.lab}>話に出てくる商品（省略可）</span><p className={s.help}>選ぶと、その話の下に商品カードが入ります。</p><div className={s.opts} style={{ marginTop: 8 }}>{view.aff.items.slice(0, 40).map((x) => <button key={x.id} type="button" className={s.opt} aria-pressed={items.includes(x.id)} onClick={() => setItems((l) => (l.includes(x.id) ? l.filter((v) => v !== x.id) : [...l, x.id]))}><b>{x.name}</b><span className={s.tag}>{items.includes(x.id) ? '入れる' : '選ぶ'}</span></button>)}</div></div>}
      <Photo label="写真（省略可）" value={photo} onChange={setPhoto} help="記事のいちばん上と、一覧に出ます。使っている物を、自分で撮った写真がいちばん伝わります。" />
      {edit && <div className={s.acts}>{view.auto.stock[0]?.id !== edit.id && <Go kind={2} busy={busy === 'stock_first'} onClick={() => void away('stock_first', '次に記事にします。')}>次に、この話を記事にする</Go>}<button type="button" className={`${s.b2} ${s.bad}`} disabled={!!busy} onClick={() => void away('stock_drop', '話を消しました。')}>この話を消す</button></div>}
    </Sheet>
  );
}
