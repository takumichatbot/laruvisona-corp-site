import { BAR_HEIGHT } from '@/lib/quick-bar';
import { jsonForScript } from '@/lib/safe-markup';

const SRC = 'https://larubot.tokyo/static/embed.js';
/**
 * お客さまのサイトの、AI チャット（LARUbot の embed.js）。2026-12-28
 * lifted：スマホの下に帯（lib/quick-bar.ts）のあるページ。丸いボタンを、帯の上に置く（data-launcher-bottom。パソコンでは帯が出ないので、いつもの場所）
 */
export default function ChatEmbed({ id, lifted = false }: { id: string; lifted?: boolean }) {
  if (!lifted) return <script src={SRC} data-public-id={id} defer />;
  return <script dangerouslySetInnerHTML={{ __html: `(function(){var s=document.createElement('script');s.src='${SRC}';s.defer=true;s.setAttribute('data-public-id',${jsonForScript(id)});if(window.matchMedia&&matchMedia('(max-width:640px)').matches)s.setAttribute('data-launcher-bottom','${BAR_HEIGHT + 11}');document.body.appendChild(s)})();` }} />;
}
