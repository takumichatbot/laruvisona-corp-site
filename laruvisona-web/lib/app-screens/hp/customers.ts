/*
  HP：顧客（Web の /laruHP/crm・/laruHP/newsletter・/laruHP/sequences・/laruHP/members と同じ仕事）。2026-12-17
  ・CRM：今月の数字（問い合わせ・成約・成約率・フォローアップ）と、段階ごと（未対応・対応中・成約）の一覧。段階を進める。1 件は「問い合わせ」の画面で開く
  ・メール：登録者（有効・解除済み）・一斉送信（送信セグメント・A/Bテスト・送る前の確かめ）・送信履歴（開封率・クリック率・到達率）・配信の一時停止と再開
  ・自動で送るメール（シーケンス）：一覧・よく使う形から作る・作成と編集（いつ送り始めるか・送るメール）・動かす／止める・選んだ人に送る・削除
  ・会員管理：一覧（有料・無料）・削除（管理者だけ）
  読み書きは、今ある API をそのまま使う。言葉は、専門の言葉（セグメント・トリガー・ステップなど）を使わずに書く（2026-12-23）。一斉送信は、公開と同じく会社の管理者だけ（API が止める。画面には、できる人にだけ出す）。
*/
import { randomUUID } from 'node:crypto';
import { getSequenceLimit } from '@/lib/plan-limits';
import { ROSTER_NAME, ROSTER_SAY, ROSTER_STAFF, rosterApp } from '@/lib/roster';
import { isSequenceTrigger, SEQUENCE_TRIGGERS, type SequenceTemplate, type SequenceTrigger } from '@/lib/sequence-contract';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  count, doPath, fieldError, invalid, isUuid, longDate, notFound, oneLine, shortTime, tokyoYmd, toScreen, vBool, vItems, vText,
  type Action, type Block, type Field, type Row, type Screen,
} from '../wire';
import { loadSite, planOf, siteIdOf, siteSummary } from './common';
import { placeNote } from './place';
import { contactsAnd, contactsOf, overdue, statusOf, type Contact, type CrmStatus } from './contacts';

const PAGE = 50;
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '—');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ── CRM ── */
/** Web の CRM の言葉（問い合わせの画面の 新規・対応中・完了 と同じ値） */
const STAGES: Array<{ value: CrmStatus; label: string }> = [{ value: 'new', label: '未対応' }, { value: 'in_progress', label: '対応中' }, { value: 'done', label: '成約' }];
const stageLabel = (s: CrmStatus) => STAGES.find((x) => x.value === s)?.label ?? '失注';

async function crmScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const { all, roster } = await contactsAnd(e, site.id);
  // お客さまの名簿（LARU で 1 つ）を使える会社：この画面の代わりに、名簿へ（ホームのメニューからは、じかに名簿が開く。前の版のアプリは、ここに来る）
  if (roster) return { screen: 'hp.crm', title: ROSTER_NAME, sub: site.name, blocks: [
    { type: 'note', tone: 'info', title: 'お客さまの名簿は、1 つです', text: `${ROSTER_SAY}${(e.ver ?? 1) >= 4 ? '' : '\n「チャット」→「メニュー」→「お客さま」から開けます。'}`,
      ...((e.ver ?? 1) >= 4 ? { action: { label: '名簿を開く', style: 'primary' as const, open: rosterApp() } } : {}) },
    { type: 'text', text: ROSTER_STAFF },
    { type: 'list', id: 'more', items: [{ id: 'contacts', title: '問い合わせ', sub: 'フォームから届いた問い合わせを読む・返信する', open: toScreen('hp.contacts', { site: site.id }) }] },
  ] };
  const write = canWrite(e.ctx);
  const stage = STAGES.find((s) => s.value === e.params.stage)?.value ?? 'new';
  const month = tokyoYmd(e.now).slice(0, 7);
  const today = tokyoYmd(e.now);
  const thisMonth = all.filter((c) => c.created_at && tokyoYmd(new Date(c.created_at)).slice(0, 7) === month);
  const won = thisMonth.filter((c) => statusOf(c) === 'done').length;
  const due = all.filter((c) => overdue(c, e.now));
  const dueToday = all.filter((c) => !overdue(c, e.now) && c.crm_followup_at && tokyoYmd(new Date(c.crm_followup_at)) === today && statusOf(c) !== 'done' && statusOf(c) !== 'lost');
  const by = (s: CrmStatus) => all.filter((c) => statusOf(c) === s);
  const shown = by(stage);
  const from = Math.max(0, Number.parseInt(e.params.before ?? '0', 10) || 0);
  const blocks: Block[] = [];
  blocks.push({ type: 'stats', items: [
    { label: '今月の問い合わせ', value: `${count(thisMonth.length)}件` },
    { label: '今月の成約', value: `${count(won)}件` },
    { label: '成約率', value: thisMonth.length ? pct(won, thisMonth.length) : '0%' },
    { label: '連絡の期限', value: `${count(due.length + dueToday.length)}件`, hint: due.length ? `過ぎている ${due.length}件` : dueToday.length ? `今日まで ${dueToday.length}件` : undefined },
  ] });
  blocks.push({ type: 'tabs', key: 'stage', value: stage, options: STAGES.map((s) => ({ value: s.value, label: `${s.label}（${by(s.value).length}）` })) });
  const move = (c: Contact, to: CrmStatus): Action => ({
    label: `${stageLabel(to)}にする`, method: 'POST', path: doPath('crm.move', { site: site.id, id: c.id, to }),
    ...(to === 'done' ? { confirm: { title: '成約にしますか？', text: 'あとから、ほかの状態に戻せます。', ok: '成約にする' } } : {}),
  });
  const items: Row[] = shown.slice(from, from + PAGE).map((c) => {
    const late = overdue(c, e.now);
    const soon = !late && !!c.crm_followup_at && tokyoYmd(new Date(c.crm_followup_at)) === today;
    return {
      id: c.id, title: c.name || '（お名前なし）',
      sub: oneLine(c.message, 60) || undefined,
      meta: shortTime(c.created_at),
      ...(late ? { badge: { text: '期限を過ぎています', tone: 'solid' as const } } : soon ? { badge: { text: '今日まで', tone: 'soft' as const } } : c.crm_followup_at ? { badge: { text: `連絡 ${shortTime(c.crm_followup_at).split(' ')[0]}`, tone: 'line' as const } } : {}),
      unread: c.read === false,
      open: toScreen('hp.contact', { site: site.id, id: c.id }),
      ...(write ? { actions: STAGES.filter((s) => s.value !== stage).map((s) => move(c, s.value)) } : {}),
    };
  });
  blocks.push({
    type: 'list', id: 'crm', items,
    next: from + PAGE < shown.length ? String(from + PAGE) : null,
    empty: all.length ? `「${stageLabel(stage)}」の問い合わせは、ありません。` : '問い合わせは、まだありません。サイトのフォームから届くと、ここにならびます。',
  });
  blocks.push({ type: 'note', tone: 'info', text: '行を開くと、内容を読む・メールで返信する・メモを残す・次に連絡する日を決めることができます。状態は「問い合わせ」の画面と同じもので、「完了」は、ここでは「成約」と出ます。' });
  return { screen: 'hp.crm', title: ROSTER_NAME, sub: site.name, blocks };
}

/* ── メール（ニュースレター） ── */
type Subscriber = { id: string; email: string; name: string | null; subscribed_at: string; unsubscribed_at: string | null };
type Campaign = { id: string; subject: string; variant: string | null; sent_count: number | null; failed_count: number | null; open_count: number | null; click_count: number | null; created_at: string };
const SEGMENTS: Array<{ value: string; label: string; in: (ageMs: number) => boolean }> = [
  { value: 'all', label: '全員', in: () => true },
  { value: 'new', label: 'この 30 日に登録した人', in: (a) => a >= 0 && a <= 30 * 86_400_000 },
  { value: 'mid', label: '登録から 30〜90 日の人', in: (a) => a > 30 * 86_400_000 && a <= 90 * 86_400_000 },
  { value: 'veteran', label: '登録から 90 日より長い人', in: (a) => a > 90 * 86_400_000 },
];

async function subscribersOf(e: Env, site: string): Promise<Subscriber[]> {
  const r = await e.api('GET', `/api/newsletter/${site}/subscribers`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '登録者を読み込めませんでした');
  return Array.isArray(d.subscribers) ? d.subscribers as Subscriber[] : [];
}
async function campaignsOf(e: Env, site: string): Promise<Campaign[]> {
  const r = await e.api('GET', `/api/newsletter/campaigns?siteId=${site}`);
  if (r.status === 403 || r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '送信履歴を読み込めませんでした');
  return Array.isArray(d.campaigns) ? d.campaigns as Campaign[] : [];
}
async function pausedOf(e: Env, site: string): Promise<boolean> {
  const r = await e.api('GET', `/api/newsletter/settings?siteId=${site}`);
  return need(r, '配信設定を読み込めませんでした').paused === true;
}
const campaignTitle = (c: Campaign, ab: boolean) => `${c.subject || '（件名なし）'}${ab && c.variant ? `（${c.variant}）` : ''}`;

async function newsletterScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const view = e.params.view === 'subs' ? 'subs' : 'home';
  const write = canWrite(e.ctx);
  const admin = isAdmin(e.ctx);
  const blocks: Block[] = [];
  const subs = await subscribersOf(e, site.id);
  const active = subs.filter((s) => !s.unsubscribed_at);
  blocks.push({ type: 'tabs', key: 'view', value: view, options: [{ value: 'home', label: '送信・履歴' }, { value: 'subs', label: `登録者（${active.length}）` }] });
  blocks.push(...placeNote(e, site, 'newsletter'));

  if (view === 'subs') {
    const state = e.params.state === 'unsub' || e.params.state === 'all' ? e.params.state : 'active';
    const q = (e.params.q ?? '').trim().toLowerCase();
    const shown = subs
      .filter((s) => state === 'all' || (state === 'active') === !s.unsubscribed_at)
      .filter((s) => !q || `${s.email} ${s.name ?? ''}`.toLowerCase().includes(q));
    const from = Math.max(0, Number.parseInt(e.params.before ?? '0', 10) || 0);
    const items: Row[] = shown.slice(from, from + PAGE).map((s) => ({
      id: s.id, title: s.email,
      sub: [s.name || null, `登録 ${longDate(s.subscribed_at)}`].filter(Boolean).join('・'),
      badge: s.unsubscribed_at ? { text: '解除済み', tone: 'line' as const } : { text: '届きます', tone: 'soft' as const },
      ...(write && !s.unsubscribed_at ? { actions: [{ label: '解除する', style: 'danger' as const, method: 'DELETE' as const, path: doPath('newsletter.unsubscribe', { site: site.id, id: s.id }),
        confirm: { title: '配信を解除しますか？', text: `${s.email} への配信を止めます。解除したあとは、ここから元に戻せません（本人がもう一度登録すると、再開します）。`, ok: '解除する' } }] } : {}),
    }));
    blocks.push({
      type: 'list', id: 'subs', items,
      next: from + PAGE < shown.length ? String(from + PAGE) : null,
      filters: [{ key: 'state', label: '登録の状態', value: state, options: [
        { value: 'active', label: `届く人（${active.length}）` }, { value: 'unsub', label: `解除した人（${subs.length - active.length}）` }, { value: 'all', label: `全員（${subs.length}）` }] }],
      search: { key: 'q', placeholder: 'メールアドレス・お名前', value: e.params.q ?? '' },
      empty: subs.length ? '条件に合う登録者は、いません。' : '登録者は、まだいません。サイトの「メールの登録」から登録した人が、ここにならびます。',
      ...(write && site.published ? { add: {
        label: '登録者を追加', method: 'POST' as const, path: doPath('newsletter.subscribe', { site: site.id }),
        input: [
          { key: 'email', label: 'メールアドレス', type: 'text' as const, input: 'email' as const, required: true, max: 254, placeholder: 'name@example.com', help: '配信を希望した方だけを追加してください。' },
          { key: 'name', label: 'お名前', type: 'text' as const, max: 100 },
        ],
      } } : {}),
    });
    return { screen: 'hp.newsletter', title: 'メール', sub: site.name, blocks };
  }

  const [campaigns, paused] = await Promise.all([campaignsOf(e, site.id), pausedOf(e, site.id)]);
  if (paused) {
    blocks.push({ type: 'note', tone: 'warn', text: '配信が一時停止中です。',
      ...(write ? { action: { label: '配信を再開する', method: 'POST' as const, path: doPath('newsletter.pause', { site: site.id, to: 'off' }) } } : {}) });
  }
  blocks.push({ type: 'stats', items: [
    { label: 'メールが届く人', value: count(active.length) },
    { label: '解除した人', value: count(subs.length - active.length) },
  ] });
  const top: Action[] = [];
  if (admin && !paused) top.push({ label: 'メールを書く', style: 'primary', open: toScreen('hp.newsletter.compose', { site: site.id }) });
  if (write && !paused) {
    top.push({ label: '配信を一時停止する', method: 'POST', path: doPath('newsletter.pause', { site: site.id, to: 'on' }),
      confirm: { title: '本当に一時停止しますか？', text: '再開するまで、このサイトから一斉のメールを送れなくなります。', ok: '停止する' } });
  }
  if (top.length) blocks.push({ type: 'buttons', items: top });
  if (!admin) blocks.push({ type: 'note', tone: 'info', text: 'お客さまへ一斉に送るのは、会社の管理者だけができます。' });
  // 同じ送信の A・B は、件名に（A）（B）を付けて並べる
  const sameTime = new Map<string, number>();
  for (const c of campaigns) sameTime.set(c.created_at.slice(0, 16), (sameTime.get(c.created_at.slice(0, 16)) ?? 0) + 1);
  blocks.push({
    type: 'list', id: 'campaigns', title: '送信履歴',
    items: campaigns.map((c) => ({
      id: c.id, title: campaignTitle(c, (sameTime.get(c.created_at.slice(0, 16)) ?? 0) > 1),
      sub: `${shortTime(c.created_at)}・${count(c.sent_count ?? 0)}件に送信${c.failed_count ? `・失敗 ${count(c.failed_count)}件` : ''}`,
      meta: `開封 ${pct(c.open_count ?? 0, c.sent_count ?? 0)}`,
      open: toScreen('hp.newsletter.campaign', { site: site.id, id: c.id }),
    })),
    empty: 'まだメールを送っていません。送ると、開いた人とリンクを押した人の割合が、ここに出ます。',
  });
  return { screen: 'hp.newsletter', title: 'メール', sub: site.name, blocks };
}

async function campaignScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  if (!isUuid(e.params.id)) throw notFound('この送信は、見つかりませんでした。');
  const c = (await campaignsOf(e, site.id)).find((x) => x.id === e.params.id);
  if (!c) throw notFound('この送信は、見つかりませんでした。');
  const sent = c.sent_count ?? 0;
  const failed = c.failed_count ?? 0;
  return {
    screen: 'hp.newsletter.campaign', title: '送信の結果', sub: shortTime(c.created_at),
    blocks: [
      { type: 'kv', rows: [
        { label: '件名', value: c.subject || '（件名なし）' },
        ...(c.variant && c.variant !== 'A' ? [{ label: '件名の比べ', value: '件名 B（もう 1 つの件名）' }] : []),
        { label: '送信日時', value: c.created_at, kind: 'datetime' as const },
        { label: '送信', value: `${count(sent)}件${failed ? `（失敗 ${count(failed)}件）` : ''}` },
      ] },
      { type: 'stats', items: [
        { label: '開いた人', value: pct(c.open_count ?? 0, sent), hint: `${count(c.open_count ?? 0)}件` },
        { label: 'リンクを押した人', value: pct(c.click_count ?? 0, sent), hint: `${count(c.click_count ?? 0)}件` },
        { label: '届いた割合', value: pct(sent, sent + failed) },
      ] },
      { type: 'note', tone: 'info', text: '数は、送ったあと少しずつ増えます。「開いた人」は、メールの画像を表示した人だけを数えます。' },
    ],
  };
}

type Draft = { segment: string; subject: string; ab: boolean; subjectB: string; body: string };
async function composeScreen(e: Env, o: { draft?: Draft; note?: string } = {}): Promise<Screen> {
  const site = await siteSummary(e);
  const admin = isAdmin(e.ctx);
  const [subs, paused] = await Promise.all([subscribersOf(e, site.id), pausedOf(e, site.id)]);
  const active = subs.filter((s) => !s.unsubscribed_at);
  const now = e.now.getTime();
  const v = o.draft ?? { segment: 'all', subject: '', ab: false, subjectB: '', body: '' };
  const countIn = (seg: typeof SEGMENTS[number]) => active.filter((s) => seg.in(now - Date.parse(s.subscribed_at))).length;
  const blocks: Block[] = [];
  if (o.note) blocks.push({ type: 'note', tone: 'ok', text: o.note });
  if (!admin) blocks.push({ type: 'note', tone: 'info', text: 'お客さまへ一斉に送るのは、会社の管理者だけができます。' });
  if (paused) blocks.push({ type: 'note', tone: 'warn', text: 'このサイトからのメールは、いま止めています。「メール」の画面から再開できます。' });
  if (!active.length) blocks.push({ type: 'note', tone: 'info', text: '登録者は、まだいません。サイトの「メールの登録」から登録した人が、ここにならびます。' });
  // 送る前の確かめが出せるアプリ（画面の記述の版 2 から）にだけ、送信を出す。古いアプリでは、押すとそのまま送られてしまうため
  const fresh = (e.ver ?? 1) >= 2;
  if (!fresh) blocks.push({ type: 'note', tone: 'warn', text: 'この画面から送るには、アプリを最新の版に更新してください。' });
  const can = admin && !paused && active.length > 0 && fresh;
  const fields: Field[] = [
    { key: 'segment', label: '送る相手', type: 'select', value: v.segment, required: true, options: [...SEGMENTS.map((s) => ({ value: s.value, label: `${s.label}（${countIn(s)}件）` })), { value: 'me', label: '自分だけ（送る前の確かめ）' }], readonly: !can,
      help: '送る前に「自分だけ」で 1 通送ると、届いたときの見え方を確かめられます。' },
    { key: 'subject', label: '件名', type: 'text', value: v.subject, required: true, max: 200, placeholder: '例：年末年始の営業について', readonly: !can },
    { key: 'ab', label: '件名を 2 つ用意して、比べる', type: 'toggle', value: v.ab, readonly: !can, help: '半分ずつの方に、別の件名で送ります。どちらが多く開かれたかを、あとで見られます。' },
    { key: 'subjectB', label: 'もう 1 つの件名', type: 'text', value: v.subjectB, max: 200, placeholder: '例：12/29〜1/3 はお休みです', show_if: { key: 'ab', in: ['true'] }, readonly: !can },
    { key: 'body', label: '本文', type: 'textarea', value: v.body, required: true, max: 100_000, placeholder: 'いつもありがとうございます。', readonly: !can, help: 'URL（https://…）は、押せるリンクになります。押された数は「送信の結果」に出ます。' },
  ];
  blocks.push({
    type: 'form', id: 'compose', title: 'お知らせのメール', fields, unsaved: 'まだ送信していません。',
    // rid：この画面の送信のしるし。通信が切れて押し直しても、同じ人に 2 通届かない（API が同じしるしを 1 回として扱う）
    ...(can ? { submit: { label: '送信内容を確認する', method: 'POST' as const, path: doPath('newsletter.send', { site: site.id, rid: randomUUID() }),
      confirm: { title: '送信内容の確認', text: '選んだ相手に、このメールを送ります。送ったあとは、取り消せません。', ok: '送る', show: ['segment', 'subject', 'subjectB', 'body'] } } } : {}),
  });
  blocks.push({ type: 'note', tone: 'info', text: 'メールの下には、配信停止のリンクが自動で付きます。' });
  return { screen: 'hp.newsletter.compose', title: 'メールを書く', sub: site.name, blocks };
}

/* ── シーケンス（ステップ配信） ── */
type Step = { delay: number; subject: string; body: string };
type Sequence = { id: string; name: string; trigger: string; steps: Step[]; active: boolean; enrolledCount: number; sentCount: number; lastSentAt: string | null; createdAt: string };
const TRIGGERS = (Object.keys(SEQUENCE_TRIGGERS) as SequenceTrigger[]).map((value) => ({ value, label: SEQUENCE_TRIGGERS[value] }));
const triggerLabel = (t: string) => TRIGGERS.find((x) => x.value === t)?.label ?? t;
const SEQ_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** 何も無いところから作るときの、はじめの 1 通 */
const BLANK_STEPS: Step[] = [{ delay: 0, subject: '', body: '{{name}}様\n\n' }];
const delayText = (h: number) => (h === 0 ? 'すぐ' : h % 24 === 0 ? `${h / 24}日後` : `${h}時間後`);

/** templates：よく使う形（お店の名前や予約のページを入れた文）・schedule：予約表で受けているか・linked：お問い合わせの欄を LARUbot とつないでいるか */
type SequenceView = { list: Sequence[]; templates: SequenceTemplate[]; schedule: boolean; linked: boolean };
async function sequenceView(e: Env, site: string): Promise<SequenceView> {
  const r = await e.api('GET', `/api/sequences?siteId=${site}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '読み込めませんでした。時間をおいて、もう一度お試しください。');
  return { list: Array.isArray(d.sequences) ? d.sequences as Sequence[] : [], templates: Array.isArray(d.templates) ? d.templates as SequenceTemplate[] : [], schedule: d.schedule === true, linked: d.linked === true };
}
const sequencesOf = async (e: Env, site: string): Promise<Sequence[]> => (await sequenceView(e, site)).list;
/** そのきっかけで知っておくこと（Web の画面と同じ） */
function sequenceNotes(trigger: string, v: Pick<SequenceView, 'schedule' | 'linked'>, site: string): Block[] {
  if (trigger === 'visit') return [
    ...(v.schedule ? [] : [{ type: 'note' as const, tone: 'warn' as const, text: '「空いている時間から選んでもらう」予約の受け付けを始めると、動きます。', action: { label: '予約を開く', open: toScreen('hp.booking', { site }) } }]),
    { type: 'text', title: '来店の次の日に送るメール', text: ['・予約の終わった次の日の、朝 10 時ごろに送ります。1 通目のお礼は、同じ方には 30 日に 1 回までです', '・取り消した予約には送りません。ご来店が無かったときは、その日のうちに、予約を取り消してください', '・2 通目からは、次の予約が入った方には送りません'].join('\n') },
  ];
  if (trigger === 'booking') return [{ type: 'text', title: '予約が入ったときに送るメール', text: ['・ご予約の確認のメールは、別に届きます。行き方や持ち物など、確認と重ならないことを書いてください', '・予約が取り消されたら、残りのメールは止まります'].join('\n') }];
  if (trigger === 'contact_form' && v.linked) return [{ type: 'note', tone: 'warn', text: 'お問い合わせの欄を LARUbot とつないでいるので、届いた方へのお返事は、LARUbot の「自動のお返事」が送ります。この自動メールは動きません。' }];
  return [];
}
async function sequenceOf(e: Env, site: string, list?: Sequence[]): Promise<Sequence> {
  if (!SEQ_ID.test(e.params.id ?? '')) throw notFound('この自動メールは、見つかりませんでした。');
  const s = (list ?? await sequencesOf(e, site)).find((x) => x.id === e.params.id);
  if (!s) throw notFound('この自動メールは、見つかりませんでした（消されたか、別のサイトのものです）。');
  return s;
}

async function sequencesScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const [{ list, templates }, plan] = await Promise.all([sequenceView(e, site.id), planOf(e)]);
  const write = canWrite(e.ctx);
  const limit = getSequenceLimit(plan.plan), more = write && limit > 0 && list.length < limit;
  const blocks: Block[] = [];
  if (limit === 0) blocks.push({ type: 'note', tone: 'info', text: '自動で送るメールは、Lite 以上のプランで使えます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  else if (list.length >= limit) blocks.push({ type: 'note', tone: 'info', text: `いまのプランで作れるのは、${limit} 件までです。` });
  blocks.push({
    type: 'list', id: 'sequences', title: '作ったメール',
    items: list.map((s) => ({
      id: s.id, title: s.name,
      sub: [triggerLabel(s.trigger), s.steps.map((x, i) => (i === 0 && s.trigger === 'visit' ? '次の日' : delayText(x.delay))).join(' → '), `送っている途中 ${count(s.enrolledCount)}人`].join('・'),
      meta: s.sentCount ? `送信 ${count(s.sentCount)}通` : undefined,
      badge: s.active ? { text: '動いています', tone: 'soft' as const } : { text: '止めています', tone: 'line' as const },
      open: toScreen('hp.sequence', { site: site.id, id: s.id }),
    })),
    empty: 'まだありません。問い合わせや予約のあとに、お礼やご案内のメールを自動で送れます。',
    ...(more ? { add: { label: '何も無いところから作る', open: toScreen('hp.sequence', { site: site.id, id: 'new' }) } } : {}),
  });
  if (more && templates.length) blocks.push({ type: 'list', id: 'templates', title: 'よく使う形から作る', items: templates.map((t) => ({ id: t.trigger, title: t.name, sub: t.hint, open: toScreen('hp.sequence', { site: site.id, id: 'new', from: t.trigger }) })) });
  blocks.push({
    type: 'text', title: 'しくみ',
    text: ['決めたとき（予約が入った・来店の次の日など）になると、決めた順にメールを送ります', '同じきっかけのものが 2 つ動いているときは、上のものだけを送ります', '「自分で選んだ人に送る」は、開いてお客さまを選ぶと送り始めます', 'うまく送れなかったときは、時間をおいて 5 回まで送り直します'].map((s) => `・${s}`).join('\n'),
  });
  return { screen: 'hp.sequences', title: '自動で送るメール', sub: site.name, blocks };
}

async function sequenceScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const creating = e.params.id === 'new';
  const view = await sequenceView(e, site.id);
  const s = creating ? null : await sequenceOf(e, site.id, view.list);
  const from = creating ? view.templates.find((t) => t.trigger === e.params.from) ?? null : null;
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  if (s) {
    blocks.push({ type: 'kv', rows: [
      { label: '状態', value: s.active ? '動いています' : '止めています', kind: 'badge' },
      { label: '送っている途中', value: `${count(s.enrolledCount)}人` },
      { label: '送信済み', value: `${count(s.sentCount)}通` },
      ...(s.lastSentAt ? [{ label: '最後の送信', value: s.lastSentAt, kind: 'datetime' as const }] : []),
    ] });
    if (s.sentCount === 0) {
      blocks.push(s.active && s.enrolledCount > 0
        ? { type: 'note', tone: 'warn', text: 'まだ 1 通も送っていません。30 分ほどたっても変わらないときは、アカウントの画面の「お問い合わせ」からご連絡ください。' }
        : { type: 'note', tone: 'info', text: 'まだ 1 通も送っていません。' });
    }
    if (write) {
      const acts: Action[] = [{ label: s.active ? '止める' : '動かす', style: s.active ? 'secondary' : 'primary', method: 'POST', path: doPath('sequences.active', { site: site.id, id: s.id, to: s.active ? 'off' : 'on' }) }];
      if (s.active) {
        const people = (await contactsOf(e, site.id)).filter((c) => c.email && EMAIL.test(c.email)).slice(0, 100);
        if (people.length) {
          acts.push({ label: 'お客さまを選んで送る', method: 'POST', path: doPath('sequences.enroll', { site: site.id, id: s.id }),
            input: [{ key: 'contact', label: '送る相手', type: 'select', required: true, value: null,
              options: people.map((c) => ({ value: c.id, label: `${c.name || '（お名前なし）'}（${c.email}）`.slice(0, 80) })) }] });
        }
      }
      blocks.push({ type: 'buttons', items: acts });
      if (!s.active) blocks.push({ type: 'note', tone: 'info', text: '「動かす」を押すと、送り始めます。お客さまを選んで送ることもできます。' });
    }
  }
  const steps = s?.steps ?? from?.steps ?? BLANK_STEPS, trigger = s?.trigger ?? from?.trigger ?? 'manual';
  blocks.push(...sequenceNotes(trigger, view, site.id));
  blocks.push({
    type: 'form', id: 'sequence', title: creating ? '自動で送るメール' : '内容',
    fields: [
      { key: 'name', label: '名前（お客さまには見えません）', type: 'text', value: s?.name ?? from?.name ?? '', required: true, max: 100, placeholder: '例：来店のお礼', readonly: !write },
      { key: 'trigger', label: 'いつ送り始めるか', type: 'select', value: trigger, required: true, options: TRIGGERS, readonly: !write },
      { key: 'steps', label: '送るメール（上から順に）', type: 'repeat', item_label: 'メール', add_label: 'メールを足す', min: 1, max: 20, readonly: !write,
        help: '1 通目は、すぐに（来店の次の日に送るものは、朝 10 時ごろに）送ります。2 通目からは、前のメールの何日後かを入れます。文の中の {{name}} は、お客さまのお名前に替わります。予約のページや口コミの URL だけの行は、ボタンになって届きます。メールの下には、お店の名前・電話番号・住所と、「このお知らせを止める」が付きます。',
        value: steps.map((x) => ({ ...(x.delay > 0 && x.delay % 24 === 0 ? { delay: x.delay / 24, unit: 'day' } : { delay: x.delay, unit: 'hour' }), subject: x.subject, body: x.body })),
        fields: [
          { key: 'delay', label: '前のメールの、どれくらい後か（2 通目から）', type: 'number', min: 0, max: 8760, step: 1 },
          { key: 'unit', label: '単位', type: 'select', value: 'day', options: [{ value: 'day', label: '日後' }, { value: 'hour', label: '時間後' }] },
          { key: 'subject', label: '件名', type: 'text', required: true, max: 200 },
          { key: 'body', label: '本文', type: 'textarea', required: true, max: 50_000, placeholder: '{{name}}様' },
        ] },
    ],
    ...(write ? { submit: creating
      ? { label: '作る', method: 'POST' as const, path: doPath('sequences.create', { site: site.id }) }
      : { label: '保存する', method: 'PATCH' as const, path: doPath('sequences.update', { site: site.id, id: s!.id }) } } : {}),
  });
  if (s && write) {
    blocks.push({ type: 'buttons', items: [{ label: '削除', style: 'danger', method: 'DELETE', path: doPath('sequences.delete', { site: site.id, id: s.id }), then: 'back',
      confirm: { title: '削除しますか？', text: `「${oneLine(s.name, 40)}」を削除します。まだ送っていないメールは、送られなくなります。`, ok: '削除する' } }] });
  }
  return { screen: 'hp.sequence', title: creating ? '自動で送るメールを作る' : s!.name, sub: s ? triggerLabel(s.trigger) : undefined, blocks };
}

function sequenceBody(e: OpEnv): { name: string; trigger: string; steps: Step[] } {
  const name = (vText(e.values, 'name') ?? '').trim();
  if (!name) throw fieldError('name', '名前を入れてください。');
  if (name.length > 100) throw fieldError('name', '100 字までです。');
  const trigger = vText(e.values, 'trigger') ?? 'contact_form';
  if (!isSequenceTrigger(trigger)) throw fieldError('trigger', 'いつ送り始めるかを選んでください。');
  const rows = vItems(e.values, 'steps') ?? [];
  if (rows.length < 1 || rows.length > 20) throw fieldError('steps', 'メールは、1〜20 通にしてください。');
  const steps = rows.map((row, i) => {
    const subject = (typeof row.subject === 'string' ? row.subject : '').trim();
    const body = (typeof row.body === 'string' ? row.body : '').trim();
    if (!subject || subject.length > 200) throw fieldError('steps', `${i + 1} 通目の件名を確かめてください。`);
    if (!body || body.length > 50_000) throw fieldError('steps', `${i + 1} 通目の本文を確かめてください。`);
    // 1 通目は、いつも即時
    const raw = i === 0 ? 0 : row.delay === null || row.delay === undefined || row.delay === '' ? NaN : row.delay, hours = typeof raw === 'number' ? raw * (i > 0 && row.unit === 'day' ? 24 : 1) : NaN;
    if (!Number.isInteger(hours) || hours < 0 || hours > 8760) throw fieldError('steps', `${i + 1} 通目を、前のメールのどれくらい後に送るかを入れてください（1 年まで）。`);
    return { delay: hours, subject, body };
  });
  return { name, trigger, steps };
}

/* ── 会員管理 ── */
type Member = { id: string; email: string; name: string | null; plan: string | null; status: string | null; created_at: string | null };
const paid = (m: Member) => !!m.plan && m.plan !== 'free';

async function membersOf(e: Env, site: string): Promise<Member[]> {
  const r = await e.api('GET', `/api/hp/members/manage?siteId=${site}`);
  if (r.status === 403 || r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '会員を読み込めませんでした');
  return Array.isArray(d.members) ? d.members as Member[] : [];
}
async function membersScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const members = await membersOf(e, site.id);
  const admin = isAdmin(e.ctx);
  const q = (e.params.q ?? '').trim().toLowerCase();
  const shown = members.filter((m) => !q || `${m.email} ${m.name ?? ''}`.toLowerCase().includes(q));
  const from = Math.max(0, Number.parseInt(e.params.before ?? '0', 10) || 0);
  const blocks: Block[] = [];
  blocks.push({ type: 'stats', items: [{ label: '会員数', value: count(members.length) }, { label: '有料会員', value: count(members.filter(paid).length) }] });
  blocks.push(...placeNote(e, site, 'member-gate'));
  blocks.push({
    type: 'list', id: 'members',
    items: shown.slice(from, from + PAGE).map((m) => ({
      id: m.id, title: m.email,
      sub: [m.name || null, m.created_at ? `登録 ${longDate(m.created_at)}` : null].filter(Boolean).join('・') || undefined,
      badge: paid(m) ? { text: '有料', tone: 'soft' as const } : { text: '無料', tone: 'line' as const },
      ...(admin ? { actions: [{ label: '削除する', style: 'danger' as const, method: 'DELETE' as const, path: doPath('members.delete', { site: site.id, id: m.id }),
        confirm: { title: 'この会員を削除しますか？', text: `${m.email} を削除します。会員限定のページに入れなくなります。元に戻せません。`, ok: '削除する' } }] } : {}),
    })),
    next: from + PAGE < shown.length ? String(from + PAGE) : null,
    search: { key: 'q', placeholder: 'メール・名前', value: e.params.q ?? '' },
    empty: members.length ? '条件に合う会員は、いません。' : '会員は、まだいません。サイトの「会員限定」から登録した人が、ここにならびます。',
  });
  if (members.length >= 1000) blocks.push({ type: 'note', tone: 'info', text: '新しい 1000 人までを出しています。' });
  return { screen: 'hp.members', title: '会員管理', sub: site.name, blocks };
}

/* ── 操作 ── */
const ops: Module['ops'] = {
  'crm.move': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      if (!isUuid(e.params.id)) throw notFound('この問い合わせは、見つかりませんでした。');
      const c = (await contactsOf(e, site)).find((x) => x.id === e.params.id);
      if (!c) throw notFound('この問い合わせは、見つかりませんでした（消されたか、別のサイトのものです）。');
      const to = STAGES.find((s) => s.value === e.params.to)?.value;
      if (!to) throw invalid('対応状態を確かめてください。');
      need(await e.api('PATCH', '/api/contacts', { id: c.id, crm_status: to }), '保存できませんでした。通信状況を確かめて、もう一度お試しください。');
      return { message: to === 'done' ? `${c.name || 'この問い合わせ'} を「成約」にしました。` : `「${stageLabel(to)}」にしました。` };
    },
  },
  'newsletter.pause': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      if (e.params.to !== 'on' && e.params.to !== 'off') throw invalid('配信の状態を確かめてください。');
      const paused = e.params.to === 'on';
      need(await e.api('POST', '/api/newsletter/settings', { siteId: site.id, paused }), paused ? '配信を停止できませんでした' : '配信を再開できませんでした');
      return { message: paused ? '配信を一時停止しました。' : '配信を再開しました。' };
    },
  },
  'newsletter.unsubscribe': {
    method: 'DELETE',
    async run(e) {
      const site = await siteSummary(e);
      if (!isUuid(e.params.id)) throw notFound('この登録者は、見つかりませんでした。');
      const s = (await subscribersOf(e, site.id)).find((x) => x.id === e.params.id);
      if (!s) throw notFound('この登録者は、見つかりませんでした。');
      if (s.unsubscribed_at) return { message: 'この登録者は、解除済みです。' };
      need(await e.api('DELETE', `/api/newsletter/${site.id}/subscribers`, { email: s.email }), '配信を解除できませんでした。まだ、メールが届く状態です。');
      return { message: '配信を解除しました。' };
    },
  },
  'newsletter.subscribe': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const email = (vText(e.values, 'email') ?? '').trim().toLowerCase();
      if (!EMAIL.test(email) || email.length > 254) throw fieldError('email', 'メールアドレスを確認してください');
      const name = (vText(e.values, 'name') ?? '').trim();
      if (name.length > 100) throw fieldError('name', '100 字までです。');
      const r = await e.api('POST', '/api/newsletter/subscribe', { siteId: site.id, email, name });
      if (r.status === 404) throw invalid('登録者を追加できるのは、公開中のサイトだけです。');
      need(r, '登録者を追加できませんでした');
      return { message: `${email} を追加しました。` };
    },
  },
  'newsletter.send': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      if ((e.ver ?? 1) < 2) throw invalid('この画面から送るには、アプリを最新の版に更新してください。');
      if (!isUuid(e.params.rid)) throw invalid('画面を読み込み直してから、もう一度お試しください。');
      const subject = (vText(e.values, 'subject') ?? '').trim();
      if (!subject) throw fieldError('subject', '件名を入れてください。');
      if (subject.length > 200) throw fieldError('subject', '200 字までです。');
      const body = (vText(e.values, 'body') ?? '').trim();
      if (!body) throw fieldError('body', '本文を入れてください。');
      if (body.length > 100_000) throw fieldError('body', '100000 字までです。');
      const segment = vText(e.values, 'segment') ?? 'all';
      if (segment !== 'me' && !SEGMENTS.some((s) => s.value === segment)) throw fieldError('segment', '送る相手を選んでください。');
      const ab = vBool(e.values, 'ab') === true;
      const subjectB = ab ? (vText(e.values, 'subjectB') ?? '').trim() : '';
      if (ab && !subjectB) throw fieldError('subjectB', 'もう 1 つの件名も入れてください。');
      if (subjectB.length > 200) throw fieldError('subjectB', '200 字までです。');
      // 自分だけに 1 通：書いた内容を残したまま、同じ画面に戻る（送る相手は「全員」に戻す）
      if (segment === 'me') {
        const t = await e.api('POST', '/api/newsletter/send', { siteId: site.id, requestId: e.params.rid, subject, body, test: true });
        if (!t.ok) throw failFrom(t, '確かめのメールを送れませんでした。時間をおいて、もう一度お試しください。');
        const note = `${t.data?.to ?? 'ご自分のメールアドレス'} に、確かめのメールを送りました。登録した方には、まだ送っていません。`;
        return { message: '自分だけに送りました。', screen: await composeScreen(e, { draft: { segment: 'all', subject, ab, subjectB, body }, note }) };
      }
      const r = await e.api('POST', '/api/newsletter/send', { siteId: site.id, requestId: e.params.rid, subject, body, segment, ...(subjectB ? { subjectB } : {}) });
      if (!r.ok) throw failFrom(r, '送れませんでした。時間をおいて、もう一度お試しください。');
      const d = r.data ?? {};
      const sent = Number(d.sent) || 0;
      const failed = Number(d.failed) || 0, off = Number(d.stopped) || 0;
      // 送ったあとは、前の画面（メール）へ戻る
      const quiet = off ? `\nLARUbot のメールで配信を止めた方 ${count(off)}人には、送っていません。` : '';
      if (!sent && !failed) return { message: `送る相手が、いませんでした（0件）。${quiet}`, back: true };
      const groups = subjectB ? `（件名 A ${Number(d.groups?.A) || 0}件・件名 B ${Number(d.groups?.B) || 0}件）` : '';
      return { message: `${count(sent)}件に送信しました${groups}${failed ? `・${count(failed)}件は送れませんでした` : ''}${quiet}`, back: true };
    },
  },
  'sequences.create': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const b = sequenceBody(e);
      const r = await e.api('POST', '/api/sequences', { siteId: site.id, ...b });
      if (!r.ok) throw failFrom(r, '作れませんでした。時間をおいて、もう一度お試しください。');
      const id = r.data?.sequence?.id;
      return { message: '作りました。', ...(typeof id === 'string' && SEQ_ID.test(id) ? { open: toScreen('hp.sequence', { site: site.id, id }) } : {}) };
    },
  },
  'sequences.update': {
    method: 'PATCH',
    async run(e) {
      const site = siteIdOf(e);
      const s = await sequenceOf(e, site);
      need(await e.api('PATCH', `/api/sequences?siteId=${site}&sequenceId=${encodeURIComponent(s.id)}`, sequenceBody(e)), '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '保存しました。' };
    },
  },
  'sequences.active': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const s = await sequenceOf(e, site);
      if (e.params.to !== 'on' && e.params.to !== 'off') throw invalid('配信の状態を確かめてください。');
      const active = e.params.to === 'on';
      need(await e.api('PATCH', `/api/sequences?siteId=${site}&sequenceId=${encodeURIComponent(s.id)}`, { active }), '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: active ? '動かしました。' : '止めました。' };
    },
  },
  'sequences.enroll': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const s = await sequenceOf(e, site);
      const contact = vText(e.values, 'contact') ?? '';
      if (!isUuid(contact)) throw fieldError('contact', '送る相手を選んでください。');
      // このサイトの問い合わせの人か
      if (!(await contactsOf(e, site)).some((c) => c.id === contact)) throw fieldError('contact', '送る相手を確かめてください。');
      const r = await e.api('POST', '/api/sequences/enroll', { siteId: site, sequenceId: s.id, contactId: contact });
      if (r.status === 409) throw fieldError('contact', 'この方には、もう送り始めています。');
      need(r, '送り始められませんでした。時間をおいて、もう一度お試しください。');
      return { message: '送り始めました。' };
    },
  },
  'sequences.delete': {
    method: 'DELETE',
    async run(e) {
      const site = siteIdOf(e);
      const s = await sequenceOf(e, site);
      need(await e.api('DELETE', `/api/sequences?siteId=${site}&sequenceId=${encodeURIComponent(s.id)}`), '削除できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '削除しました。' };
    },
  },
  'members.delete': {
    method: 'DELETE',
    async run(e) {
      const site = await siteSummary(e);
      if (!isUuid(e.params.id)) throw notFound('会員が見つかりません');
      const m = (await membersOf(e, site.id)).find((x) => x.id === e.params.id);
      if (!m) throw notFound('会員が見つかりません');
      need(await e.api('DELETE', `/api/hp/members/manage?siteId=${site.id}&memberId=${m.id}`), '会員を削除できませんでした');
      return { message: `${m.email} を削除しました。` };
    },
  },
};

export const customersModule: Module = {
  screens: {
    'hp.crm': crmScreen, 'hp.newsletter': newsletterScreen, 'hp.newsletter.campaign': campaignScreen, 'hp.newsletter.compose': composeScreen,
    'hp.sequences': sequencesScreen, 'hp.sequence': sequenceScreen, 'hp.members': membersScreen,
  },
  ops,
};
