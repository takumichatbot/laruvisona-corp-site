/*
  AI に送る内容の説明と、送ってよいかの答え。2026-12-22
  Apple の審査の決まり 5.1.2(i)：個人の情報を第三者（AI の会社を含む）へ渡すときは、何を・だれに渡すかを示して、先に許可をもらう。
  ・ログインのあと、この端末で初めて使うアカウントに、ホームより先に聞く（main.ts の afterLogin）。断っても、AI を使わない操作は全部使える
  ・内容を AI へ送る操作（下書き・要約・書き直し・読み取り・記事をつくる など）は、同意があるときだけ行う。無ければ、押したときに聞く
  ・答えは、この端末・このアカウントごとに持つ（サーバーへは送らない。入れ直した端末・別の端末では、もう一度聞く）。アカウントの画面で、いつでも変えられる
  ・送る内容・送り先を変えたら AI_NOTICE_VERSION を上げる（前の答えは使わず、もう一度聞く）
  送り先の元：larubot.tokyo のプライバシーポリシーの第 3 条・第 4 条（Google Gemini API・OpenAI API。中身は larubot の 38 回目の返事の 1-1 の表）、
  LARU HP のサーバーの app/api/ai/*（Anthropic API。写真を作る・ホームページを読むのは Google Gemini API）。laruvisona.jp/privacy の LARU アプリの章・審査のメモと、同じことを書く
*/
import type { TabId } from './intro';

export const AI_NOTICE_VERSION = '2026-12-22.3';

export type AiNotice = { tab: Exclude<TabId, 'home'>; product: string; data: string; to: string };
export const AI_NOTICE: AiNotice[] = [
  { tab: 'call', product: '電話（LARU CALL）', data: '通話の音声と文字（留守番電話の音声を含みます）、お客さまのお名前・電話番号・ご用件、会社の Q&A と会社の情報、AI からかける電話の「お伝えすること」', to: 'OpenAI、Google（Gemini）' },
  { tab: 'chat', product: 'チャット（LARUbot）', data: 'お客さまとの会話と画像、登録した Q&A・資料・商品、名刺の写真、メールの内容、お客さま・案件の情報（お名前・会社名・対応の記録）、会社の情報', to: 'Google（Gemini）、OpenAI' },
  { tab: 'seo', product: 'SEO（LARU SEO）', data: 'キーワード、記事の文、会社の紹介、調べるサイトの URL と公開されている中身、ホームページのチャットでお客さまが書いた質問（キーワードを拾うとき）', to: 'Google（Gemini）、OpenAI' },
  { tab: 'hp', product: 'HP（LARU HP）', data: 'サイトの文、お問い合わせ・会話・口コミの内容、AI で写真を作るときの説明の文、取り込むホームページの URL と公開されている中身', to: 'Anthropic（Claude）、Google（Gemini）' },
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
  内容を AI の会社へ送る操作の見分け方（2026-12-22・larubot の 38 回目の 2-1）
  ・画面の記述（larubot・HP のサーバー）：押せるもの・入力のまとまりの送信に付く印 ai: true のとおり（src/laru-screens.ts）。
    無い・false は、送らない操作。前の、口の道と名前（「AI」とあるもの）で見分けるやり方は外した
  ・記述の欄にも印が付く（切り替えの欄。オンにして保存すると、あとで送り始めるもの）。オンにする保存の前に聞く（startsAi）
  ・記述の外：記事の本文の AI（書き直し・画像）は、いつも送る（src/main.ts が、呼ぶ前に聞く）
  ・アプリの中で開く larubot の画面のうち、開くと AI の会社へ送るもの（下の AI_PAGES）は、開く前に聞く
*/
/** ブラウザで AI と話して試す：マイクの音声が OpenAI へ送られる */
const AI_PAGES = [/^\/in-app\/call\/try(?:[/?#]|$)/];
export const opensAiPage = (path: string): boolean => AI_PAGES.some((re) => re.test(path));
