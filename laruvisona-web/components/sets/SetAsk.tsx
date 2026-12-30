'use client';

import type { ReactNode } from 'react';
import { ESTIMATE_EVENT } from '@/lib/dev-estimate';
import { SETS, askText, type SetId } from '@/lib/set-plans';

/** 「このセットで相談する」：下のフォームの「お問い合わせ内容」に、選んだセットの名前と中身を入れて、フォームへ移る。送るのは、書いた人がフォームの中で押したとき */
export default function SetAsk({ id, className, children }: { id: SetId; className?: string; children: ReactNode }) {
  const pick = () => {
    const s = SETS.find((x) => x.id === id);
    if (s) window.dispatchEvent(new CustomEvent(ESTIMATE_EVENT, { detail: askText(s) }));
  };
  return <a href="#ask" className={className} onClick={pick}>{children}</a>;
}
