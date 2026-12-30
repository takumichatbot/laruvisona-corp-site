/*
  個人の方の入口（まだサイトの無い人の、管理画面の最初の画面）。2026-12-30
  オーナーの希望：「個人の方が、会社や店舗しかできないのでは、と考えてしまう。下に別で設けて、専用の感じに」。
  お店・会社のサイトの始め方とは枠を分けて、ブログ・アフィリエイトのサイトの始め方（/laruHP/affiliate）へつなぐ。アプリの同じ所は mobile/src/main.ts の blogEntry
*/
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import e from './entry.module.css';

export const BLOG_START = '/laruHP/affiliate?make=1';
export const BLOG_ENTRY = {
  who: 'お店や会社ではない方へ', title: '好きな物の話を、ブログにする',
  text: '使っている物の話を書いて、記事に広告のリンクを貼ります。読んだ人がそのリンクから買うと、広告の会社から報酬が入ります（アフィリエイト）。',
  points: ['一人でも、本名を出さなくても始められます', '記事の下書きは、AI が話から作ります', '見た目は 10 種類。「PR」は自動で付きます'],
  go: 'ブログを作る', note: '無料で作れます。報酬は人によって大きく違い、はじめの数か月は 0 円のことも多いです。',
} as const;

export function BlogEntry() {
  return (
    <section className={e.box} aria-labelledby="blog-entry">
      <div className={e.pics} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {['magazine', 'soft', 'night'].map((x) => <img key={x} src={`/studio/blog-looks/${x}.webp`} alt="" width={320} height={240} loading="lazy" />)}
      </div>
      <div className={e.say}>
        <p className={e.who}>{BLOG_ENTRY.who}</p>
        <h3 id="blog-entry">{BLOG_ENTRY.title}</h3>
        <p className={e.text}>{BLOG_ENTRY.text}</p>
        <ul>{BLOG_ENTRY.points.map((x) => <li key={x}><Check size={15} aria-hidden="true" />{x}</li>)}</ul>
        <Link href={BLOG_START} className={e.go}>{BLOG_ENTRY.go}<ArrowRight size={16} aria-hidden="true" /></Link>
        <small>{BLOG_ENTRY.note}</small>
      </div>
    </section>
  );
}
