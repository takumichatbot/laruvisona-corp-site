import fs from 'node:fs';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { phraseCuts } from '@/lib/phrase';

// 下地の絵を読むので、Node で動かす
export const runtime = 'nodejs';

/** 文節ごとに分ける（1 つずつ箱にして並べると、言葉の途中で折れない） */
const phrases = (text: string) => { const c = Array.from(text), at = [0, ...phraseCuts(text), c.length]; return at.slice(1).map((end, i) => c.slice(at[i], end).join('')); };

/**
 * LARU HP の公開ページ（料金・質問・記事…）を、リンクで送ったときの絵（lib/laruhp-seo.ts の laruhpOgImage）。2027-01-02
 * 見た目は、そのページの題の段と同じ（components/laruhp/public.css）。
 * お客さまのサイトの絵（app/api/og/route.tsx・lib/html-export.ts）とは別にしてある：そちらの見た目は変えない
 */
export function GET(req: NextRequest) {
  const asked = req.nextUrl.searchParams, title = (asked.get('title') || 'LARU HP').slice(0, 60), desc = (asked.get('desc') ?? '').slice(0, 80);
  const back = fs.readFileSync(path.join(process.cwd(), 'public/lp/og-band.jpg')).toString('base64');
  return new ImageResponse(
    (
      <div style={{ width: '1200px', height: '630px', display: 'flex', position: 'relative', background: '#030b12', color: '#f1fafc', fontFamily: 'sans-serif' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/jpeg;base64,${back}`} alt="" width={1200} height={630} style={{ position: 'absolute', inset: 0 }} />
        {/* 長い題が輪にかかっても、読めるように */}
        <div style={{ position: 'absolute', inset: 0, display: 'flex', background: 'linear-gradient(90deg, rgba(3,11,18,.86) 40%, rgba(3,11,18,0) 82%)' }} />
        <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: '100%', padding: '66px 76px 58px' }}>
          <div style={{ display: 'flex', fontSize: 34, fontWeight: 700 }}>LARU <span style={{ marginLeft: 8, fontWeight: 400, color: '#8ccedf' }}>HP</span></div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', maxWidth: '800px', fontSize: title.length > 26 ? 50 : title.length > 16 ? 58 : 68, fontWeight: 700, lineHeight: 1.38, letterSpacing: '-2px' }}>{phrases(title).map((t, i) => <span key={i}>{t}</span>)}</div>
            {desc && <div style={{ display: 'flex', maxWidth: '780px', marginTop: 24, fontSize: 27, lineHeight: 1.6, color: '#bfd3dd' }}>{desc}</div>}
          </div>
          <div style={{ display: 'flex', fontSize: 22, color: '#8fabb9' }}>laruhp.com</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { 'Cache-Control': 'public, max-age=86400, s-maxage=604800' } },
  );
}
