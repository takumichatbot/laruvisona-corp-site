import Link from 'next/link';
import { Arrow } from './Arrow';
import { SAMPLE_CARDS } from '@/lib/samples/paths';

/** 押すと動く見本（laruhp.com/demo/<slug>）の入口。絵は、同じサイトをスマホで撮ったもの（パソコンの姿は、最初の画面に出る）。用意してある大きさをそのまま配る（サーバーで縮めない） */
export default function SampleStrip() {
  return (
    <ul className="hv-strip">
      {SAMPLE_CARDS.map((s) => (
        <li key={s.slug}>
          <Link href={`https://laruhp.com/demo/${s.slug}`} prefetch={false}>
            <span className="hv-strip-phone">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/studio/samples/${s.slug}/sp-780.webp`} width={780} height={1688} loading="lazy" alt={`${s.kind}の見本「${s.name}」をスマホで開いたところ`} />
            </span>
            <span className="hv-strip-kind">{s.kind}</span>
            <strong>{s.name}<Arrow /></strong>
            <span className="hv-strip-does">{s.does}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
