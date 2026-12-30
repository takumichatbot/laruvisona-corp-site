'use client';

import { useState } from 'react';
import { MONTHLY, PLANS } from '@/lib/laruhp-facts';
import { REF, rewardOf, yen } from '@/lib/referral/rules';
import { shown, shownWord, WEB_TAX } from '@/lib/consumption-tax';

/*
  12 か月の報酬を、棒で見せる（laruhp.com/partner）。棒 1 本が、お客さまの 1 か月の支払い。下の色の所が、紹介した人の分。2026-12-28
  数字は、料金（lib/laruhp-facts.ts）と決まり（lib/referral/rules.ts）から。会社の数を増やす遊びは置かない（収入の約束に見えるため）
*/
const PRICE: Record<string, number> = { hp: MONTHLY.hp, lite: MONTHLY.lite, 'hp-bot': MONTHLY.hpBot, 'hp-bot-seo': MONTHLY.hpBotSeo, agency: MONTHLY.agency };
export default function Months() {
  const [id, setId] = useState('hp-bot'), price = PRICE[id], mine = rewardOf(price);
  return (
    <figure className="pn-months" aria-label="1 社を紹介したときの報酬">
      <div className="pn-plans" role="group" aria-label="お客さまが契約するプラン">{PLANS.map((p) => <button key={p.id} type="button" aria-pressed={id === p.id} onClick={() => setId(p.id)}>{p.name}</button>)}</div>
      <div className="pn-bars" key={id} aria-hidden="true" style={{ '--pn-rate': `${REF.rate}%` } as React.CSSProperties}>{Array.from({ length: REF.months }, (_, i) => <i key={i} style={{ '--pn-i': i } as React.CSSProperties}><small>{i + 1}</small></i>)}</div>
      <dl aria-live="polite">
        <div><dt>お客さまの料金（{shownWord()}）</dt><dd>月 {yen(shown(price))}{WEB_TAX && <small>税別 {yen(price)}</small>}</dd></div>
        <div><dt>あなたの報酬（税別の {REF.rate}%）</dt><dd>月 {yen(mine)}</dd></div>
        <div><dt>{REF.months} か月で</dt><dd>{yen(mine * REF.months)}</dd></div>
      </dl>
      <figcaption>1 社が、月払いで {REF.months} 回支払ったときの額です。収入を約束するものではありません。</figcaption>
    </figure>
  );
}
