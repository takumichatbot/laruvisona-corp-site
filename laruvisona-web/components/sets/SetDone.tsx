'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/laru-app/Icon';
import type { SetView } from '@/lib/hp-account/set-view';
import { getJson } from '@/lib/hp-account/web-data';
import { service } from '@/lib/laru-app';
import { SET_START, setById, setLabel, type SetService } from '@/lib/set-plans';

/*
  申し込みが済んだあと：契約が使える状態になったかを確かめて（Stripe の知らせが届くまで、数秒かかる）、次にすることを出す。2026-12-30
*/
const NEXT: ReadonlyArray<{ k: SetService; t: string; d: string; href: string; label: string }> = [
  { k: 'hp', t: 'ホームページを作る', d: '質問に答えると、下書きができます。いまのホームページから取り込むこともできます。', href: '/laruHP/dashboard', label: 'LARU HP を開く' },
  { k: 'chat', t: 'チャットに答えを教える', d: 'よく聞かれることと、その答えを入れます。', href: SET_START.chat, label: 'LARUbot を開く' },
  { k: 'call', t: '電話の番号を用意する', d: '受付に使う番号を選びます。用意代は、はじめの 1 回だけ 1,100円（税込）です。', href: SET_START.call, label: 'LARU CALL を開く' },
  { k: 'seo', t: '記事を書きはじめる', d: 'ホームページをつなぐと、AI が記事を書きます。', href: SET_START.seo, label: 'LARU SEO を開く' },
];
const TRIES = 20, WAIT_MS = 1500;

export default function SetDone() {
  const [view, setView] = useState<SetView | null>(null), [late, setLate] = useState(false);
  useEffect(() => {
    let alive = true, n = 0, timer = 0;
    const look = async () => {
      const v = await getJson<SetView>('/api/account/set').catch(() => null);
      if (!alive) return;
      if (v?.set) { setView(v); return; }
      if (++n >= TRIES) { setLate(true); return; }
      timer = window.setTimeout(() => void look(), WAIT_MS);
    };
    void look();
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);
  const s = setById(view?.set);
  return (
    <>
      <header className="so-top"><div className="so-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <Link href="/" prefetch={false} className="so-logo"><img src="/laru-app/laru-logo.svg" alt="LARU" width={84} height={27} /></Link>
      </div></header>
      <main className="so-wrap so-done">
        <h1>{s ? 'お申し込みありがとうございます' : 'お申し込みを受け付けました'}</h1>
        <p className="so-done-lead" role="status">
          {s ? <><b>{setLabel(s)}</b> を、いまから使えます。ご契約の内容は、メールでもお送りしました。</>
            : late ? '使えるようになるまで、少し時間がかかっています。数分たってから、このページを読み込み直してください。変わらないときは、info@laruvisona.jp へご連絡ください。'
              : '使えるように準備しています。数秒お待ちください…'}
        </p>
        <h2>次にすること</h2>
        <p className="so-small">どれから始めてもかまいません。</p>
        <ol className="so-next">
          {NEXT.map((x) => (
            <li key={x.k} style={{ '--c': service(x.k).color, '--s': service(x.k).soft } as React.CSSProperties}>
              <i aria-hidden="true"><Icon name={x.k} /></i>
              <div><b>{x.t}</b><p>{x.d}</p></div>
              <a href={x.href} className="so-btn so-btn-line">{x.label}</a>
            </li>
          ))}
        </ol>
        <p className="so-small">スマートフォンでは、アプリ「LARU」に、同じアカウントでログインすると使えます。<Link href="/app" prefetch={false}>アプリの案内</Link></p>
      </main>
    </>
  );
}
