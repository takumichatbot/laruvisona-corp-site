'use client';
/*
  ホームの「そのほか」：ときどき使うもの（保存の履歴・表示の速さ・AI の診断・押された所・複製・非公開・削除）。2026-12-31
  押したときに読む。読めない・断られたときは、わけをその場に出す
*/
import Link from 'next/link';
import { useState } from 'react';
import { Copy, EyeOff, Gauge, History, MousePointerClick, Sparkles, Trash2 } from 'lucide-react';
import type { HomeActions, HomeSite } from './SiteHomeView';

type Version = { id: string; label: string | null; created_at: string };
type Speed = { mobile?: { performance: number | null; seo: number | null } | null; weight?: { seconds: number; totalBytes: number; photos: { bytes: number }[] } | null };
type Audit = { score: number; summary: string; items: Array<{ category: string; suggestion: string; impact: string }> };
type Got<T> = { state: 'none' | 'busy' | 'ok'; data?: T; error?: string };
const LEVEL: Record<string, string> = { high: '先に直したい', medium: '直すと良い', low: '余裕があれば' };
const when = (iso: string) => new Date(iso).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
/** 版の名前（公開した時刻だけの名前は「〇〇 に公開した内容」。アプリの「保存の履歴」と同じ） */
const ownName = (v: Version) => { const t = v.label?.trim() ?? ''; return t && !/^\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?$/.test(t) ? t : ''; };
const nameOf = (v: Version) => ownName(v) || `${when(v.created_at)} に公開した内容`;
async function ask<T>(url: string, init?: RequestInit): Promise<{ data?: T; error?: string }> {
  try { const r = await fetch(url, init), d = await r.json().catch(() => ({})); return r.ok ? { data: d as T } : { error: typeof d?.error === 'string' ? d.error : '読み込めませんでした。時間をおいて、もう一度お試しください。' }; }
  catch { return { error: '通信できませんでした。電波を確かめて、もう一度お試しください。' }; }
}
const Down = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>;

export default function SiteTools({ site, busy, staff, on }: { site: HomeSite; busy: { publish: boolean; duplicate: boolean }; staff: boolean; on: HomeActions }) {
  const [open, setOpen] = useState<'' | 'history' | 'speed' | 'audit' | 'remove'>(''), [restoring, setRestoring] = useState(''), [all, setAll] = useState(false);
  const [versions, setVersions] = useState<Got<Version[]>>({ state: 'none' }), [speed, setSpeed] = useState<Got<Speed>>({ state: 'none' }), [audit, setAudit] = useState<Got<Audit>>({ state: 'none' });
  const readVersions = async () => { setVersions({ state: 'busy' }); const r = await ask<{ versions?: Version[] }>(`/api/sites/${site.id}/versions`); setVersions(r.error ? { state: 'ok', error: r.error } : { state: 'ok', data: r.data?.versions ?? [] }); };
  const readSpeed = async () => { setSpeed({ state: 'busy' }); const r = await ask<Speed>(`/api/sites/${site.id}/pagespeed`); setSpeed(r.error ? { state: 'ok', error: r.error } : { state: 'ok', data: r.data }); };
  const readAudit = async (again = false) => {
    const kept = site.settings_json?.last_audit as Audit | undefined;
    if (!again && kept) { setAudit({ state: 'ok', data: kept }); return; }
    setAudit({ state: 'busy' });
    const r = await ask<{ audit?: Audit | null }>('/api/ai/site-audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteId: site.id }) });
    setAudit(r.error || !r.data?.audit ? { state: 'ok', error: r.error ?? '診断できませんでした。時間をおいて、もう一度お試しください。' } : { state: 'ok', data: r.data.audit });
  };
  const toggle = (k: 'history' | 'speed' | 'audit' | 'remove') => {
    const next = open === k ? '' : k; setOpen(next);
    if (next === 'history' && versions.state === 'none') void readVersions();
    if (next === 'speed' && speed.state === 'none') void readSpeed();
    if (next === 'audit' && audit.state === 'none' && site.settings_json?.last_audit) void readAudit();
  };
  const restore = async (v: Version) => {
    if (!window.confirm(`「${nameOf(v)}」に戻しますか？\nいま編集している内容は、この内容に置き換わります。公開中のサイトは、公開し直すまで変わりません。`)) return;
    setRestoring(v.id);
    const r = await ask(`/api/sites/${site.id}/versions/${v.id}`, { method: 'POST' });
    setRestoring('');
    on.say(r.error ?? `「${nameOf(v)}」に戻しました。制作スタジオで確かめてから、公開し直してください。`, r.error ? 'warn' : 'success');
  };
  const row = (k: 'history' | 'speed' | 'audit' | 'remove', Icon: typeof History, title: string, sub: string, red = false) => (
    <button type="button" className={`hm-row${red ? ' is-red' : ''}`} aria-expanded={open === k} onClick={() => toggle(k)}><Icon aria-hidden="true" /><span><b>{title}</b><small>{sub}</small></span><Down /></button>
  );
  const heavy = speed.data?.weight?.photos.some((x) => x.bytes >= 500_000);
  return (
    <section className="hm-card hm-o7" aria-label="そのほか" data-testid="home-tools">
      <ul className="hm-rows">
        <li>{row('history', History, '保存の履歴', '公開したときの内容に戻せます（20 件まで）')}
          {open === 'history' && <div className="hm-open">
            {versions.state === 'busy' && <p className="hm-empty">読み込んでいます…</p>}
            {versions.error && <p className="hm-err" role="alert">{versions.error}</p>}
            {versions.data && (versions.data.length === 0 ? <p className="hm-empty">公開すると、そのときの内容がここに残ります。</p>
              : <><ul className="hm-vers">{versions.data.slice(0, all ? 20 : 6).map((v) => <li key={v.id}><span><b>{nameOf(v)}</b>{ownName(v) && <small>{when(v.created_at)}</small>}</span><button type="button" className="hm-quiet" disabled={!!restoring} onClick={() => void restore(v)}>{restoring === v.id ? '戻しています…' : 'この内容に戻す'}</button></li>)}</ul>
                {!all && versions.data.length > 6 && <button type="button" className="hm-quiet" onClick={() => setAll(true)}>ほか {versions.data.length - 6} 件も見る</button>}</>)}
          </div>}</li>
        {site.published && <li>{row('speed', Gauge, '表示の速さ', 'スマートフォンで開くまでの時間を測ります')}
          {open === 'speed' && <div className="hm-open">
            {speed.state === 'busy' && <p className="hm-empty">測っています。1 分ほどかかることがあります…</p>}
            {speed.error && <p className="hm-err" role="alert">{speed.error}</p>}
            {speed.data?.weight && <p>最初の画面が出るまで、<b>約 {speed.data.weight.seconds} 秒</b>です（電波が弱い所での目安）。ページの重さは {(speed.data.weight.totalBytes / 1_000_000).toFixed(1)}MB です。</p>}
            {heavy && <p>重い写真があります。写真を入れ直すと、スマートフォン用の軽い写真も作られて、速くなります。</p>}
            {speed.data?.mobile && <p className="hm-empty">Google の点数（100 点満点）：速さ {speed.data.mobile.performance ?? '—'}・見つけやすさ {speed.data.mobile.seo ?? '—'}</p>}
            {speed.data && !speed.data.weight && !speed.data.mobile && <p className="hm-empty">いまは測れませんでした。時間をおいて、もう一度お試しください。</p>}
            {speed.state === 'ok' && <p><button type="button" className="hm-quiet" onClick={() => void readSpeed()}>もう一度測る</button></p>}
          </div>}</li>}
        <li>{row('audit', Sparkles, 'AI に見てもらう', '直すと良い所を、AI が挙げます')}
          {open === 'audit' && <div className="hm-open">
            {audit.state === 'none' && <><p>サイトの文章と作りを AI が読んで、良い所と直すと良い所を挙げます。</p><p><button type="button" className="hm-btn" onClick={() => void readAudit()}>見てもらう</button></p></>}
            {audit.state === 'busy' && <p className="hm-empty">AI が読んでいます…</p>}
            {audit.error && <><p className="hm-err" role="alert">{audit.error}</p><p><button type="button" className="hm-quiet" onClick={() => void readAudit(true)}>もう一度</button></p></>}
            {audit.data && <>
              <div className="hm-score"><strong>{audit.data.score}<small>点</small></strong><p>{audit.data.summary}</p></div>
              <ul className="hm-list">{audit.data.items.slice(0, 4).map((x, i) => <li key={i} data-lv={x.impact}><b>{x.category}（{LEVEL[x.impact] ?? LEVEL.low}）</b>{x.suggestion}</li>)}</ul>
              <button type="button" className="hm-quiet" onClick={() => void readAudit(true)}>もう一度見てもらう</button>
            </>}
          </div>}</li>
        {site.published && <li><Link className="hm-row" href={`/laruHP/heatmap?siteId=${site.id}`}><MousePointerClick aria-hidden="true" /><span><b>押された所・読まれた所</b><small>どのボタンが押されて、どこまで読まれたか</small></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg></Link></li>}
        {!staff && <li><button type="button" className="hm-row" disabled={busy.duplicate} onClick={() => on.duplicate(site.id)}><Copy aria-hidden="true" /><span><b>{busy.duplicate ? '作っています…' : '同じ内容で、もう 1 つ作る'}</b><small>文章・写真・デザインを写した、新しいサイトができます</small></span><i /></button></li>}
        {site.published && <li><button type="button" className="hm-row" disabled={busy.publish} onClick={() => on.unpublish(site.id)}><EyeOff aria-hidden="true" /><span><b>非公開にする</b><small>内容は残ります。また公開できます</small></span><i /></button></li>}
        <li>{row('remove', Trash2, 'このサイトを消す', '文章・写真・届いた問い合わせも消えます', true)}
          {open === 'remove' && <div className="hm-open"><p>「{site.name}」を消します。元には戻せません。</p><p style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><button type="button" className="hm-btn" style={{ background: '#b42318', borderColor: '#b42318', color: '#fff' }} onClick={() => { setOpen(''); on.remove(site.id); }}>消す</button><button type="button" className="hm-btn" onClick={() => setOpen('')}>やめる</button></p></div>}</li>
      </ul>
    </section>
  );
}
