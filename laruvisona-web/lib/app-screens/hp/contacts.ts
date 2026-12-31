/*
  HP：問い合わせ（Web の /laruHP/contacts と同じ仕事）。2026-12-17
  一覧（さがす・しぼり込み・まとめて状態を変える）→ 1 件（内容・対応状態・タグ・メモ・フォロー日時・返信・AI の要約・削除）。
  読み書きは、今ある API（/api/contacts・/api/crm/reply・/api/ai/summarize）をそのまま使う。言葉は Web の画面と同じ。
*/
import { customerItems, followOver } from '@/lib/contact-contract';
import { REPLY_STATUS, replyFailed, repliesOf } from '@/lib/contact-replies';
import { REPLY_LIMIT, replyTemplates } from '@/lib/reply-templates';
import { rosterApp, rosterPersonApp, rosterRows, type RosterSeen } from '@/lib/roster';
import { linkedInbox } from '@/lib/site-form';
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  doPath, invalid, isUuid, notFound, oneLine, shortTime, toScreen, vList, vText,
  type Action, type Block, type Field, type Row, type Screen,
} from '../wire';
import { anySite, listSites, siteIdOf } from './common';

export type CrmStatus = 'new' | 'in_progress' | 'done' | 'lost';
export type Contact = {
  id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null;
  type: string | null; read: boolean | null; created_at: string | null;
  crm_status: CrmStatus | null; crm_tags: string[] | null; crm_note: string | null; crm_followup_at: string | null;
  extra_fields: Record<string, unknown> | null;
  /** 「お客さま」の名簿での番号。付いていれば、タグ・メモ・連絡する日は名簿で見る（ここには出さない。lib/roster.ts） */
  roster?: string;
};

export const STATUS_LABEL: Record<CrmStatus, string> = { new: '新規', in_progress: '対応中', done: '完了', lost: '失注' };
const STATUS_TONE: Record<CrmStatus, 'solid' | 'soft' | 'line'> = { new: 'solid', in_progress: 'soft', done: 'line', lost: 'line' };
export const PRESET_TAGS = ['見込み客', '既存顧客', 'VIP', '要フォロー', 'クレーム', '提携候補'];
const EXTRA_LABEL: Record<string, string> = {
  owner_email_status: 'お店への通知メール',
  customer_email_status: 'お客さまへの自動返信',
  line_status: 'LINE通知',
  notification_at: '通知を試みた時刻',
  webhook_status: '外部システムへの連携',
  webhook_at: '外部システムへ送った時刻',
};
const EXTRA_VALUE: Record<string, string> = {
  accepted: '送信を受け付けました（到着は未確認）',
  delivered: '届きました',
  bounced: '届きませんでした（宛先から戻ってきました）',
  complained: '迷惑メール扱いにされました',
  sent: '送信しました',
  success: '送信を受け付けました（到着は未確認）',
  failed: '送信できませんでした',
  not_configured: '未設定のため送信していません',
  skipped: '送信対象外',
};
/** 画面に出さない控え（番号・CRM の画面の内部の値） */
const EXTRA_HIDDEN = new Set(['owner_email_id', 'customer_email_id', 'crm_status', 'crm_note', 'followup_at', 'last_replied_at', 'replies', 'webhook_code', 'ab_variant']);
/** 通知が届いたかの記録（お客さまが入れた項目と分けて、画面の最後に出す） */
const DELIVERY = new Set(['owner_email_status', 'customer_email_status', 'line_status', 'notification_at', 'webhook_status', 'webhook_at']);

export const statusOf = (c: Contact): CrmStatus => (c.crm_status && c.crm_status in STATUS_LABEL ? c.crm_status : 'new');
const typeLabel = (c: Contact) => (c.type === 'booking' ? '予約' : '問い合わせ');
/** 連絡する日を過ぎている（名簿に移した分は、名簿が知らせる） */
export const overdue = (c: Contact, now: Date) => !c.roster && followOver(c, now);
/** 選べる対応状態。「失注」はその方の段階なので、名簿を使う問い合わせでは、前に付けた分にだけ出す */
const statesFor = (keepLost: boolean) => Object.entries(STATUS_LABEL).filter(([k]) => k !== 'lost' || keepLost).map(([value, label]) => ({ value, label }));

/** 通知メールが届いていないときの知らせ（Web の画面と同じ文） */
export function deliveryWarning(extra: Record<string, unknown> | null | undefined): string {
  if (!extra) return '';
  const keys = ['owner_email_status', 'customer_email_status'];
  if (keys.some((k) => extra[k] === 'bounced' || extra[k] === 'complained')) {
    return 'この問い合わせの通知メールが、宛先まで届きませんでした。この画面には残っているので、ここから返信してください。通知先のメールアドレスをご確認ください。';
  }
  const bad = keys.filter((k) => extra[k] === 'not_configured' || extra[k] === 'failed');
  if (!bad.length) return '';
  return bad.some((k) => extra[k] === 'not_configured')
    ? 'この問い合わせの通知メールは送られていません（メール配信が未設定です）。この画面には残っているので、ここから返信してください。設定は運営までご連絡ください。'
    : 'この問い合わせの通知メールを送れませんでした。この画面には残っているので、ここから返信してください。';
}

/** roster：お客さまの名簿（LARU で 1 つ）を使える会社か */
export async function contactsAnd(e: Env, site: string): Promise<{ all: Contact[]; roster: boolean }> {
  const d = need(await e.api('GET', `/api/contacts?siteId=${encodeURIComponent(site)}&limit=1000`), '問い合わせを読み込めませんでした。');
  return { all: Array.isArray(d.contacts) ? d.contacts as Contact[] : [], roster: d.roster === true };
}
export const contactsOf = async (e: Env, site: string): Promise<Contact[]> => (await contactsAnd(e, site)).all;
async function contactOf(e: Env, site: string, id: string): Promise<Contact> {
  if (!isUuid(id)) throw notFound('この問い合わせは、見つかりませんでした。');
  const c = (await contactsOf(e, site)).find((x) => x.id === id);
  if (!c) throw notFound('この問い合わせは、見つかりませんでした（消されたか、別のサイトのものです）。');
  return c;
}

const PAGE = 30;
function rowOf(c: Contact, site: string, now: Date): Row {
  const st = statusOf(c);
  const late = overdue(c, now);
  return {
    id: c.id,
    title: c.name?.trim() || '（お名前なし）',
    sub: [c.type === 'booking' ? '予約' : null, oneLine(c.message, 70) || null].filter(Boolean).join('・') || undefined,
    meta: shortTime(c.created_at),
    badge: late ? { text: '連絡する日', tone: 'solid' } : { text: STATUS_LABEL[st], tone: STATUS_TONE[st] },
    unread: c.read === false,
    open: toScreen('hp.contact', { site, id: c.id }),
  };
}

async function listScreen(e: Env): Promise<Screen> {
  const site = siteIdOf(e);
  // 問い合わせの欄を LARUbot とつないでいるサイトか（届いた分は、この一覧には入らない）
  const [{ all, roster }, linked] = await Promise.all([contactsAnd(e, site), e.ctx.scope.mode === 'larubot' ? listSites(e).then((l) => !!linkedInbox(l.find((s) => s.id === site)?.settings_json), () => false) : false]);
  const q = (e.params.q ?? '').trim().toLowerCase();
  const status = e.params.status && e.params.status in STATUS_LABEL ? e.params.status as CrmStatus : '';
  const type = e.params.type === 'contact' || e.params.type === 'booking' ? e.params.type : '';
  const follow = e.params.follow === 'due';
  const shown = all.filter((c) =>
    (!status || statusOf(c) === status)
    && (!type || (c.type === 'booking' ? 'booking' : 'contact') === type)
    && (!follow || overdue(c, e.now))
    && (!q || [c.name, c.email, c.phone, c.message, ...(c.roster ? [] : c.crm_tags ?? []), ...customerItems(c.extra_fields).map((x) => x.value)].some((x) => typeof x === 'string' && x.toLowerCase().includes(q))));
  const from = Math.max(0, Number.parseInt(e.params.before ?? '0', 10) || 0);
  const page = shown.slice(from, from + PAGE);
  const write = canWrite(e.ctx);
  const bulk: Action[] = write ? (['in_progress', 'done'] as const).map((s) => ({
    label: `${STATUS_LABEL[s]}にする`, method: 'POST' as const, path: doPath('contacts.bulk-status', { site, status: s }),
  })) : [];
  const unread = all.filter((c) => c.read === false).length;
  const due = all.filter((c) => overdue(c, e.now)).length;
  // 上の数を押したとき：その数の分だけにしぼる（ほかの条件でしぼっている間は、数と一覧が合わなくなるので、押せない数にする）
  const only = (p: { status?: string; follow?: string }) => (q || type || (p.status && follow) || (p.follow && status) ? {} : { open: toScreen('hp.contacts', { site, ...p }) });
  const blocks: Block[] = [];
  const inbox = (e.ver ?? 1) >= 4 ? { action: { label: 'フォームの受付を見る', open: { laru: { service: 'chat' as const, screen: 'bot.crm.forms' } } } } : {};
  if (linked) blocks.push({ type: 'note', tone: 'info', text: `このサイトのお問い合わせの欄は、LARUbot とつながっています。届いた分は「フォームの受付」に入ります${(e.ver ?? 1) >= 4 ? '。' : '（「チャット」→「メニュー」→「Web フォーム」）。'}`, ...inbox });
  if (all.length) {
    blocks.push({ type: 'stats', items: [
      { label: '未読', value: String(unread) },
      { label: '新規', value: String(all.filter((c) => statusOf(c) === 'new').length), ...only({ status: 'new' }) },
      { label: '対応中', value: String(all.filter((c) => statusOf(c) === 'in_progress').length), ...only({ status: 'in_progress' }) },
      // 名簿を使う会社：連絡する日は、名簿にある（HP に残っている分があるときだけ出す）
      ...(roster && !due ? [] : [{ label: '連絡する日', value: String(due), ...(due ? only({ follow: 'due' }) : {}) }]),
    ] });
  }
  blocks.push({
    type: 'list', id: 'contacts', items: page.map((c) => rowOf(c, site, e.now)),
    next: from + PAGE < shown.length ? String(from + PAGE) : null,
    counts: { all: all.length, shown: shown.length, unread },
    search: { key: 'q', placeholder: '名前・メール・内容でさがす', value: e.params.q ?? '' },
    filters: [
      { key: 'status', label: '対応状態', value: status, options: [{ value: '', label: 'すべての状態' }, ...statesFor(!roster || all.some((c) => statusOf(c) === 'lost'))] },
      { key: 'type', label: '種類', value: type, options: [{ value: '', label: 'すべて' }, { value: 'contact', label: '問い合わせ' }, { value: 'booking', label: '予約' }] },
      ...(due ? [{ key: 'follow', label: '連絡する日', value: follow ? 'due' : '', options: [{ value: '', label: 'すべて' }, { value: 'due', label: `日が来ている（${due}）` }] }] : []),
    ],
    empty: all.length ? '条件に合う問い合わせは、ありません。' : linked ? 'ここには、まだありません。予約と、メールで受け取るフォームに届いた分が、並びます。' : 'まだ問い合わせはありません。サイトのフォームから届くと、ここに並びます。',
    bulk,
  });
  // LARUbot で作った Web フォームの分は、ここには入らない（どこにあるか分からず、届いていないように見えていた。2026-12-23）
  if (e.ctx.scope.mode === 'larubot' && !linked) {
    blocks.push({ type: 'note', tone: 'info', text: `LARUbot の「Web フォーム」に届いた問い合わせは、「チャット」の方にあります${(e.ver ?? 1) >= 4 ? '。' : '（「チャット」→「メニュー」→「Web フォーム」→ フォームを選ぶ）。'}`, ...inbox });
  }
  return { screen: 'hp.contacts', title: '問い合わせ', blocks };
}

/** フォロー日時：画面の入力（datetime＝ISO）と、保存してある値 */
const toIso = (v: string | null | undefined): string | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** 追加の項目。delivery：通知が届いたかの記録だけ・それ以外だけ */
const extraRows = (extra: Record<string, unknown>, delivery: boolean) => Object.entries(extra).flatMap(([k, v]) => {
  if (EXTRA_HIDDEN.has(k) || DELIVERY.has(k) !== delivery || v === null || v === undefined || v === '' || typeof v === 'object') return [];
  const value = k === 'notification_at' || k === 'webhook_at' ? shortTime(String(v)) : EXTRA_VALUE[String(v)] ?? String(v);
  return value ? [{ label: EXTRA_LABEL[k] ?? k, value: value.slice(0, 1000) }] : [];
});
/** 返信の定型文（サイトごと。Web の画面と同じもの）。読めないときは、はじめの 3 つ */
const siteReplies = async (e: Env, site: string) => replyTemplates((await listSites(e)).find((s) => s.id === site)?.settings_json);

async function contactScreen(e: Env, opts: { summary?: string } = {}): Promise<Screen> {
  const site = siteIdOf(e);
  const write = canWrite(e.ctx);
  const [c, texts] = await Promise.all([contactOf(e, site, e.params.id), write ? siteReplies(e, site).catch(() => replyTemplates(null)) : []]);
  // 開いたら既読にする（Web の画面と同じ）。できなくても、画面は出す
  if (c.read === false && write) {
    const r = await e.api('PATCH', '/api/contacts', { id: c.id, read: true }, { ownCompany: true });
    if (r.ok) c.read = true;
  }
  const extra = c.extra_fields && typeof c.extra_fields === 'object' ? c.extra_fields : {};
  const warning = deliveryWarning(extra);
  const st = statusOf(c);
  const tags = Array.from(new Set([...(c.crm_tags ?? []), ...PRESET_TAGS]));
  const blocks: Block[] = [];
  if (warning) blocks.push({ type: 'note', tone: 'warn', text: warning });
  if (overdue(c, e.now)) blocks.push({ type: 'note', tone: 'warn', text: `次に連絡する日（${shortTime(c.crm_followup_at)}）が来ています。` });
  if (opts.summary) blocks.push({ type: 'note', tone: 'info', title: 'AI の要約', text: opts.summary });
  blocks.push({
    type: 'kv', rows: [
      { label: 'お名前', value: c.name?.trim() || '（お名前なし）' },
      ...(c.email ? [{ label: 'メールアドレス', value: c.email, kind: 'email' as const }] : []),
      ...(c.phone ? [{ label: '電話番号', value: c.phone, kind: 'tel' as const }] : []),
      { label: '種類', value: typeLabel(c) },
      { label: '受付', value: shortTime(c.created_at) },
      // 対応状態：変えられる人には、下の「対応の記録」で出す
      ...(write ? [] : [{ label: '対応状態', value: STATUS_LABEL[st], kind: 'badge' as const }]),
      ...extraRows(extra, false),
    ],
  });
  if (c.message?.trim()) blocks.push({ type: 'text', title: '内容', text: c.message.trim().slice(0, 6000) });
  // 送った返信（古い順）。届かなかったものは、上で知らせる
  const replies = repliesOf(extra);
  if (replies.some(replyFailed)) blocks.push({ type: 'note', tone: 'warn', text: 'お客さまに届かなかった返信があります。メールアドレスが正しいかを確かめて、電話などで連絡してください。' });
  if (replies.length) blocks.push({ type: 'talk', title: '送った返信', messages: [...replies].reverse().map((r) => ({ who: 'staff' as const, text: r.text, by: [shortTime(r.at), r.by, REPLY_STATUS[r.status]].filter(Boolean).join('・') })) });
  // 返す・かける・要約：内容のすぐ下に置く（内容を読んでから押す）
  const reply: Action[] = [];
  if (write && c.email) {
    reply.push({
      label: 'メールで返信する', style: 'primary', method: 'POST', path: doPath('contacts.reply', { site, id: c.id }),
      input: [{ key: 'message', label: `${c.name?.trim() || 'お客さま'} さんへの返信`, type: 'textarea', required: true, max: 5000, suggest: texts.map((t) => ({ label: t.label, value: t.body })),
        help: `${c.email} へ、ログイン中のメールアドレスを返信先にして送ります。` }],
    });
  }
  if (c.phone) reply.push({ label: '電話をかける', open: { tel: c.phone } });
  if (write && (c.message ?? '').trim().length >= 10) reply.push({ label: 'AI で要約する', method: 'POST', path: doPath('contacts.summarize', { site, id: c.id }), ai: true });
  if (write && c.email) reply.push({ label: '返信の定型文を直す', open: toScreen('hp.contacts.replies', { site }) });
  if (reply.length) blocks.push({ type: 'buttons', items: reply });
  // お客さまの名簿：その方の、いまの段階・タグ・次に連絡する日と、名簿で開くボタン（読めなくても、ボタンは出す）
  if (c.roster) {
    const r = await e.api('GET', `/api/contacts/roster?id=${encodeURIComponent(c.id)}`).catch(() => null), seen = r?.ok ? r.data?.seen as RosterSeen | null : null, rows = rosterRows(seen), newApp = (e.ver ?? 1) >= 4;
    if (rows.length) blocks.push({ type: 'kv', title: 'お客さまの名簿', rows });
    const away = seen?.here === false;
    if (newApp) blocks.push({ type: 'buttons', items: [away ? { label: 'お客さまの名簿を開く', open: rosterApp() } : { label: '名簿で開く（メモ・タグ・次に連絡する日）', open: rosterPersonApp(c.roster) }] });
    else blocks.push({ type: 'note', tone: 'info', text: 'この方のメモ・タグ・次に連絡する日は、「チャット」→「メニュー」→「お客さま」で付けられます。' });
    if (write) blocks.push({
      type: 'form', id: 'crm', title: 'この問い合わせ',
      fields: [{ key: 'crm_status', label: '対応状態', type: 'select', value: st, required: true, options: statesFor(st === 'lost') }],
      submit: { label: '保存する', method: 'PATCH', path: doPath('contacts.update', { site, id: c.id }) },
    });
  } else if (write) {
    blocks.push({
      type: 'form', id: 'crm', title: '対応の記録',
      fields: [
        { key: 'crm_status', label: '対応状態', type: 'select', value: st, required: true, options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })) },
        { key: 'crm_tags', label: 'タグ', type: 'multi', value: c.crm_tags ?? [], options: tags.map((t) => ({ value: t, label: t })) },
        { key: 'crm_note', label: 'メモ', type: 'textarea', value: c.crm_note ?? '', max: 10000, placeholder: '対応の内容・次にすること' },
        { key: 'crm_followup_at', label: '次に連絡する日時', type: 'datetime', value: toIso(c.crm_followup_at), help: 'この日時を過ぎると、一覧に「連絡する日」と出ます。' },
      ],
      submit: { label: '保存する', method: 'PATCH', path: doPath('contacts.update', { site, id: c.id }) },
    });
  }
  const facts = extraRows(extra, true);
  if (facts.length) blocks.push({ type: 'kv', title: '通知の記録', rows: facts });
  if (isAdmin(e.ctx)) {
    blocks.push({ type: 'buttons', items: [{ label: '削除する', style: 'danger', method: 'DELETE', path: doPath('contacts.delete', { site, id: c.id }), then: 'back',
      confirm: { title: 'この問い合わせを削除しますか？', text: `${c.roster ? 'お客さまの名簿からも、この 1 件が消えます。' : ''}削除すると、元に戻せません。`, ok: '削除する' } }] });
  }
  return { screen: 'hp.contact', title: c.name?.trim() || '問い合わせ', sub: `${typeLabel(c)}・${shortTime(c.created_at)}`, blocks };
}

/** 返信の定型文：一覧・足す・直す・消す（「メールで返信する」を押したときに、上に並ぶ文） */
async function repliesScreen(e: Env): Promise<Screen> {
  const site = siteIdOf(e), write = canWrite(e.ctx), list = await siteReplies(e, site), full = list.length >= REPLY_LIMIT.count;
  const fields = (t?: { label: string; body: string }): Field[] => [
    { key: 'label', label: '名前', type: 'text', required: true, max: REPLY_LIMIT.label, value: t?.label ?? '', placeholder: '例：駐車場のご案内' },
    { key: 'body', label: '文', type: 'textarea', required: true, max: REPLY_LIMIT.body, value: t?.body ?? '' },
  ];
  const put = (was?: string): Pick<Action, 'method' | 'path'> => ({ method: 'POST', path: doPath('contacts.reply-put', { site, ...(was ? { was } : {}) }) });
  return { screen: 'hp.contacts.replies', title: '返信の定型文', blocks: [
    { type: 'note', tone: 'info', text: '「メールで返信する」を押すと、入力欄のそばに並ぶ文です。ほかのスタッフも、パソコンの画面でも、同じものを使います。' },
    { type: 'list', id: 'replies', empty: '定型文は、まだありません。',
      items: list.map((t) => ({ id: t.label, title: t.label, sub: oneLine(t.body, 90), ...(write ? { actions: [
        { label: '直す', ...put(t.label), input: fields(t) },
        { label: '消す', style: 'danger' as const, method: 'POST' as const, path: doPath('contacts.reply-drop', { site, label: t.label }), confirm: { title: `「${t.label}」を消しますか？`, text: 'これまでに送った返信は、そのまま残ります。', ok: '消す' } },
      ] } : {}) })),
      ...(write && !full ? { add: { label: '定型文を足す', ...put(), input: fields() } } : {}) },
    ...(full ? [{ type: 'note' as const, tone: 'info' as const, text: `定型文は ${REPLY_LIMIT.count} 個までです。使わないものを消すと、足せます。` }] : []),
  ] };
}

/* ── 操作 ── */
const idOf = (e: OpEnv) => { const id = e.params.id; if (!isUuid(id)) throw notFound('この問い合わせは、見つかりませんでした。'); return id; };

const ops: Module['ops'] = {
  'contacts.update': {
    method: 'PATCH',
    async run(e) {
      const site = siteIdOf(e);
      const c = await contactOf(e, site, idOf(e));
      const body: Record<string, unknown> = { id: c.id };
      const status = vText(e.values, 'crm_status');
      if (status !== undefined) {
        if (!(status in STATUS_LABEL)) throw invalid('入力を確かめてください。', { crm_status: '対応状態を選んでください。' });
        body.crm_status = status;
      }
      const tags = vList(e.values, 'crm_tags');
      if (tags !== undefined) body.crm_tags = tags.map((t) => t.trim()).filter(Boolean).slice(0, 20);
      const note = vText(e.values, 'crm_note');
      if (note !== undefined) body.crm_note = note;
      if ('crm_followup_at' in e.values) {
        const raw = e.values.crm_followup_at;
        if (raw === null || raw === '') body.crm_followup_at = null;
        else if (typeof raw === 'string' && toIso(raw)) body.crm_followup_at = toIso(raw);
        else throw invalid('入力を確かめてください。', { crm_followup_at: '日時を確かめてください。' });
      }
      if (Object.keys(body).length === 1) throw invalid('変更内容がありません。');
      need(await e.api('PATCH', '/api/contacts', body), '保存できませんでした。');
      return { message: '保存しました。' };
    },
  },
  'contacts.bulk-status': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const status = e.params.status;
      if (!(status in STATUS_LABEL)) throw invalid('対応状態を確かめてください。');
      const ids = e.ids.filter(isUuid).slice(0, 100);
      if (!ids.length) throw invalid('問い合わせを選んでください。');
      const mine = new Set((await contactsOf(e, site)).map((c) => c.id));
      const targets = ids.filter((id) => mine.has(id));
      let saved = 0;
      for (const id of targets) { if ((await e.api('PATCH', '/api/contacts', { id, crm_status: status })).ok) saved++; }
      if (!saved) throw invalid('更新できませんでした。もう一度お試しください。');
      return { message: saved === ids.length ? `${saved} 件を「${STATUS_LABEL[status as CrmStatus]}」にしました。` : `${saved} 件を更新しました（${ids.length - saved} 件は更新できませんでした）。` };
    },
  },
  'contacts.reply': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const c = await contactOf(e, site, idOf(e));
      const message = (vText(e.values, 'message') ?? '').trim();
      if (!message) throw invalid('入力を確かめてください。', { message: '返信の文を入れてください。' });
      if (message.length > 5000) throw invalid('入力を確かめてください。', { message: '5000 字までです。' });
      need(await e.api('POST', '/api/crm/reply', { contactId: c.id, message }), 'メールを送れませんでした。時間をおいて、もう一度お試しください。');
      // 送った中身の控えと、「対応中」への変更は、返信の API がする（Web と同じ。lib/contact-replies.ts）
      return { message: '返信を送りました。', screen: await contactScreen(e) };
    },
  },
  'contacts.reply-put': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e), label = vText(e.values, 'label') ?? '', body = vText(e.values, 'body') ?? '';
      if (!label.trim()) throw invalid('入力を確かめてください。', { label: '定型文の名前を入れてください。' });
      if (!body.trim()) throw invalid('入力を確かめてください。', { body: '定型文にする文を入れてください。' });
      need(await e.api('POST', `/api/sites/${site}/replies`, { op: 'put', label, body, ...(e.params.was ? { was: e.params.was } : {}) }), '保存できませんでした。もう一度お試しください。');
      return { message: '保存しました。', screen: await repliesScreen(e) };
    },
  },
  'contacts.reply-drop': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      need(await e.api('POST', `/api/sites/${site}/replies`, { op: 'drop', label: e.params.label ?? '' }), '消せませんでした。もう一度お試しください。');
      return { message: '消しました。', screen: await repliesScreen(e) };
    },
  },
  'contacts.summarize': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const c = await contactOf(e, site, idOf(e));
      const d = need(await e.api('POST', '/api/ai/summarize', { text: c.message ?? '' }), '要約できませんでした。時間をおいて、もう一度お試しください。');
      const summary = typeof d.summary === 'string' ? d.summary.trim() : '';
      if (!summary) throw invalid('要約できませんでした。');
      return { screen: await contactScreen(e, { summary: summary.slice(0, 1000) }) };
    },
  },
  'contacts.delete': {
    method: 'DELETE',
    async run(e) {
      const site = siteIdOf(e);
      const c = await contactOf(e, site, idOf(e));
      need(await e.api('DELETE', `/api/contacts?id=${encodeURIComponent(c.id)}`), '削除できませんでした。');
      return { message: '削除しました。' };
    },
  },
};

/** ホームに出す数（未読・フォロー期限）。サイトが決まっていれば、そのサイトだけ */
export async function contactCounts(e: Env, site: string): Promise<{ total: number; unread: number; due: number; roster: boolean }> {
  const { all, roster } = await contactsAnd(e, site);
  return { total: all.length, unread: all.filter((c) => c.read === false).length, due: all.filter((c) => overdue(c, e.now)).length, roster };
}

export const contactsModule: Module = {
  screens: { 'hp.contacts': anySite('hp.contacts', '問い合わせ', listScreen), 'hp.contact': (e) => contactScreen(e), 'hp.contacts.replies': repliesScreen },
  ops,
};
