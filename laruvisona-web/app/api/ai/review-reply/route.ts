import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import Anthropic from '@anthropic-ai/sdk';
import { safeErrorMessage, logError } from '@/lib/api-error';
import { readAiJson } from '@/lib/ai-access';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';
import { CLAUDE_FAST, claudeText } from '@/lib/ai-claude';

// POST /api/ai/review-reply
// body: { reviewText, reviewerName, rating, businessName, industry }
// Returns: { replies: string[] }  (3 suggested replies to choose from)

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  // AI は作る・直すための機能。LARU アカウントでは admin と member だけ（閲覧のみは 403、画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const denied=await aiAccessRefusal(c.ctx,'assistant',30);
  if(denied)return denied;
  const parsed=await readAiJson(req,64_000);
  if(!parsed.ok)return parsed.response;

  const { reviewText, reviewerName, rating, businessName, industry } = parsed.data as {
    reviewText: string;
    reviewerName?: string;
    rating: number;
    businessName: string;
    industry?: string;
  };

  if (!reviewText || !rating || !businessName) {
    return NextResponse.json({ error: 'reviewText, rating, businessName required' }, { status: 400 });
  }

  const sentiment = rating >= 4 ? 'ポジティブ（高評価）' : rating === 3 ? '中立（普通）' : 'ネガティブ（低評価・クレーム）';

  const prompt = `あなたは日本のローカルビジネス「${businessName}」のオーナーです。
Googleマップの口コミに対して、誠実で親しみやすい返信文を作成してください。

## 口コミ情報
- 投稿者: ${reviewerName || '匿名'}
- 評価: ${rating}★ / 5★ (${sentiment})
- 口コミ内容: 「${reviewText}」
${industry ? `- 業種: ${industry}` : ''}

## 返信のルール
- 必ず「${reviewerName || 'お客様'}様」と呼びかける
- 100〜200文字で簡潔に
- ネガティブな場合は謝罪 + 改善策を提示
- ポジティブな場合は感謝 + 再来店を促す
- 定型文にならないよう自然な言葉で

## 出力形式 (JSONのみ)
{
  "replies": [
    "返信案1（丁寧・フォーマル寄り）",
    "返信案2（親しみやすい・カジュアル寄り）",
    "返信案3（具体的な内容に触れたもの）"
  ]
}`;

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const msg = await meteredAnthropic(c.ctx, anthropic).messages.create({
      model: CLAUDE_FAST,
      max_tokens: 1500,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = claudeText(msg);
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return NextResponse.json({ error: 'AI の答えを読み取れませんでした。もう一度お試しください' }, { status: 500 });

    const parsed = JSON.parse(match[0]) as { replies: string[] };
    return NextResponse.json(parsed);
  } catch (e) {
    logError('ai/review-reply', e);
    return NextResponse.json({ error: safeErrorMessage(e) }, { status: 500 });
  }
}
