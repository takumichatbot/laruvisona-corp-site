'use client';

import { useEffect, useState } from 'react';
import { ESTIMATE_EVENT } from '@/lib/dev-estimate';

/*
  試算の内容を、問い合わせ欄の上に出す（/services）。2026-12-23
  見積もりの試算（DevEstimate）で「この内容で相談する（無料）」を押すと、選んだ内容がここへ渡る。
  下のフォームは larubot.tokyo の埋め込み（別の場所のページ）で、こちらから中へ文字を入れられないため、
  内容を写して（クリップボード）、貼り付けるだけにする。メールで送る道も出す。
  ここからは、どこへも送らない（押した人の端末の中だけ）。
*/
export default function EstimateCarry({ mail }: { mail: string }) {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const on = (ev: Event) => {
      const next = String((ev as CustomEvent<string>).detail ?? '').slice(0, 2000);
      if (!next) return;
      setText(next);
      setCopied(false);
      // ボタンを押した流れの中なので、写せる。断られても、下に同じ文が出ている
      navigator.clipboard?.writeText(next).then(() => setCopied(true)).catch(() => undefined);
    };
    window.addEventListener(ESTIMATE_EVENT, on);
    return () => window.removeEventListener(ESTIMATE_EVENT, on);
  }, []);

  if (!text) return null;
  const copy = () => { navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => setCopied(false)); };
  const href = `mailto:${mail}?subject=${encodeURIComponent('受託開発のご相談（試算の内容つき）')}&body=${encodeURIComponent(`${text}\n\n（ご相談の内容をお書きください）\n`)}`;

  return (
    <div className="mb-6 rounded-2xl border border-blue-400/30 bg-[#0f172a] p-5 md:p-6" role="status">
      <p className="text-sm font-bold text-white">試算の内容</p>
      <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-200">{text}</pre>
      <p className="mt-3 text-xs leading-relaxed text-slate-400">
        {copied
          ? 'この内容を写しました。下のフォームの「お問い合わせ内容」の欄に、貼り付けてお送りください。'
          : '下のフォームの「お問い合わせ内容」の欄に、写して貼り付けてお送りください。'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={copy} className="min-h-[44px] rounded-xl border border-white/20 px-4 text-sm font-bold text-white transition-colors hover:bg-white/5">
          {copied ? '写しました' : 'この内容を写す'}
        </button>
        <a href={href} className="flex min-h-[44px] items-center rounded-xl border border-white/20 px-4 text-sm font-bold text-white transition-colors hover:bg-white/5">
          メールで送る
        </a>
      </div>
    </div>
  );
}
