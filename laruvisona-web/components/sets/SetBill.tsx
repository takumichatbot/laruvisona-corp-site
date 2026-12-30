'use client';

import { useState } from 'react';
import Icon from '@/components/laru-app/Icon';
import { beforeTax, shownWord, shownYen } from '@/lib/consumption-tax';
import { service } from '@/lib/laru-app';
import { SETS } from '@/lib/set-plans';

/*
  いちばん上の絵：4 枚に分かれていた請求が、1 枚にまとまる。下のつまみで、セットを替えられる（2026-12-30）
  紙は見本（「見本」と書いてある）。動きを減らす設定では、はじめから 1 枚にまとまった形で出す（CSS）
*/
export default function SetBill() {
  const [at, setAt] = useState(1);
  const s = SETS[at];
  return (
    <div className="st-bill">
      <div className="st-desk">
        <div className="st-slips" aria-hidden="true">
          {s.items.map((x, i) => (
            <div key={x.service} data-n={i} style={{ '--c': service(x.service).color, '--s': service(x.service).soft } as React.CSSProperties}>
              <span><Icon name={x.service} />{service(x.service).product}</span>
              <i /><i />
            </div>
          ))}
        </div>
        <div className="st-sheet" aria-live="polite">
          <p className="st-sheet-h"><b>毎月のご請求</b><span>見本</span></p>
          <ul>
            {s.items.map((x) => (
              <li key={x.service} style={{ '--c': service(x.service).color, '--s': service(x.service).soft } as React.CSSProperties}>
                <i aria-hidden="true"><Icon name={x.service} /></i><span>{x.name}</span><em>含む</em>
              </li>
            ))}
          </ul>
          <p className="st-sheet-sum"><span>合計（{shownWord()}）</span><b key={s.id}>{shownYen(s.monthly)}<small>円</small></b></p>
          {beforeTax(s.monthly) && <p className="st-sheet-ex">{beforeTax(s.monthly)}</p>}
        </div>
      </div>
      <div className="st-pick" role="group" aria-label="見るセットを選ぶ">
        {SETS.map((x, i) => <button key={x.id} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{x.name}</button>)}
      </div>
    </div>
  );
}
