/*
  HP：ブログ（Web の /laruHP/blog と同じ仕事）。2026-12-17
  一覧（公開中・未公開）→ 新規投稿・編集（タイトル・カテゴリ・公開日・本文・画像・公開する）・公開の切り替え・削除・AI記事生成。
  読み書きは、今ある API（/api/sites/[id]/posts・/api/posts/[postId]・/api/ai/blog-generate）をそのまま使う。言葉は Web の画面と同じ。
  公開する・公開中の記事を直すのは管理者だけ（member は下書き）。消すのは管理者だけ（API が止める。画面には、できる人にだけ出す）。
*/
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import type { ApiResult } from '../internal-api';
import {
  AppFail, doPath, fieldError, invalid, isUuid, notFound, oneLine, shortTime, tokyoYmd, toScreen, vBool, vText,
  type Action, type Block, type Field, type Row, type Screen,
} from '../wire';
import { AI_POST_LIMIT } from '@/lib/ai-post-count';
import { loadSite, planOf, siteIdOf, siteSummary } from './common';
import { placeNote } from './place';
import { widePhoto } from './photo-source';
import { AFF_VER, cardsOfPost } from './affiliate';
import { htmlToPost, postToHtml } from '@/lib/post-html';

type Post = {
  id: string; site_id: string; title: string; content: string | null; category: string | null; image_url: string | null;
  published: boolean | null; published_at: string | null; scheduled_at: string | null; created_at: string | null; updated_at: string | null;
};
/** AI記事生成を使えるプランと、月の件数（app/api/ai/blog-generate と同じ） */
const AI_MONTHLY = AI_POST_LIMIT;
const SHORT = 300;
/** 本文を、見えるまま（見出し・太字・箇条書き・写真）直せる欄にする版。前の版のアプリでは、いままでの文字だけの欄 */
const rich = (e: Env) => (e.ver ?? 1) >= AFF_VER;

async function postsOf(e: Env, site: string): Promise<Post[]> {
  const r = await e.api('GET', `/api/sites/${site}/posts?all=true`);
  if (r.status === 403 || r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '記事を読み込めませんでした');
  return Array.isArray(d.posts) ? d.posts as Post[] : [];
}
async function postOf(e: Env, site: string, id: string): Promise<Post> {
  if (!isUuid(id)) throw notFound('この記事は、見つかりませんでした。');
  const r = await e.api('GET', `/api/posts/${id}`);
  if (r.status === 404) throw notFound('この記事は、見つかりませんでした（消されたか、別のサイトのものです）。');
  const post = need(r, '記事を取得できませんでした').post as Post | undefined;
  if (!post || post.site_id !== site) throw notFound('この記事は、見つかりませんでした（消されたか、別のサイトのものです）。');
  return post;
}
/**
 * 公開日（年月日）。Web の画面と同じ扱い：選んだ日の 0 時（UTC）で保存し、保存してある日時の「日付の部分」を、その記事の公開日として出す
 * （日本の時刻でも同じ日になる）
 */
const dateOf = (iso: string | null | undefined) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) && !Number.isNaN(Date.parse(iso)) ? iso.slice(0, 10) : '');
const jaDate = (iso: string | null | undefined) => { const s = dateOf(iso); return s ? `${Number(s.slice(0, 4))}/${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : ''; };

async function listScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const [posts, plan] = await Promise.all([postsOf(e, site.id), planOf(e)]);
  const write = canWrite(e.ctx);
  const admin = isAdmin(e.ctx);
  const status = e.params.status === 'published' || e.params.status === 'draft' ? e.params.status : '';
  const shown = posts.filter((p) => !status || (status === 'published') === (p.published === true));
  const aiPlan = !!AI_MONTHLY[plan.plan ?? ''];
  const blocks: Block[] = [];
  const top: Action[] = [];
  if (write) top.push({ label: '記事を書く', style: 'primary', open: toScreen('hp.post', { site: site.id, id: 'new' }) });
  if (write && aiPlan) {
    top.push({ label: 'AI に下書きを頼む', method: 'POST', path: doPath('blog.generate', { site: site.id }), ai: true,
      input: [{ key: 'keyword', label: 'ねらうキーワード（任意）', type: 'text', max: 120, placeholder: '例：渋谷 美容室 髪質改善', help: '空のままなら、サイトの内容から AI が決めます。下書きとして保存します（公開はしません）。' }] });
  }
  if (top.length) blocks.push({ type: 'buttons', items: top });
  blocks.push(...placeNote(e, site, 'news'));
  if (write && !aiPlan) blocks.push({ type: 'note', tone: 'info', text: 'AI に記事の下書きを頼めるのは、HP + Bot + SEO プラン以上です。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  const items: Row[] = shown.map((p) => {
    const len = (p.content ?? '').length;
    const acts: Action[] = [];
    if (admin) {
      acts.push(p.published
        ? { label: '未公開に戻す', method: 'POST', path: doPath('blog.publish', { site: site.id, id: p.id, to: 'draft' }) }
        : { label: '公開する', method: 'POST', path: doPath('blog.publish', { site: site.id, id: p.id, to: 'published' }) });
      acts.push({ label: '削除', style: 'danger', method: 'DELETE', path: doPath('blog.delete', { site: site.id, id: p.id }),
        confirm: { title: 'この記事を削除しますか？', text: '削除した記事は、元に戻せません。', ok: '削除する' } });
    }
    return {
      id: p.id, title: p.title || '（タイトルなし）',
      // 予約してある下書きは、公開する日時を出す（予約は「カレンダー」で）
      sub: [p.category || null, !p.published && p.scheduled_at ? `${shortTime(p.scheduled_at)} に公開` : jaDate(p.published_at) || null, len < SHORT ? `本文 ${len} 字` : null].filter(Boolean).join('・') || undefined,
      badge: p.published ? { text: '公開中', tone: 'soft' as const } : p.scheduled_at ? { text: '予約', tone: 'solid' as const } : { text: '未公開', tone: 'line' as const },
      open: toScreen('hp.post', { site: site.id, id: p.id }),
      ...(acts.length ? { actions: acts } : {}),
    };
  });
  blocks.push({
    type: 'list', id: 'posts', items,
    filters: [{ key: 'status', label: '公開の状態', value: status, options: [{ value: '', label: 'すべて' }, { value: 'published', label: '公開中' }, { value: 'draft', label: '未公開' }] }],
    counts: { all: posts.length, published: posts.filter((p) => p.published).length },
    empty: posts.length ? '条件に合う記事は、ありません。' : '記事は、まだありません。「記事を書く」から始められます。公開すると、サイトの「お知らせ・記事の一覧」にならびます。',
  });
  return { screen: 'hp.blog', title: 'ブログ', sub: site.name, blocks };
}

async function postScreen(e: Env): Promise<Screen> {
  const site = siteIdOf(e);
  const creating = e.params.id === 'new';
  const p: Post | null = creating ? null : await postOf(e, site, e.params.id);
  if (creating) await siteSummary(e);            // この会社のサイトか（違えば「見つかりません」）
  const write = canWrite(e.ctx);
  const admin = isAdmin(e.ctx);
  // member：下書きは直せる。公開中の記事・公開の切り替えは管理者だけ
  const editable = write && (admin || !p?.published);
  const content = p?.content ?? '';
  const blocks: Block[] = [];
  if (p?.published && !admin) blocks.push({ type: 'note', tone: 'info', text: '公開中の記事を直すのは、会社の管理者だけができます。' });
  if (p && content.length < SHORT && editable) blocks.push({ type: 'note', tone: 'warn', text: `本文が ${content.length} 字です。記事は300字以上あると、検索で見つけてもらいやすくなります。` });
  const fields: Field[] = [
    { key: 'title', label: 'タイトル', type: 'text', value: p?.title ?? '', required: true, max: 160, placeholder: '記事のタイトル', readonly: !editable,
      help: '「地域の名前＋サービスの名前＋読むと分かること」の形だと、探している人に見つけてもらいやすくなります。' },
    { key: 'category', label: 'カテゴリ', type: 'text', value: p?.category ?? 'ブログ', max: 80, readonly: !editable },
    { key: 'published_at', label: '公開日', type: 'date', value: dateOf(p?.published_at) || tokyoYmd(e.now), readonly: !editable },
    rich(e) ? { key: 'body', label: '本文', type: 'richtext', value: postToHtml(content), readonly: !editable, ...(editable ? { help: 'もらった広告のコードを貼って保存すると、商品カードになります。' } : {}) }
      : { key: 'content', label: '本文', type: 'textarea', value: content, max: 100_000, placeholder: '記事の本文（省略可）', readonly: !editable },
    { key: 'image_url', label: '画像（省略可）', type: 'image', file_id: p?.image_url ?? null, url: p?.image_url && /^https:\/\//.test(p.image_url) ? p.image_url : null, accept: 'image/*', max_mb: 10, readonly: !editable, ...(editable ? widePhoto(null) : {}) },
    { key: 'published', label: '公開する', type: 'toggle', value: p?.published === true, readonly: !editable || !admin,
      help: admin ? 'オンにして保存すると、サイトのお知らせに出ます。' : '公開するのは、会社の管理者だけができます（下書きとして保存できます）。' },
  ];
  blocks.push({
    type: 'form', id: 'post', fields,
    ...(editable ? { submit: creating
      ? { label: '保存する', method: 'POST' as const, path: doPath('blog.create', { site }) }
      : { label: '保存する', method: 'PATCH' as const, path: doPath('blog.update', { site, id: p!.id }) } } : {}),
  });
  if (p && rich(e)) blocks.push(...await cardsOfPost(e, site, p.id, editable));
  if (p && admin) {
    blocks.push({ type: 'buttons', items: [{ label: '削除', style: 'danger', method: 'DELETE', path: doPath('blog.delete', { site, id: p.id }), then: 'back',
      confirm: { title: 'この記事を削除しますか？', text: '削除した記事は、元に戻せません。', ok: '削除する' } }] });
  }
  return {
    screen: 'hp.post', title: creating ? '記事を書く' : '記事を直す',
    sub: p ? `${p.published ? '公開中' : '未公開'}・最後の保存 ${shortTime(p.updated_at ?? p.created_at)}` : undefined,
    blocks,
  };
}

/* ── 操作 ── */
/** 入力の値を、今ある API の形にする（送られた項目だけ） */
function postBody(e: OpEnv, creating: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const title = vText(e.values, 'title');
  if (title !== undefined || creating) {
    const t = (title ?? '').trim();
    if (!t) throw fieldError('title', 'タイトルを入れてください。');
    if (t.length > 160) throw fieldError('title', '160 字までです。');
    body.title = t;
  }
  const html = vText(e.values, 'body'), content = html === undefined ? vText(e.values, 'content') : htmlToPost(html);
  if (content !== undefined) {
    if (content.trim().length > 100_000) throw fieldError(html === undefined ? 'content' : 'body', '100000 字までです。');
    body.content = content.trim() || null;
  }
  const category = vText(e.values, 'category');
  if (category !== undefined) {
    if (category.trim().length > 80) throw fieldError('category', '80 字までです。');
    body.category = category.trim() || null;
  }
  if ('image_url' in e.values) {
    const v = e.values.image_url;
    if (v === null || v === '') body.image_url = null;
    else if (typeof v === 'string' && v.length <= 2048) body.image_url = v;
    else throw fieldError('image_url', '画像を確かめてください。');
  }
  const day = vText(e.values, 'published_at');
  if (day !== undefined && day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw fieldError('published_at', '公開日を確かめてください。');
    body.published_at = day;
  }
  const published = vBool(e.values, 'published');
  if (published !== undefined) body.published = published;
  return body;
}
/** 今ある API の断り（入力の確かめ）を、項目ごとの文にする */
function refuse(r: ApiResult, fallback: string): never {
  const said = typeof r.data?.error === 'string' ? r.data.error as string : '';
  const key = /タイトル/.test(said) ? 'title' : /本文/.test(said) ? 'content' : /カテゴリ/.test(said) ? 'category' : /画像/.test(said) ? 'image_url' : /公開日時/.test(said) ? 'published_at' : null;
  if (r.status === 400 && key) throw fieldError(key, said);
  throw failFrom(r, fallback);
}

const ops: Module['ops'] = {
  'blog.create': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const r = await e.api('POST', `/api/sites/${site.id}/posts`, postBody(e, true));
      if (!r.ok) refuse(r, '記事を保存できませんでした');
      const id = r.data?.post?.id;
      return { message: r.data?.post?.published ? '公開しました。' : '下書きを保存しました。', ...(isUuid(id) ? { open: toScreen('hp.post', { site: site.id, id }) } : {}) };
    },
  },
  'blog.update': {
    method: 'PATCH',
    async run(e) {
      const site = siteIdOf(e);
      const p = await postOf(e, site, e.params.id);
      const body = postBody(e, false);
      if (!Object.keys(body).length) throw invalid('変更内容がありません。');
      const r = await e.api('PATCH', `/api/posts/${p.id}`, body);
      if (!r.ok) refuse(r, '記事を保存できませんでした');
      const now = r.data?.post?.published === true;
      return { message: now && !p.published ? '公開しました。' : !now && p.published ? '未公開に戻しました。' : '保存しました。' };
    },
  },
  'blog.publish': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const p = await postOf(e, site, e.params.id);
      const to = e.params.to === 'published';
      if (e.params.to !== 'published' && e.params.to !== 'draft') throw invalid('公開の状態を確かめてください。');
      // 公開するときは、公開日をきょうにする（Web の画面と同じ）
      const body: Record<string, unknown> = to ? { published: true, published_at: tokyoYmd(e.now) } : { published: false };
      need(await e.api('PATCH', `/api/posts/${p.id}`, body), to ? '公開できませんでした。' : '未公開に戻せませんでした。');
      return { message: to ? `「${oneLine(p.title, 30)}」を公開しました。` : '未公開に戻しました。' };
    },
  },
  'blog.delete': {
    method: 'DELETE',
    async run(e) {
      const site = siteIdOf(e);
      const p = await postOf(e, site, e.params.id);
      need(await e.api('DELETE', `/api/posts/${p.id}`), '記事を削除できませんでした');
      return { message: '削除しました。' };
    },
  },
  'blog.generate': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const keyword = (vText(e.values, 'keyword') ?? '').trim().replace(/[\r\n\t]+/g, ' ');
      if (keyword.length > 120) throw fieldError('keyword', '120 字までです。');
      const r = await e.api('POST', '/api/ai/blog-generate', { siteId: site.id, save: true, ...(keyword ? { keyword } : {}) });
      if (r.status === 429 && r.data?.upgradeRequired) throw new AppFail(429, typeof r.data.error === 'string' ? r.data.error : '今月、AI で作れる記事の数を使いきりました。', { code: 'limit_reached' });
      const d = need(r, 'AI が記事を書けませんでした');
      const id = d.postId;
      return { message: `「${oneLine(d.title, 30)}」を下書き保存しました`, ...(isUuid(id) ? { open: toScreen('hp.post', { site: site.id, id }) } : {}) };
    },
  },
};

export const blogModule: Module = { screens: { 'hp.blog': listScreen, 'hp.post': postScreen }, ops };
