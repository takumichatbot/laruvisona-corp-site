'use client';

import { CalendarCheck, Mail, MapPin, MessageCircle, Phone, Plus, Check } from 'lucide-react';
import { BAR_KINDS, BAR_LABEL, BAR_MAX, barFacts, barItems, barMissing, firstBar, lineUrl, type BarKind, type QuickBar } from '@/lib/quick-bar';
import type { Page } from '@/types/laruHP';

const ICON: Record<BarKind, typeof Phone> = { tel: Phone, line: MessageCircle, map: MapPin, contact: Mail, booking: CalendarCheck };
/** 選んであるのに、まだ出ないわけ */
const NEED: Record<BarKind, string> = {
  tel: '電話番号を入れると出ます。', line: 'LINE の「友だち追加」の URL か、@ から始まる ID を入れると出ます。', map: '住所を入れると出ます。',
  contact: 'サイトに「お問い合わせ」の節を足すと出ます。', booking: 'サイトに「予約」の節を足すと出ます。',
};

/**
 * スマホの下に出すボタン（サイト全体の設定。lib/quick-bar.ts）。2026-12-28
 * 電話番号と住所は、店の情報（「検索・SEO」と同じもの）。ここで入れても、向こうで入れても、同じものが替わる
 */
export default function QuickBarPanel({ bar, businessInfo, pages, disabled, onChange, onInfo }: {
  bar: QuickBar | undefined;
  businessInfo: unknown;
  pages: Page[];
  disabled?: boolean;
  onChange: (next: QuickBar) => void;
  onInfo: (patch: { phone?: string; address?: string }) => void;
}) {
  const now: QuickBar = bar ?? { on: false, items: [], line: '' }, settings = { quickBar: now, businessInfo };
  const info = (businessInfo && typeof businessInfo === 'object' ? businessInfo : {}) as { phone?: unknown; address?: unknown };
  const facts = barFacts(settings, pages), missing = barMissing(settings, pages), full = now.items.length >= BAR_MAX;
  const turn = () => onChange(now.on ? { ...now, on: false } : { ...now, on: true, items: now.items.length ? now.items : firstBar(pages, facts.phone).items });
  const pick = (k: BarKind) => onChange({ ...now, items: barItems(now.items.includes(k) ? now.items.filter((x) => x !== k) : [...now.items, k]) });
  return (
    <section className="qb-panel" aria-label="スマホの下に出すボタン" data-quick-bar>
      <button type="button" role="switch" aria-checked={now.on} className="qb-switch" disabled={disabled} onClick={turn}>
        <span><b>スマホの下に出すボタン</b><small>どこを読んでいても、電話や予約へすぐ進めます。パソコンでは出ません</small></span><i aria-hidden="true" />
      </button>
      {now.on && (
        <>
          <div className="qb-kinds" role="group" aria-label="出すボタン（3 つまで）">
            {BAR_KINDS.map((k) => { const Icon = ICON[k], on = now.items.includes(k); return (
              <button key={k} type="button" aria-pressed={on} disabled={disabled || (!on && full)} data-kind={k} onClick={() => pick(k)}><Icon size={17} aria-hidden="true" />{BAR_LABEL[k]}{on ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}</button>
            ); })}
          </div>
          <p className="qb-hint">{now.items.length === 0 ? 'ボタンを選んでください（3 つまで）。' : full ? '3 つ選びました。替えるときは、どれかを外してください。' : '3 つまで選べます。'}</p>
          {now.items.includes('tel') && <label className="bf-field"><span>電話番号</span><input type="tel" value={typeof info.phone === 'string' ? info.phone : ''} placeholder={facts.phone || '03-1234-5678'} maxLength={20} onChange={(e) => onInfo({ phone: e.target.value })} /></label>}
          {now.items.includes('line') && <label className="bf-field"><span>LINE の友だち追加</span><input type="text" value={now.line} placeholder="https://lin.ee/… または @abc1234" maxLength={300} onChange={(e) => onChange({ ...now, line: e.target.value })} />{now.line.trim() !== '' && !lineUrl(now.line) && <small className="bf-warn">LINE の「友だち追加」の URL（https://lin.ee/…）か、@ から始まる ID を入れてください。</small>}</label>}
          {now.items.includes('map') && <label className="bf-field"><span>住所</span><input type="text" value={typeof info.address === 'string' ? info.address : ''} placeholder={facts.place || '東京都国立市東1-1-1'} maxLength={160} onChange={(e) => onInfo({ address: e.target.value })} /></label>}
          {missing.length > 0 && <ul className="qb-need">{missing.map((k) => <li key={k}><b>{BAR_LABEL[k]}</b>：{NEED[k]}</li>)}</ul>}
        </>
      )}
    </section>
  );
}
