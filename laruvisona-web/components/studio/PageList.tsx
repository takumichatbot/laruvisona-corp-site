'use client';
import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Settings2, Trash2 } from 'lucide-react';
import type { Page } from '@/types/laruHP';
import { cleanIncomingText } from '@/lib/safe-markup';
import { pagePaths } from '@/lib/page-switch';
import { addPage, editPage, movePage, PageError, PAGE_NAME_MAX, PAGES_MAX, removePage, suggestPath } from '@/lib/site-pages';
import './page-list.css';

/**
 * 制作スタジオの「ページ」：開くページを選ぶ・足す・名前と URL を直す・並べ替える・消す。2026-12-28
 * 前は、ページを足すと「これまでの編集画面」へ移るしかなく、2 ページめからの節を、この画面で直せなかった。
 * 決まり（20 枚まで・URL に使える文字）は lib/site-pages.ts。アプリの「ページとデザイン」と同じ
 */
type Form = { id: string | null; name: string; path: string; /** URL を自分で直した（名前に合わせて替えない） */ own: boolean };

export default function PageList({ pages, currentId, base, published, onOpen, onChange, onNote }: {
  pages: Page[];
  currentId: string;
  /** 公開の URL（まだなら ''） */
  base: string;
  published: boolean;
  onOpen: (id: string) => void;
  /** open：直したあとに開くページ */
  onChange: (next: Page[], open?: string) => void;
  onNote: (text: string) => void;
}) {
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<{ field: string; message: string } | null>(null);
  const paths = pagePaths(pages);
  const nameOf = (p: Page) => p.name?.trim() || '（名前なし）';
  const at = form?.id ? pages.findIndex((p) => p.id === form.id) : -1;
  const target = at >= 0 ? pages[at] : null;
  const close = () => { setForm(null); setError(null); };
  const settings = (p: Page, i: number) => {
    if (form?.id === p.id) { close(); return; }
    setError(null); setForm({ id: p.id, name: p.name ?? '', path: paths[i].slice(1), own: true });
  };
  const run = (work: () => void) => {
    try { work(); } catch (e) { if (!(e instanceof PageError)) throw e; setError({ field: e.field, message: e.message }); }
  };
  const submit = () => run(() => {
    if (!form) return;
    if (form.id === null) {
      const id = `page-${crypto.randomUUID().slice(0, 8)}`;
      onChange(addPage(pages, { name: form.name, path: form.path, id, blockId: `b-${crypto.randomUUID()}` }), id);
      onNote(`「${form.name.trim()}」のページを足しました。中身は、下の「節を足す」から。`);
    } else {
      onChange(editPage(pages, form.id, { name: form.name, path: form.path }));
      onNote('ページの名前と URL を直しました。保存すると残ります。');
    }
    close();
  });
  const move = (dir: -1 | 1) => { if (form?.id) onChange(movePage(pages, form.id, dir)); };
  const remove = () => run(() => {
    if (!target || !confirm(`「${nameOf(target)}」のページを消しますか？\nこのページの節も消えます。「取り消す」で戻せます。`)) return;
    onChange(removePage(pages, target.id), target.id === currentId ? pages[at - 1].id : undefined);
    onNote(`「${nameOf(target)}」のページを消しました。「取り消す」で戻せます。`);
    close();
  });
  const site = base.replace(/^https?:\/\//, '').replace(/\/$/, '') || 'サイトの URL';

  return (
    <section className="pl" aria-label="ページ">
      <div className="pl-head"><span>ページ</span><span>{pages.length} 枚</span></div>
      <ul className="pl-list">
        {pages.map((p, i) => (
          <li key={p.id} data-current={p.id === currentId || undefined}>
            <button type="button" className="pl-open" aria-current={p.id === currentId ? 'page' : undefined} onClick={() => { close(); onOpen(p.id); }}>
              <strong>{nameOf(p)}</strong><small>{i === 0 ? '最初に開くページ' : paths[i]}</small>
            </button>
            <button type="button" className="pl-set" aria-label={`「${nameOf(p)}」の名前・URL・並び順`} aria-expanded={form?.id === p.id} onClick={() => settings(p, i)}><Settings2 size={16} aria-hidden="true" /></button>
          </li>
        ))}
      </ul>
      {form ? (
        <form className="pl-form" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <b>{form.id === null ? 'ページを足す' : `「${target ? nameOf(target) : ''}」の設定`}</b>
          <label>ページの名前
            <input value={form.name} maxLength={PAGE_NAME_MAX} placeholder="例：メニュー" autoFocus aria-invalid={error?.field === 'name' || undefined}
              onChange={(e) => { const name = cleanIncomingText(e.target.value, PAGE_NAME_MAX); setForm({ ...form, name, ...(form.own ? {} : { path: name.trim() ? suggestPath(name, pages) : '' }) }); }} />
          </label>
          {at !== 0 && <label>ページの URL
            <span className="pl-url"><i>/</i><input value={form.path} maxLength={41} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="menu" aria-invalid={error?.field === 'path' || undefined} onChange={(e) => setForm({ ...form, path: e.target.value.replace(/^\/+/, ''), own: true })} /></span>
            <small>{site}/{form.path || 'menu'} で開けます。{form.id !== null && published ? '変えて公開し直すと、前の URL では開けなくなります。' : ''}</small>
          </label>}
          {error && <p className="pl-error" role="alert">{error.message}</p>}
          <div className="pl-actions"><button type="submit" className="pl-do" disabled={!form.name.trim()}>{form.id === null ? '足す' : '直す'}</button><button type="button" onClick={close}>やめる</button></div>
          {target && pages.length > 1 && (
            <div className="pl-more">
              <button type="button" disabled={at === 0} onClick={() => move(-1)}><ArrowUp size={14} aria-hidden="true" />前へ</button>
              <button type="button" disabled={at === pages.length - 1} onClick={() => move(1)}><ArrowDown size={14} aria-hidden="true" />後ろへ</button>
              {at > 0 && <button type="button" className="pl-delete" onClick={remove}><Trash2 size={14} aria-hidden="true" />このページを消す</button>}
            </div>
          )}
        </form>
      ) : pages.length < PAGES_MAX && (
        <button type="button" className="pl-add" onClick={() => { setError(null); setForm({ id: null, name: '', path: '', own: false }); }}><Plus size={15} aria-hidden="true" />ページを足す</button>
      )}
    </section>
  );
}
