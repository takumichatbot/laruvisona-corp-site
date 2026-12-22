// サイトに出す Instagram の投稿（節「Instagram」）。2026-12-22
// - つなぐのは人（設定の「Instagram連携」。鍵は profiles.instagram_access_token。画面・答え・ログには出さない）
// - どの人がつないだものを出すかは、サイトの設定 instagramLink に書く（サーバーだけが書く。lib/laru-entitlement.ts）。
//   書くのは lib/instagram-link.ts。つないだあとに作ったサイトには無いので、作った人 → その会社を最近使った人の順に探す。節に書いたユーザー名と違うアカウントは出さない
// - 投稿は DB に控えない。30 分だけ、このサーバーの中に置く（写真の URL は期限つきで、古いものは開けなくなる）
// - 鍵は 60 日で切れるので、毎晩のばす（renewInstagramTokens）。切れた鍵は消す（ユーザー名は残し、設定の画面で「つなぎ直してください」と出す）
// Instagram の決まり（2026-12-22 に確かめた Meta の資料）：プロアカウントだけ・caption は Instagram ログインの鍵では読めない・media_url は無いことがある
import type { SupabaseClient } from '@supabase/supabase-js';
import { companyPeople } from './hp-account/company-people';
import type { InstagramLink } from './instagram-link';

type Db = Pick<SupabaseClient, 'from'>;
type Fetch = typeof fetch;
const GRAPH = 'https://graph.instagram.com';
const PHOTO_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/;
const TTL = 30 * 60_000;
const SHORT_TTL = 3 * 60_000;

export type IgPost = { image: string; link: string; at: string | null; video: boolean };
export type IgMedia = { id: string; media_type: string; media_url: string; permalink: string; timestamp: string | null; thumbnail_url?: string };
type MediaResult = { ok: true; media: IgMedia[] } | { ok: false; expired: boolean };

const hostOf = (v: unknown): string => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.hostname : ''; } catch { return ''; } };
const nameKey = (v: unknown) => String(v ?? '').trim().replace(/^@/, '').toLowerCase();

/** 鍵の持ち主の、新しい投稿。写真の無いもの（権利の都合で出ない動画など）は外す */
export async function instagramMedia(token: string, fetchImpl: Fetch = fetch, limit = 12): Promise<MediaResult> {
  let r: Response;
  try {
    r = await fetchImpl(`${GRAPH}/me/media?fields=id,media_type,media_url,thumbnail_url,permalink,timestamp&limit=${limit}&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(12_000) });
  } catch { return { ok: false, expired: false }; }
  const d = await r.json().catch(() => null) as { data?: unknown; error?: { code?: unknown } } | null;
  if (!r.ok) return { ok: false, expired: d?.error?.code === 190 };
  if (!d || !Array.isArray(d.data)) return { ok: false, expired: false };
  const media = (d.data as Record<string, unknown>[]).filter((m) => m && typeof m === 'object').map((m): IgMedia => ({
    id: String(m.id ?? ''), media_type: String(m.media_type ?? ''), media_url: String((m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url) ?? ''),
    permalink: String(m.permalink ?? ''), timestamp: typeof m.timestamp === 'string' ? m.timestamp : null,
    ...(typeof m.thumbnail_url === 'string' ? { thumbnail_url: m.thumbnail_url } : {}),
  }));
  return { ok: true, media: media.filter((m) => PHOTO_HOST.test(hostOf(m.media_url)) && /(^|\.)instagram\.com$/.test(hostOf(m.permalink))) };
}

/** 切れた鍵を消す（ほかの場所で新しい鍵に替わっていれば、消さない） */
const dropToken = (db: Db, id: string, token: string) => db.from('profiles').update({ instagram_access_token: null }).eq('id', id).eq('instagram_access_token', token);

/* ── 公開したページに出す投稿 ── */
type Person = { id: string; instagram_access_token: string | null; instagram_username: string | null };
type Feed = { username: string | null; posts: IgPost[] };
const cache = new Map<string, { until: number; feed: Feed }>();

/** 公開中のサイトに出す投稿。出すものが無ければ null。want：節に書いたユーザー名 */
export async function siteInstagram(db: Db, siteId: string, o: { company: boolean; want?: string; now?: number; fetchImpl?: Fetch }): Promise<Feed | null> {
  const { data: site, error } = await db.from('sites').select(o.company ? 'user_id, company_public_id, settings_json' : 'user_id, settings_json')
    .eq('id', siteId).eq('published', true).maybeSingle();
  if (error || !site) return null;
  const s = site as unknown as { user_id: string | null; company_public_id?: string | null; settings_json: Record<string, unknown> | null };
  const link = s.settings_json?.instagramLink as Partial<InstagramLink> | undefined;
  let ids: string[];
  if (typeof link?.by === 'string') ids = [link.by];
  else {
    const people = o.company && s.company_public_id ? await companyPeople(db, s.company_public_id, 50) : [];
    ids = [...new Set([s.user_id, ...(Array.isArray(people) ? people.map((p) => p.id) : [])].filter((x): x is string => !!x))];
  }
  if (!ids.length) return null;
  const { data: rows, error: e2 } = await db.from('profiles').select('id, instagram_access_token, instagram_username').in('id', ids).not('instagram_access_token', 'is', null);
  if (e2) return null;
  // 結び付きを書いたあとで、その人が別の Instagram につなぎ替えていたら出さない（別の会社のお店のものかもしれない）
  const names = [o.want, link?.by ? link.username : ''].map(nameKey).filter(Boolean);
  const people = ((rows ?? []) as Person[]).filter((p) => p.instagram_access_token && names.every((n) => nameKey(p.instagram_username) === n));
  const who = ids.map((id) => people.find((p) => p.id === id)).find(Boolean);
  if (!who) return null;
  return feedOf(db, who, o.now ?? Date.now(), o.fetchImpl ?? fetch);
}
async function feedOf(db: Db, who: Person, now: number, fetchImpl: Fetch): Promise<Feed | null> {
  const token = who.instagram_access_token!;
  const key = `${who.id}\n${token.slice(-12)}`;
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.feed;
  const r = await instagramMedia(token, fetchImpl);
  if (!r.ok && r.expired) { cache.delete(key); await dropToken(db, who.id, token); return null; }
  // 読めなかったときは、前の投稿をそのまま（無ければ空）。少し置いてから読み直す
  const feed: Feed = r.ok
    ? { username: who.instagram_username, posts: r.media.map((m) => ({ image: smallPhoto(m.media_url), link: m.permalink, at: m.timestamp, video: m.media_type === 'VIDEO' })) }
    : hit?.feed ?? { username: who.instagram_username, posts: [] };
  if (cache.size > 500) cache.clear();
  cache.set(key, { until: now + (r.ok ? TTL : SHORT_TTL), feed });
  return feed;
}
/** ページに出す大きさに縮めた写真（next.config.ts の images で、Instagram の写真だけを許している） */
const smallPhoto = (url: string) => `/_next/image?url=${encodeURIComponent(url)}&w=640&q=75`;
/** 試験のため */
export const clearInstagramCache = () => cache.clear();

/* ── 鍵をのばす（毎晩） ── */
export async function renewInstagramTokens(db: Db, fetchImpl: Fetch = fetch): Promise<{ checked: number; renewed: number; expired: number; failed: number } | { error: string }> {
  const { data, error } = await db.from('profiles').select('id, instagram_access_token').not('instagram_access_token', 'is', null).limit(1000);
  if (error) return { error: error.message };
  const out = { checked: 0, renewed: 0, expired: 0, failed: 0 };
  for (const p of (data ?? []) as Array<{ id: string; instagram_access_token: string }>) {
    out.checked++;
    const token = p.instagram_access_token;
    let next = '';
    try {
      const r = await fetchImpl(`${GRAPH}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(12_000) });
      const d = await r.json().catch(() => null) as { access_token?: unknown } | null;
      if (r.ok && typeof d?.access_token === 'string' && d.access_token.length >= 16 && d.access_token.length <= 4096) next = d.access_token;
    } catch { /* 下で確かめる */ }
    if (next) {
      const w = await db.from('profiles').update({ instagram_access_token: next }).eq('id', p.id).eq('instagram_access_token', token);
      if (w.error) out.failed++; else out.renewed++;
      continue;
    }
    // のばせない：作って 24 時間たっていない鍵か、切れた鍵。読めるかで見分ける
    const alive = await instagramMedia(token, fetchImpl, 1);
    if (!alive.ok && alive.expired) { await dropToken(db, p.id, token); out.expired++; } else if (!alive.ok) out.failed++;
  }
  return out;
}
