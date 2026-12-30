/*
  HP：アフィリエイトの「自動で投稿」（Web の /laruHP/affiliate の同じ名前の所と、同じ仕事）。2026-12-28（しくみは lib/affiliate/auto.ts）
  hp.aff.auto（様子）→ hp.aff.auto.set（動き方・曜日・時刻）・hp.aff.stock（ためた話 1 つ）・hp.aff.talk（まとめて話す）・hp.aff.read（できた記事を読んで、公開・直す・やめる）
  知らせ（/laru/hp?open=auto&site=…&id=…）からは、hp.aff.read が開く（id が無ければ hp.aff.auto）
*/
import { AUTO_LEADS, DAY_NAMES, MADE_NAME, MODES, NOT_YET, slotText, soonText, THIN_SAY, thinStory, whenText, type StockItem } from '@/lib/affiliate/auto';
import { STORY, STORY_KEYS, TALK_MAX, type Story, type StoryKey, type Told } from '@/lib/affiliate/write';
import { postToHtml } from '@/lib/post-html';
import { need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, escapeHtml, isUuid, notFound, oneLine, toScreen, vItems, vList, vText, type Block, type Done, type Field, type Row, type Screen } from '../wire';
import { act, ai, viewOf } from './affiliate';
import { siteIdOf } from './common';
import { widePhoto } from './photo-source';

const gist = (x: Story) => oneLine(STORY_KEYS.filter((k) => k !== 'topic').map((k) => x[k]).filter(Boolean).join('　'), 80);
const LOOK_ONLY: Block = { type: 'note', tone: 'info', text: 'この会社では、見るだけの権限です。' };
/** アフィリエイトのはじめの画面の 1 行 */
export async function autoRow(v: Awaited<ReturnType<typeof viewOf>>): Promise<Row> {
  const a = v.auto, check = a.made.filter((m) => m.state === 'held').length;
  return { id: 'auto', title: '自動で投稿', sub: a.mode === 'off' ? '話をためておくと、決めた曜日に記事になります' : [whenText(a), a.next ? `次は ${slotText(a.next)}` : ''].filter(Boolean).join('・'), open: toScreen('hp.aff.auto', { site: v.site.id }),
    ...(a.wait ? { badge: { text: '公開を待っています', tone: 'soft' as const } } : check ? { badge: { text: `確かめる ${check}`, tone: 'line' as const } } : a.mode !== 'off' && !a.stock.length ? { badge: { text: '話がありません', tone: 'line' as const } } : {}) };
}

async function autoScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), a = v.auto, site = v.site.id, write = v.can.write, on = a.mode !== 'off', first = a.stock.find((x) => !x.short), blocks: Block[] = [{ type: 'text', text: AUTO_LEADS }];
  if (a.wait) blocks.push({ type: 'note', tone: 'ok', text: `${soonText(a.wait.at, e.now)} に公開します\n『${a.wait.title}』`, action: { label: '読む・直す・やめる', open: toScreen('hp.aff.read', { site, id: a.wait.post }) } });
  if (on) blocks.push({ type: 'kv', rows: [{ label: '動き方', value: MODES.find((m) => m.id === a.mode)!.name }, { label: 'いつ', value: whenText(a) }, { label: '次', value: a.next ? `${slotText(a.next)}${first ? `　「${oneLine(first.story.topic ?? '', 24)}」の話` : '　記事にする話が、ありません'}` : '―' }] });
  if (write) blocks.push({ type: 'buttons', items: [{ label: on ? '動き方を変える' : '動き方を決める', ...(on ? {} : { style: 'primary' as const }), open: toScreen('hp.aff.auto.set', { site }) }, { label: 'まとめて話す', ...(on && !a.stock.length ? { style: 'primary' as const } : {}), open: toScreen('hp.aff.talk', { site }) }] });
  blocks.push({ type: 'list', id: 'stock', title: `話のストック${a.stock.length ? `（${a.stock.length}）` : ''}`, empty: '使っている物の話を、短くためておきます。まとめて話すと、AI が話ごとに分けます。', ...(write ? { add: { label: '1 つ足す', open: toScreen('hp.aff.stock', { site, id: 'new' }) } } : {}),
    items: a.stock.map((x) => ({ id: x.id, title: x.story.topic ?? '', sub: gist(x.story), ...(write ? { open: toScreen('hp.aff.stock', { site, id: x.id }) } : {}), ...(x.short ? { badge: { text: '話を足す', tone: 'line' as const } } : on && x.id === first?.id ? { badge: { text: '次', tone: 'soft' as const } } : a.mode === 'auto' && thinStory(x.story) ? { badge: { text: '短め', tone: 'line' as const } } : {}),
      ...(write ? { actions: [...(x.id === a.stock[0].id ? [] : [{ label: '次に、記事にする', method: 'POST' as const, path: doPath('auto.first', { site, id: x.id }) }]), { label: '消す', style: 'danger' as const, method: 'POST' as const, path: doPath('auto.drop', { site, id: x.id }), confirm: { title: 'この話を消しますか？', text: x.story.topic ?? '', ok: '消す' } }] } : {}) })) });
  if (a.made.length) blocks.push({ type: 'list', id: 'made', title: 'できた記事', items: a.made.slice(0, 12).map((m) => ({ id: m.slot, title: m.title || m.topic || slotText(m.slot), sub: [slotText(m.slot), m.why].filter(Boolean).join('　'), badge: { text: MADE_NAME[m.state], tone: m.state === 'live' ? 'soft' as const : m.state === 'set' ? 'solid' as const : 'line' as const }, ...(m.post ? { open: toScreen('hp.aff.read', { site, id: m.post }) } : {}) })) });
  if (!on && !a.stock.length) blocks.push({ type: 'steps', items: [{ title: '話をためる', text: '使っている物の話を、いくつかまとめて話します。', done: false }, { title: '曜日と時刻を決める', text: '週に 1〜2 本が、続けやすい数です。', done: false }, { title: 'あとは、記事になります', text: '読んでから公開するか、公開まで任せるかは、選べます。', done: false }] });
  return { screen: 'hp.aff.auto', title: '自動で投稿', sub: v.site.name, blocks };
}

async function setScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), a = v.auto, full = a.full && v.can.admin;
  if (!v.can.write) return { screen: 'hp.aff.auto.set', title: '自動で投稿の、動き方', sub: v.site.name, blocks: [LOOK_ONLY] };
  return { screen: 'hp.aff.auto.set', title: '自動で投稿の、動き方', sub: v.site.name, blocks: [
    { type: 'form', id: 'auto', fields: [
      { key: 'mode', label: '動き方', type: 'radio', value: a.mode, options: MODES.filter((m) => m.id !== 'auto' || full || a.mode === 'auto').map((m) => ({ value: m.id, label: m.name })), help: MODES.filter((m) => m.id !== 'off' && (m.id !== 'auto' || full)).map((m) => `${m.name}：${m.say}`).join('\n') },
      { key: 'days', label: '曜日', type: 'multi', value: a.days.map(String), options: [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: DAY_NAMES[d] })), help: '週に 1〜2 本が、続けやすい数です。話は 1 本に 1 つ使います。' },
      { key: 'hour', label: '時刻', type: 'select', value: String(a.hour), options: Array.from({ length: 24 }, (_, i) => ({ value: String(i), label: `${i}:00` })), help: '「公開まで、おまかせ」では、前の日の同じ時刻に、記事を作って知らせます。' },
    ], submit: { label: 'これで決める', method: 'POST', path: doPath('auto.set', { site: v.site.id }) } },
    ...(full ? [{ type: 'note', tone: 'info', text: '「公開まで、おまかせ」でも、言い切りの言葉が入っている・短すぎるなど、読んで確かめたほうがよい記事は、公開せずに下書きで止めて知らせます。' } as Block] : [{ type: 'note', tone: 'info', text: v.can.admin ? NOT_YET : '「公開まで、おまかせ」を選べるのは、会社の管理者だけです。' } as Block]),
  ] };
}

const storyFields = (s: Story, keys: readonly StoryKey[] = STORY_KEYS): Field[] => keys.map((k): Field => ({ key: k, label: `${STORY[k].label}${STORY[k].need ? '' : '（省略可）'}`, max: STORY[k].max, required: STORY[k].need, placeholder: STORY[k].example, ...(STORY[k].help ? { help: STORY[k].help } : {}), ...(k === 'topic' ? { type: 'text' as const, value: s[k] ?? '' } : { type: 'textarea' as const, value: s[k] ?? '' }) }));
async function stockScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, fresh = e.params.id === 'new', x: StockItem | undefined = fresh ? undefined : v.auto.stock.find((s) => s.id === e.params.id);
  if (!fresh && !x) throw notFound('この話は、もう記事になったか、消されています。');
  if (!v.can.write) return { screen: 'hp.aff.stock', title: '話のストック', sub: v.site.name, blocks: [LOOK_ONLY] };
  return { screen: 'hp.aff.stock', title: fresh ? '話をためる' : 'ためた話を直す', sub: v.site.name, blocks: [
    ...(x?.short ? [{ type: 'note', tone: 'warn', text: 'この話だけでは、記事になりませんでした。使ったようすを、もう少し書き足してください。' } as Block] : [{ type: 'text', text: '短い言葉のままで大丈夫です。順番が来たら、AI が記事に整えます。話していないことは、記事に書きません。' } as Block, ...(x && thinStory(x.story) ? [{ type: 'note', tone: 'info', text: THIN_SAY } as Block] : [])]),
    { type: 'form', id: 'stock', fields: [
      ...storyFields(x?.story ?? {}),
      ...(v.aff.items.length ? [{ key: 'items', label: '話に出てくる商品（省略可）', type: 'multi' as const, value: x?.items ?? [], help: '選ぶと、その話の下に商品カードが入ります。', options: v.aff.items.slice(0, 60).map((i) => ({ value: i.id, label: i.name })) }] : []),
      { key: 'photo', label: '写真（省略可）', type: 'image', file_id: x?.photo || null, url: x?.photo || null, accept: 'image/*', max_mb: 10, help: '記事のいちばん上と、一覧に出ます。', ...widePhoto(null) },
    ], submit: { label: fresh ? 'ストックに入れる' : '保存する', method: 'POST', path: doPath('auto.put', { site, id: x?.id ?? '' }) } },
  ] };
}

const talkForm = (site: string): Block[] => [
  { type: 'text', text: '使っている物の話を、いくつでも続けて入れてください。AI が、話ごとに分けます。言葉は、そのまま使います。' },
  { type: 'form', id: 'talk', fields: [{ key: 'talk', label: '使っている物・してみたことの話', type: 'textarea', max: TALK_MAX, required: true, help: 'キーボードのマイクの印で、話して入れられます。5 分話すと、何本分かの話になります。', placeholder: '例：粉引きの鉢を、引っ越しのときに買って 3 年。うどんと丼に、週に 4 回くらい使っている。レンジに入れられないのだけ困る。あと、鉄のフライパン。6 年目。最初はくっついたけど…' }], submit: { label: '話ごとに分ける', method: 'POST', path: doPath('auto.talk', { site }), ai: true } },
];
async function talkScreen(e: Env): Promise<Screen> { const v = await viewOf(e); return { screen: 'hp.aff.talk', title: 'まとめて話す', sub: v.site.name, blocks: v.can.write ? talkForm(v.site.id) : [LOOK_ONLY] }; }
const toldScreen = (site: string, list: Told[]): Screen => ({ screen: 'hp.aff.talk', title: `${list.length} つの話に分けました`, blocks: [
  { type: 'text', text: '読んで、足りない所は書き足してください。いらない話は、消せます。写真と商品は、ためたあとで付けられます。' },
  ...(list.some((x) => x.short) ? [{ type: 'note', tone: 'warn', text: '「どのくらい・どんなふうに使いましたか」が短い話があります。もう少し書くと、ためられます。' } as Block] : []),
  { type: 'form', id: 'told', fields: [{ key: 'list', label: '話', type: 'repeat', item_label: '話', min: 1, max: 12, value: list.map((x) => ({ ...x.story })), fields: storyFields({}) }], submit: { label: 'ストックに入れる', method: 'POST', path: doPath('auto.all', { site }) } },
] });

/** できた記事：読んで、公開する・直す・やめる */
async function readScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), site = v.site.id, p = v.posts.find((x) => x.id === e.params.id);
  if (!p) throw notFound('この記事は、見つかりませんでした（消されています）。');
  const full = need(await e.api('GET', `/api/posts/${p.id}`), '記事を読み込めませんでした。').post as { content: string | null; image_url: string | null }, made = v.auto.made.find((m) => m.post === p.id), wait = p.scheduled_at;
  const body = (full.content ?? '').replace(/^.*\[([^\]\n]*)\]\(#(?:card|table)-[a-z0-9]+\).*$/gm, (_m, t: string) => `**［PR］${t}**`);
  return { screen: 'hp.aff.read', title: p.published ? '公開中の記事' : wait ? `${soonText(wait, e.now)} に公開します` : 'できた記事', sub: v.site.name, blocks: [
    ...(made?.why ? [{ type: 'note', tone: made.state === 'held' ? 'warn' : 'info', text: made.why } as Block] : []),
    { type: 'html', html: `<h2>${escapeHtml(p.title)}</h2>${full.image_url && /^https:/.test(full.image_url) ? `<p><img src="${escapeHtml(full.image_url)}" alt=""></p>` : ''}${postToHtml(body)}` },
    { type: 'buttons', items: [
      ...(!p.published && v.can.admin ? [{ label: wait ? '待たずに、いま公開する' : '公開する', style: 'primary' as const, method: 'POST' as const, path: doPath('auto.publish', { site, id: p.id }), ...(v.site.published ? {} : { confirm: { text: 'サイトは、まだ公開していません。サイトを公開すると、この記事も出ます。', ok: '記事を公開にする' } }) }] : []),
      ...(v.can.write && (!p.published || v.can.admin) ? [{ label: '直す', open: toScreen('hp.post', { site, id: p.id }) }] : []),
      ...(wait && v.can.write ? [{ label: '公開をやめる', method: 'POST' as const, path: doPath('auto.stop', { site, id: p.id }) }] : []),
      ...(p.published && v.site.published ? [{ label: 'サイトで見る', open: { url: `${v.site.url}/post/${p.id}` } }] : []),
    ] },
  ] };
}

const post = (run: (e: OpEnv) => Promise<Done>) => ({ method: 'POST' as const, run });
const storyOf = (o: Record<string, unknown>): Story => Object.fromEntries(STORY_KEYS.map((k) => [k, typeof o[k] === 'string' ? o[k] as string : '']));
const KEYS = Object.fromEntries([...STORY_KEYS, 'photo'].map((k) => [k, k]));
const ops: NonNullable<Module['ops']> = {
  'auto.set': post(async (e) => {
    const mode = vText(e.values, 'mode') ?? '', days = (vList(e.values, 'days') ?? []).map(Number), hour = Number(vText(e.values, 'hour'));
    const r = await act(e, 'auto', { mode, days, hour }, { mode: 'mode', days: 'days', hour: 'hour' }) as { back?: string[] };
    const back = r.back?.length ? `\n公開を待っていた「${oneLine(r.back[0], 30)}」は、下書きに戻しました。` : '';
    return { message: mode === 'off' ? `自動で投稿を止めました。${back}` : `${whenText({ days: [...new Set(days)].sort(), hour })} に決めました。${back}`, back: true };
  }),
  'auto.put': post(async (e) => {
    const id = e.params.id || '', r = await act(e, 'stock_put', { ...(id ? { id } : {}), story: storyOf(e.values), items: vList(e.values, 'items') ?? [], ...('photo' in e.values ? { photo: typeof e.values.photo === 'string' ? e.values.photo : '' } : {}) }, KEYS) as { count: number };
    return { message: id ? '話を直しました。' : `ストックに入れました（いま ${r.count}）。`, back: true };
  }),
  'auto.all': post(async (e) => {
    const list = (vItems(e.values, 'list') ?? []).map((x) => ({ story: storyOf(x) })), r = await act(e, 'stock_put', { list }, Object.fromEntries(STORY_KEYS.map((k) => [k, 'list']))) as { count: number };
    return { message: `${list.length} つの話を、ストックに入れました（いま ${r.count}）。`, back: true };   // 「まとめて話す」を開いた、自動で投稿の画面へ（送り終えた話は、うしろに残さない）
  }),
  'auto.talk': post(async (e) => ({ screen: toldScreen(siteIdOf(e), (await ai<{ stories: Told[] }>(e, 'talk', { talk: vText(e.values, 'talk') ?? '' }, { talk: 'talk' })).stories) })),
  'auto.drop': post(async (e) => { await act(e, 'stock_drop', { id: e.params.id }); return { message: '話を消しました。' }; }),
  'auto.first': post(async (e) => { const r = await act(e, 'stock_first', { id: e.params.id }) as { topic: string }; return { message: `次は「${oneLine(r.topic, 30)}」の話を、記事にします。` }; }),
  'auto.stop': post(async (e) => { const r = await act(e, 'auto_stop', { post: e.params.id }) as { title: string }; return { message: `「${oneLine(r.title, 30)}」の公開をやめて、下書きに戻しました。` }; }),
  'auto.publish': post(async (e) => {
    if (!isUuid(e.params.id)) throw notFound('この記事は、見つかりませんでした。');
    const v = await viewOf(e); if (!v.posts.some((p) => p.id === e.params.id)) throw notFound('この記事は、見つかりませんでした。');
    need(await e.api('PATCH', `/api/posts/${e.params.id}`, { published: true, published_at: e.now.toISOString(), scheduled_at: null }), '公開できませんでした。');
    return { message: v.site.published ? '公開しました。' : '記事を公開にしました。サイトを公開すると、見てもらえます。' };
  }),
};
export const autoModule: Module = { screens: { 'hp.aff.auto': autoScreen, 'hp.aff.auto.set': setScreen, 'hp.aff.stock': stockScreen, 'hp.aff.talk': talkScreen, 'hp.aff.read': readScreen }, ops };
