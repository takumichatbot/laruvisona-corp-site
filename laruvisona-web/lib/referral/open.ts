import { isAdminEmail } from '../adminAuth';
import { REF_LIVE } from './rules';

/** 公開しているか（隔離の確かめでは LARUHP_REF_PREVIEW=1 で開く） */
export const refLive = (): boolean => REF_LIVE || process.env.LARUHP_REF_PREVIEW === '1';
/** その人に画面を出してよいか（公開の前は、運営だけ） */
export const refOpen = (email: string | null | undefined): boolean => refLive() || isAdminEmail(email);
