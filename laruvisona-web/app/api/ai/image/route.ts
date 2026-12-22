import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import { readAiJson } from '@/lib/ai-access';
import { makePicture, type Aspect } from '@/lib/gemini';
import { storeSitePhoto } from '@/lib/site-photo';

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
  const denied=await aiAccessRefusal(c.ctx,'image-generation',12);
  if(denied)return denied;

  // 形：横長（サイトの上の大きな写真）が標準。節の写真には 4:3・1:1
  const aspect: Aspect = input.data.aspect === '4:3' || input.data.aspect === '1:1' ? input.data.aspect : '16:9';
  const made = await makePicture(`Professional business website photo. ${prompt.trim()}. Photorealistic, natural light, high quality, no text, no letters, no logo, no watermark.`, aspect, apiKey);
  if (!made.ok) {
    return NextResponse.json({ error: made.reason === 'refused' ? 'この内容では、写真を作れませんでした。言葉を変えて、もう一度お試しください。'
      : made.reason === 'busy' ? 'AI が混み合っています。少し時間をおいて、もう一度お試しください。' : '写真を作れませんでした。時間をおいて、もう一度お試しください。' }, { status: made.reason === 'refused' ? 422 : 503 });
  }
  const stored = await storeSitePhoto(c.ctx, made.bytes, 'ai');
  if ('error' in stored) {
    console.error('[ai/image] 作った写真を置けませんでした', stored.error.slice(0, 160));
    return NextResponse.json({ error: '作った写真を保存できませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  }
  return NextResponse.json({ url: stored.url });
}
