'use client';
/*
  管理画面のホーム：サイトを 1 つ開いているとき（サイトが 1 つの会社は、いつもここ）。2026-12-31
  上から：サイトの顔（写真・名前・URL・大きいボタン）→ 次にすること → この 7 日の数字 ／ きょうの予約 → サイトの設定 → そのほか。
  アプリの「HP」のホーム（lib/app-screens/hp/site.ts）と同じ順・同じ言葉。中身は GET /api/sites/[id]/home（読めない所は出さないだけ）
*/
import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, Check, Copy, ExternalLink, FileText, Globe, MessageCircle, Pencil, QrCode, Search, Split, Upload } from 'lucide-react';
import { siteLink } from '@/lib/public-site-url';
import { cleanSiteSlugInput, isAutoSiteSlug, siteSlugProblem } from '@/lib/site-slug';
import { isBookingOnly } from '@/lib/scheduling/booking-only';
import type { SiteHome } from '@/app/api/sites/[id]/home/route';
import type { HomeStep } from '@/lib/site-home';
import SiteTools from './SiteTools';
import './home.css';

export type HomeSite = {
  id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean; view_count: number; updated_at: string;
  settings_json: Record<string, unknown> | null;
};
export type HomeActions = {
  publish: (id: string) => void; unpublish: (id: string) => void; duplicate: (id: string) => void; remove: (id: string) => void;
  qr: (site: HomeSite) => void; copy: (site: HomeSite) => Promise<boolean>;
  /** 公開の URL（/hp/ のあとの文字）を変える。うまくいかなければ、出す文を返す */
  slug: (id: string, value: string) => Promise<string | null>;
  say: (message: string, type?: 'success' | 'warn') => void;
};
type Props = {
  site: HomeSite;
  /** undefined：読み込み中・null：読めなかった */
  home: SiteHome | null | undefined;
  unread: number;
  /** 契約に付いているもの。chat：チャットの名前（無ければ null）・ready：つながっているか */
  has: { chat: string | null; ready: boolean; seo: boolean };
  busy: { publish: boolean; duplicate: boolean };
  /** 招待された担当者（サイトを増やせない） */
  staff: boolean;
  on: HomeActions;
  /** サイトの一覧へ戻る（サイトが 2 つ以上のとき） */
  back?: () => void;
  /** 数字の下に置くもの（Google での見つかり方・ご契約） */
  children?: React.ReactNode;
};

const n = (v: number) => v.toLocaleString('ja-JP');
const studio = (id: string) => `/laruHP/studio?siteId=${id}&step=edit`;
export const isLive = (s: { published: boolean; settings_json: unknown }) => s.published || isBookingOnly(s.settings_json);
export const stateText = (s: { published: boolean; settings_json: unknown }) => (s.published ? '公開中' : isBookingOnly(s.settings_json) ? '予約のページだけ公開中' : '非公開');
export const bare = (u: string) => decodeURI(u).replace(/^https?:\/\//, '').replace(/\/$/, '');
export function ago(iso: string): string {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m} 分前`;
  if (m < 1440) return `${Math.floor(m / 60)} 時間前`;
  if (m < 43_200) return `${Math.floor(m / 1440)} 日前`;
  return new Date(iso).toLocaleDateString('ja-JP');
}
const day = (date: string) => { const d = new Date(`${date}T12:00:00+09:00`); return `${d.getMonth() + 1}/${d.getDate()}`; };

/** 写真の面。写真が無い・読めないときは、名前の 1 文字目 */
export function Face({ photo, name, children }: { photo: string | null | undefined; name: string; children?: React.ReactNode }) {
  const [bad, setBad] = useState<string | null>(null);
  return (
    <div className="hm-photo">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {photo && bad !== photo ? <img src={photo} alt="" onError={() => setBad(photo)} /> : <b aria-hidden="true">{(name || '?').charAt(0)}</b>}
      {children}
    </div>
  );
}

function Address({ site, on }: { site: HomeSite; on: HomeActions }) {
  const [edit, setEdit] = useState(false), [value, setValue] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  const url = siteLink({ slug: site.slug, custom_domain: site.custom_domain }), auto = !site.custom_domain && isAutoSiteSlug(site.slug ?? '');
  const open = () => { setValue(site.slug ?? ''); setError(''); setEdit(true); };
  const save = async () => {
    const problem = siteSlugProblem(value);
    if (problem) { setError(problem); return; }
    setBusy(true); const said = await on.slug(site.id, value); setBusy(false);
    if (said) setError(said); else setEdit(false);
  };
  if (edit) return (
    <form className="hm-slug" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label><span>/hp/</span><input value={value} autoFocus aria-label="公開の URL" placeholder="my-shop" onChange={(e) => { setValue(cleanSiteSlugInput(e.target.value)); setError(''); }} onKeyDown={(e) => { if (e.key === 'Escape') setEdit(false); }} /></label>
      <button type="submit" className="hm-btn is-main" disabled={busy}>{busy ? '保存しています…' : '保存する'}</button>
      <button type="button" className="hm-btn" onClick={() => setEdit(false)}>やめる</button>
      {error && <p className="hm-err" role="alert">{error}</p>}
      {isLive(site) && !error && <p className="hm-when" style={{ flexBasis: '100%' }}>変えると、いまの URL では開けなくなります。名刺や QR コードに使っているときは、ご注意ください。</p>}
    </form>
  );
  return (
    <div className="hm-url">
      {!site.slug && !site.custom_domain ? <span>公開の URL は、まだ決まっていません</span>
        : site.published ? <a href={url} target="_blank" rel="noopener noreferrer">{bare(url)}</a> : <span>{bare(url)}</span>}
      {isLive(site) && (site.slug || site.custom_domain) && (
        <>
          <button type="button" className="hm-quiet" onClick={() => { void on.copy(site).then((ok) => { if (ok) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); } }); }}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'コピーしました' : 'コピー'}
          </button>
          <button type="button" className="hm-quiet" onClick={() => on.qr(site)}><QrCode size={14} aria-hidden="true" />QR コード</button>
        </>
      )}
      {!site.custom_domain && <button type="button" className="hm-quiet" onClick={open}>{auto || !site.slug ? 'URL を決める' : 'URL を変える'}</button>}
    </div>
  );
}

/** 手順の、押す所（行き先は、画面の道に替える） */
function StepGo({ step, site, on, busy }: { step: HomeStep; site: HomeSite; on: HomeActions; busy: boolean }) {
  const url = siteLink({ slug: site.slug, custom_domain: site.custom_domain });
  if (step.done) return null;
  if (step.id === 'words') return <Link className="hm-btn" href={studio(site.id)}>文章を直す</Link>;
  if (step.id === 'photo') return <Link className="hm-btn" href={studio(site.id)}>写真を選ぶ</Link>;
  if (step.id === 'publish') return <button type="button" className="hm-btn is-main" disabled={busy} onClick={() => on.publish(site.id)}>{busy ? '公開しています…' : '公開する'}</button>;
  if (step.id === 'try') return <a className="hm-btn" href={url} target="_blank" rel="noopener noreferrer">サイトを見る</a>;
  if (step.id === 'tell') return <button type="button" className="hm-btn" onClick={() => on.qr(site)}>QR コードを出す</button>;
  if (step.id === 'index') return <Link className="hm-btn" href={`/laruHP/seo?siteId=${site.id}`}>検索の設定を見る</Link>;
  if (step.id === 'google') return <Link className="hm-btn" href="/laruHP/settings?tab=integrations#gsc">登録のしかたを見る</Link>;
  return null;
}

function Numbers({ site, home, unread }: { site: HomeSite; home: SiteHome; unread: number }) {
  const x = home.numbers;
  if (!x) return null;
  const top = Math.max(...x.days.map((d) => d.views), 1), shop = x.now.orders + x.before.orders > 0;
  const tile = (label: string, value: number, unit: string, before: number, href: string, extra?: React.ReactNode) => (
    <Link className="hm-num" href={href}><span>{label}</span><b>{n(value)}<small>{unit}</small></b>{extra ?? <em>前の 7 日 {n(before)}</em>}</Link>
  );
  return (
    <section className="hm-card hm-pad hm-o2" aria-labelledby="hm-week" data-testid="home-numbers">
      <div className="hm-head"><h3 id="hm-week">この 7 日</h3><Link href={`/laruHP/analytics?siteId=${site.id}`}>くわしく見る</Link></div>
      <div className="hm-nums">
        {tile('訪問', x.now.views, '回', x.before.views, `/laruHP/analytics?siteId=${site.id}`)}
        {tile('問い合わせ', x.now.contacts, '件', x.before.contacts, `/laruHP/contacts?site=${site.id}`, unread > 0 ? <em data-new="1">未読 {n(unread)} 件</em> : undefined)}
        {tile('予約', x.now.bookings, '件', x.before.bookings, `/laruHP/booking/schedule?siteId=${site.id}`)}
        {shop && tile('注文', x.now.orders, '件', x.before.orders, `/laruHP/orders?siteId=${site.id}`)}
      </div>
      {x.now.views > 0
        ? <ul className="hm-bars" aria-label="日ごとの訪問の数">{x.days.map((d) => <li key={d.date}><b>{d.views > 0 ? n(d.views) : ''}</b><span style={{ height: `${Math.round((d.views / top) * 100)}%` }} /><small>{day(d.date)}</small></li>)}</ul>
        : <p className="hm-empty" style={{ marginTop: 14 }}>この 7 日の訪問は、まだありません。Google の検索に出るまで、数日から数週間かかることがあります。</p>}
    </section>
  );
}

export default function SiteHomeView({ site, home, unread, has, busy, staff, on, back, children }: Props) {
  const live = isLive(site), url = siteLink({ slug: site.slug, custom_domain: site.custom_domain }), ab = site.settings_json?.abStats as { a?: number; b?: number } | null | undefined;
  const hidden = site.published && site.settings_json?.noIndex === true;
  const rows: Array<{ key: string; icon: typeof Globe; title: string; sub: string; href: string; warn?: boolean }> = [
    { key: 'domain', icon: Globe, title: '独自ドメイン', sub: site.custom_domain || 'まだつないでいません', href: '/laruHP/settings?tab=domain' },
    ...(has.chat && site.settings_json?.larubot !== false ? [{ key: 'chat', icon: MessageCircle, title: `AI チャット（${has.chat}）`,
      sub: !has.ready ? '準備をしています。しばらくたっても変わらないときは、お問い合わせください' : site.published ? '公開中のサイトに、自動で出ています' : 'サイトを公開すると、自動で出ます', href: has.ready ? '/laruHP/larubot-logs' : '/laruHP/contact' }] : []),
    ...(has.seo && site.settings_json?.laruseo !== false ? [{ key: 'seo', icon: FileText, title: 'AI が書く記事（LARU SEO）', sub: site.published ? '公開中のサイトの「コラム」に、自動で出ています' : 'サイトを公開すると、「コラム」に自動で出ます', href: `/laruHP/seo?siteId=${site.id}` }] : []),
    { key: 'search', icon: Search, title: hidden ? '検索の結果に出ない設定です' : '検索での見え方', sub: hidden ? '公開していますが、Google から見つけてもらえません' : 'お店の名前・紹介文・住所・営業時間を、Google に伝えます', href: `/laruHP/seo?siteId=${site.id}`, warn: hidden },
    ...((ab?.a ?? 0) + (ab?.b ?? 0) > 0 ? [{ key: 'ab', icon: Split, title: 'A/B テストをしています', sub: `A 案を見た人 ${n(ab?.a ?? 0)}・B 案を見た人 ${n(ab?.b ?? 0)}。結果を見て、どちらかに決めます`, href: '/laruHP/ab-test' }] : []),
  ];
  return (
    <div className="hm" data-testid="site-home">
      {back && <button type="button" className="hm-back" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={back} data-testid="home-back"><ArrowLeft size={16} aria-hidden="true" />サイトの一覧</button>}
      <section className="hm-card hm-top" data-tour="sites">
        <Face photo={home?.face.photo} name={site.name} />
        <div className="hm-say">
          <div className="hm-name"><h2>{site.name}</h2><span className="hm-state" data-on={live ? 1 : 0}>{stateText(site)}</span></div>
          <Address site={site} on={on} />
          <div className="hm-go">
            {!site.published && <button type="button" className="hm-btn is-main" disabled={busy.publish} onClick={() => on.publish(site.id)}><Upload size={17} aria-hidden="true" />{busy.publish ? '公開しています…' : '公開する'}</button>}
            <Link className={`hm-btn${site.published ? ' is-main' : ''}`} href={studio(site.id)}><Pencil size={16} aria-hidden="true" />編集する</Link>
            {site.published && <a className="hm-btn" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" />サイトを見る</a>}
          </div>
          <p className="hm-when">最後に直したのは {ago(site.updated_at)}{!live && '。いまは、だれにも見えていません'}</p>
        </div>
        {home?.changed === true && (
          <div className="hm-tell" role="status" data-testid="home-changed">
            <div><b>保存した変更が、まだ公開されていません</b><p>公開中のサイトは、前に公開したときの内容のままです。</p></div>
            <button type="button" className="hm-btn is-main" disabled={busy.publish} onClick={() => on.publish(site.id)}>{busy.publish ? '公開しています…' : '公開し直す'}</button>
          </div>
        )}
      </section>

      <div className="hm-cols">
        <div>
          {home?.steps && (
            <section className="hm-card hm-pad hm-o1" aria-labelledby="hm-next" data-testid="home-steps">
              <div className="hm-head"><h3 id="hm-next">{home.steps.title}</h3></div>
              <ol className="hm-steps">
                {home.steps.items.map((s, i) => (
                  <li key={s.id} data-done={s.done ? 1 : 0}><i aria-hidden="true">{s.done ? <Check size={15} /> : i + 1}</i><div><b>{s.title}{s.done && <span className="sr-only">（済み）</span>}</b>{s.text && !s.done && <p>{s.text}</p>}</div><StepGo step={s} site={site} on={on} busy={busy.publish} /></li>
                ))}
              </ol>
            </section>
          )}
          {home && <Numbers site={site} home={home} unread={unread} />}
          {home === undefined && <section className="hm-card hm-pad" aria-busy="true"><p className="hm-empty">読み込んでいます…</p></section>}
          {home === null && <section className="hm-card hm-pad"><p className="hm-empty">数字と予約を読み込めませんでした。時間をおいて、この画面を開き直してください。サイトの編集と公開は、そのままできます。</p></section>}
          {children}
        </div>
        <div>
          {home?.today && (
            <section className="hm-card hm-pad hm-o3" aria-labelledby="hm-today" data-testid="home-today">
              <div className="hm-head"><h3 id="hm-today">きょうの予約{home.today.count > 0 && `（${n(home.today.count)} 件）`}</h3><Link href={`/laruHP/booking/schedule?siteId=${site.id}`}>予約管理へ</Link></div>
              {home.today.count === 0 ? <p className="hm-empty">きょうの予約は、ありません。</p> : (
                <ul className="hm-today">
                  {home.today.items.map((x, i) => <li key={i}><b>{x.at}</b><span>{x.name} 様<small>{[x.what, x.staff && `担当 ${x.staff}`].filter(Boolean).join('・')}</small></span></li>)}
                  {home.today.count > home.today.items.length && <li><b /><span><small>ほか {n(home.today.count - home.today.items.length)} 件</small></span></li>}
                </ul>
              )}
            </section>
          )}
          <section className="hm-card hm-o4" aria-label="サイトの設定">
            <ul className="hm-rows">
              {rows.map((r) => <li key={r.key}><Link className={`hm-row${r.warn ? ' is-red' : ''}`} href={r.href}><r.icon aria-hidden="true" /><span><b>{r.title}</b><small>{r.sub}</small></span><Chevron /></Link></li>)}
            </ul>
          </section>
          <SiteTools site={site} busy={busy} staff={staff} on={on} />
        </div>
      </div>
    </div>
  );
}
export const Chevron = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>;
