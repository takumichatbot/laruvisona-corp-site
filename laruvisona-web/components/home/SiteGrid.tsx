'use client';
/*
  管理画面のホーム：サイトが 2 つ以上のときの一覧。1 つ選ぶと、そのサイトのホーム（SiteHomeView）。2026-12-31
  オーナーの希望（12/30・アプリ）：最初のページは、サイトを選べて、サイトを追加できる。中身は、サイトを押したときに。
*/
import Link from 'next/link';
import { siteLink } from '@/lib/public-site-url';
import type { SiteGlance } from '@/app/api/sites/home/route';
import { ago, bare, Face, isLive, stateText, type HomeSite } from './SiteHomeView';
import './home.css';

const n = (v: number) => v.toLocaleString('ja-JP');
export const homeHref = (id: string) => `/laruHP/dashboard?site=${id}`;
export default function SiteGrid({ sites, glance, unread, publishing, onPublish }: {
  sites: HomeSite[]; glance: Record<string, SiteGlance>; unread: Record<string, number>; publishing: string | null; onPublish: (id: string) => void;
}) {
  return (
    <ul className="hm hm-grid" data-testid="site-grid">
      {sites.map((s) => {
        const g = glance[s.id], live = isLive(s), left = unread[s.id] ?? 0;
        return (
          <li key={s.id} className="hm-card hm-site">
            <Link href={homeHref(s.id)} aria-label={`${s.name}を開く`}><Face photo={g?.face.photo} name={s.name}><span className="hm-state" data-on={live ? 1 : 0}>{stateText(s)}</span></Face></Link>
            <div className="hm-site-say">
              <h3><Link href={homeHref(s.id)}>{s.name}</Link></h3>
              <small>{s.slug || s.custom_domain ? bare(siteLink({ slug: s.slug, custom_domain: s.custom_domain })) : '公開の URL は、まだ決まっていません'}</small>
              <small>{g?.week ? `この 7 日：訪問 ${n(g.week.views)}・問い合わせ ${n(g.week.contacts)}・予約 ${n(g.week.bookings)}` : `最後に直したのは ${ago(s.updated_at)}`}</small>
              {left > 0 && <small><Link href={`/laruHP/contacts?site=${s.id}`} className="hm-more">未読の問い合わせ {n(left)} 件</Link></small>}
            </div>
            <div className="hm-site-go">
              {!s.published && <button type="button" className="hm-btn is-main" disabled={publishing === s.id} onClick={() => onPublish(s.id)}>{publishing === s.id ? '公開しています…' : '公開する'}</button>}
              <Link className={`hm-btn${s.published ? ' is-main' : ''}`} href={`/laruHP/studio?siteId=${s.id}&step=edit`}>編集する</Link>
              {s.published && <Link className="hm-btn" href={homeHref(s.id)}>くわしく</Link>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
