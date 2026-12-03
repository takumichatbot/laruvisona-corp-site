import { ImageResponse } from 'next/og';
import fs from 'fs';
import path from 'path';

// 2026-12-03: 会社トップの言葉（創造を、実装する。）と色（水面の紺・水色）に合わせた。以前は古い言い回しと別の配色のままだった。
export const alt = '株式会社LaruVisona | 創造を、実装する。';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  // 背景が暗いグラデーションなので暗背景用（白文字）ロゴを使う
  const logoData = fs.readFileSync(path.join(process.cwd(), 'public/images/logo_dark.png'));
  const logoSrc = `data:image/png;base64,${logoData.toString('base64')}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: 'linear-gradient(135deg, #030b12 0%, #071a26 60%, #0b2a38 100%)',
          fontFamily: 'sans-serif',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {/* Grid */}
        <div style={{
          position: 'absolute', inset: 0,
          backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.03) 1px, transparent 0)',
          backgroundSize: '40px 40px',
        }} />
        {/* 水面の輪（会社トップの絵と同じ水色） */}
        <div style={{
          position: 'absolute', top: -150, right: -110,
          width: 540, height: 540, borderRadius: '50%',
          border: '2px solid rgba(164,228,245,0.38)',
          background: 'radial-gradient(circle at 70% 20%, rgba(176,244,255,0.16) 0%, transparent 55%)',
        }} />
        {/* Glow — bottom left sky */}
        <div style={{
          position: 'absolute', bottom: -100, left: -80,
          width: 420, height: 420, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(164,228,245,0.14) 0%, transparent 70%)',
        }} />

        <div style={{
          display: 'flex', flexDirection: 'column',
          padding: '60px 72px', height: '100%', position: 'relative',
        }}>
          {/* Logo */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc} style={{ height: 70, width: 'auto', marginBottom: 'auto', objectFit: 'contain' }} alt="LaruVisona" />

          {/* Headline */}
          <div style={{ display: 'flex', flexDirection: 'column', marginBottom: 36 }}>
            <div style={{
              fontSize: 66, fontWeight: 900, color: 'white',
              letterSpacing: '-2px', lineHeight: 1.1, marginBottom: 18,
            }}>
              創造を、実装する。
            </div>
            <div style={{ fontSize: 24, color: 'rgba(255,255,255,0.55)', letterSpacing: '-0.3px' }}>
              Web制作・AI・システム開発 ／ 自らサービスをつくる会社
            </div>
          </div>

          {/* Service pills */}
          <div style={{ display: 'flex', gap: 12 }}>
            {['LARU HP', 'LARUbot', 'LARU CALL', '受託開発'].map((s) => (
              <div
                key={s}
                style={{
                  display: 'flex',
                  background: 'rgba(255,255,255,0.07)',
                  border: '1px solid rgba(255,255,255,0.13)',
                  borderRadius: 100,
                  padding: '9px 22px',
                  color: 'rgba(255,255,255,0.8)',
                  fontSize: 17,
                  fontWeight: 500,
                }}
              >
                {s}
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
