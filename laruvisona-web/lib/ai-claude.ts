/*
  Claude の呼び方（どのモデルを・どう呼ぶか）を 1 か所に。2026-12-22
  ・速い仕事（文の案・直し・翻訳・要約・診断・返信の案）：claude-haiku-5-5。考える時間は取らない（前の Haiku 4.5 と同じ速さ・同じ動き）
  ・サイトの初めの文をまとめて作る仕事：claude-sonnet-5-6。考える時間を切れないモデルなので、いちばん軽い（effort: low）
  ・前（Haiku 4.5・Sonnet 4.6）との違い（https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide・…/sonnet-5-6/migration-guide）：
      同じ文でもトークンの数が 3 割ほど多い（max_tokens を増やしてある）・答えの先頭が文とは限らない（claudeText で、文だけを読む）・
      temperature などの値と、答えの書き出しを渡す呼び方は断られる（もともと使っていない）
  ・新しいモデルが使えない・頼み方を断られたとき（404・400）は、前のモデルで 1 回だけやり直す（AI の機能が、いっぺんに止まらないように）
*/
import type Anthropic from '@anthropic-ai/sdk';

export const CLAUDE_FAST = 'claude-haiku-5-5';
export const CLAUDE_WRITER = 'claude-sonnet-5-6';
/** 新しいモデルが使えないときに使う、前のモデル */
export const CLAUDE_BEFORE: Readonly<Record<string, string>> = { [CLAUDE_FAST]: 'claude-haiku-4-5-20251001', [CLAUDE_WRITER]: 'claude-sonnet-4-6' };

type Params = Anthropic.MessageCreateParamsNonStreaming;
type CreateFn = (params: Params, options?: Anthropic.RequestOptions) => Promise<Anthropic.Message>;

/** モデルごとの決まりを足す（呼ぶ側が書いたものは、そのまま） */
export function claudeParams(params: Params): Params {
  if (params?.model === CLAUDE_FAST) return { thinking: { type: 'disabled' }, ...params };
  if (params?.model === CLAUDE_WRITER) return { output_config: { effort: 'low' }, ...params };
  return params;
}

export async function createWithFallback(create: CreateFn, params: Params, options?: Anthropic.RequestOptions): Promise<Anthropic.Message> {
  try { return await create(claudeParams(params), options); }
  catch (e) {
    const status = (e as { status?: number } | null)?.status;
    const before = CLAUDE_BEFORE[(params?.model ?? '') as string];
    if (!before || (status !== 400 && status !== 404)) throw e;
    console.error('[ai] 新しいモデルで断られたので、前のモデルで頼みます', params.model, status, (e as Error)?.message?.slice(0, 160));
    return create({ ...params, model: before }, options);
  }
}

/** Claude を、上の決まりで呼ぶ（会社の月の枠に数えるときは lib/hp-account/usage-budget.ts の meteredAnthropic） */
export const askClaude = (client: Anthropic, params: Params, options?: Anthropic.RequestOptions) => createWithFallback((p, o) => client.messages.create(p, o), params, options);

/** 答えの文だけをつなぐ。答えられなかった（断られた・空）ときは空文字 */
export function claudeText(message: { content?: Array<{ type: string; text?: string }> | null } | null | undefined): string {
  return (message?.content ?? []).filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text as string).join('').trim();
}
