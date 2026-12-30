import SiteFrame from '@/components/SiteFrame';
import s from '@/components/site-frame.module.css';
import type { Affiliate } from '@/lib/affiliate/data';
import { AFF_CSS, NOTICE } from '@/lib/affiliate/render';
import { photoFor, srcsetOf } from '@/lib/photo-sizes';
import { PHRASE, phrased, phraseHtml } from '@/lib/phrase';
import type { PublicLook } from '@/lib/public-look';
import { siteUrl } from '@/lib/public-site-url';
import type { MenuLink } from '@/lib/site-menu';
import type { NewsLook } from '@/lib/news-looks';

const jaDate = (iso: string) => new Date(iso).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' });

export type PostView = {
  look: PublicLook; siteName: string; /** 店名を押したときの行き先 */ home: string; menu: MenuLink[]; /** 記事の URL の頭（この下に post/<id>） */ base: string;
  post: { title: string; category: string | null; published_at: string; image_url: string | null };
  /** トップの記事のならべ方。記事のページも、同じ形にそろえる（lib/news-looks.ts の postStyle） */
  style?: NewsLook;
  /** 本文（もう HTML にしてある。lib/markdown.ts） */
  body: string;
  /** この記事に広告がある（題の上に「PR」の文を出す） */
  hasAds: boolean;
  /** サイトの下に出す、報酬の文（lib/affiliate/render.ts）。アフィリエイトをしていなければ '' */
  foot: string;
  author: Affiliate['author'] | null;
  popular: Array<{ id: string; title: string }>;
  others: Array<{ id: string; title: string; published_at: string }>;
  /** スマホの下に出すボタン（lib/quick-bar.ts の siteBar）。出していないサイトでは '' */
  bar?: string;
};

/** トップの記事のならべ方ごとの、記事のページの形（CSS は site-frame.module.css の as…）。書いていない形は、いつもの形 */
const AS: Partial<Record<NewsLook, string>> = { lead: s.asLead, diary: s.asDiary, photo: s.asPhoto, paper: s.asPaper, pop: s.asPop, cover: s.asCover };

/** お客さまのサイトの記事 1 本。公開ページ（app/hp/[slug]/post/[postId]）と、見本のサイト（app/hp-sample）で、同じものを出す。2026-12-28 */
export default function PostArticle({ look, style = 'list', siteName, home, menu, base, post, body, hasAds, foot, author, popular, others, bar }: PostView) {
  const side = !!(author || popular.length || foot);
  const as = AS[style] ? `${s.as} ${AS[style]}${post.image_url ? ` ${s.asPic}` : ''}` : '';
  return (
    <>
      {(hasAds || foot) && <style dangerouslySetInnerHTML={{ __html: AFF_CSS }} />}
      <SiteFrame look={look} siteName={siteName} home={home} menu={menu} bar={bar} className={as}>
        <main className={side ? s.withSide : undefined}>
          <article className={s.post}>
            {hasAds && <p className="aff-notice">{NOTICE.post}</p>}
            <header className={s.top}>
              {post.category && <p className={s.category}>{post.category}</p>}
              <h1 style={PHRASE}>{phrased(post.title)}</h1>
              <p className={s.date}><time dateTime={post.published_at}>{jaDate(post.published_at)}</time></p>
            </header>
            {post.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={post.image_url}
                srcSet={srcsetOf(post.image_url) || undefined}
                sizes={style === 'photo' || style === 'cover' ? '100vw' : '(max-width: 800px) 100vw, 736px'}
                alt=""
                className={s.photo}
                fetchPriority="high"
                decoding="async"
              />
            )}
            <div className={s.body} dangerouslySetInnerHTML={{ __html: phraseHtml(body) }} />
            {others.length > 0 && !popular.length && (
              <nav className={s.more} aria-label="ほかの記事">
                <h2>ほかの記事</h2>
                <ul>
                  {others.map((x) => (
                    <li key={x.id}>
                      <a href={siteUrl(base, `post/${x.id}`)}>
                        <time dateTime={x.published_at}>{jaDate(x.published_at)}</time>
                        <span style={PHRASE}>{phrased(x.title)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </article>
          {side && (
            <aside className={s.side}>
              {author && (
                <section className={s.sideBox}>
                  {author.photo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photoFor(author.photo, 300)} alt="" className={s.face} loading="lazy" decoding="async" />
                  )}
                  <h2>書いている人</h2>
                  {author.name && <p className={s.sideName}>{author.name}</p>}
                  {author.text && <p>{author.text}</p>}
                </section>
              )}
              {popular.length > 0 && (
                <nav className={s.sideBox} aria-label="よく読まれている記事">
                  <h2>よく読まれている記事</h2>
                  <ul>
                    {popular.map((x) => <li key={x.id}><a href={siteUrl(base, `post/${x.id}`)} style={PHRASE}>{phrased(x.title)}</a></li>)}
                  </ul>
                </nav>
              )}
              {foot && (
                <section className={s.sideBox}>
                  <h2>広告について</h2>
                  <p>{foot}</p>
                </section>
              )}
            </aside>
          )}
        </main>
      </SiteFrame>
    </>
  );
}
