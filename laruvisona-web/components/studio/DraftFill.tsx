'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LoaderCircle, Plus, Sparkles, X } from 'lucide-react';
import type { Page } from '@/types/laruHP';
import {
  FILL_KEYS, FILL_LABEL, FILL_MAX, LIST_COLS, applyFill, fillExample, fillPlan, planIsEmpty,
  type FillAnswers, type FillInput, type FillPlan, type FillQa, type FillResult, type FillRow,
} from '@/lib/draft-fill';
import { businessInfoFill } from '@/lib/business-info-fill';
import { placesText } from '@/lib/publish-readiness';
import './draft-fill.css';

/**
 * お店のことを書くと、例文の所を AI がまとめて文章にする（アプリの同じ画面と、同じ決まり・同じ口。lib/draft-fill.ts）。2026-12-23
 *   書く → できた文を読んで直す → サイトに入れる（この画面の編集に入るだけ。保存・公開は、いつものボタンで。取り消しでも戻せる）
 */
type Hours = NonNullable<FillInput['hours']>;
type Props = {
  site: { name: string; industry: string; industryLabel: string; pages: Page[]; facts?: unknown; look?: { surface: string; ink: string } };
  businessInfo: unknown;
  /** 入れたあとのページと、検索に出す店の情報の、空だった所に入れる分 */
  onApply: (next: { pages: Page[]; info: Record<string, string | string[]>; changed: string[] }) => void;
  onClose: () => void;
};

const isFaq = (rows: FillRow[] | FillQa[]): rows is FillQa[] => rows.length > 0 && 'q' in rows[0];

export default function DraftFill({ site, businessInfo, onApply, onClose }: Props) {
  const plan = useMemo<FillPlan>(() => fillPlan(site.pages, site.name), [site.pages, site.name]);
  const known = (site.facts ?? {}) as { servicesSummary?: string; contactPreference?: string };
  const [answers, setAnswers] = useState<FillAnswers>({ ...(known.servicesSummary ? { services: known.servicesSummary } : {}), ...(known.contactPreference ? { flow: known.contactPreference } : {}) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<FillResult | null>(null);
  const [draft, setDraft] = useState<FillInput>({});
  const box = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const title = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('textarea, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea')];
      const [first, last] = [all[0], all[all.length - 1]];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); controller.current?.abort(); before?.focus?.(); };
  }, [onClose]);

  const make = async () => {
    if (busy) return;
    if (!FILL_KEYS.some((k) => answers[k]?.trim())) { setError('お店のことを、1 つ以上の欄に書いてください。'); return; }
    setBusy(true); setError('');
    controller.current = new AbortController();
    try {
      const res = await fetch('/api/ai/draft-fill', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.current.signal,
        body: JSON.stringify({ pages: site.pages, name: site.name, industry: site.industryLabel, facts: site.facts ?? {}, info: businessInfo ?? {}, answers }),
      });
      const data = await res.json().catch(() => ({})) as { result?: FillResult; error?: string; missing?: string[] };
      if (!res.ok || !data.result) {
        const more = Array.isArray(data.missing) && data.missing.length ? `（あると書けること：${data.missing.join('・')}）` : '';
        throw new Error(res.status === 401 ? 'ログインすると使えます。' : `${data.error || '文章を作れませんでした。もう一度お試しください。'}${more}`);
      }
      const r = data.result;
      setResult(r);
      setDraft({ heading: r.catches[0] ?? '', texts: r.texts, lists: r.lists, hours: r.hours, address: r.address, phone: r.phone });
      box.current?.scrollTo(0, 0);
    } catch (e) {
      if (!controller.current?.signal.aborted) setError(e instanceof Error ? e.message : '文章を作れませんでした。');
    } finally { setBusy(false); }
  };
  const apply = () => {
    const info = (businessInfo && typeof businessInfo === 'object' ? businessInfo : {}) as Record<string, unknown>;
    const made = applyFill(site.pages, plan, draft, { name: site.name, newId: () => `b-${crypto.randomUUID()}`, look: site.look });
    if (!made.changed.length) { setError('入れる内容がありません。'); return; }
    onApply({ pages: made.pages, changed: made.changed, info: businessInfoFill(info, { phone: draft.phone, address: draft.address, hours: draft.hours?.rows }) });
  };

  const setText = (id: string, v: string) => setDraft((d) => ({ ...d, texts: { ...(d.texts ?? {}), [id]: v } }));
  const setRow = (id: string, i: number, key: string, v: string) => setDraft((d) => ({ ...d, lists: { ...(d.lists ?? {}), [id]: ((d.lists?.[id] ?? []) as Array<Record<string, string>>).map((r, k) => (k === i ? { ...r, [key]: v } : r)) as unknown as FillRow[] } }));
  const dropRow = (id: string, i: number) => setDraft((d) => ({ ...d, lists: { ...(d.lists ?? {}), [id]: (d.lists?.[id] ?? []).filter((_, k) => k !== i) as FillRow[] } }));
  const addRow = (id: string, faq: boolean) => setDraft((d) => ({ ...d, lists: { ...(d.lists ?? {}), [id]: [...(d.lists?.[id] ?? []), faq ? { q: '', a: '' } : { name: '', description: '', price: '' }] as FillRow[] } }));
  const setHours = (f: (h: Hours) => Hours) => setDraft((d) => (d.hours ? { ...d, hours: f(d.hours) } : d));

  const left = result ? plan.sections.filter((name) => plan.texts.some((t) => t.section === name && !result.texts[t.id]) || plan.lists.some((l) => l.section === name && !result.lists[l.id]?.length) || (plan.hours?.section === name && !result.hours)) : [];

  return (
    <div className="df-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="df-box" role="dialog" aria-modal="true" aria-labelledby={title} ref={box} data-draft-fill>
        <header>
          <h2 id={title}><Sparkles size={18} aria-hidden="true" />{result ? 'できた文章' : 'AI で文章をまとめて作る'}</h2>
          <button type="button" className="df-close" aria-label="閉じる" onClick={onClose}><X size={18} /></button>
        </header>
        {planIsEmpty(plan) ? <p className="df-lead">例文のままの所はありません。文章は、節を選ぶといつでも直せます。</p> : !result ? (
          <>
            <p className="df-lead">お店のことを書くと、AI が例文の所を文章にします。読んで、直してから入れられます。書いた内容だけを使い、書いていない料金・資格・実績などは足しません。</p>
            <p className="df-places"><b>例文のままの所</b>{placesText(plan.sections, 20, site.pages.map((p) => p.name))}</p>
            {FILL_KEYS.map((k) => (
              <label key={k} className="df-field"><span>{FILL_LABEL[k]}</span>
                <textarea rows={k === 'services' ? 3 : 2} maxLength={FILL_MAX[k]} value={answers[k] ?? ''} placeholder={fillExample(k, site.industry)} disabled={busy} data-answer={k}
                  onChange={(e) => setAnswers((a) => ({ ...a, [k]: e.target.value }))} />
              </label>
            ))}
            {error && <p className="df-error" role="alert">{error}</p>}
            <div className="df-actions">
              <button type="button" className="df-main" disabled={busy} onClick={() => void make()} data-fill-make>
                {busy ? <><LoaderCircle size={16} className="se-spin" />文章を作っています（10〜30 秒）…</> : '文章を作ってもらう'}
              </button>
              <small>分かる所だけで大丈夫です。</small>
            </div>
          </>
        ) : (
          <>
            <p className="df-lead">まだサイトには入れていません。読んで、違う所を直してから入れてください。{result.dropped > 0 && `書かれていない内容が混ざった文は、外しました（${result.dropped} か所）。`}</p>
            {plan.hero && result.catches.length > 0 && (
              <fieldset className="df-group"><legend>いちばん大きく出すことば</legend>
                {[...result.catches, ''].map((c) => (
                  <label key={c || 'same'} className="df-radio"><input type="radio" name={`${title}-catch`} checked={(draft.heading ?? '') === c} onChange={() => setDraft((d) => ({ ...d, heading: c }))} />{c || `いまのまま${plan.hero?.heading ? `（${plan.hero.heading}）` : ''}`}</label>
                ))}
                {plan.hero.heading && <small>選ぶと、店名はその下の文に入ります。</small>}
              </fieldset>
            )}
            {plan.sections.map((name) => {
              const texts = plan.texts.filter((t) => t.section === name && result.texts[t.id]);
              const lists = plan.lists.filter((l) => l.section === name && result.lists[l.id]?.length);
              const hours = plan.hours?.section === name ? draft.hours : null;
              if (!texts.length && !lists.length && !hours) return null;
              return (
                <fieldset key={name} className="df-group"><legend>{name}</legend>
                  {texts.map((t) => (
                    <label key={t.id} className="df-field"><span>{t.label}</span>
                      {t.max > 60 ? <textarea rows={2} maxLength={t.max} value={draft.texts?.[t.id] ?? ''} onChange={(e) => setText(t.id, e.target.value)} />
                        : <input type="text" maxLength={t.max} value={draft.texts?.[t.id] ?? ''} onChange={(e) => setText(t.id, e.target.value)} />}
                    </label>
                  ))}
                  {lists.map((l) => {
                    const rows = draft.lists?.[l.id] ?? []; const faq = l.type === 'faq' || isFaq(rows); const cols = l.type === 'faq' ? null : LIST_COLS[l.type];
                    return (
                      <div key={l.id} className="df-rows">
                        {rows.map((r, i) => (
                          <div key={i} className="df-row">
                            {'q' in r ? <>
                              <label><span>質問</span><input type="text" maxLength={120} value={r.q} onChange={(e) => setRow(l.id, i, 'q', e.target.value)} /></label>
                              <label><span>答え</span><textarea rows={2} maxLength={500} value={r.a} onChange={(e) => setRow(l.id, i, 'a', e.target.value)} /></label>
                            </> : <>
                              <label><span>名前</span><input type="text" maxLength={80} value={r.name} onChange={(e) => setRow(l.id, i, 'name', e.target.value)} /></label>
                              {cols?.price !== false && <label><span>料金</span><input type="text" maxLength={80} value={r.price} placeholder="例：5,500円" onChange={(e) => setRow(l.id, i, 'price', e.target.value)} /></label>}
                              {cols?.description !== false && <label className="df-wide"><span>説明</span><textarea rows={2} maxLength={400} value={r.description} onChange={(e) => setRow(l.id, i, 'description', e.target.value)} /></label>}
                            </>}
                            <button type="button" className="df-drop" onClick={() => dropRow(l.id, i)} aria-label={`${i + 1} 件目を消す`}>消す</button>
                          </div>
                        ))}
                        <button type="button" className="df-add" onClick={() => addRow(l.id, faq)}><Plus size={14} />{faq ? '質問を足す' : '項目を足す'}</button>
                      </div>
                    );
                  })}
                  {hours && (
                    <div className="df-rows">
                      {hours.rows.map((r, i) => (
                        <div key={i} className="df-row df-hours">
                          <label><span>曜日</span><input type="text" maxLength={20} value={r.day} onChange={(e) => setHours((h) => ({ ...h, rows: h.rows.map((x, k) => (k === i ? { ...x, day: e.target.value } : x)) }))} /></label>
                          <label><span>時間（休みの日は「休み」）</span><input type="text" maxLength={60} value={r.hours} onChange={(e) => setHours((h) => ({ ...h, rows: h.rows.map((x, k) => (k === i ? { ...x, hours: e.target.value } : x)) }))} /></label>
                          <button type="button" className="df-drop" onClick={() => setHours((h) => ({ ...h, rows: h.rows.filter((_, k) => k !== i) }))} aria-label={`${r.day || `${i + 1} 行目`}を消す`}>消す</button>
                        </div>
                      ))}
                      <label className="df-field"><span>注意書き</span><textarea rows={2} maxLength={200} value={hours.note} onChange={(e) => setHours((h) => ({ ...h, note: e.target.value }))} /></label>
                    </div>
                  )}
                </fieldset>
              );
            })}
            {(result.address || result.phone) && (
              <fieldset className="df-group"><legend>住所・電話</legend>
                {result.address && <label className="df-field"><span>住所（地図と、アクセスの所に入ります）</span><input type="text" maxLength={200} value={draft.address ?? ''} onChange={(e) => setDraft((d) => ({ ...d, address: e.target.value }))} /></label>}
                {result.phone && <label className="df-field"><span>電話番号（電話をかけるボタンができます）</span><input type="tel" maxLength={40} value={draft.phone ?? ''} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} /></label>}
              </fieldset>
            )}
            {(left.length > 0 || result.missing.length > 0) && (
              <p className="df-places"><b>まだ例文のままの所</b>{placesText(left, 20, site.pages.map((p) => p.name))}{result.missing.length > 0 && <><br />次のことを書き足すと、文章にできます：{result.missing.join('、')}</>}</p>
            )}
            {error && <p className="df-error" role="alert">{error}</p>}
            <div className="df-actions">
              <button type="button" className="df-main" onClick={apply} data-fill-apply>この内容をサイトに入れる</button>
              <button type="button" className="df-sub" onClick={() => { setResult(null); setError(''); }}>書き足して、もう一度作る</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
