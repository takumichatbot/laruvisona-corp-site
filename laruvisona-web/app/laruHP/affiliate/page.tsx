'use client';
/*
  アフィリエイト（/laruHP/affiliate）。2026-12-28（オーナーが見た画像の形）
  ・上：道しるべ（7 つ）。はじめての人は、「いま、ここ」のボタンだけを押していけばよい
  ・下：慣れている人の、リンク・下書き・記事・比べる表。直すと、使っている所が全部替わる
  読み書きは /api/sites/[id]/affiliate・記事は /api/posts、AI は /api/ai/affiliate
*/
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import { createClient } from '@/lib/supabase/client';
import { ASPS } from '@/lib/affiliate/asp';
import { slotText } from '@/lib/affiliate/auto';
import type { AdItem, AdTable } from '@/lib/affiliate/data';
import type { StepKey } from '@/lib/affiliate/roadmap';
import { photoFor } from '@/lib/photo-sizes';
import { AutoBox, AutoSheet, TalkSheet, type AutoOpen } from '@/components/affiliate/Auto';
import { ItemSheet } from '@/components/affiliate/Item';
import { JoinSheet } from '@/components/affiliate/Join';
import { LookSheet } from '@/components/affiliate/Look';
import { AskBox, AuthorBox, InboxSheet, MoveSheet, NextBox } from '@/components/affiliate/More';
import { PasteSheet } from '@/components/affiliate/Paste';
import PostEditor from '@/components/affiliate/PostEditor';
import { MakeSheet, ThemeSheet } from '@/components/affiliate/Start';
import { StorySheet } from '@/components/affiliate/Write';
import { TableSheet } from '@/components/affiliate/Table';
import { after, Err, Go, num, s, day, send, Say, shopNames, useAffiliate, usedText, Wait, type View } from '@/components/affiliate/kit';

type Site = { id: string; name: string };
type Open = null | AutoOpen | { k: 'theme' | 'make' | 'join' | 'inbox' | 'move' | 'look' } | { k: 'paste'; into?: AdItem; post?: string } | { k: 'item'; id: string; swap?: boolean } | { k: 'table'; table: AdTable | null } | { k: 'story'; topic?: string } | { k: 'post'; id: string | null; title?: string };
const HELP: Record<StepKey, { text: string; go: string }> = {
  theme: { text: '好きなことや、長く使っている物から決めます。思いつかないときは、AI が 5 つ案を出します。', go: 'テーマを決める' },
  site: { text: '形は、こちらで用意します。文も色も、あとから全部直せます。', go: 'サイトを用意する' },
  posts: { text: '使ってみた話を、短い言葉で入れてください。AI が、読みやすい記事に整えます。話していないことは、書きません。', go: '使ってみた話を、記事にする' },
  domain: { text: '自分だけの住所（例：hitori-daidokoro.com）です。1 年 1,500 円くらいから買えます。広告の会社に登録するときにも聞かれます。', go: '独自ドメインをつなぐ' },
  asp: { text: '登録で聞かれることは、コピーできる形で用意してあります。登録は、どれも無料です。', go: '登録する所を見る' },
  links: { text: '広告の会社の画面で、すすめたい商品の「広告リンク」をもらって、ここに貼ります。貼るだけで、商品カードになります。', go: 'もらったリンクを貼る' },
  grow: { text: '押された数を見ながら、記事を増やします。10 本をこえるころから、検索で見つけてもらいやすくなります。', go: '次の記事を書く' },
};
const REMEMBER = 'laru-aff-site', FOLD = 'laru-aff-fold';
const recall = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 覚えられない端末では、毎回ひらく */ } };
const PAGE = 30;

export default function AffiliatePage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[] | null>(null), [siteId, setSiteId] = useState(''), [error, setError] = useState(''), [open, setOpen] = useState<Open>(null), [said, setSaid] = useState('');
  const { view, error: broken, load, act } = useAffiliate(siteId);
  useEffect(() => { void (async () => {
    try {
      const { data: { user } } = await createClient().auth.getUser();
      const make = new URL(window.location.href).searchParams.get('make') === '1';
      if (!user) { router.push(`/laruHP/auth/login?next=${encodeURIComponent(`/laruHP/affiliate${make ? '?make=1' : ''}`)}`); return; }
      const r = await send<{ sites: Site[] }>('/api/sites');
      if (!r.ok) { setError(r.error); return; }
      const list = (r.data.sites ?? []).map((x) => ({ id: x.id, name: x.name })), want = new URL(window.location.href).searchParams.get('siteId') || recall(REMEMBER);
      setSites(list); setSiteId(list.find((x) => x.id === want)?.id ?? list[0]?.id ?? '');
      // 「ブログを作る」から来た方：作る窓を開いた形で出す（読み直しても、もう一度は開かない）
      if (make) { const u = new URL(window.location.href); u.searchParams.delete('make'); window.history.replaceState(null, '', u); setOpen({ k: 'make' }); }
    } catch { setError('読み込めませんでした。通信を確かめて、もう一度お試しください。'); }
  })(); }, [router]);
  // 知らせのメール・通知から：その記事を、開いた形で出す
  useEffect(() => { const u = new URL(window.location.href), id = u.searchParams.get('post'); if (!view || !id) return; u.searchParams.delete('post'); window.history.replaceState(null, '', u); if (view.posts.some((p) => p.id === id)) queueMicrotask(() => setOpen({ k: 'post', id })); }, [view]);
  const say = (t: string) => { setSaid(t); window.setTimeout(() => setSaid((x) => (x === t ? '' : x)), 6000); };
  const done = (t: string) => { setOpen(null); say(t); };
  const go = (key: StepKey) => {
    if (!view || !siteId) { setOpen({ k: 'make' }); return; }
    if (key === 'theme') setOpen({ k: 'theme' });
    else if (key === 'site') router.push(`/laruHP/studio?siteId=${siteId}`);
    else if (key === 'posts' || key === 'grow') setOpen({ k: 'story' });
    else if (key === 'domain') router.push(view.site.domain ? `/laruHP/studio?siteId=${siteId}` : `/laruHP/settings?tab=domain`);
    else if (key === 'asp') setOpen({ k: 'join' });
    else setOpen({ k: 'paste' });
  };
  const item = open?.k === 'item' ? view?.aff.items.find((x) => x.id === open.id) : undefined;
  return (
    <AppShell title="アフィリエイト" lead="使った物の話を書いて、広告の会社のリンクから報酬を受け取ります。">
      <div className={s.wrap}>
        <Err text={error} />
        {!sites && !error ? <section className={s.win}><Wait>読み込んでいます</Wait></section> : null}
        {sites && sites.length > 0 && <div className={s.top}>
          <div className={s.pick}><select aria-label="サイト" value={siteId} onChange={(e) => { setSiteId(e.target.value); remember(REMEMBER, e.target.value); }}>{sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            {view?.site.published && <a href={view.site.url} target="_blank" rel="noopener noreferrer">サイトを開く</a>}{view?.can.write && view.site.blog && <Go kind={2} onClick={() => setOpen({ k: 'look' })}>見た目を替える</Go>}</div>
          <Go kind={3} onClick={() => setOpen({ k: 'make' })}>＋　別のサイトを作る</Go>
        </div>}
        {sites && sites.length === 0 && <First onGo={() => setOpen({ k: 'make' })} />}
        {broken && !view ? <Err text={broken} /> : null}
        {siteId && !view && !broken ? <section className={s.win}><Wait>読み込んでいます</Wait></section> : null}
        {view && <Main key={view.site.id} view={view} act={act} go={go} setOpen={setOpen} say={say} />}
      </div>
      <Say text={said} />
      {open?.k === 'make' && <MakeSheet onClose={() => setOpen(null)} onMade={(id) => { remember(REMEMBER, id); void send<{ sites: Site[] }>('/api/sites').then((r) => { if (r.ok) setSites(r.data.sites.map((x) => ({ id: x.id, name: x.name }))); setSiteId(id); done('サイトができました。次は、はじめの記事です。'); }); }} />}
      {view && open?.k === 'theme' && <ThemeSheet view={view} act={act} onClose={() => setOpen(null)} onDone={done} />}
      {view && open?.k === 'look' && <LookSheet siteId={view.site.id} admin={view.can.admin} onClose={() => setOpen(null)} onDone={(t) => { void load(); done(t); }} />}
      {view && open?.k === 'join' && <JoinSheet view={view} act={act} onClose={() => setOpen(null)} onDone={done} />}
      {view && open?.k === 'inbox' && <InboxSheet view={view} act={act} onClose={() => setOpen(null)} onDone={(t, post) => { say(t); setOpen(post ? { k: 'post', id: post } : null); }} />}
      {view && open?.k === 'move' && <MoveSheet view={view} act={act} load={load} onClose={() => setOpen(null)} onDone={done} />}
      {view && open?.k === 'paste' && <PasteSheet view={view} act={act} into={open.into} post={open.post} onClose={() => setOpen(open.into ? { k: 'item', id: open.into.id } : null)} onDone={(t) => { say(t); setOpen(open.into ? { k: 'item', id: open.into.id } : null); }} />}
      {view && item && <ItemSheet key={item.id} view={view} act={act} item={item} swap={open?.k === 'item' && open.swap} onClose={() => setOpen(null)} onDone={(t, keep) => { say(t); if (!keep) setOpen(null); }} onAddShop={() => setOpen({ k: 'paste', into: item })} onOpenPost={(id) => setOpen({ k: 'post', id })} />}
      {view && open?.k === 'table' && <TableSheet view={view} act={act} table={open.table} onClose={() => setOpen(null)} onDone={done} />}
      {view && (open?.k === 'story' || open?.k === 'stock') && <StorySheet view={view} act={act} {...(open.k === 'story' ? { topic: open.topic } : { stock: true, edit: open.edit })} onClose={() => setOpen(null)} onMade={(id, t) => { say(t); void load(); setOpen({ k: 'post', id }); }} onKept={(t) => done(`${t}${view.auto.mode === 'off' && open.k === 'story' ? '「自動で投稿」で曜日を決めると、順に記事になります。' : ''}`)} />}
      {view && open?.k === 'auto' && <AutoSheet view={view} act={act} onClose={() => setOpen(null)} onDone={(t) => { say(t); setOpen(null); }} />}
      {view && open?.k === 'talk' && <TalkSheet act={act} onClose={() => setOpen(null)} onDone={done} />}
      {view && open?.k === 'post' && <PostEditor siteId={view.site.id} postId={open.id} start={{ title: open.title }} onClose={() => { setOpen(null); void load(); }} onSaved={() => void load()} />}
    </AppShell>
  );
}

function First({ onGo }: { onGo: () => void }) {
  return (
    <section className={s.win}><div className={s.now}><em>はじめて</em><h3>好きな物の話で、報酬を受け取る</h3>
      <p>使っている物の話を記事にして、広告の会社でもらったリンクを貼ります。読んだ人がそのリンクから買うと、広告の会社から報酬が振り込まれます。むずかしい所は、この画面が順番に案内します。</p>
      <div className={s.acts}><Go big onClick={onGo}>はじめる</Go></div><p className={s.note} style={{ marginTop: 14 }}>報酬は、人によって大きく違います。はじめの数か月は、0 円のことも多いです。</p></div>
      <ol className={s.three}><li><i>1</i><b>書く</b><span>使ってみた話を、短い言葉で。AI が、読みやすい記事に整えます。</span></li><li><i>2</i><b>貼る</b><span>広告の会社でもらったリンクを貼ると、写真つきの商品カードになります。</span></li><li><i>3</i><b>受け取る</b><span>売れた分の報酬は、広告の会社から、自分の口座に振り込まれます。</span></li></ol></section>
  );
}

function Main({ view, act, go, setOpen, say }: { view: View; act: ReturnType<typeof useAffiliate>['act']; go: (k: StepKey) => void; setOpen: (o: Open) => void; say: (t: string) => void }) {
  const { road, aff, stats } = view, write = view.can.write;
  const [fold, setFold] = useState(() => recall(`${FOLD}:${view.site.id}`) === '1' || !road.now), [find, setFind] = useState(''), [sort, setSort] = useState<'new' | 'clicks' | 'fix'>('new'), [more, setMore] = useState(PAGE), [busy, setBusy] = useState(false), [posts, setPosts] = useState(10);
  const [look, setLook] = useState<StepKey | null>(null), at = look ?? road.now ?? 'grow', step = road.steps.find((x) => x.key === at)!;
  const bad = aff.items.filter((x) => x.check?.state === 'gone'), clicksOf = (id: string) => stats.byItem[id] ?? 0;
  const items = useMemo(() => {
    const q = find.normalize('NFKC').trim().toLowerCase(), list = aff.items.filter((x) => !q || `${x.name} ${shopNames(x)}`.normalize('NFKC').toLowerCase().includes(q));
    return sort === 'new' ? list : [...list].sort((a, b) => (sort === 'clicks' ? (stats.byItem[b.id] ?? 0) - (stats.byItem[a.id] ?? 0) : Number(b.check?.state === 'gone') - Number(a.check?.state === 'gone')));
  }, [aff.items, find, sort, stats.byItem]);
  const turn = (v: boolean) => { setFold(v); remember(`${FOLD}:${view.site.id}`, v ? '1' : ''); };
  const check = async () => { setBusy(true); const r = await act<{ checked: number; gone: string[]; unknown: number }>('check'); setBusy(false); say(r.ok ? (r.data.checked ? `${r.data.checked} つ、確かめました。${r.data.gone.length ? `ページが無いもの：${r.data.gone.join('・')}` : 'ページが無いものは、ありませんでした。'}` : 'いま確かめるものは、ありません。') : r.error); };
  const reports = ASPS.filter((a) => a.report && (aff.asp[a.id] || aff.items.some((x) => x.shops.some((y) => y.asp === a.id)))), started = aff.items.length > 0 || view.posts.length > 0;
  return <>
    {fold ? <section className={`${s.win} ${s.fold}`}><p style={{ margin: 0 }}><b>はじめかたの案内</b>　<span className={s.note}>7 つのうち {road.done} つ、終わりました</span></p><Go kind={3} onClick={() => turn(false)}>案内をひらく</Go></section>
      : <section className={s.win} aria-label="はじめかたの案内"><div className={s.road}>
        <div className={s.rhead}><div className={s.hd} style={{ marginBottom: 6 }}><h2>アフィリエイトをはじめる</h2></div>
          <div className={s.bar} role="progressbar" aria-valuemin={0} aria-valuemax={7} aria-valuenow={road.done} aria-label="終わった数"><i style={{ width: `${(road.done / 7) * 100}%` }} /></div>
          <p className={s.note}>7 つのうち {road.done} つ、終わりました</p></div>
        <div className={s.rnow}><div className={s.now}><em>{step.key === road.now ? 'いま、ここ' : step.done ? '終わりました' : 'このあと'}</em><h3>{step.title}</h3><p>{step.said ? <><b>{step.text}</b><br /></> : null}{HELP[step.key].text}</p>
          {write && <div className={s.acts}><Go big onClick={() => go(step.key)}>{step.key === 'domain' && view.site.domain ? '制作スタジオで公開する' : HELP[step.key].go}</Go>
            {(step.key === 'posts' || step.key === 'grow') && <Go kind={2} onClick={() => setOpen({ k: 'post', id: null })}>自分で書く</Go>}
            {step.key === 'domain' && !view.site.domain && <a className={s.b2} href="/laruHP/domains" target="_blank" rel="noopener noreferrer">買う所を見る</a>}</div>}
        </div></div>
        <ol className={`${s.steps} ${s.rsteps}`}>{road.steps.map((x, i) => <li key={x.key} className={x.done ? s.did : undefined}><button type="button" aria-current={x.key === at ? 'step' : undefined} onClick={() => setLook(x.key)}><span className={s.n} aria-hidden="true">{x.done ? '✓' : i + 1}</span><span><b>{x.title}</b><small>{x.text}</small></span></button></li>)}</ol>
        <div className={s.rask}><AskBox /><p style={{ margin: '10px 0 0', textAlign: 'right' }}><Go kind={3} onClick={() => turn(true)}>案内をたたむ</Go></p></div>
      </div></section>}

    <section className={s.win}>
      <div className={s.hd}><div><h2>{view.site.name}</h2><p>1 回直すと、使っている記事が全部替わります。</p></div>{write && <div className={s.acts}><Go kind={2} onClick={() => setOpen({ k: 'move' })}>WordPress から移す</Go><Go kind={2} onClick={() => setOpen({ k: 'inbox' })}>AI から下書きを受け取る</Go><Go onClick={() => setOpen({ k: 'paste' })}>リンクを貼る</Go></div>}</div>
      {!view.live && aff.items.length > 0 && <div className={s.warn}><span>独自ドメインで公開すると、広告がサイトに出ます。それまでは、登録と下書きだけできます。</span><Go kind={3} onClick={() => go('domain')}>独自ドメインをつなぐ</Go></div>}
      {started && <dl className={s.kpi}><div><dt>読まれた数（{stats.days} 日）</dt><dd>{num(stats.views)}</dd></div><div><dt>リンクが押された数</dt><dd>{num(stats.clicks)}</dd></div><div><dt>押された割合</dt><dd>{stats.views ? `${(Math.round((stats.clicks / stats.views) * 1000) / 10).toFixed(1)}%` : '―'}</dd></div><div className={bad.length ? s.hot : undefined}><dt>直したほうがよいリンク</dt><dd>{num(bad.length)}</dd></div></dl>}
      {aff.items.length > 5 && <div className={s.tools}><input className={s.in} type="search" value={find} onChange={(e) => { setFind(e.target.value); setMore(PAGE); }} placeholder="商品をさがす" aria-label="商品をさがす" /><select className={s.in} style={{ width: 'auto' }} aria-label="ならべ方" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="new">新しい順</option><option value="clicks">押された順</option><option value="fix">直したほうがよい順</option></select><Go kind={2} busy={busy} onClick={() => void check()}>リンクを確かめる</Go></div>}
      {aff.items.length ? <div className={s.scroll}><table className={s.table}><thead><tr><th scope="col">商品</th><th scope="col">広告の会社</th><th scope="col">使っている所</th><th scope="col" className={s.r}>押された数</th><th scope="col">様子</th></tr></thead><tbody>
        {items.slice(0, more).map((x) => <tr key={x.id}>
          <td><button type="button" className={s.name} onClick={() => setOpen({ k: 'item', id: x.id })}>{x.photo
            // eslint-disable-next-line @next/next/no-img-element -- 選んだ写真を、そのまま小さく出す
            ? <img className={s.thumb} src={photoFor(x.photo, 640)} alt="" loading="lazy" /> : null}<span>{x.name}</span></button></td>
          <td>{shopNames(x)}</td><td data-l="使っている所">{usedText(view.used[x.id])}</td><td className={s.r} data-l="押された数">{num(clicksOf(x.id))}</td>
          <td>{x.check?.state === 'gone' ? <><span className={s.gone}>ページがありません</span>{write && <Go kind={3} onClick={() => setOpen({ k: 'item', id: x.id, swap: true })}>別の商品に替える</Go>}</> : x.check?.state === 'ok' ? <span className={s.good}>動いています</span> : <span className={s.note}>{x.check ? '確かめられません' : 'まだ確かめていません'}</span>}</td>
        </tr>)}</tbody></table>{items.length > more && <p style={{ textAlign: 'center', margin: '12px 0 0' }}><Go kind={2} onClick={() => setMore((n) => n + PAGE)}>{`もっと見る（あと ${num(items.length - more)}）`}</Go></p>}{!items.length && <p className={s.note} style={{ padding: 16 }}>見つかりませんでした。</p>}</div>
        : <div className={s.empty}><b>まだ、商品がありません</b>広告の会社でもらったリンクを貼ると、ここにならびます。{write && <div className={s.acts}><Go kind={2} onClick={() => setOpen({ k: 'join' })}>登録する所を見る</Go><Go onClick={() => setOpen({ k: 'paste' })}>リンクを貼る</Go></div>}</div>}
      <div className={s.duo}><NextBox view={view} onPick={(topic) => setOpen({ k: 'story', topic })} />
        <div className={s.box}><h3>売れた数と報酬は</h3><p>広告の会社の画面で見られます。LARU で分かるのは、押された数までです。</p>{reports.length ? <div className={s.links}>{reports.map((a) => <a key={a.id} href={a.report} target="_blank" rel="noopener noreferrer">{after(a.name, 'を開く')}</a>)}</div> : <div style={{ marginTop: 8 }}><Go kind={3} onClick={() => setOpen({ k: 'join' })}>登録する所を見る</Go></div>}</div></div>
    </section>

    <section className={s.win}>
      <div className={s.hd}><div><h2>記事</h2><p>題を押すと、書く画面が開きます。</p></div>{write && <div className={s.acts}><Go kind={2} onClick={() => setOpen({ k: 'post', id: null })}>自分で書く</Go><Go onClick={() => setOpen({ k: 'story' })}>使ってみた話を、記事にする</Go></div>}</div>
      {view.posts.length ? <div className={s.scroll}><table className={s.table}><thead><tr><th scope="col">題</th><th scope="col">分類</th><th scope="col">状態</th><th scope="col" className={s.r}>読まれた数</th><th scope="col" className={s.r}>押された数</th><th scope="col" className={s.r}>広告</th></tr></thead><tbody>
        {view.posts.slice(0, posts).map((p) => <tr key={p.id}><td><button type="button" className={s.name} onClick={() => setOpen({ k: 'post', id: p.id })}>{p.title}</button>{p.from && <span className={s.note} style={{ fontSize: 12.5 }}>{after(p.from, p.from === 'WordPress' ? 'から移しました' : 'から届きました')}</span>}</td><td>{p.category}</td><td><span className={`${s.tag}${p.published ? ` ${s.on}` : ''}`}>{p.published ? '公開中' : p.scheduled_at ? '公開を待っています' : '下書き'}</span>　<span className={s.note}>{p.scheduled_at ? slotText(p.scheduled_at) : day(p.published_at)}</span></td><td className={s.r} data-l="読まれた数">{num(p.views)}</td><td className={s.r} data-l="押された数">{num(p.clicks)}</td><td className={s.r} data-l="広告">{p.ads || '―'}</td></tr>)}
      </tbody></table>{view.posts.length > posts && <p style={{ textAlign: 'center', margin: '12px 0 0' }}><Go kind={2} onClick={() => setPosts((n) => n + 30)}>{`もっと見る（あと ${num(view.posts.length - posts)}）`}</Go></p>}</div>
        : <div className={s.empty}><b>まだ、記事がありません</b>使ってみた話を短く入れると、AI が記事に整えます。</div>}
    </section>

    <AutoBox view={view} act={act} setOpen={setOpen} onPost={(id) => setOpen({ k: 'post', id })} say={say} />

    <section className={s.win}>
      <div className={s.hd}><div><h2>比べる表と、書いている人</h2></div>{write && <Go kind={2} onClick={() => setOpen({ k: 'table', table: null })}>＋　比べる表を作る</Go>}</div>
      <div className={s.duo} style={{ marginTop: 0 }}>
        <div className={s.box}><h3>比べる表</h3>{aff.tables.length ? <ul className={s.list}>{aff.tables.map((t) => { const u = view.usedTables[t.id]; return <li key={t.id}><span><b>{t.title || '比べる表'}</b><small>{[`${t.rows.length} つを比べた`, u?.posts.length ? `記事 ${u.posts.length} 本で使用中` : u?.pages ? 'ページで使用中' : 'まだ使っていません'].join('・')}</small></span>{write && <Go kind={3} onClick={() => setOpen({ k: 'table', table: t })}>直す</Go>}</li>; })}</ul> : <p>2 つ以上の物を、同じ見方で比べます。読む人が、自分に合う物を選びやすくなります。</p>}</div>
        <AuthorBox view={view} act={act} onDone={say} />
      </div>
    </section>
  </>;
}
