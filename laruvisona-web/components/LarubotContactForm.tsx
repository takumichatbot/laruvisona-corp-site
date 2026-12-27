'use client';

import { useEffect, useState } from 'react';
import { ESTIMATE_EVENT } from '@/lib/dev-estimate';
import LaruForm from './LaruForm';

/**
 * 会社のお問い合わせフォーム（/contact・/services）。中身は LARUbot の Web フォーム（components/LaruForm.tsx）。
 * ・フォームIDは環境変数 NEXT_PUBLIC_LARUBOT_FORM_ID から取得（ハードコードしない）。
 * ・送信内容はCRM顧客・SFA案件に自動登録され、info@laruvisona.jp へ通知＋自動返信。
 * ・見積もりの試算（/services）で「この内容で相談する」を押すと、選んだ内容を「お問い合わせ内容」に入れた形で出し直す
 *   （部品の message。500 字まで。lib/larubot-form.ts）。出し直すのは、ボタンを押して内容が変わったときの 1 回だけ。
 *   連絡先などは、ここからは渡さない（入れるのは、送る人がフォームの中で）。
 * ・暗い地の札の中に置く（LARUbot で決めた、このフォームの札の色 #111827・字の色 #e8edf5 と同じ）。ボタンの色も LARUbot で決めた色のまま。
 */
const FORM_ID = process.env.NEXT_PUBLIC_LARUBOT_FORM_ID;

export default function LarubotContactForm({ heading = false }: { heading?: boolean }) {
  // 試算から渡された文（無ければ、ふつうのフォーム）。同じ文なら、出し直しにならない
  const [message, setMessage] = useState('');

  useEffect(() => {
    const on = (ev: Event) => {
      const next = String((ev as CustomEvent<string>).detail ?? '');
      if (next) setMessage(next);
    };
    window.addEventListener(ESTIMATE_EVENT, on);
    return () => window.removeEventListener(ESTIMATE_EVENT, on);
  }, []);

  if (!FORM_ID) return null;
  return (
    <div className="rounded-3xl border border-white/10 bg-[#111827] px-5 py-8 text-left text-[#e8edf5] shadow-2xl sm:px-8 md:px-11 md:py-11">
      <LaruForm formId={FORM_ID} message={message} heading={heading} />
    </div>
  );
}
