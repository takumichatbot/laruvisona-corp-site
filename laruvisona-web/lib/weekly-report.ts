/*
  毎週のメール（週次レポート）の文面。2026-12-28 に、訪問だけの形から作り直した
  数え方は、画面の「アクセス」と同じ（lib/site-numbers.ts）。きのうまでの 7 日と、その前の 7 日を並べる。
  サイトが 2 つ以上ある会社には、公開中のサイトごとの数も出す（エージェンシーが、どのお客さまのサイトが動いているか分かるように）
*/
import { escapeEmailHtml } from './scheduled-email';
import type { Sums } from './site-numbers';

export type WeeklyReport = {
  app: string; userName: string; days: string[]; now: Sums; before: Sums;
  /** 公開中のサイトごと（訪問の多い順） */
  bySite: Array<{ id: string; name: string; now: Sums }>;
  /** まだ読んでいない問い合わせ・まだ公開していないサイトの数 */
  unread: number; hidden: number;
};
const ROWS = 10;
const num = (n: number) => n.toLocaleString('ja-JP');
const md = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
const taps = (s: Sums) => s.tel + s.line + s.map;

export function weeklyReport(i: WeeklyReport): { subject: string; html: string } {
  const e = escapeEmailHtml, shop = i.now.orders + i.before.orders > 0;
  const cell = (label: string, now: number, before: number, unit: string) => `<td width="50%" style="padding:14px;background:#f5f8fc;border:4px solid #fff;border-radius:12px"><span style="font-size:12px;color:#5a697d">${label}</span><br><strong style="font-size:24px">${num(now)}</strong><span style="font-size:12px;color:#5a697d"> ${unit}</span><br><span style="font-size:11px;color:#5a697d">前の週 ${num(before)}</span></td>`;
  const th = (t: string, left = false) => `<th align="${left ? 'left' : 'right'}" style="padding:8px 4px;font-weight:600;color:#5a697d;white-space:nowrap">${t}</th>`;
  const td = (t: string, left = false) => `<td align="${left ? 'left' : 'right'}" style="padding:8px 4px;border-top:1px solid #e3e8ef">${t}</td>`;
  const p = (t: string) => `<p style="font-size:14px;line-height:1.7;margin:18px 0 0">${t}</p>`;
  const sites = i.bySite.length > 1
    ? `<table style="width:100%;border-collapse:collapse;margin:18px 0 0;font-size:13px"><tr>${th('サイト', true)}${th('訪問')}${th('問い合わせ')}${th('予約')}</tr>${i.bySite.slice(0, ROWS).map((s) => `<tr>${td(e(s.name), true)}${td(num(s.now.views))}${td(num(s.now.contacts))}${td(num(s.now.bookings))}</tr>`).join('')}</table>${i.bySite.length > ROWS ? `<p style="font-size:12px;color:#5a697d;margin:8px 0 0">ほか ${i.bySite.length - ROWS} サイト</p>` : ''}` : '';
  return {
    subject: `【LARU HP】今週のサイトレポート（訪問${num(i.now.views)}回・問い合わせ${num(i.now.contacts)}件・予約${num(i.now.bookings)}件）`,
    html: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f5f7fa;font-family:Arial,'Hiragino Sans','Yu Gothic',sans-serif;color:#172033">
<div style="max-width:560px;margin:32px auto;padding:0 16px">
<div style="background:#071426;color:#fff;padding:30px 32px;border-radius:16px 16px 0 0"><div style="font-weight:800">LARU HP</div><h1 style="font-size:22px;margin:16px 0 4px">${e(i.userName)}さん、今週のサイトレポート</h1><p style="margin:0;color:#b8c6da">${md(i.days[0])}〜${md(i.days[i.days.length - 1])}の数字です</p></div>
<div style="background:#fff;padding:24px 28px 28px;border-radius:0 0 16px 16px;border:1px solid #e3e8ef;border-top:0">
<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:0">
<tr>${cell('訪問', i.now.views, i.before.views, '回')}${cell('問い合わせ', i.now.contacts, i.before.contacts, '件')}</tr>
<tr>${cell('予約', i.now.bookings, i.before.bookings, '件')}${cell('電話・LINE・地図が押された', taps(i.now), taps(i.before), '回')}</tr>${shop ? `
<tr>${cell('注文', i.now.orders, i.before.orders, '件')}<td></td></tr>` : ''}
</table>
${sites}
${i.unread > 0 ? p(`まだ読んでいない問い合わせが ${num(i.unread)} 件あります。<a href="${i.app}/laruHP/contacts" style="color:#0758a6">問い合わせを開く</a>`) : ''}
${i.hidden > 0 ? p(`まだ公開していないサイトが ${i.hidden} つあります。`) : ''}
<a href="${i.app}/laruHP/analytics${i.bySite.length === 1 ? `?siteId=${i.bySite[0].id}` : ''}" style="display:block;text-align:center;background:#0b62bd;color:#fff;text-decoration:none;font-weight:700;padding:15px;border-radius:10px;margin:24px 0 0">くわしい数字を見る</a>
<p style="margin:20px 0 0;font-size:12px;color:#5a697d">週次レポートはLARU HPの設定から停止できます。</p>
</div></div></body></html>`,
  };
}
