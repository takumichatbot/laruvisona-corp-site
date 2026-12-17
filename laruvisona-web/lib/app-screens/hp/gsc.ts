/* HP の画面の記述：Google Search Console（検索での表示回数・クリック・よく使われた言葉）。2026-12-17

  Web の設定の画面の「Google Search Console 連携」と同じ仕事（/api/search-console/data・settings をそのまま使う）。
  連携（Google のログイン）は、アプリの中のブラウザで行う。アプリの中のブラウザには HP のセッションが無いので、
  アプリの API が、その人だけに使える短い札（1 回だけ・10 分。lib/hp-account/browser-ticket.ts）を付けた URL を開く。
  終わると jp.laruvisona.laru://browser/return でアプリへ戻り、この画面を読み直す。
  連携は人ごと（profiles）。会社の閲覧のみの人も、自分の Google をつないで見られる（Web と同じ）。
*/
import { makeTicket } from '@/lib/hp-account/browser-ticket';
import { appOrigin } from '@/lib/public-site-url';
import { failFrom, need, type Env, type Module, type OpEnv } from '../registry';
import { AppFail, count, doPath, fieldError, oneLine, vText, type Block, type Screen } from '../wire';

type Gsc = {
  connected?: boolean; revoked?: boolean; siteUrl?: string | null; availableSites?: string[]; propertyUnavailable?: boolean;
  summary?: { clicks: number; impressions: number; ctr: number; position: number };
  dates?: Array<{ date: string; clicks: number; impressions: number }>;
  topQueries?: Array<{ query: string; clicks: number; impressions: number; position: number }>;
};
const host = (u: string) => u.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/$/, '');

async function gscScreen(e: Env): Promise<Screen> {
  const r = await e.api('GET', '/api/search-console/data');
  const blocks: Block[] = [];
  if (!r.ok) {
    blocks.push({ type: 'note', tone: 'warn', text: 'Search Console の状態を取得できませんでした。時間をおいて、もう一度開いてください。' });
    return { screen: 'hp.gsc', title: 'Google Search Console', blocks };
  }
  const d = (r.data ?? {}) as Gsc;
  if (!d.connected) {
    if (d.revoked) blocks.push({ type: 'note', tone: 'warn', text: 'Google との連携が切れていました。もう一度連携してください。' });
    blocks.push({ type: 'steps', items: [
      { title: 'Google Search Console に、サイトを追加する', text: 'Google のアカウントで Search Console を開き、公開したサイトの URL を追加して、所有権を確かめます。', done: false,
        action: { label: 'Search Console を開く', open: { url: 'https://search.google.com/search-console' } } },
      { title: 'この画面で Google と連携する', text: '検索での表示回数・クリック数を読むだけの許可です（サイトの中身は変えません）。', done: false,
        action: { label: 'Google と連携する', style: 'primary', method: 'POST', path: doPath('gsc.connect') } },
      { title: '使うサイト（プロパティ）を選ぶ', done: false },
    ] });
    return { screen: 'hp.gsc', title: 'Google Search Console', sub: '検索での表示回数・クリック・よく使われた言葉', blocks };
  }
  const sites = Array.isArray(d.availableSites) ? d.availableSites.filter((s) => typeof s === 'string') : [];
  if (d.propertyUnavailable) blocks.push({ type: 'note', tone: 'warn', text: '選んでいたサイトを、この Google アカウントで見られなくなっています。もう一度選んでください。' });
  if (!sites.length) blocks.push({ type: 'note', tone: 'info', text: 'この Google アカウントの Search Console に、まだサイトがありません。Search Console でサイトを追加してから、もう一度開いてください。' });
  else {
    blocks.push({
      type: 'form', id: 'property', title: '使うサイト（プロパティ）',
      fields: [{ key: 'siteUrl', label: 'サイト', type: 'select', required: true, value: d.siteUrl && sites.includes(d.siteUrl) ? d.siteUrl : null,
        options: sites.map((s) => ({ value: s, label: host(s) })) }],
      submit: { label: '保存', method: 'PUT', path: doPath('gsc.site') },
    });
  }
  if (d.siteUrl && d.summary) {
    const s = d.summary;
    blocks.push({ type: 'stats', title: '直近 28 日', items: [
      { label: 'クリック', value: count(s.clicks) }, { label: '表示回数', value: count(s.impressions) },
      { label: 'クリック率', value: `${s.ctr}%` }, { label: '平均掲載順位', value: s.position ? `${s.position} 位` : '—' },
    ] });
    const dates = (d.dates ?? []).slice(-28);
    if (dates.length > 1) {
      blocks.push({ type: 'chart', kind: 'line', title: '日ごと', labels: dates.map((x) => { const [, m, dd] = x.date.split('-'); return `${Number(m)}/${Number(dd)}`; }),
        series: [{ label: 'クリック', values: dates.map((x) => x.clicks) }, { label: '表示回数', values: dates.map((x) => x.impressions) }] });
    }
    const q = d.topQueries ?? [];
    blocks.push({ type: 'list', id: 'queries', title: 'よく検索された言葉', empty: 'まだ集計がありません（サイトを追加してから数日かかります）',
      items: q.map((x, i) => ({ id: `q${i}`, title: oneLine(x.query, 60), sub: `クリック ${count(x.clicks)}・表示 ${count(x.impressions)}・平均 ${x.position} 位` })) });
  }
  blocks.push({ type: 'buttons', items: [{ label: '連携を解除する', style: 'danger', method: 'DELETE', path: doPath('gsc.disconnect'), then: 'reload',
    confirm: { title: 'Google との連携を解除しますか？', text: 'Search Console の数字が、この画面に出なくなります。あとで連携し直せます。', ok: '解除する' } }] });
  return { screen: 'hp.gsc', title: 'Google Search Console', sub: d.siteUrl ? host(d.siteUrl) : '連携中', blocks };
}

const ops: Module['ops'] = {
  'gsc.connect': {
    method: 'POST',
    async run(e: OpEnv) {
      const ticket = makeTicket(e.ctx.user.id, 'gsc');
      if (!ticket) throw new AppFail(503, 'いまは連携を始められません。時間をおいて、もう一度お試しください。');
      // アプリの中のブラウザで開く（Google の同意の画面 → 戻りのページ → アプリへ戻る）
      return { open: { url: `${appOrigin()}/api/auth/google?ticket=${encodeURIComponent(ticket)}` } };
    },
  },
  'gsc.site': {
    method: 'PUT',
    async run(e: OpEnv) {
      const siteUrl = (vText(e.values, 'siteUrl') ?? '').trim();
      if (!siteUrl) throw fieldError('siteUrl', 'サイトを選んでください。');
      const r = await e.api('PATCH', '/api/search-console/settings', { siteUrl });
      if (r.status === 400) throw fieldError('siteUrl', 'この Google アカウントで見られるサイトを選んでください。');
      if (r.status === 409) throw new AppFail(409, 'Google との連携が切れています。もう一度連携してください。');
      if (!r.ok) throw failFrom(r, '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '保存しました。' };
    },
  },
  'gsc.disconnect': {
    method: 'DELETE',
    async run(e: OpEnv) {
      need(await e.api('DELETE', '/api/search-console/settings'), '解除できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '連携を解除しました。' };
    },
  },
};

export const gscModule: Module = { screens: { 'hp.gsc': gscScreen }, ops };
