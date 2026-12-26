'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Phone from './Phone';
import { SCREENS, boxStyle, shotSrc, type ScreenName } from './Screen';
import { service, type AppServiceKey } from '@/lib/laru-app';

/*
  さわれる見本：本物のアプリの画面の写しに、押せる所を重ねてある。押すと、本物と同じ次の画面に進む。
  光る所＝次に押すとよい所。ほかの所を押すと、押せる所がひと目で分かるように、少しのあいだ光る。
  電話・チャットの送信などは、どこにもつながらない（写しが替わるだけ）
*/
type Info = { say: string; next?: ScreenName; svc?: AppServiceKey };
const INFO: Record<string, Info> = {
  home: { say: '今日届いたものと、対応が必要なものが、上に並びます。', next: 'conversation' },
  call: { say: '折り返しが要る電話には、「折り返し」の印が付きます。1 件目を開いてみてください。', next: 'reception', svc: 'call' },
  reception: { say: '受付票です。ご用件・折り返し先・AI のまとめを読んで、ここから電話をかけます。済んだら「対応済みにする」。', next: 'reception-done', svc: 'call' },
  'reception-done': { say: '1 件、終わりました。一緒に使っているスタッフの画面でも、「完了」になります。', svc: 'call' },
  chat: { say: '担当者を待っている会話が、いちばん上に出ます。開いてみてください。', next: 'conversation', svc: 'chat' },
  conversation: { say: 'AI とお客さまのやり取りです。「自分が受け持つ」を押すと、AI に代わって返信できます。', next: 'conversation-mine', svc: 'chat' },
  'conversation-mine': { say: '受け持ちました。文の欄を押すと、見本の返信が入ります。', next: 'conversation-typed', svc: 'chat' },
  'conversation-typed': { say: '「送信」を押すと、お客さまのチャットに届きます。', next: 'conversation-sent', svc: 'chat' },
  'conversation-sent': { say: '届きました。お客さまが答えると、また知らせが来ます。', svc: 'chat' },
  hp: { say: '編集も、公開も、訪問の数も、ここから。「編集する」を押してみてください。', next: 'hp-edit', svc: 'hp' },
  'hp-edit': { say: '言葉と写真を直すと、そのままホームページになります。戻って「プレビュー」も見てください。', next: 'hp', svc: 'hp' },
  'hp-preview': { say: '公開される形で、確かめられます。', svc: 'hp' },
  seo: { say: 'AI が書いた下書きと、公開した記事が並びます。下書きを開いてみてください。', next: 'article', svc: 'seo' },
  article: { say: '読んで、直して、よければ「この記事を公開する」。', next: 'article-live', svc: 'seo' },
  'article-live': { say: '公開しました。下げることも、書き直すことも、ここからできます。', svc: 'seo' },
};
const TOURS: Array<{ key: AppServiceKey; label: string; from: ScreenName }> = [
  { key: 'call', label: '電話を折り返す', from: 'call' }, { key: 'chat', label: 'チャットに返信する', from: 'chat' },
  { key: 'hp', label: 'ホームページを直す', from: 'hp' }, { key: 'seo', label: '記事を公開する', from: 'seo' },
];
const TABS = ['home', 'call', 'chat', 'hp', 'seo'];

export default function TryPhone() {
  const [now, setNow] = useState<ScreenName>('home');
  const [was, setWas] = useState<{ name: ScreenName; how: 'push' | 'back' | 'fade' } | null>(null);
  const [touched, setTouched] = useState(false);
  const [flash, setFlash] = useState(0);
  const [edited, setEdited] = useState(false);     // HP：編集を見たあとは、プレビューをすすめる
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 近づいたら、次に開ける画面だけを先に読んでおく（押したときに待たせない・使わない人の通信を増やさない）
  const [near, setNear] = useState(false);
  const loaded = useRef(new Set<string>());
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); seen.disconnect(); } }, { rootMargin: '600px' });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    for (const to of [...SCREENS[now].hot.map((h) => h.to), ...TOURS.map((t) => t.from)]) if (!loaded.current.has(to)) { loaded.current.add(to); const i = new Image(); i.decoding = 'async'; i.src = shotSrc(to); }
  }, [near, now]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // キーボードで進めているとき：次に押す所へ、続けて移れるように
  const keys = useRef(false);
  useEffect(() => {
    if (!keys.current) return;
    keys.current = false;
    const pick = (q: string) => box.current?.querySelector<HTMLElement>(q) ?? null;
    (pick('.la-hot[data-next="1"]') ?? pick('.la-again') ?? pick('.la-hot'))?.focus({ preventScroll: true });
  }, [now]);

  const go = useCallback((to: ScreenName, how: 'push' | 'back' | 'fade') => {
    setTouched(true); setFlash(0);
    if (to === 'hp-edit') setEdited(true);
    setNow((from) => {
      if (from === to) return from;
      setWas({ name: from, how });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setWas(null), 420);
      return to;
    });
  }, []);

  const entry = SCREENS[now], info = INFO[now];
  const next = now === 'hp' && edited ? 'hp-preview' : info.next;
  const svc = info.svc ? service(info.svc) : null;
  const layer = (name: ScreenName, cls: string) => {
    const e = SCREENS[name];
    return (
      <div key={name} className={`la-layer ${cls}`} data-on="1" style={{ background: `linear-gradient(90deg, ${e.top.join(', ')}) top/100% 8% no-repeat, #f4f7f9` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="la-area"><img src={shotSrc(name)} alt="" width={780} height={1588} decoding="async" /></div>
      </div>
    );
  };
  return (
    <div className="la-try" ref={box} style={{ '--c': svc?.color ?? '#0369A1', '--s': svc?.soft ?? '#DCF1FC', '--ring': near ? `url(/laru-app/ring-${svc?.key ?? 'hp'}.webp)` : 'none' } as React.CSSProperties}>
      <div className="la-tours" role="group" aria-label="やってみること">
        {TOURS.map((t) => { const v = service(t.key); return <button key={t.key} type="button" className="la-tour" aria-pressed={info.svc === t.key} style={{ '--c': v.color, '--s': v.soft } as React.CSSProperties} onClick={() => go(t.from, 'fade')}><i aria-hidden="true" /><span>{t.label}</span></button>; })}
      </div>
      <div className="la-try-phone">
        <span className="la-aura" aria-hidden="true" /><span className="la-ring la-ring-back" aria-hidden="true" />
        <Phone time="14:41">
          <div className="la-try-view" role="group" aria-label="アプリの見本。押せる所がボタンになっています" data-flash={flash} onClick={(e) => { if ((e.target as Element).closest('button')) return; setFlash((x) => x + 1); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setFlash(0), 900); }}>
            {was ? layer(was.name, `la-out la-out-${was.how}`) : null}
            {layer(now, was ? `la-in la-in-${was.how}` : '')}
            <div className="la-hots">
              {entry.hot.map((h) => {
                const back = h.label === '戻る' || h.label === '閉じる', tab = h.label.endsWith('タブ');
                if (tab && h.to === now) return null;
                return <button key={`${h.label}-${h.to}`} type="button" className="la-hot" data-next={h.to === next ? 1 : 0} data-tab={tab ? 1 : 0} aria-label={h.label} style={boxStyle(h)} onClick={(e) => { keys.current = e.detail === 0; go(h.to as ScreenName, back ? 'back' : tab ? 'fade' : 'push'); }} />;
              })}
            </div>
          </div>
        </Phone>
        <span className="la-ring la-ring-front" aria-hidden="true" />
      </div>
      <div className="la-try-say">
        <p className="la-try-where">{svc ? <><b style={{ color: svc.color }}>{svc.label}</b>{svc.product}</> : <><b>ホーム</b>LARU</>}</p>
        <p className="la-try-text" aria-live="polite">{touched ? info.say : <>スマートフォンの中の、光っている所を押してみてください。</>}</p>
        {next || TABS.includes(now) ? null : <button type="button" className="la-again" onClick={() => go('home', 'fade')}>はじめに戻る</button>}
      </div>
    </div>
  );
}
