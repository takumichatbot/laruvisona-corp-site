/* HP の画面の記述：うまくいかないとき（「お問い合わせ・報告」の上に出す、よくある困りごと）。2026-12-31
  ・中身は lib/help/topics.ts の「うまくいかないとき」（Web の使い方と同じ一覧）のうち、アプリの言葉で書いた分（app.steps）
  ・画面をさがす所は、アプリにもうある（ホームの虫めがね「さがす」）ので、使い方の一覧は、アプリには作らない
*/
import { HELP_LIVE } from '@/lib/help/live';
import { helpTopic } from '@/lib/help/topics';
import type { Env, Module } from '../registry';
import { notFound, toScreen, type Block, type Row, type Screen } from '../wire';

const troubles = () => (helpTopic('trouble')?.tasks ?? []).filter((t) => t.app?.steps);
/** 「お問い合わせ・報告」に出す行 */
export const troubleRows = (site?: string): Row[] => (HELP_LIVE ? troubles().map((t) => ({ id: t.id, title: t.title, open: toScreen('hp.trouble', { task: t.id, site }) })) : []);

async function troubleScreen(e: Env): Promise<Screen> {
  const task = HELP_LIVE ? troubles().find((t) => t.id === e.params.task) : undefined;
  if (!task?.app?.steps) throw notFound('この説明は、見つかりませんでした。');
  const blocks: Block[] = [{ type: 'text', text: task.app.steps.map((s, i) => `${i + 1}. ${s}`).join('\n\n') }];
  if (task.app.screen) blocks.push({ type: 'buttons', items: [{ label: 'その画面を開く', style: 'primary', open: toScreen(task.app.screen, { site: e.params.site }) }] });
  return { screen: 'hp.trouble', title: task.title, blocks };
}
export const helpModule: Module = { screens: { 'hp.trouble': troubleScreen } };
