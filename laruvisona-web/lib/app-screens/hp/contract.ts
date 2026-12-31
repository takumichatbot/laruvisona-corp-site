/*
  HP：ご契約（Web で、カードで申し込んだもの）。2026-12-31
  次の更新日・領収書・解約・解約をやめるまで、アプリの中だけでできるように（前は「Web の管理画面か、メールで」だった）。
  読み書きは /api/account/contract（会社の管理者だけ）。アプリで買った契約は、ストアの「サブスクリプションの管理」のまま。
  ここからは、買う・お支払いの画面を開かない（カードの変更は、Web の「お支払い・解約」）
*/
import { contractDay, type WebContract } from '@/lib/hp-account/web-contract';
import { failFrom, need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, type Block, type Done, type Screen } from '../wire';
import { hpPlanName } from './site';

const PATH = '/api/account/contract', TITLE = 'ご契約';

export function contractBlocks(c: WebContract | null): Block[] {
  if (!c) return [{ type: 'note', tone: 'info', text: 'この会社に、Web で申し込んだご契約はありません。', action: { label: 'LARU HP のプランを見る', open: { plans: 'hp' } } }];
  const name = c.set ?? hpPlanName(c.plan), until = c.until ? contractDay(c.until) : null, blocks: Block[] = [];
  if (c.status === 'past_due') blocks.push({ type: 'note', tone: 'warn', title: 'お支払いの確認ができていません', text: '登録のカードで、お支払いができませんでした。カードは、Web の管理画面の「ご契約」で替えられます。直るまでのあいだ、公開中のサイトが止まることがあります。' });
  if (c.endsAt) blocks.push({ type: 'note', tone: 'warn', title: '解約の手続きが済んでいます', text: `${contractDay(c.endsAt)}まで、これまでどおり使えます。そのあとのお支払いはありません。`,
    action: { label: '解約をやめて、続けて使う', style: 'primary', method: 'POST', path: doPath('contract.keep'), confirm: { title: '続けて使いますか？', text: `${contractDay(c.endsAt)}に、次のお支払いがあります。`, ok: '続けて使う' } } });
  blocks.push({ type: 'kv', rows: [
    { label: 'プラン', value: name }, { label: 'お支払い', value: `カード（${c.every === 'year' ? '年払い' : '月払い'}）` },
    ...(c.endsAt ? [{ label: '使える最後の日', value: contractDay(c.endsAt) }] : until ? [{ label: '次の更新日', value: until }] : []),
  ] });
  blocks.push({ type: 'list', id: 'receipts', title: '領収書・請求書', items: c.receipts.map((r) => ({ id: r.id, title: contractDay(r.at), meta: `${r.amount.toLocaleString('ja-JP')}円`, open: { url: r.url } })), empty: 'まだありません。お支払いが済むと、ここにならびます。' });
  if (c.receipts.length) blocks.push({ type: 'text', text: '開いた画面で、請求書と領収書の PDF を保存できます。' });
  if (!c.endsAt) blocks.push(c.cancelableFrom
    ? { type: 'text', text: `最低のご契約期間は、${contractDay(c.cancelableFrom)}までです。そのあとから、ここで解約できます。` }
    : { type: 'buttons', items: [{ label: '解約する', style: 'danger', method: 'POST', path: doPath('contract.end'), confirm: { title: '解約しますか？',
      text: `${until ? `${until}まで、これまでどおり使えます。` : '今の期間の終わりまで使えます。'}そのあとのお支払いはありません。\nその日を過ぎると、公開中のサイトは止まります${c.set ? '。電話の受付・チャット・記事も、同じ日に止まります' : ''}。サイトの中身と、届いた問い合わせは残ります。`, ok: '更新を止めて、解約する' } }] });
  blocks.push({ type: 'list', id: 'more', items: [{ id: 'plans', title: 'LARU HP のプランを見る', open: { plans: 'hp' } }] });
  return blocks;
}
const screenOf = (c: WebContract | null): Screen => ({ screen: 'hp.contract', title: TITLE, blocks: contractBlocks(c) });
async function contractScreen(e: Env): Promise<Screen> {
  return screenOf((need(await e.api('GET', PATH), 'ご契約の様子を読み込めませんでした。') as { contract: WebContract | null }).contract);
}
async function act(e: OpEnv, action: 'end' | 'keep'): Promise<Done> {
  const r = await e.api('POST', PATH, { action });
  if (!r.ok) throw failFrom(r);
  const c = (r.data as { contract: WebContract | null }).contract;
  return { message: action === 'end' ? `解約の手続きをしました。${c?.endsAt ? `${contractDay(c.endsAt)}まで使えます。` : ''}` : '解約をやめました。これまでどおり、続けて使えます。', screen: screenOf(c) };
}

export const contractModule: Module = {
  screens: { 'hp.contract': contractScreen },
  ops: { 'contract.end': { method: 'POST', run: (e) => act(e, 'end') }, 'contract.keep': { method: 'POST', run: (e) => act(e, 'keep') } },
};
