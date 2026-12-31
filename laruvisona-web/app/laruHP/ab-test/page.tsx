'use client';
/*
  A/Bテスト（/laruHP/ab-test）。2026-12-31 作り直し
  前は、B 案の作り方が画面に無く（「ビルダーで HTML を設定」と書いてあった）、だれかが見に来るまで「実施していません」と出ていた。
  いまは、この画面で比べたい節を選ぶと B 案ができ、制作スタジオで直して公開し直すと、数え始める。アプリの「A/Bテスト」と同じ仕組み（lib/ab-test.ts）
*/
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';
import { BlockIcon } from '@/components/studio/BlockList';
import { AB_CLEAR, abBaseRate, abSampleNeeded, applyAbWinner, canVary, isB, pagesOfBlocksJson, withVariant, type AbVerdict, type Variant } from '@/lib/ab-test';
import { BLOCK_DEFS, blockLabel, blockSummary } from '@/lib/studio-schema';
import { createClient } from '@/lib/supabase/client';
import type { Block } from '@/types/laruHP';

type Site = { id: string; name: string; published: boolean; settings_json: Record<string, unknown> | null };
/** /api/sites/[id]/ab-results の答え */
type Results = {
  views: Record<Variant, number>; conversions: Record<Variant, number>; startedAt: string | null; autoEndDays: number;
  winner: Variant | null; notes: Record<Variant, string>; pairs: Array<{ pageId: string; pageName: string; type: string }>; verdict: AbVerdict;
};
type Loaded = { id: string; r: Results; blocks: unknown; version: string | null; published: boolean };

const VS = ['a', 'b'] as const;
const name = (v: Variant) => `${v.toUpperCase()} 案`;
const TONE: Record<Variant, { text: string; bar: string; soft: string; ring: string }> = {
  a: { text: 'text-sky-700', bar: 'bg-sky-500', soft: 'bg-sky-50', ring: 'border-sky-200 focus:border-sky-500' },
  b: { text: 'text-purple-700', bar: 'bg-purple-500', soft: 'bg-purple-50', ring: 'border-purple-200 focus:border-purple-500' },
};
/** 差が出やすい所（はじめに見る画面と、最後のひと押し） */
const GOOD = new Set(['hero', 'cta']);
const studio = (site: string, block?: string) => `/laruHP/studio?siteId=${site}&step=edit${block ? `&block=${encodeURIComponent(block)}` : ''}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric' });

const Card = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
    {title && <h2 className="mb-3 text-sm font-bold text-gray-900">{title}</h2>}
    {children}
  </section>
);
const MAIN = 'inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-700 px-4 text-sm font-bold text-white transition-colors hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-50';
const SUB = 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';

export default function AbTestPage() {
  const router = useRouter();
  const [sites, setSites] = useState<Site[] | null>(null), [siteId, setSiteId] = useState('');
  const [data, setData] = useState<Loaded | null>(null), [error, setError] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string; home?: boolean } | null>(null), [busy, setBusy] = useState('');
  const [now] = useState(Date.now);

  useEffect(() => { void (async () => {
    try {
      const { data: { user } } = await createClient().auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login?redirectTo=/laruHP/ab-test'); return; }
      const r = await fetch('/api/sites'), d = await r.json();
      if (!r.ok) throw new Error();
      const list = (d.sites ?? []) as Site[], q = new URL(window.location.href).searchParams, want = q.get('site') ?? q.get('siteId');
      const running = list.find((s) => s.settings_json?.abTestStartedAt || s.settings_json?.abStats);
      setSites(list); setSiteId((list.find((s) => s.id === want) ?? running ?? list.find((s) => s.published) ?? list[0])?.id ?? '');
    } catch { setError('サイトを読み込めませんでした。ページを開き直してください。'); }
  })(); }, [router]);

  const load = useCallback(async (id: string) => {
    try {
      const [a, b] = await Promise.all([fetch(`/api/sites/${id}/ab-results`), fetch(`/api/sites/${id}`, { cache: 'no-store' })]);
      const r = await a.json(), s = await b.json();
      if (!a.ok || !b.ok || !s.site) throw new Error();
      setData({ id, r: r as Results, blocks: s.site.blocks_json, version: typeof s.content_version === 'string' ? s.content_version : null, published: !!s.site.published });
      setError('');
    } catch { setError('結果を読み込めませんでした。時間をおいて、もう一度開いてください。'); }
  }, []);
  useEffect(() => {
    if (!siteId) return;
    const t = setTimeout(() => void load(siteId), 0);
    return () => clearTimeout(t);
  }, [siteId, load]);

  const cur = data && data.id === siteId ? data : null, site = sites?.find((s) => s.id === siteId) ?? null;
  /** 保存する。失敗は、理由を画面に出す */
  const save = async (key: string, method: 'PUT' | 'PATCH', body: Record<string, unknown>, failed: string): Promise<boolean> => {
    setBusy(key); setNote(null);
    try {
      const res = await fetch(`/api/sites/${siteId}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({})) as { error?: string; message?: string; code?: string };
      if (res.ok) return true;
      setNote({ ok: false, text: res.status === 409 ? 'ほかの画面で、このサイトが更新されています。最新の内容を読み込み直しました。もう一度お試しください' : d.message || (d.error && /[ぁ-ん]/.test(d.error) ? d.error : failed) });
      if (res.status === 409) await load(siteId);
      return false;
    } catch { setNote({ ok: false, text: `${failed}。通信を確かめて、もう一度お試しください` }); return false; }
    finally { setBusy(''); }
  };
  const version = cur?.version ? { expected_version: cur.version } : {};

  /** B 案を作って、制作スタジオのその節を開く */
  const make = async (pageId: string, block: Block) => {
    if (!cur) return;
    const id = `b-${crypto.randomUUID()}`, raw = cur.blocks, rest = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const pages = pagesOfBlocksJson(raw).map((p) => (p.id === pageId ? { ...p, blocks: withVariant(p.blocks ?? [], block.id, id) ?? p.blocks } : p));
    if (await save(block.id, 'PUT', { blocks_json: { ...rest, v: 2, pages }, settings_json_patch: AB_CLEAR, ...version }, 'B 案を作れませんでした')) router.push(studio(siteId, id));
  };
  /** 決める：勝った案だけを残す（負けた案の節を消す。B に決めたら、B 案をふつうの節にする） */
  const decide = async (v: Variant) => {
    if (!cur || !confirm(`${name(v)}に決めて、比べるのを終えますか？\n${v === 'a' ? 'B 案の節を消します。' : 'A 案の節を消し、B 案をふつうの節にします。'}公開し直すと、サイトに出ます。`)) return;
    const done = applyAbWinner(cur.blocks, v);
    if (await save(`win-${v}`, 'PUT', { ...(done.changed ? { blocks_json: done.blocks_json } : {}), settings_json_patch: { ...AB_CLEAR, abWinner: v }, ...version }, '決められませんでした')) {
      await load(siteId); setNote({ ok: true, text: `${name(v)}に決めました。`, home: true }); window.scrollTo({ top: 0 });
    }
  };
  const restart = async () => {
    if (!confirm('今日から数え直しますか？\nこれまでの見た数を 0 にして、今日からの問い合わせを数えます。')) return;
    if (await save('restart', 'PATCH', { settings_patch: { ...AB_CLEAR, abTestStartedAt: new Date().toISOString() } }, '数え直せませんでした')) { await load(siteId); setNote({ ok: true, text: '今日から数え直します。' }); window.scrollTo({ top: 0 }); }
  };

  return (
    <AppShell title="A/Bテスト" lead="同じ場所に 2 つの案を半分ずつ出して、問い合わせにつながるほうを選びます。"
      actions={sites && sites.length > 1 ? (
        <select value={siteId} onChange={(e) => { setSiteId(e.target.value); setNote(null); }} aria-label="サイトを選ぶ" className="min-h-[40px] max-w-[46vw] rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800">
          {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : undefined}>
      <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        {note && (
          <div role={note.ok ? 'status' : 'alert'} className={`rounded-xl border px-4 py-3 text-sm font-semibold ${note.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>
            {note.text}{note.home && <> <Link href={`/laruHP/dashboard?site=${siteId}`} className="underline underline-offset-2">ホームで「公開し直す」</Link>を押すと、サイトに出ます。</>}
          </div>
        )}
        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {!error && (sites === null || (siteId && !cur)) && <div aria-busy="true" className="space-y-4">{[120, 220].map((h) => <div key={h} style={{ height: h }} className="animate-pulse rounded-2xl border border-gray-200 bg-white" />)}</div>}
        {sites && !sites.length && <Card title="まだサイトがありません"><p className="mb-4 text-sm leading-relaxed text-gray-600">サイトを作って公開すると、ここで 2 つの案を比べられます。</p><Link href="/laruHP/studio" className={MAIN}>サイトを作る</Link></Card>}
        {cur && (cur.r.pairs.length
          ? <Running key={cur.id} d={cur} now={now} busy={busy} onDecide={decide} onRestart={restart} onNotes={(n) => save('notes', 'PATCH', { settings_patch: { abVariantANote: n.a, abVariantBNote: n.b } }, 'メモを保存できませんでした')} />
          : <Choose key={cur.id} d={cur} site={site} busy={busy} onMake={make} />)}
      </div>
    </AppShell>
  );
}

/** まだ B 案が無いとき：比べたい所を選んで、B 案を作る */
function Choose({ d, site, busy, onMake }: { d: Loaded; site: Site | null; busy: string; onMake: (pageId: string, b: Block) => void }) {
  const pages = useMemo(() => pagesOfBlocksJson(d.blocks), [d.blocks]), [at, setAt] = useState(pages[0]?.id ?? '');
  const page = pages.find((p) => p.id === at) ?? pages[0], blocks = page?.blocks ?? [], list = blocks.filter((b) => BLOCK_DEFS[b.type] && canVary(blocks, b));
  return (
    <>
      {d.r.winner && <p className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700">前のテストは、{name(d.r.winner)}に決めました。次に比べたい所を選べます。</p>}
      <Card title="比べ方">
        <ol className="space-y-2.5 text-sm leading-relaxed text-gray-700">
          {['下から、比べたい所を選びます。同じ中身の「B 案」が、すぐ下にできます。', '制作スタジオが開くので、B 案の見出しやボタンの言葉を変えます。一度に変えるのは 1 か所にすると、何が効いたかが分かります。', '公開し直すと、訪問者の半分に A 案、半分に B 案が出ます。問い合わせにつながった割合が、この画面に出ます。'].map((t, i) => (
            <li key={t} className="flex gap-3"><span aria-hidden="true" className="mt-0.5 grid h-6 w-6 flex-shrink-0 place-items-center rounded-full bg-sky-100 text-xs font-bold text-sky-800">{i + 1}</span><span>{t}</span></li>
          ))}
        </ol>
        {site && !site.published && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">このサイトは、まだ公開していません。公開して、人が見に来るようになってから比べると、結果が出ます。</p>}
      </Card>
      <Card title="比べたい所を選ぶ">
        {pages.length > 1 && (
          <label className="mb-3 flex items-center gap-3 text-xs font-semibold text-gray-600">ページ
            <select value={page?.id ?? ''} onChange={(e) => setAt(e.target.value)} className="min-h-[40px] flex-1 rounded-lg border border-gray-300 bg-white px-3 text-sm font-normal text-gray-800">{pages.map((p) => <option key={p.id} value={p.id}>{String(p.name || '（名前なし）')}</option>)}</select>
          </label>
        )}
        {list.length ? (
          <ul className="divide-y divide-gray-100">
            {list.map((b) => (
              <li key={b.id} className="flex items-center gap-3 py-3">
                <span aria-hidden="true" className="text-gray-500"><BlockIcon type={b.type} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900">{blockLabel(b)}{GOOD.has(b.type) && <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700">差が出やすい</span>}</p>
                  <p className="truncate text-xs text-gray-500">{blockSummary(b)}</p>
                </div>
                <button type="button" className={`${GOOD.has(b.type) ? MAIN : SUB} flex-shrink-0 !px-3 !text-xs`} disabled={!!busy} onClick={() => onMake(page.id, b)}>{busy === b.id ? '作っています…' : 'B 案を作る'}</button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-gray-600">このページには、比べられる所がまだありません。<Link href={studio(d.id)} className="font-semibold text-sky-700 underline underline-offset-2">制作スタジオで中身を足す</Link></p>}
      </Card>
    </>
  );
}

/** 比べているとき：結果・目安・メモ・決める */
function Running({ d, now, busy, onDecide, onRestart, onNotes }: { d: Loaded; now: number; busy: string; onDecide: (v: Variant) => void; onRestart: () => void; onNotes: (n: Record<Variant, string>) => Promise<boolean> }) {
  const { r } = d, [notes, setNotes] = useState(r.notes), [kept, setKept] = useState(r.notes), [lift, setLift] = useState(20);
  const keep = async () => { if (notes.a === kept.a && notes.b === kept.b) return; if (await onNotes(notes)) setKept(notes); };
  const saved = (kept.a !== r.notes.a || kept.b !== r.notes.b) && notes.a === kept.a && notes.b === kept.b;
  const bs = pagesOfBlocksJson(d.blocks).flatMap((p) => (p.blocks ?? []).filter((b) => isB(b) && r.pairs.some((x) => x.pageId === p.id && x.type === b.type)).map((b) => ({ b, page: String(p.name ?? '') })));
  const counting = !!r.startedAt && d.published, total = r.views.a + r.views.b, days = r.startedAt ? Math.floor((now - Date.parse(r.startedAt)) / 86_400_000) : 0, over = counting && days >= r.autoEndDays;
  const max = Math.max(r.verdict.rate.a, r.verdict.rate.b, 0.1), lead = r.verdict.decided ? r.verdict.leader : null;
  const base = abBaseRate(r.views, r.conversions), need = abSampleNeeded(base.rate, lift / 100), have = Math.min(r.views.a, r.views.b), rest = Math.max(0, need - have), times = (1 + lift / 100).toFixed(1).replace(/\.0$/, '');
  return (
    <>
      <Card title="比べている所">
        <ul className="space-y-2">
          {bs.map(({ b, page }) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p className="min-w-0 text-sm text-gray-800"><b>{blockLabel(b)}</b><span className="text-gray-500">（{page || 'ページ'}）</span></p>
              <Link href={studio(d.id, b.id)} className="inline-flex min-h-[40px] items-center rounded-lg border border-purple-200 bg-purple-50 px-3 text-xs font-bold text-purple-800 hover:bg-purple-100">B 案を直す</Link>
            </li>
          ))}
        </ul>
        {counting
          ? <p className="mt-3 text-xs text-gray-600">{day(r.startedAt!)}から数えています（{days + 1} 日目。目安は {r.autoEndDays} 日）。</p>
          : <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">まだ数えていません。B 案を直して{d.published ? '公開し直すと' : '公開すると'}、訪問者の半分に B 案が出て、その日から数え始めます。</p>}
      </Card>

      {(counting || total > 0) && (
        <Card title="結果">
          {over && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2.5 text-xs leading-relaxed text-sky-900">目安の {r.autoEndDays} 日がたちました。{r.verdict.decided ? '下の結果を見て、決めてください。' : 'まだはっきりした差は出ていません。続けて数えるか、数字を参考に決めてください。'}</p>}
          <div className="space-y-4">
            {VS.map((v) => (
              <div key={v}>
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className={`text-sm font-bold ${TONE[v].text}`}>{name(v)}{lead === v && '（いま良いほう）'}</span>
                  <span className="text-xs text-gray-600">見た人 {r.views[v].toLocaleString()} 人のうち、問い合わせ {r.conversions[v].toLocaleString()} 件＝<b className="text-sm text-gray-900">{r.verdict.rate[v]}%</b></span>
                </div>
                <div className={`h-3 overflow-hidden rounded-full ${TONE[v].soft}`}><div className={`h-full rounded-full ${TONE[v].bar}`} style={{ width: `${Math.round((r.verdict.rate[v] / max) * 100)}%` }} /></div>
              </div>
            ))}
          </div>
          <p className={`mt-4 rounded-lg px-3 py-2.5 text-sm leading-relaxed ${r.verdict.decided ? 'bg-emerald-50 font-bold text-emerald-800' : 'bg-gray-50 text-gray-700'}`}>{r.verdict.text}</p>
          {!r.verdict.decided && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-semibold text-sky-700">あとどのくらい続けると分かるか</summary>
              <div className="mt-3 rounded-lg border border-gray-200 p-3">
                <label className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-700"><span>どのくらいの差を見分けたいか</span><b>{times} 倍</b>
                  <input type="range" min={10} max={100} step={10} value={lift} onChange={(e) => setLift(Number(e.target.value))} aria-valuetext={`${times} 倍`} className="w-full accent-sky-600" /></label>
                <p className="mt-2 text-xs leading-relaxed text-gray-700">それぞれ約 <b>{need.toLocaleString()} 人</b>が見ると、{times} 倍の差が分かります（いまの問い合わせの割合 {Math.round(base.rate * 1000) / 10}%{base.assumed ? 'と見たとき' : ''}）。{rest > 0 ? `あと約 ${rest.toLocaleString()} 人です。` : '人数は足りています。'}差が大きいほど、少ない人数で分かります。</p>
              </div>
            </details>
          )}
        </Card>
      )}

      <Card title="それぞれの案のメモ">
        <p className="mb-3 text-xs text-gray-600">何を変えたかを書いておくと、決めるときに分かりやすくなります。{saved && <b role="status" className="ml-1 text-emerald-700">保存しました</b>}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {VS.map((v) => (
            <label key={v} className={`block text-xs font-bold ${TONE[v].text}`}>{name(v)}
              <textarea value={notes[v]} maxLength={200} rows={2} onChange={(e) => setNotes((n) => ({ ...n, [v]: e.target.value }))} onBlur={() => void keep()}
                placeholder={v === 'a' ? '例：今までのボタン「詳しく見る」' : '例：ボタンを「無料で相談する」に'} className={`mt-1.5 w-full resize-none rounded-lg border px-3 py-2 text-sm font-normal text-gray-800 outline-none ${TONE[v].ring}`} />
            </label>
          ))}
        </div>
      </Card>

      <Card title="決める・数え直す">
        <p className="mb-4 text-xs leading-relaxed text-gray-600">決めると、もう片方の節を消して、比べるのを終えます。公開し直すと、サイトに出ます。</p>
        <div className="flex flex-wrap gap-2">
          {VS.map((v) => <button key={v} type="button" className={lead === v ? MAIN : SUB} disabled={!!busy} onClick={() => onDecide(v)}>{busy === `win-${v}` ? '保存しています…' : `${name(v)}に決める`}</button>)}
          <button type="button" className={`${SUB} sm:ml-auto`} disabled={!!busy} onClick={onRestart}>{busy === 'restart' ? '保存しています…' : '数え直す'}</button>
        </div>
      </Card>
    </>
  );
}
