'use client';
/* もらったリンクを貼る。貼るとすぐ読み取り、そのまま商品カードの見本を出す。2026-12-28 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { cardHtml } from '@/lib/affiliate/render';
import type { AdItem } from '@/lib/affiliate/data';
import type { ReadAd } from '@/lib/affiliate/service';
import type { ShopLink } from '@/lib/affiliate/parse';
import { Photo } from './Photo';
import { after, Care, CardStyle, Err, Field, Go, s, Sheet, Text, type Act, type View } from './kit';

export const shopOf = (a: ReadAd): ShopLink => ({ asp: a.asp, url: a.url, label: a.label, ...(a.keep ? { keep: true } : {}), ...(a.dest ? { dest: a.dest } : {}), ...(a.picture ? { banner: { src: a.picture } } : {}) } as ShopLink);
export const Card = ({ item }: { item: Pick<AdItem, 'name' | 'note' | 'photo' | 'shops'> }) => (
  <><CardStyle /><div className={s.preview} dangerouslySetInnerHTML={{ __html: cardHtml({ id: 'preview0', at: '', ...item } as AdItem, { preview: true }) }} /></>
);
/** 貼られた文字を、少し待ってから読む */
export function useRead(act: Act, text: string) {
  const [got, setGot] = useState<{ text: string; ads: ReadAd[]; notes: string[]; error: string }>({ text: '', ads: [], notes: [], error: '' });
  const turn = useRef(0);
  useEffect(() => {
    const t = text.trim(), mine = ++turn.current;
    if (!t) return;
    const wait = window.setTimeout(() => void act<{ ads: ReadAd[]; notes: string[] }>('read', { text: t }).then((r) => {
      if (mine === turn.current) setGot(r.ok ? { text: t, ads: r.data.ads, notes: r.data.notes, error: '' } : { text: t, ads: [], notes: [], error: r.error });
    }), 350);
    return () => window.clearTimeout(wait);
  }, [act, text]);
  const t = text.trim();
  return !t ? { ads: [] as ReadAd[], notes: [] as string[], error: '', waiting: false } : { ...got, ...(got.text === t ? {} : { ads: [], notes: [], error: '' }), waiting: got.text !== t };
}
const WHERE = 'もらったコード（<a href=… で始まる文字）でも、URL だけでも大丈夫です。いくつでも、まとめて貼れます。';

export function PasteSheet({ view, act, into, post, onMade, onClose, onDone }: { view: View; act: Act; into?: AdItem; post?: string; /** 記事を書いている途中：入れる所は、呼んだ側が決める */ onMade?: (ids: string[]) => void; onClose: () => void; onDone: (say: string, post?: string) => void }) {
  const drafts = view.posts.filter((x) => view.can.admin || !x.published);
  const [text, setText] = useState(''), [name, setName] = useState<string | null>(null), [note, setNote] = useState(''), [photo, setPhoto] = useState('');
  const [where, setWhere] = useState(onMade ? '' : post ?? drafts[0]?.id ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const r = useRead(act, text), one = r.ads.length === 1 ? r.ads[0] : null;
  const title = name ?? one?.name ?? '';
  const item = useMemo(() => (one ? { name: title || '商品の名前', note, photo, shops: [shopOf(one)] } : null), [one, title, note, photo]);
  async function add() {
    setBusy(true); setError('');
    const a = await act<{ made: string[]; same: string[]; care: Array<{ found: string; say: string }>; placed: { title: string; near: string } | null }>('add', {
      text, ...(into ? { into: into.id } : one ? { name: title, note, photo } : {}), ...(!into && where ? { post: where } : {}),
    });
    setBusy(false);
    if (!a.ok) { setError(a.error); return; }
    if (onMade) { onMade([...a.data.made, ...a.data.same]); return; }
    const n = a.data.made.length, p = a.data.placed;
    onDone(into ? `${into.name}に、お店を足しました。` : [n ? `${n} つ、足しました。` : 'もう登録してあるリンクでした。', p ? `「${p.title}」の記事${p.near ? `の、「${Array.from(p.near).slice(0, 18).join('')}…」の下` : ''}に入れました。` : ''].filter(Boolean).join('\n'), p ? where : undefined);
  }
  const ready = r.ads.length > 0 && !r.waiting && (!!into || !one || !!title.trim());
  return (
    <Sheet title={into ? `「${into.name}」に、別のお店を足す` : 'もらったリンクを貼る'} lead={into ? '同じ商品を、ほかの広告の会社でも紹介できるとき。1 つのカードに、ボタンがならびます。' : '貼るだけで、商品カードになります。'} dirty={!!text.trim()} onClose={onClose}
      foot={<><p>{r.ads.length > 1 ? `${r.ads.length} つを、まとめて足します。` : view.live ? '保存すると、すぐサイトに出ます。' : '独自ドメインで公開すると、サイトに出ます。'}</p><Go busy={busy} disabled={!ready} big onClick={() => void add()}>{into ? 'お店を足す' : where || onMade ? '足して、記事に入れる' : '足す'}</Go></>}>
      <Field label="広告の会社でもらったリンク" help={WHERE}><Text area={5} value={text} onChange={setText} autoFocus spellCheck={false} placeholder={'<a href="https://px.a8.net/…">商品の名前</a>'} /></Field>
      <Err text={r.error || error} />
      {r.waiting && <p className={s.note} role="status"><span className={s.busy} aria-hidden="true" />　読み取っています</p>}
      {r.notes.map((n) => <p key={n} className={s.warn} role="alert">{n}</p>)}
      {r.ads.length > 0 && <p className={s.good} role="status" style={{ whiteSpace: 'normal', fontSize: 15 }}>✓　{one ? after(one.aspName, 'のリンクです。読み取れました。') : `${r.ads.length} つのリンクを読み取れました。`}</p>}
      {one && !into && <>
        <Field label="商品の名前"><Text value={title} onChange={setName} maxLength={80} bad={!title.trim()} placeholder="例：粉引きの鉢 15cm" /></Field>
        <Field label="ひとこと（省略可）" help="使って分かったことを、短く。よくない所も書くと、信用してもらえます。"><Text area={3} value={note} onChange={setNote} maxLength={200} placeholder="例：3 年使って、週に 4 回は出しています。電子レンジには使えません。" /></Field>
        <Photo value={photo} onChange={setPhoto} label="写真（省略可）" help="自分で撮った写真を使います。お店のページの写真は、写して使えません。" />
        {item && <div><span className={s.lab}>こう出ます</span><Card item={item} /></div>}
      </>}
      {r.ads.length > 1 && !into && <><ul className={s.list}>{r.ads.map((a, i) => <li key={`${a.url}${i}`}><span><b>{a.name || a.aspName}</b><small>{a.aspName}</small></span></li>)}</ul><p className={s.note}>名前・ひとこと・写真は、足したあとに 1 つずつ直せます。</p></>}
      {!into && drafts.length > 0 && <Field label="入れる記事" help="その商品のことを書いている段落の下に入れます。あとから動かせます。"><select className={s.in} value={where} onChange={(e) => setWhere(e.target.value)}><option value="">まだ入れない（登録だけ）</option>{drafts.map((x) => <option key={x.id} value={x.id}>{x.title}{x.published ? '' : '（下書き）'}</option>)}</select></Field>}
      <div className={s.lock}><span aria-hidden="true">✓</span><div><b>「PR」の表示を付ける</b>法律の決まりなので、いつも付きます。</div></div>
    </Sheet>
  );
}
export { Care };
