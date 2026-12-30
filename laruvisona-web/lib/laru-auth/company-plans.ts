// いま開いている会社の、LARUbot・LARU SEO・LARU CALL のご契約（larubot の「プランの状態の口」GET /api/v1/companies/{cid}/plans。19 回目の返事の 3 章）。2026-12-22
// 利用者の札（アプリ・Web のログイン）で読む。HP の画面で「この会社の LARUbot を、サイトに出せるか」を案内するためだけに使う（出す・出さないの決めには使わない）。
// 読めないとき（larubot が答えない・札で読めない）は null＝分からない
import type { HpContext } from '@/lib/hp-account/context';
import { larubotEndpoints } from './oauth-client';

export type CompanyService = { plan: string | null; source: string | null } | null;
export type CompanyServices = { bot: CompanyService; seo: CompanyService; call: CompanyService };

const one = (v: unknown): CompanyService => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === 'string' && x ? x : null);
  return { plan: s(o.plan), source: s(o.source) };
};
/** 使っているか（契約・無料プラン・LARU HP のプランに含む分） */
export const serviceInUse = (s: CompanyService): boolean => !!s && !!(s.plan || s.source);

export async function companyServices(ctx: HpContext, deps: { fetchImpl?: typeof fetch; issuer?: string } = {}): Promise<CompanyServices | null> {
  const issuer = deps.issuer ?? process.env.LARUBOT_ISSUER;
  if (ctx.scope.mode !== 'larubot' || !ctx.scope.cid || !ctx.larubotToken || !issuer) return null;
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${larubotEndpoints(issuer).issuer}/api/v1/companies/${encodeURIComponent(ctx.scope.cid)}/plans`, {
      headers: { authorization: `Bearer ${ctx.larubotToken.value}`, accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const d = await res.json().catch(() => null) as { services?: Record<string, unknown> } | null;
    if (!d?.services || typeof d.services !== 'object') return null;
    return { bot: one(d.services.bot), seo: one(d.services.seo), call: one(d.services.call) };
  } catch { return null; }
}
