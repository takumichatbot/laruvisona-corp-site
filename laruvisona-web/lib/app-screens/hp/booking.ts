/*
  HP：予約管理（Web の /laruHP/booking/schedule＝components/scheduling/ScheduleManager と同じ仕事）。2026-12-17
  ・予約一覧：カレンダー（日ごとの予約の数）→ その日の予約 → 1 件（連絡先・日時変更・キャンセル）。最近の変更と、通知の再送
  ・受付の設定：受付ルール・営業時間・担当者・部屋と設備・メニュー（Web は 1 枚の長い画面。アプリは、まとまりごとの画面に分けて、その場で保存する）
  ・お店の人が入れる：電話・店頭の予約（ほかの予約と重なる時間には入らない）と、受け付けない時間（2026-12-27）
  ・設置・共有：予約欄をサイトに置く・公開と受付の状態・お客さま向けの予約 URL と QR コード
  読み書きは、今ある API（/api/sites/[id]/schedule・schedule/slots・schedule/payments）をそのまま使う。言葉は Web の画面と同じ。
  時刻は、すべて日本の時刻（お店の時刻）。
*/
import { AFTER_CANCEL, KANA, WEEKDAYS, clock, defaultSchedule, defaultWeekly, followHours, jstDay, validDay, viaText, type Person, type Resource, type ScheduleConfig, type Service, type Weekly } from '@/lib/scheduling/config';
import { CALENDAR_WORDS, memberChoices, memberNote, memberValue, type CalendarMembers } from '@/lib/scheduling/calendar-choice';
import { ASK_MAX, COUNT_MAX, GROUP_MAX, PARTY_MAX, PRESETS, SEATS_MAX, TAKE_BY, addResource, applyPreset, bookedPrice, isPreset, menuPrice, presetOf, resourceText, switchTake, takeBy, takeText, type AskItem, type TakeBy } from '@/lib/scheduling/seats';
import { BOOKING_INDUSTRIES, bookingSite, onlyBooking } from '@/lib/scheduling/booking-site';
import type { DayMeeting } from '@/lib/scheduling/day-meetings';
import { seatsReady } from '@/lib/scheduling/seats-ready';
import { bookingPublicUrl, hasSchedule, installSchedule } from '@/lib/scheduling/setup';
import { PAYOUT_ADMIN_ONLY, PAYOUT_BOOKING_CLOSED, PAYOUT_BOOKING_READY, PAYOUT_CONNECT, PAYOUT_RESUME, PAYOUT_TITLE, payoutText } from '@/lib/payout-words';
import { randomUUID } from 'node:crypto';
import type { Block as SiteBlock } from '@/types/laruHP';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import type { ApiResult } from '../internal-api';
import {
  AppFail, doPath, fieldError, invalid, isUuid, notFound, shortTime, toScreen, vBool, vItems, vList, vNum, vText,
  type Action, type Block, type Field, type Row, type Screen, type Values,
} from '../wire';
import { anySite, loadSite, siteIdOf } from './common';
import { openMeetings } from './meeting';

type Appointment = {
  id: string; service_id: string; service_name: string; staff_id: string; staff_name: string; resource_id: string | null; resource_name: string | null;
  starts_at: string; ends_at: string; price: number; name: string; email: string; phone: string | null; status: string; revision: number;
  payment_status: string | null; hold_until: string | null; via?: string; party?: number | null; answers?: Array<{ label: string; value: string }> | null;
};
type Blocked = { id: string; staff_name: string; starts_at: string; ends_at: string; note: string };
type BookingEvent = { id: string; appointment_id: string; revision: number; action: string; created_at: string; notified: boolean | null };
type Loaded = {
  site: { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean; /** ホームページは公開せずに、予約のページだけを出している */ bookingOnly?: true };
  config: ScheduleConfig; version: number; hoursFromSite?: boolean; /** 人数・席の数・聞くこと（DB の用意ができているとき） */ seats?: boolean; day?: string; appointments: Appointment[]; /** LARUbot の「日程調整」で入った打ち合わせ（この日の分） */ meetings?: DayMeeting[]; blocks?: Blocked[]; events: BookingEvent[]; month?: { month: string; days: Record<string, number> };
};

const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const STEPS = [5, 10, 15, 20, 30, 60];
/** 日本の時刻（HH:MM） */
const hm = (iso: string) => clock((Math.floor(new Date(iso).getTime() / 60000) + 540) % 1440);
/** 12月17日（木） */
function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEKDAYS[d.getUTCDay()]}）`;
}
const STATUS: Record<string, string> = { canceled: 'キャンセル', expired: '期限切れ', pending_payment: '支払い待ち' };
const EVENT: Record<string, string> = { created: '予約が入りました', entered: 'お店で予約を入れました', cancel: 'キャンセルがありました', refund: 'キャンセルがあり、返金しました', reschedule: '日時が変わりました', party: '人数が変わりました' };
const statusOf = (a: Appointment) => STATUS[a.status] ?? '確定';
const PAY: Record<string, string> = { paid: '支払い済み', refunded: '返金済み', refund_pending: '返金の手続き中', review: '確認中', pending: '支払い待ち', failed: '支払いできませんでした' };

/** 今ある API の断り：設定の準備ができていない（表がまだ無い）ときは、その文で断る */
function refuse(r: ApiResult, fallback: string): never {
  if (r.status === 503 && r.data?.migrationPending) throw new AppFail(503, 'オンライン予約は、いま準備中です。時間をおいて、もう一度お試しください。', { code: 'migration_pending' });
  throw failFrom(r, fallback);
}
async function load(e: Env, o: { day?: string; month?: string; appointment?: string } = {}): Promise<Loaded> {
  const site = siteIdOf(e);
  const q = new URLSearchParams();
  if (o.day) q.set('day', o.day);
  if (o.appointment) q.set('appointment', o.appointment);
  if (o.month) q.set('month', o.month);
  const r = await e.api('GET', `/api/sites/${site}/schedule${q.size ? `?${q}` : ''}`);
  if (r.status === 404) throw notFound(o.appointment ? 'この予約は、見つかりませんでした（別のサイトのものかもしれません）。' : 'サイトが見つかりませんでした。');
  if (!r.ok) refuse(r, '予約を読み込めませんでした。時間をおいて、もう一度お試しください。');
  return r.data as Loaded;
}
/** 設定を読み、変えて、保存する（版つき。別の画面で変わっていたら、今ある API が断る） */
async function saveConfig(e: Env, change: (c: ScheduleConfig) => ScheduleConfig | void): Promise<Loaded> {
  const d = await load(e);
  const config: ScheduleConfig = structuredClone(d.config);
  const next = change(config) ?? config;
  const r = await e.api('PUT', `/api/sites/${d.site.id}/schedule`, { config: next, version: d.version });
  if (!r.ok) refuse(r, '保存できませんでした。時間をおいて、もう一度お試しください。');
  return { ...d, config: r.data.config as ScheduleConfig, version: Number(r.data.version) };
}

/* ── 予約一覧・受付の設定・設置と共有（1 つの画面を、切り替えて出す） ── */
const TABS = [{ value: 'agenda', label: '予約一覧' }, { value: 'settings', label: '受付の設定' }, { value: 'share', label: '設置・共有' }];

async function bookingScreen(e: Env, o: { message?: string } = {}): Promise<Screen> {
  const tab = TABS.some((t) => t.value === e.params.tab) ? e.params.tab : 'agenda';
  const today = jstDay(e.now);
  const day = validDay(e.params.date) ? e.params.date : today;
  const month = YM.test(e.params.month ?? '') ? e.params.month : day.slice(0, 7);
  const d = await load(e, tab === 'agenda' ? { day, month } : {});
  const write = canWrite(e.ctx);
  const site = d.site.id;
  const blocks: Block[] = [{ type: 'tabs', key: 'tab', label: '予約管理', value: tab, options: TABS }];
  if (o.message) blocks.push({ type: 'note', tone: 'ok', text: o.message });
  const toTab = (t: string) => toScreen('hp.booking', { site, tab: t });

  if (tab === 'agenda') {
    if (d.version === 0) {
      blocks.push({ type: 'note', tone: 'info', title: '予約の受け付けを準備しましょう', text: '営業時間・担当者・メニューなどを決めると、サイトで予約を受け付けられます。',
        ...(write ? { action: { label: '受付の設定へ', style: 'primary' as const, open: toTab('settings') } } : {}) });
    } else {
      blocks.push({ type: 'note', tone: d.config.enabled ? 'ok' : 'warn', title: d.config.enabled ? '予約を受け付けています' : '予約の受け付けを止めています',
        text: d.config.enabled ? 'お客さまは、サイトの予約ページから予約できます。' : '新しい予約は入りません。もう入っている予約は、ここで見たり、キャンセルしたりできます。',
        ...(!d.config.enabled && write ? { action: { label: '受付の設定へ', open: toTab('settings') } } : {}) });
    }
    const counts = d.month?.days ?? {};
    // カレンダー：日ごとの予約の数。お休みの日（曜日のお休み・日を決めた休み）は「休」。入っている予約を見られるように、押せる
    const cells = new Map<string, { date: string; count?: number; state?: string; label?: string }>();
    for (const [date, n] of Object.entries(counts)) cells.set(date, { date, count: n });
    if (d.version > 0) for (const date of closedDays(d.config, month)) { const c = cells.get(date); cells.set(date, c?.count ? { ...c, state: 'closed' } : { date, state: 'closed', label: '休' }); }
    blocks.push({ type: 'calendar', month, today, value: day, open: toScreen('hp.booking', { site, tab: 'agenda' }), days: Array.from(cells.values()) });
    const items: Row[] = d.appointments.map((a) => ({
      id: a.id, title: `${a.name} 様`,
      sub: [`${hm(a.starts_at)}〜${hm(a.ends_at)}`, a.service_name, ...(a.party ? [`${a.party} 名`] : []), bookedPrice(a, d.config.services), ...(viaText(a.via) ? [`${viaText(a.via)}が受けました`] : [])].join('・'),
      meta: [a.staff_name, a.resource_name].filter(Boolean).join(' ／ '),
      badge: { text: statusOf(a), tone: a.status === 'confirmed' || !STATUS[a.status] ? 'soft' : 'line' },
      open: toScreen('hp.appointment', { site, id: a.id, date: day }),
    }));
    // 電話や店頭で受けた予約も、ここから入れる（入れた時間は、サイトの予約でも埋まる）
    const canAdd = write && d.version > 0 && day >= today && d.config.services.length > 0;
    blocks.push({ type: 'list', id: 'appointments', title: `${dayLabel(day)}の予約`, items, empty: 'この日の予約はありません。',
      ...(canAdd ? { add: { label: '予約を入れる（電話・店頭）', open: toScreen('hp.booking.add', { site, date: day }) } } : {}) });
    // 打ち合わせ（LARUbot の「日程調整」で入った分）：同じ日の予定として、ここにも出す。変える・取り消すのは、日程調整の画面で
    if (d.meetings?.length) blocks.push({ type: 'list', id: 'meetings', title: `${dayLabel(day)}の打ち合わせ`, items: d.meetings.map((m) => ({
      id: m.id, title: m.guest ? `${m.guest} 様` : m.title,
      sub: [`${hm(m.starts_at)}〜${hm(m.ends_at)}`, ...(m.guest ? [m.title] : []), m.where, ...(m.ai ? ['AI が受けました'] : [])].filter(Boolean).join('・'),
      ...(m.member ? { meta: m.member } : {}), badge: { text: '打ち合わせ', tone: 'line' as const },
      ...((e.ver ?? 1) >= 4 ? { open: { laru: { service: 'chat' as const, screen: 'bot.meeting', params: { id: m.id } } } } : {}),
    })) });
    const closed = d.blocks ?? [];
    if (closed.length || canAdd) {
      blocks.push({ type: 'list', id: 'blocks', title: '受け付けない時間', empty: '休憩や外の用事などで、予約を入れたくない時間を決められます。',
        items: closed.map((b) => ({
          id: b.id, title: `${hm(b.starts_at)}〜${hm(b.ends_at)}`, sub: [b.staff_name === '全員' && !d.config.staff.length ? 'お店全体' : b.staff_name, b.note].filter(Boolean).join('・'),
          ...(write ? { actions: [{ label: '消す（また受け付ける）', style: 'danger' as const, method: 'DELETE' as const, path: doPath('booking.block.delete', { site, id: b.id, date: day }),
            confirm: { title: 'この時間を、また受け付けますか？', text: `${dayLabel(day)} ${hm(b.starts_at)}〜${hm(b.ends_at)}（${b.staff_name}）`, ok: '受け付ける' } }] } : {}),
        })),
        ...(canAdd ? { add: { label: '受け付けない時間を入れる', open: toScreen('hp.booking.block', { site, date: day }) } } : {}) });
    }
    if (d.events.length) {
      blocks.push({ type: 'list', id: 'events', title: '最近の変更', items: d.events.slice(0, 10).map((ev) => ({
        id: ev.id,
        title: EVENT[ev.action] ?? '予約が変わりました',
        // 通知メールを送れたと確かめられていないものには、再送を出す（Web の画面と同じ）
        ...(ev.notified ? {} : { sub: 'お知らせのメールを、まだ送れていません' }),
        meta: shortTime(ev.created_at),
        open: toScreen('hp.appointment', { site, id: ev.appointment_id }),
        ...(!ev.notified && write ? { actions: [{ label: 'メールを送り直す', method: 'POST' as const, path: doPath('booking.renotify', { site, id: ev.appointment_id, revision: ev.revision }) }] } : {}),
      })) });
    }
  } else if (tab === 'settings') {
    const c = d.config;
    const openDays = c.weekly.map((h, i) => (h.length ? WEEKDAYS[i] : '')).filter(Boolean).join('');
    blocks.push({ type: 'note', tone: c.enabled ? 'ok' : 'info', title: c.enabled ? '予約を受け付けています' : d.version === 0 ? '予約の受け付けを準備しましょう' : '予約の受け付けを止めています',
      text: d.version === 0 ? '上から順に決めて、最後に「受付ルール」でオンライン予約を受け付けるようにします。' : '設定を変えても、もう入っている予約は変わりません。これからの予約がある担当者・設備・メニューは、削除できません。' });
    const kind = presetOf(c);
    // はじめに 1 回だけ：お店の受け方を選ぶ（合う設定が入る）
    if (d.seats && d.version === 0 && write) blocks.push({ type: 'list', id: 'preset', title: 'どんな受け方のお店ですか', items: PRESETS.map((x) => ({
      id: x.value, title: x.label, sub: x.help, ...(x.value === kind ? { badge: { text: 'いまの形', tone: 'soft' as const } } : {}),
      press: { label: x.label, method: 'POST' as const, path: doPath('booking.preset', { site, kind: x.value }) },
    })) });
    blocks.push({ type: 'list', id: 'settings', items: [
      { id: 'hours', title: '営業時間', sub: openDays ? `${openDays}${c.daysOff.length ? `・日を決めた休み ${c.daysOff.length} 日` : ''}` : 'まだ決めていません', open: toScreen('hp.booking.hours', { site }) },
      { id: 'staff', title: '担当者', sub: c.staff.length ? c.staff.map((x) => x.name).join('・') : kind !== 'staff' ? '席や定員で受けるお店では、無くても大丈夫です' : 'まだいません', badge: { text: String(c.staff.length), tone: 'line' }, open: toScreen('hp.booking.staff', { site }) },
      { id: 'resources', title: d.seats ? '席・部屋・設備' : '部屋・設備', sub: c.resources.length ? c.resources.map((x) => (x.count ? `${x.name} ×${x.count}` : x.name)).join('・') : d.seats ? '飲食店の席・施術ベッド・相談室など（無くても大丈夫です）' : '施術ベッドや相談室など（無くても大丈夫です）', badge: { text: String(c.resources.length), tone: 'line' }, open: toScreen('hp.booking.resources', { site }) },
      { id: 'services', title: 'メニュー', sub: c.services.length ? c.services.map((x) => x.name).join('・') : 'まだありません', badge: { text: String(c.services.length), tone: 'line' }, open: toScreen('hp.booking.services', { site }) },
      { id: 'rules', title: '受付ルール', sub: `${c.enabled ? '受付中' : '停止中'}・${c.step}分ごと・${c.advanceDays}日先まで`, open: toScreen('hp.booking.rules', { site }) },
    ] });
    blocks.push({ type: 'list', id: 'mails', title: 'お客さまへのメール', items: [
      { id: 'after', title: '来店のあとのメール', sub: '次の日のお礼・口コミのお願い・次のご案内を、自動で送る', open: toScreen('hp.sequences', { site }) },
    ] });
    blocks.push({ type: 'text', text: 'ご予約の確認と、前の日・2 時間前のお知らせは、何もしなくてもお客さまへ届きます。' });
    blocks.push({ type: 'buttons', items: [{ label: '設置・共有へ進む', open: toTab('share') }] });
  } else {
    const url = bookingPublicUrl({ slug: d.site.slug, custom_domain: d.site.custom_domain });
    const only = d.site.bookingOnly === true, canOpen = d.seats === true && !d.site.published;
    const ready = (d.site.published || only) && d.config.enabled && d.version > 0;
    const { site: full, changes } = await loadSite(e, { changes: true });
    const pages = (full.blocks_json && !Array.isArray(full.blocks_json) ? (full.blocks_json as { pages?: Array<{ blocks?: SiteBlock[] }> }).pages ?? [] : [{ blocks: (full.blocks_json as SiteBlock[] | null) ?? [] }]);
    // 予約の欄を置いただけでは、サイトには出ない。公開していない変更が残っている間は、済みにしない
    const waiting = d.site.published && changes === true;
    const placed = hasSchedule(pages), asked = !placed && pages.some((p) => (p.blocks ?? []).some((b) => b.type === 'booking'));
    // ホームページを公開していない会社：予約のページだけを出せる。予約のほかに何も作っていないサイトでは、そちらを先に案内する
    const first = canOpen && (only || onlyBooking(full.blocks_json));
    const soloSteps: Step[] = canOpen ? [{ title: first ? '予約のページだけを出す（ホームページは公開しません）' : 'ホームページより先に、予約のページだけを出す', done: only,
        text: only ? '予約のページを出しています。ホームページは、だれにも見えていません。' : 'ホームページが無くても、お客さまに予約してもらえます。URL と QR コードを、LINE・Instagram・Google マップなどに載せてください。AI の電話とチャットからの予約も入ります。',
        ...(isAdmin(e.ctx) && d.config.enabled && d.version > 0 ? { action: only
          ? { label: '予約のページを閉じる', style: 'danger' as const, method: 'POST' as const, path: doPath('booking.page', { site, open: '0' }), confirm: { title: '予約のページを閉じますか？', text: 'お客さまは、新しい予約を入れられなくなります。もう入っている予約は、そのままです。', ok: '閉じる' } }
          : { label: '予約のページを出す', ...(first ? { style: 'primary' as const } : {}), method: 'POST' as const, path: doPath('booking.page', { site, open: '1' }) } } : {}) }] : [];
    const homeStep: Step = { title: first ? 'ホームページも作るとき：予約の欄を置いて、公開する' : '予約の欄を置いて、サイトを公開する', done: placed && d.site.published && !waiting,
        text: [placed ? 'サイトに、予約の欄があります。' : asked ? 'サイトの予約の欄を、空いている時間から選ぶ形に替えます。' : 'サイトの最後に、予約の欄を足します。', !d.site.published ? 'サイトは、まだ公開していません。' : !placed ? 'そのあと、公開し直すとサイトに出ます。' : waiting ? '保存した変更が、まだサイトに出ていません。公開し直すと出ます。' : '公開したサイトに出ています。'].join(''),
        ...(!placed && write ? { action: { label: asked ? '予約の欄を切り替える' : '予約の欄を置く', style: 'primary' as const, method: 'POST' as const, path: doPath('booking.install', { site }) } }
          : !d.site.published || placed ? { action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site }) } } : {}) };
    blocks.push({ type: 'steps', title: '予約を受け付ける準備', items: [
      { title: '受付の設定を決める', done: d.version > 0, text: d.version > 0 ? '設定してあります。' : '営業時間・担当者・メニューを決めて保存します。',
        ...(d.version === 0 && write ? { action: { label: '受付の設定へ', open: toTab('settings') } } : {}) },
      { title: '受け付けを始める', done: d.config.enabled, text: d.config.enabled ? '予約を受け付ける設定になっています。' : '「受付ルール」で、「オンライン予約を受け付ける」をオンにします。',
        ...(!d.config.enabled && write ? { action: { label: '受付ルールへ', open: toScreen('hp.booking.rules', { site }) } } : {}) },
      ...(first ? [...soloSteps, homeStep] : [homeStep, ...soloSteps]),
    ] });
    if (!ready) {
      blocks.push({ type: 'note', tone: 'info', title: 'お客さまへのご案内', text: '上の準備が済むと、ここに予約ページの URL と QR コードが出ます。' });
    } else {
      blocks.push({ type: 'copy', title: 'お客さまへのご案内', label: '予約ページの URL', text: url, share: true });
      blocks.push({ type: 'qr', text: url, caption: 'お店の案内や SNS に使えます。配る前に、一度スマホで読み取って、お店の予約ページが開くかを確かめてください。' });
      if (/^https?:\/\//.test(url)) blocks.push({ type: 'buttons', items: [{ label: '予約ページを開く', open: { url } }] });
    }
  }
  return { screen: 'hp.booking', title: '予約管理', sub: d.site.name, blocks };
}

type Step = Extract<Block, { type: 'steps' }>['items'][number];

/* ── 予約 1 件 ── */
async function appointmentOf(e: Env): Promise<{ d: Loaded; a: Appointment; day: string }> {
  if (!isUuid(e.params.id)) throw notFound('この予約は、見つかりませんでした。');
  // 予約の番号で読む（知らせを開いたとき・日時が変わったあとでも、その 1 件が見つかるように。日付は、予約の日になる）
  const d = await load(e, { appointment: e.params.id });
  const a = d.appointments.find((x) => x.id === e.params.id);
  if (!a) throw notFound('この予約は、見つかりませんでした。');
  return { d, a, day: jstDay(new Date(a.starts_at)) };
}
async function appointmentScreen(e: Env): Promise<Screen> {
  const { d, a, day } = await appointmentOf(e);
  const write = canWrite(e.ctx);
  const site = d.site.id;
  const blocks: Block[] = [];
  blocks.push({ type: 'kv', rows: [
    { label: 'お名前', value: `${a.name} 様` },
    { label: '日時', value: `${dayLabel(jstDay(new Date(a.starts_at)))} ${hm(a.starts_at)}〜${hm(a.ends_at)}` },
    ...(a.party ? [{ label: '人数', value: `${a.party} 名` }] : []),
    { label: 'メニュー', value: `${a.service_name}・${bookedPrice(a, d.config.services)}` },
    ...(a.staff_name ? [{ label: '担当者', value: a.staff_name }] : []),
    ...(a.resource_name ? [{ label: a.staff_name ? '設備' : '席・部屋', value: a.resource_name }] : []),
    { label: '状態', value: statusOf(a), kind: 'badge' as const },
    ...(viaText(a.via) ? [{ label: '受けた所', value: viaText(a.via) }] : []),
    ...(a.payment_status && a.payment_status !== 'onsite' ? [{ label: '決済', value: PAY[a.payment_status] ?? a.payment_status }] : []),
    ...(a.email ? [{ label: 'メールアドレス', value: a.email, kind: 'email' as const }] : []),
    ...(a.phone ? [{ label: '電話番号', value: a.phone, kind: 'tel' as const }] : []),
    // 予約のときに伺ったこと（会社名・ご用件など）
    ...(a.answers ?? []).map((x) => ({ label: x.label, value: x.value })),
  ] });
  const acts: Action[] = [];
  if (a.phone) acts.push({ label: '電話をかける', open: { tel: a.phone } });
  if (write && a.status === 'confirmed') {
    acts.push({ label: '日時変更', open: toScreen('hp.appointment.move', { site, id: a.id, from: day, date: jstDay(new Date(a.starts_at)) }) });
    const menu = d.config.services.find((s) => s.id === a.service_id);
    if (menu?.party) acts.push({ label: '人数を変える', method: 'POST', path: doPath('booking.party', { site, id: a.id, date: day }), then: 'reload',
      input: [{ key: 'party', label: '人数', type: 'number', value: a.party ?? 1, min: 1, max: Math.max(menu.party, a.party ?? 1), step: 1, unit: '名', required: true, help: a.email ? '変えると、お客さまへ、メールで知らせます。' : 'メールアドレスの無い予約です。お客さまへの連絡は、お店からしてください。' }] });
    acts.push({ label: 'キャンセル', style: 'danger', method: 'POST', path: doPath('booking.cancel', { site, id: a.id, date: day }), then: 'back',
      confirm: { title: `${a.name}様の予約をキャンセルしますか？`, text: a.email ? 'お客さまへ、キャンセルの知らせをメールで送ります。' : 'メールアドレスの無い予約です。お客さまへの連絡は、お店からしてください。', ok: 'キャンセルする' } });
  }
  if (acts.length) blocks.push({ type: 'buttons', items: acts });
  return { screen: 'hp.appointment', title: `${a.name} 様`, sub: `${hm(a.starts_at)}〜${hm(a.ends_at)}・${a.service_name}`, blocks };
}

/** 日時変更：変更先の日（カレンダー）・担当者（しぼり込み）・空き時間（押して確定） */
async function moveScreen(e: Env): Promise<Screen> {
  const from = validDay(e.params.from) ? e.params.from : jstDay(e.now);
  const { d, a } = await appointmentOf({ ...e, params: { ...e.params, date: from } });
  const site = d.site.id;
  const day = validDay(e.params.date) ? e.params.date : jstDay(new Date(a.starts_at));
  const month = YM.test(e.params.month ?? '') ? e.params.month : day.slice(0, 7);
  const service = d.config.services.find((s) => s.id === a.service_id);
  const people = service?.seat ? [] : d.config.staff.filter((p) => !service || service.staffIds.includes(p.id));
  const staff = people.some((p) => p.id === e.params.staff) ? e.params.staff : '';
  const r = await e.api('GET', `/api/sites/${site}/schedule/slots?day=${day}&appointmentId=${a.id}${staff ? `&staffId=${encodeURIComponent(staff)}` : ''}`);
  if (!r.ok) refuse(r, '空き時間を読み込めませんでした。');
  const slots = (Array.isArray(r.data?.slots) ? r.data.slots : []) as Array<{ startsAt: string }>;
  const blocks: Block[] = [
    { type: 'kv', rows: [{ label: 'いまの日時', value: `${dayLabel(jstDay(new Date(a.starts_at)))} ${hm(a.starts_at)}〜${hm(a.ends_at)}` }, { label: 'メニュー', value: a.service_name }, ...(a.party ? [{ label: '人数', value: `${a.party} 名` }] : []), ...(a.staff_name ? [{ label: '担当者', value: a.staff_name }] : [])] },
    { type: 'calendar', title: '変更先の日付', month, today: jstDay(e.now), min: jstDay(e.now), value: day, days: closedDays(d.config, month).map((date) => ({ date, state: 'closed', label: '休' })), open: toScreen('hp.appointment.move', { site, id: a.id, from, ...(staff ? { staff } : {}) }) },
    {
      type: 'list', look: 'grid', id: 'slots', title: `${dayLabel(day)}の空き時間`,
      filters: people.length > 1 ? [{ key: 'staff', label: '担当者', value: staff, options: [{ value: '', label: '指名なし' }, ...people.map((p) => ({ value: p.id, label: p.name }))] }] : [],
      items: slots.slice(0, 100).map((s) => ({
        id: s.startsAt, title: hm(s.startsAt),
        press: { label: 'この時間に変更', method: 'POST' as const, then: 'back' as const,
          path: doPath('booking.move', { site, id: a.id, date: from, to: s.startsAt, ...(staff ? { staff } : {}) }),
          confirm: { title: `${a.name} 様の日時変更`, text: `${dayLabel(day)} ${hm(s.startsAt)} からに変更します。${a.email ? 'お客さまへ、変更の知らせをメールで送ります。' : 'メールアドレスの無い予約です。お客さまへの連絡は、お店からしてください。'}`, ok: '変更を確定' } },
      })),
      empty: '変更できる空き時間がありません。',
    },
  ];
  return { screen: 'hp.appointment.move', title: '日時変更', sub: `${a.name} 様`, blocks };
}

/* ── お店の人が入れる：電話・店頭の予約と、受け付けない時間（lib/scheduling/shop-booking.ts） ── */
const dateOf = (e: Env) => { const today = jstDay(e.now); return validDay(e.params.date) && e.params.date >= today ? e.params.date : today; };
async function addScreen(e: Env): Promise<Screen> {
  const day = dateOf(e), d = await load(e, { day }), c = d.config, site = d.site.id;
  if (!canWrite(e.ctx)) throw new AppFail(403, '予約を入れられるのは、管理者とメンバーの方です。');
  if (!c.services.length || d.version === 0) throw invalid('先に、「受付の設定」で、担当者とメニューを決めてください。');
  // 人数・担当者・聞くことは、選んだメニューに合わせて出す
  const asksParty = c.services.filter((s) => s.party), byStaff = c.services.filter((s) => !s.seat), mixed = byStaff.length < c.services.length, asks = c.services.flatMap((s, i) => (s.ask ?? []).map((q) => ({ q, s, key: `ask_${i}_${q.key}` }))).slice(0, 40);
  const others = d.appointments.filter((a) => a.status === 'confirmed' || a.status === 'pending_payment');
  const blocks: Block[] = [{
    type: 'form', id: 'booking', help: '営業時間の外の時間にも入れられます。ほかの予約と重なる時間には入りません。',
    fields: [
      { key: 'date', label: '日付', type: 'date', value: day, min: jstDay(e.now), required: true },
      { key: 'time', label: '始まりの時刻', type: 'time', value: '', required: true },
      { key: 'serviceId', label: 'メニュー', type: 'select', value: c.services[0].id, required: true, options: c.services.map((s) => ({ value: s.id, label: `${s.name}（${s.duration}分・${menuPrice(s)}）` })) },
      ...(asksParty.length ? [{ key: 'party', label: '人数', type: 'number' as const, value: 1, min: 1, max: Math.max(...asksParty.map((s) => s.party as number)), step: 1, unit: '名', ...(asksParty.length < c.services.length ? { show_if: { key: 'serviceId', in: asksParty.map((s) => s.id) } } : {}) }] : []),
      ...(byStaff.length && c.staff.length ? [{ key: 'staffId', label: '担当者', type: 'select' as const, value: '', options: [{ value: '', label: 'おまかせ（空いている人）' }, ...c.staff.map((p) => ({ value: p.id, label: p.name }))], ...(mixed ? { show_if: { key: 'serviceId', in: byStaff.map((s) => s.id) } } : {}) }] : []),
      { key: 'name', label: 'お客さまのお名前', type: 'text', value: '', required: true, max: 100 },
      { key: 'phone', label: '電話番号', type: 'text', input: 'tel', value: '', max: 40 },
      { key: 'email', label: 'メールアドレス', type: 'text', input: 'email', value: '', max: 254, help: '入れると、お客さまに、予約の確認と前日のお知らせをメールで送ります。' },
      ...asks.map(({ q, s, key }) => ({ key, label: q.label, help: '聞いていなければ、空のままで大丈夫です。', show_if: { key: 'serviceId', in: [s.id] }, ...(q.options ? { type: 'select' as const, value: '', options: [{ value: '', label: '選んでください' }, ...q.options.map((o) => ({ value: o, label: o }))] } : { type: 'text' as const, value: '', max: 500 }) })),
      { key: 'duration', label: 'かかる時間', type: 'number', value: null, min: 5, max: 480, step: 5, unit: '分', fine: true, help: '空のままなら、メニューの時間になります。' },
    ],
    submit: { label: '予約を入れる', method: 'POST', path: doPath('booking.add', { site }) },
  }];
  if (others.length) blocks.push({ type: 'text', title: `${dayLabel(day)}に入っている予約`, text: others.map((a) => `${hm(a.starts_at)}〜${hm(a.ends_at)}　${a.name} 様（${[a.party ? `${a.party} 名` : '', a.staff_name || a.resource_name || a.service_name].filter(Boolean).join('・')}）`).join('\n') });
  return { screen: 'hp.booking.add', title: '予約を入れる', sub: '電話や店頭で受けた予約', blocks };
}
async function blockScreen(e: Env): Promise<Screen> {
  const day = dateOf(e), d = await load(e, { day }), site = d.site.id;
  if (!canWrite(e.ctx)) throw new AppFail(403, '受け付けない時間を決められるのは、管理者とメンバーの方です。');
  return { screen: 'hp.booking.block', title: '受け付けない時間', sub: '休憩・外の用事・貸し切りなど。この時間は、サイトから予約が入らなくなります。', blocks: [{
    type: 'form', id: 'block', help: '1 日ずっと休む日は、「受付の設定」の「営業時間」か「担当者」の、お休みの日に入れると早いです。',
    fields: [
      { key: 'date', label: '日付', type: 'date', value: day, min: jstDay(e.now), required: true },
      { key: 'start', label: '始まり', type: 'time', value: '', required: true },
      { key: 'end', label: '終わり', type: 'time', value: '', required: true },
      ...(d.config.staff.length ? [{ key: 'staffId', label: 'だれの時間', type: 'select' as const, value: '', options: [{ value: '', label: d.config.services.some((s) => s.seat) ? 'お店全体' : 'お店全体（担当者の全員）' }, ...d.config.staff.map((p) => ({ value: p.id, label: p.name }))] }] : []),
      { key: 'note', label: 'メモ（お客さまには見えません）', type: 'text', value: '', max: 100, placeholder: '例：昼休み・仕入れ' },
    ],
    submit: { label: 'この時間は受け付けない', method: 'POST', path: doPath('booking.block', { site }) },
  }] };
}

/* ── 受付の設定 ── */
const timeOf = (minutes: number) => clock(minutes % 1440);
const minutesOf = (v: unknown, end = false): number | null => {
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return null;
  const n = Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  return end && n === 0 ? 1440 : n;                // 終了 00:00 は、翌日 0 時
};
/** 曜日ごとの時間帯の入力（7 つのくり返し。1 日 4 つまで） */
function weeklyFields(weekly: Weekly, ro: boolean, empty: string): Field[] {
  return WEEKDAYS.map((w, i) => ({
    key: `d${i}`, label: `${w}曜`, type: 'repeat' as const, readonly: ro, item_label: '時間帯', add_label: '時間帯を追加', max: 4, compact: true, empty,
    value: (weekly[i] ?? []).map((h) => ({ start: timeOf(h.start), end: timeOf(h.end) })),
    fields: [
      { key: 'start', label: '開始', type: 'time' as const, required: true, readonly: ro },
      { key: 'end', label: '終了', type: 'time' as const, required: true, readonly: ro },
    ],
  }));
}
function readWeekly(v: Values, prefix = ''): Weekly {
  return WEEKDAYS.map((w, i) => {
    const items = vItems(v, `d${i}`) ?? [];
    const out = items.map((it, j) => {
      const start = minutesOf(it.start), end = minutesOf(it.end, true);
      if (start === null) throw fieldError(`${prefix}d${i}.${j}.start`, '開始の時刻を入れてください。');
      if (end === null) throw fieldError(`${prefix}d${i}.${j}.end`, '終了の時刻を入れてください。');
      if (start >= end) throw fieldError(`${prefix}d${i}.${j}.end`, '終わりの時刻は、始まりの時刻より後にしてください。');
      return { start, end };
    }).sort((x, y) => x.start - y.start);
    if (out.some((h, j) => j > 0 && h.start < out[j - 1].end)) throw fieldError(`${prefix}d${i}`, `${w}曜の時間帯が重なっています。`);
    return out;
  });
}
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
/** お店の営業時間を変える。同じ時間のままの担当者も、そろえる（そろえたら true） */
function setShopHours(c: ScheduleConfig, weekly: Weekly): boolean {
  const staff = followHours(c.staff, c.weekly, weekly);
  const followed = staff.some((p, i) => p !== c.staff[i]);
  c.staff = staff;
  c.weekly = weekly;
  return followed;
}
/** 曜日をまとめて入れる：同じ時間の曜日を、1 つずつ入れなくてよいように */
function fillAction(site: string, weekly: Weekly, person?: string): Action {
  const open = MONDAY_FIRST.filter((i) => (weekly[i] ?? []).length);
  const sample = open.length ? weekly[open[0]] : [{ start: 540, end: 1080 }];
  const rest = sample.length === 2 ? { from: timeOf(sample[0].end), to: timeOf(sample[1].start) } : { from: '', to: '' };
  return {
    label: '曜日をまとめて入れる', method: 'POST', path: doPath('booking.hours.fill', { site, ...(person ? { id: person } : {}) }),
    input: [
      { key: 'days', label: '曜日', type: 'multi', required: true, value: (open.length ? open : [1, 2, 3, 4, 5]).map(String), options: MONDAY_FIRST.map((i) => ({ value: String(i), label: WEEKDAYS[i] })), help: '選ばなかった曜日は、いまのままです。' },
      { key: 'start', label: '始まり', type: 'time', required: true, value: timeOf(sample[0].start) },
      { key: 'end', label: '終わり', type: 'time', required: true, value: timeOf(sample[sample.length - 1].end) },
      { key: 'restStart', label: '昼休みの始まり（無ければ、空のまま）', type: 'time', value: rest.from },
      { key: 'restEnd', label: '昼休みの終わり', type: 'time', value: rest.to },
    ],
  };
}
/** その月の、お休みの日（曜日のお休みと、日を決めた休み） */
function closedDays(c: ScheduleConfig, month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
    .filter((date, i) => c.daysOff.includes(date) || !(c.weekly[new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay()] ?? []).length);
}
const daysOffField = (days: string[], ro: boolean, label: string): Field => ({
  key: 'daysOff', label, type: 'repeat', readonly: ro, item_label: 'お休みの日', add_label: 'お休みの日を足す', max: 366, compact: true,
  value: days.map((day) => ({ day })), fields: [{ key: 'day', label: '日付', type: 'date', required: true, readonly: ro }],
});
function readDaysOff(v: Values): string[] {
  const out: string[] = [];
  (vItems(v, 'daysOff') ?? []).forEach((it, i) => {
    if (!validDay(it.day)) throw fieldError(`daysOff.${i}.day`, '日付を入れてください。');
    out.push(it.day as string);
  });
  return Array.from(new Set(out)).sort();
}

async function hoursScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const ro = !canWrite(e.ctx);
  return {
    screen: 'hp.booking.hours', title: '営業時間', sub: '予約を受け付ける時間です。昼休みがある日は、時間帯を 2 つに分けます。終わりを 00:00 にすると、夜の 12 時までになります。',
    blocks: [...(d.hoursFromSite && !ro ? [{ type: 'note' as const, tone: 'info' as const, text: 'サイトに書いてある営業時間を、入れてあります。合っていれば、そのまま保存してください。' }] : []),
      ...(ro ? [] : [{ type: 'buttons' as const, items: [fillAction(d.site.id, d.config.weekly)] }]), {
      type: 'form', id: 'hours', help: '時間帯を入れていない曜日は、お休みになります。',
      fields: [...weeklyFields(d.config.weekly, ro, 'お休み'), daysOffField(d.config.daysOff, ro, '日を決めた休み（年末年始・臨時休業など）')],
      ...(ro ? {} : { submit: { label: '設定を保存', method: 'PUT' as const, path: doPath('booking.hours', { site: d.site.id }) } }),
    }],
  };
}

/** 読み：AI の電話が、名前やメニューを読み上げる・聞き取るときに使う */
const kanaField = (value: string | undefined, ro: boolean, placeholder: string): Field => ({ key: 'kana', label: '読み（ひらがなかカタカナ）', type: 'text', value: value ?? '', max: 80, readonly: ro, placeholder, help: 'AI の電話が読み上げるときに使います。無くても、予約は受けられます。' });
const readKana = (v: Values): string | undefined => {
  if (!('kana' in v)) return undefined;
  const t = (vText(v, 'kana') ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (t && !KANA.test(t)) throw fieldError('kana', '読みは、ひらがなかカタカナで入れてください。');
  return t;
};

async function staffScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const write = canWrite(e.ctx);
  const site = d.site.id;
  return {
    screen: 'hp.booking.staff', title: '担当者', sub: !d.config.staff.length && presetOf(d.config) !== 'staff' ? '席や定員で受けるお店では、担当者は要りません。指名を受けるメニューがあるときだけ、追加してください。' : 'お店の営業時間と、担当者の勤務時間の、両方に入っている時間だけ予約できます。',
    blocks: [{
      type: 'list', id: 'staff', empty: 'まだ担当者がいません。1 人のお店は、ご自分を登録します。',
      items: d.config.staff.map((p) => ({
        id: p.id, title: p.name || '未入力',
        sub: `${p.weekly.map((h, i) => (h.length ? WEEKDAYS[i] : '')).filter(Boolean).join('') || '勤務なし'}${p.daysOff.length ? `・お休み ${p.daysOff.length} 日` : ''}`,
        open: toScreen('hp.booking.person', { site, id: p.id }),
      })),
      ...(write && d.config.staff.length < 30 ? { add: { label: '担当者を追加', open: toScreen('hp.booking.person', { site, id: 'new' }) } } : {}),
    }],
  };
}
const readMembers = async (e: Env): Promise<CalendarMembers | null> => { const r = await e.api('GET', '/api/hp/calendar-members'); return r.ok ? r.data as CalendarMembers : null; };
async function personScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const creating = e.params.id === 'new';
  const p = creating ? null : d.config.staff.find((x) => x.id === e.params.id);
  if (!creating && !p) throw notFound('この担当者は、見つかりませんでした。');
  const ro = !canWrite(e.ctx);
  const site = d.site.id;
  // 予定表（Google・Outlook）：larubot の会社の人から選ぶ。まだ誰も使っていない会社には、出さない
  const members = await readMembers(e), choices = memberChoices(members, p), about = memberNote(members, p);
  const blocks: Block[] = [...(p && !ro ? [{ type: 'buttons' as const, items: [fillAction(site, p.weekly, p.id)] }] : []), ...(about ? [{ type: 'note' as const, ...about, ...openMeetings(e) }] : []), {
    type: 'form', id: 'person',
    fields: [
      { key: 'name', label: '名前（お客さまに見えます）', type: 'text', value: p?.name ?? '', required: true, max: 80, readonly: ro, placeholder: '例：山田' },
      kanaField(p?.kana, ro, '例：やまだ'),
      ...(choices.length > 1 ? [{ key: 'member', label: CALENDAR_WORDS.label, type: 'select' as const, value: p?.member ? String(p.member) : '', readonly: ro, options: choices, help: CALENDAR_WORDS.hint }] : []),
      { key: 'weekly', label: '勤務時間', type: 'group', readonly: ro, fields: weeklyFields(p?.weekly ?? d.config.weekly ?? defaultWeekly(), ro, '勤務なし'), help: '時間帯を入れていない曜日は、勤務なしになります。' },
      daysOffField(p?.daysOff ?? [], ro, 'お休みの日'),
    ],
    ...(ro ? {} : { submit: { label: creating ? '担当者を追加' : '設定を保存', method: 'PUT' as const, path: doPath('booking.person', { site, id: creating ? 'new' : p!.id }) } }),
  }];
  if (p && !ro) {
    blocks.push({ type: 'buttons', items: [{ label: '担当者を削除', style: 'danger', method: 'DELETE', path: doPath('booking.person.delete', { site, id: p.id }), then: 'back',
      confirm: { title: `${p.name} さんを削除しますか？`, text: '今後の予約がある担当者は、削除できません。', ok: '削除する' } }] });
  }
  return { screen: 'hp.booking.person', title: creating ? '担当者を追加' : p!.name || '担当者', blocks };
}

async function resourcesScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const write = canWrite(e.ctx);
  const site = d.site.id;
  const fields = (r?: Resource): Field[] => [
    { key: 'name', label: d.seats ? '名前' : '部屋・設備の名前', type: 'text', value: r?.name ?? '', required: true, max: 80, placeholder: d.seats ? '例：4 名席・個室・施術ベッド' : '例：施術ベッド 1・相談室' },
    ...(d.seats ? [
      { key: 'seats', label: '何名まで（席のとき）', type: 'number' as const, value: r?.seats ?? null, min: 1, max: SEATS_MAX, step: 1, unit: '名', help: '席でなければ、空のままにします。' },
      { key: 'count', label: '同じものがいくつありますか', type: 'number' as const, value: r?.count ?? 1, min: 1, max: COUNT_MAX, step: 1 },
    ] : []),
  ];
  return {
    screen: 'hp.booking.resources', title: d.seats ? '席・部屋・設備' : '部屋・設備',
    sub: d.seats ? '飲食店の席は、同じ大きさのものを 1 つにまとめて、数を入れます（例：4 名席が 3 つ）。施術ベッドや相談室など、1 つしか無いものは、数を 1 にします。' : '施術ベッドや相談室など、1 組ずつ使うものを登録します。同じ時間に、2 組の予約が重ならないようにします。',
    blocks: [{
      type: 'list', id: 'resources', empty: 'まだありません（無くても、予約は受け付けられます）。',
      items: d.config.resources.map((r) => ({
        id: r.id, title: r.name || '未入力', ...(resourceText(r) ? { sub: resourceText(r) } : {}),
        ...(write ? { actions: [
          { label: d.seats ? '変える' : '名前を変える', method: 'PATCH' as const, path: doPath('booking.resource', { site, id: r.id }), input: fields(r) },
          { label: '削除', style: 'danger' as const, method: 'DELETE' as const, path: doPath('booking.resource.delete', { site, id: r.id }),
            confirm: { title: `「${r.name}」を削除しますか？`, text: '今後の予約がある設備は、削除できません。', ok: '削除する' } },
        ] } : {}),
      })),
      ...(write && d.config.resources.length < 30 ? { add: { label: d.seats ? '席・部屋・設備を追加' : '設備を追加', method: 'POST' as const, path: doPath('booking.resource.add', { site }), input: fields() } } : {}),
    }],
  };
}

async function servicesScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const write = canWrite(e.ctx);
  const site = d.site.id;
  return {
    screen: 'hp.booking.services', title: 'メニュー', sub: 'お客さまが予約のときに選ぶメニューです。',
    blocks: [{
      type: 'list', id: 'services', empty: 'まだメニューがありません。',
      items: d.config.services.map((s) => ({
        id: s.id, title: s.name || '未入力', sub: [`${s.duration}分${s.buffer ? `＋準備 ${s.buffer}分` : ''}`, menuPrice(s), ...(s.party ? [`${s.party} 名まで`] : [])].join('・'),
        meta: takeText(s, d.config), open: toScreen('hp.booking.service', { site, id: s.id }),
      })),
      ...(write && d.config.services.length < 50 ? { add: { label: 'メニューを追加', open: toScreen('hp.booking.service', { site, id: 'new' }) } } : {}),
    }],
  };
}
async function serviceScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const creating = e.params.id === 'new';
  const s = creating ? null : d.config.services.find((x) => x.id === e.params.id);
  if (!creating && !s) throw notFound('このメニューは、見つかりませんでした。');
  const ro = !canWrite(e.ctx);
  const site = d.site.id;
  const blocks: Block[] = [];
  // 新しいメニューは、1 つ目のメニューと同じ受け方から始める
  const kind = presetOf(d.config), start = switchTake(s ?? { id: '', name: '', duration: 60, buffer: kind === 'staff' ? 15 : 0, price: 0, staffIds: d.config.staff.slice(0, 1).map((p) => p.id), resourceIds: [] }, s ? takeBy(s) : d.seats && d.config.services[0] ? takeBy(d.config.services[0]) : 'staff', d.config), by = takeBy(start);
  const when = (key: string, ...is: string[]) => (d.seats ? { show_if: { key, in: is } } : {});
  if (!d.config.staff.length && by === 'staff') blocks.push({ type: 'note', tone: 'warn', text: '先に、担当者を 1 人以上登録してください。', action: { label: '担当者へ', open: toScreen('hp.booking.staff', { site }) } });
  if (!d.config.resources.length && by === 'resource') blocks.push({ type: 'note', tone: 'warn', text: '先に、席か部屋を登録してください。', action: { label: '席・部屋・設備へ', open: toScreen('hp.booking.resources', { site }) } });
  blocks.push({
    type: 'form', id: 'service',
    fields: [
      { key: 'name', label: 'メニュー名', type: 'text', value: s?.name ?? '', required: true, max: 80, readonly: ro, placeholder: '例：カット・カウンセリング' },
      kanaField(s?.kana, ro, '例：カット と カラー'),
      { key: 'duration', label: 'かかる時間', type: 'number', value: start.duration, min: 5, max: 480, step: 5, unit: '分', required: true, readonly: ro },
      { key: 'buffer', label: '終わったあとの、片付けと準備の時間', type: 'number', value: start.buffer, min: 0, max: 180, step: 5, unit: '分', required: true, readonly: ro, help: 'この間は、次の予約が入りません。' },
      { key: 'price', label: '料金', type: 'number', value: s?.price ?? 0, min: 0, max: 10_000_000, unit: '円', required: true, readonly: ro, help: '無料のメニューは 0 にします。' },
      { key: 'later', label: '「無料」と出さずに、「お代は当日」と出す', type: 'toggle', value: start.later === true, readonly: ro, help: '飲食店など、代金が当日に決まるお店で使います。', show_if: { key: 'price', in: ['0', ''] } },
      ...(d.seats ? [{ key: 'by', label: '予約の受け方', type: 'radio' as const, value: by, readonly: ro, options: TAKE_BY }] : []),
      ...(d.config.staff.length || !d.seats ? [{ key: 'staffIds', label: '対応できる担当者（1 人以上）', type: 'multi' as const, required: true, readonly: ro, value: start.staffIds, options: d.config.staff.map((p) => ({ value: p.id, label: p.name || '未入力' })), ...when('by', 'staff') }] : []),
      ...(d.config.resources.length ? [{ key: 'resourceIds', label: d.seats ? '使う席・部屋・設備' : '使う部屋・設備', type: 'multi' as const, readonly: ro, value: start.resourceIds, options: d.config.resources.map((r) => ({ value: r.id, label: [r.name || '未入力', resourceText(r)].filter(Boolean).join('　') })), ...when('by', 'staff', 'resource'),
        help: d.seats ? '選んだ中から、人数に合う、空いている 1 つを使います（小さい席から）。使わないメニューは、選ばなくて大丈夫です。' : '選んだ中から、空いている 1 つを使います。使わないメニューは、選ばなくて大丈夫です。' }] : []),
      ...(d.seats ? [
        { key: 'maxGroup', label: '同じ時間に、何組まで', type: 'number' as const, value: start.seat?.by === 'group' ? start.seat.max ?? 3 : 3, min: 1, max: GROUP_MAX, step: 1, unit: '組', readonly: ro, ...when('by', 'group') },
        { key: 'maxPeople', label: '定員（同じ時間に、合わせて何名まで）', type: 'number' as const, value: start.seat?.by === 'people' ? start.seat.max ?? 8 : 8, min: 1, max: PARTY_MAX, step: 1, unit: '名', readonly: ro, ...when('by', 'people') },
        { key: 'askParty', label: '予約のときに、人数を聞く', type: 'toggle' as const, value: !!start.party, readonly: ro },
        { key: 'party', label: '1 回の予約で、何名まで', type: 'number' as const, value: start.party ?? 4, min: 2, max: PARTY_MAX, step: 1, unit: '名', readonly: ro, ...when('askParty', 'true') },
        { key: 'per', label: '料金は、1 名あたり', type: 'toggle' as const, value: start.per === 'person', readonly: ro, ...when('askParty', 'true') },
        { key: 'ask', label: '予約のときに聞くこと', type: 'repeat' as const, readonly: ro, max: ASK_MAX, item_label: '聞くこと', add_label: '聞くことを追加', empty: 'まだありません（例：アレルギーはありますか）。',
          value: (start.ask ?? []).map((q) => ({ label: q.label, options: (q.options ?? []).join('、'), required: q.required === true })),
          fields: [
            { key: 'label', label: '聞くこと', type: 'text' as const, required: true, max: 60, readonly: ro, placeholder: '例：アレルギーはありますか' },
            { key: 'options', label: '選ぶ答え（「、」で区切ります）', type: 'text' as const, max: 400, readonly: ro, placeholder: '例：なし、ある', help: '書いてもらうなら、空のままにします。' },
            { key: 'required', label: '必ず答えてもらう', type: 'toggle' as const, readonly: ro },
          ] },
      ] : []),
    ],
    ...(ro ? {} : { submit: { label: creating ? 'メニューを追加' : '設定を保存', method: 'PUT' as const, path: doPath('booking.service', { site, id: creating ? 'new' : s!.id }) } }),
  });
  if (s && !ro) {
    blocks.push({ type: 'buttons', items: [{ label: 'メニューを削除', style: 'danger', method: 'DELETE', path: doPath('booking.service.delete', { site, id: s.id }), then: 'back',
      confirm: { title: `「${s.name}」を削除しますか？`, text: '今後の予約があるメニューは、削除できません。', ok: '削除する' } }] });
  }
  return { screen: 'hp.booking.service', title: creating ? 'メニューを追加' : s!.name || 'メニュー', blocks };
}

async function rulesScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const ro = !canWrite(e.ctx);
  const c = d.config;
  const pay = await e.api('GET', `/api/sites/${d.site.id}/schedule/payments`);
  const available = pay.ok && pay.data?.available === true;
  const prepay = available && pay.data?.ready === true;
  const connected = pay.data?.connected === true;
  const admin = isAdmin(e.ctx);
  // LARU アカウントの形では、入金先は会社の口座（ショップと同じ）。つなぐのは会社の管理者だけ
  const canConnect = available && !prepay && !ro && (e.ctx.scope.mode === 'larubot' ? pay.data?.can_connect === true : admin);
  // 入金先の言葉は Web の画面と同じ（lib/payout-words.ts）
  const payHelp = prepay ? PAYOUT_BOOKING_READY
    : !pay.ok ? payoutText('unknown')
    : !available ? PAYOUT_BOOKING_CLOSED
    : payoutText(connected ? 'pending' : 'none', canConnect || !admin);
  const blocks: Block[] = [];
  if (!c.services.length) blocks.push({ type: 'note', tone: 'warn', text: '予約を受け付けるには、メニューが要ります。先に、登録してください。', action: { label: 'メニューへ', open: toScreen('hp.booking.services', { site: d.site.id }) } });
  if (available && !prepay) {
    blocks.push({ type: 'note', title: PAYOUT_TITLE, tone: 'info', text: payHelp,
      ...(canConnect ? { action: { label: connected ? PAYOUT_RESUME : PAYOUT_CONNECT, method: 'POST' as const, path: doPath('booking.connect', { site: d.site.id }) } } : {}) });
    if (!admin && !ro) blocks.push({ type: 'note', tone: 'info', text: PAYOUT_ADMIN_ONLY });
  }
  blocks.push({
    type: 'form', id: 'rules',
    fields: [
      { key: 'enabled', label: 'オンライン予約を受け付ける', type: 'toggle', value: c.enabled, readonly: ro },
      { key: 'paymentMode', label: 'お支払い方法', type: 'radio', value: prepay ? c.paymentMode ?? 'onsite' : 'onsite', readonly: ro || !prepay,
        options: [{ value: 'onsite', label: '来店のときに支払う' }, ...(prepay ? [{ value: 'prepay', label: '予約のときに、カードで支払う' }] : [])],
        help: available && !prepay ? '上の「売上の入金先」の準備が済むと、予約のときの支払いも選べます。' : payHelp },
      { key: 'step', label: '選べる時刻の間隔', type: 'select', value: String(c.step), required: true, readonly: ro, options: STEPS.map((n) => ({ value: String(n), label: `${n}分ごと` })), help: '30分ごとなら、お客さまは 10:00・10:30・11:00 のように選べます。' },
      { key: 'leadMinutes', label: '何分前まで予約できるか', type: 'number', value: c.leadMinutes, min: 0, max: 10080, unit: '分', required: true, readonly: ro },
      { key: 'advanceDays', label: '何日先まで予約できるか', type: 'number', value: c.advanceDays, min: 1, max: 180, unit: '日', required: true, readonly: ro },
      { key: 'cancelHours', label: 'お客さまが、何時間前まで変更・キャンセルできるか', type: 'number', value: c.cancelHours, min: 0, max: 168, unit: '時間', required: true, readonly: ro },
      { key: 'afterCancel', label: 'その期限を過ぎてから、取り消したいと言われたとき', type: 'select', value: c.afterCancel ?? 'call', required: true, readonly: ro, options: AFTER_CANCEL },
      { key: 'cancelNote', label: 'お客さまへ伝える文', type: 'textarea', value: c.cancelNote ?? '', max: 200, readonly: ro, placeholder: '例：前日のキャンセルは料金の 50%、当日は全額をいただきます。', help: '予約のページとメールに出ます。AI の電話も、この文を読み上げます。' },
    ],
    help: (c.paymentMode === 'prepay' && prepay ? '有料のメニューは、支払いが済むと予約が決まります。キャンセルのときは、返金が済んでから、その時間をまた予約できるようになります。' : '予約は、その場で決まります。お支払いは、来店のときです。') + '設定を変えても、もう入っている予約は変わりません。',
    ...(ro ? {} : { submit: { label: '設定を保存', method: 'PUT' as const, path: doPath('booking.rules', { site: d.site.id }) } }),
  });
  blocks.push({ type: 'buttons', items: [{ label: '設置・共有へ進む', open: toScreen('hp.booking', { site: d.site.id, tab: 'share' }) }] });
  return { screen: 'hp.booking.rules', title: '受付ルール', blocks };
}

/* ── 操作 ── */
const int = (v: Values, key: string, min: number, max: number, label: string): number => {
  const n = vNum(v, key);
  if (n === null || n === undefined || !Number.isInteger(n) || n < min || n > max) throw fieldError(key, `${label}は、${min}〜${max} の整数で入れてください。`);
  return n;
};
const nameOf = (v: Values): string => {
  const name = (vText(v, 'name') ?? '').trim();
  if (!name) throw fieldError('name', '名前を入れてください。');
  if (name.length > 80) throw fieldError('name', '80 字までです。');
  return name;
};
const SAVED = '保存しました。';
/** 席の「何名まで」と「いくつ」（席の項目を出していない画面からは、来ない） */
const readSize = (v: Values): Pick<Resource, 'seats' | 'count'> => {
  const seats = vNum(v, 'seats'), count = 'count' in v ? int(v, 'count', 1, COUNT_MAX, '数') : 1;
  if (typeof seats === 'number' && !(Number.isInteger(seats) && seats >= 1 && seats <= SEATS_MAX)) throw fieldError('seats', `1〜${SEATS_MAX} の整数で入れてください。`);
  return { ...(typeof seats === 'number' ? { seats } : {}), ...(count > 1 ? { count } : {}) };
};
/** 人数を聞くか・何名まで・1 名あたりの料金か。項目が来なければ、いまのまま */
const readParty = (v: Values, cur: Service | null | undefined): Pick<Service, 'party' | 'per'> => {
  const ask = vBool(v, 'askParty');
  if (ask === undefined) return { ...(cur?.party ? { party: cur.party } : {}), ...(cur?.per ? { per: cur.per } : {}) };
  return ask ? { party: int(v, 'party', 2, PARTY_MAX, '人数'), ...(vBool(v, 'per') ? { per: 'person' as const } : {}) } : {};
};
/** 予約のときに聞くこと。前からある問いは、番号（key）を引き継ぐ */
const readAsk = (v: Values, cur: Service | null | undefined): Pick<Service, 'ask'> => {
  const items = vItems(v, 'ask');
  if (!items) return cur?.ask ? { ask: cur.ask } : {};
  const used = new Set<string>(), ask = items.map((x, i): AskItem => {
    const label = (vText(x, 'label') ?? '').replace(/\s+/g, ' ').trim(), options = [...new Set((vText(x, 'options') ?? '').split(/[、,\n]/).map((o) => o.trim()).filter(Boolean))];
    if (!label) throw fieldError(`ask.${i}.label`, '聞くことを入れてください。');
    if (options.length === 1) throw fieldError(`ask.${i}.options`, '選ぶ答えは、2 つ以上入れてください。');
    let key = cur?.ask?.find((q) => q.label === label && !used.has(q.key))?.key ?? '';
    for (let n = 1; !key; n++) if (!used.has(`q${n}`) && !cur?.ask?.some((q) => q.key === `q${n}`)) key = `q${n}`;
    used.add(key);
    return { key, label, ...(vBool(x, 'required') ? { required: true as const } : {}), ...(options.length ? { options } : {}) };
  });
  return ask.length ? { ask } : {};
};
/** 日付と時刻（日本の時刻）を ISO に。項目ごとに断る */
const at = (v: Values, dateKey: string, timeKey: string, label: string, end = false): string => {
  const date = vText(v, dateKey) ?? '', minutes = minutesOf(v[timeKey], end);
  if (!validDay(date)) throw fieldError(dateKey, '日付を入れてください。');
  if (minutes === null) throw fieldError(timeKey, `${label}を入れてください。`);
  return new Date(Date.parse(`${date}T00:00:00+09:00`) + minutes * 60_000).toISOString();
};
/** 断りに、どの項目かが付いていれば、その項目の下に出す */
const refuseField = (r: ApiResult, fallback: string): never => {
  if (typeof r.data?.field === 'string' && typeof r.data?.error === 'string') throw new AppFail(r.status === 409 ? 409 : 400, r.data.error, { fields: { [r.data.field]: r.data.error } });
  return refuse(r, fallback);
};

const ops: Module['ops'] = {
  'booking.add': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e), v = e.values;
      const startsAt = at(v, 'date', 'time', '始まりの時刻');
      const duration = vNum(v, 'duration'), party = vNum(v, 'party');
      // 聞くことの答え：ask_（メニューの番号）_（問いの番号）
      const answers = Object.fromEntries(Object.keys(v).flatMap((k) => { const m = /^ask_\d+_([a-z0-9_]+)$/.exec(k), text = m ? vText(v, k)?.trim() : ''; return m && text ? [[m[1], text]] : []; }));
      const r = await e.api('POST', `/api/sites/${site}/schedule`, {
        action: 'create', startsAt, serviceId: vText(v, 'serviceId') ?? '', staffId: vText(v, 'staffId') ?? '', name: vText(v, 'name') ?? '', phone: vText(v, 'phone') ?? '', email: vText(v, 'email') ?? '',
        ...(typeof duration === 'number' ? { duration } : {}), ...(typeof party === 'number' ? { party } : {}), ...(Object.keys(answers).length ? { answers } : {}),
      });
      if (!r.ok) refuseField(r, '予約を入れられませんでした。時間をおいて、もう一度お試しください。');
      const a = r.data.appointment as Appointment;
      return { back: true, message: [`${dayLabel(jstDay(new Date(a.starts_at)))} ${hm(a.starts_at)} に、${a.name} 様の予約を入れました${a.staff_name ? `（担当：${a.staff_name}）` : a.resource_name ? `（${a.resource_name}）` : ''}。`,
        r.data.outside === true ? '営業時間か勤務時間の外の時間です。' : '',
        r.data.busy === true ? `${a.staff_name}さんの予定表に、ほかの予定も入っています。` : '',
        a.email ? (r.data.notified === false ? 'お客さまへの確認のメールは、送れませんでした。' : 'お客さまへ、確認のメールを送りました。') : ''].join('') };
    },
  },
  'booking.block': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e), v = e.values;
      const startsAt = at(v, 'date', 'start', '始まりの時刻'), endsAt = at(v, 'date', 'end', '終わりの時刻', true);
      const r = await e.api('POST', `/api/sites/${site}/schedule`, { action: 'block', startsAt, endsAt, staffId: vText(v, 'staffId') ?? '', note: vText(v, 'note') ?? '' });
      if (!r.ok) refuseField(r, '保存できませんでした。時間をおいて、もう一度お試しください。');
      const kept = typeof r.data?.kept === 'number' ? `この時間に、もう入っている予約が ${r.data.kept} 件あります（そのまま残ります）。` : '';
      return { back: true, message: `${dayLabel(jstDay(new Date(startsAt)))} ${hm(startsAt)}〜${hm(endsAt)} は、予約を受け付けません。${kept}` };
    },
  },
  'booking.block.delete': {
    method: 'DELETE',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      if (!isUuid(e.params.id)) throw notFound('この時間は、もうありません。');
      const r = await e.api('DELETE', `/api/sites/${site}/schedule?block=${e.params.id}`);
      if (!r.ok) refuse(r, '消せませんでした。時間をおいて、もう一度お試しください。');
      return { message: 'この時間を、また受け付けます。', screen: await bookingScreen({ ...e, params: { ...e.params, tab: 'agenda' } }) };
    },
  },
  'booking.cancel': {
    method: 'POST',
    async run(e: OpEnv) {
      const { d, a } = await appointmentOf(e);
      const r = await e.api('PATCH', `/api/sites/${d.site.id}/schedule`, { id: a.id, revision: a.revision, action: 'cancel' });
      if (!r.ok) refuse(r, 'キャンセルできませんでした。');
      return { message: a.email && r.data?.notified === false ? 'キャンセルしました（お客さまへの知らせは、送れませんでした）。' : 'キャンセルしました。' };
    },
  },
  'booking.party': {
    method: 'POST',
    async run(e: OpEnv) {
      const { d, a } = await appointmentOf(e), n = vNum(e.values, 'party');
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw fieldError('party', '人数を入れてください。');
      if (n === (a.party ?? 1)) return { message: '人数は、変わっていません。' };
      const r = await e.api('PATCH', `/api/sites/${d.site.id}/schedule`, { id: a.id, revision: a.revision, action: 'party', party: n });
      if (!r.ok) refuse(r, '人数を変えられませんでした。時間をおいて、もう一度お試しください。');
      return { message: `人数を、${n} 名に変えました。`, screen: await appointmentScreen(e) };
    },
  },
  // はじめに 1 回だけ：お店の受け方（担当者ごと・席や部屋・定員）に合う設定を入れる
  'booking.preset': {
    method: 'POST',
    async run(e: OpEnv) {
      const kind = e.params.kind;
      if (!isPreset(kind)) throw invalid('受け方を選び直してください。');
      await saveConfig(e, (c) => applyPreset(c, kind, defaultSchedule()));
      return { message: `「${PRESETS.find((x) => x.value === kind)!.label}」形にしました。上から順に、確かめてください。`, screen: await bookingScreen({ ...e, params: { ...e.params, tab: 'settings' } }) };
    },
  },
  // ホームページの無い会社が、予約だけ使いはじめる：お店の名前と連絡先で、公開しないサイトを 1 つ用意する
  'booking.start': {
    method: 'POST',
    async run(e: OpEnv) {
      const v = e.values, name = (vText(v, 'name') ?? '').trim();
      if (!name) throw fieldError('name', 'お店の名前を入れてください。');
      const industry = vText(v, 'industry') ?? '', r = await e.api('POST', '/api/sites', bookingSite({ name, industry: BOOKING_INDUSTRIES.some((x) => x.id === industry) ? industry : '', phone: vText(v, 'phone') ?? '', address: vText(v, 'address') ?? '' }));
      const site = need(r, '用意できませんでした。時間をおいて、もう一度お試しください。').site as { id?: string } | undefined;
      if (!site?.id) throw invalid('用意できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '用意しました。受付の設定を、上から順に決めてください。', open: toScreen('hp.booking', { site: site.id, tab: 'settings' }) };
    },
  },
  // ホームページは公開せずに、予約のページだけを出す・閉じる
  'booking.page': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e), open = e.params.open === '1', r = await e.api('POST', `/api/sites/${site}/schedule/page`, { open });
      if (!r.ok) refuse(r, '変えられませんでした。時間をおいて、もう一度お試しください。');
      return { message: open ? '予約のページを出しました。下の URL と QR コードから開けます。' : '予約のページを閉じました。', screen: await bookingScreen({ ...e, params: { ...e.params, tab: 'share' } }) };
    },
  },
  'booking.move': {
    method: 'POST',
    async run(e: OpEnv) {
      const { d, a } = await appointmentOf(e);
      const to = e.params.to;
      if (!to || !Number.isFinite(Date.parse(to))) throw invalid('日時を選び直してください。');
      const staff = e.params.staff && ID.test(e.params.staff) ? e.params.staff : '';
      const r = await e.api('PATCH', `/api/sites/${d.site.id}/schedule`, { id: a.id, revision: a.revision, action: 'reschedule', startsAt: new Date(to).toISOString(), staffId: staff });
      if (!r.ok) refuse(r, '日時を変えられませんでした。時間をおいて、もう一度お試しください。');
      return { message: '日時を変えました。' };
    },
  },
  'booking.renotify': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      const revision = Number(e.params.revision);
      if (!isUuid(e.params.id) || !Number.isInteger(revision)) throw invalid('このお知らせは、見つかりませんでした。画面を読み込み直してください。');
      const r = await e.api('PATCH', `/api/sites/${site}/schedule`, { action: 'retry-notification', id: e.params.id, revision });
      if (!r.ok) refuse(r, 'メールを送れませんでした。時間をおいて、もう一度お試しください。');
      if (r.data?.notified !== true) throw invalid('メールを送れませんでした。サイトの設定で、届け先のメールアドレスを確かめてください（23 時間より前のお知らせは、送り直せません）。');
      return { message: 'メールを送りました。' };
    },
  },
  'booking.rules': {
    method: 'PUT',
    async run(e: OpEnv) {
      const v = e.values;
      await saveConfig(e, (c) => {
        const enabled = vBool(v, 'enabled');
        if (enabled !== undefined) c.enabled = enabled;
        const mode = vText(v, 'paymentMode');
        if (mode !== undefined) { if (mode !== 'onsite' && mode !== 'prepay') throw fieldError('paymentMode', 'お支払い方法を選び直してください。'); c.paymentMode = mode; }
        const step = vText(v, 'step');
        if (step !== undefined) { if (!STEPS.includes(Number(step))) throw fieldError('step', '時刻の間隔を選び直してください。'); c.step = Number(step); }
        if ('leadMinutes' in v) c.leadMinutes = int(v, 'leadMinutes', 0, 10080, '分');
        if ('advanceDays' in v) c.advanceDays = int(v, 'advanceDays', 1, 180, '日数');
        if ('cancelHours' in v) c.cancelHours = int(v, 'cancelHours', 0, 168, '時間');
        const late = vText(v, 'afterCancel');
        if (late !== undefined) { const hit = AFTER_CANCEL.find((x) => x.value === late); if (!hit) throw fieldError('afterCancel', 'どれか 1 つを選んでください。'); c.afterCancel = hit.value; }
        if ('cancelNote' in v) { const note = (vText(v, 'cancelNote') ?? '').replace(/\s+/g, ' ').trim(); if (note.length > 200) throw fieldError('cancelNote', '200 字までです。'); c.cancelNote = note; }
        if (c.enabled && !c.services.length) throw fieldError('enabled', '予約を受け付けるには、メニューが要ります。先に、登録してください。');
      });
      return { message: SAVED };
    },
  },
  'booking.hours': {
    method: 'PUT',
    async run(e: OpEnv) {
      const weekly = readWeekly(e.values);
      const daysOff = readDaysOff(e.values);
      let followed = false;
      await saveConfig(e, (c) => { followed = setShopHours(c, weekly); c.daysOff = daysOff; });
      return { message: followed ? `${SAVED}担当者の勤務時間も、同じ時間にしました。` : SAVED };
    },
  },
  // 曜日をまとめて入れる（お店の営業時間。id があれば、その担当者の勤務時間）
  'booking.hours.fill': {
    method: 'POST',
    async run(e: OpEnv) {
      const v = e.values;
      const days = Array.from(new Set((vList(v, 'days') ?? []).map(Number))).filter((i) => Number.isInteger(i) && i >= 0 && i <= 6);
      if (!days.length) throw fieldError('days', '曜日を選んでください。');
      const start = minutesOf(v.start), end = minutesOf(v.end, true), restStart = minutesOf(v.restStart), restEnd = minutesOf(v.restEnd);
      if (start === null) throw fieldError('start', '始まりの時刻を入れてください。');
      if (end === null) throw fieldError('end', '終わりの時刻を入れてください。');
      if (start >= end) throw fieldError('end', '終わりの時刻は、始まりの時刻より後にしてください。');
      if (restStart !== null && restEnd === null) throw fieldError('restEnd', '昼休みの終わりの時刻を入れてください。');
      if (restStart === null && restEnd !== null) throw fieldError('restStart', '昼休みの始まりの時刻を入れてください。');
      if (restStart !== null && restEnd !== null && !(start < restStart && restStart < restEnd && restEnd < end)) throw fieldError('restStart', '昼休みは、始まりと終わりの間の時刻にしてください。');
      const one = () => (restStart !== null && restEnd !== null ? [{ start, end: restStart }, { start: restEnd, end }] : [{ start, end }]);
      const put = (w: Weekly): Weekly => w.map((h, i) => (days.includes(i) ? one() : h));
      const person = e.params.id;
      let followed = false;
      await saveConfig(e, (c) => {
        if (!person) { followed = setShopHours(c, put(c.weekly)); return; }
        const p = c.staff.find((x) => x.id === person);
        if (!p) throw notFound('この担当者は、見つかりませんでした。');
        p.weekly = put(p.weekly);
      });
      const label = MONDAY_FIRST.filter((i) => days.includes(i)).map((i) => WEEKDAYS[i]).join('・');
      const text = `${label}を ${timeOf(start)}〜${end === 1440 ? '24:00' : timeOf(end)} にしました。`;
      return { message: followed ? `${text}担当者の勤務時間も、同じ時間にしました。` : text, screen: await (person ? personScreen(e) : hoursScreen(e)) };
    },
  },
  'booking.person': {
    method: 'PUT',
    async run(e: OpEnv) {
      const creating = e.params.id === 'new';
      const name = nameOf(e.values), kana = readKana(e.values);
      const group = e.values.weekly && typeof e.values.weekly === 'object' && !Array.isArray(e.values.weekly) ? e.values.weekly as Values : null;
      const weekly = group ? readWeekly(group, 'weekly.') : null;
      const daysOff = 'daysOff' in e.values ? readDaysOff(e.values) : null;
      // 予定表の人（選んだときだけ、もう一度一覧を読んで確かめる。いま選んである人は、読めなくてもそのまま）
      const picked = 'member' in e.values ? vText(e.values, 'member') ?? '' : null, members = picked ? await readMembers(e) : null;
      let id = e.params.id;
      const calendarFor = (c: { staff: Person[] }, p: Person | null): { member?: number; memberName?: string } => {
        const m = memberValue(members, p, picked ?? '');
        if (!m) throw fieldError('member', '予定表の人を選び直してください。');
        const other = m.member ? c.staff.find((x) => x.member === m.member && x.id !== p?.id) : null;
        if (other) throw fieldError('member', `この人の予定表は、もう「${other.name}」につないでいます。`);
        return m;
      };
      const d = await saveConfig(e, (c) => {
        if (creating) {
          if (c.staff.length >= 30) throw invalid('担当者は 30 人までです。');
          id = randomUUID();
          c.staff.push({ id, name, ...(kana ? { kana } : {}), ...(picked === null ? {} : calendarFor(c, null)), weekly: weekly ?? structuredClone(c.weekly), daysOff: daysOff ?? [] } satisfies Person);
          return;
        }
        const p = c.staff.find((x) => x.id === id);
        if (!p) throw notFound('この担当者は、見つかりませんでした。');
        p.name = name;
        if (kana !== undefined) p.kana = kana;
        if (picked !== null) { const m = calendarFor(c, p); delete p.member; delete p.memberName; Object.assign(p, m); }
        if (weekly) p.weekly = weekly;
        if (daysOff) p.daysOff = daysOff;
      });
      return { message: creating ? '担当者を追加しました。' : SAVED, ...(creating ? { open: toScreen('hp.booking.person', { site: d.site.id, id }) } : {}) };
    },
  },
  'booking.person.delete': {
    method: 'DELETE',
    async run(e: OpEnv) {
      const id = e.params.id;
      await saveConfig(e, (c) => {
        if (!c.staff.some((x) => x.id === id)) throw notFound('この担当者は、見つかりませんでした。');
        const only = c.services.filter((s) => s.staffIds.length === 1 && s.staffIds[0] === id);
        if (only.length) throw invalid(`「${only[0].name}」は、この担当者だけが対応しています。先に、メニューの担当者を選び直してください。`);
        c.staff = c.staff.filter((x) => x.id !== id);
        c.services = c.services.map((s) => ({ ...s, staffIds: s.staffIds.filter((x) => x !== id) }));
      });
      return { message: '担当者を削除しました。' };
    },
  },
  'booking.resource.add': {
    method: 'POST',
    async run(e: OpEnv) {
      const name = nameOf(e.values), size = readSize(e.values);
      await saveConfig(e, (c) => {
        if (c.resources.length >= 30) throw invalid('設備は 30 個までです。');
        Object.assign(c, addResource(c, { id: randomUUID(), name, ...size } satisfies Resource));
      });
      return { message: '追加しました。' };
    },
  },
  'booking.resource': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const name = nameOf(e.values), size = readSize(e.values);
      const id = e.params.id;
      await saveConfig(e, (c) => {
        if (!c.resources.some((x) => x.id === id)) throw notFound('この設備は、見つかりませんでした。');
        c.resources = c.resources.map((x) => (x.id === id ? { ...('seats' in e.values || 'count' in e.values ? { id: x.id } : x), name, ...size } : x));
      });
      return { message: SAVED };
    },
  },
  'booking.resource.delete': {
    method: 'DELETE',
    async run(e: OpEnv) {
      const id = e.params.id;
      await saveConfig(e, (c) => {
        if (!c.resources.some((x) => x.id === id)) throw notFound('この設備は、見つかりませんでした。');
        c.resources = c.resources.filter((x) => x.id !== id);
        c.services = c.services.map((s) => ({ ...s, resourceIds: s.resourceIds.filter((x) => x !== id) }));
      });
      return { message: '設備を削除しました。' };
    },
  },
  'booking.service': {
    method: 'PUT',
    async run(e: OpEnv) {
      const creating = e.params.id === 'new';
      const v = e.values;
      const name = nameOf(v), kana = readKana(v);
      let id = e.params.id;
      const d = await saveConfig(e, (c) => {
        const cur = creating ? null : c.services.find((x) => x.id === id);
        if (!creating && !cur) throw notFound('このメニューは、見つかりませんでした。');
        // 受け方（担当者ごと・席の数・組の数・定員）。書いていなければ、いまのまま
        const said = vText(v, 'by'), by: TakeBy = TAKE_BY.find((x) => x.value === said)?.value ?? (cur ? takeBy(cur) : 'staff');
        const staffIds = by !== 'staff' ? [] : (vList(v, 'staffIds') ?? cur?.staffIds ?? []).filter((x) => c.staff.some((p) => p.id === x));
        if (by === 'staff' && !staffIds.length) throw fieldError('staffIds', '対応できる担当者を、1 人以上選んでください。');
        const resourceIds = by === 'group' || by === 'people' ? [] : (vList(v, 'resourceIds') ?? cur?.resourceIds ?? []).filter((x) => c.resources.some((r) => r.id === x));
        if (by === 'resource' && !resourceIds.length) throw fieldError('resourceIds', '使う席か部屋を、1 つ以上選んでください。');
        const price = 'price' in v ? int(v, 'price', 0, 10_000_000, '料金') : cur?.price ?? 0;
        const next: Service = {
          id: cur?.id ?? (id = randomUUID()), name, ...(kana ?? cur?.kana ? { kana: kana ?? cur?.kana } : {}),
          duration: 'duration' in v ? int(v, 'duration', 5, 480, 'かかる時間') : cur?.duration ?? 60,
          buffer: 'buffer' in v ? int(v, 'buffer', 0, 180, '片付けと準備の時間') : cur?.buffer ?? 15,
          price, ...(price === 0 && ('later' in v ? vBool(v, 'later') : cur?.later) ? { later: true as const } : {}),
          staffIds: Array.from(new Set(staffIds)), resourceIds: Array.from(new Set(resourceIds)),
          ...(by === 'resource' ? { seat: { by } } : by === 'group' ? { seat: { by, max: int(v, 'maxGroup', 1, GROUP_MAX, '組の数') } } : by === 'people' ? { seat: { by, max: int(v, 'maxPeople', 1, PARTY_MAX, '定員') } } : {}),
          ...readParty(v, cur), ...readAsk(v, cur),
        };
        if (creating) { if (c.services.length >= 50) throw invalid('メニューは 50 個までです。'); c.services.push(next); }
        else c.services = c.services.map((x) => (x.id === next.id ? next : x));
      });
      return { message: creating ? 'メニューを追加しました。' : SAVED, ...(creating ? { open: toScreen('hp.booking.service', { site: d.site.id, id }) } : {}) };
    },
  },
  'booking.service.delete': {
    method: 'DELETE',
    async run(e: OpEnv) {
      const id = e.params.id;
      await saveConfig(e, (c) => {
        if (!c.services.some((x) => x.id === id)) throw notFound('このメニューは、見つかりませんでした。');
        c.services = c.services.filter((x) => x.id !== id);
        if (c.enabled && !c.services.length) throw invalid('受付中は、メニューを 0 にできません。先に「受付ルール」で、オンライン予約の受け付けを止めてください。');
      });
      return { message: 'メニューを削除しました。' };
    },
  },
  // 予約時の支払いの入金先をつなぐ（Stripe の登録の画面を開く）。LARU アカウントの形は会社の口座（ショップの shop.connect と同じ口）
  'booking.connect': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      const r = e.ctx.scope.mode === 'larubot' ? await e.api('POST', '/api/laru/payments/connect', {}) : await e.api('POST', `/api/sites/${site}/schedule/payments`, {});
      const url = r.ok && typeof r.data?.url === 'string' ? r.data.url as string : '';
      if (!/^https:\/\//.test(url)) throw failFrom(r.ok ? { status: 503, ok: false, data: {} } : r, 'Stripe を開けませんでした。時間をおいて、もう一度お試しください。');
      return { open: { url } };
    },
  },
  /** サイトに、予約の欄を置く（予約の節があれば、どのページのものでも、空いている時間から選ぶ形に替える）。公開は、別に行う */
  'booking.install': {
    method: 'POST',
    async run(e: OpEnv) {
      const { site, version } = await loadSite(e);
      const raw = site.blocks_json as SiteBlock[] | { v: number; pages: Array<{ blocks: SiteBlock[] } & Record<string, unknown>> } | null;
      const id = `booking-${randomUUID().slice(0, 8)}`;
      const blocks_json = Array.isArray(raw) || !raw
        ? installSchedule([{ blocks: (raw as SiteBlock[] | null) ?? [] }], id).pages[0].blocks
        : { ...raw, pages: installSchedule(raw.pages, id).pages };
      need(await e.api('PUT', `/api/sites/${site.id}`, { blocks_json, ...(version ? { expected_version: version } : {}) }), '予約の欄を置けませんでした。時間をおいて、もう一度お試しください。');
      return { message: site.published ? 'サイトに、予約の欄を用意しました。公開し直すと出ます。' : 'サイトに、予約の欄を用意しました。サイトを公開すると、予約を受け付けられます。',
        screen: await bookingScreen({ ...e, params: { ...e.params, tab: 'share' } }) };
    },
  },
};

/** サイトが 1 つも無い会社：予約だけ使うか、ホームページも作るか */
const noSiteScreen = async (e: Env): Promise<Screen | null> => !(await seatsReady(e.ctx.service())) ? null : ({ screen: 'hp.booking', title: '予約管理', blocks: isAdmin(e.ctx) ? [
  { type: 'form', id: 'start', title: '予約だけ使う', help: 'ホームページが無くても使えます。予約のページの URL と QR コードが作れて、AI の電話とチャットからの予約も入ります。', fields: [
    { key: 'name', label: 'お店の名前（お客さまに見えます）', type: 'text', value: '', required: true, max: 120, placeholder: '例：喫茶 余白' },
    { key: 'industry', label: '業種', type: 'select', value: '', options: [{ value: '', label: '選んでください' }, ...BOOKING_INDUSTRIES.map((x) => ({ value: x.id, label: x.name }))] },
    { key: 'phone', label: '電話番号', type: 'text', input: 'tel', value: '', max: 40, help: '予約のページと、お客さまへのメールに出ます。' },
    { key: 'address', label: '住所', type: 'text', value: '', max: 200 },
  ], submit: { label: '受付の設定へ進む', method: 'POST', path: doPath('booking.start') } },
  { type: 'note', tone: 'info', title: 'ホームページも作る', text: 'ホームページを作って、その中に予約の欄を置きます。', action: { label: 'サイトを作る', open: { native: 'hp.new-site', id: 'new' } } },
] : [{ type: 'note', tone: 'info', text: 'まだ予約を用意していません。会社の管理者の方が、用意できます。' }] });

export const bookingModule: Module = {
  screens: {
    'hp.booking': anySite('hp.booking', '予約管理', (e) => bookingScreen(e), { booking: true, none: noSiteScreen }), 'hp.booking.add': addScreen, 'hp.booking.block': blockScreen, 'hp.appointment': appointmentScreen, 'hp.appointment.move': moveScreen,
    'hp.booking.hours': hoursScreen, 'hp.booking.staff': staffScreen, 'hp.booking.person': personScreen,
    'hp.booking.resources': resourcesScreen, 'hp.booking.services': servicesScreen, 'hp.booking.service': serviceScreen, 'hp.booking.rules': rulesScreen,
  },
  ops,
};
