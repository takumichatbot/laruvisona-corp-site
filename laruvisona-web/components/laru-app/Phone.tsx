import type { CSSProperties, ReactNode } from 'react';

/*
  スマートフォンの枠（アプリの紹介ページ /app）。特定の機種の形にはしない。中は 390×844 の割合で、上の 50 が時計の帯。
  tone：時計の文字の色（light＝白い文字・dark＝黒い文字）。top：時計の帯の地の色（下の画面の、いちばん上の色に合わせる）
*/
export default function Phone({ time, tone = 'dark', children, className = '', style }: { time: string; tone?: 'light' | 'dark'; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`la-phone ${className}`} style={style}>
      <div className="la-screen">
        {children}
        <div className="la-status" data-tone={tone} aria-hidden="true">
          <span className="la-status-time">{time}</span>
          <svg viewBox="0 0 66 14" className="la-status-icons" fill="currentColor">
            <rect x="0" y="9" width="3.2" height="4.5" rx="1" /><rect x="5" y="6.4" width="3.2" height="7.1" rx="1" /><rect x="10" y="3.6" width="3.2" height="9.9" rx="1" /><rect x="15" y=".8" width="3.2" height="12.7" rx="1" />
            <path d="M30.9 13.2 28.6 10.6a3.4 3.4 0 0 1 4.6 0ZM25.6 7.6a7.6 7.6 0 0 1 10.6 0l-1.5 1.6a5.4 5.4 0 0 0-7.6 0ZM22.7 4.6a11.8 11.8 0 0 1 16.4 0l-1.5 1.6a9.6 9.6 0 0 0-13.4 0Z" />
            <rect x="44.6" y="1.4" width="18" height="11.2" rx="3.2" fill="none" stroke="currentColor" strokeWidth="1.1" opacity=".5" /><rect x="46.4" y="3.2" width="13.6" height="7.6" rx="1.7" /><path d="M64 5.2v3.6c.9-.3 1.5-1 1.5-1.8S64.900 5.500 64 5.200Z" opacity=".55" />
          </svg>
        </div>
      </div>
    </div>
  );
}
