/*
  HP：LARU を紹介する（Web の /laruHP/partner と同じ仕事）。2026-12-28（オーナーが見た画像の形）
  参加 → 今月の見込み・紹介リンク・押された/登録/契約中 → そのまま使える文と画像 → 月ごとの報酬と振り込み → 振り込み先・名前・やめる
  読み書きは /api/referral をそのまま使う（会社の管理者だけ・公開の前は運営だけ。lib/referral/service.ts）。メニューに出すのは、画面の記述の版 7 から
*/
import { refAllowed } from '@/lib/referral/open';
import type { RefView } from '@/lib/referral/service';
import { appOrigin } from '@/lib/public-site-url';
import { failFrom, need, type Env, type Module, type OpEnv } from '../registry';
import { count, doPath, fieldError, notFound, toScreen, vBool, vText, type Block, type Done, type Field, type Screen } from '../wire';
import { AFF_VER } from './affiliate';

const PATH = '/api/referral';
/** メニューに出してよいか */
export const partnerShown = (e: Pick<Env, 'ctx' | 'ver'>): boolean => (e.ver ?? 1) >= AFF_VER && refAllowed(e.ctx);
export const PARTNER_ROW = { id: 'partner', title: 'LARU を紹介する', sub: 'リンクから来たお客さまが契約すると、報酬を受け取れます', screen: 'hp.partner' } as const;

const viewOf = async (e: Env): Promise<RefView> => need(await e.api('GET', PATH), '紹介の様子を読み込めませんでした。') as RefView;
async function meOf(e: Env): Promise<{ v: RefView; me: NonNullable<RefView['me']> }> { const v = await viewOf(e); if (!v.me) throw notFound('まだ参加していません。前の画面から参加してください。'); return { v, me: v.me }; }
async function act(e: OpEnv, op: string, body: Record<string, unknown> = {}, keys: Record<string, string> = {}): Promise<RefView & { said: string }> {
  const r = await e.api('POST', PATH, { op, ...body });
  if (r.ok) return r.data as RefView & { said: string };
  const d = (r.data ?? {}) as { error?: string; field?: string }, key = keys[d.field ?? ''];
  if (key && d.error) throw fieldError(key, d.error);
  throw failFrom(r);
}
const rules = (v: RefView): Block => ({ type: 'kv', title: '決まり', rows: [...v.rules.map(([label, value]) => ({ label, value })), { label: '全部読む', value: v.termsUrl, kind: 'url' as const }] });

async function homeScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e), blocks: Block[] = [];
  if (!v.live) blocks.push({ type: 'note', tone: 'info', text: '公開の前です。いまは、運営の人にだけ見えています。リンクを押しても、まだ数えません。' });
  if (!v.me) {
    if (v.stopped) return { screen: 'hp.partner', title: PARTNER_ROW.title, blocks: [...blocks, { type: 'note', tone: 'warn', text: 'いまは、参加を止めています。info@laruvisona.jp へご連絡ください。' }] };
    return { screen: 'hp.partner', title: PARTNER_ROW.title, blocks: [...blocks, { type: 'text', text: '使ってみてよかったら、紹介してください。あなたのリンクから来たお客さまが、LARU の有料プランを契約すると、報酬をお支払いします。' }, rules(v), { type: 'buttons', items: [{ label: '参加する', style: 'primary', open: toScreen('hp.partner.join') }] }, { type: 'text', text: v.promise }] };
  }
  const me = v.me;
  blocks.push(
    { type: 'stats', title: me.now.label, items: [{ label: '報酬の見込み', value: me.now.amount, open: toScreen('hp.partner.months') }] },
    me.bank ? { type: 'text', text: me.now.note } : { type: 'note', tone: 'warn', text: '振り込み先の口座が、まだ登録されていません。', action: { label: '登録する', style: 'primary', open: toScreen('hp.partner.bank') } },
    { type: 'copy', label: 'あなたの紹介リンク', text: me.url, share: true, help: 'サイトや投稿に貼ってください。広告だと分かるように「PR」と書きます。' },
    { type: 'stats', items: [{ label: '今月押された', value: count(me.numbers.clicks) }, { label: '登録', value: count(me.numbers.joined) }, { label: '契約中', value: count(me.numbers.paying) }] },
    { type: 'list', id: 'more', items: [
      { id: 'words', title: 'そのまま使える紹介の文と画像', sub: 'X・ブログ・LINE で使える文と、画像 2 枚', open: toScreen('hp.partner.words') },
      { id: 'months', title: '月ごとの報酬と、振り込み', sub: me.payouts[0] ? `${me.payouts[0].amount}　${me.payouts[0].state}` : me.now.note, open: toScreen('hp.partner.months') },
      { id: 'bank', title: '振り込み先', sub: me.bank ?? 'まだ登録されていません', open: toScreen('hp.partner.bank') },
      { id: 'member', title: 'お名前と、紹介する場所', sub: me.name, open: toScreen('hp.partner.member') },
    ] },
    rules(v), { type: 'text', text: v.promise },
    { type: 'buttons', items: [
      { label: 'リンクの文字を変える', input: [{ key: 'code', label: 'laruhp.com/r/ のあとの文字', type: 'text', value: me.code, max: 30, required: true, help: '半角の小文字・数字・ハイフンで、3〜30 文字。前のリンクも、そのまま使えます' }], method: 'POST', path: doPath('partner.code') },
      { label: '参加をやめる', style: 'danger', method: 'POST', path: doPath('partner.leave'), confirm: { title: '参加をやめますか？', text: 'やめると、リンクを押した人を数えなくなり、これからのお支払いの報酬もなくなります。まだ振り込んでいない報酬が 1,000 円からあれば、その分は、翌月の末までに振り込みます。', ok: '参加をやめる' } },
    ] },
  );
  return { screen: 'hp.partner', title: PARTNER_ROW.title, blocks };
}
const memberFields = (name: string, places: string): Field[] => [
  { key: 'name', label: 'お名前（振り込みの相手の名前）', type: 'text', value: name, max: 80, required: true, help: '会社で参加するときは、会社の名前' },
  { key: 'places', label: '紹介する場所', type: 'textarea', value: places, max: 1000, required: true, placeholder: 'https://example.com\nX　@example', help: 'サイトや SNS の URL、アカウントの名前。いくつでも' },
];
async function joinScreen(e: Env): Promise<Screen> {
  const v = await viewOf(e);
  return { screen: 'hp.partner.join', title: '参加する', blocks: [
    { type: 'form', id: 'join', fields: [...memberFields('', ''), { key: 'agree', label: '参加の決まりを読んで、同意します（18 歳以上の方）', type: 'toggle', value: false }], submit: { label: '参加する', method: 'POST', path: doPath('partner.join') } },
    { type: 'buttons', items: [{ label: '参加の決まりを読む', open: { url: v.termsUrl } }] }, { type: 'text', text: v.promise },
  ] };
}
async function wordsScreen(e: Env): Promise<Screen> {
  const { me } = await meOf(e);
  return { screen: 'hp.partner.words', title: '紹介の文と画像', blocks: [
    { type: 'text', text: '「PR」の文字は、消さずに使ってください。使ってみた感想を、ひとこと足すのがおすすめです。\nLARU HP で作ったブログでは、アフィリエイトの「リンクを貼る」に紹介リンクを貼ると、商品カードで出せます。' },
    ...me.words.map((w): Block => ({ type: 'copy', label: w.where, text: w.text, share: true })),
    ...me.images.flatMap((i): Block[] => [{ type: 'image', url: `${appOrigin()}${i.url}`, alt: `紹介の画像　${i.name}` }, { type: 'buttons', items: [{ label: `${i.name}を開いて保存する`, open: { url: `${appOrigin()}${i.url}` } }] }]),
  ] };
}
async function monthsScreen(e: Env): Promise<Screen> {
  const { v, me } = await meOf(e);
  return { screen: 'hp.partner.months', title: '月ごとの報酬', blocks: [
    { type: 'stats', title: me.now.label, items: [{ label: '報酬の見込み', value: me.now.amount }] }, { type: 'text', text: me.now.note },
    { type: 'list', id: 'months', title: '月ごと', items: me.months.map((m) => ({ id: m.month, title: m.label, sub: `お支払い ${count(m.count)} 件`, meta: m.reward })), empty: 'まだ、報酬はありません。契約したお客さまが、はじめて料金を払った月から出ます。' },
    ...(me.payouts.length ? [{ type: 'list' as const, id: 'payouts', title: '振り込み', items: me.payouts.map((p, i) => ({ id: `p${i}`, title: p.amount, sub: `${p.label}の分　${p.state}` })) }] : []),
    { type: 'text', text: v.promise },
  ] };
}
async function bankScreen(e: Env): Promise<Screen> {
  const { me } = await meOf(e);
  return { screen: 'hp.partner.bank', title: '振り込み先', blocks: [
    ...(me.bank ? [{ type: 'kv' as const, rows: [{ label: 'いまの口座', value: me.bank }] }] : []),
    { type: 'form', id: 'bank', help: '口座の番号は暗号にして預かり、報酬の振り込みにだけ使います。', fields: [
      { key: 'bank', label: '銀行の名前', type: 'text', max: 40, required: true, placeholder: '例：○○銀行' }, { key: 'branch', label: '支店の名前（か、支店の番号）', type: 'text', max: 40, required: true },
      { key: 'kind', label: '口座の種類', type: 'radio', value: '普通', options: ['普通', '当座', '貯蓄'].map((k) => ({ value: k, label: k })) },
      { key: 'number', label: '口座の番号', type: 'text', input: 'tel', max: 20, required: true, help: 'ゆうちょ銀行は、「振込用」の番号（7 けた）' }, { key: 'holder', label: '口座の名義（カタカナ）', type: 'text', max: 60, required: true, help: '通帳に書いてあるとおりに。ひらがなは、カタカナに直します' },
    ], submit: { label: me.bank ? 'この口座に変える' : 'この口座にする', method: 'POST', path: doPath('partner.bank') } },
    ...(me.bank ? [{ type: 'buttons' as const, items: [{ label: '口座を消す', style: 'danger' as const, method: 'POST' as const, path: doPath('partner.bankOff'), confirm: '登録した口座を消しますか？ 消すと、報酬を振り込めなくなります。' }] }] : []),
  ] };
}
async function memberScreen(e: Env): Promise<Screen> {
  const { me } = await meOf(e);
  return { screen: 'hp.partner.member', title: 'お名前と、紹介する場所', blocks: [{ type: 'form', id: 'member', fields: memberFields(me.name, me.places), submit: { label: '保存する', method: 'POST', path: doPath('partner.member') } }] };
}
const SAME = { name: 'name', places: 'places', agree: 'agree', bank: 'bank', branch: 'branch', kind: 'kind', number: 'number', holder: 'holder', code: 'code' };
const said = (r: { said: string }, back = true): Done => ({ message: r.said, ...(back ? { back: true } : {}) });
const text = (e: OpEnv, keys: string[]) => Object.fromEntries(keys.map((k) => [k, vText(e.values, k) ?? '']));

export const partnerModule: Module = {
  screens: { 'hp.partner': homeScreen, 'hp.partner.join': joinScreen, 'hp.partner.words': wordsScreen, 'hp.partner.months': monthsScreen, 'hp.partner.bank': bankScreen, 'hp.partner.member': memberScreen },
  ops: {
    'partner.join': { method: 'POST', run: async (e) => { if (vBool(e.values, 'agree') !== true) throw fieldError('agree', '参加の決まりを読んで、同意してください'); return said(await act(e, 'join', { ...text(e, ['name', 'places']), agree: true }, SAME)); } },
    'partner.code': { method: 'POST', run: async (e) => { const r = await act(e, 'code', text(e, ['code']), SAME); return { message: r.said, screen: await homeScreen(e) }; } },
    'partner.bank': { method: 'POST', run: async (e) => said(await act(e, 'bank', text(e, ['bank', 'branch', 'kind', 'number', 'holder']), SAME)) },
    'partner.bankOff': { method: 'POST', run: async (e) => said(await act(e, 'bank-off')) },
    'partner.member': { method: 'POST', run: async (e) => said(await act(e, 'member', text(e, ['name', 'places']), SAME)) },
    'partner.leave': { method: 'POST', run: async (e) => { const r = await act(e, 'leave'); return { message: r.said, screen: await homeScreen(e) }; } },
  },
};
