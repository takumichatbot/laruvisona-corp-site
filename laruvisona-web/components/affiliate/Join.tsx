'use client';
/* 広告の会社に登録する。登録で聞かれることを、コピーできる形で先に出しておく。2026-12-28（オーナーが見た画像の形） */
import { useState } from 'react';
import Link from 'next/link';
import { ASPS, type AspId } from '@/lib/affiliate/asp';
import { introOf } from '@/lib/affiliate/starter';
import { Copy, Err, Field, Go, s, Sheet, Text, type Act, type View } from './kit';

export const JOINS = ASPS.filter((a) => a.join);
export function JoinSheet({ view, act, onClose, onDone }: { view: View; act: Act; onClose: () => void; onDone: (say: string) => void }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [all, setAll] = useState(false), [edit, setEdit] = useState(false);
  const said = view.aff.about || introOf(view.aff.theme, view.aff.reader), [about, setAbout] = useState(said);
  const joined = JOINS.filter((a) => view.aff.asp[a.id]).length, can = view.can.write;
  const mark = async (id: AspId, on: boolean) => { setBusy(id); setError(''); const r = await act('asp', { id, on }); setBusy(''); if (!r.ok) setError(r.error); };
  const next = async () => { if (joined >= 2 || !can) { onClose(); return; } setBusy('next'); const r = await act('asp', { next: true }); setBusy(''); if (r.ok) onDone('次は、もらったリンクを貼りましょう。'); else setError(r.error); };
  const keep = async () => { setBusy('about'); const r = await act('profile', { about }); setBusy(''); if (r.ok) setEdit(false); else setError(r.error); };
  return (
    <Sheet title="広告の会社に登録する" lead="登録は、どれも無料です。まず 2 つで十分です。" onClose={onClose}
      foot={<><p>{joined ? `${joined} つ、登録しました。` : '登録できたら、「登録できた」を押してください。'}</p><Go big busy={busy === 'next'} disabled={!joined} onClick={() => void next()}>{joined >= 2 ? `${joined} つ登録できた。次へ` : '1 つで、次へ進む'}</Go></>}>
      <Err text={error} />
      {!view.live && <p className={s.warn}>先に、独自ドメインで公開しておくと、登録がすすみやすくなります（サイトの URL を聞かれます）。</p>}
      <div><span className={s.lab}>登録のときに聞かれること</span>
        <div className={s.opts}><Copy label="サイトの名前" value={view.site.name} /><Copy label="サイトの URL" value={view.site.url} />
          {edit ? <div><Field label="サイトの紹介" help="どんな人が、何の話を書いているサイトか。"><Text area={4} value={about} onChange={setAbout} maxLength={300} /></Field><div className={s.acts} style={{ marginTop: 8 }}><Go kind={2} onClick={() => { setAbout(said); setEdit(false); }}>やめる</Go><Go busy={busy === 'about'} onClick={() => void keep()}>保存する</Go></div></div>
            : <><Copy label="サイトの紹介" value={said || '（まだありません。「紹介を直す」で書けます）'} />{can && <span><Go kind={3} onClick={() => setEdit(true)}>紹介を直す</Go></span>}</>}
        </div></div>
      <div><span className={s.lab}>登録する所</span>
        {JOINS.filter((a) => all || !a.join!.more || view.aff.asp[a.id]).map((a) => {
          const on = !!view.aff.asp[a.id];
          return <div key={a.id} className={s.asp}><div><b>{a.name}</b><small>{a.join!.sub}</small></div><div className={s.acts}>
            {on ? <><span className={`${s.tag} ${s.on}`} style={{ alignSelf: 'center' }}>✓ 登録ずみ</span>{can && <Go kind={3} busy={busy === a.id} onClick={() => void mark(a.id, false)}>取り消す</Go>}</>
              : <><a className={s.b2} href={a.join!.url} target="_blank" rel="noopener noreferrer">登録する</a>{can && <Go kind={3} busy={busy === a.id} onClick={() => void mark(a.id, true)}>登録できた</Go>}</>}
          </div></div>;
        })}
        {!all && JOINS.some((a) => a.join!.more && !view.aff.asp[a.id]) && <Go kind={3} onClick={() => setAll(true)}>ほかの会社も見る</Go>}
        {view.partner && <div className={s.asp}><div><b>LARU の紹介</b><small>このサイトを作っている LARU を紹介するときのリンク</small></div><div className={s.acts}><Link className={s.b2} href="/laruHP/partner">リンクを見る</Link></div></div>}
      </div>
      <p className={s.info}>パスワードや口座の番号は、広告の会社の画面だけに入れてください。LARU には入れません。</p>
      <p className={s.note}>登録したら、その会社の画面で、すすめたい商品をさがして「広告リンク」をもらいます。商品ごとに申し込みが要る会社もあります。登録は、18 歳からの会社が多くあります。楽天は、18 歳より下でも、保護者の同意があれば登録できます。</p>
    </Sheet>
  );
}
