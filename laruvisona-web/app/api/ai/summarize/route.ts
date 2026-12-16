import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import Anthropic from '@anthropic-ai/sdk';
import { readAiJson } from '@/lib/ai-access';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';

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

  const { text } = parsed.data as { text: string };
  if (!text || text.length < 10) return NextResponse.json({ error: 'text required' }, { status: 400 });

  const client = new Anthropic();
  const msg = await meteredAnthropic(c.ctx, client).messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 200,
    messages: [{
      role: 'user',
      content: `以下の問い合わせ内容を日本語で2〜3文に要約してください。重要な要望や懸念点を含めてください。\n\n${text}`,
    }],
  });

  const summary = (msg.content[0] as { type: string; text: string }).text?.trim() || null;
  return NextResponse.json({ summary });
}
