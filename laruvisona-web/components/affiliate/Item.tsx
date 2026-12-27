'use client';
/* 商品 1 つを直す：名前・ひとこと・写真・お店（貼り直す・順番・足す）・使っている所。直すと、使っている所が全部替わる。2026-12-28 */
import { useState } from 'react';
import type { AdItem } from '@/lib/affiliate/data';
import { aspById } from '@/lib/affiliate/asp';
import { Photo } from './Photo';
import { Card, useRead } from './Paste';
import { after, Care, day, Err, Field, Go, s, Sheet, Text, usedText, type Act, type View } from './kit';

type Shop = AdItem['shops'][number];
function ShopBox({ act, item, i, shop, only, label, onLabel, onDone, onError }: { act: Act; item: AdItem; i: number; shop: Shop; only: boolean; label: string; onLabel: (v: string) => void; onDone: (say: string) => void; onError: (e: string) => void }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false), r = useRead(act, text);
  const run = async (body: Record<string, unknown>, say: string) => { setBusy(true); const a = await act('item', { id: item.id, ...body }); setBusy(false); if (a.ok) { setOpen(false); setText(''); onDone(say); } else onError(a.error); };
  return (
    <div className={s.shop}>
      <header><b>{aspById(shop.asp).name}{i === 0 && !only ? <span className={s.tag} style={{ marginLeft: 8 }}>いちばん上</span> : null}</b>
        <span className={s.acts} style={{ gap: 2 }}>
          {i > 0 && <Go kind={3} busy={busy} onClick={() => void run({ first: i }, 'いちばん上にしました。')}>いちばん上にする</Go>}
          <Go kind={3} onClick={() => setOpen((x) => !x)}>リンクを貼り直す</Go>
          {!only && <Go kind={3} busy={busy} onClick={() => void run({ drop: i }, 'お店を外しました。')}>外す</Go>}
        </span></header>
      {open ? <>
        <Field label="新しいリンク"><Text area={3} value={text} onChange={setText} autoFocus spellCheck={false} placeholder="広告の会社でもらったリンクを貼る" /></Field>
        <Err text={r.error} />{r.notes.map((n) => <p key={n} className={s.warn}>{n}</p>)}
        {r.ads[0] && <p className={s.good} role="status">✓　{after(r.ads[0].aspName, 'のリンクです。')}</p>}
        <Go busy={busy} disabled={!r.ads.length || r.waiting} onClick={() => void run({ at: i, text }, 'リンクを替えました。使っている所も、全部替わりました。')}>このリンクに替える</Go>
      </> : shop.keep
        ? <p className={s.note}>ボタンの文字：{shop.label}<br />この会社の決まりで、もらった文字のまま使います。</p>
        : <Field label="ボタンの文字"><Text value={label} onChange={onLabel} maxLength={60} /></Field>}
    </div>
  );
}
export function ItemSheet({ view, act, item, onClose, onDone, onAddShop, onOpenPost, swap }: { view: View; act: Act; item: AdItem; swap?: boolean; onClose: () => void; onDone: (say: string, keep?: boolean) => void; onAddShop: () => void; onOpenPost: (id: string) => void }) {
  const [name, setName] = useState(item.name), [note, setNote] = useState(item.note), [photo, setPhoto] = useState(item.photo), [labels, setLabels] = useState(item.shops.map((x) => x.label));
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [gone, setGone] = useState(false), [where, setWhere] = useState(''), [care, setCare] = useState<Array<{ found: string; say: string }>>([]);
  const u = view.used[item.id], dirty = name !== item.name || note !== item.note || photo !== item.photo || labels.some((x, i) => x !== (item.shops[i]?.label ?? x));
  const posts = view.posts.filter((p) => !u?.posts.includes(p.id) && (view.can.admin || !p.published)), readonly = !view.can.write;
  async function save() {
    setBusy('save'); setError('');
    const r = await act<{ item: AdItem | null; care: Array<{ found: string; say: string }> }>('item', { id: item.id, name, note, photo, labels });
    setBusy('');
    if (!r.ok) { setError(r.error); return; }
    // 保存した形（空白などをそろえたもの）に合わせる。気をつける言葉があれば、開いたまま知らせる
    const it = r.data.item; if (it) { setName(it.name); setNote(it.note); setPhoto(it.photo); setLabels(it.shops.map((x) => x.label)); }
    setCare(r.data.care ?? []);
    onDone('保存しました。使っている所も、全部替わりました。', !!r.data.care?.length);
  }
  const run = async (key: string, op: string, body: Record<string, unknown>, say: string, keep = true) => { setBusy(key); setError(''); const r = await act(op, body); setBusy(''); if (r.ok) onDone(say, keep); else setError(r.error); };
  return (
    <Sheet title={item.name} lead={usedText(u)} dirty={dirty} onClose={onClose} foot={readonly ? null : <>
      {gone ? <><p>使っている所からも、全部消えます。</p><Go kind={2} onClick={() => setGone(false)}>やめる</Go><Go busy={busy === 'drop'} onClick={() => void run('drop', 'item_drop', { id: item.id }, `「${item.name}」を消しました。`, false)}>消す</Go></>
        : <><p><button type="button" className={`${s.b3} ${s.bad}`} onClick={() => setGone(true)}>この商品を消す</button></p><Go busy={busy === 'save'} disabled={!dirty || !name.trim()} big onClick={() => void save()}>保存する</Go></>}</>}>
      {item.check?.state === 'gone' && <p className={s.warn} role="alert">お店のページが、見つかりませんでした（{day(item.check.at)}に確かめました）。別の商品のリンクに貼り直すか、この商品を消してください。</p>}
      {swap && item.check?.state !== 'gone' && <p className={s.info}>下の「リンクを貼り直す」で、別のリンクに替えられます。</p>}
      <Err text={error} /><Care list={care} />
      <Field label="商品の名前"><Text value={name} onChange={setName} maxLength={80} readOnly={readonly} bad={!name.trim()} /></Field>
      <Field label="ひとこと"><Text area={3} value={note} onChange={setNote} maxLength={200} readOnly={readonly} placeholder="使って分かったことを、短く" /></Field>
      {!readonly && <Photo value={photo} onChange={setPhoto} label="写真" />}
      <div><span className={s.lab}>お店</span><div className={s.shops}>
        {item.shops.map((shop, i) => <ShopBox key={`${shop.url}${i}`} act={act} item={item} i={i} shop={shop} only={item.shops.length === 1} label={labels[i] ?? shop.label} onLabel={(v) => setLabels((l) => item.shops.map((x, n) => (n === i ? v : l[n] ?? x.label)))} onDone={(t) => { setLabels([]); onDone(t, true); }} onError={setError} />)}
        {!readonly && item.shops.length < 4 && <button type="button" className={s.b2} onClick={onAddShop}>＋　別のお店も足す</button>}
      </div></div>
      <div><span className={s.lab}>こう出ます</span><Card item={{ name: name || '商品の名前', note, photo, shops: item.shops.map((x, i) => ({ ...x, label: x.keep ? x.label : labels[i] || x.label })) }} /></div>
      <div><span className={s.lab}>使っている所</span>
        {u?.posts.length || u?.tables.length || u?.pages ? <ul className={s.list}>
          {u.posts.map((id) => { const p = view.posts.find((x) => x.id === id); return p ? <li key={id}><span><b>{p.title}</b><small>{p.published ? '公開中' : '下書き'}</small></span><span className={s.acts} style={{ gap: 2 }}><Go kind={3} onClick={() => onOpenPost(id)}>開く</Go>{(view.can.admin || !p.published) && view.can.write && <Go kind={3} busy={busy === id} onClick={() => void run(id, 'place', { post: id, id: item.id, kind: p.marks.some((m) => m.kind === 'card' && m.id === item.id) ? 'card' : 'ad', do: 'remove' }, '記事から外しました。')}>外す</Go>}</span></li> : null; })}
          {u.tables.map((id) => <li key={id}><span><b>{view.aff.tables.find((t) => t.id === id)?.title || '比べる表'}</b><small>比べる表</small></span></li>)}
          {u.pages > 0 && <li><span><b>サイトのページ</b><small>{u.pages} つの節に出しています</small></span></li>}
        </ul> : <p className={s.note}>まだ、どこにも入れていません。</p>}
        {!readonly && posts.length > 0 && <div className={s.tools} style={{ marginTop: 12 }}><select className={s.in} style={{ flex: '1 1 220px' }} aria-label="入れる記事" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">入れる記事を選ぶ</option>{posts.map((p) => <option key={p.id} value={p.id}>{p.title}{p.published ? '' : '（下書き）'}</option>)}</select><Go kind={2} disabled={!where} busy={busy === 'place'} onClick={() => void run('place', 'place', { post: where, id: item.id, kind: 'card' }, '記事に入れました。').then(() => setWhere(''))}>記事に入れる</Go></div>}
      </div>
      {!readonly && <p><Go kind={2} busy={busy === 'check'} onClick={() => void run('check', 'check', { id: item.id }, 'お店のページを確かめました。')}>お店のページが、まだあるか確かめる</Go></p>}
    </Sheet>
  );
}
