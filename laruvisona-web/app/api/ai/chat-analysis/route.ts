import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import Anthropic from '@anthropic-ai/sdk';
import { safeErrorMessage, logError } from '@/lib/api-error';
import { claimBuilderUsage, readAiJson } from '@/lib/ai-access';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';
import { CLAUDE_FAST, claudeText } from '@/lib/ai-claude';

// POST /api/ai/chat-analysis
// Analyzes LARUbot conversation history to extract FAQs and pain points
// body: { siteId }

interface ChatAnalysis {
  faqs: Array<{ question: string; frequency: number; suggestedAnswer: string }>;
  painPoints: Array<{ topic: string; count: number; description: string }>;
  popularTopics: Array<{ topic: string; count: number }>;
  summary: string;
  conversationCount: number;
}

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  // AI は作る・直すための機能。LARU アカウントでは admin と member だけ（閲覧のみは 403、画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  const denied=await aiAccessRefusal(c.ctx,'assistant',30);
  if(denied)return denied;
  const parsed=await readAiJson(req,64_000);
  if(!parsed.ok)return parsed.response;

  const featureLimit=await claimBuilderUsage(c.ctx.db,'chat-analysis',5);
  if(featureLimit)return featureLimit;

  const { siteId } = parsed.data as { siteId: string };
  if (!siteId) return NextResponse.json({ error: 'siteId required' }, { status: 400 });

  // Verify ownership
  const { data: site } = await c.ctx.db
    .from('sites')
    .select('id, name, industry')
    .eq('id', siteId)
    .eq(owner.column, owner.value)
    .single();

  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  const service = c.ctx.service();

  // Fetch last 30 days of conversations
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: conversations } = await service
    .from('larubot_conversations')
    .select('messages, summary, updated_at')
    .eq('site_id', siteId)
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (!conversations || conversations.length === 0) {
    return NextResponse.json({
      ok: true,
      analysis: null,
      message: 'チャット履歴がまだありません。LARUbotを有効にしてしばらくお待ちください。',
    });
  }

  // Extract user messages for analysis
  type Message = { role: 'user' | 'assistant'; content: string };
  const userMessages: string[] = [];
  for (const conv of conversations) {
    const msgs = conv.messages as Message[];
    if (Array.isArray(msgs)) {
      userMessages.push(
        ...msgs
          .filter((m) => m.role === 'user' && m.content?.length > 5)
          .map((m) => m.content.slice(0, 300))
      );
    }
  }

  if (userMessages.length === 0) {
    return NextResponse.json({ ok: true, analysis: null, message: 'ユーザーメッセージが見つかりませんでした。' });
  }

  const prompt = `あなたは「${site.name}」（${site.industry || '事業'}）のLARUbotチャット履歴アナリストです。
過去30日間のユーザーメッセージを分析して、よくある質問・課題・人気トピックを抽出してください。

## ユーザーメッセージ一覧（${userMessages.length}件）
${userMessages.slice(0, 100).map((m, i) => `${i + 1}. ${m}`).join('\n')}

## 出力形式 (JSONのみ)
{
  "faqs": [
    {
      "question": "よく聞かれる質問（自然な言葉で）",
      "frequency": 5,
      "suggestedAnswer": "推奨回答（LARUbotに登録するとよい内容）"
    }
  ],
  "painPoints": [
    {
      "topic": "悩み・課題のカテゴリ",
      "count": 3,
      "description": "どんな課題か・改善のヒント"
    }
  ],
  "popularTopics": [
    { "topic": "話題のトピック名", "count": 8 }
  ],
  "summary": "全体的な傾向の説明（2〜3文）"
}

faqs: 上位5件、painPoints: 上位3件、popularTopics: 上位5件。`;

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const msg = await meteredAnthropic(c.ctx, anthropic).messages.create({
      model: CLAUDE_FAST,
      max_tokens: 3000,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = claudeText(msg);
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return NextResponse.json({ error: 'AI の答えを読み取れませんでした。もう一度お試しください' }, { status: 500 });

    const result = JSON.parse(match[0]) as Omit<ChatAnalysis, 'conversationCount'>;
    const analysis: ChatAnalysis = {
      ...result,
      conversationCount: conversations.length,
    };

    // Cache result
    const { data: existingSettings } = await c.ctx.db.from('sites').select('settings_json').eq('id', siteId).single();
    const settings = (existingSettings?.settings_json as Record<string, unknown>) || {};
    await c.ctx.db.from('sites').update({
      settings_json: { ...settings, chat_analysis: analysis, chat_analysis_at: new Date().toISOString() },
    }).eq('id', siteId);

    return NextResponse.json({ ok: true, analysis, analyzedAt: new Date().toISOString() });
  } catch (e) {
    logError('ai/chat-analysis', e);
    return NextResponse.json({ error: safeErrorMessage(e) }, { status: 500 });
  }
}
