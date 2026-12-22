/*
  AI に送る内容の説明と、送ってよいかの答え。2026-12-22
  Apple の審査の決まり 5.1.2(i)：個人の情報を第三者（AI の会社を含む）へ渡すときは、何を・だれに渡すかを示して、先に許可をもらう。
  ・ログインのあと、この端末で初めて使うアカウントに、ホームより先に聞く（main.ts の afterLogin）。断っても、AI を使わない操作は全部使える
  ・内容を AI へ送る操作（下書き・要約・書き直し・読み取り・記事をつくる など）は、同意があるときだけ行う。無ければ、押したときに聞く
  ・答えは、この端末・このアカウントごとに持つ（サーバーへは送らない。入れ直した端末・別の端末では、もう一度聞く）。アカウントの画面で、いつでも変えられる
  ・送る内容・送り先を変えたら AI_NOTICE_VERSION を上げる（前の答えは使わず、もう一度聞く）
  送り先の元：larubot.tokyo のプライバシーポリシーの第 3 条・第 4 条（Google Gemini API・OpenAI API）、LARU HP のサーバーの app/api/ai/*（Anthropic API）
*/
import type { TabId } from './intro';

export const AI_NOTICE_VERSION = '2026-12-22';

export type AiNotice = { tab: Exclude<TabId, 'home'>; product: string; data: string; to: string };
export const AI_NOTICE: AiNotice[] = [
  { tab: 'call', product: '電話（LARU CALL）', data: '通話の音声と文字、お客さまのお名前・電話番号・ご用件、会社の Q&A', to: 'OpenAI、Google（Gemini）' },
  { tab: 'chat', product: 'チャット（LARUbot）', data: 'お客さまとの会話と画像、登録した Q&A・資料、名刺の写真、メールの内容', to: 'Google（Gemini）、OpenAI' },
  { tab: 'seo', product: 'SEO（LARU SEO）', data: 'キーワード、記事の文、会社の紹介', to: 'Google（Gemini）、OpenAI' },
  { tab: 'hp', product: 'HP（LARU HP）', data: 'サイトの文、お問い合わせ・会話・口コミの内容', to: 'Anthropic（Claude）' },
];

export type AiAnswer = 'yes' | 'no';
/** この端末に置く名前（アカウントごと） */
export const aiAnswerKey = (accountId: string) => `laruhp.app.ai:${accountId}`;
export const writeAnswer = (answer: AiAnswer, now: Date): string => JSON.stringify({ v: AI_NOTICE_VERSION, answer, at: now.toISOString() });
/** 置いてある答え。まだ聞いていない・前の版の説明への答え・読めないものは null（もう一度聞く） */
export function readAnswer(raw: string | null | undefined): { answer: AiAnswer; at: string | null } | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { v?: unknown; answer?: unknown; at?: unknown } | null;
    if (!o || o.v !== AI_NOTICE_VERSION || (o.answer !== 'yes' && o.answer !== 'no')) return null;
    return { answer: o.answer, at: typeof o.at === 'string' && !Number.isNaN(new Date(o.at).getTime()) ? o.at : null };
  } catch { return null; }
}

/*
  サーバーの画面の記述の「押せるもの」が、内容を AI の会社へ送るか。
  ・記述に印（ai: true／false）があれば、それに従う
  ・印の無い記述（larubot が印を付ける前）は、口の道と、押せるものの名前で見分ける。名前で見るのは POST だけ（保存は設定を変えるだけなので）
*/
const AI_PATHS = [
  /\/app\/seo\/articles(\/bulk|\/strategy|\/fix-slugs|\/repair-all|\/audit-artifacts)?$/,
  /\/app\/seo\/articles\/[^/]+\/(rewrite|repair|internal-links|meta-draft|ai\/[a-z-]+)$/,
  /\/app\/seo\/(recon|autopilot|keywords\/(from-url|mine)|performance\/growth)$/,
  /\/app\/bot\/aio\/check$/,
  /\/app\/bot\/crm\/(cards\/scan|automation\/suggest|contacts\/[^/]+\/mail\/draft|mail\/[^/]+\/draft)$/,
  /\/app\/call\/voice\/preview$/,
];
export function sendsToAi(o: { method: string; path: string; label?: string | null; flag?: unknown }): boolean {
  if (typeof o.flag === 'boolean') return o.flag;
  const path = o.path.split('?')[0];
  if (o.method === 'GET' || o.method === 'DELETE') return false;
  if (AI_PATHS.some((re) => re.test(path))) return true;
  return o.method === 'POST' && /AI/.test(o.label ?? '');
}
