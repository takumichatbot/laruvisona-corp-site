'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ESTIMATE_EVENT } from '@/lib/dev-estimate';
import { larubotFormUrl } from '@/lib/larubot-form';

/**
 * LARUbot製のお問い合わせフォーム（iframe埋め込み）。
 * ・フォームIDは環境変数 NEXT_PUBLIC_LARUBOT_FORM_ID から取得（ハードコードしない）。
 * ・iframe-resizer 4.3.2 を next/script（afterInteractive）で読み込み、高さを自動調整
 *   （スクロールバーを出さない）。
 * ・送信内容はCRM顧客・SFA案件に自動登録され、info@laruvisona.jp へ通知＋自動返信。
 * ・見積もりの試算（/services）で「この内容で相談する」を押すと、選んだ内容を「お問い合わせ内容」に入れた形で開き直す
 *   （larubot の引数 laru_message。lib/larubot-form.ts）。開き直すのは、ボタンを押して内容が変わったときの 1 回だけ。
 *   連絡先などは、ここからは渡さない（入れるのは、送る人がフォームの中で）。
 */
const FORM_ID = process.env.NEXT_PUBLIC_LARUBOT_FORM_ID;

export default function LarubotContactForm() {
  const done = useRef(false);
  const iframeId = FORM_ID ? `laru-form-${FORM_ID}` : '';
  // 試算から渡された文（無ければ、ふつうのフォーム）。同じ文なら URL は変わらず、開き直しにならない
  const [message, setMessage] = useState('');

  useEffect(() => {
    const on = (ev: Event) => {
      const next = String((ev as CustomEvent<string>).detail ?? '');
      if (next) setMessage(next);
    };
    window.addEventListener(ESTIMATE_EVENT, on);
    return () => window.removeEventListener(ESTIMATE_EVENT, on);
  }, []);

  const resize = useCallback(() => {
    if (done.current || !FORM_ID) return;
    const w = window as unknown as { iFrameResize?: (opts: object, target: string) => void };
    if (typeof w.iFrameResize !== 'function') return;
    try {
      w.iFrameResize({ log: false, checkOrigin: false }, `#${iframeId}`);
      done.current = true;
    } catch {
      /* noop */
    }
  }, [iframeId]);

  if (!FORM_ID) return null;

  return (
    <>
      <iframe
        id={iframeId}
        src={larubotFormUrl(FORM_ID, message)}
        title="お問い合わせフォーム"
        width="100%"
        scrolling="no"
        onLoad={resize}
        style={{ border: 'none', width: '100%', minHeight: 800 }}
      />
      <Script
        src="https://cdnjs.cloudflare.com/ajax/libs/iframe-resizer/4.3.2/iframeResizer.min.js"
        strategy="afterInteractive"
        onReady={resize}
      />
    </>
  );
}
