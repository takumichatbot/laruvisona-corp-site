/** サイトの数の上限に届いたときの文（新しく作る・複製するで同じ）。プランは、料金のページと同じ名前で出す（以前は hp-bot-seo のような中の名前が出ていた。2026-12-28） */
import { PLANS } from './laruhp-facts';

export function siteLimitText(plan: string | null | undefined, limit: number): string {
  const name = PLANS.find((p) => p.id === plan)?.name;
  return `いまのプラン${name ? `（${name}）` : ''}で作れるサイトは、${limit} 件までです。使わないサイトを消す${plan === 'agency' ? '' : 'か、プランを変える'}と、続けて作れます。`;
}
