// お客さまの「いまのホームページ」の写真を使う。POST { url }：写真の一覧／POST { photo, from }：選んだ 1 枚を、こちらの置き場所に取り込む
// 取りに行くのは safeFetch だけ（社内のアドレスなどへは行かない）。取り込みの枚数は、写真の追加（/api/images/upload）と同じ数え方
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { claimBuilderUsage, readAiJson } from '@/lib/ai-access';
import { hpContext } from '@/lib/hp-account/context';
import { builderAccessRefusal, freeUploadRefusal } from '@/lib/hp-account/plan';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readSitePages, siteStartUrl } from '@/lib/migration-fetch';
import { photosFromPages } from '@/lib/migration-photos';
import { bringSitePhoto } from '@/lib/site-photo';

const BRING_ERROR = {
  blocked: '安全のため、この写真は取り込めません。', fetch: 'この写真を読み込めませんでした。ほかの写真を選んでください。', big: '10MB までの写真を選んでください。',
  not_photo: 'この画像は使えません。ほかの写真を選んでください。', small: 'この写真は小さすぎます。ほかの写真を選んでください。', store: '写真を保存できませんでした。時間をおいて、もう一度お試しください。',
} as const;

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope) ?? await builderAccessRefusal(c.ctx);
  if (refused) return refused;
  const body = await readAiJson(req, 8_000);
  if (!body.ok) return body.response;
  const db = c.ctx.db as unknown as SupabaseClient;

  if (typeof body.data.photo === 'string') {
    if (!/^https?:\/\//.test(body.data.photo) || body.data.photo.length > 2048) return NextResponse.json({ error: '写真を選び直してください。' }, { status: 400 });
    const limited = await claimBuilderUsage(db, 'image-upload', 30) ?? await freeUploadRefusal(c.ctx);
    if (limited) return limited;
    const made = await bringSitePhoto(c.ctx, body.data.photo, typeof body.data.from === 'string' ? body.data.from.slice(0, 2000) : null);
    if ('url' in made) return NextResponse.json({ url: made.url });
    return NextResponse.json({ error: BRING_ERROR[made.error] }, { status: made.error === 'store' ? 503 : 422 });
  }

  const start = siteStartUrl(body.data.url);
  if (!start) return NextResponse.json({ error: 'ホームページの URL を入れてください（例：https://example.com）。' }, { status: 400 });
  const limited = await claimBuilderUsage(db, 'site-photos', 20);
  if (limited) return limited;
  const read = await readSitePages(start);
  if (!read.ok) return NextResponse.json({ error: read.reason === 'blocked_url' ? '安全のため、この URL は読み込めません。' : 'ホームページを開けませんでした。URL を確かめてください。' }, { status: read.reason === 'blocked_url' ? 400 : 422 });
  const photos = photosFromPages(read.pages);
  if (!photos.length) return NextResponse.json({ error: '使える写真が見つかりませんでした。' }, { status: 422 });
  return NextResponse.json({ from: read.pages[0]?.url ?? start, photos, more: false });
}
