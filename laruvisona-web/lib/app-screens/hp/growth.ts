/*
  HP：集客と分析の道具（Web の /laruHP/popups・/laruHP/translate・/laruHP/heatmap・/laruHP/calendar・/laruHP/larubot-logs と同じ仕事）。2026-12-17
  ・ポップアップ：一覧（有効／無効）・作成と編集（トリガー・文面・色・表示回数）・有効化と無効化・削除。保存先はサイトの設定（popups）
  ・多言語翻訳：英語・中国語・韓国語。AI翻訳を実行／再翻訳・翻訳サンプル・言語別の URL
  ・ヒートマップ：クリック（アプリが点を描く）・スクロール到達率。ページ・種類・デバイスの切り替え
  ・記事の予定（2026-12-28 まで「カレンダー」。LARUbot の「活動・カレンダー」と紛らわしいため）：記事の公開日・予約日を月の表で。未予約の下書きに、公開日を設定（その日の 9 時に出す）
  ・会話ログ：サイトに置いた LARUbot の会話（新しい 50 件）・AI分析（FAQ・課題抽出）・リードスコア分析
  読み書きは、今ある API をそのまま使う。言葉は、専門の言葉（トリガー・CTA・ビューポートなど）を使わずに書く（2026-12-23）
*/
import { popupButtonUrl } from '@/lib/popup-contract';
import { contrast } from '@/lib/readable';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  count, doPath, fieldError, invalid, isUuid, longDate, notFound, oneLine, shortTime, tokyoYmd, toScreen, vBool, vNum, vText,
  type Action, type Block, type Field, type Row, type Screen,
} from '../wire';
import type { NumbersReply } from '@/app/api/sites/[id]/numbers/route';
import { loadSite, planHas, planOf, publicUrl, siteIdOf, siteSummary, sObj } from './common';
import { docOf } from './editor';
import { linkFields, linkValue } from './link-field';

/* ── ポップアップ ── */
type Popup = {
  id: string; title: string; body: string; buttonText: string; buttonUrl: string; trigger: 'exit' | 'scroll' | 'timer'; triggerValue: number;
  bgColor: string; textColor: string; enabled: boolean; createdAt: string; maxShows?: number; hideForDays?: number;
};
const TRIGGERS: Array<{ value: Popup['trigger']; label: string; help: string }> = [
  { value: 'timer', label: '開いてから、少したったとき', help: 'ページを開いて、決めた秒数がたつと出ます。' },
  { value: 'scroll', label: '読み進めたとき', help: 'ページの、決めた所まで読み進めると出ます。' },
  { value: 'exit', label: 'ページを離れようとしたとき（パソコンだけ）', help: 'マウスが画面の上の外へ動くと出ます。スマホでは出ません。' },
];
/** 新しく作るときの初めの値。文は入れない（見本の文のまま、していない催しを知らせてしまわないように） */
const POPUP_DEFAULT = { title: '', body: '', buttonText: 'お問い合わせ', buttonUrl: '#contact', trigger: 'timer' as const, triggerValue: 10, bgColor: '#0c1a3a', textColor: '#ffffff', maxShows: 0, hideForDays: 7 };
const POPUP_ID = /^[A-Za-z0-9_-]{1,80}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const popupsIn = (settings: Record<string, unknown> | null | undefined): Popup[] =>
  (Array.isArray(settings?.popups) ? settings!.popups as unknown[] : []).filter((p): p is Popup => !!p && typeof p === 'object' && typeof (p as Popup).id === 'string');
const triggerText = (p: Popup) => (p.trigger === 'timer' ? `開いてから ${p.triggerValue} 秒で出す` : p.trigger === 'scroll' ? `ページの ${p.triggerValue}% まで読んだら出す` : 'ページを離れようとしたら出す（パソコンだけ）');

async function popupsScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const popups = popupsIn(site.settings_json);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  blocks.push({
    type: 'list', id: 'popups', title: `ポップアップ（${popups.length}）`,
    items: popups.map((p) => ({
      id: p.id, title: p.title || '（タイトルなし）', sub: triggerText(p),
      badge: p.enabled ? { text: '出しています', tone: 'soft' as const } : { text: '止めています', tone: 'line' as const },
      open: toScreen('hp.popup', { site: site.id, id: p.id }),
      ...(write ? { actions: [
        { label: p.enabled ? '止める' : '出す', method: 'POST' as const, path: doPath('popups.enable', { site: site.id, id: p.id, to: p.enabled ? 'off' : 'on' }) },
        { label: '削除', style: 'danger' as const, method: 'DELETE' as const, path: doPath('popups.delete', { site: site.id, id: p.id }),
          confirm: { title: 'このポップアップを削除しますか？', text: `「${oneLine(p.title, 40)}」を削除します。元に戻せません。`, ok: '削除する' } },
      ] } : {}),
    })),
    empty: 'まだポップアップがありません。サイトを見ている人に、キャンペーンや相談会のお知らせを出せます。',
    ...(write && popups.length < 20 ? { add: { label: 'ポップアップを作る', open: toScreen('hp.popup', { site: site.id, id: 'new' }) } } : {}),
  });
  // 公開のページは、いまの設定を読んで出す（app/api/popup）。公開し直すのを待たない
  blocks.push(site.published
    ? { type: 'note', tone: 'info', text: '「出す」にすると、公開中のサイトにすぐ出ます。公開し直す必要はありません。同じ人には、1 回の訪問で 1 つだけ出ます。' }
    : { type: 'note', tone: 'info', text: 'このサイトは、まだ非公開です。公開すると、ポップアップも出るようになります。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
  return { screen: 'hp.popups', title: 'ポップアップ', sub: site.name, blocks };
}

async function popupScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const creating = e.params.id === 'new';
  const p = creating ? null : popupsIn(site.settings_json).find((x) => x.id === e.params.id) ?? null;
  if (!creating && !p) throw notFound('このポップアップは、見つかりませんでした。');
  const write = canWrite(e.ctx);
  const v = p ?? { ...POPUP_DEFAULT };
  const fields: Field[] = [
    { key: 'title', label: '見出し', type: 'text', value: v.title, required: true, max: 120, placeholder: '例：年末のご相談会', readonly: !write },
    { key: 'body', label: '文章', type: 'textarea', value: v.body, max: 500, placeholder: '例：12月28日まで、住まいのご相談会をしています。お気軽にどうぞ。', readonly: !write },
    { key: 'buttonText', label: 'ボタンの文字', type: 'text', value: v.buttonText, max: 60, readonly: !write },
    ...linkFields(site, docOf(site).pages, null, 'buttonUrl', v.buttonUrl, !write),
    { key: 'trigger', label: 'いつ出すか', type: 'radio', value: v.trigger, required: true, options: TRIGGERS, readonly: !write },
    { key: 'timerValue', label: '開いてから何秒後に出すか', type: 'number', value: v.trigger === 'timer' ? v.triggerValue : 10, min: 1, max: 120, step: 1, unit: '秒', show_if: { key: 'trigger', in: ['timer'] }, readonly: !write },
    { key: 'scrollValue', label: 'ページのどこまで読んだら出すか', type: 'number', value: v.trigger === 'scroll' ? v.triggerValue : 50, min: 1, max: 100, step: 1, unit: '%', show_if: { key: 'trigger', in: ['scroll'] }, readonly: !write },
    { key: 'hideForDays', label: '一度出したあと、同じ人に出さない日数', type: 'number', value: v.hideForDays ?? 0, min: 0, max: 365, step: 1, unit: '日', readonly: !write },
    { key: 'maxShows', label: '同じ人に出す回数（0 は、何度でも）', type: 'number', value: v.maxShows ?? 0, min: 0, max: 1000, step: 1, unit: '回', readonly: !write, fine: true },
    { key: 'bgColor', label: '地の色', type: 'color', value: COLOR.test(v.bgColor) ? v.bgColor : POPUP_DEFAULT.bgColor, readonly: !write, fine: true },
    { key: 'textColor', label: '文字の色', type: 'color', value: COLOR.test(v.textColor) ? v.textColor : POPUP_DEFAULT.textColor, readonly: !write, fine: true },
    ...(creating ? [{ key: 'enabled', label: site.published ? '作ったら、すぐサイトに出す' : 'サイトを公開したら出す', type: 'toggle' as const, value: true }] : []),
  ];
  const blocks: Block[] = [{
    type: 'form', id: 'popup', fields,
    ...(write ? { submit: creating
      ? { label: 'ポップアップを作る', method: 'POST' as const, path: doPath('popups.save', { site: site.id, id: 'new' }) }
      : { label: '保存する', method: 'POST' as const, path: doPath('popups.save', { site: site.id, id: p!.id }) } } : {}),
  }];
  if (p && write) {
    blocks.push({ type: 'buttons', items: [
      { label: p.enabled ? '止める' : '出す', method: 'POST', path: doPath('popups.enable', { site: site.id, id: p.id, to: p.enabled ? 'off' : 'on' }) },
      { label: '削除', style: 'danger', method: 'DELETE', path: doPath('popups.delete', { site: site.id, id: p.id }), then: 'back',
        confirm: { title: 'このポップアップを削除しますか？', text: `「${oneLine(p.title, 40)}」を削除します。元に戻せません。`, ok: '削除する' } },
    ] });
  }
  return { screen: 'hp.popup', title: creating ? 'ポップアップを作る' : 'ポップアップを直す', sub: p ? (p.enabled ? '出しています' : '止めています') : site.name, blocks };
}

/** before：直すときの、いまの内容（行き先を「いまのまま」にしたとき） */
function popupBody(e: OpEnv, before: Popup | null): Omit<Popup, 'id' | 'createdAt' | 'enabled'> {
  const title = (vText(e.values, 'title') ?? '').trim();
  if (!title) throw fieldError('title', '見出しを入れてください。');
  if (title.length > 120) throw fieldError('title', '120 字までです。');
  const body = (vText(e.values, 'body') ?? '').trim().replace(/[\r\n]+/g, ' ');
  if (body.length > 500) throw fieldError('body', '500 字までです。');
  const buttonText = (vText(e.values, 'buttonText') ?? '').trim();
  if (buttonText.length > 60) throw fieldError('buttonText', '60 字までです。');
  const buttonUrl = (linkValue(e.values, 'buttonUrl') ?? before?.buttonUrl ?? '').trim();
  if (buttonUrl && popupButtonUrl(buttonUrl) === '#' && buttonUrl !== '#') throw fieldError('buttonUrl', 'https:// から始まる URL を入れてください。');
  const trigger = vText(e.values, 'trigger') as Popup['trigger'] | undefined;
  if (!trigger || !TRIGGERS.some((t) => t.value === trigger)) throw fieldError('trigger', 'いつ出すかを選んでください。');
  let triggerValue = 0;
  if (trigger === 'scroll') {
    const n = vNum(e.values, 'scrollValue');
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 100) throw fieldError('scrollValue', '1〜100 の整数で入れてください。');
    triggerValue = n;
  } else if (trigger === 'timer') {
    const n = vNum(e.values, 'timerValue');
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 120) throw fieldError('timerValue', '1〜120 の整数で入れてください。');
    triggerValue = n;
  }
  const maxShows = vNum(e.values, 'maxShows') ?? 0;
  if (!Number.isInteger(maxShows) || maxShows < 0 || maxShows > 1000) throw fieldError('maxShows', '0〜1000 の整数で入れてください。');
  const hideForDays = vNum(e.values, 'hideForDays') ?? 0;
  if (!Number.isInteger(hideForDays) || hideForDays < 0 || hideForDays > 365) throw fieldError('hideForDays', '0〜365 の整数で入れてください。');
  const bgColor = vText(e.values, 'bgColor') ?? POPUP_DEFAULT.bgColor;
  if (!COLOR.test(bgColor)) throw fieldError('bgColor', '色を確かめてください。');
  const textColor = vText(e.values, 'textColor') ?? POPUP_DEFAULT.textColor;
  if (!COLOR.test(textColor)) throw fieldError('textColor', '色を確かめてください。');
  return { title, body, buttonText, buttonUrl, trigger, triggerValue, bgColor, textColor, maxShows, hideForDays };
}
/** サイトの設定の popups を、変えて保存する（今ある値を読んでから。ほかの設定には触れない） */
async function changePopups(e: OpEnv, change: (list: Popup[]) => Popup[]): Promise<void> {
  const { site } = await loadSite(e);
  const next = change(popupsIn(site.settings_json));
  need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: { popups: next } }), '接続できませんでした。入力内容を保ったまま、もう一度お試しください。');
}

/* ── 多言語翻訳 ── */
const LOCALES = [
  { code: 'en', label: '英語', desc: 'English' },
  { code: 'zh', label: '中国語', desc: '中文（简体）' },
  { code: 'ko', label: '韓国語', desc: '한국어' },
];
type Sample = Array<{ src: string; dst: string }>;

async function translateScreen(e: Env, o: { locale?: string; sample?: Sample; count?: number } = {}): Promise<Screen> {
  const { site } = await loadSite(e);
  const plan = await planOf(e);
  const write = canWrite(e.ctx);
  const allowed = planHas(plan, 'translate');
  const done = sObj(site.settings_json, 'translations');
  const url = publicUrl(site);
  // 訳したあとに増えた文（読めなければ、前に訳し残した数だけを出す）
  const more = Object.keys(done).length ? await e.api('GET', `/api/ai/translate?siteId=${site.id}`) : null;
  const leftOf = (code: string, rest: number) => Math.max(rest, Number((more?.ok ? more.data?.left : null)?.[code]) || 0);
  const blocks: Block[] = [];
  blocks.push({ type: 'note', tone: 'info', title: 'サイトを、ほかの言葉でも読めるようにします', text: 'サイトの文章を、AI が英語・中国語・韓国語に訳します。問い合わせのフォーム・予約・ショップの画面も、その言葉になります。外国語のスマートフォンやパソコンで開いた人には、その言葉のページへのボタンが出ます。文章・商品・予約のメニューを変えたら、もう一度押すと、増えた分だけを訳します。' });
  if (!allowed) blocks.push({ type: 'note', tone: 'info', text: '多言語翻訳は、HP + Bot + SEOプラン以上で使えます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  if (o.locale && o.sample?.length) {
    const label = LOCALES.find((l) => l.code === o.locale)?.label ?? o.locale;
    blocks.push({ type: 'kv', title: `訳した文の例（${label}${o.count ? `・全部で ${count(o.count)}件` : ''}）`, rows: o.sample.slice(0, 6).map((x) => ({ label: oneLine(x.src, 40), value: oneLine(x.dst, 200) })) });
  }
  const items: Row[] = LOCALES.map((l) => {
    const info = done[l.code] && typeof done[l.code] === 'object' ? done[l.code] as { translatedAt?: string; textCount?: number; rest?: number } : null;
    const rest = info ? leftOf(l.code, Number(info.rest) || 0) : 0;
    const run: Action | undefined = write && allowed ? {
      label: rest ? '続きを訳す' : info ? '訳し直す' : 'AI で訳す', method: 'POST', path: doPath('translate.run', { site: site.id, locale: l.code }),
      confirm: { title: `${l.label}に訳しますか？`, text: '1 分ほどかかることがあります。終わるまで、この画面のままお待ちください。', ok: rest ? '続きを訳す' : info ? '訳し直す' : 'AI で訳す' },
      ai: true,
    } : undefined;
    return {
      id: l.code, title: l.label,
      sub: [l.desc, info?.translatedAt ? `最後に訳した日：${longDate(info.translatedAt)}` : null].filter(Boolean).join('・'),
      ...(info ? { badge: { text: `訳した文 ${count(info.textCount ?? 0)}件`, tone: 'soft' as const } } : {}),
      // 行を押すと、確かめてから翻訳を始める
      ...(run ? { press: run, meta: rest ? `残り ${count(rest)}件` : info ? '訳し直す' : '訳す' } : {}),
    };
  });
  if (allowed && LOCALES.some((l) => done[l.code] && leftOf(l.code, 0) > 0)) blocks.push({ type: 'note', tone: 'warn', title: 'まだ訳していない文があります', text: '訳したあとに増えた文章・商品・予約のメニューは、日本語のまま出ます。下の言葉を押すと、増えた分だけを訳します。' });
  blocks.push({ type: 'list', id: 'locales', items });
  if (url) {
    const ready = LOCALES.filter((l) => done[l.code]);
    blocks.push({ type: 'text', title: '訳したページの URL', text: ready.length ? '言葉ごとの URL です。SNS・名刺・お店の案内に使えます。' : '訳すと、言葉ごとの URL がここに出ます。' });
    for (const l of ready) blocks.push({ type: 'copy', label: l.label, text: `${url}${url.includes('?') ? '&' : '?'}lang=${l.code}`, share: true });
  }
  return { screen: 'hp.translate', title: '多言語翻訳', sub: site.name, blocks };
}

/* ── ヒートマップ ── */
async function heatmapScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const type = e.params.type === 'scroll' ? 'scroll' : 'click';
  const device = e.params.device === 'mobile' || e.params.device === 'desktop' ? e.params.device : 'all';
  // この 30 日に開かれたページから選ぶ（読めないときは、トップだけ）
  const seen = await e.api('GET', `/api/sites/${site.id}/numbers?days=30`).catch(() => null);
  const found = ((seen?.ok ? (seen.data as NumbersReply | null)?.pages : null) ?? []).slice(0, 6), pages = [...(found.some((p) => p.path === '/') ? [] : [{ path: '/', name: 'トップ', views: 0 }]), ...found];
  const path = pages.find((p) => p.path === e.params.path)?.path ?? '/';
  const r = await e.api('GET', `/api/heatmap?siteId=${site.id}&path=${encodeURIComponent(path)}&type=${type}&device=${device}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, 'データの取得に失敗しました');
  const blocks: Block[] = [
    ...(pages.length > 1 ? [{ type: 'tabs' as const, key: 'path', label: 'ページ', value: path, options: pages.map((p) => ({ value: p.path, label: p.name.length > 12 ? `${p.name.slice(0, 11)}…` : p.name })) }] : []),
    { type: 'tabs', key: 'type', label: '種類', value: type, options: [{ value: 'click', label: '押された所' }, { value: 'scroll', label: '読まれた所' }] },
    { type: 'tabs', key: 'device', label: '見た端末', value: device, options: [{ value: 'all', label: '全部' }, { value: 'mobile', label: 'スマホ' }, { value: 'desktop', label: 'PC' }] },
  ];
  const empty: Block = { type: 'note', tone: 'info', title: 'まだ記録がありません', text: '公開中のサイトを見た人がいると、自動で記録されます。' };
  if (type === 'click') {
    const points = (Array.isArray(d.points) ? d.points as Array<{ x: number; y: number }> : []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
    if (!points.length) blocks.push(empty);
    else {
      blocks.push({ type: 'stats', items: [{ label: '押された回数', value: count(points.length), hint: 'この 30 日' }] });
      blocks.push({ type: 'heat', title: 'よく押された所', points: points.slice(0, 3000).map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10] as [number, number]),
        caption: '赤い所ほど、多く押されています。予約や問い合わせのボタンを置く場所の参考にしてください。画面の中の、だいたいの位置です。' });
    }
  } else {
    // スクロール：その深さまで読んだ訪問の割合（lib/analytics-contract.ts の aggregateScrollSessions の形）
    const total = Number(d.total ?? 0);
    const rows = (Array.isArray(d.histogram) ? d.histogram as Array<{ depth: number; count: number; pct: number }> : []).filter((x) => Number.isFinite(x?.depth) && Number.isFinite(x?.pct));
    if (!rows.length || !total) blocks.push(empty);
    else {
      blocks.push({ type: 'stats', items: [{ label: '開かれた回数', value: count(total), hint: 'この 30 日' }] });
      blocks.push({ type: 'chart', title: 'ページのどこまで読まれたか', kind: 'bar', unit: '%', labels: rows.map((x) => (x.depth === 0 ? '最初' : x.depth === 100 ? '最後' : `${x.depth}%`)), series: [{ label: '読んだ人の割合', values: rows.map((x) => x.pct) }] });
      const half = rows.find((x) => x.depth === 50)?.pct ?? 0;
      blocks.push({ type: 'note', tone: half < 30 ? 'warn' : half < 60 ? 'info' : 'ok',
        text: half < 30 ? `ページの半分まで読んだ人は ${half}% で、少なめです。最初の画面の写真や見出しを見直すと、先まで読まれやすくなります。`
          : half < 60 ? `ページの半分まで読んだ人は ${half}% です。最初の画面にも、予約や問い合わせのボタンを置いておくと、先まで読まない人にも伝わります。`
          : `ページの半分まで読んだ人は ${half}% です。よく読まれています。` });
    }
  }
  return { screen: 'hp.heatmap', title: 'ヒートマップ', sub: site.name, blocks };
}

/* ── カレンダー（記事の公開日・予約日） ── */
type Post = { id: string; site_id: string; title: string; category: string | null; published: boolean | null; published_at: string | null; scheduled_at: string | null };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** その記事がカレンダーに載る日（予約は、日本の日付。公開済みは、公開日の日付の部分） */
const dayOf = (p: Post): string | null => (p.published ? (typeof p.published_at === 'string' && DAY.test(p.published_at.slice(0, 10)) ? p.published_at.slice(0, 10) : null) : p.scheduled_at ? tokyoYmd(new Date(p.scheduled_at)) : null);

async function calendarPosts(e: Env, site: string): Promise<Post[]> {
  const r = await e.api('GET', `/api/sites/${site}/posts?all=true`);
  if (r.status === 403 || r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '記事を読み込めませんでした');
  return Array.isArray(d.posts) ? d.posts as Post[] : [];
}
async function calendarScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const posts = await calendarPosts(e, site.id);
  const admin = isAdmin(e.ctx);
  const today = tokyoYmd(e.now);
  const month = MONTH.test(e.params.month ?? '') ? e.params.month : today.slice(0, 7);
  const day = DAY.test(e.params.date ?? '') ? e.params.date : null;
  const byDay = new Map<string, Post[]>();
  for (const p of posts) { const d = dayOf(p); if (d) byDay.set(d, [...(byDay.get(d) ?? []), p]); }
  const blocks: Block[] = [];
  blocks.push({
    type: 'calendar', month, today, ...(day ? { value: day } : {}), open: toScreen('hp.calendar', { site: site.id }),
    days: Array.from(byDay.entries()).filter(([d]) => d.startsWith(month)).map(([date, list]) => ({ date, count: list.length, ...(list.every((p) => !p.published) ? { state: 'planned', label: '予約' } : {}) })),
  });
  const row = (p: Post): Row => ({
    id: p.id, title: p.title || '（タイトルなし）',
    sub: [p.category || null, p.published ? '公開済み' : p.scheduled_at ? `${shortTime(p.scheduled_at)} に公開` : '下書き'].filter(Boolean).join('・'),
    badge: p.published ? { text: '公開済み', tone: 'soft' as const } : p.scheduled_at ? { text: '予約', tone: 'solid' as const } : { text: '下書き', tone: 'line' as const },
    open: toScreen('hp.post', { site: site.id, id: p.id }),
    ...(admin && !p.published ? { actions: [
      { label: p.scheduled_at ? '公開する日を変える' : '公開する日を決める', method: 'POST' as const, path: doPath('calendar.schedule', { site: site.id, id: p.id }),
        input: [{ key: 'date', label: '公開する日', type: 'date' as const, required: true, value: p.scheduled_at ? tokyoYmd(new Date(p.scheduled_at)) : today, min: today, help: 'その日の 9 時に、自動で公開します。' }] },
      ...(p.scheduled_at ? [{ label: '予約をやめる', method: 'POST' as const, path: doPath('calendar.schedule', { site: site.id, id: p.id, clear: '1' }) }] : []),
    ] } : {}),
  });
  if (day) {
    const list = byDay.get(day) ?? [];
    blocks.push({ type: 'list', id: 'day', title: `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`, items: list.map(row), empty: 'この日の記事は、ありません。' });
  }
  const drafts = posts.filter((p) => !p.published && !p.scheduled_at);
  blocks.push({ type: 'list', id: 'drafts', title: `公開する日を決めていない下書き（${drafts.length}）`, items: drafts.map(row),
    empty: '下書きは、ありません。',
    ...(canWrite(e.ctx) ? { add: { label: '記事を書く', open: toScreen('hp.post', { site: site.id, id: 'new' }) } } : {}) });
  if (drafts.length && admin) blocks.push({ type: 'note', tone: 'info', text: '行の「…」から、公開する日を決められます。決めた記事は、その日の 9 時に自動で公開します。' });
  if (!admin) blocks.push({ type: 'note', tone: 'info', text: '公開日の予約は、会社の管理者だけができます。' });
  return { screen: 'hp.calendar', title: '記事の予定', sub: site.name, blocks };
}

/* ── 会話ログ ── */
type Msg = { role: 'user' | 'assistant'; content: string };
type Conversation = { id: string; session_id: string | null; messages: Msg[] | null; summary: string | null; created_at: string; updated_at: string };
type Analysis = { faqs?: Array<{ question: string; frequency: number; suggestedAnswer: string }>; painPoints?: Array<{ topic: string; count: number; description: string }>; popularTopics?: Array<{ topic: string; count: number }>; summary?: string; conversationCount?: number };
type Lead = { conversationId: string; score: number; intent: string; reasons?: string[]; suggestedAction?: string };

async function conversationsOf(e: Env, site: string): Promise<Conversation[]> {
  const r = await e.api('GET', `/api/larubot/conversations?siteId=${site}`);
  if (r.status === 403 || r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '会話履歴を読み込めませんでした');
  return Array.isArray(d.conversations) ? d.conversations as Conversation[] : [];
}
const msgs = (c: Conversation) => (Array.isArray(c.messages) ? c.messages.filter((m) => m && typeof m.content === 'string') : []);
const firstUser = (c: Conversation) => msgs(c).find((m) => m.role === 'user')?.content ?? '';

async function chatlogsScreen(e: Env, o: { analysis?: Analysis | null; analysisNote?: string; leads?: Lead[]; leadsNote?: string } = {}): Promise<Screen> {
  const site = await siteSummary(e);
  const list = await conversationsOf(e, site.id);
  const write = canWrite(e.ctx);
  const turns = list.map((c) => msgs(c).filter((m) => m.role === 'user').length);
  const users = turns.reduce((a, b) => a + b, 0);
  const blocks: Block[] = [];
  blocks.push({ type: 'stats', items: [
    { label: '会話', value: `${count(list.length)}件`, hint: list.length >= 50 ? '新しい 50 件' : undefined },
    { label: '質問の数（平均）', value: `${list.length ? Math.round((users / list.length) * 10) / 10 : 0}回` },
    { label: 'お客さまの発言', value: `${count(users)}件` },
  ] });
  if (write && list.length) {
    blocks.push({ type: 'buttons', items: [
      { label: 'よくある質問と困りごとを、AI でまとめる', method: 'POST', path: doPath('chatlogs.analyze', { site: site.id }), ai: true },
      { label: '見込みの高い会話を、AI で探す', method: 'POST', path: doPath('chatlogs.leads', { site: site.id }), ai: true },
    ] });
  }
  if (o.analysisNote) blocks.push({ type: 'note', tone: 'warn', text: o.analysisNote });
  if (o.analysis) {
    const a = o.analysis;
    if (a.summary) blocks.push({ type: 'text', title: `AI のまとめ${a.conversationCount ? `（${count(a.conversationCount)}件の会話）` : ''}`, text: a.summary });
    if (a.faqs?.length) blocks.push({ type: 'kv', title: 'よくある質問', rows: a.faqs.slice(0, 10).map((f) => ({ label: `${oneLine(f.question, 60)}（${f.frequency}回）`, value: oneLine(f.suggestedAnswer, 300) })) });
    if (a.painPoints?.length) blocks.push({ type: 'kv', title: 'お客さまの困りごと', rows: a.painPoints.slice(0, 10).map((x) => ({ label: `${oneLine(x.topic, 40)}（${x.count}件）`, value: oneLine(x.description, 300) })) });
    if (a.popularTopics?.length) blocks.push({ type: 'kv', title: 'よく出る話題', rows: a.popularTopics.slice(0, 10).map((x) => ({ label: oneLine(x.topic, 40), value: `${x.count}件` })) });
  }
  if (o.leadsNote) blocks.push({ type: 'note', tone: 'info', text: o.leadsNote });
  if (o.leads?.length) {
    blocks.push({ type: 'list', id: 'leads', title: '見込みの高い順', items: o.leads.slice(0, 20).map((l) => {
      const c = list.find((x) => x.id === l.conversationId);
      return {
        id: `lead-${l.conversationId}`, title: oneLine(c ? firstUser(c) : '会話', 50) || '会話',
        sub: [oneLine((l.reasons ?? []).join('、'), 80) || null, l.suggestedAction ? `次にすること：${oneLine(l.suggestedAction, 60)}` : null].filter(Boolean).join('・') || undefined,
        badge: { text: `見込み ${{ hot: '高い', warm: 'ふつう' }[String(l.intent)] ?? '低い'}・${l.score}点`, tone: l.intent === 'hot' ? 'solid' as const : l.intent === 'warm' ? 'soft' as const : 'line' as const },
        ...(c ? { open: toScreen('hp.chatlog', { site: site.id, id: c.id }) } : {}),
      };
    }) });
  }
  blocks.push({
    type: 'list', id: 'conversations', title: '会話',
    items: list.map((c, i) => ({
      id: c.id, title: oneLine(firstUser(c), 50) || '（メッセージなし）',
      sub: `質問 ${turns[i]} 回・${shortTime(c.updated_at)}`,
      open: toScreen('hp.chatlog', { site: site.id, id: c.id }),
    })),
    empty: 'まだ会話がありません。サイトにチャットの窓（LARUbot）を出すと、会話がここに残ります。',
  });
  return { screen: 'hp.chatlogs', title: '会話ログ', sub: site.name, blocks };
}
async function chatlogScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  if (!isUuid(e.params.id)) throw notFound('この会話は、見つかりませんでした。');
  const c = (await conversationsOf(e, site.id)).find((x) => x.id === e.params.id);
  if (!c) throw notFound('この会話は、見つかりませんでした。');
  const blocks: Block[] = [];
  if (c.summary) blocks.push({ type: 'text', title: '要約', text: c.summary });
  const m = msgs(c);
  blocks.push(m.length
    ? { type: 'talk', messages: m.slice(0, 200).map((x) => ({ who: x.role === 'user' ? 'them' as const : 'ai' as const, text: x.content.slice(0, 4000) })) }
    : { type: 'note', tone: 'info', text: '（メッセージなし）' });
  return { screen: 'hp.chatlog', title: '会話', sub: `${shortTime(c.created_at)} から`, blocks };
}

/* ── 操作 ── */
const ops: Module['ops'] = {
  'popups.save': {
    method: 'POST',
    async run(e) {
      const id = e.params.id;
      const near = (p: { bgColor: string; textColor: string }) => ((contrast(p.bgColor, p.textColor) ?? 21) < 4.5 ? '地の色と文字の色が近いので、読みにくくないかを確かめてください。' : '');
      if (id === 'new') {
        const body = popupBody(e, null);
        const enabled = vBool(e.values, 'enabled') !== false;
        await changePopups(e, (list) => {
          if (list.length >= 20) throw invalid('ポップアップは 20 個までです。');
          return [...list, { ...body, id: `${e.now.getTime()}${Math.floor(Math.random() * 900 + 100)}`, enabled, createdAt: e.now.toISOString() }];
        });
        return { message: `作りました。${near(body)}`, back: true };
      }
      if (!POPUP_ID.test(id ?? '')) throw notFound('このポップアップは、見つかりませんでした。');
      let note = '';
      await changePopups(e, (list) => {
        const cur = list.find((p) => p.id === id);
        if (!cur) throw notFound('このポップアップは、見つかりませんでした。');
        const body = popupBody(e, cur);
        note = near(body);
        return list.map((p) => (p.id === id ? { ...p, ...body } : p));
      });
      return { message: `保存しました。${note}` };
    },
  },
  'popups.enable': {
    method: 'POST',
    async run(e) {
      const id = e.params.id;
      if (!POPUP_ID.test(id ?? '') || (e.params.to !== 'on' && e.params.to !== 'off')) throw invalid('ポップアップを確かめてください。');
      const enabled = e.params.to === 'on';
      await changePopups(e, (list) => {
        if (!list.some((p) => p.id === id)) throw notFound('このポップアップは、見つかりませんでした。');
        return list.map((p) => (p.id === id ? { ...p, enabled } : p));
      });
      return { message: enabled ? 'サイトに出します。' : '止めました。' };
    },
  },
  'popups.delete': {
    method: 'DELETE',
    async run(e) {
      const id = e.params.id;
      if (!POPUP_ID.test(id ?? '')) throw notFound('このポップアップは、見つかりませんでした。');
      await changePopups(e, (list) => {
        if (!list.some((p) => p.id === id)) throw notFound('このポップアップは、見つかりませんでした。');
        return list.filter((p) => p.id !== id);
      });
      return { message: '削除しました。' };
    },
  },
  'translate.run': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const locale = LOCALES.find((l) => l.code === e.params.locale);
      if (!locale) throw invalid('言語を確かめてください。');
      const r = await e.api('POST', '/api/ai/translate', { siteId: site, targetLocale: locale.code });
      if (!r.ok) throw failFrom(r, '訳せませんでした。時間をおいて、もう一度お試しください。');
      const sample = Array.isArray(r.data?.sample) ? (r.data.sample as Sample).filter((x) => x && typeof x.src === 'string' && typeof x.dst === 'string') : [];
      const n = Number(r.data?.textCount) || 0;
      const rest = Number(r.data?.rest) || 0;     // 時間に間に合わなかった分（次に押すと、続きを訳す）
      return { message: rest ? `${locale.label}に ${count(n)}件を訳しました。残りの ${count(rest)}件は、もう一度押すと続きを訳します。` : `${locale.label}に訳しました（${count(n)}件）。`,
        screen: await translateScreen(e, { locale: locale.code, sample, count: n }) };
    },
  },
  'calendar.schedule': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      if (!isUuid(e.params.id)) throw notFound('この記事は、見つかりませんでした。');
      const p = (await calendarPosts(e, site)).find((x) => x.id === e.params.id);
      if (!p) throw notFound('この記事は、見つかりませんでした（消されたか、別のサイトのものです）。');
      if (p.published) throw invalid('この記事は、もう公開されています。');
      if (e.params.clear === '1') {
        need(await e.api('PATCH', `/api/posts/${p.id}`, { scheduled_at: null }), '予約を保存できませんでした');
        return { message: '予約をやめました（下書きに戻りました）。' };
      }
      const day = vText(e.values, 'date') ?? '';
      if (!DAY.test(day) || Number.isNaN(Date.parse(day))) throw fieldError('date', '公開する日を確かめてください。');
      if (day < tokyoYmd(e.now)) throw fieldError('date', 'きょうより前の日は、選べません。');
      // 日付だけだと UTC の 0 時になり、日本時間では前日の朝になる。その日の 9 時に出す（Web の画面と同じ）
      const at = new Date(`${day}T09:00:00+09:00`).toISOString();
      need(await e.api('PATCH', `/api/posts/${p.id}`, { scheduled_at: at }), '予約を保存できませんでした');
      return { message: `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日の 9 時に公開します。` };
    },
  },
  'chatlogs.analyze': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const r = await e.api('POST', '/api/ai/chat-analysis', { siteId: site });
      if (!r.ok) throw failFrom(r, 'まとめられませんでした。時間をおいて、もう一度お試しください。');
      const a = r.data?.analysis && typeof r.data.analysis === 'object' ? r.data.analysis as Analysis : null;
      return { screen: await chatlogsScreen(e, a ? { analysis: a } : { analysisNote: typeof r.data?.message === 'string' ? r.data.message : 'まとめられませんでした。会話の数が、まだ少ないかもしれません。' }) };
    },
  },
  'chatlogs.leads': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const r = await e.api('POST', '/api/ai/lead-score', { siteId: site });
      if (!r.ok) throw failFrom(r, '探せませんでした。時間をおいて、もう一度お試しください。');
      const leads = (Array.isArray(r.data?.scores) ? r.data.scores as Lead[] : []).filter((l) => l && typeof l.conversationId === 'string' && Number.isFinite(l.score)).sort((a, b) => b.score - a.score);
      return { screen: await chatlogsScreen(e, leads.length ? { leads } : { leadsNote: typeof r.data?.message === 'string' ? r.data.message : '調べられる会話が、まだありません。' }) };
    },
  },
};

export const growthModule: Module = {
  screens: {
    'hp.popups': popupsScreen, 'hp.popup': popupScreen, 'hp.translate': (e) => translateScreen(e), 'hp.heatmap': heatmapScreen,
    'hp.calendar': calendarScreen, 'hp.chatlogs': (e) => chatlogsScreen(e), 'hp.chatlog': chatlogScreen,
  },
  ops,
};
