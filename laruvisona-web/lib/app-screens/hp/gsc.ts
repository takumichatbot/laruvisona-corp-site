/* HP の画面の記述：Google Search Console（検索での表示回数・クリック・よく使われた言葉）。2026-12-17

  Web の設定の画面の「Google Search Console 連携」と同じ仕事（/api/search-console/data・settings をそのまま使う）。
  連携（Google のログイン）は、アプリの中のブラウザで行う。アプリの中のブラウザには HP のセッションが無いので、
  アプリの API が、その人だけに使える短い札（1 回だけ・10 分。lib/hp-account/browser-ticket.ts）を付けた URL を開く。
  終わると jp.laruvisona.laru://browser/return でアプリへ戻り、この画面を読み直す。
  連携は人ごと（profiles）。会社の閲覧のみの人も、自分の Google をつないで見られる（Web と同じ）。
  持ち主の確認コードの欄（2026-12-23）：標準の URL のサイトには DNS もファイルも置けず、つなぐ前の「所有権の確認」ができなかったため（lib/google-verification.ts）。
*/
import { makeTicket } from '@/lib/hp-account/browser-ticket';
import { appOrigin } from '@/lib/public-site-url';
import { verificationCode } from '@/lib/google-verification';
import { canWrite, failFrom, need, type Env, type Module, type OpEnv } from '../registry';
import { AppFail, count, doPath, fieldError, oneLine, toScreen, vText, type Block, type Screen } from '../wire';
import { loadSite, publicUrl } from './common';

type Gsc = {
  connected?: boolean; revoked?: boolean; siteUrl?: string | null; availableSites?: string[]; propertyUnavailable?: boolean;
  summary?: { clicks: number; impressions: number; ctr: number; position: number };
  dates?: Array<{ date: string; clicks: number; impressions: number }>;
  topQueries?: Array<{ query: string; clicks: number; impressions: number; position: number }>;
};
const host = (u: string) => u.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/\/$/, '');

const TITLE = 'Google 検索での見つかり方';
/** 持ち主の確認：サイトの URL と、Google が出す確認コードを入れる欄。サイトを選んでいないとき・閲覧だけのときは出さない */
async function ownerBlocks(e: Env): Promise<Block[]> {
  if (!e.params.site || !canWrite(e.ctx)) return [];
  const { site } = await loadSite(e);
  const url = publicUrl(site);
  const code = verificationCode(site.settings_json?.googleSiteVerification) || '';
  return [
    ...(url ? [{ type: 'copy' as const, title: 'Search Console に入れるもの', label: 'サイトの URL', text: url }] : []),
    { type: 'form', id: 'verify', fields: [{ key: 'code', label: '「HTML タグ」の確認コード', type: 'textarea', value: code, max: 400, placeholder: '<meta name="google-site-verification" content="…" />',
      help: 'Search Console が出すタグを、そのまま貼り付けて保存します。サイトに、すぐ入ります（公開し直す必要はありません）。' }],
      submit: { label: '保存する', method: 'PATCH', path: doPath('gsc.verify', { site: site.id }) } },
    ...(site.published ? [] : [{ type: 'note' as const, tone: 'warn' as const, text: 'このサイトは、まだ公開していません。公開してから、Search Console の「確認」を押してください。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } }]),
  ];
}

async function gscScreen(e: Env): Promise<Screen> {
  const r = await e.api('GET', '/api/search-console/data');
  const blocks: Block[] = [];
  if (!r.ok) {
    blocks.push({ type: 'note', tone: 'warn', text: 'いまの状態を読み込めませんでした。時間をおいて、もう一度開いてください。' });
    return { screen: 'hp.gsc', title: TITLE, blocks };
  }
  const d = (r.data ?? {}) as Gsc;
  if (!d.connected) {
    if (d.revoked) blocks.push({ type: 'note', tone: 'warn', text: 'Google とのつながりが切れていました。もう一度つないでください。' });
    const own = await ownerBlocks(e);
    const coded = own.some((b) => b.type === 'form' && b.fields.some((f) => f.key === 'code' && f.type === 'textarea' && !!f.value));
    blocks.push({ type: 'text', text: 'Google の無料の道具「Search Console」とつなぐと、検索に出た回数や、よく検索された言葉をここで見られます。' });
    blocks.push({ type: 'steps', items: [
      { title: 'Search Console に、サイトの URL を入れる', text: 'Google のアカウントで開き、右側の「URL プレフィックス」に、下の URL を入れて「続行」を押します。', done: false,
        action: { label: 'Search Console を開く', open: { url: 'https://search.google.com/search-console' } } },
      { title: '確認コードを、下の欄に貼り付けて保存する', text: '「所有権の確認」の画面で「HTML タグ」を開き、出てきたタグをコピーします。', done: coded },
      { title: 'Search Console に戻って「確認」を押す', done: false },
      { title: 'この画面で、Google とつなぐ', text: '検索の数字を読むだけの許可です（サイトの中身は変えません）。', done: false,
        action: { label: 'Google とつなぐ', style: 'primary', method: 'POST', path: doPath('gsc.connect') } },
    ] });
    blocks.push(...own);
    return { screen: 'hp.gsc', title: TITLE, blocks };
  }
  const sites = Array.isArray(d.availableSites) ? d.availableSites.filter((s) => typeof s === 'string') : [];
  if (d.propertyUnavailable) blocks.push({ type: 'note', tone: 'warn', text: '選んでいたサイトを、この Google アカウントでは見られなくなっています。もう一度選んでください。' });
  if (!sites.length) blocks.push({ type: 'note', tone: 'info', text: 'この Google アカウントの Search Console に、まだサイトがありません。下の URL と確認コードを使って、サイトを足してから、もう一度開いてください。', action: { label: 'Search Console を開く', open: { url: 'https://search.google.com/search-console' } } }, ...await ownerBlocks(e));
  else {
    blocks.push({
      type: 'form', id: 'property', title: '見るサイト',
      fields: [{ key: 'siteUrl', label: 'サイト', type: 'select', required: true, value: d.siteUrl && sites.includes(d.siteUrl) ? d.siteUrl : null,
        options: sites.map((s) => ({ value: s, label: host(s) })) }],
      submit: { label: 'このサイトの数字を見る', method: 'PUT', path: doPath('gsc.site') },
    });
  }
  if (d.siteUrl && d.summary) {
    const s = d.summary;
    blocks.push({ type: 'stats', title: 'この 28 日', items: [
      { label: '検索に出た回数', value: count(s.impressions) }, { label: '押された回数', value: count(s.clicks) },
      { label: '押された割合', value: `${s.ctr}%` }, { label: '平均の順位', value: s.position ? `${s.position} 位` : '—' },
    ] });
    const dates = (d.dates ?? []).slice(-28);
    if (dates.length > 1) {
      blocks.push({ type: 'chart', kind: 'line', title: '日ごと', labels: dates.map((x) => { const [, m, dd] = x.date.split('-'); return `${Number(m)}/${Number(dd)}`; }),
        series: [{ label: '押された回数', values: dates.map((x) => x.clicks) }, { label: '検索に出た回数', values: dates.map((x) => x.impressions) }] });
    }
    const q = d.topQueries ?? [];
    blocks.push({ type: 'list', id: 'queries', title: 'よく検索された言葉', empty: 'まだ数字がありません（サイトを足してから、数日かかります）。',
      items: q.map((x, i) => ({ id: `q${i}`, title: oneLine(x.query, 60), sub: `検索に出た ${count(x.impressions)} 回・押された ${count(x.clicks)} 回・平均 ${x.position} 位` })) });
  }
  blocks.push({ type: 'buttons', items: [{ label: 'Google とのつながりを切る', style: 'danger', method: 'DELETE', path: doPath('gsc.disconnect'), then: 'reload',
    confirm: { title: 'つながりを切りますか？', text: '検索の数字が、この画面に出なくなります。あとで、またつなげます。', ok: '切る' } }] });
  return { screen: 'hp.gsc', title: TITLE, sub: d.siteUrl ? host(d.siteUrl) : undefined, blocks };
}

const ops: Module['ops'] = {
  'gsc.connect': {
    method: 'POST',
    async run(e: OpEnv) {
      const ticket = makeTicket(e.ctx.user.id, 'gsc');
      if (!ticket) throw new AppFail(503, 'いまは、つなげません。時間をおいて、もう一度お試しください。');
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
      if (r.status === 409) throw new AppFail(409, 'Google とのつながりが切れています。もう一度つないでください。');
      if (!r.ok) throw failFrom(r, '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '保存しました。' };
    },
  },
  'gsc.verify': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const { site } = await loadSite(e);
      const code = verificationCode(vText(e.values, 'code'));
      if (code === null) throw fieldError('code', 'Search Console の「HTML タグ」に出ている文字を、そのまま貼り付けてください。');
      need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: { googleSiteVerification: code } }), '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: code ? '保存しました。Search Console に戻って「確認」を押してください。' : '確認コードを消しました。' };
    },
  },
  'gsc.disconnect': {
    method: 'DELETE',
    async run(e: OpEnv) {
      need(await e.api('DELETE', '/api/search-console/settings'), '切れませんでした。時間をおいて、もう一度お試しください。');
      return { message: 'Google とのつながりを切りました。' };
    },
  },
};

export const gscModule: Module = { screens: { 'hp.gsc': gscScreen }, ops };
