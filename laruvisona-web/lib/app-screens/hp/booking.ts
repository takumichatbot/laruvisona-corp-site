/*
  HP：予約管理（Web の /laruHP/booking/schedule＝components/scheduling/ScheduleManager と同じ仕事）。2026-12-17
  ・予約一覧：カレンダー（日ごとの予約の数）→ その日の予約 → 1 件（連絡先・日時変更・キャンセル）。最近の変更と、通知の再送
  ・受付の設定：受付ルール・営業時間・担当者・部屋と設備・メニュー（Web は 1 枚の長い画面。アプリは、まとまりごとの画面に分けて、その場で保存する）
  ・サイトに設置・共有：予約欄をサイトに置く・公開と受付の状態・お客さま向けの予約 URL と QR コード
  読み書きは、今ある API（/api/sites/[id]/schedule・schedule/slots・schedule/payments）をそのまま使う。言葉は Web の画面と同じ。
  時刻は、すべて日本の時刻（お店の時刻）。
*/
import { WEEKDAYS, clock, defaultWeekly, jstDay, validDay, type Person, type Resource, type ScheduleConfig, type Service, type Weekly } from '@/lib/scheduling/config';
import { bookingPublicUrl, installScheduleBlock } from '@/lib/scheduling/setup';
import { randomUUID } from 'node:crypto';
import type { Block as SiteBlock } from '@/types/laruHP';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import type { ApiResult } from '../internal-api';
import {
  AppFail, count, doPath, fieldError, invalid, isUuid, notFound, shortTime, toScreen, vBool, vItems, vList, vNum, vText,
  type Action, type Block, type Field, type Row, type Screen, type Values,
} from '../wire';
import { loadSite, siteIdOf } from './common';

type Appointment = {
  id: string; service_id: string; service_name: string; staff_id: string; staff_name: string; resource_id: string | null; resource_name: string | null;
  starts_at: string; ends_at: string; price: number; name: string; email: string; phone: string | null; status: string; revision: number;
  payment_status: string | null; hold_until: string | null;
};
type BookingEvent = { id: string; appointment_id: string; revision: number; action: string; created_at: string; notified: boolean | null };
type Loaded = {
  site: { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean };
  config: ScheduleConfig; version: number; appointments: Appointment[]; events: BookingEvent[]; month?: { month: string; days: Record<string, number> };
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
const statusOf = (a: Appointment) => STATUS[a.status] ?? '確定';
const PAY: Record<string, string> = { paid: '支払い済み', refunded: '返金済み', refund_pending: '返金の手続き中', review: '確認中', pending: '支払い待ち', failed: '支払いできませんでした' };

/** 今ある API の断り：設定の準備ができていない（表がまだ無い）ときは、その文で断る */
function refuse(r: ApiResult, fallback: string): never {
  if (r.status === 503 && r.data?.migrationPending) throw new AppFail(503, '本格予約の公開準備中です。', { code: 'migration_pending' });
  throw failFrom(r, fallback);
}
async function load(e: Env, o: { day?: string; month?: string } = {}): Promise<Loaded> {
  const site = siteIdOf(e);
  const q = new URLSearchParams();
  if (o.day) q.set('day', o.day);
  if (o.month) q.set('month', o.month);
  const r = await e.api('GET', `/api/sites/${site}/schedule${q.size ? `?${q}` : ''}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  if (!r.ok) refuse(r, '予約を読み込めませんでした。');
  return r.data as Loaded;
}
/** 設定を読み、変えて、保存する（版つき。別の画面で変わっていたら、今ある API が断る） */
async function saveConfig(e: Env, change: (c: ScheduleConfig) => ScheduleConfig | void): Promise<Loaded> {
  const d = await load(e);
  const config: ScheduleConfig = structuredClone(d.config);
  const next = change(config) ?? config;
  const r = await e.api('PUT', `/api/sites/${d.site.id}/schedule`, { config: next, version: d.version });
  if (!r.ok) refuse(r, '予約設定を保存できませんでした。');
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
      blocks.push({ type: 'note', tone: 'info', title: '予約受付を準備しましょう', text: '営業時間・担当者・設備・メニュー・受付ルールを決めると、サイトで予約を受け付けられます。',
        ...(write ? { action: { label: '受付の設定へ', style: 'primary' as const, open: toTab('settings') } } : {}) });
    } else {
      blocks.push({ type: 'note', tone: d.config.enabled ? 'ok' : 'warn', title: d.config.enabled ? '予約受付中' : '予約受付を停止中',
        text: d.config.enabled ? 'サイトの予約ページで、予約を受け付けています。' : '受付停止中も、入っている予約の確認・キャンセルはできます。',
        ...(!d.config.enabled && write ? { action: { label: '受付の設定へ', open: toTab('settings') } } : {}) });
    }
    const counts = d.month?.days ?? {};
    // カレンダー：日ごとの予約の数。休業日は「休」
    const cells = new Map<string, { date: string; count?: number; state?: string; label?: string }>();
    for (const [date, n] of Object.entries(counts)) cells.set(date, { date, count: n });
    for (const date of d.config.daysOff) if (date.startsWith(month)) cells.set(date, { ...(cells.get(date) ?? { date }), state: 'off', label: '休' });
    blocks.push({ type: 'calendar', month, open: toScreen('hp.booking', { site, tab: 'agenda' }), days: Array.from(cells.values()) });
    const items: Row[] = d.appointments.map((a) => ({
      id: a.id, title: `${a.name} 様`,
      sub: [`${hm(a.starts_at)}〜${hm(a.ends_at)}`, a.service_name, `${count(a.price)}円`].join('・'),
      meta: a.staff_name + (a.resource_name ? ` ／ ${a.resource_name}` : ''),
      badge: { text: statusOf(a), tone: a.status === 'confirmed' || !STATUS[a.status] ? 'soft' : 'line' },
      open: toScreen('hp.appointment', { site, id: a.id, date: day }),
    }));
    blocks.push({ type: 'list', id: 'appointments', title: `${dayLabel(day)}の予約`, items, empty: 'この日の予約はありません。' });
    if (d.events.length) {
      blocks.push({ type: 'list', id: 'events', title: '最近の変更', items: d.events.slice(0, 10).map((ev) => ({
        id: ev.id,
        title: ev.action === 'created' ? '予約が入りました' : ev.action === 'cancel' ? 'キャンセルがありました' : '日時が変更されました',
        // 通知メールを送れたと確かめられていないものには、再送を出す（Web の画面と同じ）
        ...(ev.notified ? {} : { sub: 'メール通知は未確認' }),
        meta: shortTime(ev.created_at),
        ...(!ev.notified && write ? { actions: [{ label: '通知を再送', method: 'POST' as const, path: doPath('booking.renotify', { site, id: ev.appointment_id, revision: ev.revision }) }] } : {}),
      })) });
    }
  } else if (tab === 'settings') {
    const c = d.config;
    const openDays = c.weekly.map((h, i) => (h.length ? WEEKDAYS[i] : '')).filter(Boolean).join('');
    blocks.push({ type: 'note', tone: c.enabled ? 'ok' : 'info', title: c.enabled ? '予約受付中' : d.version === 0 ? '予約受付を準備しましょう' : '予約受付を停止中',
      text: d.version === 0 ? '上から順に決めて、最後に「受付ルール」でオンライン予約を受け付けるようにします。' : '設定変更で既存の予約は変更されません。今後の予約がある担当者・設備・メニューは削除できません。' });
    blocks.push({ type: 'list', id: 'settings', items: [
      { id: 'hours', title: '営業時間', sub: openDays ? `${openDays}・休業日 ${c.daysOff.length} 日` : 'まだ決めていません', open: toScreen('hp.booking.hours', { site }) },
      { id: 'staff', title: '担当者', sub: c.staff.length ? c.staff.map((x) => x.name).join('・') : 'まだいません', badge: { text: String(c.staff.length), tone: 'line' }, open: toScreen('hp.booking.staff', { site }) },
      { id: 'resources', title: '部屋・設備', sub: c.resources.length ? c.resources.map((x) => x.name).join('・') : '施術ベッドや相談室など（無くてもかまいません）', badge: { text: String(c.resources.length), tone: 'line' }, open: toScreen('hp.booking.resources', { site }) },
      { id: 'services', title: 'メニュー', sub: c.services.length ? c.services.map((x) => x.name).join('・') : 'まだありません', badge: { text: String(c.services.length), tone: 'line' }, open: toScreen('hp.booking.services', { site }) },
      { id: 'rules', title: '受付ルール', sub: `${c.enabled ? '受付中' : '停止中'}・${c.step}分ごと・${c.advanceDays}日先まで`, open: toScreen('hp.booking.rules', { site }) },
    ] });
    blocks.push({ type: 'buttons', items: [{ label: 'サイトへの設置へ進む', open: toTab('share') }] });
  } else {
    const url = bookingPublicUrl({ slug: d.site.slug, custom_domain: d.site.custom_domain });
    const ready = d.site.published && d.config.enabled && d.version > 0;
    const { site: full } = await loadSite(e);
    const pages = (full.blocks_json && !Array.isArray(full.blocks_json) ? (full.blocks_json as { pages?: Array<{ blocks?: SiteBlock[] }> }).pages ?? [] : [{ blocks: (full.blocks_json as SiteBlock[] | null) ?? [] }]);
    const placed = pages.some((p) => (p.blocks ?? []).some((b) => b.type === 'booking' && (b.data as { mode?: string } | undefined)?.mode === 'schedule'));
    blocks.push({ type: 'steps', title: '予約を受け付ける準備', items: [
      { title: '受付の設定を保存', done: d.version > 0, text: d.version > 0 ? '保存した設定があります。' : '営業時間・担当者・メニューを決めて保存します。',
        ...(d.version === 0 && write ? { action: { label: '受付の設定へ', open: toTab('settings') } } : {}) },
      { title: '予約ボタンを置いて、サイトを公開', done: placed && d.site.published,
        text: [placed ? 'サイトに予約欄があります。' : 'サイトに予約欄を置きます。', d.site.published ? 'サイトは公開済みです。予約ボタンの反映は公開ページで確認してください。' : 'サイトはまだ非公開です。'].join(''),
        ...(!placed && write ? { action: { label: '予約欄を置く', style: 'primary' as const, method: 'POST' as const, path: doPath('booking.install', { site }) } }
          : !d.site.published || placed ? { action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site }) } } : {}) },
      { title: 'オンライン受付を開始', done: d.config.enabled, text: d.config.enabled ? '受付する設定が保存されています。' : '「受付ルール」で、オンライン予約を受け付けるようにします。',
        ...(!d.config.enabled && write ? { action: { label: '受付ルールへ', open: toScreen('hp.booking.rules', { site }) } } : {}) },
    ] });
    if (!ready) {
      blocks.push({ type: 'note', tone: 'info', title: 'URL・QRでご案内', text: '公開と受付開始が済むと、配布用URLとQRコードを使えます。' });
    } else {
      blocks.push({ type: 'copy', title: 'URL・QRでご案内', label: 'お客様向けの予約URL', text: url });
      blocks.push({ type: 'qr', text: url, caption: '店頭の案内やSNSに使えます。配布前にスマホで読み取り、正しい店舗の予約ページが開くことを確認してください。' });
      if (/^https?:\/\//.test(url)) blocks.push({ type: 'buttons', items: [{ label: '予約ページを確認', open: { url } }] });
    }
  }
  return { screen: 'hp.booking', title: '予約管理', sub: d.site.name, blocks };
}

/* ── 予約 1 件 ── */
async function appointmentOf(e: Env): Promise<{ d: Loaded; a: Appointment; day: string }> {
  const day = validDay(e.params.date) ? e.params.date : jstDay(e.now);
  if (!isUuid(e.params.id)) throw notFound('この予約は、見つかりませんでした。');
  const d = await load(e, { day });
  const a = d.appointments.find((x) => x.id === e.params.id);
  if (!a) throw notFound('この予約は、見つかりませんでした（日時が変わったか、別のサイトのものです）。');
  return { d, a, day };
}
async function appointmentScreen(e: Env): Promise<Screen> {
  const { d, a, day } = await appointmentOf(e);
  const write = canWrite(e.ctx);
  const site = d.site.id;
  const blocks: Block[] = [];
  blocks.push({ type: 'kv', rows: [
    { label: 'お名前', value: `${a.name} 様` },
    { label: '日時', value: `${dayLabel(jstDay(new Date(a.starts_at)))} ${hm(a.starts_at)}〜${hm(a.ends_at)}` },
    { label: 'メニュー', value: `${a.service_name}・${count(a.price)}円` },
    { label: '担当者', value: a.staff_name },
    ...(a.resource_name ? [{ label: '設備', value: a.resource_name }] : []),
    { label: '状態', value: statusOf(a), kind: 'badge' as const },
    ...(a.payment_status && a.payment_status !== 'onsite' ? [{ label: '決済', value: PAY[a.payment_status] ?? a.payment_status }] : []),
    ...(a.email ? [{ label: 'メールアドレス', value: a.email, kind: 'email' as const }] : []),
    ...(a.phone ? [{ label: '電話番号', value: a.phone, kind: 'tel' as const }] : []),
  ] });
  const acts: Action[] = [];
  if (a.phone) acts.push({ label: '電話をかける', open: { tel: a.phone } });
  if (write && a.status === 'confirmed') {
    acts.push({ label: '日時変更', open: toScreen('hp.appointment.move', { site, id: a.id, from: day, date: jstDay(new Date(a.starts_at)) }) });
    acts.push({ label: 'キャンセル', style: 'danger', method: 'POST', path: doPath('booking.cancel', { site, id: a.id, date: day }), then: 'back',
      confirm: { title: `${a.name}様の予約をキャンセルしますか？`, text: 'お客さまへ、キャンセルの知らせを送ります。', ok: 'キャンセルする' } });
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
  const people = d.config.staff.filter((p) => !service || service.staffIds.includes(p.id));
  const staff = people.some((p) => p.id === e.params.staff) ? e.params.staff : '';
  const r = await e.api('GET', `/api/sites/${site}/schedule/slots?day=${day}&appointmentId=${a.id}${staff ? `&staffId=${encodeURIComponent(staff)}` : ''}`);
  if (!r.ok) refuse(r, '空き時間を読み込めませんでした。');
  const slots = (Array.isArray(r.data?.slots) ? r.data.slots : []) as Array<{ startsAt: string }>;
  const blocks: Block[] = [
    { type: 'kv', rows: [{ label: 'いまの日時', value: `${dayLabel(jstDay(new Date(a.starts_at)))} ${hm(a.starts_at)}〜${hm(a.ends_at)}` }, { label: 'メニュー', value: a.service_name }, { label: '担当者', value: a.staff_name }] },
    { type: 'calendar', title: '変更先の日付', month, days: [], open: toScreen('hp.appointment.move', { site, id: a.id, from, ...(staff ? { staff } : {}) }) },
    {
      type: 'list', id: 'slots', title: `${dayLabel(day)}の空き時間`,
      filters: people.length > 1 ? [{ key: 'staff', label: '担当者', value: staff, options: [{ value: '', label: '指名なし' }, ...people.map((p) => ({ value: p.id, label: p.name }))] }] : [],
      items: slots.slice(0, 100).map((s) => ({
        id: s.startsAt, title: hm(s.startsAt),
        press: { label: 'この時間に変更', method: 'POST' as const, then: 'back' as const,
          path: doPath('booking.move', { site, id: a.id, date: from, to: s.startsAt, ...(staff ? { staff } : {}) }),
          confirm: { title: `${a.name} 様の日時変更`, text: `${dayLabel(day)} ${hm(s.startsAt)} からに変更します。お客さまへ、変更の知らせを送ります。`, ok: '変更を確定' } },
      })),
      empty: '変更できる空き時間がありません。',
    },
  ];
  return { screen: 'hp.appointment.move', title: '日時変更', sub: `${a.name} 様`, blocks };
}

/* ── 受付の設定 ── */
const timeOf = (minutes: number) => clock(minutes % 1440);
const minutesOf = (v: unknown, end = false): number | null => {
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return null;
  const n = Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  return end && n === 0 ? 1440 : n;                // 終了 00:00 は、翌日 0 時
};
/** 曜日ごとの時間帯の入力（7 つのくり返し。1 日 4 つまで） */
function weeklyFields(weekly: Weekly, ro: boolean): Field[] {
  return WEEKDAYS.map((w, i) => ({
    key: `d${i}`, label: `${w}曜`, type: 'repeat' as const, readonly: ro, item_label: '時間帯', add_label: '時間帯を追加', max: 4, compact: true,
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
      if (start >= end) throw fieldError(`${prefix}d${i}.${j}.end`, '終了時刻は開始時刻より後にしてください');
      return { start, end };
    }).sort((x, y) => x.start - y.start);
    if (out.some((h, j) => j > 0 && h.start < out[j - 1].end)) throw fieldError(`${prefix}d${i}`, `${w}曜の時間帯が重なっています。`);
    return out;
  });
}
const daysOffField = (days: string[], ro: boolean): Field => ({
  key: 'daysOff', label: '休業日・お休み', type: 'repeat', readonly: ro, item_label: 'お休みの日', add_label: 'お休みの日を足す', max: 366, compact: true,
  value: days.map((day) => ({ day })), fields: [{ key: 'day', label: '日付', type: 'date', required: true, readonly: ro }],
});
function readDaysOff(v: Values): string[] {
  const out: string[] = [];
  (vItems(v, 'daysOff') ?? []).forEach((it, i) => {
    if (!validDay(it.day)) throw fieldError(`daysOff.${i}.day`, '休業日を正しく入力してください');
    out.push(it.day as string);
  });
  return Array.from(new Set(out)).sort();
}

async function hoursScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const ro = !canWrite(e.ctx);
  return {
    screen: 'hp.booking.hours', title: '営業時間', sub: '日本時間で設定します。昼休みは時間帯を分けてください。終了00:00は翌日0時です。',
    blocks: [{
      type: 'form', id: 'hours', help: '時間帯の無い曜日は、休業日になります。',
      fields: [...weeklyFields(d.config.weekly, ro), daysOffField(d.config.daysOff, ro)],
      ...(ro ? {} : { submit: { label: '設定を保存', method: 'PUT' as const, path: doPath('booking.hours', { site: d.site.id }) } }),
    }],
  };
}

async function staffScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const write = canWrite(e.ctx);
  const site = d.site.id;
  return {
    screen: 'hp.booking.staff', title: '担当者', sub: '営業時間と勤務時間が重なる時間だけ予約できます。',
    blocks: [{
      type: 'list', id: 'staff', empty: '担当者がいません。',
      items: d.config.staff.map((p) => ({
        id: p.id, title: p.name || '未入力',
        sub: `${p.weekly.map((h, i) => (h.length ? WEEKDAYS[i] : '')).filter(Boolean).join('') || '勤務なし'}${p.daysOff.length ? `・お休み ${p.daysOff.length} 日` : ''}`,
        open: toScreen('hp.booking.person', { site, id: p.id }),
      })),
      ...(write && d.config.staff.length < 30 ? { add: { label: '担当者を追加', open: toScreen('hp.booking.person', { site, id: 'new' }) } } : {}),
    }],
  };
}
async function personScreen(e: Env): Promise<Screen> {
  const d = await load(e);
  const creating = e.params.id === 'new';
  const p = creating ? null : d.config.staff.find((x) => x.id === e.params.id);
  if (!creating && !p) throw notFound('この担当者は、見つかりませんでした。');
  const ro = !canWrite(e.ctx);
  const site = d.site.id;
  const blocks: Block[] = [{
    type: 'form', id: 'person',
    fields: [
      { key: 'name', label: '表示名', type: 'text', value: p?.name ?? '', required: true, max: 80, readonly: ro, placeholder: `担当者${d.config.staff.length + 1}` },
      { key: 'weekly', label: '勤務時間', type: 'group', readonly: ro, fields: weeklyFields(p?.weekly ?? d.config.weekly ?? defaultWeekly(), ro), help: '時間帯の無い曜日は、勤務なしです。' },
      daysOffField(p?.daysOff ?? [], ro),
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
  const nameField = (value = ''): Field => ({ key: 'name', label: '設備名', type: 'text', value, required: true, max: 80, placeholder: '例：施術ベッド 1・相談室' });
  return {
    screen: 'hp.booking.resources', title: '部屋・設備', sub: '施術ベッドや相談室など、同時に使えないものを1つずつ登録します。',
    blocks: [{
      type: 'list', id: 'resources', empty: '部屋・設備は、まだありません（無くても、予約は受け付けられます）。',
      items: d.config.resources.map((r) => ({
        id: r.id, title: r.name || '未入力',
        ...(write ? { actions: [
          { label: '名前を変える', method: 'PATCH' as const, path: doPath('booking.resource', { site, id: r.id }), input: [nameField(r.name)] },
          { label: '削除', style: 'danger' as const, method: 'DELETE' as const, path: doPath('booking.resource.delete', { site, id: r.id }),
            confirm: { title: `「${r.name}」を削除しますか？`, text: '今後の予約がある設備は、削除できません。', ok: '削除する' } },
        ] } : {}),
      })),
      ...(write && d.config.resources.length < 30 ? { add: { label: '設備を追加', method: 'POST' as const, path: doPath('booking.resource.add', { site }), input: [nameField()] } } : {}),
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
      type: 'list', id: 'services', empty: 'メニューがありません。',
      items: d.config.services.map((s) => ({
        id: s.id, title: s.name || '未入力', sub: `${s.duration}分${s.buffer ? `＋準備 ${s.buffer}分` : ''}・${count(s.price)}円`,
        meta: `担当 ${s.staffIds.length} 人`, open: toScreen('hp.booking.service', { site, id: s.id }),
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
  if (!d.config.staff.length) blocks.push({ type: 'note', tone: 'warn', text: '先に、担当者を 1 人以上登録してください。', action: { label: '担当者へ', open: toScreen('hp.booking.staff', { site }) } });
  blocks.push({
    type: 'form', id: 'service',
    fields: [
      { key: 'name', label: 'メニュー名', type: 'text', value: s?.name ?? '', required: true, max: 80, readonly: ro, placeholder: '例：カット・カウンセリング' },
      { key: 'duration', label: '所要時間（分）', type: 'number', value: s?.duration ?? 60, min: 5, max: 480, step: 5, unit: '分', required: true, readonly: ro },
      { key: 'buffer', label: '後片付け・準備（分）', type: 'number', value: s?.buffer ?? 15, min: 0, max: 180, step: 5, unit: '分', required: true, readonly: ro },
      { key: 'price', label: '来店時の料金（円）', type: 'number', value: s?.price ?? 0, min: 0, max: 10_000_000, unit: '円', required: true, readonly: ro },
      { key: 'staffIds', label: '対応できる担当者（1人以上）', type: 'multi', required: true, readonly: ro, value: s?.staffIds ?? d.config.staff.slice(0, 1).map((p) => p.id), options: d.config.staff.map((p) => ({ value: p.id, label: p.name || '未入力' })) },
      ...(d.config.resources.length ? [{ key: 'resourceIds', label: '使用する設備候補', type: 'multi' as const, readonly: ro, value: s?.resourceIds ?? [], options: d.config.resources.map((r) => ({ value: r.id, label: r.name || '未入力' })),
        help: '選んだ中から空いている1つを確保。未選択なら設備不要' }] : []),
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
  // 入金先の言葉は Web の画面と同じ。LARU アカウントの形では、入金先は会社の口座（ショップと同じ）。つなぐのは会社の管理者だけ
  const payHelp = prepay ? 'Stripeへの入金先を確認済みです。無料メニューは決済なしで確定します。'
    : !pay.ok ? '入金先の状態を確認できませんでした'
    : !available ? '事前決済は順次提供の準備中です（いまは来店時払いでご利用いただけます）。'
    : connected ? 'Stripe側の本人確認または入金設定を完了してください。' : '売上を受け取るStripe口座を接続してください。';
  const canConnect = available && !prepay && !ro && (e.ctx.scope.mode === 'larubot' ? pay.data?.can_connect === true : isAdmin(e.ctx));
  const blocks: Block[] = [];
  if (!c.staff.length || !c.services.length) blocks.push({ type: 'note', tone: 'warn', text: '受付にはメニューと担当者が必要です' });
  if (available && !prepay) {
    blocks.push({ type: 'note', title: '予約時の支払いの入金先', tone: 'info', text: payHelp,
      ...(canConnect ? { action: { label: connected ? 'Stripeの設定を続ける' : 'Stripeを接続する', method: 'POST' as const, path: doPath('booking.connect', { site: d.site.id }) } } : {}) });
    if (!canConnect && !ro) blocks.push({ type: 'note', tone: 'info', text: '入金先の接続は、会社の管理者だけができます。' });
  }
  blocks.push({
    type: 'form', id: 'rules',
    fields: [
      { key: 'enabled', label: 'オンライン予約を受け付ける', type: 'toggle', value: c.enabled, readonly: ro },
      { key: 'paymentMode', label: 'お支払い方法', type: 'radio', value: prepay ? c.paymentMode ?? 'onsite' : 'onsite', readonly: ro || !prepay,
        options: [{ value: 'onsite', label: '来店時に支払う' }, ...(prepay ? [{ value: 'prepay', label: '予約時にStripeで支払う' }] : [])],
        help: payHelp },
      { key: 'step', label: '開始時刻の間隔', type: 'select', value: String(c.step), required: true, readonly: ro, options: STEPS.map((n) => ({ value: String(n), label: `${n}分` })) },
      { key: 'leadMinutes', label: '何分前まで予約できるか', type: 'number', value: c.leadMinutes, min: 0, max: 10080, unit: '分', required: true, readonly: ro },
      { key: 'advanceDays', label: '何日先まで予約できるか', type: 'number', value: c.advanceDays, min: 1, max: 180, unit: '日', required: true, readonly: ro },
      { key: 'cancelHours', label: '何時間前まで変更・キャンセルできるか', type: 'number', value: c.cancelHours, min: 0, max: 168, unit: '時間', required: true, readonly: ro },
    ],
    help: (c.paymentMode === 'prepay' && prepay ? '有料メニューはStripeでの支払い完了後に確定します。キャンセル時は返金状態を確認してから枠を解放します。' : '予約は即時確定・来店時のお支払いです。') + ' 設定変更で既存の予約は変更されません。',
    ...(ro ? {} : { submit: { label: '設定を保存', method: 'PUT' as const, path: doPath('booking.rules', { site: d.site.id }) } }),
  });
  blocks.push({ type: 'buttons', items: [{ label: 'サイトへの設置へ進む', open: toScreen('hp.booking', { site: d.site.id, tab: 'share' }) }] });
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
  if (!name) throw fieldError('name', '名前を入力してください（80文字以内）');
  if (name.length > 80) throw fieldError('name', '80 字までです。');
  return name;
};
const SAVED = '予約設定を保存しました';

const ops: Module['ops'] = {
  'booking.cancel': {
    method: 'POST',
    async run(e: OpEnv) {
      const { d, a } = await appointmentOf(e);
      const r = await e.api('PATCH', `/api/sites/${d.site.id}/schedule`, { id: a.id, revision: a.revision, action: 'cancel' });
      if (!r.ok) refuse(r, 'キャンセルできませんでした。');
      return { message: r.data?.notified === false ? 'キャンセルしました（お客さまへの知らせは、送れませんでした）。' : 'キャンセルしました。' };
    },
  },
  'booking.move': {
    method: 'POST',
    async run(e: OpEnv) {
      const { d, a } = await appointmentOf(e);
      const to = e.params.to;
      if (!to || !Number.isFinite(Date.parse(to))) throw invalid('日時を確認してください');
      const staff = e.params.staff && ID.test(e.params.staff) ? e.params.staff : '';
      const r = await e.api('PATCH', `/api/sites/${d.site.id}/schedule`, { id: a.id, revision: a.revision, action: 'reschedule', startsAt: new Date(to).toISOString(), staffId: staff });
      if (!r.ok) refuse(r, '日時を変更できませんでした。');
      return { message: '予約日時を変更しました' };
    },
  },
  'booking.renotify': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      const revision = Number(e.params.revision);
      if (!isUuid(e.params.id) || !Number.isInteger(revision)) throw invalid('通知を確認してください');
      const r = await e.api('PATCH', `/api/sites/${site}/schedule`, { action: 'retry-notification', id: e.params.id, revision });
      if (!r.ok) refuse(r, '通知を再送できませんでした。');
      if (r.data?.notified !== true) throw invalid('通知できませんでした。通知先・メール設定を確認してください。受付から23時間以上経過した通知は自動再送しません。');
      return { message: '通知メールを送信しました' };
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
        if (mode !== undefined) { if (mode !== 'onsite' && mode !== 'prepay') throw fieldError('paymentMode', 'お支払い方法を選び直してください'); c.paymentMode = mode; }
        const step = vText(v, 'step');
        if (step !== undefined) { if (!STEPS.includes(Number(step))) throw fieldError('step', '予約間隔が正しくありません'); c.step = Number(step); }
        if ('leadMinutes' in v) c.leadMinutes = int(v, 'leadMinutes', 0, 10080, '分');
        if ('advanceDays' in v) c.advanceDays = int(v, 'advanceDays', 1, 180, '日数');
        if ('cancelHours' in v) c.cancelHours = int(v, 'cancelHours', 0, 168, '時間');
        if (c.enabled && (!c.staff.length || !c.services.length)) throw fieldError('enabled', '受付にはメニューと担当者が必要です');
      });
      return { message: SAVED };
    },
  },
  'booking.hours': {
    method: 'PUT',
    async run(e: OpEnv) {
      const weekly = readWeekly(e.values);
      const daysOff = readDaysOff(e.values);
      await saveConfig(e, (c) => { c.weekly = weekly; c.daysOff = daysOff; });
      return { message: SAVED };
    },
  },
  'booking.person': {
    method: 'PUT',
    async run(e: OpEnv) {
      const creating = e.params.id === 'new';
      const name = nameOf(e.values);
      const group = e.values.weekly && typeof e.values.weekly === 'object' && !Array.isArray(e.values.weekly) ? e.values.weekly as Values : null;
      const weekly = group ? readWeekly(group, 'weekly.') : null;
      const daysOff = 'daysOff' in e.values ? readDaysOff(e.values) : null;
      let id = e.params.id;
      const d = await saveConfig(e, (c) => {
        if (creating) {
          if (c.staff.length >= 30) throw invalid('担当者は 30 人までです。');
          id = randomUUID();
          c.staff.push({ id, name, weekly: weekly ?? structuredClone(c.weekly), daysOff: daysOff ?? [] } satisfies Person);
          return;
        }
        const p = c.staff.find((x) => x.id === id);
        if (!p) throw notFound('この担当者は、見つかりませんでした。');
        p.name = name;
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
      const name = nameOf(e.values);
      await saveConfig(e, (c) => {
        if (c.resources.length >= 30) throw invalid('設備は 30 個までです。');
        c.resources.push({ id: randomUUID(), name } satisfies Resource);
      });
      return { message: '設備を追加しました。' };
    },
  },
  'booking.resource': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const name = nameOf(e.values);
      const id = e.params.id;
      await saveConfig(e, (c) => {
        const r = c.resources.find((x) => x.id === id);
        if (!r) throw notFound('この設備は、見つかりませんでした。');
        r.name = name;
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
      const name = nameOf(v);
      let id = e.params.id;
      const d = await saveConfig(e, (c) => {
        const cur = creating ? null : c.services.find((x) => x.id === id);
        if (!creating && !cur) throw notFound('このメニューは、見つかりませんでした。');
        const staffIds = (vList(v, 'staffIds') ?? cur?.staffIds ?? []).filter((x) => c.staff.some((p) => p.id === x));
        if (!staffIds.length) throw fieldError('staffIds', '対応できる担当者を、1 人以上選んでください。');
        const resourceIds = (vList(v, 'resourceIds') ?? cur?.resourceIds ?? []).filter((x) => c.resources.some((r) => r.id === x));
        const next: Service = {
          id: cur?.id ?? (id = randomUUID()), name,
          duration: 'duration' in v ? int(v, 'duration', 5, 480, '所要時間') : cur?.duration ?? 60,
          buffer: 'buffer' in v ? int(v, 'buffer', 0, 180, '後片付け・準備') : cur?.buffer ?? 15,
          price: 'price' in v ? int(v, 'price', 0, 10_000_000, '料金') : cur?.price ?? 0,
          staffIds: Array.from(new Set(staffIds)), resourceIds: Array.from(new Set(resourceIds)),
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
  /** サイトの 1 ページ目に、予約欄を置く（すでに予約の節があれば、本格予約に切り替える）。公開は、別に行う */
  // 予約時の支払いの入金先をつなぐ（Stripe の登録の画面を開く）。LARU アカウントの形は会社の口座（ショップの shop.connect と同じ口）
  'booking.connect': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      const r = e.ctx.scope.mode === 'larubot' ? await e.api('POST', '/api/laru/payments/connect', {}) : await e.api('POST', `/api/sites/${site}/schedule/payments`, {});
      const url = r.ok && typeof r.data?.url === 'string' ? r.data.url as string : '';
      if (!/^https:\/\//.test(url)) throw failFrom(r.ok ? { status: 503, ok: false, data: {} } : r, 'Stripeを開けませんでした');
      return { open: { url } };
    },
  },
  'booking.install': {
    method: 'POST',
    async run(e: OpEnv) {
      const { site, version } = await loadSite(e);
      const raw = site.blocks_json as SiteBlock[] | { v: number; pages: Array<{ blocks: SiteBlock[] } & Record<string, unknown>> } | null;
      const id = `booking-${randomUUID().slice(0, 8)}`;
      const blocks_json = Array.isArray(raw) || !raw
        ? installScheduleBlock((raw as SiteBlock[] | null) ?? [], id)
        : { ...raw, pages: raw.pages.map((p, i) => (i === 0 ? { ...p, blocks: installScheduleBlock(p.blocks ?? [], id) } : p)) };
      need(await e.api('PUT', `/api/sites/${site.id}`, { blocks_json, ...(version ? { expected_version: version } : {}) }), '予約欄を置けませんでした。');
      return { message: site.published ? '予約欄を置きました。公開し直すと、サイトに出ます。' : '予約欄を置きました。サイトを公開すると、予約を受け付けられます。',
        screen: await bookingScreen({ ...e, params: { ...e.params, tab: 'share' } }) };
    },
  },
};

export const bookingModule: Module = {
  screens: {
    'hp.booking': (e) => bookingScreen(e), 'hp.appointment': appointmentScreen, 'hp.appointment.move': moveScreen,
    'hp.booking.hours': hoursScreen, 'hp.booking.staff': staffScreen, 'hp.booking.person': personScreen,
    'hp.booking.resources': resourcesScreen, 'hp.booking.services': servicesScreen, 'hp.booking.service': serviceScreen, 'hp.booking.rules': rulesScreen,
  },
  ops,
};
