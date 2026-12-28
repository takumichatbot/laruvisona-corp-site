/*
  アフィリエイトの道しるべ（7 つ）。2026-12-28（オーナーが見た画像の形）
  ・済んだかどうかは、サイトの本当の様子から決める（自分で印を付けるのは「広告の会社に登録した」だけ）
  ・順番は決めてあるが、先に済んだものは、そのまま済みになる。いまの所は、まだのもののうち、いちばん上
*/
import type { Affiliate } from './data';

export type StepKey = 'theme' | 'site' | 'posts' | 'domain' | 'asp' | 'links' | 'grow';
export type Step = { key: StepKey; title: string; /** 済んだこと・いまの様子（said）か、まだのときの、短い説明 */ text: string; said?: true; done: boolean };
export const FIRST_POSTS = 3;
/** 記事として数える長さ（これより短いものは、まだ書きかけ） */
export const POST_CHARS = 300;
export type RoadInput = {
  aff: Pick<Affiliate, 'theme' | 'asp' | 'aspNext' | 'items'> | null;
  site: { name: string; published: boolean; domain: string; ready: boolean } | null;
  /** 書けた記事の数（公開の前でも数える）・公開した記事の数 */
  posts: { written: number; live: number };
  /** 記事やページに入っている広告の数 */
  placed: number;
  clicks: number;
};
export function roadmap(i: RoadInput): { steps: Step[]; now: StepKey | null; done: number } {
  const joined = Object.keys(i.aff?.asp ?? {}).filter((k) => k !== 'other' && k !== 'laru').length;
  const theme = i.aff?.theme ?? '', s = i.site, live = !!s?.published && !!s.domain;
  const steps: Step[] = [
    { key: 'theme', title: 'テーマを決める', text: theme || '好きなこと・長く使っている物から決めます', done: !!theme },
    { key: 'site', title: 'サイトを用意する', text: s?.ready ? s.name : 'AI が形を作ります。あとから直せます', done: !!s?.ready },
    { key: 'posts', title: `はじめの記事を ${FIRST_POSTS} 本`, text: i.posts.written >= FIRST_POSTS ? `${i.posts.written} 本、書けました` : i.posts.written ? `${i.posts.written} 本、書けました。あと ${FIRST_POSTS - i.posts.written} 本です` : '使ってみた話をすると、AI が文章に整えます', done: i.posts.written >= FIRST_POSTS },
    { key: 'domain', title: '独自ドメインで公開する', text: live ? s!.domain : s?.domain ? `${s.domain} をつなぎました。あとは公開するだけです` : '自分だけの住所（例：hitori-daidokoro.com）で出します。広告を載せるのに要ります', done: live },
    { key: 'asp', title: '広告の会社に登録する', text: joined ? `${joined} つ、登録しました` : '登録は無料です。まず 2 つで十分です', done: joined >= 2 || (joined >= 1 && i.aff?.aspNext === true) },
    { key: 'links', title: 'もらったリンクを貼る', text: i.placed ? `${i.placed} か所に入っています` : i.aff?.items.length ? '貼ったリンクを、記事に入れましょう' : '貼るだけで、商品カードになります', done: i.placed > 0 },
    { key: 'grow', title: '育てる', text: i.clicks ? `この 30 日で、${i.clicks.toLocaleString('ja-JP')} 回押されました` : '何が押されたかを見て、次の記事を決めます', done: i.clicks > 0 && i.posts.live >= 10 },
  ];
  const said: Partial<Record<StepKey, boolean>> = { theme: !!theme, site: !!s?.ready, posts: i.posts.written > 0, domain: !!s?.domain, asp: joined > 0, links: i.placed > 0 || !!i.aff?.items.length, grow: i.clicks > 0 };
  for (const x of steps) if (said[x.key]) x.said = true;
  const next = steps.find((x) => !x.done);
  return { steps, now: next?.key ?? null, done: steps.filter((x) => x.done).length };
}
/** 広告を出してよいサイトか（独自ドメインで公開しているサイトだけ。会社のドメインの下には、広告のリンクを出さない） */
export const adsLive = (site: { custom_domain?: string | null } | null | undefined): boolean => !!(site?.custom_domain ?? '').trim();
