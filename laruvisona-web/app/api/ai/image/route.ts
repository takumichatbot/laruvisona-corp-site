import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import { readAiJson } from '@/lib/ai-access';

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  // AI は作る・直すための機能。LARU アカウントでは admin と member だけ（閲覧のみは 403、画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;
  // 日本語の画面に英語の内部メッセージを出さない。何が起きたかを利用者の言葉で返す。
  if (!apiKey) return NextResponse.json({ error: 'AIでの画像作成は、いまご利用いただけません。お手数ですが写真をアップロードしてください。' }, { status: 503 });

  const input=await readAiJson(req,2000);
  if(!input.ok)return input.response;
  const { prompt } = input.data;
  if (typeof prompt!=='string'||!prompt.trim()||prompt.length>800) return NextResponse.json({ error: 'prompt required' }, { status: 400 });
  const denied=await aiAccessRefusal(c.ctx,'image-generation',3);
  if(denied)return denied;

  const safePrompt = `Professional business website hero image. ${prompt}. Photorealistic, high quality, wide format, no text, no watermark.`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: safePrompt }],
        parameters: { sampleCount: 1, aspectRatio: '16:9' },
      }),
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = (err as { error?: { message?: string } }).error?.message || 'Image generation failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  const data = await res.json() as { predictions?: { bytesBase64Encoded: string; mimeType: string }[] };
  const pred = data.predictions?.[0];
  if (!pred) return NextResponse.json({ error: 'No image returned' }, { status: 500 });

  const dataUrl = `data:${pred.mimeType};base64,${pred.bytesBase64Encoded}`;
  return NextResponse.json({ url: dataUrl });
}
