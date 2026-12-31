import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { placeInfo, PlacesError } from '@/lib/google-places';

export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const placeId = new URL(req.url).searchParams.get('placeId');
  if (!placeId || placeId.length > 256 || /[\u0000-\u001f\u007f]/.test(placeId)) {
    return NextResponse.json({ error: 'placeId required' }, { status: 400 });
  }
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return NextResponse.json({ error: 'いまは、Google のお店の情報を読み込めません。時間をおいて、もう一度お試しください' }, { status: 503 });
  try { return NextResponse.json(await placeInfo(placeId, key)); }
  catch (e) {
    const code = e instanceof PlacesError ? e.code : 'unavailable';
    return NextResponse.json({ error: code === 'not_found' ? 'この ID のお店が見つかりませんでした' : '口コミを読み込めませんでした。時間をおいて、もう一度お試しください', code }, { status: code === 'not_found' ? 404 : 503 });
  }
}
