import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { PlacesError, searchPlaces } from '@/lib/google-places';

/** Google のお店を、名前と地域でさがす（口コミを読むお店を選ぶため）。人ごとに 1 時間 30 回まで */
export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  if (q.length < 2 || q.length > 120) return NextResponse.json({ error: 'お店の名前を入れてください' }, { status: 400 });
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return NextResponse.json({ error: 'いまは、さがせません', code: 'refused' }, { status: 503 });
  const rate = await claimPublicRate(c.ctx.service() as never, 'google-places', c.ctx.user.id, 30, 3600).catch(() => 'unavailable' as const);
  if (rate === 'limited') return NextResponse.json({ error: 'さがした回数が多すぎます。1 時間ほどおいて、もう一度お試しください' }, { status: 429 });
  try { return NextResponse.json({ places: await searchPlaces(q, key) }); }
  catch (e) { return NextResponse.json({ error: 'いまは、さがせません。時間をおいて、もう一度お試しください', code: e instanceof PlacesError ? e.code : 'unavailable' }, { status: 503 }); }
}
