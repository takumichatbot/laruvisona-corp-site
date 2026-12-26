'use client';
/*
  クライアント管理の中身（LARU アカウントの形）。2026-12-27・larubot の「Web の返事 10」の 2 章
  ・クライアントの会社：お客さまごとに分けた会社。チャット・Q&A・会話・記事・担当者が、その会社だけのものになる
  ・まだ分けていないサイト：エージェンシーの会社に置いたままのサイト。ここから 1 つ押すだけで、会社を分けられる
  ・クライアントの会社のサイトは、その会社として開く（clientHref の ?laru_co=。このタブだけ。代理店の画面は、ほかのタブでそのまま使える）
  ・チャット・記事・担当者の設定は larubot の画面（?laru_co= で、その会社に切り替えて開く）
*/
import { useEffect, useRef, useState } from 'react';
import { clientHref } from '@/lib/hp-account/web-client';
import { ApiFail, sendJson } from '@/lib/hp-account/web-data';

export type ClientSite = {
  id: string; name: string; slug: string | null; published: boolean; view_count: number; updated_at: string; created_at: string; custom_domain: string | null;
  client: { name: string; email: string; phone: string; note: string };
  larubot: { on: boolean; plan: string | null; public_id: string | null };
  contacts: { total: number; unread: number }; company?: string;
};
export type ClientCompany = {
  cid: string; name: string; state: 'active' | 'stopped'; members: number | null; ai_replies: number | null; articles: number | null;
  created_at: string | null; stopped_at: string | null; sites: number; unread: number;
};
type Meter = { used: number; included: number | null; left: number | null; resets_on: string | null } | null;
export type AgencyClientsData = {
  self?: string; clients?: ClientCompany[]; clientsLive?: boolean; canAddClients?: boolean; clientLimit?: number;
  usage?: { ai_replies: Meter; articles: Meter };
  inbox?: Array<{ id: string; site_id: string; company: string; name: string; type: 'contact' | 'booking'; created_at: string }>;
};

const LARUBOT = 'https://larubot.tokyo';
const larubot = (path: string, cid: string) => `${LARUBOT}${path}?laru_co=${encodeURIComponent(cid)}`;
const n = (v: number | null | undefined) => (typeof v === 'number' ? v.toLocaleString('ja-JP') : '—');
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const failText = (e: unknown) => (e instanceof ApiFail ? e.message : '通信できませんでした。もう一度お試しください');
const btn = 'inline-flex items-center justify-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold border transition-colors disabled:opacity-50';
const plainBtn = `${btn} border-gray-200 bg-white text-gray-700 hover:bg-gray-50`;
const mainBtn = `${btn} border-sky-700 bg-sky-700 text-white hover:bg-sky-600`;

type Ask =
  | { kind: 'new' }
  | { kind: 'split'; site: ClientSite }
  | { kind: 'rename'; client: ClientCompany }
  | { kind: 'state'; client: ClientCompany }
  | { kind: 'move'; site: ClientSite };

function Modal({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('input,select,button[data-main]')?.focus();
    return () => before?.focus?.();
  }, []);
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => { if (!busy) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-md shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }} data-testid="agency-dialog">
        <h2 className="font-bold text-gray-900 mb-3">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export default function AgencyClients({ data, sites, reload, onDetail, canEdit }: {
  data: AgencyClientsData; sites: ClientSite[]; reload: () => Promise<void>; onDetail: (site: ClientSite) => void; canEdit: boolean;
}) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [name, setName] = useState('');
  const [to, setTo] = useState('');
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<{ cid: string; name: string } | null>(null);
  const [q, setQ] = useState('');

  const clients = data.clients ?? [];
  const self = data.self ?? '';
  const nameOf = (cid: string) => (cid === self ? '代理店の会社' : clients.find((c) => c.cid === cid)?.name ?? '');
  const word = q.trim().toLowerCase();
  const own = sites.filter((s) => (s.company ?? self) === self);
  const shown = clients.filter((c) => !word || c.name.toLowerCase().includes(word) || sites.some((s) => s.company === c.cid && `${s.name} ${s.client.name} ${s.custom_domain ?? ''}`.toLowerCase().includes(word)));
  const active = shown.filter((c) => c.state === 'active'), stopped = shown.filter((c) => c.state === 'stopped');
  const ownShown = own.filter((s) => !word || `${s.name} ${s.client.name} ${s.custom_domain ?? ''}`.toLowerCase().includes(word));

  const openAsk = (a: Ask) => {
    setError(''); setAsk(a);
    setName(a.kind === 'split' ? a.site.client.name || a.site.name : a.kind === 'rename' ? a.client.name : '');
    setTo('');
    if (a.kind === 'new') setRequestId(crypto.randomUUID());   // 押し直しても、同じ会社になる番号
  };
  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); await reload(); setAsk(null); } catch (e) { setError(failText(e)); } finally { setBusy(false); }
  };
  const submit = () => {
    if (!ask) return;
    if (ask.kind === 'new' || ask.kind === 'split') {
      void act(async () => {
        const r = await sendJson<{ client: { cid: string; name: string } }>('/api/agency/companies', 'POST', ask.kind === 'split' ? { name, siteId: ask.site.id } : { name, requestId });
        setMade(r.client);
      });
    } else if (ask.kind === 'rename') void act(async () => { await sendJson(`/api/agency/companies/${encodeURIComponent(ask.client.cid)}`, 'PATCH', { name }); });
    else if (ask.kind === 'state') void act(async () => { await sendJson(`/api/agency/companies/${encodeURIComponent(ask.client.cid)}`, 'PATCH', { state: ask.client.state === 'active' ? 'stopped' : 'active' }); });
    else void act(async () => { await sendJson(`/api/agency/sites/${ask.site.id}`, 'PUT', { company: to === self ? null : to }); });
  };

  const siteRow = (s: ClientSite, cid: string) => {
    const client = cid === self ? null : cid;
    const go = (path: string) => (client ? clientHref(path, client) : path);
    return (
      <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 border-t border-gray-100 first:border-t-0" data-testid="agency-site">
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-sm font-semibold text-gray-900 break-words">{s.name}</p>
          <p className="text-xs text-gray-500">
            {[!client && s.client.name ? s.client.name : null, s.published ? '公開中' : '下書き', `訪問 ${n(s.view_count)}`, `問い合わせ ${n(s.contacts.total)}`].filter(Boolean).join('・')}
            {s.contacts.unread > 0 && <b className="text-sky-700">（未読 {n(s.contacts.unread)}）</b>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* 会社が替わるので、画面の中の移動（Link）ではなく、ページごと開く */}
          <a href={go(`/laruHP/studio?siteId=${s.id}`)} className={plainBtn}>編集</a>
          <a href={go(`/laruHP/contacts?site=${s.id}`)} className={plainBtn}>問い合わせ</a>
          {s.published && s.slug && <a href={s.custom_domain ? `https://${s.custom_domain}` : `/hp/${s.slug}`} target="_blank" rel="noopener noreferrer" className={plainBtn}>見る</a>}
          <button type="button" onClick={() => onDetail(s)} className={plainBtn}>メモ・連絡先</button>
          {canEdit && (client
            ? <button type="button" onClick={() => openAsk({ kind: 'move', site: s })} className={plainBtn}>移す</button>
            : <button type="button" onClick={() => openAsk({ kind: 'split', site: s })} disabled={!data.canAddClients} className={mainBtn} data-testid="agency-split">会社を分ける</button>)}
          {canEdit && !client && clients.some((c) => c.state === 'active') && <button type="button" onClick={() => openAsk({ kind: 'move', site: s })} className={plainBtn}>今ある会社へ移す</button>}
        </div>
      </li>
    );
  };
  const companyCard = (c: ClientCompany) => {
    const mine = sites.filter((s) => s.company === c.cid);
    return (
      <li key={c.cid} className={`bg-white border border-gray-200 rounded-2xl p-5 ${c.state === 'stopped' ? 'opacity-80' : ''}`} data-testid="agency-company">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-gray-900 break-words">{c.name || '名前のない会社'}</h3>
            <p className="text-xs text-gray-500 mt-1">
              {c.state === 'stopped' ? 'やめています（チャットは止まっています。内容は残っています）'
                : `今月の AI の返事 ${n(c.ai_replies)} 回・記事 ${n(c.articles)} 本・担当者 ${n(c.members)} 人`}
              {c.unread > 0 && <b className="text-sky-700">・未読の問い合わせ {n(c.unread)}</b>}
            </p>
          </div>
          <a href={clientHref('/laruHP/dashboard', c.cid)} className={mainBtn} data-testid="agency-open">この会社を開く</a>
        </div>
        {mine.length > 0
          ? <ul className="mt-3">{mine.map((s) => siteRow(s, c.cid))}</ul>
          : <p className="mt-3 text-xs text-gray-500">サイトはまだありません。「この会社を開く」から作るか、下の「まだ分けていないサイト」から移せます。</p>}
        <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap gap-2">
          <a href={larubot('/dashboard', c.cid)} target="_blank" rel="noopener noreferrer" className={plainBtn}>チャットの設定・会話</a>
          <a href={larubot('/seo', c.cid)} target="_blank" rel="noopener noreferrer" className={plainBtn}>記事（LARU SEO）</a>
          {canEdit && c.state === 'active' && <a href={larubot('/settings/team', c.cid)} target="_blank" rel="noopener noreferrer" className={plainBtn}>担当者を招待</a>}
          {canEdit && <button type="button" onClick={() => openAsk({ kind: 'rename', client: c })} className={plainBtn}>名前を直す</button>}
          {canEdit && <button type="button" onClick={() => openAsk({ kind: 'state', client: c })} className={plainBtn}>{c.state === 'active' ? 'やめる' : 'また使う'}</button>}
        </div>
      </li>
    );
  };

  const meterText = (m: Meter, unit: string) => (m ? `${n(m.used)}${m.included === null ? '' : ` / ${n(m.included)}`} ${unit}` : '—');
  const inbox = data.inbox ?? [];
  const canSend = ask?.kind === 'state' ? true : ask?.kind === 'move' ? !!to : name.trim().length > 0;

  return (
    <div className="space-y-8">
      {data.clientsLive === false && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-4 py-3 text-sm">いまは、今月の数（AI の返事・記事・担当者）を読み込めません。サイトの編集や問い合わせの確認は、ふだんどおり使えます。</p>
      )}
      {made && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 px-4 py-3 text-sm flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="agency-made">
          <span><b>{made.name}</b> の会社ができました。次は、チャットに答えを教える（Q&A）・担当者の招待です。</span>
          <span className="flex flex-wrap gap-2">
            <a href={larubot('/qa', made.cid)} target="_blank" rel="noopener noreferrer" className={plainBtn}>Q&A を入れる</a>
            <a href={larubot('/settings/team', made.cid)} target="_blank" rel="noopener noreferrer" className={plainBtn}>担当者を招待</a>
            <button type="button" onClick={() => setMade(null)} className={plainBtn}>閉じる</button>
          </span>
        </div>
      )}

      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="agency-stats">
        {[
          ['クライアントの会社', `${n(clients.filter((c) => c.state === 'active').length)} 社`],
          ['未読の問い合わせ', `${n(sites.reduce((x, s) => x + s.contacts.unread, 0))} 件`],
          ['今月の AI の返事（全部の会社）', meterText(data.usage?.ai_replies ?? null, '回')],
          ['今月の記事（全部の会社）', meterText(data.usage?.articles ?? null, '本')],
        ].map(([label, value]) => (
          <div key={label} className="bg-white border border-gray-200 rounded-xl p-4">
            <dt className="text-gray-500 text-xs mb-1">{label}</dt>
            <dd className="text-lg sm:text-xl font-bold text-gray-900 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {inbox.length > 0 && (
        <section aria-labelledby="agency-inbox">
          <h2 id="agency-inbox" className="text-sm font-bold text-gray-900 mb-2">まだ見ていない問い合わせ・予約</h2>
          <ul className="bg-white border border-gray-200 rounded-2xl divide-y divide-gray-100" data-testid="agency-inbox">
            {inbox.map((i) => {
              const path = `/laruHP/contacts?site=${i.site_id}&id=${i.id}`;
              return (
                <li key={i.id}>
                  <a href={i.company === self ? path : clientHref(path, i.company)} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-gray-50">
                    <b className="text-gray-900">{i.name || '名前なし'}</b>
                    <span className="text-gray-600 min-w-0 flex-1 basis-40 break-words">{[i.type === 'booking' ? '予約' : '問い合わせ', nameOf(i.company), sites.find((s) => s.id === i.site_id)?.name].filter(Boolean).join('・')}</span>
                    <time className="text-xs text-gray-500" dateTime={i.created_at}>{when(i.created_at)}</time>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {clients.length + own.length > 6 && (
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="会社・サイトの名前でさがす" aria-label="クライアントをさがす"
          className="w-full bg-white border border-gray-300 rounded-xl px-4 py-3 text-sm text-gray-900" />
      )}

      <section aria-labelledby="agency-companies">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
          <h2 id="agency-companies" className="text-sm font-bold text-gray-900">クライアントの会社{clients.length ? `（${n(clients.filter((c) => c.state === 'active').length)}）` : ''}</h2>
          {canEdit && <button type="button" onClick={() => openAsk({ kind: 'new' })} disabled={!data.canAddClients} className={mainBtn} data-testid="agency-add">クライアントを追加</button>}
        </div>
        {clients.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 text-sm text-gray-600 leading-relaxed">
            <p>お客さまごとに会社を分けると、チャットの答え（Q&A）・会話・記事・担当者が、そのお客さまだけのものになります。AI の返事と記事は、全部の会社を合わせて数えます。</p>
            <p className="mt-1">{own.length ? '下の「まだ分けていないサイト」の「会社を分ける」を押すと、サイトごと移せます。' : '「クライアントを追加」から、はじめの会社を作れます。'}</p>
          </div>
        ) : <ul className="space-y-3">{active.map(companyCard)}</ul>}
        {clients.length > 0 && shown.length === 0 && <p className="text-sm text-gray-500 py-6 text-center">当てはまる会社はありません。</p>}
        {stopped.length > 0 && (
          <details className="mt-4" open={!!word}>
            <summary className="text-xs font-bold text-gray-600 cursor-pointer py-2">やめている会社（{n(stopped.length)}）</summary>
            <ul className="space-y-3 mt-2">{stopped.map(companyCard)}</ul>
          </details>
        )}
      </section>

      {(ownShown.length > 0 || clients.length === 0) && (
        <section aria-labelledby="agency-own">
          <h2 id="agency-own" className="text-sm font-bold text-gray-900 mb-2">まだ分けていないサイト{own.length ? `（${n(own.length)}）` : ''}</h2>
          <div className="bg-white border border-gray-200 rounded-2xl px-5 py-2">
            {ownShown.length ? <ul>{ownShown.map((s) => siteRow(s, self))}</ul>
              : <p className="text-sm text-gray-500 py-6 text-center">{own.length ? '当てはまるサイトはありません。' : 'サイトはまだありません。右上の「新規クライアントサイト」から作れます。'}</p>}
          </div>
        </section>
      )}

      {ask && (
        <Modal busy={busy} onClose={() => setAsk(null)}
          title={ask.kind === 'new' ? 'クライアントを追加' : ask.kind === 'split' ? `「${ask.site.name}」の会社を分ける` : ask.kind === 'rename' ? '会社の名前を直す' : ask.kind === 'move' ? `「${ask.site.name}」を移す` : ask.client.state === 'active' ? `「${ask.client.name}」をやめる` : `「${ask.client.name}」をまた使う`}>
          <form onSubmit={(e) => { e.preventDefault(); if (!busy && canSend) submit(); }}>
            {(ask.kind === 'new' || ask.kind === 'split' || ask.kind === 'rename') && (
              <label className="block mb-3">
                <span className="block text-xs font-semibold text-gray-700 mb-1">会社の名前</span>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required placeholder="例：見本設備 株式会社"
                  className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-900" />
              </label>
            )}
            {ask.kind === 'move' && (
              <label className="block mb-3">
                <span className="block text-xs font-semibold text-gray-700 mb-1">移す先</span>
                <select value={to} onChange={(e) => setTo(e.target.value)} className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-sm text-gray-900">
                  <option value="">選んでください</option>
                  {ask.site.company !== self && <option value={self}>代理店の会社（分けていない形に戻す）</option>}
                  {clients.filter((c) => c.state === 'active' && c.cid !== ask.site.company).map((c) => <option key={c.cid} value={c.cid}>{c.name}</option>)}
                </select>
              </label>
            )}
            <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600 leading-relaxed mb-4">
              {ask.kind === 'new' && <><li>この会社だけのチャット・記事・担当者を持てます。</li><li>追加の料金はかかりません（AI の返事と記事は、全部の会社を合わせて数えます）。</li></>}
              {(ask.kind === 'split' || ask.kind === 'move') && <>
                <li>サイトの内容・URL・独自ドメイン・予約・問い合わせは、そのまま移ります。公開も続きます。</li>
                <li>サイトのチャットは、移した先の会社のものに替わります。はじめは答え（Q&A）が空なので、移したあとに入れてください。</li>
                <li>ショップ・予約の事前決済を使っているサイトは、移した先の会社で、入金先（Stripe）の登録が要ります。登録が済むまで、販売と事前決済は止まります。</li>
              </>}
              {ask.kind === 'state' && ask.client.state === 'active' && <><li>この会社のチャットと、記事の自動の作成が止まります。</li><li>サイトの公開は続きます。教えた答え・会話・記事も残ります。</li><li>「また使う」で、いつでも元に戻せます。</li></>}
              {ask.kind === 'state' && ask.client.state === 'stopped' && <li>チャットと記事の作成を、また使えるようにします。</li>}
            </ul>
            {error && <p role="alert" className="text-sm text-red-600 mb-3">{error}</p>}
            <div className="flex gap-2">
              <button type="submit" data-main disabled={busy || !canSend} className="flex-1 bg-sky-700 hover:bg-sky-600 text-white font-bold py-2.5 rounded-xl text-sm disabled:opacity-50">
                {busy ? '進めています…' : ask.kind === 'new' ? '会社を作る' : ask.kind === 'split' ? '会社を作って移す' : ask.kind === 'rename' ? '保存' : ask.kind === 'move' ? '移す' : ask.client.state === 'active' ? 'やめる' : 'また使う'}
              </button>
              <button type="button" disabled={busy} onClick={() => setAsk(null)} className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm">閉じる</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
