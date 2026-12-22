/*
  HP：サイトの、くわしい設定（Web の「これまでの編集画面」の設定と同じ仕事）。2026-12-22
  ・見られる人をしぼる（閲覧パスワード：settings_json.sitePassword）… 保存すると、公開し直さなくても、すぐに効く（proxy.ts の sitePasswordGate）
  ・問い合わせ・予約の知らせを、LINE・ほかのサービスへも送る（lineNotifyToken・webhookUrl）… すぐに効く。試しに送れる（/api/sites/[id]/notify-test）
  ・いちばん下の帯（フッター：globalFooter）・Microsoft Clarity（clarityId）・見た目の追加の指定（customCss）… 公開し直すと入る
  見られる人をしぼる・外へ送るものは、管理者だけ
*/
import { LINE_TARGET, lineChannelOf } from '@/lib/contact-channels';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { AppFail, doPath, fieldError, oneLine, shortTime, toScreen, vBool, vItems, vText, type Block, type Field, type Screen } from '../wire';
import { loadSite, sObj, sText, type SiteRow } from './common';

const HEX = /^#[0-9a-fA-F]{6}$/;
const FOOT_BG = '#111827', FOOT_INK = '#E5E7EB';
const REPUBLISH = '公開中のサイトへ反映するには、公開し直してください。';
type Log = { id: string; name?: string | null; webhook_status?: string; webhook_at?: string; webhook_code?: string };

async function moreScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const st = site.settings_json ?? {};
  const write = canWrite(e.ctx), admin = isAdmin(e.ctx);
  const q = { site: site.id };
  const blocks: Block[] = [];

  const pw = sText(st, 'sitePassword');
  blocks.push({
    type: 'form', id: 'lock', title: '見られる人をしぼる',
    help: '開店の前に取引先だけへ見せるときなどに。パスワードを知っている人だけが、サイトを開けます。保存すると、すぐに効きます。',
    fields: [
      { key: 'locked', label: '見るのに、パスワードを求める', type: 'toggle', value: !!pw, readonly: !admin },
      { key: 'sitePassword', label: 'サイトを見るためのパスワード', type: 'text', value: pw, max: 100, readonly: !admin, show_if: { key: 'locked', in: ['true'] },
        help: 'お知らせする相手に伝えるパスワードです（アカウントのパスワードとは別のものにしてください）。変えると、前のパスワードでは開けなくなります。' },
    ],
    ...(admin ? { submit: { label: '保存する', method: 'PUT' as const, path: doPath('more.lock', q) } } : {}),
  });

  // ── 知らせ ──
  const line = lineChannelOf(st.lineNotifyToken);
  blocks.push({
    type: 'form', id: 'line', title: '問い合わせの知らせを、LINE でも受け取る',
    help: 'お店の LINE 公式アカウントから、あなた（またはグループ）へ送ります。LINE Developers で作った「長期のチャネルアクセストークン」と「あなたのユーザーID」を入れてください。',
    fields: [
      { key: 'lineToken', label: 'チャネルアクセストークン（長期）', type: 'secret', set: !!line, readonly: !admin },
      { key: 'lineTarget', label: '送り先の ID', type: 'text', value: line?.to ?? '', max: 40, placeholder: 'U から始まる 33 文字', readonly: !admin, help: '自分に送るときは、LINE Developers の「チャネル基本設定」のいちばん下にある「あなたのユーザーID」。先に、お店の公式アカウントを友だちに追加しておいてください。' },
    ],
    ...(admin ? { submit: { label: '保存する', method: 'PUT' as const, path: doPath('more.line', q) } } : {}),
  });
  if (line && admin) {
    blocks.push({ type: 'buttons', items: [
      { label: 'LINE に試しに送る', method: 'POST', path: doPath('more.test', { ...q, channel: 'line' }) },
      { label: 'LINE への知らせを止める', style: 'danger', method: 'DELETE', path: doPath('more.line.off', q), confirm: { title: 'LINE への知らせを止めますか？', text: '入れたトークンと ID を消します。メールとアプリの知らせは、そのまま届きます。', ok: '止める' } },
    ] });
  }
  const hook = sText(st, 'webhookUrl');
  blocks.push({
    type: 'form', id: 'webhook', title: 'ほかのサービスへも送る（Webhook）',
    help: '問い合わせ・予約が届くたびに、その内容を、この URL へ送ります。Zapier・Make・Slack への自動の書き込みや、表への記録に使えます。',
    fields: [{ key: 'webhookUrl', label: '送り先の URL', type: 'text', input: 'url', value: hook, max: 500, placeholder: 'https://hooks.zapier.com/…', readonly: !admin, help: 'https:// から始まる URL。空にして保存すると、止まります。お客さまのお名前・メールアドレス・内容が送られます。' }],
    ...(admin ? { submit: { label: '保存する', method: 'PUT' as const, path: doPath('more.webhook', q) } } : {}),
  });
  if (hook) {
    if (admin) blocks.push({ type: 'buttons', items: [{ label: '試しに送る', method: 'POST', path: doPath('more.test', { ...q, channel: 'webhook' }) }] });
    const r = await e.api('GET', `/api/sites/${site.id}/webhook-logs`);
    const logs = (r.ok && Array.isArray(r.data?.logs) ? r.data.logs : []) as Log[];
    if (logs.length) {
      blocks.push({ type: 'list', id: 'webhook-logs', title: '送った記録（新しい 20 件まで）', items: logs.map((l) => ({
        id: l.id, title: oneLine(l.name, 30) || '（名前なし）', sub: l.webhook_at ? shortTime(l.webhook_at) : undefined,
        badge: l.webhook_status === 'success' ? { text: '届いた', tone: 'soft' as const } : { text: l.webhook_code && l.webhook_code !== 'error' ? `断られた（${l.webhook_code}）` : 'つながらない', tone: 'line' as const },
      })) });
    }
  }

  // ── いちばん下の帯 ──
  const f = sObj(st, 'globalFooter');
  const links = (Array.isArray(f.links) ? f.links : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  const ro = !write;
  const year = new Date(e.now.getTime() + 9 * 3600_000).getUTCFullYear();
  const foot: Field[] = [
    { key: 'enabled', label: 'サイトのいちばん下に、帯を出す', type: 'toggle', value: f.enabled === true, readonly: ro },
    { key: 'logo', label: '店名・会社名', type: 'text', value: sText(f, 'logo') || site.name, max: 60, readonly: ro },
    { key: 'tagline', label: '住所・電話番号など', type: 'textarea', value: sText(f, 'tagline'), max: 200, readonly: ro },
    { key: 'links', label: 'リンク', type: 'repeat', max: 12, add_label: 'リンクを足す', item_label: 'label', readonly: ro,
      value: links.map((l, i) => ({ id: `l${i}`, label: sText(l, 'label'), href: sText(l, 'href') })),
      fields: [{ key: 'label', label: '文字', type: 'text', required: true, max: 30, placeholder: 'プライバシーポリシー' }, { key: 'href', label: '行き先', type: 'text', required: true, max: 500, placeholder: 'https://… か #contact' }],
      help: 'プライバシーポリシーのリンクを置くと、Cookie の確かめの帯にも、そのリンクが出ます。' },
    { key: 'copyright', label: '著作権の表示', type: 'text', value: sText(f, 'copyright') || `© ${year} ${site.name}`, max: 100, readonly: ro },
    { key: 'bgColor', label: '帯の色', type: 'color', value: HEX.test(sText(f, 'bgColor')) ? sText(f, 'bgColor') : FOOT_BG, readonly: ro },
    { key: 'textColor', label: '文字の色', type: 'color', value: HEX.test(sText(f, 'textColor')) ? sText(f, 'textColor') : FOOT_INK, readonly: ro },
  ];
  blocks.push({
    type: 'form', id: 'footer', title: 'いちばん下の帯（フッター）',
    fields: foot.map((x) => (x.key === 'enabled' ? x : { ...x, show_if: { key: 'enabled', in: ['true'] } })),
    ...(write ? { submit: { label: '保存する', method: 'PUT' as const, path: doPath('more.footer', q) } } : {}),
  });

  // ── 計測・見た目 ──
  blocks.push({
    type: 'form', id: 'extra', title: '計測と、見た目の追加の指定',
    fields: [
      { key: 'clarityId', label: 'Microsoft Clarity のプロジェクト ID（任意）', type: 'text', value: sText(st, 'clarityId'), max: 40, placeholder: 'abc123xyz', readonly: ro, help: 'どこが押されたか・どう読まれたかの録画を、Microsoft の無料のサービスで見られます。' },
      { key: 'customCss', label: '見た目の追加の指定（CSS・くわしい人向け）', type: 'textarea', value: sText(st, 'customCss'), max: 20000, readonly: ro, help: 'ふつうは空のままで大丈夫です。色や余白は「ページとデザイン」で変えられます。' },
    ],
    ...(write ? { submit: { label: '保存する', method: 'PUT' as const, path: doPath('more.extra', q) } } : {}),
  });
  if (!admin) blocks.push({ type: 'note', tone: 'info', text: '見られる人をしぼる・LINE とほかのサービスへの知らせは、会社の管理者だけが変えられます。' });
  return { screen: 'hp.site.more', title: 'くわしい設定', sub: site.name, blocks };
}

/* ── 操作 ── */
function need1(ok: boolean, text: string) { if (!ok) throw new AppFail(403, text); }
async function savePatch(e: OpEnv, site: SiteRow, version: string | null, patch: Record<string, unknown>) {
  const r = await e.api('PUT', `/api/sites/${site.id}`, { settings_json_patch: patch, ...(version ? { expected_version: version } : {}) });
  if (r.status === 409) throw new AppFail(409, 'ほかの画面か端末で、このサイトが更新されています。画面を読み込み直してから、もう一度お試しください（この変更は保存していません）。', { code: 'version_conflict' });
  need(r, '保存できませんでした。もう一度お試しください。');
}
const ADMIN_ONLY = 'この設定は、会社の管理者だけが変えられます。';

const ops: Module['ops'] = {
  'more.lock': {
    method: 'PUT',
    async run(e) {
      need1(isAdmin(e.ctx), ADMIN_ONLY);
      const { site, version } = await loadSite(e);
      const on = vBool(e.values, 'locked') === true;
      const pw = (vText(e.values, 'sitePassword') ?? '').trim();
      if (on && pw.length < 4) throw fieldError('sitePassword', '4 文字以上で入れてください。');
      if (on && pw.length > 100) throw fieldError('sitePassword', '100 文字までです。');
      await savePatch(e, site, version, { sitePassword: on ? pw : '' });
      return { message: on ? '保存しました。これから開く人には、パスワードを聞きます。' : '保存しました。だれでも見られます。' };
    },
  },
  'more.line': {
    method: 'PUT',
    async run(e) {
      need1(isAdmin(e.ctx), ADMIN_ONLY);
      const { site, version } = await loadSite(e);
      const now = lineChannelOf((site.settings_json ?? {}).lineNotifyToken);
      const token = (vText(e.values, 'lineToken') ?? '').replace(/\s+/g, '') || now?.token || '';
      const to = (vText(e.values, 'lineTarget') ?? now?.to ?? '').trim();
      if (token.length < 20 || token.length > 500) throw fieldError('lineToken', 'LINE Developers で発行した、長期のトークンを貼り付けてください。');
      if (!LINE_TARGET.test(to)) throw fieldError('lineTarget', 'U（人）・C（グループ）・R（トークルーム）から始まる 33 文字の ID を入れてください（@ から始まる LINE ID ではありません）。');
      await savePatch(e, site, version, { lineNotifyToken: `${token}\n${to}` });
      return { message: '保存しました。「LINE に試しに送る」で、届くかを確かめてください。' };
    },
  },
  'more.line.off': {
    method: 'DELETE',
    async run(e) {
      need1(isAdmin(e.ctx), ADMIN_ONLY);
      const { site, version } = await loadSite(e);
      await savePatch(e, site, version, { lineNotifyToken: '' });
      return { message: 'LINE への知らせを止めました。' };
    },
  },
  'more.webhook': {
    method: 'PUT',
    async run(e) {
      need1(isAdmin(e.ctx), ADMIN_ONLY);
      const { site, version } = await loadSite(e);
      const url = (vText(e.values, 'webhookUrl') ?? '').trim();
      if (url) {
        let ok = false;
        try { const u = new URL(url); ok = u.protocol === 'https:' && u.hostname.includes('.') && !u.username; } catch { /* 下で断る */ }
        if (!ok || url.length > 500) throw fieldError('webhookUrl', 'https:// から始まる URL を入れてください。');
      }
      await savePatch(e, site, version, { webhookUrl: url });
      return { message: url ? '保存しました。「試しに送る」で、届くかを確かめてください。' : '止めました。' };
    },
  },
  'more.test': {
    method: 'POST',
    async run(e) {
      need1(isAdmin(e.ctx), ADMIN_ONLY);
      const channel = e.params.channel === 'line' ? 'line' : 'webhook';
      const { site } = await loadSite(e);
      const r = await e.api('POST', `/api/sites/${site.id}/notify-test`, { channel });
      if (!r.ok) throw failFrom(r, '送れませんでした。時間をおいて、もう一度お試しください。');
      return { message: channel === 'line' ? '送りました。LINE を見てください。' : '送りました。送り先が受け取りました。' };
    },
  },
  'more.footer': {
    method: 'PUT',
    async run(e) {
      need1(canWrite(e.ctx), 'この会社では、閲覧だけができます。');
      const { site, version } = await loadSite(e);
      const now = sObj(site.settings_json, 'globalFooter');
      const enabled = vBool(e.values, 'enabled') === true;
      const text = (key: string, max: number) => { const v = (vText(e.values, key) ?? sText(now, key)).trim(); if (v.length > max) throw fieldError(key, `${max} 字までです。`); return v; };
      const color = (key: string, fallback: string) => { const v = vText(e.values, key) || sText(now, key) || fallback; if (!HEX.test(v)) throw fieldError(key, '色を選び直してください。'); return v; };
      const rows = vItems(e.values, 'links');
      const links = rows ? rows.map((r) => ({ label: String(r.label ?? '').trim(), href: String(r.href ?? '').trim() })).filter((l) => l.label || l.href) : (Array.isArray(now.links) ? now.links : []);
      if (rows) {
        if (links.length > 12) throw fieldError('links', '12 個までです。');
        for (const l of links as Array<{ label: string; href: string }>) {
          if (!l.label || l.label.length > 30) throw fieldError('links', 'リンクの文字を、30 字までで入れてください。');
          if (!/^(https?:\/\/[^\s]+|#[\w-]+|\/[^\s]*|tel:[\d+-]+|mailto:[^\s@]+@[^\s@]+)$/.test(l.href)) throw fieldError('links', `「${l.label}」の行き先は、https:// から始まる URL か、#contact のような形で入れてください。`);
        }
      }
      await savePatch(e, site, version, { globalFooter: { ...now, enabled, logo: text('logo', 60), tagline: text('tagline', 200), links, copyright: text('copyright', 100), bgColor: color('bgColor', FOOT_BG), textColor: color('textColor', FOOT_INK), sns: Array.isArray(now.sns) ? now.sns : [] } });
      return { message: site.published ? `保存しました。${REPUBLISH}` : '保存しました。' };
    },
  },
  'more.extra': {
    method: 'PUT',
    async run(e) {
      need1(canWrite(e.ctx), 'この会社では、閲覧だけができます。');
      const { site, version } = await loadSite(e);
      const clarity = (vText(e.values, 'clarityId') ?? '').trim();
      if (clarity && !/^[a-z0-9]{6,20}$/i.test(clarity)) throw fieldError('clarityId', 'Clarity の画面に出ている、英数字の ID を入れてください。');
      const css = vText(e.values, 'customCss') ?? sText(site.settings_json, 'customCss');
      if (css.length > 20000) throw fieldError('customCss', '20,000 字までです。');
      await savePatch(e, site, version, { clarityId: clarity, customCss: css });
      return { message: site.published ? `保存しました。${REPUBLISH}` : '保存しました。' };
    },
  },
};

export const siteMoreModule: Module = { screens: { 'hp.site.more': moreScreen }, ops };
/** ホームの一覧に出す行 */
export const MORE_ROW = { id: 'more', title: 'くわしい設定', sub: '閲覧パスワード・LINE への知らせ・いちばん下の帯・計測', screen: 'hp.site.more' };
export const moreLink = (site: string) => toScreen('hp.site.more', { site });
