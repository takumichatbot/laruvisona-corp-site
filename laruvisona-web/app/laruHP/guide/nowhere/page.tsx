import type { Metadata } from 'next';
import Link from 'next/link';
import PublicFrame from '@/components/laruhp/PublicFrame';
import { Arrow } from '@/components/lp/Arrow';
import { HELP_LIVE, HELP_URL } from '@/lib/help/live';

/**
 * laruhp.com に無い住所を開いたとき（proxy.ts が、404 の番号を付けてここへ渡す）。前は、真っ白な画面だけが出ていた。2027-01-02
 * ふつうのページにしてある：notFound() で出すと、スクリプトが動くまで真っ白のままになる
 */
const WHY = {
  none: { title: 'ページが見つかりません', say: 'このページは、見つかりませんでした。', lead: 'なくなったか、住所（URL）が変わったのかもしれません。' },
  // 作成ガイドの記事を、消したとき（410）・記事の置き場所につながらないとき（503）。proxy.ts が why を付けて渡す
  gone: { title: 'この記事は公開を終えました', say: 'この記事は、公開を終えました。', lead: 'ほかの記事は、作成ガイドの一覧から読めます。' },
  busy: { title: 'いま記事を読み込めません', say: 'いま、この記事を読み込めません。', lead: '少し待ってから、もう一度開いてください。ほかの記事は、作成ガイドの一覧から読めます。' },
} as const;
type Props = { searchParams: Promise<{ why?: string | string[] }> };
const whyOf = async ({ searchParams }: Props) => { const w = (await searchParams).why; return w === 'gone' || w === 'busy' ? WHY[w] : WHY.none; };
export async function generateMetadata(props: Props): Promise<Metadata> { return { title: `${(await whyOf(props)).title} | LARU HP`, robots: { index: false, follow: true } }; }

const NEXT: ReadonlyArray<readonly [href: string, label: string, what: string]> = [
  ['https://laruhp.com/demo', '業種別の見本', '登録なしで、そのまま触れます'],
  ['https://laruhp.com/plans', '料金', 'プランごとの値段と、できること'],
  ['https://laruhp.com/faq', 'よくある質問', '申し込む前に確かめておきたいこと'],
  ...(HELP_LIVE ? [[HELP_URL, '使い方', '作り方・直し方を、画面の写真つきで'] as const] : []),
  ['https://laruhp.com/articles', 'ホームページ作成ガイド', '費用・写真・文章の考え方'],
  ['https://laruhp.com/contact', 'お問い合わせ', 'さがしているものを、聞かせてください'],
];

export default async function NowherePage(props: Props) {
  const why = await whyOf(props);
  return (
    <PublicFrame
      width={860}
      crumbs={why === WHY.none ? [[why.title]] : [['作成ガイド', 'https://laruhp.com/articles'], [why.title]]}
      title={why.say}
      lead={<p>{why.lead}</p>}
      actions={<Link href="https://laruhp.com/" className="lv-button">LARU HP のトップへ<Arrow /></Link>}
    >
      <h2 className="mb-5 text-base font-bold">よく見られているページ</h2>
      <ul className="grid list-none gap-x-10 border-b border-slate-300 p-0 m-0 sm:grid-cols-2 sm:border-b-0">
        {NEXT.map(([href, label, what]) => (
          <li key={href} className="border-t border-slate-300">
            <Link href={href} className="group flex min-h-[72px] items-center justify-between gap-4 py-4">
              <span><span className="text-sm font-bold text-slate-900 group-hover:text-sky-700">{label}</span><span className="mt-0.5 block text-xs leading-6 text-slate-600">{what}</span></span>
              <Arrow />
            </Link>
          </li>
        ))}
      </ul>
    </PublicFrame>
  );
}
