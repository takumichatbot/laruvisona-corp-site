'use client';
/* アフィリエイトの画面の、共通の部品と、読み書きの口。2026-12-28 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AffView } from '@/lib/affiliate/service';
import type { AdItem } from '@/lib/affiliate/data';
import { aspById } from '@/lib/affiliate/asp';
import { AFF_CSS } from '@/lib/affiliate/render';
import s from './aff.module.css';

/** partner：LARU の紹介（/laruHP/partner）を使える人か */
export type View = AffView & { can: { write: boolean; admin: boolean }; partner?: boolean };
export type Answer<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string; field?: string; status: number };
export type Act = <T = Record<string, unknown>>(op: string, body?: Record<string, unknown>) => Promise<Answer<T>>;
const OFFLINE = '通信できませんでした。つながる所で、もう一度お試しください。';
export async function send<T = Record<string, unknown>>(path: string, body?: unknown, method = 'POST'): Promise<Answer<T>> {
  try {
    const res = await fetch(path, body === undefined ? { cache: 'no-store' } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (res.ok) return { ok: true, data: data as T };
    return { ok: false, status: res.status, error: typeof data.error === 'string' ? data.error : res.status === 401 ? 'ログインし直してください。' : 'できませんでした。時間をおいて、もう一度お試しください。', ...(typeof data.field === 'string' ? { field: data.field } : typeof data.key === 'string' ? { field: data.key } : {}) };
  } catch { return { ok: false, status: 0, error: OFFLINE }; }
}
/** サイト 1 つ分の様子と、直す口 */
export function useAffiliate(siteId: string) {
  const [state, setState] = useState<{ id: string; view: View | null; error: string }>({ id: '', view: null, error: '' });
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (!siteId) return null;
    const mine = ++turn.current, r = await send<View>(`/api/sites/${siteId}/affiliate`);
    if (mine !== turn.current) return null;
    setState((o) => (r.ok ? { id: siteId, view: r.data, error: '' } : { id: siteId, view: o.id === siteId ? o.view : null, error: r.error }));
    return r.ok ? r.data : null;
  }, [siteId]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  const act: Act = useCallback(async (op, body = {}) => {
    const r = await send(`/api/sites/${siteId}/affiliate`, { op, ...body });
    if (r.ok && op !== 'read') await load();
    return r as never;
  }, [siteId, load]);
  return { view: state.id === siteId ? state.view : null, error: state.id === siteId ? state.error : '', load, act };
}

/** 横から出る面。書きかけのまま閉じるときだけ、1 回たずねる */
export function Sheet({ title, lead, wide, tight, dirty, onClose, foot, children }: { title: string; lead?: string; wide?: boolean; /** スマホで、中身の場所を広く取る（説明の行を出さず、下のボタンを横にならべる） */ tight?: boolean; dirty?: boolean; onClose: () => void; foot?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const d = ref.current, back = document.activeElement as HTMLElement | null;
    if (d && !d.open) d.showModal();
    const page = document.documentElement, before = page.style.overflow;
    page.style.overflow = 'hidden';
    return () => { page.style.overflow = before; back?.focus?.({ preventScroll: true }); };
  }, []);
  const leave = () => { if (dirty && !asking) setAsking(true); else onClose(); };
  return (
    <dialog ref={ref} className={`${s.sheet}${wide ? ` ${s.wide}` : ''}${tight ? ` ${s.tight}` : ''}`} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); leave(); }} onMouseDown={(e) => { if (e.target === ref.current && e.clientX < ref.current!.getBoundingClientRect().left) leave(); }}>
      <header className={s.shead}><div><h2 id={id}>{title}</h2>{lead && <p>{lead}</p>}</div><button type="button" className={s.x} aria-label="閉じる" onClick={leave}>×</button></header>
      <div className={s.sbody}>{children}</div>
      {asking
        ? <footer className={s.sfoot} role="alert"><p>まだ保存していません。閉じると、いま書いたものは消えます。</p><button type="button" className={s.b2} onClick={onClose}>保存しないで閉じる</button><button type="button" className={s.b1} onClick={() => setAsking(false)}>続ける</button></footer>
        : foot ? <footer className={s.sfoot}>{foot}</footer> : null}
    </dialog>
  );
}
export function Go({ busy, children, disabled, onClick, kind = 1, big }: { busy?: boolean; children: ReactNode; disabled?: boolean; onClick: () => void; kind?: 1 | 2 | 3; big?: boolean }) {
  return <button type="button" className={`${[s.b1, s.b2, s.b3][kind - 1]}${big ? ` ${s.big}` : ''}`} disabled={busy || disabled} aria-busy={busy || undefined} onClick={onClick}>{busy && <span className={s.busy} aria-hidden="true" />}{children}</button>;
}
export function Field({ label, help, error, children }: { label: string; help?: ReactNode; error?: string; children: ReactNode }) {
  return <label className={s.field}><span>{label}</span>{children}{error ? <small role="alert" style={{ color: '#b42318' }}>{error}</small> : help ? <small>{help}</small> : null}</label>;
}
export function Text({ value, onChange, area, bad, ...rest }: { value: string; onChange: (v: string) => void; area?: number; bad?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement> & React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const p = { ...rest, className: s.in, value, 'aria-invalid': bad || undefined };
  return area ? <textarea {...p} rows={area} onChange={(e) => onChange(e.target.value)} /> : <input {...p} onChange={(e) => onChange(e.target.value)} />;
}
export function Copy({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setDone(true); window.setTimeout(() => setDone(false), 2400); } catch { window.getSelection()?.selectAllChildren(document.getElementById(`cp-${label}`)!); }
  };
  return <div className={s.copy}><div><span>{label}</span><b id={`cp-${label}`}>{value}</b></div><button type="button" className={s.b2} onClick={() => void copy()} aria-label={`${label}をコピー`}>{done ? 'コピーしました' : 'コピー'}</button></div>;
}
/** 下に出る、短い知らせ。開いている面（dialog）よりも、手前に出す */
export function Say({ text, high }: { text: string; high?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { const p = ref.current; if (!p || !text) return; try { p.hidePopover?.(); } catch { /* まだ出ていない */ } try { p.showPopover?.(); } catch { /* 使えないブラウザでは、そのまま下に出る */ } }, [text]);
  return text ? <p ref={ref} popover="manual" className={`${s.say}${high ? ` ${s.high}` : ''}`} role="status">{text}</p> : null;
}
/** 会社の名前のあとに続ける（英数字で終わる名前のあとだけ、すきまを入れる） */
export const after = (name: string, rest: string) => `${name}${/[A-Za-z0-9.]$/.test(name) ? ' ' : ''}${rest}`;
export const Err = ({ text }: { text?: string }) => (text ? <p className={s.err} role="alert">{text}</p> : null);
export const Wait = ({ children }: { children: ReactNode }) => <div className={s.wait} role="status"><span className={s.busy} aria-hidden="true" /><div>{children}</div></div>;
/** 商品カードの見た目（公開ページと同じ） */
export const CardStyle = () => <style href="laru-aff" precedence="medium">{AFF_CSS}</style>;

export const num = (n: number) => n.toLocaleString('ja-JP');
export const day = (iso: string | null | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric' }) : '');
export const shopNames = (it: AdItem) => [...new Set(it.shops.map((x) => aspById(x.asp).name))].join('・');
export function usedText(u: AffView['used'][string] | undefined): string {
  const t = [u?.posts.length ? `記事 ${u.posts.length} 本` : '', u?.tables.length ? `比べる表 ${u.tables.length} つ` : '', u?.pages ? `ページ ${u.pages} つ` : ''].filter(Boolean);
  return t.join('・') || 'まだ使っていません';
}
/** 気をつける言葉（止めはしない。直すとよい理由を出す） */
export const Care = ({ list }: { list: Array<{ found: string; say: string }> }) => (list.length ? <div className={s.warn} role="status"><div>{list.map((c) => <p key={c.found} style={{ margin: 0 }}><b>「{c.found}」</b>　{c.say}</p>)}</div></div> : null);
export { s };
