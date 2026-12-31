/*
  サイトに出す、LARUbot のチャットの窓と LARU SEO の記事の一覧：出す・出さない。2026-12-31
  Web（components/laruhp/LaruSwitch.tsx・GET /api/sites/[id]/laru）とアプリ（lib/app-screens/hp/laru.ts）で、同じ決まり・同じ書き方。文と型は ../laru-switch-text.ts（画面でも読むので、分けてある）。
  前は、Web の新しい画面に入切が無く、アプリか「これまでの編集画面」でしか変えられなかった
*/
import { serviceInUse, type CompanyService } from '@/lib/laru-auth/company-plans';
import type { LaruEntitlement } from '@/lib/laru-entitlement';
import type { LaruKind, LaruSwitchState, LaruWay } from '../laru-switch-text';
import { laruForSettings } from './site-laru';

type Settings = Record<string, unknown>;
export const laruWay = (inPlan: boolean, laru: boolean, s: CompanyService | undefined): LaruWay => (inPlan ? 'plan' : !laru ? 'none' : s === undefined || serviceInUse(s) ? 'own' : 'none');

/**
 * 変えた入切だけを、設定に書く形にする（触っていない「切」を、切ると決めたことにしない。あとで LARU SEO が付いたときに、記事が出るように）。
 * プランに含まれるときは、ふつうの入切（プランが変われば、それに合わせて消える）。含まれないときは「この会社の物を出す」の印
 */
export function laruPatch(settings: Settings, ent: LaruEntitlement, want: Partial<Record<LaruKind, boolean>>): Settings {
  const on = laruForSettings(settings, ent), { chat, articles } = want, patch: Settings = {};
  if (chat !== undefined && chat !== on.chat) Object.assign(patch, ent.bot && chat ? { larubot: true } : { larubot: ent.bot ? chat : true, larubotOwn: chat && !ent.bot });
  if (articles !== undefined && articles !== on.blog) Object.assign(patch, ent.seo && articles ? { laruseo: true } : { laruseo: ent.seo ? articles : true, laruseoOwn: articles && !ent.seo });
  return patch;
}

export function laruSwitchState(settings: Settings, ent: LaruEntitlement, laru: boolean, services: { bot: CompanyService; seo: CompanyService } | null): LaruSwitchState {
  const on = laruForSettings(settings, ent);
  return {
    chat: { way: laruWay(ent.bot, laru, services ? services.bot : undefined), on: on.chat, patch: laruPatch(settings, ent, { chat: !on.chat }) },
    articles: { way: laruWay(ent.seo, laru, services ? services.seo : undefined), on: on.blog, patch: laruPatch(settings, ent, { articles: !on.blog }) },
  };
}
