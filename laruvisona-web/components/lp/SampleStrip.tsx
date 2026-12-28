import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { SAMPLE_CARDS } from '@/lib/samples/paths';

/** 押すと動く見本（laruhp.com/demo/<slug>）の入口。絵は、同じサイトを撮ったもの。2 つの大きさを用意してあるので、サーバーで縮めない */
export default function SampleStrip() {
  return (
    <div className="lp-samples">
      <h3>押すと動く見本。<span>登録なしで、そのまま触れます。</span></h3>
      <ul>
        {SAMPLE_CARDS.map((s) => {
          const img = `/studio/samples/${s.slug}/pc`;
          return (
            <li key={s.slug}>
              <Link href={`https://laruhp.com/demo/${s.slug}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${img}-800.webp`} srcSet={`${img}-800.webp 800w, ${img}-1600.webp 1600w`} sizes="(max-width: 760px) 78vw, 560px" width={800} height={500} loading="lazy" alt={`${s.kind}の見本「${s.name}」`} />
                <span className="lp-sample-kind">{s.kind}</span>
                <strong>{s.name}<ArrowUpRight size={15} aria-hidden="true" /></strong>
                <span className="lp-sample-does">{s.does}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p>架空のお店・会社です。写真は AI で作りました。</p>
    </div>
  );
}
