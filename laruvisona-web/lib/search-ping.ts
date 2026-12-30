/*
  検索エンジンへ「このページが出た・変わった」と知らせる（IndexNow：Bing など。Google は対象外）。2026-12-31
  前は、公開したときのトップだけで、独自ドメインのサイトと、ブログの記事は知らせていなかった（larubot の「Web の返事 23」の 6 章で気づいた）。
  ・送る処理は lib/indexnow.ts の 1 か所。ここは「どのサイトの、どのページを」だけ
  ・独自ドメインのサイトも送れる：そのドメインにもこのサーバーが答えているので、鍵のファイル（/indexnow-key.txt）を返せる（proxy.ts）
  ・送らないサイト：公開していない・「検索結果に出さない」・閲覧パスワードつき
  ・同じページは 10 分に 1 回まで（決まり：https://www.indexnow.org/faq）
  送れなくても、公開や保存には影響しない（次に変わったときに、また送る）
*/
import { submitIndexNow, type IndexNowResult } from './indexnow';
import { canonicalBase } from './public-site-url';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
export type PingSite = { id?: string; slug?: string | null; custom_domain?: string | null; published?: boolean | null; settings_json?: unknown };
export type PingResult = IndexNowResult | { ok: false; reason: 'hidden' | 'recent' };
type Deps = { send?: typeof submitIndexNow; now?: number };
export const AGAIN_MS = 10 * 60_000, MAX_URLS = 100;
const recent = new Map<string, number>();
/** 試験用：送った控えを空にする */
export const forgetPings = (): void => recent.clear();

/** 検索に出してよいサイトか */
export function searchable(s: PingSite): boolean {
  const v = (s.settings_json && typeof s.settings_json === 'object' ? s.settings_json : {}) as Record<string, unknown>;
  return s.published === true && v.noIndex !== true && !(typeof v.sitePassword === 'string' && v.sitePassword.trim());
}
/** 住所（全部同じホスト）を送る。10 分のうちに送ったものは除く */
export async function pingUrls(urls: string[], d: Deps = {}): Promise<PingResult> {
  const now = d.now ?? Date.now();
  for (const [u, at] of recent) if (now - at >= AGAIN_MS) recent.delete(u);
  const list = [...new Set(urls.map((u) => new URL(u).href))].filter((u) => !recent.has(u)).slice(0, MAX_URLS);
  if (!list.length) return { ok: false, reason: 'recent' };
  for (const u of list) recent.set(u, now);
  const r = await (d.send ?? submitIndexNow)(new URL(list[0]).host, list);
  if (!r.ok) for (const u of list) recent.delete(u);
  return r;
}
/** お客さまのサイトの、いくつかのページ（'/'・'/post/…'・'/articles/…'・'/menu' など）を送る */
export async function pingPages(site: PingSite, paths: string[], d: Deps = {}): Promise<PingResult> {
  if (!searchable(site)) return { ok: false, reason: 'hidden' };
  const base = canonicalBase(site);
  return pingUrls(paths.map((p) => `${base}${p === '/' ? '' : p}`), d);
}

/**
 * 前の見回りのあとで、出た・直ったブログの記事を送る（10 分ごと。/api/cron/search-ping）。
 * 記事が出る道はいくつもある（画面から・時刻を決めて・自動の投稿・WordPress から）ので、道ごとに送らず、ここでまとめて拾う
 */
export async function sweepPosts(db: Db, since: Date, d: Deps = {}): Promise<{ posts: number; sites: number; sent: number; failed: number } | null> {
  const posts = await db.from('news_posts').select('id, site_id').eq('published', true).gte('updated_at', since.toISOString()).order('updated_at', { ascending: false }).limit(1000);
  if (posts.error) return null;
  const of = new Map<string, string[]>();
  for (const p of (posts.data ?? []) as Array<{ id: string; site_id: string | null }>) if (p.site_id) of.set(p.site_id, [...(of.get(p.site_id) ?? []), `/post/${p.id}`]);
  const out = { posts: posts.data?.length ?? 0, sites: of.size, sent: 0, failed: 0 };
  const ids = [...of.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const sites = await db.from('sites').select('id, slug, custom_domain, published, settings_json').in('id', ids.slice(i, i + 100));
    if (sites.error) return null;
    for (const s of (sites.data ?? []) as Array<PingSite & { id: string }>) {
      const r = await pingPages(s, of.get(s.id)!, d);
      if (r.ok) out.sent += r.count; else if (r.reason !== 'hidden' && r.reason !== 'recent') out.failed++;
    }
  }
  return out;
}
