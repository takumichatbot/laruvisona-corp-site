'use client';
/*
  記事を書く画面（Web）。段落・見出し・写真・商品カードを、公開ページに近い形のまま書く。2026-12-28
  ・「##」や「**」は見せない（まとまりは lib/post-blocks.ts・文の中の太字とリンクは lib/post-inline.ts。公開ページと同じ Markdown で保存する）
  ・もらった広告のコードを本文に貼ると、その場で商品カードになる
  ・書きかけは、この端末に残す（閉じても、続きから書ける）
*/
/* 記事の写真は、選んだ URL のまま確かめる */
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { slotText } from '@/lib/affiliate/auto';
import type { AdTable } from '@/lib/affiliate/data';
import { cardHtml, tableHtml } from '@/lib/affiliate/render';
import { careWords } from '@/lib/affiliate/care';
import { htmlToMarkdown, looksHtml } from '@/lib/affiliate/html-md';
import { plainExcerpt } from '@/lib/markdown';
import { photoFor } from '@/lib/photo-sizes';
import { blockId, fromBlocks, isText, joinBack, moveBlock, postChars, splitAt, toBlocks, turnInto, type PostBlock, type TextBlock } from '@/lib/post-blocks';
import { select, selected } from '@/lib/post-dom';
import { insertRuns, insertText, lengthOf, linkAt, parseInline, plainOf, printInline, setLink, toggleBold } from '@/lib/post-inline';
import { ItemSheet } from './Item';
import { Photo } from './Photo';
import { PasteSheet } from './Paste';
import { Rich, type Range } from './Rich';
import { TableSheet } from './Table';
import { Care, CardStyle, Copy, Err, Field, Go, num, s, Say, send, Sheet, Text, useAffiliate, Wait } from './kit';
import e from './editor.module.css';

export type SavedPost = { id: string; title: string; content: string | null; category: string | null; image_url: string | null; published: boolean | null; published_at: string | null; /** 公開する時刻を決めてある下書き（自動で投稿・記事の予定） */ scheduled_at?: string | null };
type Meta = { title: string; category: string; image: string; date: string };
type Kept = { at: number; meta: Meta; content: string };
const today = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const keepKey = (site: string, post: string | null) => `laru-post:${site}:${post ?? 'new'}`;
const readKept = (k: string): Kept | null => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null') as Kept | null; return v && typeof v.content === 'string' && v.meta ? v : null; } catch { return null; } };
const writeKept = (k: string, v: Kept | null) => { try { if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); } catch { /* 置けない端末では、残さない */ } };
const KINDS: Array<{ k: TextBlock['k']; lv?: 1 | 2 | 3; label: string }> = [{ k: 'p', label: '文' }, { k: 'h', lv: 2, label: '見出し' }, { k: 'h', lv: 3, label: '小さい見出し' }, { k: 'ul', label: '箇条書き' }, { k: 'ol', label: '番号の付いた箇条書き' }, { k: 'quote', label: '引用' }];
const HOLD: Record<TextBlock['k'], string> = { p: 'ここに書く', h: '見出し', ul: '1 行に 1 つずつ', ol: '1 行に 1 つずつ', quote: '引用する文' };

const Dots = () => <svg viewBox="0 0 12 18" width="12" height="18" aria-hidden="true" fill="currentColor">{[3, 9, 15].map((y) => <g key={y}><circle cx="3" cy={y} r="1.6" /><circle cx="9" cy={y} r="1.6" /></g>)}</svg>;
const labelOf = (b: TextBlock) => KINDS.find((x) => x.k === b.k && (b.k !== 'h' || (x.lv ?? 2) === (b.lv === 3 ? 3 : 2)))?.label ?? '文';

export default function PostEditor({ siteId, postId, categories = [], start, onClose, onSaved }: { siteId: string; postId: string | null; categories?: string[]; /** 新しく書くときの、題など */ start?: Partial<Meta>; onClose: () => void; onSaved: (p: SavedPost, say: string) => void }) {
  const { view, act } = useAffiliate(siteId);
  const [post, setPost] = useState<SavedPost | null>(null), [ready, setReady] = useState(!postId), [failed, setFailed] = useState('');
  const [meta, setMeta] = useState<Meta>({ title: start?.title ?? '', category: start?.category ?? 'ブログ', image: start?.image ?? '', date: today() });
  const [blocks, setBlocks] = useState<PostBlock[]>(() => [{ id: blockId(), k: 'p', text: '' }]);
  const [saved, setSaved] = useState('');            // 保存してある形（書きかえたかどうかを見る）
  const [now, setNow] = useState(''), [menu, setMenu] = useState(''), [plus, setPlus] = useState(''), [pop, setPop] = useState<'' | 'photo' | 'card' | 'table' | 'paste' | 'set' | 'publish' | 'link'>(''), [fix, setFix] = useState<{ k: 'card' | 'table' | 'shop'; ref: string } | null>(null);
  const [at, setAt] = useState(''), [undo, setUndo] = useState<PostBlock[] | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [old, setOld] = useState<Kept | null>(null), [find, setFind] = useState(''), [url, setUrl] = useState(''), [asking, setAsking] = useState(false), [tip, setTip] = useState('');
  const dlg = useRef<HTMLDialogElement>(null), boxes = useRef(new Map<string, HTMLElement>()), focus = useRef<{ id: string; at: number; to?: number } | null>(null), picked = useRef<{ id: string; from: number; to: number } | null>(null);
  const content = useMemo(() => fromBlocks(blocks), [blocks]), shape = JSON.stringify([meta, content]), dirty = ready && saved !== '' && shape !== saved, key = keepKey(siteId, post?.id ?? postId);
  const put = useCallback((p: SavedPost) => {
    const m: Meta = { title: p.title, category: p.category ?? 'ブログ', image: p.image_url ?? '', date: (p.published_at ?? '').slice(0, 10) || today() }, list = toBlocks(p.content);
    setPost(p); setMeta(m); setBlocks(list.length ? list : [{ id: blockId(), k: 'p', text: '' }]); setSaved(JSON.stringify([m, fromBlocks(list)]));
    return { m, c: fromBlocks(list) };
  }, []);
  useEffect(() => { const d = dlg.current, page = document.documentElement, before = page.style.overflow; if (d && !d.open) d.showModal(); page.style.overflow = 'hidden'; return () => { page.style.overflow = before; }; }, []);
  useEffect(() => {
    let live = true;
    queueMicrotask(() => void (async () => {
      const k = readKept(keepKey(siteId, postId));
      if (!postId) { if (!live) return; setSaved((x) => x || JSON.stringify([{ title: start?.title ?? '', category: start?.category ?? 'ブログ', image: start?.image ?? '', date: today() }, ''])); if (k && (k.content || k.meta.title)) setOld(k); return; }
      const r = await send<{ post: SavedPost }>(`/api/posts/${postId}`);
      if (!live) return;
      if (!r.ok) { setFailed(r.error); return; }
      const { m, c } = put(r.data.post); setReady(true);
      if (k && (k.content !== c || JSON.stringify(k.meta) !== JSON.stringify(m))) setOld(k); else writeKept(keepKey(siteId, postId), null);
    })());
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときに 1 回だけ
  }, [siteId, postId]);
  useEffect(() => { if (!dirty || old) return; const t = window.setTimeout(() => writeKept(key, { at: Date.now(), meta, content }), 700); return () => window.clearTimeout(t); }, [dirty, old, key, meta, content]);
  useEffect(() => { if (!dirty) return; const stop = (ev: BeforeUnloadEvent) => ev.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop); }, [dirty]);
  useLayoutEffect(() => { const f = focus.current; if (!f) return; const t = boxes.current.get(f.id); if (!t) return; focus.current = null; const b = blocks.find((x) => x.id === f.id), end = isText(b) ? lengthOf(parseInline(b.text)) : 0, n = f.at < 0 ? end : Math.min(f.at, end); select(t, n, Math.min(f.to ?? n, end)); });

  const admin = view?.can.admin !== false, live = post?.published === true, readonly = view?.can.write === false || (live && !admin);
  const set = (id: string, p: Partial<PostBlock>) => setBlocks((l) => l.map((b) => (b.id === id ? { ...b, ...p } as PostBlock : b)));
  const addAfter = (id: string, list: PostBlock[], jump = true) => { setBlocks((l) => { const i = l.findIndex((b) => b.id === id), cur = l[i], bare = isText(cur) && cur.k === 'p' && !cur.text.trim(), head = l.slice(0, bare ? i : i + 1), tail = l.slice(i + 1), last = list[list.length - 1]; const end: PostBlock[] = !isText(last) && !isText(tail[0]) ? [{ id: blockId(), k: 'p', text: '' }] : []; if (jump) { const to = end[0] ?? (isText(last) ? last : tail[0]); if (to) focus.current = { id: to.id, at: isText(last) ? -1 : 0 }; } return [...head, ...list, ...end, ...tail]; }); setPlus(''); setPop(''); };
  const drop = (id: string) => { setUndo(blocks); setBlocks((l) => { const n = l.filter((b) => b.id !== id); return n.length ? n : [{ id: blockId(), k: 'p', text: '' }]; }); setMenu(''); };
  const tell = (t: string) => { setTip(t); window.setTimeout(() => setTip((x) => (x === t ? '' : x)), 5000); };

  /** 改行：段落は 2 つに分ける。箇条書きは次の行へ（空の行で押したら、箇条書きを終える） */
  function onEnter(b: TextBlock, r: Range, soft: boolean) {
    const runs = parseInline(b.text), all = plainOf(runs), list = b.k === 'ul' || b.k === 'ol' || b.k === 'quote';
    if (list) {
      const start = all.lastIndexOf('\n', r.from - 1) + 1, stop = all.indexOf('\n', r.from), line = all.slice(start, stop < 0 ? undefined : stop);
      if (!line.trim() && r.to === all.length && r.from === r.to) {
        const p: PostBlock = { id: blockId(), k: 'p', text: '' }, rest = printInline(parseInline(b.text)).replace(/\n\s*$/, '');
        focus.current = { id: p.id, at: 0 }; setBlocks((l) => l.flatMap((x) => (x.id === b.id ? [...(rest.trim() ? [{ ...b, text: rest }] : []), p] : [x]))); return;
      }
    }
    if (list || (soft && b.k === 'p')) { focus.current = { id: b.id, at: r.from + 1 }; set(b.id, { text: printInline(insertText(runs, r.from, r.to, '\n')) } as Partial<PostBlock>); return; }
    const x = splitAt(blocks, b.id, r.from, r.to); focus.current = { id: x.focus, at: 0 }; setBlocks(x.next);
  }
  /** はじめの所で消したとき：前の文につなげる */
  function onBack(b: TextBlock): boolean {
    const r = joinBack(blocks, b.id);
    if (!r) return false;
    if (r.focus) focus.current = { id: r.focus, at: r.at };
    else { const i = blocks.findIndex((x) => x.id === b.id), near = blocks.slice(0, i).reverse().find(isText) ?? blocks[i + 1]; if (near) focus.current = { id: near.id, at: -1 }; }
    setBlocks(r.next);
    return true;
  }
  function onKey(ev: React.KeyboardEvent<HTMLElement>, b: TextBlock, r: Range | null) {
    if (!r) return;
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'b') { ev.preventDefault(); picked.current = { id: b.id, ...r }; strong(); return; }
    const end = lengthOf(parseInline(b.text)), dir = r.from !== r.to ? 0 : ev.key === 'ArrowUp' && r.from === 0 ? -1 : ev.key === 'ArrowDown' && r.from === end ? 1 : 0;
    if (!dir) return;
    const i = blocks.findIndex((x) => x.id === b.id), next = (dir < 0 ? blocks.slice(0, i).reverse() : blocks.slice(i + 1)).find(isText), el = next && boxes.current.get(next.id);
    if (next && el) { ev.preventDefault(); const n = dir < 0 ? lengthOf(parseInline(next.text)) : 0; select(el, n); }
  }
  async function onPaste(ev: React.ClipboardEvent<HTMLElement>, b: TextBlock, r: Range) {
    const plain = ev.clipboardData.getData('text/plain'), html = ev.clipboardData.getData('text/html');
    // もらった広告のコード・広告の URL：その場で、商品カードにする
    if (/<a\b[^>]*\bhref\s*=|^https:\/\/(?:px\.a8\.net|a\.r10\.to|hb\.afl\.rakuten|af\.moshimo|amzn\.to)/i.test(plain.trim())) {
      ev.preventDefault(); setBusy('ad'); setError('');
      const a = await act<{ made: string[]; same: string[] }>('add', { text: plain }); setBusy('');
      if (!a.ok) { setError(a.error); return; }
      addAfter(b.id, [...a.data.made, ...a.data.same].map((ref) => ({ id: blockId(), k: 'card', ref, text: '商品カード' }))); tell('商品カードにしました。ひとことや写真は、「直す」で付けられます。'); return;
    }
    // ほかで書いた記事：見出しや箇条書きも、そのまま。写真は、よその場所のものなので入れない
    const md = html && looksHtml(html) && !/^\s*<meta[^>]*>\s*<span/i.test(html) ? htmlToMarkdown(html, { photo: () => '' }) : plain;
    ev.preventDefault();
    const text = md.replace(/\r\n?/g, '\n').replace(/!\[[^\]]*\]\(\s*\)/g, '').trim(), list = toBlocks(text);
    // 1 つの段落なら、書いている所に入れる。いくつもあるときは、下に、それぞれの形で入れる
    if (list.length > 1 || (list[0] && list[0].k !== 'p') || b.k === 'h' && text.includes('\n')) { addAfter(b.id, list); return; }
    const add = parseInline(text), runs = parseInline(b.text), next = insertText(runs, r.from, r.to, '');
    focus.current = { id: b.id, at: r.from + lengthOf(add) }; set(b.id, { text: printInline(insertRuns(next, r.from, add)) } as Partial<PostBlock>);
  }
  /** いま書いている所の、太字・リンク */
  const hold = () => { const el = now ? boxes.current.get(now) : null, r = el ? selected(el) : null; if (r) picked.current = { id: now, ...r }; };
  const strong = () => { const p = picked.current, b = blocks.find((x) => x.id === p?.id); if (!p || !isText(b)) return; if (p.from === p.to) { tell('太くしたい文字を、先に選んでください。'); return; } focus.current = { id: b.id, at: p.from, to: p.to }; set(b.id, { text: printInline(toggleBold(parseInline(b.text), p.from, p.to)) } as Partial<PostBlock>); };
  const openLink = () => { const p = picked.current, b = blocks.find((x) => x.id === p?.id); setUrl(p && isText(b) ? linkAt(parseInline(b.text), p.to) : ''); open('link'); };
  const link = (off?: boolean) => { const p = picked.current, b = blocks.find((x) => x.id === p?.id), u = off ? '' : url.trim(); if (!p || !isText(b)) { setPop(''); return; } if (!off && !/^https?:\/\/[^\s)]+$/.test(u)) { setError('https:// から始まる URL を入れてください。'); return; } focus.current = { id: b.id, at: p.to }; set(b.id, { text: printInline(setLink(parseInline(b.text), p.from, p.to, u)) } as Partial<PostBlock>); setUrl(''); setPop(''); setError(''); };
  const here = () => at || now || blocks[blocks.length - 1].id;
  const open = (what: typeof pop, where = '') => { setAt(where); setPlus(''); setPop(what); setError(''); };

  async function save(publish?: boolean) {
    if (!meta.title.trim()) { setError('題を入れてください。'); setPop(''); return; }
    setBusy(publish === true ? 'publish' : publish === false ? 'back' : 'save'); setError('');
    // 公開する時刻を待たずに、いま公開する：日付も、きょうに
    const waiting = !!post?.scheduled_at, early = publish === true && waiting && meta.date > today();
    const body: Record<string, unknown> = { title: meta.title.trim(), content: content || null, category: meta.category.trim() || null, image_url: meta.image || null, published_at: new Date(`${early ? today() : meta.date || today()}T00:00:00Z`).toISOString(), ...(publish === undefined ? (post ? {} : { published: false }) : { published: publish }), ...(waiting && publish !== undefined ? { scheduled_at: null } : {}) };
    const r = await send<{ post: SavedPost }>(post ? `/api/posts/${post.id}` : `/api/sites/${siteId}/posts`, body, post ? 'PATCH' : 'POST');
    setBusy('');
    if (!r.ok) { setError(r.error); setPop(''); return; }
    writeKept(key, null); put(r.data.post); setPop(''); setOld(null);
    const say = publish === true ? (view && !view.site.published ? '記事を公開にしました。サイトを公開すると、見てもらえます。' : '公開しました。') : publish === false ? '下書きに戻しました。' : live ? '保存しました。サイトにも出ています。' : waiting ? `保存しました。${slotText(post!.scheduled_at!)} に公開します。` : '下書きに保存しました。';
    tell(say); onSaved(r.data.post, say);
  }
  const leave = () => { if (dirty && !asking) { setAsking(true); return; } onClose(); };
  const chars = postChars(blocks), cards = blocks.filter((b) => b.k === 'card' || b.k === 'table').length, care = useMemo(() => careWords(meta.title, content), [meta.title, content]);
  const item = (id: string) => view?.aff.items.find((x) => x.id === id), table = (id: string) => view?.aff.tables.find((x) => x.id === id);
  const plusAt = (id: string) => (plus === id
    ? <div className={e.menu} role="group" aria-label="ここに入れる">{([['文', () => addAfter(id, [{ id: blockId(), k: 'p', text: '' }])], ['見出し', () => addAfter(id, [{ id: blockId(), k: 'h', lv: 2, text: '' }])], ['箇条書き', () => addAfter(id, [{ id: blockId(), k: 'ul', text: '' }])], ['写真', () => open('photo', id)], ['商品カード', () => open('card', id)], ['比べる表', () => open('table', id)], ['区切りの線', () => addAfter(id, [{ id: blockId(), k: 'hr' }])]] as Array<[string, () => void]>).map(([t, f]) => <button key={t} type="button" onClick={f}>{t}</button>)}<button type="button" aria-label="閉じる" onClick={() => setPlus('')}>×</button></div>
    : <button type="button" className={`${e.plus}${now === id ? ` ${e.near}` : ''}`} aria-label="ここに入れる" onClick={() => { setPlus(id); setMenu(''); }}><span aria-hidden="true">＋</span></button>);
  // 部品にはしない（部品にすると、1 文字ごとに作り直されて、説明の欄から出てしまう）
  const frame = (b: PostBlock, children: ReactNode) => (
    <div className={e.piece}>{children}<div className={e.pieceTools}>{(b.k === 'card' || b.k === 'table') && view?.can.write && (b.k === 'card' ? item(b.ref) : table(b.ref)) && <button type="button" onClick={() => setFix({ k: b.k as 'card' | 'table', ref: b.ref })}>直す</button>}<button type="button" onClick={() => setBlocks((l) => moveBlock(l, b.id, -1))}>上へ</button><button type="button" onClick={() => setBlocks((l) => moveBlock(l, b.id, 1))}>下へ</button><button type="button" onClick={() => drop(b.id)}>外す</button></div></div>
  );
  const draw = (b: PostBlock): ReactNode => {
    if (isText(b)) return <Rich key={b.k === 'ul' || b.k === 'ol' ? b.k : 'div'} b={b} cls={`${e.text} ${b.k === 'h' ? (b.lv === 3 ? e.h3 : e.h2) : e[b.k]}`} hold={HOLD[b.k]} label={labelOf(b)} setRef={(el) => { if (el) boxes.current.set(b.id, el); else boxes.current.delete(b.id); }} onText={(text) => set(b.id, { text } as Partial<PostBlock>)} onEnter={(r, soft) => onEnter(b, r, soft)} onBack={() => onBack(b)} onKey={(ev, r) => onKey(ev, b, r)} onPaste={(ev, r) => void onPaste(ev, b, r)} onFocus={() => { setNow(b.id); setMenu(''); }} />;
    if (b.k === 'img') return frame(b, <><img src={photoFor(b.url, 1200)} alt={b.alt} className={e.img} /><input className={e.alt} value={b.alt} maxLength={100} placeholder="写真の説明（目の見えない人にも伝わります）" aria-label="写真の説明" onChange={(ev) => set(b.id, { alt: ev.target.value.replace(/[[\]]/g, '') } as Partial<PostBlock>)} /></>);
    if (b.k === 'hr') return frame(b, <hr className={e.hr} />);
    const it = b.k === 'card' ? item(b.ref) : null, t = b.k === 'table' ? table(b.ref) : null, html = it ? cardHtml(it, { preview: true }) : t && view ? tableHtml(t, view.aff, { preview: true }) : '';
    return frame(b, html ? <div inert dangerouslySetInnerHTML={{ __html: html }} /> : <p className={s.warn}>{view ? (b.k === 'card' ? 'この商品は、消されています。公開ページには出ません。' : 'この表は、消されています。公開ページには出ません。') : '読み込んでいます…'}</p>);
  };
  const cats = [...new Set([...categories, ...(view?.posts.map((p) => p.category) ?? [])].filter(Boolean))].slice(0, 30);
  return (
    <dialog ref={dlg} className={e.page} aria-label="記事を書く" onCancel={(ev) => { ev.preventDefault(); if (pop) setPop(''); else leave(); }}>
      <header className={e.head}>
        <button type="button" className={s.b3} onClick={leave}>‹　戻る</button>
        <span className={e.state}>{!ready ? '' : `${live ? '公開中' : post?.scheduled_at ? `${slotText(post.scheduled_at)} に公開` : post ? '下書き' : '新しい記事'}・${num(chars)} 字${dirty ? '・まだ保存していません' : ''}`}</span>
        {ready && !readonly && <div className={e.go}><Go kind={3} onClick={() => open('set')}>設定</Go>{live
          ? <Go busy={busy === 'save'} disabled={!dirty} onClick={() => void save()}>保存する</Go>
          : <><Go kind={2} busy={busy === 'save'} disabled={!dirty && !!post} onClick={() => void save()}>{post?.scheduled_at ? '保存する' : '下書きに保存'}</Go>{admin && <Go disabled={!!busy} onClick={() => open('publish')}>公開する</Go>}</>}</div>}
      </header>
      {asking && <div className={e.bar} role="alert"><p>まだ保存していません。</p><Go kind={2} onClick={() => { writeKept(key, null); onClose(); }}>保存しないで閉じる</Go><Go onClick={() => setAsking(false)}>続ける</Go></div>}
      {old && <div className={e.bar} role="status"><p>前に書きかけたものが、残っています（{new Date(old.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}）。</p><Go kind={2} onClick={() => { writeKept(key, null); setOld(null); }}>消す</Go><Go onClick={() => { const l = toBlocks(old.content); setMeta(old.meta); setBlocks(l.length ? l : [{ id: blockId(), k: 'p', text: '' }]); setOld(null); }}>続きから書く</Go></div>}
      <div className={e.body} style={view?.site.look as React.CSSProperties}>
        <CardStyle />
        {failed ? <div className={e.paper}><Err text={failed} /></div> : !ready ? <Wait>記事を開いています</Wait> : <div className={e.paper} inert={readonly || undefined}>
          {readonly && <p className={s.info}>公開中の記事を直すのは、会社の管理者だけができます。</p>}
          <Err text={error} />
          <button type="button" className={e.cover} onClick={() => open('set')} aria-label="いちばん上の写真を選ぶ">{meta.image ? <img src={photoFor(meta.image, 1200)} alt="いちばん上の写真" /> : <span>＋　いちばん上の写真を選ぶ</span>}</button>
          <textarea className={e.title} rows={1} value={meta.title} maxLength={160} placeholder="記事の題" aria-label="記事の題" ref={(t) => { if (t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; } }} onChange={(ev) => setMeta((m) => ({ ...m, title: ev.target.value.replace(/\n/g, '') }))} onKeyDown={(ev) => { if (ev.key === 'Enter' && !ev.nativeEvent.isComposing && ev.keyCode !== 229) { ev.preventDefault(); const f = blocks.find(isText), el = f && boxes.current.get(f.id); if (el) select(el, 0); } }} />
          <div className={e.blocks}>{blocks.map((b) => (
            <div key={b.id} className={`${e.row}${now === b.id ? ` ${e.on}` : ''}`}>
              {isText(b) && <button type="button" className={e.grip} aria-label="この段落の形・順番" aria-expanded={menu === b.id} onClick={() => { setMenu(menu === b.id ? '' : b.id); setNow(b.id); setPlus(''); }}><Dots /></button>}
              {draw(b)}
              {menu === b.id && isText(b) && <div className={e.menu} role="group" aria-label="この段落">{KINDS.map((x) => <button key={x.label} type="button" aria-pressed={x.k === b.k && (x.k !== 'h' || (b.k === 'h' && (b.lv === 3 ? 3 : 2) === x.lv))} onClick={() => { setBlocks((l) => l.map((y) => (y.id === b.id ? turnInto(y, x.k, x.lv) : y))); setMenu(''); focus.current = { id: b.id, at: -1 }; }}>{x.label}</button>)}<button type="button" onClick={() => setBlocks((l) => moveBlock(l, b.id, -1))}>上へ</button><button type="button" onClick={() => setBlocks((l) => moveBlock(l, b.id, 1))}>下へ</button><button type="button" className={e.del} onClick={() => drop(b.id)}>消す</button></div>}
              {plusAt(b.id)}
            </div>))}</div>
        </div>}
      </div>
      {ready && !readonly && <div className={e.tools} role="toolbar" aria-label="入れるもの" onMouseDown={(ev) => { hold(); ev.preventDefault(); }}>
        <button type="button" onClick={() => addAfter(here(), [{ id: blockId(), k: 'h', lv: 2, text: '' }])}>見出し</button><button type="button" onClick={strong}><b>太字</b></button><button type="button" onClick={openLink}>リンク</button><button type="button" onClick={() => open('photo')}>写真</button><button type="button" onClick={() => open('card')}>商品カード</button><button type="button" onClick={() => open('table')}>比べる表</button>
        {undo && <button type="button" onClick={() => { setBlocks(undo); setUndo(null); }}>消したものを戻す</button>}
      </div>}
      <Say text={busy === 'ad' ? '商品カードにしています…' : tip} high />

      {pop === 'photo' && <Sheet title="写真を入れる" onClose={() => setPop('')}><Photo tall value="" label="写真" onChange={(u) => { if (u) addAfter(here(), [{ id: blockId(), k: 'img', url: u, alt: '' }]); }} /></Sheet>}
      {pop === 'link' && <Sheet title="リンクを付ける" onClose={() => setPop('')} foot={<>{linkAt(parseInline((blocks.find((x) => x.id === picked.current?.id) as TextBlock | undefined)?.text ?? ''), picked.current?.to ?? 0) && <Go kind={2} onClick={() => link(true)}>リンクを外す</Go>}<Go big onClick={() => link()}>付ける</Go></>}><Err text={error} /><Field label="開くページの URL"><Text type="url" inputMode="url" value={url} onChange={setUrl} autoFocus placeholder="https://…" /></Field><p className={s.note}>選んだ文字に、リンクが付きます。広告の会社でもらったリンクは「商品カード」から入れると、「PR」の表示も付きます。</p></Sheet>}
      {pop === 'card' && <Sheet title="商品カードを入れる" onClose={() => setPop('')} foot={<Go kind={2} onClick={() => setPop('paste')}>＋　もらったリンクを貼って、新しく作る</Go>}>
        {!view ? <Wait>読み込んでいます</Wait> : view.aff.items.length ? <>{view.aff.items.length > 6 && <Text value={find} onChange={setFind} placeholder="商品をさがす" aria-label="商品をさがす" />}<div className={s.opts}>{view.aff.items.filter((x) => !find.trim() || x.name.includes(find.trim())).slice(0, 60).map((x) => <button key={x.id} type="button" className={s.opt} onClick={() => addAfter(here(), [{ id: blockId(), k: 'card', ref: x.id, text: `商品カード：${x.name}` }])}><span><b>{x.name}</b>{x.note && <small>{x.note}</small>}</span><span className={s.tag}>入れる</span></button>)}</div></> : <p className={s.empty}><b>まだ、商品がありません</b>広告の会社でもらったリンクを貼ると、商品カードになります。</p>}
      </Sheet>}
      {pop === 'table' && <Sheet title="比べる表を入れる" onClose={() => setPop('')}>{view?.aff.tables.length ? <div className={s.opts}>{view.aff.tables.map((t) => <button key={t.id} type="button" className={s.opt} onClick={() => addAfter(here(), [{ id: blockId(), k: 'table', ref: t.id, text: `比べる表：${t.title}` }])}><span><b>{t.title || '比べる表'}</b><small>{t.rows.map((r) => r.name || item(r.item)?.name).filter(Boolean).join('・')}</small></span><span className={s.tag}>入れる</span></button>)}</div> : <p className={s.empty}><b>まだ、表がありません</b>「アフィリエイト」の「比べる表」で作ると、ここから入れられます。</p>}</Sheet>}
      {pop === 'paste' && view && <PasteSheet view={{ ...view, posts: [] }} act={act} onClose={() => setPop('card')} onMade={(ids) => addAfter(here(), ids.map((ref) => ({ id: blockId(), k: 'card', ref, text: '商品カード' })))} onDone={() => setPop('')} />}
      {pop === 'set' && <Sheet title="記事の設定" onClose={() => setPop('')} foot={<Go big onClick={() => setPop('')}>閉じる</Go>}>
        <Photo tall value={meta.image} label="いちばん上の写真" help="記事の一覧と、SNS で送ったときにも出ます。横長の写真が、きれいに出ます。" onChange={(image) => setMeta((m) => ({ ...m, image }))} />
        <Field label="分類" help="同じ分類の記事が、まとめて見つかります。新しい言葉も入れられます。"><Text value={meta.category} onChange={(category) => setMeta((m) => ({ ...m, category }))} maxLength={80} list="post-cats" placeholder="例：うつわ" /></Field><datalist id="post-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>
        <Copy label="検索に出る説明（本文のはじめから、自動で作ります）" value={plainExcerpt(content, 120) || '（本文を書くと、ここに出ます）'} />
        <Field label="記事の日付"><Text type="date" value={meta.date} onChange={(date) => setMeta((m) => ({ ...m, date }))} /></Field>
        {live && admin && <p><Go kind={2} busy={busy === 'back'} onClick={() => void save(false)}>下書きに戻す（サイトから外す）</Go></p>}
      </Sheet>}
      {pop === 'publish' && <Sheet title="公開する" lead="出す前に、ここだけ見てください。" onClose={() => setPop('')} foot={<><Go kind={2} onClick={() => setPop('')}>まだ直す</Go><Go big busy={busy === 'publish'} disabled={!meta.title.trim()} onClick={() => void save(true)}>公開する</Go></>}>
        <ul className={s.list}>{([
          [meta.title.trim().length >= 12, '題', !meta.title.trim() ? 'まだ入っていません' : meta.title.trim().length < 12 ? `「${meta.title.trim()}」は、短めです。何の話で、読むと何が分かるかを入れると、見つけてもらいやすくなります` : meta.title.trim()], [!!meta.image, 'いちばん上の写真', meta.image ? '入っています' : 'なくても公開できます。あると、一覧で読んでもらいやすくなります'],
          [chars >= 300, '本文の長さ', `${num(chars)} 字${chars < 300 ? '。300 字より長いと、検索で見つけてもらいやすくなります' : ''}`], [true, '「PR」の表示', cards ? '自動で付きます' : '広告が入っていないので、付きません'],
        ] as Array<[boolean, string, string]>).map(([ok, t, d]) => <li key={t}><span><b>{t}</b><small>{d}</small></span><span className={`${s.tag}${ok ? ` ${s.on}` : ''}`}>{ok ? '✓' : '確かめる'}</span></li>)}</ul>
        <Care list={care} />
        {view && !view.site.published && <p className={s.info}>サイトは、まだ公開していません。記事を公開にしておくと、サイトを公開したときに、いっしょに出ます。</p>}
        {view?.site.published && !view.live && cards > 0 && <p className={s.info}>独自ドメインをつなぐまで、商品カードはサイトに出ません（文だけが出ます）。</p>}
      </Sheet>}
      {view && fix?.k === 'card' && item(fix.ref) && <ItemSheet view={view} act={act} item={item(fix.ref)!} onClose={() => setFix(null)} onDone={(t, keep) => { tell(t); if (!keep) setFix(null); }} onAddShop={() => setFix({ k: 'shop', ref: fix.ref })} onOpenPost={() => setFix(null)} />}
      {view && fix?.k === 'shop' && item(fix.ref) && <PasteSheet view={view} act={act} into={item(fix.ref)} onClose={() => setFix({ k: 'card', ref: fix.ref })} onDone={(t) => { tell(t); setFix({ k: 'card', ref: fix.ref }); }} />}
      {view && fix?.k === 'table' && <TableSheet view={{ ...view, posts: [] }} act={act} table={(table(fix.ref) as AdTable | undefined) ?? null} onClose={() => setFix(null)} onDone={(t) => { tell(t); setFix(null); }} />}
    </dialog>
  );
}
