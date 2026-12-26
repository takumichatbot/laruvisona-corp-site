// 代理店：クライアントの情報（名前・メール・電話・メモ）の確かめ。app/api/agency/clients/[id] とアプリの画面が使う。2026-12-17
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIMITS = { clientName: 100, clientEmail: 254, clientPhone: 40, clientNote: 2000 } as const;
export type ClientKey = keyof typeof LIMITS;

/** 画面から来た値を確かめる（空は消す） */
export function parseClientPatch(body: Record<string, unknown>): { ok: true; patch: Partial<Record<ClientKey, string>> } | { ok: false; error: string } {
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !(k in LIMITS))) return { ok: false, error: '入力を確認してください' };
  const patch: Partial<Record<ClientKey, string>> = {};
  for (const k of keys as ClientKey[]) {
    const raw = body[k];
    if (typeof raw !== 'string') return { ok: false, error: '入力を確認してください' };
    const v = raw.trim();
    if (v.length > LIMITS[k]) return { ok: false, error: `${k === 'clientNote' ? 'メモ' : k === 'clientName' ? '名前' : k === 'clientEmail' ? 'メール' : '電話'}は ${LIMITS[k]} 字までです` };
    if (k === 'clientEmail' && v && !EMAIL.test(v)) return { ok: false, error: 'メールアドレスを確認してください' };
    if (k === 'clientPhone' && v && !/^[0-9+\-() ]{2,40}$/.test(v)) return { ok: false, error: '電話番号は数字と - ( ) + で入れてください' };
    patch[k] = v;
  }
  return { ok: true, patch };
}


/**
 * クライアントの会社を、その会社の札で開いている人（クライアントの担当者など）へ返すサイトから、代理店のメモ（クライアントの情報）を外す。
 * 名前・連絡先・契約のメモは代理店だけのもの（sites.data の中にあるので、サイトごと返すと見えてしまう）。代理店の画面（/api/agency）では、今までどおり読める
 */
export function withoutClientMemo<T>(site: T, scope: { mode: string; agency?: string; viaAgency?: true }): T {
  if (scope.mode !== 'larubot' || !scope.agency || scope.viaAgency) return site;
  const data = (site as { data?: unknown } | null)?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return site;
  return { ...site, data: Object.fromEntries(Object.entries(data).filter(([k]) => !(k in LIMITS))) };
}
