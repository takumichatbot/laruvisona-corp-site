/* HP の画面の記述：お問い合わせ・報告（アプリの中だけで送れる）。2026-12-22
  ・アプリの「アカウントと契約」から開く。電話・チャット・SEO・HP の中身の画面の「報告する」も、ここへ来る（about・ref で受ける）
  ・AI が作った内容と、迷惑な相手の報告の窓口（Apple の審査の決まり 1.2・Google Play の AI 生成コンテンツの決まり：アプリの中から報告できること）
  ・ログインしている人なら、権限やプランに関係なく送れる。サイトが無い会社でも開ける
*/
import { claimPublicRate } from '@/lib/public-rate-limit';
import { supportSender } from '../support-mail';
import type { Env, Module, OpEnv } from '../registry';
import { troubleRows } from './help';
import { AppFail, doPath, fieldError, invalid, vText, type Block, type Screen } from '../wire';

const KINDS = [
  { value: 'howto', label: '使い方・うまく動かない' },
  { value: 'ai', label: 'AI が作った内容を報告する', help: '間違い・不適切な文や画像など' },
  { value: 'abuse', label: '迷惑な相手・書き込みを報告する' },
  { value: 'billing', label: 'お支払い・解約' },
  { value: 'other', label: 'そのほか' },
];
const kindOf = (v: unknown) => KINDS.find((k) => k.value === v) ?? null;

/** 報告する対象（アプリが付ける。種類と番号だけ）。例：chat:123 */
const REFS: Record<string, string> = { chat: 'チャットの会話', call: '電話の受付', seo: 'SEO の記事', hp: 'HP のサイト' };
function refOf(v: string | undefined): { key: string; label: string } | null {
  const m = /^(chat|call|seo|hp):([A-Za-z0-9_-]{1,80})$/.exec(v ?? '');
  return m ? { key: `${m[1]}:${m[2]}`, label: `${REFS[m[1]]}（番号 ${m[2]}）` } : null;
}

async function supportScreen(e: Env): Promise<Screen> {
  const email = e.ctx.user.email ?? '';
  const ref = refOf(e.params.ref);
  const about = kindOf(e.params.about);
  const blocks: Block[] = [];
  if (ref) blocks.push({ type: 'note', tone: 'info', text: `いま見ていた${ref.label}について送ります。どの部分のことかを、書いてください。` });
  // 送る前に、すぐ直ることがある困りごと（何かを報告するために開いたときは、出さない）
  const troubles = ref || about ? [] : troubleRows(e.params.site);
  if (troubles.length) blocks.push({ type: 'list', id: 'trouble', title: 'よくある困りごと', items: troubles });
  blocks.push({
    type: 'form', id: 'support', unsaved: 'まだ送信していません。',
    help: email ? `お返事は、${email} へメールでお送りします。` : undefined,
    fields: [
      { key: 'kind', label: '内容', type: 'radio', required: true, value: about?.value ?? null, options: KINDS },
      { key: 'text', label: 'くわしく', type: 'textarea', required: true, max: 3000, placeholder: 'いつ・どの画面で・どうなったか' },
    ],
    submit: { label: '送る', method: 'POST', path: doPath('support.send', { ref: ref?.key }) },
  });
  return { screen: 'hp.support', title: 'お問い合わせ・報告', blocks };
}

const jaTime = (d: Date) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' }).format(d);

async function send(e: OpEnv) {
  const email = e.ctx.user.email ?? '';
  if (!email) throw invalid('メールアドレスを確かめられないため、いまは送れません。');
  const kind = kindOf(vText(e.values, 'kind'));
  if (!kind) throw fieldError('kind', '内容を選んでください。');
  const text = (vText(e.values, 'text') ?? '').trim();
  if (!text) throw fieldError('text', 'くわしく書いてください。');
  if (text.length > 3000) throw fieldError('text', '3000 文字までで書いてください。');
  const ref = refOf(e.params.ref);
  // 人ごとに 1 時間 10 回まで（数えられないときは、送らない）
  const rate = await claimPublicRate(e.ctx.service() as never, 'app-support', e.ctx.user.id, 10, 3600).catch(() => 'unavailable' as const);
  if (rate === 'limited') throw new AppFail(429, '送れる回数を超えました。1 時間ほどおいて、もう一度お試しください。');
  if (rate === 'unavailable') throw new AppFail(503, 'いまは受け付けられません。時間をおいて、もう一度お試しください。');
  const cid = e.ctx.scope.mode === 'larubot' ? e.ctx.scope.cid : null;
  const r = await supportSender()({
    replyTo: email,
    subject: `【LARU アプリ】${kind.label}`,
    text: [
      `種類：${kind.label}`,
      ...(ref ? [`対象：${ref.label}`] : []),
      `会社：${cid ?? '—'}`,
      `送った人：${email}`,
      `日時：${jaTime(e.now)}`,
      '',
      '――――――――',
      text,
      '――――――――',
      '',
      'このメールに返信すると、送った人へ届きます。',
    ].join('\n'),
  });
  if (!r.ok) throw new AppFail(503, '送れませんでした。時間をおいて、もう一度お試しください。');
  return { message: '送りました。お返事は、メールでお送りします。', back: true };
}

export const supportModule: Module = {
  screens: { 'hp.support': supportScreen },
  ops: { 'support.send': { method: 'POST', run: send } },
};
