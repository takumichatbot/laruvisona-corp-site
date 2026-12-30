// larubot の知らせ（会社で起きたこと・events/activity）を、その会社の人のアプリへ出す（larubot.tokyo 側の 28 回目の 4 章。2026-12-18）。
//
// - 送り先：その会社を、そのアプリで使った人の端末（90 の 18：laruhp_push_companies。アプリが会社を切り替えるたびに控える）。
//   audience が人（sub）の並びなら、その人の端末だけ（電話は、受付を見られる人だけ。larubot が決める）。'all' は、控えのある全員
// - エージェンシーのクライアントの会社の知らせ（cid はクライアントの会社）：その会社の担当者と、エージェンシーの会社の人。
//   どの会社の知らせか分かるように、題の前に会社の名前を付ける（「Web の返事 10」の 2-4）
// - 文：名前・電話番号・メール・用件は入れない（知らせにも入っていない）。開く先は、アプリの routes.ts が受け付ける相対パスだけ
//   （/laru/… ?cid=…。アプリは、いまの会社と違えば切り替えてから開く）
// - 起きてから 30 分より古い知らせは出さない（larubot も送らない決まり。受け口が止まっていたときに、遅れた通知を出さないため）
// - 鍵（APNs・FCM）が無い OS へは送らない（lib/app-push.ts）
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendAppPushToTokens, type AppPushPayload, type AppPushSender, type PushTokenRow } from '@/lib/app-push';
import { isPushKind, usersMuting, type PushKind } from '@/lib/app-push-prefs';
import { missingTable } from '@/lib/hp-account/company-brand';
import { clientLink, type ClientLink } from '@/lib/hp-account/plan';
import type { ActivityType, LaruSecurityEvent } from './security-event';

export type ActivityEvent = Extract<LaruSecurityEvent, { kind: 'activity' }>;
export const ACTIVITY_MAX_AGE_MS = 30 * 60 * 1000;

/**
 * open：そのタブの中の、開く画面（plans＝プランとお支払い・visit＝来店のご希望 1 件。visit は id も付ける・follow＝お客さまの名簿の、連絡する日が来ている方）。知らない版のアプリは、この印を読まずにタブを開く（2026-12-26）
 * mute：設定の「種類ごとの受け取り」で、どの種類と一緒に止めるか（設定に種類を増やさないもの）
 */
type Notice = { title: string; body: string | ((id: string) => string); path: (id: string) => string; open?: 'plans' | 'visit' | 'follow'; mute?: PushKind };
const NOTICE: Record<ActivityType, Notice> = {
  reception: { title: 'LARU CALL', body: '電話の受付が 1 件あります。', path: (id) => `/laru/call/receptions/${id}` },
  // 予約 1 件（larubot の 31 回目の 1-3：id＝予約台帳の番号 → アプリは call.booking を開く）。id が無ければ予約表
  // チャット・ホームページで入った予約も、同じ形で届く（「Web の返事 08」の 4 章）ので、題は電話のサービス名にしない
  booking: { title: '予約', body: '新しい予約が入りました。', path: (id) => (id ? `/laru/call/bookings/${encodeURIComponent(id)}` : '/laru/call/bookings') },
  needs_human: { title: 'LARUbot', body: 'チャットで、担当者を待っているお客さまがいます。', path: (id) => `/laru/chat/conversations/${id}` },
  // フォームの受付 1 件（31 回目の 1-3：id＝受付番号 → アプリは bot.crm.form_receipt を開く）。id が無ければチャットのタブ
  form: { title: 'LARUbot', body: 'Web フォームの受付が 1 件あります。', path: (id) => (id ? `/laru/chat/forms/${encodeURIComponent(id)}` : '/laru/chat') },
  article_ready: { title: 'LARU SEO', body: '記事ができました。', path: (id) => `/laru/seo/articles/${id}` },
  // 見た人の名前・理由・件名は入れない（ロック画面に出るため）。開く先は「あなたのメールが見られた記録」（id は使わない。35 回目の 6 章）
  mail_viewed: { title: 'あなた宛てのメールが閲覧されました', body: '管理者が監査モードで、あなた宛てのメールを開きました。', path: () => '/laru/account/mail-access' },
  // 月の上限（8 割・達した。月に 1 回ずつ）。AI が止まる・電話が留守番電話に替わる知らせなので、設定では止められない（mail_viewed と同じ扱い）。
  // 言い方は、アプリのプランの画面とそろえる。開く先は「プランとお支払い」
  ai_limit: { title: 'LARUbot', path: () => '/laru/chat', open: 'plans',
    body: (id) => (id === '100' ? '今月の AI の返事が、上限に達しました。来月 1 日まで、チャットは担当者の対応待ちに入ります。' : '今月の AI の返事が、上限の 8 割に達しました。') },
  call_limit: { title: 'LARU CALL', path: () => '/laru/call', open: 'plans',
    body: (id) => (id === '100' ? '電話の受付が、含む件数に達しました。次のお電話から、留守番電話でお受けします。' : '電話の受付が、含む件数の 8 割に達しました。') },
  // 「Web の返事 08」の 4 章の 3 つ。お客さまの名前・書いた中身は入れない（ロック画面に出るため）
  chat_message: { title: 'LARUbot', body: '担当中のチャットに、お客さまから新しいメッセージがあります。', path: (id) => `/laru/chat/conversations/${id}`, mute: 'needs_human' },
  visit_request: { title: 'LARUbot', body: 'チャットで、来店のご希望が入りました。', path: () => '/laru/chat', open: 'visit', mute: 'booking' },
  booking_change: { title: 'LARUbot', body: 'チャットで、予約の変更・取り消しのご希望がありました。', path: () => '/laru/chat', open: 'visit', mute: 'booking' },
  // LARU CALL の番号の用意（028 の 1 章）。使い始めに 1 回ずつなので、種類ごとの設定では止めない。番号そのものは、文に入れない
  number_fee_due: { title: 'LARU CALL', body: '受付の番号の用意が、まだ始まっていません。番号の用意代のお支払いをお願いします。', path: () => '/laru/call', open: 'plans' },
  number_ready: { title: 'LARU CALL', body: '受付の番号の用意ができました。受付をはじめる準備を、アプリで進められます。', path: () => '/laru/call' },
  // 自分で決めた「次に連絡する日」の朝。名前は入れない（ロック画面に出るため）。連絡する日を決めた人だけに届くので、種類ごとの設定では止めない
  follow_day: { title: 'お客さま', body: 'きょう連絡すると決めたお客さまがいます。名簿で確かめられます。', path: () => '/laru/chat', open: 'follow' },
};

/** 題の前に付ける、クライアントの会社の名前（長い名前は切る。ロック画面で題が読めるように） */
export const companyTitle = (name: string | null | undefined, title: string): string => {
  const chars = Array.from((name ?? '').trim());
  return chars.length ? `${chars.length > 20 ? `${chars.slice(0, 19).join('')}…` : chars.join('')}｜${title}` : title;
};
export function activityPayload(e: Pick<ActivityEvent, 'type' | 'id' | 'cid'>, client: Pick<ClientLink, 'name'> | null = null): AppPushPayload {
  const n = NOTICE[e.type];
  return { title: companyTitle(client?.name, n.title), body: typeof n.body === 'string' ? n.body : n.body(e.id), url: `${n.path(e.id)}?cid=${encodeURIComponent(e.cid)}${n.open ? `&open=${n.open}` : ''}${n.open === 'visit' ? `&id=${encodeURIComponent(e.id)}` : ''}` };
}

/** その知らせを送ってよい端末 */
export const activityTargets = (db: SupabaseClient, e: Pick<ActivityEvent, 'cid' | 'audience'> & Partial<Pick<ActivityEvent, 'type'>>, agency?: string | null): Promise<PushTokenRow[] | { error: string }> =>
  // 設定で止められる種類だけ、止めている人を除く（mail_viewed のような安全の知らせは止められない）
  companyTargets(db, e.cid, { agency, users: Array.isArray(e.audience) ? e.audience : undefined, kind: e.type && isPushKind(e.type) ? e.type : e.type ? NOTICE[e.type]?.mute : undefined });

/**
 * その会社の、送ってよい端末（止めていないもの。その種類を設定で止めている人の端末は除く）。users を渡すと、その人の端末だけ。HP の知らせ（lib/site-notify.ts）も使う。
 * クライアントの会社では、エージェンシーの会社をアプリで使っている人の端末にも送る（larubot では、その人たちも同じ会社の人）
 */
export async function companyTargets(db: SupabaseClient, cid: string, o: { users?: string[]; kind?: PushKind; agency?: string | null } = {}): Promise<PushTokenRow[] | { error: string }> {
  if (o.users && o.users.length === 0) return [];
  let agency = o.agency;
  if (agency === undefined) { const l = await clientLink(db, cid); if (!l.ok) return { error: 'client_link' }; agency = l.link?.agency ?? null; }
  let q = db.from('laruhp_push_companies').select('token_id, user_id').in('cid', agency ? [cid, agency] : [cid]);
  if (o.users) q = q.in('user_id', o.users);
  const { data, error } = await q.limit(2000);
  if (error) return { error: error.message };
  const pairs = (data ?? []).map((r) => ({ token: String((r as { token_id: unknown }).token_id), user: String((r as { user_id: unknown }).user_id) }));
  const muting = o.kind ? await usersMuting(db, [...new Set(pairs.map((p) => p.user))], o.kind) : new Set<string>();
  const ids = [...new Set(pairs.filter((p) => !muting.has(p.user)).map((p) => p.token))];
  if (!ids.length) return [];
  const rows: PushTokenRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data: t, error: te } = await db.from('hp_app_push_tokens').select('id, token, platform').in('id', ids.slice(i, i + 200)).is('disabled_at', null);
    if (te) return { error: te.message };
    rows.push(...((t ?? []) as PushTokenRow[]));
  }
  return rows;
}

export async function notifyActivity(db: SupabaseClient, e: ActivityEvent, o: { now?: number; sender?: AppPushSender } = {}) {
  const now = o.now ?? Date.now();
  if (now - e.toe * 1000 > ACTIVITY_MAX_AGE_MS) return { stale: true as const };
  const l = await clientLink(db, e.cid);
  if (!l.ok) return { error: 'client_link' };
  const targets = await activityTargets(db, e, l.link?.agency ?? null);
  if (!Array.isArray(targets)) return { error: targets.error };
  if (!targets.length) return { sent: 0, failed: 0, skipped: 0 };
  return sendAppPushToTokens(targets, activityPayload(e, l.link), db, o.sender);
}

/**
 * 会社から外れた・会社が消えた：その会社の端末の控えを外す（以後、その会社の知らせを出さない）。
 * 表がまだ無い DB（90 の 18 を当てる前）では、外すものも無いので済んだ扱い（知らせの受け取りを 503 で止めない）
 */
export async function forgetPushCompany(db: SupabaseClient, o: { cid: string | string[]; sub?: string }) {
  const cids = [o.cid].flat();
  for (let i = 0; i < cids.length; i += 150) {
    const gone = db.from('laruhp_push_companies').delete();
    let q = cids.length === 1 ? gone.eq('cid', cids[0]) : gone.in('cid', cids.slice(i, i + 150));
    if (o.sub) q = q.eq('user_id', o.sub);
    const { error } = await q;
    if (error && !missingTable((error as { code?: string }).code)) return { error: error.message };
  }
  return { ok: true as const };
}
