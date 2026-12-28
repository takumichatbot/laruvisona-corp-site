/*
  使っている AI（ChatGPT・Claude・Muse など）が書いた記事を、下書きとして受け取る。2026-12-28
  ・貼る：どの AI でも。AI の書いた文をそのまま貼ると、題と本文に分けて、下書きにする
  ・つなぐ：道具を使える AI に、この会社のサイトだけの合言葉を渡す。できるのは「下書きに入れる・題の一覧を見る」だけ。公開・直す・消すはできない
      HTTP … POST /api/hp/drafts（Authorization: Bearer 合言葉）
      MCP  … /api/hp/mcp/<合言葉>（URL を登録するだけでつながる AI 向け。lib/affiliate/mcp.ts）
  ・合言葉は、作ったときに 1 回だけ見せる（こちらに残すのは、照らし合わせの印だけ）。作り直す・止めるは、いつでも
*/
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appOrigin } from '../public-site-url';
import { cleanIncomingText } from '../safe-markup';
import { cardMark, tableMark } from './article';
import { line, readAffiliate, type Affiliate } from './data';
import { htmlToMarkdown, looksHtml, splitTitle, trimAiTalk } from './html-md';
import { absorbIntoItems, AffRefusal, type Work } from './service';
import { changeAffiliate } from './store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const KEY = /^ldr_([0-9a-f]{32})_([A-Za-z0-9]{32})$/;
const uuidOf = (hex: string) => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export function newInboxKey(siteId: string): string {
  let s = '';
  while (s.length < 32) for (const b of randomBytes(48)) if (b < ABC.length * 4 && s.length < 32) s += ABC[b % ABC.length];
  return `ldr_${siteId.replace(/-/g, '').toLowerCase()}_${s}`;
}
export const draftsUrl = () => `${appOrigin()}/api/hp/drafts`;
export const mcpUrl = (key: string) => `${appOrigin()}/api/hp/mcp/${key}`;
/** AI に渡す文（そのままコピーして貼る） */
export const inboxWords = (key: string, siteName: string): string => `「${siteName}」の記事を書いたら、LARU の下書きの箱に入れてください。

送り先：POST ${draftsUrl()}
合言葉：Authorization: Bearer ${key}
中身（JSON）：{"title":"題","content":"本文（Markdown。見出しは ##）","category":"分類","from":"あなたの名前"}
GET で同じ住所を開くと、サイトのテーマ・もうある記事の題・登録してある商品が読めます。同じ話の記事は、書かないでください。

守ること
・私が話していない体験や感想・数字を作らない。分からない所は（ここに体験を書く）と残す
・「必ず」「いちばん」「治る」などの言い切りをしない
・広告のリンクは書かない。商品カードは、一覧にある印（[商品カード：…](#card-…)）を、1 行だけの段落で置く`;

export async function inboxOn(w: Work): Promise<{ key: string; url: string; mcp: string; words: string }> {
  if (!w.can.admin) throw new AffRefusal(403, 'つなぐ合言葉を作れるのは、会社の管理者だけです');
  const key = newInboxKey(w.siteId);
  const { data } = await w.db.from('sites').select('name').eq('id', w.siteId).eq(w.owner.column, w.owner.value).maybeSingle();
  if (!data) throw new AffRefusal(404, 'サイトが見つかりませんでした');
  const r = await changeAffiliate(w.db, w.siteId, w.owner, (cur) => (cur ? { ...cur, inbox: { hash: hash(key), at: w.now.toISOString() } } : null));
  if (!r.ok) throw new AffRefusal(r.status, r.error);
  if (!r.aff) throw new AffRefusal(409, '先に、テーマを決めてください');
  return { key, url: draftsUrl(), mcp: mcpUrl(key), words: inboxWords(key, String(data.name ?? '')) };
}
export async function inboxOff(w: Work): Promise<object> {
  if (!w.can.admin) throw new AffRefusal(403, 'つなぐ合言葉を止められるのは、会社の管理者だけです');
  const r = await changeAffiliate(w.db, w.siteId, w.owner, (cur) => (cur ? { ...cur, inbox: null } : null));
  if (!r.ok) throw new AffRefusal(r.status, r.error);
  return {};
}

export type OpenInbox = { site: { id: string; name: string; user_id: string | null }; aff: Affiliate };
/** 合言葉から、下書きを入れてよいサイトをさがす。違えば null（どこが違うかは返さない） */
export async function openInbox(db: Db, key: unknown): Promise<OpenInbox | null> {
  const m = typeof key === 'string' ? KEY.exec(key.trim()) : null;
  if (!m) return null;
  const { data, error } = await db.from('sites').select('id, name, user_id, settings_json').eq('id', uuidOf(m[1])).maybeSingle();
  if (error) throw new Error('inbox_unavailable');
  const aff = readAffiliate(data?.settings_json);
  if (!data || !aff?.inbox) return null;
  const a = Buffer.from(aff.inbox.hash, 'hex'), b = Buffer.from(hash(key as string), 'hex');
  return a.length === b.length && timingSafeEqual(a, b) ? { site: { id: data.id, name: data.name, user_id: data.user_id ?? null }, aff } : null;
}

export type DraftIn = { title?: unknown; content?: unknown; category?: unknown; from?: unknown; image_url?: unknown };
/** 下書きにする形（題と本文）。HTML で来たものは、LARU の記事の形に直す */
export function readDraft(v: DraftIn): { title: string; content: string; category: string; by: string; image: string } {
  const raw = trimAiTalk(cleanIncomingText(v.content, 100_000)), given = line(v.title, 160), html = looksHtml(raw);
  const body = html ? raw : splitTitle(raw), title = given || (typeof body === 'string' ? '' : body.title);
  // 題を別にもらったときは、本文の頭の同じ題だけを外す
  const content = typeof body === 'string' ? body : given && body.title.replace(/\s/g, '') !== given.replace(/\s/g, '') ? raw : body.content;
  const image = typeof v.image_url === 'string' && /^https:\/\/[^\s"'<>]{4,2000}$/.test(v.image_url) ? v.image_url : '';
  return { title, content: content.trim(), category: line(v.category, 80), by: line(v.from, 40), image };
}

/** 下書きを 1 本作る（公開はしない） */
export async function makeDraft(o: { db: Db; service: Db; siteId: string; userId: string | null; now: Date; absorb: (html: string, isHtml: boolean) => Promise<string>; draft: ReturnType<typeof readDraft> }): Promise<{ id: string; title: string }> {
  const d = o.draft;
  if (!d.title) throw new AffRefusal(400, '題を入れてください（1 行目に題を書くか、題の欄に入れてください）', 'title');
  if (Array.from(d.content).length < 20) throw new AffRefusal(400, '本文を入れてください', 'text');
  const html = looksHtml(d.content), taken = await o.absorb(d.content, html), content = html ? htmlToMarkdown(taken, { title: d.title }) : taken;
  const { data, error } = await o.service.from('news_posts').insert({
    site_id: o.siteId, user_id: o.userId, title: d.title, content, category: d.category || 'ブログ', image_url: d.image || null, published: false, published_at: o.now.toISOString(),
  }).select('id').single();
  if (error || !data) throw new AffRefusal(503, '下書きを保存できませんでした');
  await changeAffiliate(o.db, o.siteId, null, (cur) => {
    if (!cur) return null;
    const from: Affiliate['from'] = { ...cur.from, [String(data.id)]: { by: d.by || 'AI', at: o.now.toISOString() } };
    return { ...cur, from: Object.fromEntries(Object.entries(from).slice(-2000)) as Affiliate['from'] };
  });
  return { id: data.id, title: d.title };
}
/** 画面から：AI の書いた文を貼って、下書きにする */
export async function pasteDraft(w: Work, v: Record<string, unknown>): Promise<{ id: string; title: string }> {
  if (!w.can.write) throw new AffRefusal(403, 'この会社では閲覧のみの権限です。保存・変更はできません');
  const { data } = await w.db.from('sites').select('id').eq('id', w.siteId).eq(w.owner.column, w.owner.value).maybeSingle();
  if (!data) throw new AffRefusal(404, 'サイトが見つかりませんでした');
  return makeDraft({ db: w.db, service: w.service, siteId: w.siteId, userId: w.userId, now: w.now, draft: readDraft({ title: v.title, content: v.text, category: v.category, from: v.by }), absorb: async (s, html) => (await absorbIntoItems(w, s, { html })).content });
}
/** つないだ AI から（合言葉を確かめたあと） */
export async function inboxDraft(db: Db, box: OpenInbox, v: DraftIn, now: Date): Promise<{ id: string; title: string }> {
  const w: Work = { db, service: db, owner: { column: 'id', value: box.site.id }, userId: '', siteId: box.site.id, now, can: { write: true, admin: false } };
  return makeDraft({ db, service: db, siteId: box.site.id, userId: null, now, draft: readDraft(v), absorb: async (s, html) => (await absorbIntoItems(w, s, { html })).content });
}
/** つないだ AI に見せるもの：テーマ・もうある記事の題・登録してある商品（公開していない本文は渡さない） */
export async function inboxInfo(db: Db, box: OpenInbox) {
  const { data } = await db.from('news_posts').select('id, title, category, published').eq('site_id', box.site.id).order('published_at', { ascending: false }).limit(200);
  const a = box.aff;
  return {
    site: { name: box.site.name, theme: a.theme, reader: a.reader, about: a.about, writer: a.author.name },
    articles: ((data ?? []) as Array<{ title: string; category: string | null; published: boolean | null }>).map((p) => ({ title: p.title, category: p.category ?? '', state: p.published ? '公開中' : '下書き' })),
    products: a.items.slice(0, 200).map((it) => ({ name: it.name, note: it.note, mark: cardMark(it) })),
    tables: a.tables.map((t) => ({ title: t.title, mark: tableMark(t) })),
    rules: ['本人が話していない体験・感想・数字を作らない', '言い切り（必ず・いちばん・治る）をしない', '広告のリンクは書かず、商品の印（mark）を 1 行だけの段落で置く', '公開はできない。下書きに入れて、本人に確かめてもらう'],
  };
}
