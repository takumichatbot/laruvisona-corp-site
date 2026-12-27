import { isAdminEmail } from '../adminAuth';
import type { HpContext } from '../hp-account/context';
import { REF_LIVE } from './rules';

/** 公開しているか（隔離の確かめでは LARUHP_REF_PREVIEW=1 で開く） */
export const refLive = (): boolean => REF_LIVE || process.env.LARUHP_REF_PREVIEW === '1';
/** その人に画面を出してよいか（公開の前は、運営だけ） */
export const refOpen = (email: string | null | undefined): boolean => refLive() || isAdminEmail(email);
/** 紹介の画面への入口を出してよいか（会社の管理者・エージェンシーのお客さまの会社ではない。口の断りは service.ts の refRefusal） */
export const refAllowed = (ctx: Pick<HpContext, 'scope' | 'user'>): boolean => ctx.scope.mode === 'larubot' && !ctx.scope.agency && ctx.scope.perm === 'admin' && refOpen(ctx.user.email);
