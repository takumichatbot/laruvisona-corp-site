import { ImageResponse } from 'next/og';
import fs from 'node:fs';
import path from 'node:path';

export const alt = 'LARU HP｜その仕事に、ふさわしいホームページを。';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  const photo = fs.readFileSync(
    path.join(process.cwd(), 'public/lp/share-2701.jpg'),
  );
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          background: '#030b12',
          color: '#f4fafc',
          position: 'relative',
          fontFamily: 'sans-serif',
        }}
      >
        <img
          src={`data:image/jpeg;base64,${photo.toString('base64')}`}
          alt=""
          width={1200}
          height={630}
          style={{
            position: 'absolute',
            inset: 0,
            objectFit: 'cover',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(90deg, rgba(3,11,18,.9) 20%, rgba(3,11,18,0) 56%)',
            display: 'flex',
          }}
        />
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            padding: '56px 70px',
            width: '100%',
            position: 'relative',
          }}
        >
          <div
            style={{
              display: 'flex',
              fontSize: 32,
              fontWeight: 700,
              marginBottom: 84,
            }}
          >
            LARU <span style={{ color: '#8ccedf', marginLeft: 8, fontWeight: 400 }}>HP</span>
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 58,
              fontWeight: 700,
              lineHeight: 1.3,
              letterSpacing: '-2px',
            }}
          >
            その仕事に、
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              fontSize: 58,
              fontWeight: 700,
              lineHeight: 1.3,
              letterSpacing: '-2px',
              color: '#a9d8e8',
            }}
          >
            <span>ふさわしい</span>
            <span>ホームページを。</span>
          </div>
          <div
            style={{
              display: 'flex',
              marginTop: 30,
              fontSize: 23,
              color: '#bad0db',
            }}
          >
            写真と言葉から、完成を見ながらつくる。
          </div>
          <div
            style={{
              display: 'flex',
              position: 'absolute',
              right: 60,
              bottom: 40,
              color: '#8fabb9',
              fontSize: 18,
            }}
          >
            laruhp.com
          </div>
        </div>
      </div>
    ),
    size,
  );
}
