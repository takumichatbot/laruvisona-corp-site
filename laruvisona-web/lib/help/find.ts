/* 「使い方」を、言葉でさがす。使い方の一覧（/help）と、管理画面の「さがす」（⌘K）で同じ。2026-12-31 */
import { findIn, type FindItem } from '../laruhp-find';
import { HELP_TOPICS, plainStep } from './topics';
import { helpUrl } from './live';

/** すること 1 つを、1 件にする。題 → ほかの呼び方（そのページの言葉）と手順の文に当たる */
export const helpItems = (): FindItem[] => HELP_TOPICS.flatMap((t) => t.tasks.map((k) => ({
  id: `${t.slug}-${k.id}`, label: k.title, sub: t.title, href: helpUrl(`${t.slug}#${k.id}`), icon: 'report' as const, kind: 'help' as const,
  words: `${t.words} ${k.lead ?? ''} ${k.steps.map((x) => plainStep(x.text)).join(' ')}`,
})));
export const findHelp = (query: string): FindItem[] => (query.trim() ? findIn(helpItems(), query) : []);
