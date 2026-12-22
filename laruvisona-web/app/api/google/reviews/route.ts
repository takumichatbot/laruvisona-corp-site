import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';

export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;

  const { searchParams } = new URL(req.url);
  const placeId = searchParams.get('placeId');
  if (!placeId || placeId.length > 256 || /[\u0000-\u001f\u007f]/.test(placeId)) {
    return NextResponse.json({ error: 'placeId required' }, { status: 400 });
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'Google Places API key not configured' }, { status: 500 });

  let res: Response;
  try {
    res = await fetch(
      `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=name,rating,user_ratings_total,reviews&language=ja&key=${apiKey}`,
      { signal: AbortSignal.timeout(12_000) },
    );
  } catch {
    return NextResponse.json({ error: 'Places API unavailable' }, { status: 503 });
  }

  if (!res.ok) return NextResponse.json({ error: 'Places API error' }, { status: 500 });

  const data = await res.json() as {
    result?: {
      name?: string;
      rating?: number;
      user_ratings_total?: number;
      reviews?: Array<{ author_name: string; rating: number; text: string; relative_time_description: string; profile_photo_url?: string }>;
    };
    status: string;
  };

  if (data.status !== 'OK') {
    return NextResponse.json({ error: `Places API: ${data.status}` }, { status: 400 });
  }

  return NextResponse.json({
    name: data.result?.name,
    rating: data.result?.rating,
    totalRatings: data.result?.user_ratings_total,
    reviews: (data.result?.reviews || []).slice(0, 5),
  });
}
