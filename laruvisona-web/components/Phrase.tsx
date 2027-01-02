import { PHRASE, phrased } from '@/lib/phrase';

/** 「｜」を、前の言葉に付けておく印（幅の無い、折り返さない文字）。keep-all でも、Chrome は「｜」の前で折って、行の頭に「｜」が来ることがある */
const STICK = '\u2060';

/** 会社のページ（紹介・記事・よくある質問など）の見出し：文節の切れ目でだけ折り返す。サーバーの部品でだけ使う（表をブラウザへ送らない。lib/phrase.ts） */
export default function Phrase({ children }: { children: string }) {
  return <span style={PHRASE}>{phrased(children).replace(/(\S)([|｜])/g, `$1${STICK}$2`)}</span>;
}
