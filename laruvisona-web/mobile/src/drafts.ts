import { draftRestoreDecision } from '@/lib/studio-draft';
import { appStore } from './store';

/*
  保存していない編集の控え（端末内）。アカウントとサイトごとに分ける（別の人の控えを出さない）。
  ・控えの元にした版（baseVersion）を一緒に持ち、サーバーがその後に更新されていたら自動では戻さない。
  ・控えには編集の世代（rev）を付ける。書き込み・消去は鍵ごとに 1 列に並べ（順序が入れ替わらない）、
    消すときは「保存できた世代より新しい控え」は残す（古い保存の応答で、そのあとの編集の控えを消さない）。
  ・書けなかったときは false を返す。呼び出し側はそれを画面に出し、編集をメモリから捨てない。
*/
export type AppDraft = { account: string; siteId: string; blocks_json: unknown; baseVersion: string | null; at: number; rev: number };
const key = (account: string, siteId: string) => `laruhp.app.draft:${account}:${siteId}`;

const queues = new Map<string, Promise<unknown>>();
function enqueue<T>(k: string, job: () => Promise<T>): Promise<T> {
  const prev = queues.get(k) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(job);
  queues.set(k, next);
  return next;
}

export async function readDraft(account: string, siteId: string): Promise<AppDraft | null> {
  const k = key(account, siteId);
  return enqueue(k, async () => {
    try {
      const raw = await appStore.get(k);
      if (!raw) return null;
      const d = JSON.parse(raw) as AppDraft;
      return d.account === account && d.siteId === siteId ? { ...d, rev: typeof d.rev === 'number' ? d.rev : 0 } : null;
    } catch { return null; }
  });
}

export function writeDraft(d: AppDraft): Promise<boolean> {
  const k = key(d.account, d.siteId);
  return enqueue(k, async () => {
    try { await appStore.set(k, JSON.stringify(d)); return true; } catch { return false; }
  });
}

/** 保存できた世代（savedRev）までの控えだけ消す。それより新しい控えがあれば残して false */
export function clearDraftUpTo(account: string, siteId: string, savedRev: number): Promise<boolean> {
  const k = key(account, siteId);
  return enqueue(k, async () => {
    try {
      const raw = await appStore.get(k);
      if (raw) {
        const d = JSON.parse(raw) as AppDraft;
        if (typeof d.rev === 'number' && d.rev > savedRev) return false;
      }
      await appStore.remove(k);
      return true;
    } catch { return false; }
  });
}

/** この端末の、あるアカウントの控えをすべて消す（アカウント削除の本実装で使う。試作では未使用） */
export function decide(d: AppDraft, serverVersion: string | null) {
  return draftRestoreDecision({ at: d.at, baseVersion: d.baseVersion }, serverVersion, 0);
}
