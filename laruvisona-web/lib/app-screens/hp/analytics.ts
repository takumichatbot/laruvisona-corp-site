/*
  HP：アクセス（Web の /laruHP/analytics と同じ数字）。2026-12-17（2026-12-28 数え方を lib/site-numbers.ts に 1 つにまとめた）
  訪問・問い合わせ・予約・注文（7・30・90 日）、電話・LINE・地図が押された数、つながった割合、日ごとの訪問、見られたページ、訪問の多かった日。
*/
import { canWrite, need, type Env, type Module } from '../registry';
import { count, toScreen, type Block, type Screen } from '../wire';
import { changeOf, PERIODS, periodOf, TAP_NAMES, type Period, type Tap } from '@/lib/site-numbers';
import type { NumbersReply } from '@/app/api/sites/[id]/numbers/route';
import { anySite, siteSummary } from './common';

type Day = { date: string; views: number };
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** グラフの棒の数を、画面に収まる数にまとめる（90 日は週ごと） */
export function bucket(days: Day[], period: Period): { labels: string[]; values: number[] } {
  if (period !== '90') return { labels: days.map((d) => md(d.date)), values: days.map((d) => d.views) };
  const labels: string[] = [];
  const values: number[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const chunk = days.slice(i, i + 7);
    labels.push(`${md(chunk[0].date)}〜`);
    values.push(chunk.reduce((n, d) => n + d.views, 0));
  }
  return { labels, values };
}

async function analyticsScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const period = periodOf(e.params.period);
  const n = need(await e.api('GET', `/api/sites/${site.id}/numbers?days=${period}`), 'アクセスの数字を読み込めませんでした。') as NumbersReply;
  const { now, before } = n;
  const than = (a: number, b: number) => { const c = changeOf(a, b); return c === null ? {} : { hint: `前の${period}日より ${c > 0 ? '+' : ''}${c}%` }; };
  const blocks: Block[] = [];
  if (!site.published) {
    blocks.push({ type: 'note', tone: 'warn', text: 'このサイトは、まだ公開していません。公開すると、訪問の数を数えはじめます。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
  }
  blocks.push({ type: 'tabs', key: 'period', label: '期間', value: period, options: PERIODS.map((p) => ({ value: p, label: `${p}日間` })) });
  blocks.push({ type: 'stats', items: [
    { label: `訪問（${period}日）`, value: count(now.views), ...than(now.views, before.views) },
    { label: '問い合わせ', value: count(now.contacts), ...than(now.contacts, before.contacts), open: toScreen('hp.contacts', { site: site.id }) },
    { label: '予約', value: count(now.bookings), ...than(now.bookings, before.bookings), open: toScreen('hp.booking', { site: site.id }) },
    ...(now.orders + before.orders > 0 ? [{ label: '注文', value: count(now.orders), ...than(now.orders, before.orders), open: toScreen('hp.orders', { site: site.id }) }] : []),
  ] });
  const kinds = Object.keys(TAP_NAMES) as Tap[];
  blocks.push({ type: 'kv', title: '電話・LINE・地図が押された数', rows: kinds.map((k) => ({ label: TAP_NAMES[k], value: `${count(now[k])} 回` })) });
  if (n.tapsPartial) blocks.push({ type: 'note', tone: 'info', text: '押された数は、この欄が出るようになってから数えています（それより前の分は入っていません）。' });
  // まだ押されていないサイト：いつも見える所にボタンを出せることを案内する
  if (site.published && !n.bar && canWrite(e.ctx) && !kinds.some((k) => now[k] > 0)) {
    blocks.push({ type: 'note', tone: 'info', title: 'スマホの下に、ボタンを出せます', text: '電話・LINE・予約などのボタンを、どのページを読んでいるときも、画面のいちばん下に出しておけます。', action: { label: '下のボタンを決める', open: toScreen('hp.edit.bar', { site: site.id }) } });
  }
  if (now.views > 0) {
    const b = bucket(n.days, period);
    blocks.push({ type: 'chart', title: period === '90' ? '週ごとの訪問' : '日ごとの訪問', kind: period === '7' ? 'bar' : 'line', unit: '回', labels: b.labels, series: [{ label: '訪問', values: b.values }] });
    blocks.push({ type: 'kv', title: '訪問からのつながり', rows: [
      { label: '訪問', value: `${count(now.views)} 回` },
      { label: now.orders + before.orders > 0 ? '問い合わせ・予約・注文' : '問い合わせ・予約', value: `${count(now.contacts + now.bookings + now.orders)} 件` },
      { label: 'つながった割合', value: n.rate === null ? '—' : `${n.rate.toFixed(1)}%` },
    ] });
  } else blocks.push({ type: 'note', tone: 'info', text: `この ${period} 日の訪問は、まだありません。` });
  if (n.pages.length > 1) blocks.push({ type: 'kv', title: '見られたページ', rows: n.pages.map((p) => ({ label: p.name, value: `${count(p.views)} 回` })) });
  const top = n.days.filter((d) => d.views > 0).sort((x, y) => y.views - x.views).slice(0, 3);
  if (top.length) blocks.push({ type: 'kv', title: '訪問の多かった日', rows: top.map((d, i) => ({ label: `${i + 1} 位・${md(d.date)}`, value: `${count(d.views)} 回` })) });
  blocks.push({ type: 'kv', title: 'これまでの合計', rows: [{ label: '累計の訪問', value: `${count(site.view_count ?? 0)} 回` }] });
  return { screen: 'hp.analytics', title: 'アクセス', sub: site.name, blocks };
}

export const analyticsModule: Module = { screens: { 'hp.analytics': anySite('hp.analytics', 'アクセス', analyticsScreen) } };
