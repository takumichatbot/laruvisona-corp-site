/*
  HP：アクセス（Web の /laruHP/analytics と同じ数字）。2026-12-17
  訪問数（7・30・90 日）・問い合わせ・転換率・予約・訪問数の推移・集客の流れ・アクセスの多い日。
  数字は、今ある API（/api/sites/analytics・/api/contacts）から作る。
*/
import { need, type Env, type Module } from '../registry';
import { count, toScreen, type Block, type Screen } from '../wire';
import { siteSummary } from './common';

type Day = { date: string; views: number };
const PERIODS = ['7', '30', '90'] as const;
type Period = typeof PERIODS[number];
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
  const period: Period = (PERIODS as readonly string[]).includes(e.params.period) ? e.params.period as Period : '7';
  const n = Number(period);
  // 前の期間と比べるために、2 倍の日数を読む（API の上限は 90 日。90 日は比べない）
  const span = period === '90' ? 90 : n * 2;
  const [a, c] = await Promise.all([
    e.api('GET', `/api/sites/analytics?days=${span}`),
    e.api('GET', `/api/contacts?siteId=${encodeURIComponent(site.id)}&limit=1000`),
  ]);
  const all = (Array.isArray(need(a, 'アクセスの数字を読み込めませんでした。').data?.[site.id]) ? a.data.data[site.id] : []) as Day[];
  const days = all.slice(-n);
  const before = period === '90' ? [] : all.slice(0, Math.max(0, all.length - n));
  const total = days.reduce((s, d) => s + (Number(d.views) || 0), 0);
  const prev = before.reduce((s, d) => s + (Number(d.views) || 0), 0);
  const change = before.length === n && prev > 0 ? Math.round(((total - prev) / prev) * 100) : null;
  const contacts = (c.ok && Array.isArray(c.data?.contacts) ? c.data.contacts : []) as Array<{ type: string | null; created_at: string | null }>;
  const since = e.now.getTime() - n * 86_400_000;
  const inPeriod = contacts.filter((x) => x.created_at && new Date(x.created_at).getTime() >= since);
  const bookings = inPeriod.filter((x) => x.type === 'booking').length;
  const cvr = total > 0 ? ((inPeriod.length / total) * 100).toFixed(1) : '0.0';
  const blocks: Block[] = [];
  if (!site.published) {
    blocks.push({ type: 'note', tone: 'warn', text: 'このサイトは、まだ公開していません。公開すると、訪問の数を数えはじめます。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
  }
  blocks.push({ type: 'tabs', key: 'period', label: '期間', value: period, options: PERIODS.map((p) => ({ value: p, label: `${p}日間` })) });
  blocks.push({ type: 'stats', items: [
    { label: `訪問（${period}日）`, value: count(total), ...(change !== null ? { hint: `前の${period}日より ${change > 0 ? '+' : ''}${change}%` } : {}) },
    { label: '問い合わせ', value: count(inPeriod.length), hint: `累計 ${count(contacts.length)} 件` },
    { label: '問い合わせた割合', value: `${cvr}%`, hint: `訪問 ${count(total)} 回のうち` },
    { label: '予約', value: count(bookings), hint: `問い合わせ ${count(inPeriod.length)} 件のうち` },
  ] });
  if (days.length && total > 0) {
    const b = bucket(days.map((d) => ({ date: d.date, views: Number(d.views) || 0 })), period);
    blocks.push({ type: 'chart', title: period === '90' ? '週ごとの訪問' : '日ごとの訪問', kind: period === '7' ? 'bar' : 'line', unit: '回', labels: b.labels, series: [{ label: '訪問', values: b.values }] });
  }
  if (total === 0) blocks.push({ type: 'note', tone: 'info', text: `この ${period} 日の訪問は、まだありません。` });
  blocks.push({ type: 'kv', title: '訪問から予約まで', rows: [
    { label: 'サイト訪問', value: `${count(total)} 回` },
    { label: '問い合わせ', value: `${count(inPeriod.length)} 件（訪問の ${cvr}%）` },
    { label: '予約', value: `${count(bookings)} 件（問い合わせの ${inPeriod.length > 0 ? Math.round((bookings / inPeriod.length) * 100) : 0}%）` },
  ] });
  const top = [...days].filter((d) => (Number(d.views) || 0) > 0).sort((x, y) => (Number(y.views) || 0) - (Number(x.views) || 0)).slice(0, 3);
  if (top.length) {
    blocks.push({ type: 'kv', title: '訪問の多かった日', rows: top.map((d, i) => ({ label: `${i + 1} 位・${md(d.date)}`, value: `${count(Number(d.views) || 0)} 回` })) });
  }
  blocks.push({ type: 'kv', title: 'これまでの合計', rows: [{ label: '累計の訪問', value: `${count(site.view_count ?? 0)} 回` }] });
  return { screen: 'hp.analytics', title: 'アクセス', sub: site.name, blocks };
}

export const analyticsModule: Module = { screens: { 'hp.analytics': analyticsScreen } };
