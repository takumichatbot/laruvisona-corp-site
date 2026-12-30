'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Icon from '@/components/laru-app/Icon';
import { trackBeginCheckout } from '@/lib/funnel';
import { beforeTax, shownWord, shownYen } from '@/lib/consumption-tax';
import { setProration } from '@/lib/hp-account/set-rules';
import type { SetView } from '@/lib/hp-account/set-view';
import { readWebSession } from '@/lib/hp-account/web-client';
import { getJson } from '@/lib/hp-account/web-data';
import { service } from '@/lib/laru-app';
import { TERMS } from '@/lib/laruhp-facts';
import { SETS, setAmount, setById, setLabel, type SetId } from '@/lib/set-plans';

/*
  法人向けのセットの申し込み：セット・払い方・会社・決まりを、1 枚の画面で確かめてから、お支払いの画面へ。2026-12-30
  右の紙に、きょう払う額と、そのあとの額をいつも出す（選ぶと、その場で変わる）
*/
type Billing = 'monthly' | 'annual';
type Who = { state: 'wait' } | { state: 'out' } | { state: 'in'; email: string };
type Asked = { error?: string; code?: string; needsConfirm?: boolean; notes?: string[]; url?: string; upgraded?: boolean };
const ASK = '/sets#ask';
const TERMS_OF: ReadonlyArray<[string, string]> = [['LARU HP の利用規約', 'https://laruhp.com/terms'], ['LARUbot・LARU CALL・LARU SEO の利用規約', 'https://larubot.tokyo/terms']];
const mark = (k: Parameters<typeof service>[0]) => ({ '--c': service(k).color, '--s': service(k).soft }) as React.CSSProperties;

export default function SetOrder({ plan: first, billing: firstBilling, canceled }: { plan: SetId; billing: Billing; canceled: boolean }) {
  const router = useRouter();
  const [plan, setPlan] = useState<SetId>(first), [billing, setBilling] = useState<Billing>(firstBilling);
  const [who, setWho] = useState<Who>({ state: 'wait' }), [view, setView] = useState<SetView | null>(null);
  const [company, setCompany] = useState(''), [many, setMany] = useState(false), [billTo, setBillTo] = useState('');
  const [agree, setAgree] = useState(false), [agreeBad, setAgreeBad] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notes, setNotes] = useState<string[] | null>(null);
  const s = setById(plan)!, amount = setAmount(s, billing), annual = billing === 'annual';

  useEffect(() => {
    let alive = true;
    void (async () => {
      const me = await readWebSession().catch(() => null);
      if (!alive) return;
      if (!me?.signedIn) { setWho({ state: 'out' }); return; }
      setWho({ state: 'in', email: me.email ?? '' });
      const [v, c] = await Promise.all([
        getJson<SetView>('/api/account/set').catch(() => null),
        getJson<{ companies: Array<{ cid: string; name: string }> }>('/api/laru/auth/companies').catch(() => null),
      ]);
      if (!alive) return;
      const name = c?.companies.find((x) => x.cid === me.cid)?.name ?? '';
      setCompany(name); setMany((c?.companies.length ?? 0) > 1); setBillTo((x) => x || name);
      setView(v ?? { state: 'unsure', cid: me.cid ?? '', email: null, current: null, set: null, text: 'いまのご契約を確認できませんでした。ページを読み込み直してください。' });
    })();
    return () => { alive = false; };
  }, []);

  // 選び直したら、前の確かめと誤りは消す。住所も合わせる（ログインや、お支払いの画面から戻ったとき、同じ選び方で開く）
  const pick = (p: SetId, b: Billing) => {
    setPlan(p); setBilling(b); setNotes(null); setError('');
    window.history.replaceState(null, '', `/laruHP/set?plan=${p}&billing=${b}`);
  };
  const taxed = beforeTax(amount) ? `${shownWord()}（${beforeTax(amount)}）` : shownWord();
  const back = `/laruHP/set?plan=${plan}&billing=${billing}`;
  const login = `/api/laru/auth/login?${new URLSearchParams({ next: back })}`;
  const open = view?.state === 'ok' || view?.state === 'using', running = open ? view.current : null;
  const same = view?.set === plan && view.running?.billing === billing, stop = view?.running?.blocked.find((x) => x.plan === plan && x.billing === billing)?.text;
  // 電話の回線の空きが、このセットには足りない（ほかのセットは申し込める）
  const full = !!view?.full?.includes(plan);
  // きょうのお支払い（いまの契約から替えるとき。lib/hp-account/set-rules.ts と同じ決まり）
  const today = running && view?.running ? setProration(view.running, billing) : null;

  const go = async (confirmed: boolean) => {
    if (busy) return;
    if (!agree) { setAgreeBad(true); document.getElementById('so-agree')?.focus(); return; }
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan, billing, bill_to: billTo.trim(), ...(confirmed ? { confirmed: true } : {}) }) });
      const d = await r.json().catch(() => ({})) as Asked;
      if (r.ok && d.url) { trackBeginCheckout(plan, billing); window.location.href = d.url; return; }
      if (r.ok && d.upgraded) { router.push('/laruHP/set?done=1'); return; }
      if (r.status === 401) { window.location.assign(new URL(login, window.location.origin)); return; }
      if (d.needsConfirm && d.notes?.length) setNotes(d.notes);
      else { setNotes(null); setError(d.error || 'お支払いの画面を開けませんでした。時間をおいて、もう一度お試しください。'); }
    } catch { setError('通信できませんでした。電波の良い所で、もう一度お試しください。'); }
    setBusy(false);
  };

  return (
    <>
      <header className="so-top"><div className="so-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <Link href="/sets" prefetch={false} className="so-logo"><img src="/laru-app/laru-logo.svg" alt="LARU" width={84} height={27} /></Link>
        <Link href="/sets" prefetch={false} className="so-back">セットの案内へ戻る</Link>
      </div></header>
      <main className="so-wrap">
        <h1>法人向けセットのお申し込み</h1>
        {canceled && <p className="so-info" role="status">お支払いの画面から戻りました。まだ、お申し込みは済んでいません。</p>}
        <div className="so-grid">
          <div className="so-steps">
            <fieldset>
              <legend>セット</legend>
              <div className="so-sets">
                {SETS.map((x) => (
                  <label key={x.id} data-on={x.id === plan ? '1' : undefined}>
                    <input type="radio" name="plan" value={x.id} checked={x.id === plan} onChange={() => pick(x.id, billing)} />
                    <span className="so-set-name">{x.name}{view?.set === x.id && <em>ご契約中</em>}</span>
                    <span className="so-set-lead">{x.lead}</span>
                    <span className="so-set-price"><b>{shownYen(x.monthly)}</b>円 / 月<small>（{shownWord()}）</small></span>
                  </label>
                ))}
              </div>
              {full && <p className="so-info" role="status">{s.name}は、電話の回線の空きを待っています。<Link href={ASK} prefetch={false}>始められる時期を、ご相談でお知らせします</Link>。</p>}
            </fieldset>

            <fieldset>
              <legend>お支払いのしかた</legend>
              <div className="so-pays">
                <label data-on={!annual ? '1' : undefined}>
                  <input type="radio" name="billing" value="monthly" checked={!annual} onChange={() => pick(plan, 'monthly')} />
                  <span><b>月払い</b>{running ? '毎月、カードでお支払いです。' : 'はじめの月は無料。2 か月目から、毎月カードでお支払いです。'}</span>
                </label>
                <label data-on={annual ? '1' : undefined}>
                  <input type="radio" name="billing" value="annual" checked={annual} onChange={() => pick(plan, 'annual')} />
                  <span><b>年払い</b>10 か月分の値段で、12 か月使えます。きょう、カードでお支払いです。</span>
                </label>
              </div>
              {stop && <p className="so-info" role="status">{stop}</p>}
              <p className="so-small">請求書（銀行振込）で払うときは、<Link href={ASK} prefetch={false}>こちらからご相談ください</Link>。年払いだけです。</p>
            </fieldset>

            <section aria-labelledby="so-who">
              <h2 id="so-who">契約する会社</h2>
              {who.state === 'wait' || (who.state === 'in' && !view) ? <p className="so-wait" role="status">確認しています…</p>
                : who.state === 'out' ? (
                  <div className="so-login">
                    <p>お申し込みには、LARU アカウントが要ります。はじめての方も、同じボタンから作れます（無料）。</p>
                    <a href={login} className="so-btn" data-testid="so-login">LARU アカウントで続ける</a>
                  </div>
                ) : (
                  <>
                    <p className="so-who"><b>{company || 'いま開いている会社'}</b><span>{who.email}</span>{many && <Link href="/laruHP/settings" prefetch={false}>会社を替える</Link>}</p>
                    {running && <p className="so-info">いまのご契約：<b>{running}</b>{view?.running?.billing === 'annual' ? '・年払い' : ''}{same || stop ? '' : '。申し込むと、選んだ内容に替わります'}</p>}
                    {!open && view?.text && <div className="so-warn" role="alert"><p>{view.text}</p>{view.state !== 'unsure' && view.state !== 'member' && view.state !== 'client' && <Link href={ASK} prefetch={false} className="so-btn so-btn-line">相談する（無料）</Link>}</div>}
                    {open && (
                      <label className="so-field"><span>領収書・請求書の宛名</span>
                        <input value={billTo} onChange={(e) => setBillTo(e.target.value)} maxLength={100} autoComplete="organization" placeholder="例：見本設備 株式会社" />
                      </label>
                    )}
                  </>
                )}
            </section>

            <section aria-labelledby="so-rules">
              <h2 id="so-rules">ご契約の決まり</h2>
              <ul className="so-rules">
                <li>{annual ? 'ご契約は 12 か月ごとです。' : `最低 ${TERMS.minimumMonths} か月のご契約です。そのあとは、いつでも解約できます。`}</li>
                <li>小さいセットへは、{annual ? '次の更新日から' : `最低 ${TERMS.minimumMonths} か月のあとから`}替えられます。大きいセットへは、いつでも替えられます。</li>
                {view?.set == null && <li>はじめの 30 日の電話は、30 件までです。こえた分は、留守番電話で受けます。</li>}
                <li>{view?.set == null ? 'そのあとは、' : '電話は、'}月の件数をこえても止めずに受けます。こえた分は、1 件 88円（税込）です。</li>
              </ul>
              <label className="so-agree" data-bad={agreeBad && !agree ? '1' : undefined}>
                <input id="so-agree" type="checkbox" checked={agree} onChange={(e) => { setAgree(e.target.checked); setAgreeBad(false); }} aria-describedby={agreeBad && !agree ? 'so-agree-bad' : undefined} />
                <span>{TERMS_OF.map(([t, u], i) => <span key={u}>{i > 0 && 'と、'}<a href={u} target="_blank" rel="noopener noreferrer">{t}</a></span>)}に同意します</span>
              </label>
              {agreeBad && !agree && <p id="so-agree-bad" className="so-bad" role="alert">お申し込みには、利用規約への同意が要ります。</p>}
            </section>
          </div>

          <aside className="so-paper" aria-label="お支払いの内訳">
            <p className="so-paper-h">{setLabel(s)}</p>
            <ul>{s.items.map((x) => <li key={x.service} style={mark(x.service)}><i aria-hidden="true"><Icon name={x.service} /></i><span><b>{x.name}</b>{x.what.replace(/([月に]) (?=\d)/g, '$1\u00a0').replace(/(\d) (?=[^\s\d])/g, '$1\u00a0')}</span></li>)}</ul>
            <dl aria-live="polite">
              {running && !same && !stop && (
                <div className="so-now"><dt>きょうのお支払い</dt><dd>{today === 'now' ? <b>日割り</b> : <><b>0</b>円</>}<small>{today === 'now' ? 'いまの契約の残りを差し引きます' : today === 'none' ? 'はじめの月は、無料のままです' : '差額は、日割りで次の請求に足します'}</small></dd></div>
              )}
              {!running && <div className="so-now"><dt>きょうのお支払い</dt><dd><b>{annual ? shownYen(amount) : '0'}</b>円{annual && <small>{taxed}</small>}</dd></div>}
              {annual ? (running ? <div><dt>1 年分</dt><dd><b>{shownYen(amount)}</b>円<small>{taxed}</small></dd></div> : <div><dt>つぎのお支払い</dt><dd>12 か月後に、同じ額</dd></div>)
                : <div><dt>{running ? '毎月' : '2 か月目から'}</dt><dd>月 <b>{shownYen(amount)}</b>円<small>{taxed}</small></dd></div>}
              {view?.set == null && <div><dt>電話番号の用意代</dt><dd>1,100円<small>税込・番号を用意するときに 1 回だけ</small></dd></div>}
            </dl>
            {notes && (
              <div className="so-notes" role="alertdialog" aria-labelledby="so-notes-h">
                <p id="so-notes-h">この内容に替えます。よろしいですか。</p>
                <ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul>
              </div>
            )}
            {error && <p className="so-bad" role="alert">{error}</p>}
            {who.state === 'out' ? <a href={login} className="so-btn">LARU アカウントで続ける</a>
              : notes ? <div className="so-two"><button type="button" className="so-btn" disabled={busy} onClick={() => void go(true)}>{busy ? '替えています…' : 'この内容に替える'}</button><button type="button" className="so-btn so-btn-line" disabled={busy} onClick={() => setNotes(null)}>やめる</button></div>
                : <button type="button" className="so-btn" data-testid="so-pay" disabled={busy || !open || same || !!stop || full} onClick={() => void go(false)}>{busy ? '開いています…' : same ? 'いまのご契約と同じです' : stop || full ? 'いまは、まだ選べません' : running ? '替える内容を確かめる' : 'お支払いの画面へ進む'}</button>}
            <p className="so-small">お支払いは、Stripe（決済の会社）の画面で行います。カードの番号は、当社には届きません。</p>
          </aside>
        </div>
      </main>
    </>
  );
}
