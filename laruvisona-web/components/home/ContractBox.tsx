'use client';
/*
  管理画面のホーム：カードで申し込んだご契約の、いつまで・解約のあとの様子・領収書。2026-12-31
  /api/account/contract（Stripe に、そのつど聞く）。読めるまで・読めないときは、控えの日付を出す
*/
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { WebContract } from '@/lib/hp-account/web-contract';

const day = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));
const SORRY = '手続きができませんでした。時間をおいて、もう一度お試しください。';

export default function ContractBox({ endsAt, cancelFrom }: { /** 控えの、いまの期間の終わり */ endsAt: string | null; cancelFrom: string | null }) {
  const [web, setWeb] = useState<WebContract | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void fetch('/api/account/contract', { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<{ contract?: WebContract | null }> : null)).then((d) => { if (alive && d?.contract) setWeb(d.contract); }).catch(() => { /* 控えの日付のまま */ });
    return () => { alive = false; };
  }, []);
  const keep = async () => {
    setBusy(true); setNote(null);
    try {
      const r = await fetch('/api/account/contract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'keep' }) }), d = await r.json().catch(() => ({})) as { contract?: WebContract | null; error?: string };
      if (r.ok && d.contract) { setWeb(d.contract); setNote({ ok: true, text: '解約をやめました。これまでどおり、続けて使えます。' }); } else setNote({ ok: false, text: d.error || SORRY });
    } catch { setNote({ ok: false, text: '手続きができませんでした。通信を確かめて、もう一度お試しください。' }); }
    setBusy(false);
  };
  const until = web ? web.until : endsAt, from = web ? web.cancelableFrom : cancelFrom, bills = web?.receipts ?? [];
  return (
    <div data-testid="contract-box">
      {web?.endsAt && (
        <div className="hm-warn" role="status">
          <p><b>解約の手続きが済んでいます。</b>{day(web.endsAt)}まで、これまでどおり使えます。そのあとのお支払いはありません。</p>
          <p style={{ marginTop: 8 }}><button type="button" className="hm-btn" disabled={busy} onClick={() => void keep()}>{busy ? '手続きしています…' : '解約をやめて、続けて使う'}</button></p>
        </div>
      )}
      {note && <p role={note.ok ? 'status' : 'alert'} className={note.ok ? 'hm-ok' : 'hm-err'} style={{ marginTop: 10 }}>{note.text}</p>}
      {!web?.endsAt && web?.status !== 'past_due' && until && <p className="hm-note">次の更新日：{day(until)}。{from && `最低のご契約期間は ${day(from)}までで、そのあとは、いつでも解約できます。`}</p>}
      {bills.length > 0 && (
        <details className="hm-bills">
          <summary>領収書・請求書（{bills.length}）</summary>
          <ul>{bills.map((b) => <li key={b.id}><a href={b.url} target="_blank" rel="noopener noreferrer"><span>{day(b.at)}</span><b>{b.amount.toLocaleString('ja-JP')}円</b><ExternalLink size={13} aria-hidden="true" /></a></li>)}</ul>
          <p>開いた画面で、請求書と領収書の PDF を保存できます。</p>
        </details>
      )}
    </div>
  );
}
