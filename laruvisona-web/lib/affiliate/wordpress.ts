/*
  WordPress のブログから、記事を移す。2026-12-28
  ・WordPress に初めから付いている、だれでも読める口（/wp-json/wp/v2/posts）から、公開中の記事だけを読む。合言葉やログインは要らない・相手のブログは変えない
  ・本文は LARU の記事の形に直して、下書きで入れる（日付は前のまま）。写真は、こちらの置き場所へ写す（前のブログを閉じても消えない）
  ・本文の広告のリンクは、商品カード（文の途中なら、文の中のリンク）にして、商品の一覧へ入れる
  ・前の URL を覚えておき、同じ独自ドメインを LARU につなぎ替えたあと、前の URL を開いた人（と検索エンジン）を新しい記事へ送る
  ・答えを返したあとで、うしろで 1 本ずつ進める（画面を閉じてもよい）。止まったら「続きから」で、もう移した記事はとばす
*/
import { safeFetch, readCapped } from '../safe-fetch';
import { absorbIntoItems, AffRefusal, type Work } from './service';
import { httpsUrl } from './asp';
import type { Affiliate, WpState } from './data';
import { decodeEntities } from './parse';
import { htmlToMarkdown } from './html-md';
import { changeAffiliate } from './store';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
export type WpPost = { id: number; date: string; path: string; title: string; html: string; category: string; image: string };
export type WpGet = (url: string) => Promise<{ status: number; total: number; json: unknown }>;
const realGet: WpGet = async (url) => {
  const r = await safeFetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; LARU-Import/1.0; +https://laruhp.com)' } }, { timeoutMs: 20_000, maxRedirects: 3 });
  const total = Number(r.headers.get('x-wp-total')) || 0;
  try { return { status: r.status, total, json: JSON.parse(await readCapped(r, 12_000_000)) }; } catch { return { status: r.status === 200 ? 502 : r.status, total, json: null }; }
};
const FIELDS = '_fields=id,date_gmt,date,link,title,content,_links,_embedded&_embed=wp:featuredmedia,wp:term';
const PER = 10;

/** 記事を読む口をさがす（サブフォルダーのブログ・きれいな URL を使っていないブログにも） */
export async function findBlog(raw: unknown, get: WpGet = realGet): Promise<{ api: string; home: string; total: number; titles: string[] }> {
  const typed = typeof raw === 'string' ? raw.trim() : '', u = httpsUrl(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  if (!u) throw new AffRefusal(400, 'ブログの URL を入れてください（例：https://example.com）', 'url');
  const path = u.pathname.replace(/\/+$/, ''), first = path.split('/')[1], homes = [...new Set([`${u.origin}${path}`, first ? `${u.origin}/${first}` : u.origin, u.origin])];
  let last = 0;
  for (const home of homes) for (const api of [`${home}/wp-json/wp/v2/posts?`, `${home}/?rest_route=/wp/v2/posts&`]) {
    let r: Awaited<ReturnType<WpGet>>;
    try { r = await get(`${api}per_page=10&page=1&_fields=id,title`); } catch { last = 0; continue; }
    last = r.status;
    if (r.status === 200 && Array.isArray(r.json)) return { api, home, total: r.total || r.json.length, titles: r.json.map((x) => plain(obj(obj(x).title).rendered)).filter(Boolean) };
  }
  throw new AffRefusal(422, last === 401 || last === 403 ? 'このブログは、記事を外から読めない設定になっています。WordPress の「REST API」を止めるプラグインを、移す間だけ止めてください。' : 'WordPress のブログとして読めませんでした。URL を確かめてください（はてなブログ・アメブロなどは、いまは移せません）。', 'url');
}
const plain = (v: unknown) => decodeEntities(String(v ?? '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
export function readWpPosts(json: unknown): WpPost[] {
  return (Array.isArray(json) ? json : []).map((x): WpPost | null => {
    const p = obj(x), title = plain(obj(p.title).rendered).slice(0, 160), html = String(obj(p.content).rendered ?? ''), link = httpsUrl(p.link);
    if (typeof p.id !== 'number' || !title || !link) return null;
    const em = obj(p._embedded), media = obj((Array.isArray(em['wp:featuredmedia']) ? em['wp:featuredmedia'] : [])[0]);
    const terms = (Array.isArray(em['wp:term']) ? em['wp:term'] : []).flat().map(obj).filter((t) => t.taxonomy === 'category').map((t) => plain(t.name)).filter((n) => n && n !== '未分類' && n.toLowerCase() !== 'uncategorized');
    const date = typeof p.date_gmt === 'string' && !Number.isNaN(Date.parse(`${p.date_gmt}Z`)) ? new Date(`${p.date_gmt}Z`).toISOString() : typeof p.date === 'string' && !Number.isNaN(Date.parse(p.date)) ? new Date(p.date).toISOString() : '';
    return { id: p.id, date, path: `${link.pathname}${link.search}`.slice(0, 300), title, html, category: (terms[0] ?? '').slice(0, 80), image: httpsUrl(media.source_url)?.toString() ?? '' };
  }).filter((x): x is WpPost => !!x);
}

export type WpDeps = { get?: WpGet; bring: (url: string, from: string) => Promise<string | null>; later: (job: () => Promise<void>) => void; pause?: number };
const MAX_PHOTOS = 30;
/** 記事 1 本を、下書きにする。もう移してあれば何もしない */
async function moveOne(w: Work, p: WpPost, d: WpDeps): Promise<'made' | 'had' | 'failed'> {
  const cur = await w.db.from('sites').select('settings_json').eq('id', w.siteId).maybeSingle();
  const a = obj(obj(cur.data?.settings_json).affiliate) as Partial<Affiliate>;
  if (a.moved?.[p.path]) return 'had';
  const from = p.path, photos = new Map<string, string>(), urls: string[] = [];
  htmlToMarkdown(p.html, { photo: (u) => { if (!urls.includes(u)) urls.push(u); return u; } });
  const base = httpsUrl(a.wp?.url)?.origin ?? '';
  for (const u of [p.image, ...urls].filter(Boolean).slice(0, MAX_PHOTOS)) if (!photos.has(u)) { const got = await d.bring(u.startsWith('/') ? `${base}${u}` : u, base + from).catch(() => null); photos.set(u, got ?? (u.startsWith('/') ? '' : u)); }
  const taken = await absorbIntoItems(w, p.html, { html: true });
  const content = htmlToMarkdown(taken.content, { title: p.title, photo: (u) => photos.get(u) ?? (u.startsWith('/') ? `${base}${u}` : u) }).slice(0, 100_000);
  const { data, error } = await w.service.from('news_posts').insert({ site_id: w.siteId, user_id: w.userId || null, title: p.title, content, category: p.category || 'ブログ', image_url: photos.get(p.image) || null, published: false, published_at: p.date || w.now.toISOString() }).select('id').single();
  if (error || !data) return 'failed';
  const saved = await changeAffiliate(w.db, w.siteId, null, (c) => (c ? { ...c, moved: { ...c.moved, [p.path]: String(data.id) }, from: { ...c.from, [String(data.id)]: { by: 'WordPress', at: w.now.toISOString() } } } : null));
  return saved.ok ? 'made' : 'failed';
}
const setWp = (w: Work, fn: (cur: WpState | null) => WpState | null) => changeAffiliate(w.db, w.siteId, null, (c) => (c ? { ...c, wp: fn(c.wp) } : null));

/** うしろで進める本体（呼んだ側が、答えを返したあとで動かす） */
export async function runImport(w: Work, api: string, d: WpDeps): Promise<void> {
  const get = d.get ?? realGet;
  let done = 0, failed = 0;
  try {
    for (let page = 1; page <= 100; page++) {
      const r = await get(`${api}per_page=${PER}&page=${page}&orderby=date&order=desc&${FIELDS}`);
      if (r.status === 400 && page > 1) break;   // 最後のページの次
      if (r.status !== 200) throw new Error(`status_${r.status}`);
      const posts = readWpPosts(r.json);
      for (const p of posts) {
        let how: 'made' | 'had' | 'failed' = 'failed';
        try { how = await moveOne(w, p, d); } catch (e) { console.error('[affiliate] WordPress の 1 本を移せません', (e as Error)?.message?.slice(0, 120)); }
        if (how === 'failed') failed++; else done++;
        const s = await setWp(w, (x) => (x && x.state === 'run' ? { ...x, done, failed, at: new Date().toISOString() } : x));
        if (!s.ok || s.aff?.wp?.state !== 'run') return;   // 途中で止められた
        if (d.pause) await new Promise((r2) => setTimeout(r2, d.pause));
      }
      if (posts.length < PER && (Array.isArray(r.json) ? r.json.length : 0) < PER) break;
    }
    await setWp(w, (x) => (x ? { ...x, done, failed, state: 'done', at: new Date().toISOString(), note: failed ? `${failed} 本は、移せませんでした。「続きから」で、もう一度試せます。` : '' } : x));
  } catch (e) {
    console.error('[affiliate] WordPress から移すのが、途中で止まりました', (e as Error)?.message?.slice(0, 120));
    await setWp(w, (x) => (x ? { ...x, done, failed, state: 'stop', at: new Date().toISOString(), note: '途中で、ブログにつながらなくなりました。「続きから」で、残りを移せます。' } : x));
  }
}
/** 動いているはずなのに、10 分たっても進んでいない（サーバーが入れ替わった）：止まったものとして扱う */
export const wpStuck = (s: WpState | null, now: Date): boolean => s?.state === 'run' && now.getTime() - Date.parse(s.at) > 10 * 60_000;

/** 画面からの操作。do：look（読めるか見る）・start（始める・続きから）・stop（止める）・publish（移した下書きを、まとめて公開する） */
export async function wordpress(w: Work, v: Obj, d: WpDeps): Promise<object> {
  if (v.do === 'publish') {
    if (!w.can.admin) throw new AffRefusal(403, '公開するのは、会社の管理者だけができます');
    const cur = await w.db.from('sites').select('settings_json').eq('id', w.siteId).eq(w.owner.column, w.owner.value).maybeSingle();
    const from = obj(obj(obj(cur.data?.settings_json).affiliate).from) as Affiliate['from'], ids = Object.keys(from).filter((id) => from[id]?.by === 'WordPress');
    if (!ids.length) throw new AffRefusal(404, '移した下書きは、ありません');
    let n = 0;
    for (let i = 0; i < ids.length; i += 100) { const r = await w.service.from('news_posts').update({ published: true, updated_at: w.now.toISOString() }).eq('site_id', w.siteId).eq('published', false).in('id', ids.slice(i, i + 100)).select('id'); if (r.error) throw new AffRefusal(503, '公開できませんでした。時間をおいて、もう一度お試しください'); n += r.data?.length ?? 0; }
    return { published: n };
  }
  if (v.do === 'stop') { await setWp(w, (x) => (x ? { ...x, state: 'stop', note: '止めました。「続きから」で、残りを移せます。' } : x)); return {}; }
  const blog = await findBlog(v.url, d.get);
  if (v.do !== 'start') return { url: blog.home, total: blog.total, titles: blog.titles };
  let busy = false;
  const r = await changeAffiliate(w.db, w.siteId, w.owner, (c) => {
    if (!c) return null;
    if (c.wp?.state === 'run' && !wpStuck(c.wp, w.now)) { busy = true; return null; }
    return { ...c, wp: { url: blog.home, total: blog.total, done: 0, failed: 0, at: w.now.toISOString(), state: 'run', note: '' } };
  });
  if (!r.ok) throw new AffRefusal(r.status, r.error);
  if (busy) throw new AffRefusal(409, 'いま移しています。終わるまで、お待ちください');
  if (!r.aff) throw new AffRefusal(409, '先に、テーマを決めてください');
  // うしろの仕事は、サーバーの権限で（長くかかると、利用者の札の期限が切れるため。どのサイトに書くかは、上で確かめてある）
  d.later(() => runImport({ ...w, db: w.service }, blog.api, d));
  return { started: true, total: blog.total };
}
/** 前のブログの URL から、移した記事の番号。/?p=123 の形も */
export function movedPost(a: Affiliate | null, path: string): string | null {
  if (!a) return null;
  const clean = (s: string) => { try { return decodeURIComponent(s).replace(/\/+$/, '').toLowerCase(); } catch { return s.replace(/\/+$/, '').toLowerCase(); } };
  const want = clean(path);
  if (!want) return null;
  for (const [k, id] of Object.entries(a.moved)) if (clean(k) === want) return id;
  return null;
}
