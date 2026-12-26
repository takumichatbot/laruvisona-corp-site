// LARU HP のサイトに出す LARUbot（チャットの窓）と LARU SEO（記事）：どの会社の物を・出してよいか。2026-12-22
//
// 今の形（supabase）… サイトの設定に控えた識別子（larubotPublicId・laruseoPublicId）と、作った人の契約（lib/hp-owner-entitlement.ts）
// LARU アカウントの形（larubot）
//   ・識別子は、会社の ID（cid）。larubot の設置タグの data-public-id と同じ値（larubot 側の 32 回目の返事の例）。サイトの設定には控えない
//   ・出してよいかは、会社の LARU HP の契約（laruhp_company_plans）。含まれるプランなら、切っていないかぎり出す
//   ・LARU HP のプランに含まれない会社も、自分の LARUbot・LARU SEO（larubot での契約）を、サイトの設定で出せる
//     （settings_json.larubotOwn・laruseoOwn。使えるかどうかは larubot の設置タグの側が決める）
//   ・記事の実ページ（/articles）は、larubot の答え（記事の正規の公開先がこのサイトか）で出す。プランに SEO が含まれるかでは決めない
//     （2026-12-23・larubot の 41 回目の 2 章。どのサイトを公開先にするかは lib/hp-account/article-target.ts）
import { laruEntitlement, type LaruEntitlement } from '@/lib/laru-entitlement';
import { ownerLaruEntitlement } from '@/lib/hp-owner-entitlement';
import { blogPublicId, chatPublicId, PUBLIC_ID_PATTERN } from '@/lib/larubot-public-id';
import { markOf } from './article-mark';
import { accountModeOrInvalid, type AccountMode } from './mode';
import { companyPlanForSite } from './plan';

type Settings = Record<string, unknown>;
export type LaruSite = { user_id?: string | null; company_public_id?: string | null; settings_json?: unknown };
export type SiteLaru = {
  /** チャットの窓（embed.js）の data-public-id。空＝出さない */
  chatId: string;
  /** 記事の一覧（blog.js）の data-id。空＝出さない */
  blogId: string;
  /** 公開ページから、記事の一覧のページ（/articles）へもつなぐか。記事の正規の公開先がこのサイトのときだけ（今の形では、LARU HP の契約に LARU SEO が含まれるとき） */
  articles: boolean;
  /** 記事の実ページ（/articles）とサイトマップで、記事を読むための ID。空＝このサイトに記事のページは無い */
  articleId: string;
};
/** だれのサイトかの列（今の形の DB には company_public_id が無いので、形で選ぶ） */
export const siteOwnerColumn = (): 'user_id' | 'company_public_id' => (accountModeOrInvalid() === 'larubot' ? 'company_public_id' : 'user_id');
const NONE: SiteLaru = { chatId: '', blogId: '', articles: false, articleId: '' };
const settingsOf = (site: LaruSite): Settings => (site.settings_json && typeof site.settings_json === 'object' ? site.settings_json as Settings : {});

/** 設定の識別子を、その会社の ID にそろえる（公開先の登録など、設定から識別子を読む所へ渡す前に。LARU アカウントの形だけ） */
export function withCompanyIds<T>(settings: T, cid: string | null | undefined, mode: AccountMode | 'invalid' = accountModeOrInvalid()): T {
  if (mode !== 'larubot') return settings;
  const { larubotPublicId: _a, laruseoPublicId: _b, ...rest } = (settings && typeof settings === 'object' ? settings : {}) as Settings;
  void _a; void _b;
  return (cid && PUBLIC_ID_PATTERN.test(cid) ? { ...rest, larubotPublicId: cid, laruseoPublicId: cid } : rest) as T;
}

/** 入切（設定）と契約から、出すものを決める */
export function laruForSettings(settings: Settings, plan: LaruEntitlement): { chat: boolean; blog: boolean } {
  return { chat: (plan.bot && settings.larubot !== false) || settings.larubotOwn === true, blog: (plan.seo && settings.laruseo !== false) || settings.laruseoOwn === true };
}

/** 公開ページ・記事のページ・サイトマップで使う（ログインの無い所。db は service role） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function siteLaru(db: any, site: LaruSite): Promise<SiteLaru> {
  const settings = settingsOf(site);
  if (accountModeOrInvalid() !== 'larubot') {
    const chat = chatPublicId(settings); const blog = blogPublicId(settings);
    if (!chat && !blog) return NONE;
    const plan = await ownerLaruEntitlement(db, site.user_id ?? null);
    const on = { chat: plan.bot && settings.larubot !== false, blog: plan.seo && settings.laruseo !== false };
    return { chatId: on.chat ? chat : '', blogId: on.blog ? blog : '', articles: on.blog && !!blog, articleId: on.blog ? blog : '' };
  }
  const cid = site.company_public_id ?? '';
  if (!PUBLIC_ID_PATTERN.test(cid)) return NONE;
  // 読めないときは、契約に含まれる分は出さない（無料で出し続けない）。会社が自分で出すと決めた分だけ
  const row = await companyPlanForSite(db, cid);
  if (!row.ok) console.error('[hp] 会社の契約を読めないため、LARUbot / LARU SEO を出しません:', cid);
  const on = laruForSettings(settings, row.ok ? laruEntitlement(row.plan, row.status) : { bot: false, seo: false });
  // エージェンシーが「やめる」にしたクライアントの会社：チャットは止まっている（larubot の決まり）。答えない窓を出さない。記事は残って読める
  if (row.ok && row.client?.state === 'stopped') on.chat = false;
  // 公開先として登録してあるサイトは、切ったあと・契約が外れたあとも、出してよいかを larubot に聞く（届いた人を、いまの住所へ送るため）
  const mark = markOf(settings);
  // 一覧のページへのつなぎ：登録してあるサイトは、正規の公開先がこのサイトのとき。まだ登録していないサイトは、今までどおり、プランに LARU SEO が含まれるとき
  // （公開先がほかのサイトなら、一覧のページがそのサイトへ送る）
  const plan = row.ok && laruEntitlement(row.plan, row.status).seo;
  return { chatId: on.chat ? cid : '', blogId: on.blog ? cid : '', articles: on.blog && (mark ? mark.redirects === true : plan), articleId: on.blog || mark ? cid : '' };
}
