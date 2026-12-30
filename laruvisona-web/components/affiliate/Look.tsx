'use client';
/*
  見た目を替える（着せ替え）。2026-12-28
  自分のサイトの記事と文のまま、替えたあとの姿を見てから決める。見せる HTML は、公開と同じ書き出し（lib/html-export.ts）＝見たとおりに公開される
*/
import { useEffect, useMemo, useRef, useState } from 'react';
import { BLOG_LOOKS, dressBlog, lookById, lookNow, toneOf, type BlogLook, type Dressed } from '@/lib/affiliate/looks';
import type { exportToHTML } from '@/lib/html-export';
import { previewNews, type NewsRow } from '@/lib/news-list';
import { showPage } from '@/lib/page-switch';
import { pagesFromBlocksJson } from '@/lib/site-export';
import type { SEOSettings, SiteSettings } from '@/types/laruHP';
import { Err, Go, s, send, Sheet, Wait } from './kit';
import k from './look.module.css';

/** 見た目を選ぶ札（サイトを作るときと、替えるときで同じ）。写真は、見本のブログを、その見た目で開いたもの */
export function LookPick({ value, onPick }: { value: string; onPick: (l: BlogLook) => void }) {
  return (
    <div className={k.looks} role="group" aria-label="見た目">
      {BLOG_LOOKS.map((l) => (
        <button key={l.id} type="button" className={k.look} aria-pressed={value === l.id} onClick={() => onPick(l)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- 用意してある小さな写真 */}
          <img src={`/studio/blog-looks/${l.id}.webp`} width={360} height={270} alt="" loading="lazy" decoding="async" />
          <b>{l.name}</b><small>{l.say}</small>
        </button>
      ))}
    </div>
  );
}
/** 色ちがい */
export function TonePick({ look, value, onPick }: { look: BlogLook; value: string; onPick: (id: string) => void }) {
  return (
    <div className={k.tones} role="group" aria-label="色">
      {look.tones.map((t) => (
        <button key={t.id} type="button" className={k.tone} aria-pressed={value === t.id} onClick={() => onPick(t.id)}>
          <i aria-hidden="true" style={{ background: t.bg }}><u style={{ background: t.accent }} /><u style={{ background: t.surface }} /></i>{t.name}
        </button>
      ))}
    </div>
  );
}

type SiteIn = { site: { id: string; name: string; published: boolean; blocks_json: unknown; seo_json: SEOSettings | null; settings_json: Record<string, unknown> | null }; content_version?: string; unpublished_changes?: unknown };
const NONE: SEOSettings = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };

export function LookSheet({ siteId, admin, onClose, onDone }: { siteId: string; admin: boolean; onClose: () => void; onDone: (say: string) => void }) {
  const [got, setGot] = useState<{ d: SiteIn; posts: NewsRow[]; make: typeof exportToHTML } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ look: string; tone: string } | null>(null), [wide, setWide] = useState(false);
  useEffect(() => { let on = true; void (async () => {
    const [a, b, c] = await Promise.all([send<SiteIn>(`/api/sites/${siteId}?changes=1`), send<{ posts: NewsRow[] }>(`/api/sites/${siteId}/posts?for=preview`), import('@/lib/html-export').catch(() => null)]);
    if (!on) return;
    if (!a.ok || !c) { setError(a.ok ? 'この画面を開けませんでした。通信を確かめて、もう一度お試しください。' : a.error); return; }
    const now = lookNow(a.data.site.settings_json);
    setGot({ d: a.data, posts: b.ok ? b.data.posts : [], make: c.exportToHTML }); setPick(now ? { look: now.look.id, tone: now.tone.id } : null);
  })(); return () => { on = false; }; }, [siteId]);
  const site = got?.d.site, was = site ? lookNow(site.settings_json) : null;
  const look = pick ? lookById(pick.look) : null, tone = look ? toneOf(look, pick!.tone) : null, changed = !!pick && (pick.look !== was?.look.id || pick.tone !== was?.tone.id);
  const dressed = useMemo<Dressed | null>(() => { if (!site) return null; const base = { pages: pagesFromBlocksJson(site.blocks_json as never, site.seo_json ?? NONE), settings: site.settings_json ?? {} }; return look && tone && changed ? dressBlog(base, look, tone) : base; }, [site, look, tone, changed]);
  const html = useMemo(() => {
    if (!got || !dressed?.pages.length) return '';
    try { return showPage(previewNews(got.make(dressed.pages, got.d.site.seo_json ?? NONE, { ...dressed.settings, animLevel: 'none' } as unknown as SiteSettings, got.d.site.name, { name: got.d.site.name, siteId: '' }), got.posts), dressed.pages[0].id).replace('</head>', '<style>a,button{pointer-events:none}</style></head>'); } catch { return ''; }
  }, [got, dressed]);
  const more = got?.d.unpublished_changes === true;
  async function save(publish: boolean) {
    if (!got || !dressed || !look || !tone) return;
    setBusy(true); setError('');
    const { settings } = dressed;
    const r = await send<{ content_version?: string }>(`/api/sites/${siteId}`, {
      blocks_json: { v: 2, pages: dressed.pages }, expected_version: got.d.content_version,
      settings_json_patch: { fontFamily: settings.fontFamily, design: settings.design, accentColor: settings.accentColor, designPreset: '', blogLook: settings.blogLook, ...(settings.globalFooter ? { globalFooter: settings.globalFooter } : {}) },
    }, 'PUT');
    if (!r.ok) { setBusy(false); setError(r.status === 409 ? 'このサイトは、別の画面で直されています。いったん閉じて、もう一度開いてください（まだ、何も変わっていません）。' : r.error); return; }
    if (!publish) { onDone(`見た目を「${look.name}」にしました。${got.d.site.published ? '公開中のサイトは、まだ前のままです。' : ''}`); return; }
    const p = await send(`/api/sites/${siteId}/publish`, r.data.content_version ? { expected_version: r.data.content_version } : {});
    setBusy(false);
    onDone(p.ok ? `見た目を「${look.name}」にして、公開し直しました。` : `見た目は保存しました。公開は、まだできていません：${p.error === 'subscription_required' ? 'サイトの公開には、有料のプランが要ります。' : p.error}`);
  }
  const live = !!site?.published && admin;
  return (
    <Sheet title="見た目を替える" lead="記事と文は、そのままです。いつでも、元にも別の見た目にも替えられます。" wide tight dirty={changed} onClose={onClose} foot={got && <>
      <p>{!site!.published ? '公開したときに、この見た目で出ます。' : !admin ? '公開し直すのは、会社の管理者ができます。' : ''}</p>
      {live && <Go kind={2} big disabled={!changed || busy} onClick={() => void save(false)}>保存だけする</Go>}
      <Go big busy={busy} disabled={!changed} onClick={() => void save(live)}>{live ? 'この見た目で公開し直す' : 'この見た目にする'}</Go>
    </>}>
      <Err text={error} />
      {!got ? (error ? null : <Wait>読み込んでいます</Wait>) : <div className={k.duo}>
        <div className={k.side}>
          <LookPick value={pick?.look ?? ''} onPick={(l) => setPick({ look: l.id, tone: pick?.look === l.id ? pick.tone : l.tones[0].id })} />
        </div>
        <div className={k.stage}>
          <div className={k.bar}>
            {look ? <TonePick look={look} value={tone!.id} onPick={(id) => setPick({ look: look.id, tone: id })} /> : <p className={s.note}>見た目を選ぶと、ここで替わった姿が見られます。</p>}
            <div className={k.dev} role="group" aria-label="見る大きさ">{[['スマホ', false], ['パソコン', true]].map(([t, v]) => <button key={String(t)} type="button" aria-pressed={wide === v} onClick={() => setWide(v as boolean)}>{t}</button>)}</div>
          </div>
          {live && more && changed && <p className={s.note} style={{ margin: '0 0 8px' }}>まだ公開していないほかの直しも、一緒に公開されます。</p>}
          <Frame html={html} width={wide ? 1180 : 390} phone={!wide} />
          {!got.posts.length && <p className={s.note} style={{ marginTop: 8 }}>公開中の記事が、まだ無いので、記事の所は見本です。</p>}
        </div>
      </div>}
    </Sheet>
  );
}
/** できあがりの姿（中の script は動かさない） */
function Frame({ html, width, phone }: { html: string; width: number; phone: boolean }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(0);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(el); return () => o.disconnect(); }, []);
  const show = phone ? Math.min(w > 460 ? w - 40 : w, 390) : w, scale = show ? show / width : 0;
  return <div ref={box} className={k.frame}>{html && scale > 0 && <iframe title="替えたあとの、サイトの姿" sandbox="" srcDoc={html} tabIndex={-1} style={{ width, height: `calc(100% / ${scale})`, transform: `scale(${scale})`, left: `${Math.max(0, (w - show) / 2)}px` }} />}</div>;
}
