/*
  HP：アフィリエイト（Web の /laruHP/affiliate と同じ仕事）。2026-12-28（オーナーが見た画像の形）
  道しるべ（7 つ）→ テーマ → 話を記事に → 独自ドメイン → 広告の会社に登録 → リンクを貼る → 育てる。リンク・比べる表・下書きの箱・WordPress も、アプリだけで全部できる。
  読み書きは /api/sites/[id]/affiliate・記事は /api/posts・AI は /api/ai/affiliate をそのまま使う（権限・上限も、その口が決める）。言葉は Web の画面と同じ。
  メニューに出すのは、画面の記述の版 7 から（AFF_VER。商品カードの節を、アプリのプレビューが描けるのが版 7 から）
*/
import { ASPS, aspById } from '@/lib/affiliate/asp';
import { slotText } from '@/lib/affiliate/auto';
import type { AdItem } from '@/lib/affiliate/data';
import type { StepKey } from '@/lib/affiliate/roadmap';
import type { AffPost, AffView } from '@/lib/affiliate/service';
import { BLOG_LOOKS, dressBlog, lookNow, toneOf, type BlogLook } from '@/lib/affiliate/looks';
import { introOf, starterSite } from '@/lib/affiliate/starter';
import { STORY, STORY_KEYS, type Idea, type NextIdea } from '@/lib/affiliate/write';
import { failFrom, need, type Env, type Module, type OpEnv } from '../registry';
import type { ApiResult } from '../internal-api';
import { AppFail, count, doPath, escapeHtml, fieldError, invalid, isUuid, notFound, oneLine, shortTime, toScreen, vItems, vList, vText, type Action, type Block, type Done, type Field, type Row, type Screen } from '../wire';
import { appOrigin } from '@/lib/public-site-url';
import { pagesFromBlocksJson } from '@/lib/site-export';
import type { SEOSettings } from '@/types/laruHP';
import { autoRow } from './auto';
import { siteIdOf, siteSummary } from './common';
import { widePhoto } from './photo-source';

export const AFF_VER = 7;
type V = AffView & { can: { write: boolean; admin: boolean }; partner?: boolean };
type Body = Record<string, unknown>;
const path = (e: Env) => `/api/sites/${siteIdOf(e)}/affiliate`;
export async function viewOf(e: Env): Promise<V> { return need(await e.api('GET', path(e)), 'アフィリエイトの様子を読み込めませんでした。') as V; }
/** 直す口を呼ぶ。だめな欄（field）は、画面の項目の名前（keys）に直して、その下に文を出す */
export async function act(e: OpEnv, op: string, body: Body = {}, keys: Record<string, string> = {}): Promise<Body> {
  const r = await e.api('POST', path(e), { op, ...body });
  if (!r.ok) refuse(r, keys);
  return (r.data ?? {}) as Body;
}
function refuse(r: ApiResult, keys: Record<string, string>): never {
  const d = (r.data ?? {}) as { error?: string; field?: string; key?: string }, key = keys[d.field ?? d.key ?? ''];
  if (key && d.error) throw fieldError(key, d.error);
  throw failFrom(r);
}
export async function ai<T>(e: OpEnv, kind: string, body: Body, keys: Record<string, string> = {}): Promise<T> {
  const r = await e.api('POST', '/api/ai/affiliate', { kind, ...body });
  if (!r.ok) refuse(r, keys);
  return r.data as T;
}
const shops = (it: AdItem) => [...new Set(it.shops.map((x) => aspById(x.asp).name))].join('・');
const usedText = (u: AffView['used'][string] | undefined) => [u?.posts.length ? `記事 ${u.posts.length} 本` : '', u?.tables.length ? `比べる表 ${u.tables.length} つ` : '', u?.pages ? `ページ ${u.pages} つ` : ''].filter(Boolean).join('・') || 'まだ使っていません';
const itemOf = (v: V, id: string | undefined): AdItem => { const it = v.aff.items.find((x) => x.id === id); if (!it) throw notFound('この商品は、見つかりませんでした（消されています）。'); return it; };
const postChoices = (v: V, o: { without?: string[] } = {}) => v.posts.filter((p) => (v.can.admin || !p.published) && !o.without?.includes(p.id)).slice(0, 200).map((p) => ({ value: p.id, label: p.published ? p.title : `${p.title}（下書き）` }));
const careText = (c: unknown) => (Array.isArray(c) ? (c as Array<{ found: string; say: string }>).map((x) => `「${x.found}」… ${x.say}`).join('\n') : '');
const gone = (it: AdItem) => it.check?.state === 'gone';

/* ── はじめ：道しるべ ── */
const HELP: Record<StepKey, { text: string; go: string }> = {
  theme: { text: '好きなことや、長く使っている物から決めます。思いつかないときは、AI が案を出します。', go: 'テーマを決める' },
  site: { text: '制作スタジオで、サイトの形を用意します。', go: 'サイトの形を作る' },
  posts: { text: '使ってみた話を、短い言葉で入れてください。AI が、読みやすい記事に整えます。', go: '使ってみた話を、記事にする' },
  domain: { text: '自分だけの住所（例：hitori-daidokoro.com）です。広告の会社に登録するときにも聞かれます。', go: '独自ドメインをつなぐ' },
  asp: { text: '登録で聞かれることは、コピーできる形で用意してあります。どれも無料です。', go: '登録する所を見る' },
  links: { text: '広告の会社の画面で、すすめたい商品の「広告リンク」をもらって、ここに貼ります。', go: 'もらったリンクを貼る' },
  grow: { text: '押された数を見ながら、記事を増やします。', go: '次に書く記事を決める' },
};
async function homeScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = siteIdOf(e), write = v.can.write, p = { site };
  const open: Record<StepKey, Action['open']> = {
    theme: toScreen('hp.aff.theme', p), site: { native: 'hp.editor', id: site }, posts: toScreen('hp.aff.story', p), domain: toScreen(v.site.domain ? 'hp.publish' : 'hp.domain', p), asp: toScreen('hp.aff.join', p), links: toScreen('hp.aff.paste', p), grow: toScreen('hp.aff.next', p),
  };
  const blocks: Block[] = [];
  if (v.road.now) blocks.push({ type: 'steps', title: `7 つのうち ${v.road.done} つ、終わりました`, items: v.road.steps.map((x) => ({
    title: x.title, done: x.done, text: x.key === v.road.now ? [x.said ? `${x.text}。` : '', HELP[x.key].text].filter(Boolean).join('\n') : x.text,
    ...(x.key === v.road.now && write ? { action: { label: x.key === 'domain' && v.site.domain ? '公開の準備を見る' : HELP[x.key].go, style: 'primary' as const, open: open[x.key] } } : {}),
  })) });
  const bad = v.aff.items.filter(gone).length, some = v.aff.items.length + v.posts.length > 0;
  if (write) blocks.push({ type: 'buttons', items: [{ label: 'リンクを貼る', ...(v.road.now ? {} : { style: 'primary' as const }), open: toScreen('hp.aff.paste', p) }, { label: '使ってみた話を、記事にする', open: toScreen('hp.aff.story', p) }] });
  if (some) blocks.push({ type: 'stats', items: [
    { label: `読まれた数（${v.stats.days} 日）`, value: count(v.stats.views), open: toScreen('hp.aff.posts', p) }, { label: 'リンクが押された数', value: count(v.stats.clicks), open: toScreen('hp.aff.items', { ...p, sort: 'clicks' }) },
    { label: '押された割合', value: v.stats.views ? `${(Math.round((v.stats.clicks / v.stats.views) * 1000) / 10).toFixed(1)}%` : '―' }, { label: '直したほうがよいリンク', value: count(bad), ...(bad ? { open: toScreen('hp.aff.items', { ...p, show: 'gone' }) } : {}) },
  ] });
  if (!v.live && v.aff.items.length) blocks.push({ type: 'note', tone: 'warn', text: '独自ドメインで公開すると、広告がサイトに出ます。それまでは、登録と下書きだけできます。', ...(write ? { action: { label: v.site.domain ? '公開の準備を見る' : '独自ドメインをつなぐ', open: open.domain } } : {}) });
  const row = (id: string, title: string, sub: string, screen: string, badge?: string): Row => ({ id, title, sub, open: toScreen(screen, p), ...(badge ? { badge: { text: badge, tone: 'line' as const } } : {}) });
  blocks.push({ type: 'list', id: 'work', title: '毎日の仕事', items: [
    row('items', '商品とリンク', v.aff.items.length ? `${v.aff.items.length} つ。1 回直すと、使っている記事が全部替わります` : 'もらったリンクが、ここにならびます', 'hp.aff.items', bad ? `直す ${bad}` : undefined),
    row('posts', '記事', v.posts.length ? `${v.posts.length} 本。読まれた数・押された数` : 'まだ、記事がありません', 'hp.aff.posts'),
    row('tables', '比べる表', v.aff.tables.length ? `${v.aff.tables.length} つ` : '使った物を、同じ見方で比べる', 'hp.aff.tables'),
    await autoRow(v),
    row('next', '次に書くとよい記事', '読まれた記事と、検索された言葉から考える', 'hp.aff.next'),
  ] });
  blocks.push({ type: 'list', id: 'set', title: '用意すること', items: [
    row('theme', 'テーマ', v.aff.theme || 'まだ決めていません', 'hp.aff.theme'),
    ...(v.site.blog && write ? [row('looks', '見た目', v.site.lookName ? `いまは「${v.site.lookName}」。10 種類から替えられます` : '10 種類から選べます', 'hp.aff.looks')] : []),
    row('join', '広告の会社', Object.keys(v.aff.asp).filter((k) => k !== 'other' && k !== 'laru').map((k) => aspById(k).name).join('・') || '登録する所・登録のときに聞かれること', 'hp.aff.join'),
    row('profile', '書いている人', v.aff.author.name || '記事の横に出ます', 'hp.aff.profile'),
    row('inbox', '使っている AI から、下書きを受け取る', v.aff.inbox ? 'つながっています' : 'Muse・ChatGPT・Claude などが書いた記事を、下書きに入れる', 'hp.aff.inbox'),
    row('move', 'WordPress から移す', v.aff.wp ? `${count(v.aff.wp.total)} 本のうち、${count(v.aff.wp.done)} 本` : '記事と写真・商品のリンクを、下書きとして入れる', 'hp.aff.move', v.aff.wp?.state === 'run' ? '移しています' : undefined),
    row('ask', '分からない所を、AI に聞く', '独自ドメインって何？　など', 'hp.aff.ask'),
  ] });
  const reports = ASPS.filter((a) => a.report && (v.aff.asp[a.id] || v.aff.items.some((x) => x.shops.some((y) => y.asp === a.id))));
  if (reports.length) blocks.push({ type: 'list', id: 'reports', title: '売れた数と報酬を見る', items: reports.map((a) => ({ id: a.id, title: a.name, open: { url: a.report! } })) }, { type: 'text', text: '売れた数と報酬は、広告の会社の画面で見られます。LARU で分かるのは、押された数までです。' });
  if (!v.road.now && !some) blocks.push({ type: 'text', text: '報酬は、人によって大きく違います。はじめの数か月は、0 円のことも多いです。' });
  return { screen: 'hp.aff', title: 'アフィリエイト', sub: v.site.name, blocks };
}

/* ── テーマ・サイトを作る ── */
const THEME_FIELDS = (theme: string, reader: string, write: boolean): Field[] => [
  { key: 'theme', label: '何の話を書きますか', type: 'text', value: theme, max: 80, required: true, placeholder: '例：一人暮らしの台所道具', help: '読む人が「自分のことだ」と思えるくらい、狭いほうが続きます。', readonly: !write },
  { key: 'reader', label: 'だれに向けて書きますか（省略可）', type: 'text', value: reader, max: 80, placeholder: '例：はじめて一人暮らしをする人', readonly: !write },
];
const askIdeas = (e: Env, back: string): Action => ({ label: '思いつかないときは、AI と決める', method: 'POST', path: doPath('aff.ideas', { site: e.params.site, back }), ai: true,
  input: [{ key: 'likes', label: '好きなこと・長く使っている物・毎日していること', type: 'textarea', max: 600, required: true, placeholder: '例：一人暮らし 6 年目。鉄のフライパンと器が好き。毎朝、弁当を作っている', help: '1 つでも大丈夫です。くわしいほど、合う案が出ます。' }] });
async function themeScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), write = v.can.write;
  return { screen: 'hp.aff.theme', title: 'テーマを決める', sub: v.site.name, blocks: [
    ...(write ? [{ type: 'buttons', items: [askIdeas(e, 'theme')] } as Block] : []),
    { type: 'form', id: 'theme', fields: THEME_FIELDS(e.params.theme ?? v.aff.theme, e.params.reader ?? v.aff.reader, write), ...(write ? { submit: { label: 'これで決める', method: 'POST' as const, path: doPath('aff.theme', { site: v.site.id }) } } : {}) },
  ] };
}
async function makeScreen(e: Env): Promise<Screen> {
  return { screen: 'hp.aff.make', title: 'アフィリエイトのサイトを作る', blocks: [
    { type: 'text', text: '使っている物の話を記事にして、広告の会社でもらったリンクを貼ります。読んだ人がそのリンクから買うと、広告の会社から報酬が振り込まれます。\n形は、こちらで用意します。文も色も、あとから全部直せます。' },
    { type: 'buttons', items: [askIdeas(e, 'make')] },
    { type: 'form', id: 'make', fields: [
      ...THEME_FIELDS(e.params.theme ?? '', e.params.reader ?? '', true),
      { key: 'name', label: 'サイトの名前', type: 'text', value: e.params.name ?? '', max: 60, required: true, placeholder: '例：ひとりの台所' },
      { key: 'who', label: '書く人の名前（省略可）', type: 'text', max: 40, placeholder: '例：mio', help: '本名でなくて大丈夫です。' },
    ], submit: { label: 'この内容で作る', method: 'POST', path: doPath('aff.make') } },
    { type: 'text', text: '見た目は、次の画面で選びます（10 種類）。\n無料で作れます。公開と独自ドメインには、有料のプランが要ります。報酬は、人によって大きく違います。はじめの数か月は、0 円のことも多いです。' },
  ] };
}

/* ── 見た目を替える（着せ替え。lib/affiliate/looks.ts） ── */
type SiteIn = { site: { id: string; name: string; published?: boolean; blocks_json: unknown; seo_json: unknown; settings_json: Record<string, unknown> | null }; content_version?: string; unpublished_changes?: unknown };
const siteOf = async (e: Env, ask = ''): Promise<SiteIn> => need(await e.api('GET', `/api/sites/${siteIdOf(e)}${ask}`), 'サイトを読み込めませんでした。') as SiteIn;
const lookPicture = (file: string) => `${appOrigin()}/studio/blog-looks/${file}.webp`;
async function looksScreen(e: Env): Promise<Screen> {
  const { site } = await siteOf(e), now = lookNow(site.settings_json), first = e.params.first === '1';
  return { screen: 'hp.aff.looks', title: '見た目を選ぶ', sub: site.name, blocks: [
    { type: 'text', text: '記事と文は、そのままです。いつでも、元にも別の見た目にも替えられます。' },
    { type: 'image', url: lookPicture('all'), alt: '10 種類の見た目の見本。上から、あたたかい・雑誌、写真・日記、新聞・くらべる、夜・ポップ、すっきり・やわらかい' },
    { type: 'list', id: 'looks', items: BLOG_LOOKS.map((l) => ({ id: l.id, title: l.name, sub: l.say, ...(now?.look.id === l.id ? { badge: { text: 'いま', tone: 'soft' as const } } : {}), open: toScreen('hp.aff.look', { site: site.id, look: l.id }) })) },
    ...(first ? [{ type: 'buttons', items: [{ label: 'このまま、次へ進む', open: toScreen('hp.aff', { site: site.id }) }] } as Block] : []),
  ] };
}
const pickLook = (e: Env): BlogLook => { const l = BLOG_LOOKS.find((x) => x.id === e.params.look); if (!l) throw notFound('この見た目は、見つかりませんでした。'); return l; };
async function lookScreen(e: Env): Promise<Screen> {
  const [{ site, unpublished_changes: more }, v] = await Promise.all([siteOf(e, '?changes=1'), viewOf(e)]), look = pickLook(e), now = lookNow(site.settings_json), same = now?.look.id === look.id;
  const tone = toneOf(look, e.params.tone ?? (same ? now.tone.id : '')), is = same && now.tone.id === tone.id, live = site.published === true && v.can.admin, go = (publish: string) => doPath('aff.look', { site: site.id, look: look.id, tone: tone.id, publish });
  return { screen: 'hp.aff.look', title: look.name, sub: site.name, blocks: [
    { type: 'text', text: look.say },
    { type: 'tabs', key: 'tone', label: '色', value: tone.id, options: look.tones.map((t) => ({ value: t.id, label: t.name })) },
    { type: 'image', url: lookPicture(`${look.id}.${tone.id}`), alt: `「${look.name}」の見本。左がトップ、右が記事のページ` },
    ...(is ? [{ type: 'note', tone: 'ok', text: 'いまは、この見た目です。' } as Block] : v.can.write ? [
      ...(live && more === true ? [{ type: 'note', tone: 'info', text: 'まだ公開していない、ほかの直しもあります。公開し直すと、一緒に出ます。' } as Block] : []),
      { type: 'buttons', items: live ? [{ label: 'この見た目で公開し直す', style: 'primary', method: 'POST', path: go('1') }, { label: '保存だけする', method: 'POST', path: go('0') }] : [{ label: 'この見た目にする', style: 'primary', method: 'POST', path: go('0') }] } as Block,
    ] : []),
  ] };
}

/* ── 話を記事に・次に書く記事・質問 ── */
async function storyScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), topic = (e.params.topic ?? '').slice(0, 80);
  if (!v.can.write) return { screen: 'hp.aff.story', title: '使ってみた話を、記事にする', sub: v.site.name, blocks: [{ type: 'note', tone: 'info', text: 'この会社では、見るだけの権限です。' }] };
  return { screen: 'hp.aff.story', title: '使ってみた話を、記事にする', sub: v.site.name, blocks: [
    { type: 'text', text: '短い言葉のままで大丈夫です。AI が、読みやすい記事に整えて、下書きに入れます。話していないことは、記事に書きません。' },
    { type: 'form', id: 'story', fields: [
      ...STORY_KEYS.map((k): Field => ({ key: k, label: `${STORY[k].label}${STORY[k].need ? '' : '（省略可）'}`, max: STORY[k].max, required: STORY[k].need, placeholder: STORY[k].example, ...(STORY[k].help ? { help: STORY[k].help } : {}), ...(k === 'topic' ? { type: 'text' as const, value: topic } : { type: 'textarea' as const }) })),
      ...(v.aff.items.length ? [{ key: 'items', label: '話に出てくる商品（省略可）', type: 'multi' as const, help: '選ぶと、その話の下に商品カードが入ります。', options: v.aff.items.slice(0, 60).map((x) => ({ value: x.id, label: x.name })) }] : []),
    ], submit: { label: '記事にしてもらう', method: 'POST', path: doPath('aff.write', { site: v.site.id }), ai: true } },
  ] };
}
const nextBlocks = (e: Env, list: NextIdea[] | null, searched = true): Block[] => [
  ...(list ? [{ type: 'list', id: 'next', items: list.map((x, i) => ({ id: `n${i}`, title: x.title, sub: x.why, open: toScreen('hp.aff.story', { site: siteIdOf(e), topic: x.title }) })) } as Block] : [{ type: 'text', text: '読まれた記事と、検索された言葉から、次に書くとよい記事を考えます。' } as Block]),
  ...(list && !searched ? [{ type: 'note', tone: 'info', text: 'Google の検索の数をつなぐと、さがしている人の多い言葉からも考えられます。', action: { label: '検索の数をつなぐ', open: toScreen('hp.gsc') } } as Block] : []),
  { type: 'buttons', items: [{ label: list ? '別の案を出す' : '案を出す', ...(list ? {} : { style: 'primary' as const }), method: 'POST', path: doPath('aff.next', { site: siteIdOf(e) }), ai: true }] },
];
const nextScreen = async (e: Env, list: NextIdea[] | null = null, searched = true): Promise<Screen> => ({ screen: 'hp.aff.next', title: '次に書くとよい記事', sub: (await siteSummary(e)).name, blocks: nextBlocks(e, list, searched) });
const askScreen = (q = '', a = ''): Screen => ({ screen: 'hp.aff.ask', title: '分からない所を、AI に聞く', blocks: [
  ...(a ? [{ type: 'talk', messages: [{ who: 'staff', text: q, by: 'わたし' }, { who: 'ai', text: a }] } as Block] : []),
  { type: 'form', id: 'ask', fields: [{ key: 'question', label: a ? 'つづけて聞く' : '聞きたいこと', type: 'textarea', max: 300, required: true, placeholder: '例：独自ドメインって何？' }], submit: { label: '聞く', method: 'POST', path: doPath('aff.ask'), ai: true } },
  { type: 'text', text: 'パスワードや口座の番号は、ここに書かないでください。' },
] });

/* ── 広告の会社 ── */
async function joinScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, list = ASPS.filter((a) => a.join), joined = list.filter((a) => v.aff.asp[a.id]).length, write = v.can.write;
  const about = v.aff.about || introOf(v.aff.theme, v.aff.reader);
  const row = (a: (typeof list)[number]): Row => ({ id: a.id, title: a.name, sub: a.join!.sub, ...(v.aff.asp[a.id] ? { badge: { text: '登録ずみ', tone: 'soft' as const } } : {}), open: { url: a.join!.url } });
  return { screen: 'hp.aff.join', title: '広告の会社に登録する', sub: v.site.name, blocks: [
    { type: 'text', text: '登録は、どれも無料です。まず 2 つで十分です。会社の名前を押すと、登録の画面が開きます。' },
    ...(v.live ? [] : [{ type: 'note', tone: 'info', text: '先に、独自ドメインで公開しておくと、登録がすすみやすくなります（サイトの URL を聞かれます）。' } as Block]),
    { type: 'copy', title: '登録のときに聞かれること', label: 'サイトの名前', text: v.site.name },
    { type: 'copy', label: 'サイトの URL', text: v.site.url },
    ...(about ? [{ type: 'copy', label: 'サイトの紹介', text: about } as Block] : []),
    ...(write ? [{ type: 'buttons', items: [{ label: '紹介の文を直す', method: 'POST', path: doPath('aff.about', { site }), input: [{ key: 'about', label: 'サイトの紹介', type: 'textarea', value: about, max: 300, required: true, help: 'どんな人が、何の話を書いているサイトか。' }] }] } as Block] : []),
    { type: 'list', id: 'asps', title: '登録する所', items: list.filter((a) => !a.join!.more || v.aff.asp[a.id]).map(row) },
    { type: 'list', id: 'more', title: 'ほかの会社', items: list.filter((a) => a.join!.more && !v.aff.asp[a.id]).map(row) },
    { type: 'list', id: 'laru', items: v.partner ? [{ id: 'laru', title: 'LARU の紹介', sub: 'このサイトを作っている LARU を紹介するときのリンク', open: toScreen('hp.partner') }] : [] },
    ...(write ? [{ type: 'form', id: 'joined', title: '登録できたら', fields: [{ key: 'asp', label: '登録できた会社', type: 'multi', value: list.filter((a) => v.aff.asp[a.id]).map((a) => a.id), options: list.map((a) => ({ value: a.id, label: a.name })), help: '選んで保存すると、次へ進みます。' }], submit: { label: '保存する', method: 'POST', path: doPath('aff.join', { site }) } } as Block] : []),
    ...(write && joined && v.road.now === 'asp' ? [{ type: 'buttons', items: [{ label: '1 つで、次へ進む', style: 'primary', method: 'POST', path: doPath('aff.joined', { site }) }] } as Block] : []),
    { type: 'note', tone: 'info', text: 'パスワードや口座の番号は、広告の会社の画面だけに入れてください。LARU には入れません。' },
    { type: 'text', text: '登録したら、その会社の画面で、すすめたい商品をさがして「広告リンク」をもらいます。商品ごとに申し込みが要る会社もあります。登録は、18 歳からの会社が多くあります。楽天は、18 歳より下でも、保護者の同意があれば登録できます。' },
  ].filter((b) => b.type !== 'list' || (b as { items: Row[] }).items.length) as Block[] };
}

/* ── リンクを貼る・商品 ── */
const PASTE: Field = { key: 'text', label: '広告の会社でもらったリンク', type: 'textarea', max: 60_000, required: true, placeholder: '<a href="https://px.a8.net/…">商品の名前</a>', help: 'もらったコード（<a href=… で始まる文字）でも、URL だけでも大丈夫です。いくつでも、まとめて貼れます。' };
async function pasteScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), posts = postChoices(v), first = posts[0]?.value ?? '';
  return { screen: 'hp.aff.paste', title: 'もらったリンクを貼る', sub: v.site.name, blocks: [
    { type: 'text', text: '貼るだけで、商品カードになります。名前・ひとこと・写真は、次の画面で整えられます。' },
    { type: 'form', id: 'paste', fields: [PASTE, { key: 'name', label: '商品の名前（省略可）', type: 'text', max: 80, placeholder: '例：粉引きの鉢 15cm', help: 'URL だけを貼ったときに、入れてください。コードなら、名前は自動で入ります。' }, ...(posts.length ? [{ key: 'post', label: '入れる記事', type: 'select' as const, value: posts.some((x) => x.value === e.params.post) ? e.params.post : first, options: [{ value: '', label: 'まだ入れない（登録だけ）' }, ...posts], help: 'その商品のことを書いている段落の下に入れます。あとから動かせます。' }] : [])], submit: { label: '足す', method: 'POST', path: doPath('aff.add', { site: v.site.id }) } },
    { type: 'note', tone: 'ok', text: '「PR」の表示は、法律の決まりなので、いつも付きます。' },
    ...(v.live ? [] : [{ type: 'text', text: '独自ドメインで公開すると、サイトに出ます。' } as Block]),
  ] };
}
async function itemsScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, q = (e.params.q ?? '').normalize('NFKC').trim().toLowerCase(), show = ['gone', 'unused'].includes(e.params.show ?? '') ? e.params.show : '', clicks = (x: AdItem) => v.stats.byItem[x.id] ?? 0, sort = e.params.sort === 'clicks' ? 'clicks' : 'new';
  let list = v.aff.items.filter((x) => (!q || `${x.name} ${shops(x)}`.normalize('NFKC').toLowerCase().includes(q)) && (show !== 'gone' || gone(x)) && (show !== 'unused' || !v.used[x.id]));
  if (sort === 'clicks') list = [...list].sort((a, b) => clicks(b) - clicks(a));
  return { screen: 'hp.aff.items', title: '商品とリンク', sub: v.site.name, blocks: [
    ...(v.can.write ? [{ type: 'buttons', items: [{ label: 'リンクを貼る', style: 'primary', open: toScreen('hp.aff.paste', { site }) }, ...(v.aff.items.length ? [{ label: 'お店のページがあるか、確かめる', method: 'POST' as const, path: doPath('aff.check', { site }) }] : [])] } as Block] : []),
    { type: 'list', id: 'items', items: list.slice(0, 200).map((x) => ({ id: x.id, title: x.name, sub: `${shops(x)}・${usedText(v.used[x.id])}`, meta: `押された数 ${count(clicks(x))}`, ...(gone(x) ? { badge: { text: 'ページがありません', tone: 'solid' as const } } : {}), open: toScreen('hp.aff.item', { site, id: x.id }) })),
      ...(v.aff.items.length > 5 ? { search: { key: 'q', placeholder: '商品をさがす', value: e.params.q ?? '' }, filters: [
        { key: 'show', label: 'しぼる', value: show ?? '', options: [{ value: '', label: 'すべて' }, { value: 'gone', label: '直したほうがよい' }, { value: 'unused', label: 'まだ使っていない' }] }, { key: 'sort', label: 'ならべ方', value: sort, options: [{ value: 'new', label: '新しい順' }, { value: 'clicks', label: '押された順' }] }] } : {}),
      empty: v.aff.items.length ? '条件に合う商品は、ありません。' : 'まだ、商品がありません。広告の会社でもらったリンクを貼ると、ここにならびます。' },
  ] };
}
/** カードの見本（アプリの中の、決まった要素だけの形で） */
const cardPreview = (it: AdItem): Block => ({ type: 'html', title: 'こう出ます', html: `${/^https:/.test(it.photo) ? `<p><img src="${escapeHtml(it.photo)}" alt="${escapeHtml(it.name)}"></p>` : ''}<h3>［PR］${escapeHtml(it.name)}</h3>${it.note ? `<p>${escapeHtml(it.note).replace(/\n/g, '<br>')}</p>` : ''}<p><strong>${it.shops.map((x) => `［${escapeHtml(x.label)}］`).join('　')}</strong></p>` });
async function itemScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), it = itemOf(v, e.params.id), site = v.site.id, p = { site, id: it.id }, write = v.can.write, u = v.used[it.id], free = postChoices(v, { without: u?.posts });
  const blocks: Block[] = [];
  if (gone(it)) blocks.push({ type: 'note', tone: 'warn', text: `お店のページが、見つかりませんでした（${shortTime(it.check!.at)} に確かめました）。別の商品のリンクに貼り直すか、この商品を消してください。` });
  blocks.push(cardPreview(it), { type: 'form', id: 'item', fields: [
    { key: 'name', label: '商品の名前', type: 'text', value: it.name, max: 80, required: true, readonly: !write },
    { key: 'note', label: 'ひとこと', type: 'textarea', value: it.note, max: 200, placeholder: '例：3 年使って、週に 4 回は出しています。電子レンジには使えません。', help: '使って分かったことを、短く。よくない所も書くと、信用してもらえます。', readonly: !write },
    { key: 'photo', label: '写真', type: 'image', file_id: it.photo || null, url: /^https:\/\//.test(it.photo) ? it.photo : null, accept: 'image/*', max_mb: 10, readonly: !write, help: '自分で撮った写真を使います。お店のページの写真は、写して使えません。', ...(write ? { ...widePhoto(null), aspect: '4:3' as const } : {}) },
    ...it.shops.map((s, i): Field => ({ key: `l${i}`, label: `${aspById(s.asp).name}${/[A-Za-z0-9.]$/.test(aspById(s.asp).name) ? ' ' : ''}のボタンの文字`, type: 'text', value: s.label, max: 60, readonly: !write || s.keep === true, ...(s.keep ? { help: 'この会社の決まりで、もらった文字のまま使います。' } : {}) })),
  ], ...(write ? { submit: { label: '保存する', method: 'POST' as const, path: doPath('aff.item', p) } } : {}) });
  const swap = (i: number): Action => ({ label: 'リンクを貼り直す', method: 'POST', path: doPath('aff.shop.swap', { ...p, at: i }), input: [{ ...PASTE, label: '新しいリンク' } as Field] });
  blocks.push({ type: 'list', id: 'shops', title: 'お店', items: it.shops.map((s, i) => ({ id: `s${i}`, title: aspById(s.asp).name, sub: oneLine(s.dest || s.url, 60), ...(i === 0 && it.shops.length > 1 ? { badge: { text: 'いちばん上', tone: 'line' as const } } : {}),
    ...(write ? { actions: [swap(i), ...(i ? [{ label: 'いちばん上にする', method: 'POST' as const, path: doPath('aff.shop.first', { ...p, at: i }) }] : []), ...(it.shops.length > 1 ? [{ label: '外す', style: 'danger' as const, method: 'POST' as const, path: doPath('aff.shop.drop', { ...p, at: i }), confirm: 'このお店を外しますか？' }] : [])] } : {}) })),
    ...(write && it.shops.length < 4 ? { add: { label: '別のお店も足す', method: 'POST' as const, path: doPath('aff.shop.add', p), input: [PASTE] } } : {}) });
  blocks.push({ type: 'list', id: 'used', title: '使っている所', empty: 'まだ、どこにも入れていません。', items: [
    ...(u?.posts ?? []).flatMap((id) => { const x = v.posts.find((y) => y.id === id); return x ? [{ id, title: x.title, badge: { text: x.published ? '公開中' : '下書き', tone: x.published ? 'soft' as const : 'line' as const }, open: toScreen('hp.post', { site, id }), ...(write && (v.can.admin || !x.published) ? { actions: [{ label: 'この記事から外す', method: 'POST' as const, path: doPath('aff.mark', { site, post: id, id: it.id, kind: x.marks.some((m) => m.kind === 'card' && m.id === it.id) ? 'card' : 'ad', do: 'remove' }) }] } : {}) }] : []; }),
    ...(u?.tables ?? []).map((id) => ({ id, title: v.aff.tables.find((t) => t.id === id)?.title || '比べる表', sub: '比べる表', open: toScreen('hp.aff.table', { site, id }) })),
    ...(u?.pages ? [{ id: 'pages', title: 'サイトのページ', sub: `${u.pages} つの節に出しています` }] : []),
  ], ...(write && free.length ? { add: { label: '記事に入れる', method: 'POST' as const, path: doPath('aff.mark', { site, id: it.id, kind: 'card' }), input: [{ key: 'post', label: '入れる記事', type: 'select' as const, value: free[0].value, options: free, required: true }] } } : {}) });
  if (write) blocks.push({ type: 'buttons', items: [{ label: 'お店のページが、まだあるか確かめる', method: 'POST', path: doPath('aff.check', p) }, { label: 'この商品を消す', style: 'danger', method: 'POST', path: doPath('aff.item.drop', p), then: 'back', confirm: { title: `「${it.name}」を消しますか？`, text: '使っている記事からも、全部消えます。', ok: '消す' } }] });
  return { screen: 'hp.aff.item', title: it.name, sub: usedText(u), blocks };
}

/* ── 記事・比べる表 ── */
async function postsScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, sort = e.params.sort === 'views' || e.params.sort === 'clicks' ? e.params.sort : 'new';
  const list = sort === 'new' ? v.posts : [...v.posts].sort((a, b) => b[sort] - a[sort]);
  return { screen: 'hp.aff.posts', title: '記事', sub: v.site.name, blocks: [
    ...(v.can.write ? [{ type: 'buttons', items: [{ label: '使ってみた話を、記事にする', style: 'primary', open: toScreen('hp.aff.story', { site }) }, { label: '自分で書く', open: toScreen('hp.post', { site, id: 'new' }) }] } as Block] : []),
    { type: 'list', id: 'posts', items: list.slice(0, 200).map((p: AffPost) => ({ id: p.id, title: p.title, sub: [p.category, p.ads ? `広告 ${p.ads}` : '広告なし', p.from ? (p.from === 'WordPress' ? 'WordPress から' : `${p.from} から`) : ''].filter(Boolean).join('・'), meta: `読まれた ${count(p.views)}・押された ${count(p.clicks)}`, badge: { text: p.published ? '公開中' : p.scheduled_at ? `${slotText(p.scheduled_at)} に公開` : '下書き', tone: p.published ? 'soft' as const : p.scheduled_at ? 'solid' as const : 'line' as const }, open: toScreen('hp.post', { site, id: p.id }) })),
      ...(v.posts.length > 5 ? { filters: [{ key: 'sort', label: 'ならべ方', value: sort, options: [{ value: 'new', label: '新しい順' }, { value: 'views', label: '読まれた順' }, { value: 'clicks', label: '押された順' }] }] } : {}), empty: 'まだ、記事がありません。使ってみた話を短く入れると、AI が記事に整えます。' },
  ] };
}
async function tablesScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id;
  return { screen: 'hp.aff.tables', title: '比べる表', sub: v.site.name, blocks: [
    { type: 'text', text: '2 つ以上の物を、同じ見方で比べます。読む人が、自分に合う物を選びやすくなります。' },
    { type: 'list', id: 'tables', empty: 'まだ、表がありません。', items: v.aff.tables.map((t) => { const u = v.usedTables[t.id]; return { id: t.id, title: t.title || '比べる表', sub: [`${t.rows.length} つを比べた`, u?.posts.length ? `記事 ${u.posts.length} 本で使用中` : u?.pages ? 'ページで使用中' : 'まだ使っていません'].join('・'), open: toScreen('hp.aff.table', { site, id: t.id }) }; }), ...(v.can.write ? { add: { label: '比べる表を作る', open: toScreen('hp.aff.table', { site, id: 'new' }) } } : {}) },
  ] };
}
const COLS = [0, 1, 2, 3] as const;
async function tableScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, fresh = e.params.id === 'new', t = fresh ? null : v.aff.tables.find((x) => x.id === e.params.id), write = v.can.write;
  if (!fresh && !t) throw notFound('この表は、見つかりませんでした（消されています）。');
  const cols = t?.cols ?? ['大きさ', 'よかった所', '困った所'], u = t ? v.usedTables[t.id] : undefined, free = postChoices(v, { without: u?.posts });
  const rows = t?.rows ?? v.aff.items.slice(0, 2).map((x) => ({ item: x.id, name: '', cells: [] as string[] }));
  return { screen: 'hp.aff.table', title: fresh ? '比べる表を作る' : t!.title || '比べる表', sub: v.site.name, blocks: [
    { type: 'form', id: 'table', fields: [
      { key: 'title', label: '表の題（省略可）', type: 'text', value: t?.title ?? '', max: 80, placeholder: '例：一人分の鉢、2 つを比べた', readonly: !write },
      ...COLS.map((i): Field => ({ key: `c${i}`, label: `比べること ${i + 1}${i ? '（省略可）' : ''}`, type: 'text', value: cols[i] ?? '', max: 40, readonly: !write })),
      { key: 'rows', label: '比べる物', type: 'repeat', item_label: '比べる物', add_label: '物を足す', min: 2, max: 10, readonly: !write, fields: [
        { key: 'item', label: '商品', type: 'select', options: [{ value: '', label: '自分で書く（リンクなし）' }, ...v.aff.items.slice(0, 200).map((x) => ({ value: x.id, label: x.name }))] },
        { key: 'name', label: '表に出す名前', type: 'text', max: 80, placeholder: '例：前に使っていた鉢', help: '商品を選んだときは、空のままで大丈夫です。' },
        ...COLS.map((i): Field => ({ key: `v${i}`, label: cols[i] ? cols[i] : `比べること ${i + 1}`, type: 'text', max: 120 })),
      ], value: rows.map((r) => ({ item: r.item, name: r.name, ...Object.fromEntries(COLS.map((i) => [`v${i}`, r.cells[i] ?? ''])) })) },
      ...(write && free.length ? [{ key: 'post', label: '記事に入れる', type: 'select' as const, value: '', options: [{ value: '', label: t ? 'そのまま' : 'まだ入れない（保存だけ）' }, ...free], ...(u?.posts.length ? { help: `いまは、記事 ${u.posts.length} 本で使っています。` } : {}) }] : []),
    ], ...(write ? { submit: { label: '保存する', method: 'POST' as const, path: doPath('aff.table', { site, id: t?.id }) } } : {}) },
    ...(t && write ? [{ type: 'buttons', items: [{ label: 'この表を消す', style: 'danger', method: 'POST', path: doPath('aff.table.drop', { site, id: t.id }), then: 'back', confirm: { title: 'この表を消しますか？', text: '使っている記事からも消えます。', ok: '消す' } }] } as Block] : []),
  ] };
}

/* ── 書いている人・AI の下書き・WordPress ── */
async function profileScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), a = v.aff.author, write = v.can.write;
  return { screen: 'hp.aff.profile', title: '書いている人', sub: v.site.name, blocks: [{ type: 'text', text: '記事の横に出ます。だれが使って書いたのかが分かると、読む人が安心します。' }, { type: 'form', id: 'author', fields: [
    { key: 'name', label: '名前', type: 'text', value: a.name, max: 40, placeholder: '例：mio', help: '本名でなくて大丈夫です。', readonly: !write },
    { key: 'text', label: 'どんな人か', type: 'textarea', value: a.text, max: 300, placeholder: '例：一人暮らし 6 年目。台所の道具は、半年使ってから書いています。', readonly: !write },
    { key: 'photo', label: '写真（省略可）', type: 'image', file_id: a.photo || null, url: /^https:\/\//.test(a.photo) ? a.photo : null, accept: 'image/*', max_mb: 10, readonly: !write, help: '顔でなくても大丈夫です。机や手元の写真でも。', ...(write ? { ...widePhoto(null), aspect: '1:1' as const } : {}) },
  ], ...(write ? { submit: { label: '保存する', method: 'POST' as const, path: doPath('aff.author', { site: v.site.id }) } } : {}) }] };
}
type Key = { key: string; url: string; mcp: string; words: string };
async function inboxScreen(e: Env, key: Key | null = null): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, on = !!v.aff.inbox;
  if (!v.can.write) return { screen: 'hp.aff.inbox', title: 'AI から、下書きを受け取る', sub: v.site.name, blocks: [{ type: 'note', tone: 'info', text: 'この会社では、見るだけの権限です。' }] };
  return { screen: 'hp.aff.inbox', title: 'AI から、下書きを受け取る', sub: v.site.name, blocks: [
    { type: 'text', text: 'Muse・ChatGPT・Claude などが書いた記事が、下書きに入ります。公開するのは、いつも自分です。' },
    { type: 'form', id: 'paste', title: '貼る（どの AI でも）', fields: [{ key: 'text', label: 'AI の書いた記事', type: 'textarea', max: 100_000, required: true, placeholder: 'ここに貼る', help: '題と本文に分けて、下書きにします。' }], submit: { label: '下書きに入れる', method: 'POST', path: doPath('aff.draft', { site }) } },
    ...(key ? [
      { type: 'note', tone: 'warn', title: 'つなぐ', text: '下の合言葉は、いまだけ出ます。この画面を閉じると、もう見られません（作り直しはできます）。' } as Block,
      { type: 'copy', label: 'Muse・ChatGPT・Claude などに渡す文', text: key.words } as Block, { type: 'copy', label: 'MCP でつなぐときの URL', text: key.mcp, help: 'ChatGPT や Claude の「コネクタ」「プラグイン」に登録すると使えます。合言葉が入っているので、ほかの人に見せないでください。' } as Block,
    ] : [{ type: 'note', tone: on ? 'ok' : 'info', title: 'つなぐ（書いた記事が、自動で届く）', text: on ? `${shortTime(v.aff.inbox!.at)} に作った合言葉で、つながっています。` : 'このサイトだけの合言葉を作って、AI に渡します。できるのは、下書きに入れることと、題の一覧を読むことだけです。' } as Block]),
    ...(v.can.admin ? [{ type: 'buttons', items: [{ label: on ? '合言葉を作り直す' : '合言葉を作る', ...(on ? { confirm: { title: '合言葉を作り直しますか？', text: '前の合言葉は、使えなくなります。', ok: '作り直す' } } : { style: 'primary' as const }), method: 'POST' as const, path: doPath('aff.inbox', { site, on: '1' }) }, ...(on ? [{ label: '止める', style: 'danger' as const, method: 'POST' as const, path: doPath('aff.inbox', { site, on: '0' }), confirm: { title: 'つなぐのを止めますか？', text: '届いた下書きは、残ります。', ok: '止める' } }] : [])] } as Block] : [{ type: 'text', text: '合言葉を作れるのは、会社の管理者だけです。' } as Block]),
  ] };
}
async function moveScreen(e: Env, seen: { url: string; total: number; titles: string[] } | null = null): Promise<Screen> {
  const v = await viewOf(e), wp = v.aff.wp, site = v.site.id, run = wp?.state === 'run', drafts = v.posts.filter((p) => p.from === 'WordPress' && !p.published).length;
  const blocks: Block[] = [{ type: 'text', text: '記事と写真・商品のリンクを、下書きとして入れます。もとのブログは、そのまま残ります。' }];
  if (wp) blocks.push({ type: 'kv', title: run ? '移しています' : wp.state === 'done' ? '移し終わりました' : '止まっています', rows: [{ label: 'ブログ', value: wp.url }, { label: '移した記事', value: `${count(wp.total)} 本のうち、${count(wp.done)} 本` }, ...(wp.failed ? [{ label: '入れられなかったもの', value: `${count(wp.failed)} 本` }] : [])] }, ...(wp.note ? [{ type: 'note', tone: 'info', text: wp.note } as Block] : []));
  if (v.can.write) {
    const b: Action[] = [];
    if (run) b.push({ label: 'いまの様子を見る', open: toScreen('hp.aff.move', { site, t: String(e.now.getTime()) }) }, { label: '止める', method: 'POST', path: doPath('aff.wp', { site, do: 'stop' }) });
    else if (wp && wp.done < wp.total) b.push({ label: '続きから移す', style: 'primary', method: 'POST', path: doPath('aff.wp', { site, do: 'start', url: wp.url }) });
    if (!run && drafts && v.can.admin) b.push({ label: `移した ${count(drafts)} 本を、まとめて公開する`, method: 'POST', path: doPath('aff.wp', { site, do: 'publish' }), confirm: { title: 'まとめて公開しますか？', text: `下書きの ${count(drafts)} 本が、サイトに出ます。`, ok: '公開する' } });
    if (b.length) blocks.push({ type: 'buttons', items: b });
    if (seen) blocks.push({ type: 'list', id: 'seen', title: `${count(seen.total)} 本、見つかりました`, items: seen.titles.slice(0, 5).map((t, i) => ({ id: `t${i}`, title: t })) }, { type: 'buttons', items: [{ label: '下書きとして移す', style: 'primary', method: 'POST', path: doPath('aff.wp', { site, do: 'start', url: seen.url }) }] });
    else if (!run) blocks.push({ type: 'form', id: 'wp', fields: [{ key: 'url', label: 'いまのブログの URL', type: 'text', input: 'url', value: wp?.url ?? '', max: 300, required: true, placeholder: 'https://example.com', help: 'WordPress で作ったブログなら、パスワードは要りません。公開している記事だけを読みます。' }], submit: { label: '読めるか確かめる', method: 'POST', path: doPath('aff.wp', { site, do: 'look' }) } });
  }
  blocks.push({ type: 'text', text: '自分のブログだけを移してください。移したあとは、前の URL を開いた人を、新しい記事へ送ります（同じ独自ドメインをつないだとき）。' });
  return { screen: 'hp.aff.move', title: 'WordPress から移す', sub: v.site.name, blocks };
}

/** 記事の画面（hp.post）に足す：入っているカードと表の順番・外す・入れる */
export async function cardsOfPost(e: Env, site: string, postId: string, editable: boolean): Promise<Block[]> {
  const r = await e.api('GET', `/api/sites/${site}/affiliate`);
  if (!r.ok) return [];
  const v = r.data as V, p = v.posts.find((x) => x.id === postId);
  if (!p || (!v.aff.items.length && !v.aff.tables.length)) return [];
  const seen = new Set<string>(), marks = p.marks.filter((m) => { const k = `${m.kind}${m.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const q = (m: { kind: string; id: string }, d: string) => doPath('aff.mark', { site, post: postId, id: m.id, kind: m.kind, do: d });
  const name = (m: { kind: string; id: string; text: string }) => (m.kind === 'table' ? v.aff.tables.find((t) => t.id === m.id)?.title || '比べる表' : v.aff.items.find((x) => x.id === m.id)?.name ?? m.text);
  const more = [...v.aff.items.filter((x) => !seen.has(`card${x.id}`)).slice(0, 150).map((x) => ({ value: `card:${x.id}`, label: x.name })), ...v.aff.tables.filter((t) => !seen.has(`table${t.id}`)).map((t) => ({ value: `table:${t.id}`, label: `比べる表：${t.title || '題なし'}` }))];
  return [{ type: 'list', id: 'cards', title: '商品カード・比べる表', empty: 'この記事には、まだ入っていません。', items: marks.map((m) => ({ id: `${m.kind}-${m.id}`, title: name(m), sub: m.kind === 'card' ? '商品カード' : m.kind === 'table' ? '比べる表' : '文の中のリンク', open: toScreen(m.kind === 'table' ? 'hp.aff.table' : 'hp.aff.item', { site, id: m.id }), ...(editable ? { actions: [...(m.kind === 'ad' ? [] : [{ label: '上へ', method: 'POST' as const, path: q(m, 'up') }, { label: '下へ', method: 'POST' as const, path: q(m, 'down') }]), { label: '外す', style: 'danger' as const, method: 'POST' as const, path: q(m, 'remove') }] } : {}) })),
    ...(editable && more.length ? { add: { label: '入れる', method: 'POST' as const, path: doPath('aff.mark', { site, post: postId }), input: [{ key: 'pick', label: '入れるもの', type: 'select' as const, value: more[0].value, options: more, required: true, help: 'その商品のことを書いている段落の下に入ります。先に、本文を保存してください。' }] } } : {}) }];
}

/* ── 操作 ── */
const n = (v: string | undefined) => { const x = Number(v); return Number.isInteger(x) && x >= 0 && x < 10 ? x : 0; };
const post = (run: (e: OpEnv) => Promise<Done>) => ({ method: 'POST' as const, run });
const ops: NonNullable<Module['ops']> = {
  'aff.ideas': post(async (e) => {
    const { ideas } = await ai<{ ideas: Idea[] }>(e, 'ideas', { likes: vText(e.values, 'likes') ?? '' }, { likes: 'likes' }), make = e.params.back === 'make', site = e.params.site;
    return { screen: { screen: 'hp.aff.ideas', title: 'テーマの案', blocks: [{ type: 'text', text: '押すと、その案が入ります。言葉は、あとから直せます。' }, { type: 'list', id: 'ideas', items: ideas.map((x, i) => ({ id: `i${i}`, title: x.theme, sub: [x.reader && `読む人：${x.reader}`, x.why, x.posts.length ? `はじめの記事：${x.posts.join('／')}` : ''].filter(Boolean).join('。'), open: make ? toScreen('hp.aff.make', { theme: x.theme, reader: x.reader, name: x.name }) : toScreen('hp.aff.theme', { site, theme: x.theme, reader: x.reader }) })) }] } };
  }),
  'aff.theme': post(async (e) => {
    const theme = (vText(e.values, 'theme') ?? '').trim(), reader = (vText(e.values, 'reader') ?? '').trim(), v = await viewOf(e);
    if (!theme) throw fieldError('theme', '何の話を書くかを、入れてください。');
    await act(e, 'profile', { theme, reader, ...(v.aff.about ? {} : { about: introOf(theme, reader) }) });
    return { message: 'テーマを決めました。', back: true };
  }),
  'aff.make': post(async (e) => {
    const t = (k: string) => (vText(e.values, k) ?? '').trim(), theme = t('theme'), reader = t('reader'), name = t('name'), who = t('who'), about = introOf(theme, reader), bad: Record<string, string> = {};
    if (!theme) bad.theme = '何の話を書くかを、入れてください。';
    if (!name) bad.name = 'サイトの名前を入れてください。';
    if (Object.keys(bad).length) throw invalid('入力を確かめてください。', bad);
    const made = need(await e.api('POST', '/api/sites', starterSite({ name, theme, reader, about, author: { name: who } })), 'サイトを作れませんでした。'), id = made.site?.id;
    if (!isUuid(id)) throw new AppFail(503, 'サイトを作れませんでした。時間をおいて、もう一度お試しください。');
    await e.api('POST', `/api/sites/${id}/affiliate`, { op: 'profile', theme, reader, about, author: { name: who } });
    return { message: 'サイトができました。次は、見た目を選びましょう。', open: toScreen('hp.aff.looks', { site: id, first: '1' }) };
  }),
  'aff.look': post(async (e) => {
    const d = await siteOf(e), look = pickLook(e), tone = toneOf(look, e.params.tone), site = d.site;
    const { pages, settings: st } = dressBlog({ pages: pagesFromBlocksJson(site.blocks_json as never, site.seo_json as SEOSettings), settings: site.settings_json ?? {} }, look, tone);
    const saved = await e.api('PUT', `/api/sites/${site.id}`, {
      blocks_json: { v: 2, pages }, ...(d.content_version ? { expected_version: d.content_version } : {}),
      settings_json_patch: { fontFamily: st.fontFamily, design: st.design, accentColor: st.accentColor, designPreset: '', blogLook: st.blogLook, ...(st.globalFooter ? { globalFooter: st.globalFooter } : {}) },
    });
    if (saved.status === 409) throw invalid('このサイトは、別の画面で直されています。画面を開き直してから、もう一度お試しください。');
    const v = need(saved, '見た目を保存できませんでした。') as { content_version?: string }, open = toScreen('hp.aff', { site: site.id });
    if (e.params.publish !== '1') return { message: `見た目を「${look.name}」にしました。${site.published ? '公開中のサイトは、公開し直すと替わります。' : ''}`, open };
    const p = await e.api('POST', `/api/sites/${site.id}/publish`, v.content_version ? { expected_version: v.content_version } : {});
    return { message: p.ok ? `見た目を「${look.name}」にして、公開し直しました。` : `見た目は保存しました。公開は、まだできていません。${p.data?.error === 'subscription_required' ? 'サイトの公開には、有料のプランが要ります。' : '「公開」の画面から、もう一度お試しください。'}`, open };
  }),
  'aff.about': post(async (e) => { await act(e, 'profile', { about: vText(e.values, 'about') ?? '' }); return { message: '保存しました。' }; }),
  'aff.author': post(async (e) => { await act(e, 'profile', { author: { name: vText(e.values, 'name') ?? '', text: vText(e.values, 'text') ?? '', ...('photo' in e.values ? { photo: typeof e.values.photo === 'string' ? e.values.photo : '' } : {}) } }, { photo: 'photo' }); return { message: '保存しました。' }; }),
  'aff.join': post(async (e) => {
    const v = await viewOf(e), want = vList(e.values, 'asp') ?? [], all = ASPS.filter((a) => a.join), turn = all.filter((a) => want.includes(a.id) !== !!v.aff.asp[a.id]);
    for (const a of turn) await act(e, 'asp', { id: a.id, on: want.includes(a.id) });
    return { message: !turn.length ? '変わった所は、ありません。' : want.length >= 2 ? `${want.length} つ、登録しました。次は、もらったリンクを貼りましょう。` : '保存しました。', ...(want.length >= 2 && v.road.now === 'asp' ? { back: true } : {}) };
  }),
  'aff.joined': post(async (e) => { await act(e, 'asp', { next: true }); return { message: '次は、もらったリンクを貼りましょう。', back: true }; }),
  'aff.write': post(async (e) => {
    const story = Object.fromEntries(STORY_KEYS.map((k) => [k, vText(e.values, k) ?? ''])), site = siteIdOf(e);
    const r = await ai<{ postId?: string; dropped: number; missing: string[] }>(e, 'write', { siteId: site, story, items: vList(e.values, 'items') ?? [], save: true }, Object.fromEntries(STORY_KEYS.map((k) => [k, k])));
    if (!isUuid(r.postId)) throw new AppFail(503, '下書きを保存できませんでした。時間をおいて、もう一度お試しください。');
    return { message: ['下書きに入れました。読んで、直してから公開してください。', r.dropped ? `話に出ていない数字や、言い切りの入った文を ${r.dropped} つ外しました。` : '', r.missing.length ? `足すと、もっとよくなること：${r.missing.join('／')}` : ''].filter(Boolean).join('\n'), open: toScreen('hp.post', { site, id: r.postId }) };
  }),
  'aff.next': post(async (e) => { const r = await ai<{ next: NextIdea[]; searched: boolean }>(e, 'next', { siteId: siteIdOf(e) }); return { screen: await nextScreen(e, r.next, r.searched) }; }),
  'aff.ask': post(async (e) => { const q = (vText(e.values, 'question') ?? '').trim(), r = await ai<{ answer: string }>(e, 'ask', { question: q }, { question: 'question' }); return { screen: askScreen(q, r.answer) }; }),
  'aff.add': post(async (e) => {
    const d = await act(e, 'add', { text: vText(e.values, 'text') ?? '', name: vText(e.values, 'name')?.trim() || undefined, post: vText(e.values, 'post') || undefined }, { text: 'text', name: 'name' }) as { made: string[]; same: string[]; placed: { title: string; near: string } | null }, site = siteIdOf(e), all = [...d.made, ...d.same];
    const say = [d.made.length ? `${d.made.length} つ、足しました。` : 'もう登録してあるリンクでした。', d.placed ? `「${oneLine(d.placed.title, 30)}」の記事に入れました。` : ''].filter(Boolean).join('\n');
    return { message: all.length === 1 ? `${say}\n名前・ひとこと・写真を、整えましょう。` : say, open: all.length === 1 ? toScreen('hp.aff.item', { site, id: all[0] }) : toScreen('hp.aff.items', { site }) };
  }),
  'aff.item': post(async (e) => {
    const v = await viewOf(e), it = itemOf(v, e.params.id);
    const d = await act(e, 'item', { id: it.id, name: vText(e.values, 'name'), note: vText(e.values, 'note'), ...('photo' in e.values ? { photo: typeof e.values.photo === 'string' ? e.values.photo : '' } : {}), labels: it.shops.map((s, i) => vText(e.values, `l${i}`) ?? s.label) }, { name: 'name', photo: 'photo' });
    const care = careText(d.care);
    return { message: `保存しました。使っている所も、全部替わりました。${care ? `\n気をつける言葉：\n${care}` : ''}` };
  }),
  'aff.shop.swap': post(async (e) => { await act(e, 'item', { id: e.params.id, at: n(e.params.at), text: vText(e.values, 'text') ?? '' }, { text: 'text' }); return { message: 'リンクを替えました。使っている所も、全部替わりました。' }; }),
  'aff.shop.first': post(async (e) => { await act(e, 'item', { id: e.params.id, first: n(e.params.at) }); return { message: 'いちばん上にしました。' }; }),
  'aff.shop.drop': post(async (e) => { await act(e, 'item', { id: e.params.id, drop: n(e.params.at) }); return { message: 'お店を外しました。' }; }),
  'aff.shop.add': post(async (e) => { await act(e, 'add', { into: e.params.id, text: vText(e.values, 'text') ?? '' }, { text: 'text' }); return { message: 'お店を足しました。' }; }),
  'aff.item.drop': post(async (e) => { await act(e, 'item_drop', { id: e.params.id }); return { message: '消しました。' }; }),
  'aff.check': post(async (e) => { const d = await act(e, 'check', e.params.id ? { id: e.params.id } : {}) as { checked: number; gone: string[] }; return { message: !d.checked ? 'いま確かめるものは、ありません。' : d.gone.length ? `お店のページが無いもの：${d.gone.join('・')}` : `${d.checked} つ、確かめました。ページが無いものは、ありませんでした。` }; }),
  'aff.mark': post(async (e) => {
    const pick = /^(card|table):([a-z0-9]{6,12})$/.exec(vText(e.values, 'pick') ?? ''), d = ['remove', 'up', 'down'].includes(e.params.do ?? '') ? e.params.do : undefined;
    const r = await act(e, 'place', { post: e.params.post ?? vText(e.values, 'post'), id: pick?.[2] ?? e.params.id, kind: pick?.[1] ?? e.params.kind ?? 'card', ...(d ? { do: d } : {}) }, { post: 'post' }) as { title: string; near: string };
    return { message: d === 'remove' ? '記事から外しました。' : d ? '動かしました。' : `「${oneLine(r.title, 30)}」の記事${r.near ? `の、「${oneLine(r.near, 18)}」の下` : ''}に入れました。` };
  }),
  'aff.table': post(async (e) => {
    const site = siteIdOf(e), cols = COLS.map((i) => (vText(e.values, `c${i}`) ?? '').trim()), keep = COLS.filter((i) => cols[i]);
    if (!keep.length) throw fieldError('c0', '比べることを、1 つ以上入れてください（例：大きさ・しまいやすさ）。');
    const rows = (vItems(e.values, 'rows') ?? []).map((r) => ({ item: vText(r, 'item') ?? '', name: vText(r, 'name') ?? '', cells: keep.map((i) => vText(r, `v${i}`) ?? '') }));
    const d = await act(e, 'table', { ...(e.params.id ? { id: e.params.id } : {}), title: vText(e.values, 'title') ?? '', cols: keep.map((i) => cols[i]), rows }, { cols: 'c0', rows: 'rows' }) as { id: string }, to = vText(e.values, 'post');
    if (to) await act(e, 'place', { post: to, id: d.id, kind: 'table' }, { post: 'post' });
    return { message: to ? '保存して、記事に入れました。' : '保存しました。', ...(e.params.id ? {} : { open: toScreen('hp.aff.table', { site, id: d.id }) }) };
  }),
  'aff.table.drop': post(async (e) => { await act(e, 'table_drop', { id: e.params.id }); return { message: '表を消しました。' }; }),
  'aff.draft': post(async (e) => { const d = await act(e, 'draft', { text: vText(e.values, 'text') ?? '' }, { text: 'text', title: 'text' }) as { id: string; title: string }; return { message: `「${oneLine(d.title, 40)}」を、下書きに入れました。`, open: toScreen('hp.post', { site: siteIdOf(e), id: d.id }) }; }),
  'aff.inbox': post(async (e) => { if (e.params.on === '0') { await act(e, 'inbox', { on: false }); return { message: '止めました。' }; } const key = await act(e, 'inbox', { on: true }) as Key; return { screen: await inboxScreen(e, key), message: '合言葉を作りました。' }; }),
  'aff.wp': post(async (e) => {
    const what = e.params.do ?? '', url = (vText(e.values, 'url') ?? e.params.url ?? '').trim();
    const d = await act(e, 'wordpress', { url, ...(what === 'look' ? {} : { do: what }) }, { url: 'url' }) as { url: string; total: number; titles: string[]; published?: number };
    if (what === 'look') return { screen: await moveScreen(e, d) };
    return { message: what === 'publish' ? `${count(d.published ?? 0)} 本、公開しました。` : what === 'stop' ? '止めました。' : '移しはじめました。この画面を閉じても、続きます。', screen: await moveScreen(e) };
  }),
};
export const affiliateModule: Module = {
  screens: { 'hp.aff': homeScreen, 'hp.aff.theme': themeScreen, 'hp.aff.make': makeScreen, 'hp.aff.looks': looksScreen, 'hp.aff.look': lookScreen, 'hp.aff.story': storyScreen, 'hp.aff.next': (e) => nextScreen(e), 'hp.aff.ask': async () => askScreen(), 'hp.aff.join': joinScreen, 'hp.aff.paste': pasteScreen, 'hp.aff.items': itemsScreen, 'hp.aff.item': itemScreen, 'hp.aff.posts': postsScreen, 'hp.aff.tables': tablesScreen, 'hp.aff.table': tableScreen, 'hp.aff.profile': profileScreen, 'hp.aff.inbox': (e) => inboxScreen(e), 'hp.aff.move': (e) => moveScreen(e) },
  ops,
};
