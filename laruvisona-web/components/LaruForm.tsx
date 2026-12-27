'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, DetailedHTMLProps, HTMLAttributes } from 'react';
import { track } from '@/lib/analytics';
import { LARU_FORM_SCRIPT, larubotFormUrl, messageForForm } from '@/lib/larubot-form';

/*
  LARUbot の Web フォームを、ページの中にそのまま出す（枠＝iframe ではない）。2026-12-27（larubot の「Web の返事 12」）
  ・部品（<laru-form>）と送る先は larubot.tokyo。項目・ボタンの色・知らせ先・自動返信は、LARUbot の「Web フォーム」の設定のまま
  ・文字の形と色は、置いたページになじむ（字が明るい色なら、暗い地のページと見て欄の色も替わる）。高さは中身に合う
  ・読み込むまでの間は、場所を空けておく（下の部分が動かないように）
  ・部品を読み込めないとき（広告を止める拡張・通信の不調）は、同じフォームを別のページで開く道を出す。受注の入口を無くさない
  ・受け付けたら、GA4 へ generate_lead を 1 回送る（入力の内容は渡らない。laru-form:accepted の detail には、番号と時刻だけ）
*/
declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'laru-form': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { 'form-id': string; heading?: 'off'; look?: 'card'; columns?: '2'; message?: string };
    }
  }
}

/** 部品が動き出すのを待つ時間。過ぎたら、別のページで開く道を出す（あとから動き出せば、元に戻す） */
const WAIT_MS = 10_000;
type Accepted = { form_id?: string; preview?: boolean };
type Props = {
  formId: string;
  /** 「お問い合わせ内容」に入れておく文（500 字まで） */
  message?: string;
  /** フォームの題と説明（LARUbot で決めた文）を出すか。ページの側に見出しがあるときは出さない */
  heading?: boolean;
  /** ボタンの色。無ければ、LARUbot で決めた色 */
  accent?: string;
  radius?: string;
};

export default function LaruForm({ formId, message = '', heading = false, accent, radius = '10px' }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'open' | 'failed' | 'sent'>('open');
  const text = messageForForm(message);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => { if (!customElements.get('laru-form')) setState('failed'); }, WAIT_MS);
    void customElements.whenDefined('laru-form').then(() => { if (live) setState((s) => (s === 'failed' ? 'open' : s)); });
    const el = box.current;
    const sent = (e: Event) => {
      const d = (e as CustomEvent<Accepted>).detail;
      if (d?.preview) return;
      setState('sent');
      track('generate_lead', { form_id: d?.form_id ?? formId });
    };
    el?.addEventListener('laru-form:accepted', sent);
    return () => { live = false; clearTimeout(timer); el?.removeEventListener('laru-form:accepted', sent); };
  }, [formId]);

  const style = { display: state === 'failed' ? 'none' : 'block', '--laru-radius': radius, ...(accent ? { '--laru-accent': accent } : {}) } as CSSProperties;
  const away = larubotFormUrl(formId, text);
  return (
    <div ref={box} data-testid="laru-form" style={{ minHeight: state === 'open' ? 560 : undefined }}>
      {/* 初めの文が替わったら、作り直す（部品は、出したときの 1 回だけ message を読む） */}
      <laru-form key={text} form-id={formId} heading={heading ? undefined : 'off'} columns="2" message={text || undefined} style={style} />
      {state === 'failed' && (
        <p role="status" style={{ padding: '32px 0', textAlign: 'center', lineHeight: 1.9 }}>
          フォームを読み込めませんでした。<br />
          <a href={away} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 4 }}>フォームを別のページで開く</a>
        </p>
      )}
      <noscript><p style={{ textAlign: 'center' }}><a href={away}>お問い合わせフォームを開く</a></p></noscript>
      <Script src={LARU_FORM_SCRIPT} strategy="afterInteractive" onError={() => setState('failed')} />
    </div>
  );
}
