import { redirect } from 'next/navigation';

/*
  前の「スマホ用の編集画面」。いまは制作スタジオがスマートフォンでも使えるので、同じサイトの制作スタジオへ移す（2026-12-31）。
  できたのは文章の書き換えと並べ替えだけで、中の項目の名前（compositionStyle・photo など）や写真の置き場所が、そのまま入力欄に出ていた。
  前に残した住所（ブックマーク・前の知らせ）から来た人のために、入口だけ残す。
*/
type Query = Promise<Record<string, string | string[] | undefined>>;

export default async function OldPhoneEditor({ searchParams }: { searchParams: Query }) {
  const q = await searchParams, id = [q.siteId ?? q.site].flat()[0];
  redirect(id ? `/laruHP/studio?siteId=${encodeURIComponent(id)}` : '/laruHP/dashboard');
}
