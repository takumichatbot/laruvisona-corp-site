// 写真素材（Unsplash）。GET：さがす（?q=言葉&page=1&industry=業種。言葉が無ければ、その業種の言葉でさがす）。POST：選んで使ったことを知らせる
// 決まり・さがす言葉の扱いは lib/stock-photos.ts
import { NextResponse } from 'next/server';
import { readAiJson } from '@/lib/ai-access';
import { hpContext } from '@/lib/hp-account/context';
import { STOCK_HOME, searchStock, stockUsed, stockWords } from '@/lib/stock-photos';

export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { searchParams } = new URL(req.url);
  const words = stockWords(searchParams.get('industry'));
  const query = (searchParams.get('q') ?? '').trim().slice(0, 80) || words[0];
  const page = Math.min(50, Math.max(1, Math.trunc(Number(searchParams.get('page'))) || 1));
  const r = await searchStock({ q: query, page }, process.env.UNSPLASH_ACCESS_KEY);
  if (!r.ok) {
    const error = r.reason === 'off' ? '写真素材は、いまご利用いただけません。お手持ちの写真をお使いください。'
      : r.reason === 'busy' ? '写真素材が混み合っています。しばらくしてから、もう一度お試しください。'
        : '写真素材を読み込めませんでした。時間をおいて、もう一度お試しください。';
    return NextResponse.json({ error, photos: [] }, { status: r.reason === 'busy' ? 429 : 503 });
  }
  return NextResponse.json({ query, words, photos: r.photos, more: r.more, home: STOCK_HOME });
}

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const body = await readAiJson(req, 2_000);
  if (!body.ok) return body.response;
  // 数えられなくても、写真は使える（画面には何も出さない）
  return NextResponse.json({ ok: await stockUsed(body.data.track, process.env.UNSPLASH_ACCESS_KEY) });
}
