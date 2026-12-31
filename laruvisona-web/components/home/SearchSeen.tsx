'use client';
/*
  管理画面のホーム：Google での見つかり方（Search Console とつないでいるときの、この 28 日）。2026-12-31（前の SearchConsoleWidget の作り直し）
  つないでいないとき・プロパティを選んでいないときは、することを 1 つだけ出す
*/
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import './home.css';

type Row = { query: string; clicks: number; impressions: number; position: number };
type Data = { connected: boolean; siteUrl?: string | null; summary?: { clicks: number; impressions: number; ctr: number; position: number }; dates?: Array<{ date: string; clicks: number; impressions: number }>; topQueries?: Row[] };
const SETTINGS = '/laruHP/settings?tab=integrations#gsc', n = (v: number) => v.toLocaleString('ja-JP');

export default function SearchSeen() {
  const [data, setData] = useState<Data | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetch('/api/search-console/data').then((r) => (r.ok ? r.json() : null)).then((d: Data | null) => { if (alive) setData(d); }).catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, []);
  if (data === undefined) return null;
  const s = data?.summary, rows = data?.topQueries ?? [];
  if (!data || !data.connected || !data.siteUrl || !s) {
    const say = !data ? ['Google の数字を読み込めませんでした。時間をおいて、開き直してください。', ''] : !data.connected ? ['Google（Search Console）とつなぐと、検索に出た回数・押された回数・よく検索された言葉を、ここで見られます。', 'つなぐ'] : ['Google とは、つながっています。どのサイトの数字を出すかを選んでください。', 'サイトを選ぶ'];
    return (
      <section className="hm hm-card" aria-labelledby="hm-google" data-testid="home-google">
        <div className="hm-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 20px', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 14, flex: '1 1 320px', minWidth: 0 }}><Search size={20} aria-hidden="true" style={{ flex: 'none', marginTop: 3, color: 'var(--ac)' }} /><div><h3 id="hm-google" style={{ fontSize: 15, fontWeight: 700, color: 'var(--tx-strong)' }}>Google での見つかり方</h3><p style={{ fontSize: 13 }}>{say[0]}</p></div></div>
          {say[1] && <Link className="hm-btn" href={SETTINGS}>{say[1]}</Link>}
        </div>
      </section>
    );
  }
  const tiles = [['検索に出た回数', n(s.impressions), '回'], ['押された回数', n(s.clicks), '回'], ['押された割合', String(s.ctr), '%'], ['平均の順位', String(s.position), '位']];
  return (
    <section className="hm hm-card" aria-labelledby="hm-google" data-testid="home-google">
      <div className="hm-pad">
        <div className="hm-head"><h3 id="hm-google">Google での見つかり方（この 28 日）</h3><Link href={SETTINGS}>設定</Link></div>
        <div className="hm-nums">{tiles.map(([label, value, unit]) => <div key={label} className="hm-num"><span>{label}</span><b>{value}<small>{unit}</small></b></div>)}</div>
        {rows.length > 0 && (
          <div style={{ overflowX: 'auto', marginTop: 18 }}>
            <table className="hm-table"><caption className="sr-only">よく検索された言葉</caption>
              <thead><tr><th scope="col">よく検索された言葉</th><th scope="col">出た回数</th><th scope="col">押された</th><th scope="col">順位</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.query}><th scope="row">{r.query}</th><td>{n(r.impressions)}</td><td>{n(r.clicks)}</td><td>{r.position}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <p className="hm-note" style={{ overflowWrap: 'anywhere' }}>{data.siteUrl} の数字です。Google の数字は、2〜3 日遅れて入ります。</p>
      </div>
    </section>
  );
}
