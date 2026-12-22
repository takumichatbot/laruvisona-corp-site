/*
  HP：集客と分析の道具（Web の /laruHP/popups・/laruHP/translate・/laruHP/heatmap・/laruHP/calendar・/laruHP/larubot-logs と同じ仕事）。2026-12-17
  ・ポップアップ：一覧（有効／無効）・作成と編集（トリガー・文面・色・表示回数）・有効化と無効化・削除。保存先はサイトの設定（popups）
  ・多言語翻訳：英語・中国語・韓国語。AI翻訳を実行／再翻訳・翻訳サンプル・言語別の URL
  ・ヒートマップ：クリック（アプリが点を描く）・スクロール到達率。種類とデバイスの切り替え
  ・カレンダー：記事の公開日・予約日を月の表で。未予約の下書きに、公開日を設定（その日の 9 時に出す）
  ・会話ログ：サイトに置いた LARUbot の会話（新しい 50 件）・AI分析（FAQ・課題抽出）・リードスコア分析
  読み書きは、今ある API をそのまま使う。言葉は Web の画面と同じ。
*/
import { popupButtonUrl } from '@/lib/popup-contract';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  count, doPath, fieldError, invalid, isUuid, longDate, notFound, oneLine, shortTime, tokyoYmd, toScreen, vNum, vText,
  type Action, type Block, type Field, type Row, type Screen,
} from '../wire';
import { loadSite, planHas, planOf, publicUrl, siteIdOf, siteSummary, sObj } from './common';

/* ── ポップアップ ── */
type Popup = {
  id: string; title: string; body: string; buttonText: string; buttonUrl: string; trigger: 'exit' | 'scroll' | 'timer'; triggerValue: number;
  bgColor: string; textColor: string; enabled: boolean; createdAt: string; maxShows?: number; hideForDays?: number;
};
const TRIGGERS: Array<{ value: Popup['trigger']; label: string; help: string }> = [
  { value: 'exit', label: '離脱意図（マウスが画面外）', help: '離脱検知: マウスがウィンドウ上部に移動したとき表示します' },
  { value: 'scroll', label: 'スクロール到達', help: 'スクロール到達: 設定した割合ページをスクロールしたとき表示します' },
  { value: 'timer', label: '表示後の秒数', help: 'タイマー: ページを開いてから指定秒数後に表示します' },
];
/** Web の画面の初めの値と同じ */
const POPUP_DEFAULT = { title: '今なら無料相談実施中！', body: 'お気軽にご連絡ください。専門スタッフが丁寧にご対応します。', buttonText: '無料で相談する', buttonUrl: '#contact', trigger: 'timer' as const, triggerValue: 10, bgColor: '#0c1a3a', textColor: '#ffffff', maxShows: 0, hideForDays: 7 };
const POPUP_ID = /^[A-Za-z0-9_-]{1,80}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const popupsIn = (settings: Record<string, unknown> | null | undefined): Popup[] =>
  (Array.isArray(settings?.popups) ? settings!.popups as unknown[] : []).filter((p): p is Popup => !!p && typeof p === 'object' && typeof (p as Popup).id === 'string');
const triggerText = (p: Popup) => `${TRIGGERS.find((t) => t.value === p.trigger)?.label ?? p.trigger}${p.trigger === 'exit' ? '' : ` (${p.triggerValue}${p.trigger === 'timer' ? '秒' : '%'})`}`;

async function popupsScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const popups = popupsIn(site.settings_json);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  blocks.push({
    type: 'list', id: 'popups', title: `ポップアップ（${popups.length}）`,
    items: popups.map((p) => ({
      id: p.id, title: p.title || '（タイトルなし）', sub: triggerText(p),
      badge: p.enabled ? { text: '有効', tone: 'soft' as const } : { text: '無効', tone: 'line' as const },
      open: toScreen('hp.popup', { site: site.id, id: p.id }),
      ...(write ? { actions: [
        { label: p.enabled ? '無効化' : '有効化', method: 'POST' as const, path: doPath('popups.enable', { site: site.id, id: p.id, to: p.enabled ? 'off' : 'on' }) },
        { label: '削除', style: 'danger' as const, method: 'DELETE' as const, path: doPath('popups.delete', { site: site.id, id: p.id }),
          confirm: { title: 'このポップアップを削除しますか？', text: `「${oneLine(p.title, 40)}」を削除します。元に戻せません。`, ok: '削除する' } },
      ] } : {}),
    })),
    empty: 'まだポップアップがありません',
    ...(write && popups.length < 20 ? { add: { label: '新しいポップアップを作成', open: toScreen('hp.popup', { site: site.id, id: 'new' }) } } : {}),
  });
  blocks.push({ type: 'note', tone: 'info', title: '公開サイトへの反映', text: '有効にしたポップアップは、次にサイトを公開した時点から自動で表示されます。埋め込みコードの操作は必要ありません。',
    ...(isAdmin(e.ctx) ? { action: { label: '公開の画面へ', open: toScreen('hp.publish', { site: site.id }) } } : {}) });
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
    { key: 'title', label: 'タイトル', type: 'text', value: v.title, required: true, max: 120, placeholder: '今なら無料相談実施中！', readonly: !write },
    { key: 'body', label: '本文', type: 'textarea', value: v.body, max: 500, placeholder: '最大500文字。改行やHTMLタグは使用できません。', readonly: !write },
    { key: 'buttonText', label: 'ボタンテキスト', type: 'text', value: v.buttonText, max: 60, readonly: !write },
    { key: 'buttonUrl', label: 'リンク先', type: 'text', value: v.buttonUrl, max: 500, placeholder: '#contact', readonly: !write,
      help: 'ページ内リンク（#contact）、同じサイトのパス（/menu）、https の URL、メール（mailto:）、電話（tel:）を指定できます。' },
    { key: 'trigger', label: 'トリガー', type: 'radio', value: v.trigger, required: true, options: TRIGGERS.map((t) => ({ value: t.value, label: t.label, help: t.value === 'exit' ? `${t.help}（※ PC専用。モバイルは非対応）` : t.help })), readonly: !write },
    { key: 'scrollValue', label: 'スクロール率', type: 'number', value: v.trigger === 'scroll' ? v.triggerValue : 50, min: 1, max: 100, step: 1, unit: '%', show_if: { key: 'trigger', in: ['scroll'] }, readonly: !write },
    { key: 'timerValue', label: '表示まで', type: 'number', value: v.trigger === 'timer' ? v.triggerValue : 10, min: 1, max: 120, step: 1, unit: '秒', show_if: { key: 'trigger', in: ['timer'] }, readonly: !write },
    { key: 'maxShows', label: '最大表示回数（0=無制限）', type: 'number', value: v.maxShows ?? 0, min: 0, max: 1000, step: 1, unit: '回', readonly: !write },
    { key: 'hideForDays', label: '非表示期間（日）', type: 'number', value: v.hideForDays ?? 0, min: 0, max: 365, step: 1, unit: '日', readonly: !write, help: '閉じたあと、同じ人には、この日数だけ出しません。' },
    { key: 'bgColor', label: '背景色', type: 'color', value: COLOR.test(v.bgColor) ? v.bgColor : POPUP_DEFAULT.bgColor, readonly: !write },
    { key: 'textColor', label: 'テキスト色', type: 'color', value: COLOR.test(v.textColor) ? v.textColor : POPUP_DEFAULT.textColor, readonly: !write },
  ];
  const blocks: Block[] = [{
    type: 'form', id: 'popup', fields,
    ...(write ? { submit: creating
      ? { label: 'ポップアップを追加', method: 'POST' as const, path: doPath('popups.save', { site: site.id, id: 'new' }) }
      : { label: '保存する', method: 'POST' as const, path: doPath('popups.save', { site: site.id, id: p!.id }) } } : {}),
  }];
  if (p && write) {
    blocks.push({ type: 'buttons', items: [
      { label: p.enabled ? '無効化' : '有効化', method: 'POST', path: doPath('popups.enable', { site: site.id, id: p.id, to: p.enabled ? 'off' : 'on' }) },
      { label: '削除', style: 'danger', method: 'DELETE', path: doPath('popups.delete', { site: site.id, id: p.id }), then: 'back',
        confirm: { title: 'このポップアップを削除しますか？', text: `「${oneLine(p.title, 40)}」を削除します。元に戻せません。`, ok: '削除する' } },
    ] });
  }
  return { screen: 'hp.popup', title: creating ? '新しいポップアップを作成' : 'ポップアップの編集', sub: p ? (p.enabled ? '有効' : '無効') : 'Exit Intent / スクロール / タイマーで表示', blocks };
}

function popupBody(e: OpEnv): Omit<Popup, 'id' | 'createdAt' | 'enabled'> {
  const title = (vText(e.values, 'title') ?? '').trim();
  if (!title) throw fieldError('title', 'タイトルを入力してください');
  if (title.length > 120) throw fieldError('title', '120 字までです。');
  const body = (vText(e.values, 'body') ?? '').trim().replace(/[\r\n]+/g, ' ');
  if (body.length > 500) throw fieldError('body', '500 字までです。');
  const buttonText = (vText(e.values, 'buttonText') ?? '').trim();
  if (buttonText.length > 60) throw fieldError('buttonText', '60 字までです。');
  const buttonUrl = (vText(e.values, 'buttonUrl') ?? '').trim();
  if (buttonUrl && popupButtonUrl(buttonUrl) === '#' && buttonUrl !== '#') throw fieldError('buttonUrl', 'リンク先はページ内リンク、同じサイトのパス、HTTPS、メール、電話を指定してください');
  const trigger = vText(e.values, 'trigger') as Popup['trigger'] | undefined;
  if (!trigger || !TRIGGERS.some((t) => t.value === trigger)) throw fieldError('trigger', 'トリガーを選んでください。');
  let triggerValue = 0;
  if (trigger === 'scroll') {
    const n = vNum(e.values, 'scrollValue');
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 100) throw fieldError('scrollValue', 'スクロール値は1〜100%の範囲で入力してください');
    triggerValue = n;
  } else if (trigger === 'timer') {
    const n = vNum(e.values, 'timerValue');
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 120) throw fieldError('timerValue', 'タイマー値は1〜120秒の範囲で入力してください');
    triggerValue = n;
  }
  const maxShows = vNum(e.values, 'maxShows') ?? 0;
  if (!Number.isInteger(maxShows) || maxShows < 0 || maxShows > 1000) throw fieldError('maxShows', '最大表示回数は0〜1000回で入力してください');
  const hideForDays = vNum(e.values, 'hideForDays') ?? 0;
  if (!Number.isInteger(hideForDays) || hideForDays < 0 || hideForDays > 365) throw fieldError('hideForDays', '非表示期間は0〜365日で入力してください');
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
  { code: 'en', label: '英語', desc: 'English — インバウンド・海外向け' },
  { code: 'zh', label: '中国語', desc: '中文（简体）— 中国語圏のお客様向け' },
  { code: 'ko', label: '韓国語', desc: '한국어 — 韓国語圏のお客様向け' },
];
type Sample = Array<{ src: string; dst: string }>;

async function translateScreen(e: Env, o: { locale?: string; sample?: Sample; count?: number } = {}): Promise<Screen> {
  const { site } = await loadSite(e);
  const plan = await planOf(e);
  const write = canWrite(e.ctx);
  const allowed = planHas(plan, 'translate');
  const done = sObj(site.settings_json, 'translations');
  const url = publicUrl(site);
  const blocks: Block[] = [];
  blocks.push({ type: 'note', tone: 'info', title: 'AIがサイト全文を自動翻訳します', text: 'Claude AIがビジネス文体を維持しながら、サイトのテキストコンテンツを指定言語に翻訳します。翻訳されたコンテンツは公開URLの言語パラメータで提供されます。' });
  if (!allowed) blocks.push({ type: 'note', tone: 'info', text: '多言語翻訳は、HP + Bot + SEOプラン以上で使えます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  if (o.locale && o.sample?.length) {
    const label = LOCALES.find((l) => l.code === o.locale)?.label ?? o.locale;
    blocks.push({ type: 'kv', title: `翻訳サンプル（${label}${o.count ? `・全 ${count(o.count)}件` : ''}）`, rows: o.sample.slice(0, 6).map((x) => ({ label: oneLine(x.src, 40), value: oneLine(x.dst, 200) })) });
  }
  const items: Row[] = LOCALES.map((l) => {
    const info = done[l.code] && typeof done[l.code] === 'object' ? done[l.code] as { translatedAt?: string; textCount?: number; rest?: number } : null;
    const rest = Number(info?.rest) || 0;
    const run: Action | undefined = write && allowed ? {
      label: rest ? '続きを翻訳' : info ? '再翻訳' : 'AI翻訳を実行', method: 'POST', path: doPath('translate.run', { site: site.id, locale: l.code }),
      confirm: { title: `${l.label}へ翻訳しますか？`, text: 'サイトの文章を、AI が翻訳します。1 分ほどかかることがあります。終わるまで、この画面のままお待ちください。', ok: rest ? '続きを翻訳' : info ? '再翻訳' : 'AI翻訳を実行' },
      ai: true,
    } : undefined;
    return {
      id: l.code, title: l.label,
      sub: [l.desc, info?.translatedAt ? `最終翻訳: ${longDate(info.translatedAt)}` : null].filter(Boolean).join('・'),
      ...(info ? { badge: { text: `翻訳済み ${count(info.textCount ?? 0)}件`, tone: 'soft' as const } } : {}),
      // 行を押すと、確かめてから翻訳を始める
      ...(run ? { press: run, meta: rest ? `残り ${count(rest)}件` : info ? '再翻訳' : '翻訳する' } : {}),
    };
  });
  blocks.push({ type: 'list', id: 'locales', items });
  if (url) {
    const ready = LOCALES.filter((l) => done[l.code]);
    blocks.push({ type: 'text', title: '多言語ページの公開方法', text: ready.length ? '言語別の URL です。SNS や名刺に掲載できます。' : '翻訳完了後、言語別URLが生成されます' });
    for (const l of ready) blocks.push({ type: 'copy', label: l.label, text: `${url}${url.includes('?') ? '&' : '?'}lang=${l.code}` });
  }
  return { screen: 'hp.translate', title: '多言語翻訳', sub: site.name, blocks };
}

/* ── ヒートマップ ── */
async function heatmapScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const type = e.params.type === 'scroll' ? 'scroll' : 'click';
  const device = e.params.device === 'mobile' || e.params.device === 'desktop' ? e.params.device : 'all';
  const r = await e.api('GET', `/api/heatmap?siteId=${site.id}&path=${encodeURIComponent('/')}&type=${type}&device=${device}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, 'データの取得に失敗しました');
  const blocks: Block[] = [
    { type: 'tabs', key: 'type', label: '種類', value: type, options: [{ value: 'click', label: 'クリック' }, { value: 'scroll', label: 'スクロール' }] },
    { type: 'tabs', key: 'device', label: 'デバイス', value: device, options: [{ value: 'all', label: '全部' }, { value: 'mobile', label: 'スマホ' }, { value: 'desktop', label: 'PC' }] },
  ];
  const empty: Block = { type: 'note', tone: 'info', title: 'データがまだありません', text: 'サイトが訪問されると自動的に計測されます' };
  if (type === 'click') {
    const points = (Array.isArray(d.points) ? d.points as Array<{ x: number; y: number }> : []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
    if (!points.length) blocks.push(empty);
    else {
      blocks.push({ type: 'stats', items: [{ label: 'クリック', value: count(points.length), hint: 'この 30 日' }] });
      blocks.push({ type: 'heat', title: 'クリックヒートマップ（ビューポート比率で正規化）', points: points.slice(0, 3000).map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10] as [number, number]),
        caption: '赤いほどクリックが集中しているエリアです。CTAや重要要素の配置に活用してください。' });
    }
  } else {
    // スクロール：その深さまで読んだ訪問の割合（lib/analytics-contract.ts の aggregateScrollSessions の形）
    const total = Number(d.total ?? 0);
    const rows = (Array.isArray(d.histogram) ? d.histogram as Array<{ depth: number; count: number; pct: number }> : []).filter((x) => Number.isFinite(x?.depth) && Number.isFinite(x?.pct));
    if (!rows.length || !total) blocks.push(empty);
    else {
      blocks.push({ type: 'stats', items: [{ label: 'セッション', value: count(total), hint: 'この 30 日' }] });
      blocks.push({ type: 'chart', title: 'スクロール到達率', kind: 'bar', unit: '%', labels: rows.map((x) => `${x.depth}%`), series: [{ label: '到達率', values: rows.map((x) => x.pct) }] });
      const half = rows.find((x) => x.depth === 50)?.pct ?? 0;
      blocks.push({ type: 'note', tone: half < 30 ? 'warn' : half < 60 ? 'info' : 'ok',
        text: half < 30 ? `改善ポイント: ページの半分まで到達するユーザーが${half}%と少なめです。ファーストビューをより魅力的にすることで改善できます。`
          : half < 60 ? `まあまあ: 半分までのスクロール率は${half}%です。CTAをファーストビューに追加するとコンバージョンが上がる可能性があります。`
          : `良好: ${half}%のユーザーがページ半分まで到達しています。コンテンツへの関心が高い状態です。` });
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
    type: 'calendar', month, open: toScreen('hp.calendar', { site: site.id }),
    days: Array.from(byDay.entries()).filter(([d]) => d.startsWith(month)).map(([date, list]) => ({ date, count: list.length, ...(list.every((p) => !p.published) ? { state: 'planned', label: '予約' } : {}) })),
  });
  const row = (p: Post): Row => ({
    id: p.id, title: p.title || '（タイトルなし）',
    sub: [p.category || null, p.published ? '公開済み' : p.scheduled_at ? `${shortTime(p.scheduled_at)} に公開` : '下書き'].filter(Boolean).join('・'),
    badge: p.published ? { text: '公開済み', tone: 'soft' as const } : p.scheduled_at ? { text: '予約', tone: 'solid' as const } : { text: '下書き', tone: 'line' as const },
    open: toScreen('hp.post', { site: site.id, id: p.id }),
    ...(admin && !p.published ? { actions: [
      { label: p.scheduled_at ? '公開日を変える' : '公開日を設定', method: 'POST' as const, path: doPath('calendar.schedule', { site: site.id, id: p.id }),
        input: [{ key: 'date', label: '公開日', type: 'date' as const, required: true, value: p.scheduled_at ? tokyoYmd(new Date(p.scheduled_at)) : today, min: today, help: 'その日の 9 時に、自動で公開します。' }] },
      ...(p.scheduled_at ? [{ label: '予約をやめる', method: 'POST' as const, path: doPath('calendar.schedule', { site: site.id, id: p.id, clear: '1' }) }] : []),
    ] } : {}),
  });
  if (day) {
    const list = byDay.get(day) ?? [];
    blocks.push({ type: 'list', id: 'day', title: `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`, items: list.map(row), empty: 'この日の記事は、ありません。' });
  }
  const drafts = posts.filter((p) => !p.published && !p.scheduled_at);
  blocks.push({ type: 'list', id: 'drafts', title: `未予約の下書き（${drafts.length}）`, items: drafts.map(row),
    empty: '下書きがありません',
    ...(canWrite(e.ctx) ? { add: { label: 'ブログを作成', open: toScreen('hp.post', { site: site.id, id: 'new' }) } } : {}) });
  if (drafts.length && admin) blocks.push({ type: 'note', tone: 'info', text: '日付を設定してカレンダーに配置できます。予約した記事は、その日の 9 時に自動で公開します。' });
  if (!admin) blocks.push({ type: 'note', tone: 'info', text: '公開日の予約は、会社の管理者だけができます。' });
  return { screen: 'hp.calendar', title: 'カレンダー', sub: site.name, blocks };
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
    { label: '総会話数', value: `${count(list.length)}件`, hint: list.length >= 50 ? '新しい 50 件' : undefined },
    { label: '平均ターン数', value: `${list.length ? Math.round((users / list.length) * 10) / 10 : 0}回` },
    { label: 'ユーザー発言', value: `${count(users)}件` },
  ] });
  if (write && list.length) {
    blocks.push({ type: 'buttons', items: [
      { label: 'AI分析（FAQ・課題抽出）', method: 'POST', path: doPath('chatlogs.analyze', { site: site.id }), ai: true },
      { label: 'リードスコア分析', method: 'POST', path: doPath('chatlogs.leads', { site: site.id }), ai: true },
    ] });
  }
  if (o.analysisNote) blocks.push({ type: 'note', tone: 'warn', text: o.analysisNote });
  if (o.analysis) {
    const a = o.analysis;
    if (a.summary) blocks.push({ type: 'text', title: `AI分析${a.conversationCount ? `（${count(a.conversationCount)}件の会話）` : ''}`, text: a.summary });
    if (a.faqs?.length) blocks.push({ type: 'kv', title: `よくある質問 Top ${a.faqs.length}件`, rows: a.faqs.slice(0, 10).map((f) => ({ label: `${oneLine(f.question, 60)}（${f.frequency}回）`, value: oneLine(f.suggestedAnswer, 300) })) });
    if (a.painPoints?.length) blocks.push({ type: 'kv', title: '顧客の課題・悩み', rows: a.painPoints.slice(0, 10).map((x) => ({ label: `${oneLine(x.topic, 40)}（${x.count}件）`, value: oneLine(x.description, 300) })) });
    if (a.popularTopics?.length) blocks.push({ type: 'kv', title: '人気トピック', rows: a.popularTopics.slice(0, 10).map((x) => ({ label: oneLine(x.topic, 40), value: `${x.count}件` })) });
  }
  if (o.leadsNote) blocks.push({ type: 'note', tone: 'info', text: o.leadsNote });
  if (o.leads?.length) {
    blocks.push({ type: 'list', id: 'leads', title: 'リードスコア（見込みの高い順）', items: o.leads.slice(0, 20).map((l) => {
      const c = list.find((x) => x.id === l.conversationId);
      return {
        id: `lead-${l.conversationId}`, title: oneLine(c ? firstUser(c) : '会話', 50) || '会話',
        sub: [oneLine((l.reasons ?? []).join('、'), 80) || null, l.suggestedAction ? `次の一手：${oneLine(l.suggestedAction, 60)}` : null].filter(Boolean).join('・') || undefined,
        badge: { text: `${String(l.intent).toUpperCase()} ${l.score}点`, tone: l.intent === 'hot' ? 'solid' as const : l.intent === 'warm' ? 'soft' as const : 'line' as const },
        ...(c ? { open: toScreen('hp.chatlog', { site: site.id, id: c.id }) } : {}),
      };
    }) });
  }
  blocks.push({
    type: 'list', id: 'conversations', title: '会話',
    items: list.map((c, i) => ({
      id: c.id, title: oneLine(firstUser(c), 50) || '（メッセージなし）',
      sub: `${turns[i]}ターン・${shortTime(c.updated_at)}`,
      open: toScreen('hp.chatlog', { site: site.id, id: c.id }),
    })),
    empty: 'まだ会話ログがありません。LARUbotがこのサイトに設置されると、会話が記録されます',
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
      const body = popupBody(e);
      const id = e.params.id;
      if (id === 'new') {
        await changePopups(e, (list) => {
          if (list.length >= 20) throw invalid('ポップアップは 20 個までです。');
          return [...list, { ...body, id: `${e.now.getTime()}${Math.floor(Math.random() * 900 + 100)}`, enabled: true, createdAt: e.now.toISOString() }];
        });
        return { message: '保存しました', back: true };
      }
      if (!POPUP_ID.test(id ?? '')) throw notFound('このポップアップは、見つかりませんでした。');
      await changePopups(e, (list) => {
        if (!list.some((p) => p.id === id)) throw notFound('このポップアップは、見つかりませんでした。');
        return list.map((p) => (p.id === id ? { ...p, ...body } : p));
      });
      return { message: '保存しました' };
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
      return { message: enabled ? '有効にしました。次にサイトを公開した時点から表示されます。' : '無効にしました。' };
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
      if (!r.ok) throw failFrom(r, '翻訳に失敗しました');
      const sample = Array.isArray(r.data?.sample) ? (r.data.sample as Sample).filter((x) => x && typeof x.src === 'string' && typeof x.dst === 'string') : [];
      const n = Number(r.data?.textCount) || 0;
      const rest = Number(r.data?.rest) || 0;     // 時間に間に合わなかった分（次に押すと、続きを訳す）
      return { message: rest ? `${locale.label}へ ${count(n)}件を翻訳しました。残りの ${count(rest)}件は、もう一度押すと続けて翻訳します。` : `${locale.label}への翻訳が完了しました（${count(n)}件）`,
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
      if (!DAY.test(day) || Number.isNaN(Date.parse(day))) throw fieldError('date', '公開日を確かめてください。');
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
      if (!r.ok) throw failFrom(r, 'AI分析に失敗しました');
      const a = r.data?.analysis && typeof r.data.analysis === 'object' ? r.data.analysis as Analysis : null;
      return { screen: await chatlogsScreen(e, a ? { analysis: a } : { analysisNote: typeof r.data?.message === 'string' ? r.data.message : '分析に失敗しました。会話ログが少ない可能性があります。' }) };
    },
  },
  'chatlogs.leads': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const r = await e.api('POST', '/api/ai/lead-score', { siteId: site });
      if (!r.ok) throw failFrom(r, 'スコアリングに失敗しました');
      const leads = (Array.isArray(r.data?.scores) ? r.data.scores as Lead[] : []).filter((l) => l && typeof l.conversationId === 'string' && Number.isFinite(l.score)).sort((a, b) => b.score - a.score);
      return { screen: await chatlogsScreen(e, leads.length ? { leads } : { leadsNote: typeof r.data?.message === 'string' ? r.data.message : 'スコアリング対象の会話がありません' }) };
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
