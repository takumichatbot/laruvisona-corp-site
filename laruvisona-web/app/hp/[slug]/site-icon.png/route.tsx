import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { createServiceClient } from '@/lib/supabase/server';
import { decodeSlug, isHostForSite } from '@/lib/public-site-url';
import { loadPublishedPresentation } from '@/lib/published-presentation';
import { photoFor } from '@/lib/photo-sizes';
import { readCappedBytes, safeFetch } from '@/lib/safe-fetch';
import { iconFacts } from '@/lib/site-icon';
import { takesBookings } from '@/lib/scheduling/booking-only';

// お客さまのサイトのアイコン（192×192 の PNG）。決まりは lib/site-icon.ts。
export const dynamic = 'force-dynamic';

const SIZE = 192;
const CACHE = { 'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800' };

/** 選んである画像を、正方形に切る。読めない・大きすぎるときは null（文字のアイコンにする） */
async function pictured(url: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const res = await safeFetch(photoFor(url, 640), {}, { timeoutMs: 6000, maxRedirects: 2 });
    if (!res.ok) return null;
    const bytes = await readCappedBytes(res, 8_000_000);
    return new Uint8Array(await sharp(bytes).rotate().resize(SIZE, SIZE, { fit: 'cover' }).png().toBuffer());
  } catch { return null; }
}

/** その 1 文字だけの書体（Google Fonts）。読めなければ null（□ を描かないように、文字の無い印にする） */
async function glyph(text: string): Promise<ArrayBuffer | null> {
  try {
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@700&text=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(5000) })).text();
    const url = /src:\s*url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)\s*format\('(?:opentype|truetype)'\)/.exec(css)?.[1];
    const font = url ? await fetch(url, { signal: AbortSignal.timeout(5000) }) : null;
    return font?.ok ? await font.arrayBuffer() : null;
  } catch { return null; }
}

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const slug = decodeSlug((await params).slug);
  const db = createServiceClient();
  const { data: site } = await db.from('sites')
    .select('id, name, slug, custom_domain, published, published_html, blocks_json, seo_json, settings_json, industry').eq('slug', slug).maybeSingle();
  if (!site || !takesBookings(site) || !isHostForSite(site, req.headers.get('host'))) return new Response(null, { status: 404 });
  const pub = await loadPublishedPresentation(db, site);
  const f = iconFacts({ siteName: pub.siteName, publishedHtml: site.published_html, businessInfo: pub.businessInfo });
  const own = f.image ? await pictured(f.image) : null;
  if (own) return new Response(own, { headers: { 'Content-Type': 'image/png', ...CACHE } });
  const font = await glyph(f.initial);
  // iPhone のホーム画面に置く分（s=1）は、端末が角を丸めるので、四角のまま（角がすけると、黒く出る）
  const box = { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: f.bg, color: f.fg, borderRadius: new URL(req.url).searchParams.get('s') === '1' ? 0 : 44 } as const;
  return new ImageResponse(
    font || /^[A-Z0-9]$/.test(f.initial)
      ? <div style={{ ...box, fontSize: 124, fontWeight: 700 }}>{f.initial}</div>
      : <div style={box}><div style={{ width: 84, height: 84, borderRadius: 42, border: `18px solid ${f.fg}` }} /></div>,
    { width: SIZE, height: SIZE, ...(font ? { fonts: [{ name: 'icon', data: font, weight: 700 as const, style: 'normal' as const }] } : {}), headers: font || !/[^A-Z0-9]/.test(f.initial) ? CACHE : { 'Cache-Control': 'public, max-age=600' } },
  );
}
