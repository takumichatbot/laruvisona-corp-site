'use client';
/*
  ブログ（/laruHP/blog）：サイトに載せる記事の一覧。書く・直すのは components/affiliate/PostEditor。2026-12-31 作り直し
  前は、「公開中」の札そのものが押せて、押すとすぐ非公開になった。AI の下書きは、何について書くかを頼めず、出していた進み具合も本当のものではなかった。
  言葉は、アプリの「ブログ」と同じ（lib/app-screens/hp/blog.ts）
*/
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Pencil } from 'lucide-react';
import AppShell from '@/components/laruhp/AppShell';
import Dialog from '@/components/laruhp/Dialog';
import PostEditor from '@/components/affiliate/PostEditor';
import { AI_POST_LIMIT, aiPostsUsed, jstMonth } from '@/lib/ai-post-count';
import { readProfile } from '@/lib/hp-account/web-data';
import { hasServiceAccess } from '@/lib/subscription-access';
import { createClient } from '@/lib/supabase/client';

type Post = { id: string; title: string; content: string | null; category: string | null; published: boolean; published_at: string | null; scheduled_at?: string | null; created_at: string };
type Site = { id: string; name: string; settings_json?: Record<string, unknown> | null };
type Note = { ok: boolean; text: string } | null;

const CATEGORIES = ['お知らせ', 'イベント', 'キャンペーン', 'ブログ', '重要', '更新'];
/** 検索で見つけてもらいやすい長さの目安（字） */
const SHORT = 300;
const day = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' });
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const letters = (p: Post) => (p.content || '').replace(/\s/g, '').length;

const MAIN = 'inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-600 px-4 text-sm font-bold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50';
const SUB = 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';
const LINE = 'min-h-[40px] rounded-lg px-2.5 text-xs font-semibold disabled:opacity-40';
const CHIP = 'min-h-[36px] rounded-full border px-3 text-xs font-semibold';

export default function BlogPage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[]>([]), [siteId, setSiteId] = useState('');
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('');
  const [data, setData] = useState<{ id: string; posts: Post[] } | null>(null), [note, setNote] = useState<Note>(null), [busy, setBusy] = useState('');
  const [plan, setPlan] = useState<string | null>(null);
  const [state, setState] = useState<'' | 'published' | 'draft'>(''), [category, setCategory] = useState(''), [renaming, setRenaming] = useState('');
  /** 開いている記事（id が null は、新しく書く） */
  const [editing, setEditing] = useState<{ id: string | null } | null>(null), [asking, setAsking] = useState(false), [keyword, setKeyword] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const { data: { user } } = await createClient().auth.getUser();
        if (!user) { router.push('/laruHP/auth/login?redirectTo=/laruHP/blog'); return; }
        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error(String(res.status));
        const list = ((await res.json()).sites || []) as Site[], q = new URL(window.location.href).searchParams, want = q.get('site') ?? q.get('siteId');
        setSites(list); setSiteId((list.find((s) => s.id === want) ?? list[0])?.id ?? '');
        // 「記事の予定」から来たとき：その記事を開く
        const post = q.get('post');
        if (post && list.length) setEditing({ id: post === 'new' ? null : post });
      } catch {
        setLoadError('読み込めませんでした。通信を確かめて、もう一度お試しください');
      } finally {
        setLoading(false);
      }
    })();
    void readProfile().then((p) => setPlan(hasServiceAccess(p.subscription_status) ? p.plan ?? '' : ''), () => setPlan(null));
  }, [router]);

  const load = useCallback(async (id: string) => {
    try {
      // 管理画面は、下書きも含めた全部が要る（?all=true）
      const res = await fetch(`/api/sites/${id}/posts?all=true`), d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '');
      setData({ id, posts: d.posts || [] });
    } catch (e) { setNote({ ok: false, text: (e as Error).message || '記事を読み込めませんでした。時間をおいて、開き直してください。' }); }
  }, []);
  useEffect(() => {
    if (!siteId) return;
    const t = setTimeout(() => { void load(siteId); setCategory(''); setState(''); }, 0);
    return () => clearTimeout(t);
  }, [siteId, load]);

  const posts = data?.id === siteId ? data.posts : null, put = (fn: (p: Post[]) => Post[]) => setData((v) => (v ? { ...v, posts: fn(v.posts) } : v));
  const cats = [...new Set((posts ?? []).map((p) => p.category).filter(Boolean))] as string[];
  const shown = (posts ?? []).filter((p) => (!state || (state === 'published') === p.published) && (!category || p.category === category));
  const month = jstMonth(), limit = plan === null ? 0 : AI_POST_LIMIT[plan] ?? 0, left = Math.max(0, limit - aiPostsUsed(sites.map((s) => s.settings_json?.aiPosts), month));

  const patch = async (id: string, body: Record<string, unknown>): Promise<string> => {
    try {
      const res = await fetch(`/api/posts/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return res.ok ? '' : (await res.json().catch(() => ({}))).error || '変えられませんでした。もう一度お試しください。';
    } catch { return '変えられませんでした。通信を確かめて、もう一度お試しください。'; }
  };
  const publish = async (p: Post) => {
    const to = !p.published, at = new Date().toISOString().split('T')[0];
    if (!to && !confirm(`「${p.title}」を未公開に戻しますか？\nサイトから見えなくなります。中身は残ります。`)) return;
    setBusy(p.id); setNote(null);
    const failed = await patch(p.id, { published: to, ...(to ? { published_at: at } : {}) });
    setBusy('');
    // 公開できていないのに「公開中」にしない
    if (failed) { setNote({ ok: false, text: failed }); return; }
    put((v) => v.map((x) => (x.id === p.id ? { ...x, published: to, ...(to ? { published_at: at, scheduled_at: null } : {}) } : x)));
    setNote({ ok: true, text: to ? `「${p.title}」を公開しました。` : '未公開に戻しました。' });
  };
  const remove = async (p: Post) => {
    if (!confirm(`「${p.title}」を削除しますか？\n削除した記事は、元に戻せません。`)) return;
    setBusy(p.id); setNote(null);
    try {
      const res = await fetch(`/api/posts/${p.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '');
      put((v) => v.filter((x) => x.id !== p.id)); setNote({ ok: true, text: '削除しました。' });
    } catch (e) { setNote({ ok: false, text: (e as Error).message || '記事を削除できませんでした。もう一度お試しください。' }); }
    finally { setBusy(''); }
  };
  /** カテゴリの名前を変える：その名前の記事を、ぜんぶ変える。1 件でも変えられなければ、そう伝えて読み直す */
  const rename = async (from: string, to: string) => {
    setRenaming('');
    const name = to.trim().slice(0, 80);
    if (!name || name === from) return;
    if (cats.includes(name) && !confirm(`「${name}」は、もうあります。「${from}」の記事を「${name}」にまとめますか？`)) return;
    setBusy('category'); setNote(null);
    const failed = (await Promise.all((posts ?? []).filter((p) => p.category === from).map((p) => patch(p.id, { category: name })))).filter(Boolean);
    setBusy('');
    if (category === from) setCategory(name);
    if (failed.length) { setNote({ ok: false, text: `${failed.length} 件の記事は、カテゴリの名前を変えられませんでした。${failed[0]}` }); void load(siteId); return; }
    put((v) => v.map((p) => (p.category === from ? { ...p, category: name } : p))); setNote({ ok: true, text: `カテゴリの名前を「${name}」に変えました。` });
  };
  const generate = async () => {
    setBusy('ai'); setNote(null);
    try {
      const res = await fetch('/api/ai/blog-generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteId, save: true, ...(keyword.trim() ? { keyword: keyword.trim() } : {}) }) }), d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '');
      setAsking(false); setKeyword(''); await load(siteId);
      setSites((v) => v.map((s) => (s.id === siteId ? { ...s, settings_json: { ...(s.settings_json ?? {}), aiPosts: { month, used: aiPostsUsed([s.settings_json?.aiPosts], month) + 1 } } } : s)));
      setNote({ ok: true, text: `AI が「${d.title}」を下書きにしました。中身を確かめて、直してから公開してください。` });
      if (d.postId) setEditing({ id: d.postId });
    } catch (e) { setNote({ ok: false, text: (e as Error).message || 'AI が記事を書けませんでした。時間をおいて、もう一度お試しください。' }); }
    finally { setBusy(''); }
  };

  return (
    <AppShell title="ブログ" lead="サイトに載せる記事を、ここで書いて公開します。"
      actions={sites.length > 1 ? (
        <select value={siteId} onChange={(e) => { setSiteId(e.target.value); setNote(null); }} aria-label="サイトを選ぶ" className="min-h-[40px] max-w-[46vw] rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800">
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : undefined}>
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6 sm:px-6 sm:py-8">
        {loadError && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <span className="flex-1">{loadError}</span>
            <button type="button" onClick={() => location.reload()} className="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-bold hover:bg-red-100">もう一度読み込む</button>
          </div>
        )}
        {note && !asking && <p role={note.ok ? 'status' : 'alert'} className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${note.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>{note.text}</p>}
        {(loading || (siteId && !posts && !note)) && <div aria-busy="true" className="space-y-3">{[56, 220].map((h) => <div key={h} style={{ height: h }} className="animate-pulse rounded-2xl border border-gray-200 bg-white" />)}</div>}
        {!loading && !loadError && !sites.length && (
          <section className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"><h2 className="mb-2 text-sm font-bold text-gray-900">まだサイトがありません</h2><p className="mb-4 text-sm leading-relaxed text-gray-600">サイトを作ると、記事を書いて載せられます。</p><Link href="/laruHP/studio" className={MAIN}>サイトを作る</Link></section>
        )}
        {posts && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={MAIN} onClick={() => { setNote(null); setEditing({ id: null }); }}>記事を書く</button>
              {limit > 0 && <button type="button" className={SUB} disabled={!!busy} onClick={() => { setNote(null); setAsking(true); }}>AI に下書きを頼む</button>}
              {posts.length > 0 && (
                <select value={state} onChange={(e) => setState(e.target.value as typeof state)} aria-label="公開の状態でしぼる" className="ml-auto min-h-[44px] rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-800">
                  <option value="">公開中・未公開（{posts.length}）</option><option value="published">公開中（{posts.filter((p) => p.published).length}）</option><option value="draft">未公開（{posts.filter((p) => !p.published).length}）</option>
                </select>
              )}
            </div>
            {plan !== null && limit === 0 && <p className="text-xs leading-relaxed text-gray-600">AI に記事の下書きを頼めるのは、HP + Bot + SEO プラン以上です。<Link href="/laruHP/plans" className="ml-1 font-semibold text-sky-700 underline underline-offset-2">プランを見る</Link></p>}
            {cats.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="カテゴリでしぼる">
                <button type="button" aria-pressed={!category} onClick={() => setCategory('')} className={`${CHIP} ${category ? 'border-gray-200 bg-white text-gray-600' : 'border-sky-600 bg-sky-600 text-white'}`}>すべて</button>
                {cats.map((c) => (renaming === c ? (
                  <input key={c} autoFocus defaultValue={c} maxLength={80} aria-label="カテゴリの新しい名前" onBlur={(e) => void rename(c, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = c; e.currentTarget.blur(); } }} className="min-h-[36px] w-36 rounded-full border border-sky-500 bg-white px-3 text-xs text-gray-900 outline-none" />
                ) : (
                  <span key={c} className="inline-flex items-center">
                    <button type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? '' : c)} className={`${CHIP} ${category === c ? 'border-sky-600 bg-sky-600 text-white' : 'border-gray-200 bg-white text-gray-600'}`}>{c}（{posts.filter((p) => p.category === c).length}）</button>
                    {category === c && <button type="button" onClick={() => setRenaming(c)} disabled={busy === 'category'} className="ml-1 inline-flex min-h-[36px] items-center gap-1 px-1.5 text-xs font-semibold text-sky-700"><Pencil size={13} aria-hidden="true" />名前を変える</button>}
                  </span>
                )))}
              </div>
            )}
            {shown.length ? (
              <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
                {shown.map((p) => {
                  const len = letters(p), soon = !p.published && p.scheduled_at;
                  return (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3.5 sm:flex-nowrap sm:px-5">
                      <button type="button" onClick={() => { setNote(null); setEditing({ id: p.id }); }} className="min-w-0 flex-[1_1_100%] text-left sm:flex-1">
                        <span className="flex items-center gap-2"><span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${p.published ? 'bg-emerald-50 text-emerald-700' : soon ? 'bg-sky-100 text-sky-800' : 'bg-gray-100 text-gray-600'}`}>{p.published ? '公開中' : soon ? '予約' : '未公開'}</span><span className="truncate text-sm font-bold text-gray-900">{p.title || '（題なし）'}</span></span>
                        <span className="mt-1 block text-xs leading-relaxed text-gray-600">{[p.category, soon ? `${when(p.scheduled_at!)} に公開` : p.published && p.published_at ? `${day(p.published_at)} に公開` : `${day(p.created_at)} に作成`, `${len.toLocaleString()} 字`].filter(Boolean).join('・')}{len < SHORT && '（300 字以上あると、検索で見つけてもらいやすくなります）'}</span>
                      </button>
                      <span className="-ml-2.5 flex flex-shrink-0 items-center sm:ml-0">
                        <button type="button" className={`${LINE} text-gray-700 hover:bg-gray-100`} onClick={() => { setNote(null); setEditing({ id: p.id }); }}>直す</button>
                        <button type="button" className={`${LINE} text-sky-700 hover:bg-sky-50`} disabled={busy === p.id} onClick={() => void publish(p)}>{p.published ? '未公開に戻す' : 'いま公開する'}</button>
                        <button type="button" className={`${LINE} text-red-700 hover:bg-red-50`} disabled={busy === p.id} onClick={() => void remove(p)}>削除</button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="rounded-2xl border border-gray-200 bg-white px-5 py-10 text-center text-sm leading-relaxed text-gray-600">{posts.length ? '条件に合う記事は、ありません。' : <>記事は、まだありません。「記事を書く」から始められます。<br />公開すると、サイトの「お知らせ・記事の一覧」の節にならびます。</>}</p>}
            {posts.length > 0 && <p className="text-xs leading-relaxed text-gray-600">日付を決めて公開したいときは、<Link href="/laruHP/calendar" className="font-semibold text-sky-700 underline underline-offset-2">記事の予定</Link>で決められます。</p>}
          </>
        )}
      </main>

      {asking && (
        <Dialog title="AI に下書きを頼む" onClose={() => setAsking(false)} busy={busy === 'ai'}>
          <div className="space-y-4">
            <label className="block"><span className="mb-1.5 block text-xs font-bold text-gray-700">何について書くか（任意）</span>
              <input value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={120} disabled={busy === 'ai'} placeholder="例：渋谷 美容室 髪質改善" className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 outline-none focus:border-sky-500" />
              <span className="mt-1 block text-xs leading-relaxed text-gray-500">お客さまが検索で入れそうな言葉を入れます。空のままなら、業種に合わせて AI が決めます。</span></label>
            <p className="text-xs leading-relaxed text-gray-600">下書きとして保存します。公開はしません。お店の名前・業種と、上の言葉を AI に送ります。今月は、あと {left} 件頼めます。</p>
            {note && !note.ok && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{note.text}{left === 0 && plan !== 'agency' && <Link href="/laruHP/plans" className="ml-1 font-bold underline">プランを見る</Link>}</p>}
            <div className="flex justify-end gap-2"><button type="button" className={SUB} disabled={busy === 'ai'} onClick={() => setAsking(false)}>やめる</button><button type="button" className={MAIN} disabled={busy === 'ai' || left === 0} onClick={() => void generate()}>{busy === 'ai' ? '書いています（1 分ほど）…' : '下書きを頼む'}</button></div>
          </div>
        </Dialog>
      )}

      {editing && siteId && (
        <PostEditor siteId={siteId} postId={editing.id} categories={CATEGORIES} start={{ category: 'お知らせ' }}
          onClose={() => { setEditing(null); void load(siteId); }} onSaved={() => void load(siteId)} />
      )}
    </AppShell>
  );
}
