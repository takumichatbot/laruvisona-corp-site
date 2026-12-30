/*
  法人向けのセットを売ってよいか（サーバーだけ）。2026-12-30
  公開の合図は lib/set-plans.ts の SETS_LIVE。隔離の確かめでは LARUHP_SETS_PREVIEW=1 で開く
*/
import { SETS_LIVE, setById, type SetPlan } from '@/lib/set-plans';

export const setsOpen = (): boolean => SETS_LIVE || process.env.LARUHP_SETS_PREVIEW === '1';
/** 申し込みで受け取った名前から、売っているセット。公開の前は、どの名前も null */
export const openSet = (id: unknown): SetPlan | null => (setsOpen() ? setById(id) : null);
