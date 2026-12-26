import { cache, type CSSProperties } from 'react';
import type { Metadata } from 'next';
import { Award, Check, TriangleAlert } from 'lucide-react';
import { createServiceClient } from '@/lib/supabase/server';
import { loyaltyTokenMatches, validLoyaltyCardId } from '@/lib/loyalty-contract';
import { publicLook, lookVars } from '@/lib/public-look';
import { iconFacts, siteIcons } from '@/lib/site-icon';
import CardAutoRefresh from '@/components/CardAutoRefresh';
import s from './card.module.css';

/**
 * お客さまのポイントカード（発行のときの QR コードから開く）。2026-12-27 に管理画面（/laruHP/loyalty/card/…）の外へ移した。
 * ホーム画面に足したときに、LARU HP の管理画面が開かないように（/laruHP の下は、管理画面の manifest が付く）。前の URL は、ここへ移る。
 * 色と書体・タブのアイコンは、そのお店の公開したサイトのもの（まだ公開していないお店は、いつもの青）
 */
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> };
type Card = { id: string; customer_name: string; stamps: number; max_stamps: number; reward: string; card_name: string; site_id: string; last_stamped_at: string | null; public_token_hash: string | null };
type Site = { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean; published_html: string | null };

/** 鍵（token）の合うカードだけ。合わないときは、あるかどうかも見せない。鍵を持たない以前のカードは、お名前を出さずに見せる */
const load = cache(async (id: string, token: string | undefined): Promise<{ card: Card; site: Site | null; name: string } | null> => {
  if (!validLoyaltyCardId(id)) return null;
  const db = createServiceClient();
  const { data: card } = await db.from('loyalty_cards').select('id, customer_name, stamps, max_stamps, reward, card_name, site_id, last_stamped_at, public_token_hash').eq('id', id).maybeSingle<Card>();
  const mine = !!card && loyaltyTokenMatches(token, card.public_token_hash);
  if (!card || (card.public_token_hash && !mine)) return null;
  const { data: site } = await db.from('sites').select('id, name, slug, custom_domain, published, published_html').eq('id', card.site_id).maybeSingle<Site>();
  return { card, site, name: mine ? card.customer_name : '' };
});

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const d = await load((await params).id, (await searchParams).token).catch(() => null);
  const site = d?.site;
  return {
    title: d ? `${d.card.card_name}${site ? ` | ${site.name}` : ''}` : 'カードが見つかりません',
    description: null, openGraph: null, twitter: null,
    robots: { index: false, follow: false }, referrer: 'no-referrer',
    appleWebApp: d ? { title: site?.name ?? d.card.card_name } : undefined,
    icons: site?.published ? siteIcons(site, iconFacts({ siteName: site.name, publishedHtml: site.published_html })) : { icon: [] },
  };
}

export default async function LoyaltyCardPage({ params, searchParams }: Props) {
  const d = await load((await params).id, (await searchParams).token);
  if (!d) {
    return (
      <main className={s.page}>
        <div className={s.card}><div className={s.lost}><TriangleAlert size={36} aria-hidden="true" /><h1>カードが見つかりません</h1><p>URL を確かめてください。お店で QR コードを出し直したときは、新しい方をお使いください。</p></div></div>
      </main>
    );
  }
  const { card, site, name } = d;
  const look = publicLook(site?.published ? site.published_html : null);
  const full = card.stamps >= card.max_stamps;
  return (
    <main className={s.page} style={lookVars(look, true) as CSSProperties}>
      {look.fontHref && <link rel="stylesheet" href={look.fontHref} />}
      <CardAutoRefresh />
      <div className={s.card}>
        <header className={s.head}>
          <p>{site?.name}</p>
          <h1>{card.card_name}</h1>
          {name && <p>{name} 様</p>}
        </header>
        <div className={s.body}>
          <p className={s.count}><span>スタンプ</span><strong>{card.stamps}<small> / {card.max_stamps}</small></strong></p>
          <ul className={s.stamps} aria-label={`${card.max_stamps} 個のうち ${card.stamps} 個`}>
            {Array.from({ length: card.max_stamps }, (_, i) => <li key={i} className={i < card.stamps ? s.on : undefined} aria-hidden="true">{i < card.stamps ? <Check size={20} strokeWidth={3} /> : i + 1}</li>)}
          </ul>
          {full
            ? <div className={`${s.reward} ${s.full}`}><Award size={30} aria-hidden="true" /><p>スタンプがたまりました</p><strong>{card.reward}</strong><p>この画面を、お店の人に見せてください</p></div>
            : <div className={s.reward}><p>あと {card.max_stamps - card.stamps} 個で</p><strong>{card.reward}</strong></div>}
          {card.last_stamped_at && <p className={s.last}>最後のスタンプ {new Date(card.last_stamped_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' })}</p>}
        </div>
      </div>
      <p className={s.hint}>ホーム画面に足しておくと、次からすぐに開けます。</p>
    </main>
  );
}
