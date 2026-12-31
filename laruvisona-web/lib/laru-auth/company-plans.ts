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

type Deps = { fetchImpl?: typeof fetch; issuer?: string };
export async function companyServices(ctx: HpContext, deps: Deps = {}): Promise<CompanyServices | null> {
  const s = await readServices(ctx, deps);
  return s ? { bot: one(s.bot), seo: one(s.seo), call: one(s.call) } : null;
}

/** 法人向けのセットの会社の、電話のいま。2026-12-31（アプリの出し方と同じ：mobile/src/main.ts の callSetupNote・callStatusNote） */
export type CallNow = {
  /** 番号の用意代：due＝まだ払っていない（番号の用意が始まらない）・paid＝払って、番号を用意しているところ・null＝かからない・用意が済んでいる */
  number: 'due' | 'paid' | null;
  /** いまの期間に受け付けた件数。larubot が返すときだけ（セットの会社の分は、文書 042 で頼んだ） */
  calls: { included: number; used: number; until: string | null } | null;
};
export function callNowOf(call: unknown): CallNow {
  const o = call && typeof call === 'object' ? call as Record<string, unknown> : {};
  const c = o.calls && typeof o.calls === 'object' ? o.calls as Record<string, unknown> : null;
  const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  return {
    number: o.number_fee === 'due' ? 'due' : o.number_fee === 'paid' ? 'paid' : null,
    calls: c && whole(c.included) && whole(c.used) ? { included: c.included, used: c.used, until: typeof c.period_end === 'string' && Number.isFinite(Date.parse(c.period_end)) ? c.period_end : null } : null,
  };
}
export async function callNow(ctx: HpContext, deps: Deps = {}): Promise<CallNow | null> {
  const s = await readServices(ctx, deps);
  return s ? callNowOf(s.call) : null;
}

async function readServices(ctx: HpContext, deps: Deps): Promise<Record<string, unknown> | null> {
  const issuer = deps.issuer ?? process.env.LARUBOT_ISSUER;
  if (ctx.scope.mode !== 'larubot' || !ctx.scope.cid || !ctx.larubotToken || !issuer) return null;
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${larubotEndpoints(issuer).issuer}/api/v1/companies/${encodeURIComponent(ctx.scope.cid)}/plans`, {
      headers: { authorization: `Bearer ${ctx.larubotToken.value}`, accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const d = await res.json().catch(() => null) as { services?: Record<string, unknown> } | null;
    return d?.services && typeof d.services === 'object' ? d.services : null;
  } catch { return null; }
}
