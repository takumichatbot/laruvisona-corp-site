import { PHRASE, phrased } from '@/lib/phrase';

/** 会社のページ（紹介・記事・よくある質問など）の見出し：文節の切れ目でだけ折り返す。サーバーの部品でだけ使う（表をブラウザへ送らない。lib/phrase.ts） */
export default function Phrase({ children }: { children: string }) {
  return <span style={PHRASE}>{phrased(children)}</span>;
}
