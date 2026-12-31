'use client';

import { useEffect, useState } from 'react';
import type { CallNow } from '@/lib/laru-auth/company-plans';
import { getJson } from '@/lib/hp-account/web-data';
import { shown } from '@/lib/consumption-tax';
import { SET_OVER_YEN, SET_START } from '@/lib/set-plans';

/*
  法人向けのセットの会社の、電話のいま。ダッシュボードの契約の枠に出す。2026-12-31
  ・番号の用意代がまだ：払うまで、電話の受付は始まらない。申し込みのあとの画面を閉じた会社が、気づけるように
  ・受け付けた件数：セットは、含む件数をこえても受けて、こえた分をあとから請求する（1 件 88円）。larubot が件数を返すときだけ出す
*/
const day = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric' }).format(new Date(iso)).replace('/', '月') + '日';
export default function SetCall() {
  const [v, setV] = useState<{ call: CallNow | null; admin?: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    getJson<{ call: CallNow | null; admin?: boolean }>('/api/account/set/call').then((d) => { if (alive) setV(d); }).catch(() => { /* 読めなければ、何も出さない */ });
    return () => { alive = false; };
  }, []);
  const c = v?.call;
  if (!c || (!c.number && !c.calls)) return null;
  const over = c.calls ? Math.max(0, c.calls.used - c.calls.included) : 0;
  return (
    <div data-testid="set-call">
      {c.calls && (
        <div>電話の受付: {over > 0 ? `${c.calls.used} 件` : `${c.calls.used} / ${c.calls.included} 件`}{c.calls.until ? `（${day(c.calls.until)}まで）` : ''}
          {over > 0 ? `。含む ${c.calls.included} 件を ${over} 件こえました。こえた分は、1 件 ${shown(SET_OVER_YEN, true)}円（税込）です` : ''}</div>
      )}
      {c.number === 'due' && (
        <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 leading-relaxed text-amber-900">
          電話の番号の用意が、まだ始まっていません。
          {v?.admin
            ? <><a href={SET_START.call} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">番号を用意する</a>（用意代は、はじめの 1 回だけ 1,100円・税込）</>
            : '会社の管理者の方が、用意できます。'}
        </p>
      )}
      {c.number === 'paid' && <div>電話の番号を用意しています（ふつうは数分）</div>}
    </div>
  );
}
