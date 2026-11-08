import { Preferences } from '@capacitor/preferences';
import { draftRestoreDecision } from '@/lib/studio-draft';

/* 保存していない編集の控え（端末内）。アカウントとサイトごとに分ける（別の人の控えを出さない）。
   控えの元にした版（baseVersion）を一緒に持ち、サーバーがその後に更新されていたら自動では戻さない。 */
export type AppDraft = { account: string; siteId: string; blocks_json: unknown; baseVersion: string | null; at: number };
const key = (account: string, siteId: string) => `laruhp.app.draft:${account}:${siteId}`;

export async function readDraft(account: string, siteId: string): Promise<AppDraft | null> {
  try {
    const raw = (await Preferences.get({ key: key(account, siteId) })).value;
    if (!raw) return null;
    const d = JSON.parse(raw) as AppDraft;
    return d.account === account && d.siteId === siteId ? d : null;
  } catch { return null; }
}
export async function writeDraft(d: AppDraft): Promise<boolean> {
  try { await Preferences.set({ key: key(d.account, d.siteId), value: JSON.stringify(d) }); return true; } catch { return false; }
}
export async function clearDraft(account: string, siteId: string) {
  try { await Preferences.remove({ key: key(account, siteId) }); } catch { /* 消せなくても困らない */ }
}
export function decide(d: AppDraft, serverVersion: string | null) {
  return draftRestoreDecision({ at: d.at, baseVersion: d.baseVersion }, serverVersion, 0);
}
