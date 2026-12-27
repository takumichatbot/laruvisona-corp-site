'use client';
/* 比べる表を作る・直す。1 列めの商品は、登録したものから選ぶと、名前が広告のリンクになる。2026-12-28 */
import { useState } from 'react';
import type { AdTable } from '@/lib/affiliate/data';
import { tableHtml } from '@/lib/affiliate/render';
import { CardStyle, Err, Field, Go, s, Sheet, Text, type Act, type View } from './kit';

type Row = { item: string; name: string; cells: string[] };
const MAX_COLS = 4, MAX_ROWS = 10;
export function TableSheet({ view, act, table, onClose, onDone }: { view: View; act: Act; table: AdTable | null; onClose: () => void; onDone: (say: string) => void }) {
  const [title, setTitle] = useState(table?.title ?? ''), [cols, setCols] = useState<string[]>(table?.cols ?? ['大きさ', 'よかった所', '困った所']);
  const [rows, setRows] = useState<Row[]>(table?.rows.map((r) => ({ ...r, cells: [...r.cells] })) ?? view.aff.items.slice(0, 2).map((x) => ({ item: x.id, name: '', cells: [] })).concat(Array.from({ length: Math.max(0, 2 - view.aff.items.length) }, () => ({ item: '', name: '', cells: [] }))));
  const [where, setWhere] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [touched, setTouched] = useState(false), [gone, setGone] = useState(false);
  const touch = <T,>(f: (v: T) => void) => (v: T) => { setTouched(true); f(v); };
  const row = (i: number, p: Partial<Row>) => touch(setRows)(rows.map((r, n) => (n === i ? { ...r, ...p } : r)));
  const cell = (r: Row, c: number, v: string) => cols.map((_, n) => (n === c ? v : r.cells[n] ?? ''));
  const posts = view.posts.filter((p) => view.can.admin || !p.published), used = table ? view.usedTables[table.id] : undefined;
  const shape: AdTable = { id: table?.id ?? 'preview0', at: '', title, cols: cols.map((c) => c || '　'), rows: rows.filter((r) => r.item || r.name).map((r) => ({ ...r, cells: cols.map((_, i) => r.cells[i] ?? '') })) };
  async function save() {
    setBusy('save'); setError('');
    const r = await act<{ id: string }>('table', { ...(table ? { id: table.id } : {}), title, cols, rows: rows.map((x) => ({ ...x, cells: cols.map((_, i) => x.cells[i] ?? '') })) });
    if (r.ok && where) { const p = await act('place', { post: where, id: r.data.id, kind: 'table' }); setBusy(''); if (!p.ok) { setError(p.error); return; } onDone('保存して、記事に入れました。'); return; }
    setBusy('');
    if (r.ok) onDone(table ? '保存しました。使っている所も、全部替わりました。' : '保存しました。'); else setError(r.error);
  }
  return (
    <Sheet wide title={table ? '比べる表を直す' : '比べる表を作る'} lead="使った物を、同じ見方で比べます。書けない所は、空のままで大丈夫です。" dirty={touched} onClose={onClose} foot={
      gone ? <><p>使っている記事からも消えます。</p><Go kind={2} onClick={() => setGone(false)}>やめる</Go><Go busy={busy === 'drop'} onClick={() => { setBusy('drop'); void act('table_drop', { id: table!.id }).then((r) => { setBusy(''); if (r.ok) onDone('表を消しました。'); else setError(r.error); }); }}>消す</Go></>
        : <>{table ? <p><button type="button" className={`${s.b3} ${s.bad}`} onClick={() => setGone(true)}>この表を消す</button></p> : <p />}<Go big busy={busy === 'save'} onClick={() => void save()}>保存する</Go></>}>
      <Err text={error} />
      <Field label="表の題（省略可）"><Text value={title} onChange={touch(setTitle)} maxLength={80} placeholder="例：一人分の鉢、2 つを比べた" /></Field>
      <div className={s.scroll}><table className={s.grid}>
        <thead><tr><th scope="col"><span className={s.lab}>比べる物</span></th>{cols.map((c, i) => <th scope="col" key={i}><Text value={c} aria-label={`比べること ${i + 1}`} maxLength={40} placeholder="例：大きさ" onChange={(v) => touch(setCols)(cols.map((x, n) => (n === i ? v : x)))} />{cols.length > 1 && <Go kind={3} onClick={() => { setTouched(true); setCols(cols.filter((_, n) => n !== i)); setRows(rows.map((r) => ({ ...r, cells: cols.map((_, n) => r.cells[n] ?? '').filter((_, n) => n !== i) }))); }}>この列を消す</Go>}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><td>
          <select className={s.in} aria-label={`比べる物 ${i + 1}`} value={r.item} onChange={(e) => row(i, { item: e.target.value })}><option value="">自分で書く（リンクなし）</option>{view.aff.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <Text value={r.name} aria-label={`表に出す名前 ${i + 1}`} maxLength={80} style={{ marginTop: 6 }} placeholder={r.item ? '表での短い名前（省略可）' : '例：前に使っていた鉢'} onChange={(v) => row(i, { name: v })} />
          {rows.length > 2 && <Go kind={3} onClick={() => touch(setRows)(rows.filter((_, n) => n !== i))}>この行を消す</Go>}
        </td>{cols.map((c, n) => <td key={n}><Text area={2} style={{ minHeight: 98 }} value={r.cells[n] ?? ''} aria-label={`${c || `比べること ${n + 1}`}（${i + 1} 行め）`} maxLength={120} onChange={(v) => row(i, { cells: cell(r, n, v) })} /></td>)}</tr>)}</tbody>
      </table></div>
      <div className={s.acts}>{rows.length < MAX_ROWS && <Go kind={2} onClick={() => touch(setRows)([...rows, { item: '', name: '', cells: [] }])}>＋　行を足す</Go>}{cols.length < MAX_COLS && <Go kind={2} onClick={() => touch(setCols)([...cols, ''])}>＋　比べることを足す</Go>}</div>
      {shape.rows.length > 0 && <div><span className={s.lab}>こう出ます</span><CardStyle /><div className={s.preview} dangerouslySetInnerHTML={{ __html: tableHtml(shape, view.aff, { preview: true }) }} /></div>}
      {posts.length > 0 && <Field label="記事に入れる" help={used?.posts.length ? `いまは、記事 ${used.posts.length} 本で使っています。` : undefined}><select className={s.in} value={where} onChange={(e) => touch(setWhere)(e.target.value)}><option value="">{table ? 'そのまま' : 'まだ入れない（保存だけ）'}</option>{posts.filter((p) => !used?.posts.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.title}{p.published ? '' : '（下書き）'}</option>)}</select></Field>}
    </Sheet>
  );
}
