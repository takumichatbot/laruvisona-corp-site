/*
  自動で投稿：決めた回が来たサイトの記事を作る（10 分ごと。/api/cron/auto-post）。2026-12-28（しくみは auto.ts）
  ・公開する時刻（scheduled_at）を入れるだけで、公開そのものは、いつもの予約の仕事（/api/cron/publish-scheduled）がする
  ・同じ回で 2 本作らない：はじめに「この回は、いま作っている」と書いてから始める。記事の番号も先に決めておき、途中で止まっても、次のときに同じ番号を見る
  ・話は、記事ができてから、ストックから外す（AI が答えないとき・上限のときは、残る）
*/
import { Resend } from 'resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { backgroundAi } from '../hp-account/background-ai';
import type { HpContext, HpDb } from '../hp-account/context';
import { emailOf } from '../hp-account/company-people';
import { mailFrom } from '../mail-from';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { notifySiteColumns, sendSiteAppPush, sendSiteWebPush, siteNotifyEmail, type NotifySite } from '../site-notify';
import { AUTO_KEY, autoNote, dueSlot, holdReason, nextSlot, readAuto, withMade, type AutoMade, type AutoPost, type Note, type StockItem } from './auto';
import { changeAuto } from './auto-store';
import { careWords } from './care';
import { composeStory, thinker, type Think } from './compose';
import { readAffiliate } from './data';
import { readStory, type Written } from './write';

export type AutoRun = { sites: number; due: number; draft: number; set: number; held: number; empty: number; failed: number; off: number; later: number; told: number };
type Site = NotifySite & { published: boolean | null };
export type Tell = (db: HpDb, site: Site, note: Note, o: { post: string; key: string }) => Promise<boolean>;
export type AutoDeps = { think?: (ctx: HpContext) => Think; tell?: Tell; /** いちどに作る数 */ at?: number };
const BUSY_MS = 15 * 60_000, TRIES = 3;

/* ── 知らせ：端末（アプリ・ブラウザ）へ。だれにも届かなければ、メール ── */
export function autoMail(site: { id: string; name: string }, note: Note, post: string): Mail {
  return buildMail(`【LARU HP】${note.title}（${site.name}）`, {
    head: 'LARU HP　自動で投稿', lead: note.body.split('\n').filter(Boolean), rows: [], button: { label: post ? '読む・直す' : '話を入れる', url: `${appOrigin()}/laruHP/affiliate?siteId=${site.id}${post ? `&post=${post}` : ''}` },
    after: ['曜日や時刻を変えるとき・止めるときは、「アフィリエイト」の画面の「自動で投稿」から。'], foot: ['このメールは、LARU HP が自動でお送りしています。', '株式会社LaruVisona', 'info@laruvisona.jp'],
  });
}
const tellPeople: Tell = async (hp, site, note, o) => {
  const db = hp as unknown as SupabaseClient, none = { sent: 0 };
  // open=auto：この印を知らない前の版のアプリは、HP のタブを開く
  const app = await sendSiteAppPush(db, site, { ...note, url: `/laru/hp?open=auto&site=${site.id}${o.post ? `&id=${o.post}` : ''}` }, 'article_ready').catch(() => none);
  const web = await sendSiteWebPush(db, site, { ...note, url: `/laruHP/affiliate?siteId=${site.id}${o.post ? `&post=${o.post}` : ''}`, tag: `auto-${site.id}` }).catch(() => none);
  if (app.sent + web.sent > 0) return true;
  const to = process.env.RESEND_API_KEY ? await siteNotifyEmail(db, site) : null;
  if (!to) return false;
  const m = autoMail(site, note, o.post), r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU HP'), to, subject: m.subject, text: m.text, html: m.html }, { idempotencyKey: o.key });
  if (r.error) console.error('[auto-post] 知らせのメールを送れませんでした', r.error.name);
  return !r.error;
};

/* ── 1 つのサイト ── */
type Turn = { slot: Date } & ({ go: true; story: StockItem; post: string; by: string } | { go: false; made: AutoMade });
/** 自分の番にする。ほかの所で作っている途中なら null */
async function takeTurn(db: HpDb, siteId: string, now: Date): Promise<{ turn: Turn; auto: AutoPost } | null> {
  const fresh = crypto.randomUUID();
  let turn: Turn | null = null;
  const r = await changeAuto(db, siteId, null, (a) => {
    turn = null;
    const slot = dueSlot(a, now); if (!slot) return null;
    const iso = slot.toISOString(), b = a.busy?.slot === iso ? a.busy : null, story = a.stock.find((x) => !x.short && readStory(x.story).ok);
    if (b?.at && now.getTime() - Date.parse(b.at) < BUSY_MS) return null;
    if (!story || (b?.tries ?? 0) >= TRIES) {
      const made: AutoMade = { slot: iso, topic: story?.story.topic ?? '', post: '', state: story ? 'failed' : 'empty', why: story ? 'ai' : '' };
      turn = { slot, go: false, made };
      return { ...a, busy: null, made: withMade(a.made, made), empty: story ? a.empty : a.empty + 1 };
    }
    turn = { slot, go: true, story, post: b?.post || fresh, by: a.by };
    return { ...a, busy: { slot: iso, at: now.toISOString(), tries: (b?.tries ?? 0) + 1, post: b?.post || fresh } };
  });
  if (!r.ok) throw new Error(r.error);
  return turn && r.wrote ? { turn, auto: r.auto } : null;
}
/** 作れなかった・休んだ回の控え。話は残す */
const giveUp = async (db: HpDb, siteId: string, made: AutoMade): Promise<AutoPost | null> => { const r = await changeAuto(db, siteId, null, (a) => (a.busy?.slot === made.slot ? { ...a, busy: null, made: withMade(a.made, made) } : null)); return r.ok && r.wrote ? r.auto : null; };
/** 次の見回りで、もう一度（作りはじめた印だけ外す） */
const later = (db: HpDb, siteId: string, slot: string) => changeAuto(db, siteId, null, (a) => (a.busy?.slot === slot ? { ...a, busy: { ...a.busy, at: '' } } : null));

async function one(db: HpDb, siteId: string, now: Date, o: Required<Pick<AutoDeps, 'think' | 'tell'>>, out: AutoRun): Promise<void> {
  for (let again = 0; again < 5; again++) {
    const t = await takeTurn(db, siteId, now);
    if (!t) return;
    const { turn } = t, iso = turn.slot.toISOString();
    const { data } = await db.from('sites').select(`${notifySiteColumns()}, published`).eq('id', siteId).maybeSingle(), site = data as unknown as Site | null;
    if (!site) return;
    const say = async (made: AutoMade, a: AutoPost, title = '') => {
      const note = autoNote({ state: made.state, why: made.why, title, slot: turn.slot, next: nextSlot(a, now), left: a.stock.length, site: site.name }, now);
      try { if (note && await o.tell(db, site, note, { post: made.post, key: `auto-${siteId}-${iso}-${made.post || made.state}` })) out.told++; } catch (e) { console.error('[auto-post] 知らせられませんでした', (e as Error)?.message?.slice(0, 120)); }
    };
    if (!turn.go) { out[turn.made.state === 'empty' ? 'empty' : 'failed']++; if (turn.made.state !== 'empty' || t.auto.empty <= 2) await say(turn.made, t.auto); return; }

    const { story, post } = turn, topic = story.story.topic ?? '', skip = async (state: 'failed' | 'off', why: AutoMade['why'], quiet: (a: AutoPost) => boolean) => {
      const a = await giveUp(db, siteId, { slot: iso, topic, post: '', state, why }); out[state]++;
      if (a && !quiet(a)) await say(a.made[0], a);
    };
    // 契約と、月の枠。頼んだ人が運営のときは、画面から押したときと同じく数えない
    const ai = await backgroundAi(db, site.company_public_id ?? '', { sub: turn.by, email: turn.by ? await emailOf(db, turn.by) : null });
    if (!ai.ok) {
      if (ai.why === 'unavailable') { await later(db, siteId, iso); out.later++; return; }
      // 同じ理由で続けて休むときは、1 回だけ知らせる
      await skip(ai.why === 'limit' ? 'failed' : 'off', ai.why === 'limit' ? 'limit' : '', (a) => ai.why !== 'limit' || a.made[1]?.why === 'limit'); return;
    }
    const auto = t.auto.mode === 'auto', live = ai.publish && site.published === true;
    if (auto && !live) { await skip('off', 'closed', (a) => a.made[1]?.why === 'closed'); return; }

    const { data: rows, error } = await db.from('news_posts').select('id, title, category').eq('site_id', siteId).order('published_at', { ascending: false }).limit(300);
    if (error) { await later(db, siteId, iso); out.later++; return; }
    const posts = (rows ?? []) as Array<{ id: string; title: string; category: string | null }>, before = posts.find((p) => p.id === post);
    let title = before?.title ?? '', state: AutoMade['state'] = 'draft', why: AutoMade['why'] = '';
    if (!before) {
      const aff = readAffiliate(site.settings_json); let w: Written | null;
      try { w = await composeStory(o.think(ai.ctx), { site: site.name, aff, categories: posts.map((p) => p.category ?? ''), story: story.story, items: story.items }); }
      catch (e) { console.error('[auto-post] 記事を作れませんでした', (e as Error)?.message?.slice(0, 160)); await later(db, siteId, iso); out.later++; return; }
      if (!w) {
        // この話だけでは、記事にならない：印を付けて残し、次の話へ
        const r = await changeAuto(db, siteId, null, (a) => (a.busy?.slot === iso ? { ...a, busy: null, stock: a.stock.map((x) => (x.id === story.id ? { ...x, short: true as const } : x)) } : null));
        if (r.ok && r.auto.stock.some((x) => !x.short)) continue;
        const a = await changeAuto(db, siteId, null, (cur) => ({ ...cur, made: withMade(cur.made, { slot: iso, topic, post: '', state: 'failed', why: 'story' }) }));
        out.failed++; if (a.ok) await say(a.auto.made[0], a.auto); return;
      }
      const titles = posts.map((p) => p.title), norm = (x: string) => x.normalize('NFKC').replace(/\s/g, '');
      title = w.titles.find((x) => !titles.some((y) => norm(y) === norm(x))) ?? w.titles[0];
      if (auto) { why = holdReason({ title, chars: Array.from(w.content.replace(/\[[^\]\n]*\]\([^)\s]*\)|[#*_`>\-\s]/g, '')).length, dropped: w.dropped, care: careWords(title, w.content).length > 0 }, { titles, admin: story.admin, live }); state = why ? 'held' : 'set'; }
      const photo = story.photo || (aff?.items.find((x) => story.items.includes(x.id) && x.photo)?.photo ?? '');
      const row = { id: post, site_id: siteId, user_id: story.by || turn.by || null, title, content: w.content, category: w.category, image_url: photo || null, published: false, published_at: (state === 'set' ? turn.slot : now).toISOString(), scheduled_at: state === 'set' ? iso : null };
      let made = await db.from('news_posts').insert(row);
      if (made.error && (made.error as { code?: string }).code === '23503') made = await db.from('news_posts').insert({ ...row, user_id: null }); // 話を入れた人が、もういない
      if (made.error) { console.error('[auto-post] 記事を保存できませんでした', made.error.message?.slice(0, 120)); await later(db, siteId, iso); out.later++; return; }
    } else { const { data: p } = await db.from('news_posts').select('scheduled_at').eq('id', post).maybeSingle(); state = (p as { scheduled_at?: string | null } | null)?.scheduled_at ? 'set' : auto ? 'held' : 'draft'; }

    // 作っているあいだに、止めた・ひと押しに替えた：公開はしない
    let stopped = false;
    const done = await changeAuto(db, siteId, null, (a) => {
      stopped = state === 'set' && a.mode !== 'auto';
      return { ...a, busy: null, empty: 0, stock: a.stock.filter((x) => x.id !== story.id), made: withMade(a.made, { slot: iso, topic, post, state: stopped ? 'draft' : state, why: stopped ? 'stop' : why }) };
    });
    if (stopped) await db.from('news_posts').update({ scheduled_at: null }).eq('id', post).eq('published', false);
    if (!done.ok) { console.error('[auto-post] 控えを書けませんでした', done.status); return; }
    out[stopped ? 'draft' : (state as 'draft' | 'set' | 'held')]++;
    await say(done.auto.made[0], done.auto, title);
    return;
  }
}

/** 決めた回が来たサイトを、順に。1 つがだめでも、ほかは進む */
export async function autoPostRun(db: HpDb, now: Date, deps: AutoDeps = {}): Promise<AutoRun> {
  const out: AutoRun = { sites: 0, due: 0, draft: 0, set: 0, held: 0, empty: 0, failed: 0, off: 0, later: 0, told: 0 }, due: string[] = [];
  // 話の中身は読まない（ためた話は長いので、回が来たサイトの分だけを、あとで読む）
  const part = (k: string, text = false) => `${k}:data->${AUTO_KEY}->${text ? '>' : ''}${k}`;
  for (let from = 0; ; from += 500) {
    const { data, error } = await db.from('sites').select(`id, ${['mode', 'since'].map((k) => part(k, true)).join(', ')}, ${['days', 'hour', 'made', 'busy'].map((k) => part(k)).join(', ')}`).in(`data->${AUTO_KEY}->>mode`, ['tap', 'auto']).order('id').range(from, from + 499);
    if (error) throw new Error(`sites ${error.message}`);
    const rows = (data ?? []) as unknown as Array<{ id: string }>;
    out.sites += rows.length;
    for (const r of rows) if (dueSlot(readAuto({ [AUTO_KEY]: r }), now)) due.push(r.id);
    if (rows.length < 500) break;
  }
  out.due = due.length;
  const o = { think: deps.think ?? thinker, tell: deps.tell ?? tellPeople };
  await Promise.all(Array.from({ length: Math.min(deps.at ?? 3, due.length) }, async () => { for (let id = due.shift(); id; id = due.shift()) try { await one(db, id, now, o, out); } catch (e) { out.later++; console.error('[auto-post] 途中で止まりました', (e as Error)?.message?.slice(0, 160)); } }));
  return out;
}
