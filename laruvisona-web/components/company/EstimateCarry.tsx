'use client';

import { useEffect, useRef, useState } from 'react';
import { ESTIMATE_EVENT, takeEstimate } from '@/lib/dev-estimate';

/*
  試算の内容を、問い合わせ欄の上に出す（/services）。2026-12-23
  見積もりの試算（DevEstimate）で「この内容で相談する（無料）」を押すと、選んだ内容がここへ渡る。
  下のフォーム（LARUbot の Web フォーム）は、同じ知らせを受けて、「お問い合わせ内容」にこの文を入れた形で出し直す
  （components/LarubotContactForm.tsx。部品の message）。ここには、何が入ったかを出す。
  入らなかったときのために、写す（クリップボード）・メールで送る道も残す。ここからは、どこへも送らない。
*/
const HAS_FORM = !!process.env.NEXT_PUBLIC_LARUBOT_FORM_ID;

export default function EstimateCarry({ mail }: { mail: string }) {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  // 内容を替えて押し直した回数（2 回目からは、フォームが開き直しになったことを伝える）
  const [times, setTimes] = useState(0);
  const last = useRef('');

  useEffect(() => {
    const on = (ev: Event) => {
      const next = String((ev as CustomEvent<string>).detail ?? '').slice(0, 2000);
      if (!next) return;
      if (last.current !== next) { last.current = next; setTimes((n) => n + 1); }
      setText(next);
      setCopied(false);
    };
    window.addEventListener(ESTIMATE_EVENT, on);
    // 会社のトップの試算から来たとき。下のフォームも同じ知らせを待っているので、並び終わってから 1 回だけ出す
    const t = setTimeout(() => { const kept = takeEstimate(); if (kept) window.dispatchEvent(new CustomEvent(ESTIMATE_EVENT, { detail: kept })); }, 0);
    return () => { clearTimeout(t); window.removeEventListener(ESTIMATE_EVENT, on); };
  }, []);

  if (!text) return null;
  const copy = () => { navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => setCopied(false)); };
  const href = `mailto:${mail}?subject=${encodeURIComponent('受託開発のご相談（試算の内容つき）')}&body=${encodeURIComponent(`${text}\n\n（ご相談の内容をお書きください）\n`)}`;

  return (
    <div className="mb-6 rounded-2xl border border-blue-400/30 bg-[#0f172a] p-5 md:p-6" role="status" data-testid="estimate-carry">
      <p className="text-sm font-bold text-white">試算の内容</p>
      <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-200">{text}</pre>
      {HAS_FORM ? (
        <>
          <p className="mt-3 text-sm leading-relaxed text-slate-200">
            下のフォームの「お問い合わせ内容」に、この内容を入れました。お名前とご連絡先を入れて、お送りください。内容は、自由に書き直せます。
          </p>
          {times > 1 && (
            <p className="mt-2 text-xs leading-relaxed text-amber-200">
              選び直した内容で、フォームを開き直しました。入力していた文字があれば、もう一度お願いします。
            </p>
          )}
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            {copied ? 'この内容を写しました。フォームに入っていないときは、「お問い合わせ内容」の欄に貼り付けてください。' : 'フォームに入っていないときは、下のボタンで写して、貼り付けてください。'}
          </p>
        </>
      ) : (
        <p className="mt-3 text-xs leading-relaxed text-slate-400">
          {copied ? 'この内容を写しました。メールなどに貼り付けて、お送りください。' : '下のボタンで写すか、メールでお送りください。'}
        </p>
      )}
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
