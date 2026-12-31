/*
  管理画面（ブラウザ）からサーバーの API を呼ぶ道具。2026-12-16
  ・画面から表（profiles・sites・contacts・hp_members）を直接読み書きしない。権限はサーバーの API が決める
    （今の形でも LARU アカウントの形でも同じ API。LARU アカウントの形では会社ごと・権限ごと）
  ・書き換える要求には、LARU アカウントの形なら画面を開いたときの会社が付く（lib/hp-account/web-client.ts）
*/
export class ApiFail extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...init });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new ApiFail(r.status, typeof j.error === 'string' ? j.error : '読み込めませんでした', typeof j.code === 'string' ? j.code : undefined);
  return j as T;
}
export const getJson = <T>(path: string) => call<T>(path);
export const sendJson = <T>(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body: unknown) =>
  call<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** 自分の契約と設定（/api/account/profile） */
export type AccountProfile = {
  plan: string | null;
  subscription_status: string | null;
  contract_ends_at: string | null;
  billed_by_card: boolean;
  /** 申し込んだ所（カード・アプリ・請求書） */
  billed_by?: 'card' | 'app' | 'invoice' | null;
  /** 最低のご契約期間の途中なら、解約できる日 */
  cancelable_from?: string | null;
  /** 法人向けのセットを使っているとき（plan は「HP + Bot + SEO」） */
  set?: { id: string; label: string };
  business_name: string | null;
  brand_logo_url: string | null;
  agency: { brand_name: string | null; logo_url: string | null; accent: string | null; admin_domain: string | null } | null;
  gmb_place_id: string | null;
  instagram_username: string | null;
  company: { cid: string | null; perm: string | null } | null;
  /** エージェンシーのクライアントの会社を開いている（契約は、エージェンシーの会社のもの）。acting：エージェンシーの会社の人が、このタブで開いている。staff：その会社だけに招待された担当者 */
  client_company?: { acting: boolean; staff?: boolean | null } | null;
};
export const readProfile = () => getJson<AccountProfile>('/api/account/profile');

/** 自分（会社）のサイトの一覧（/api/sites）。withData で、予約の枠などの控え（data）も */
export type SiteItem = {
  id: string; name: string; slug: string | null; industry?: string | null; published: boolean;
  created_at: string; updated_at: string; view_count: number; custom_domain?: string | null;
  settings_json?: Record<string, unknown> | null; data?: Record<string, unknown> | null;
};
export async function readSites(withData = false): Promise<SiteItem[]> {
  const j = await getJson<{ sites?: SiteItem[] }>(`/api/sites${withData ? '?include=data' : ''}`);
  return j.sites ?? [];
}

/** 問い合わせ・予約（/api/contacts） */
export async function readContacts<T = Record<string, unknown>>(q: { siteId?: string; type?: 'contact' | 'booking'; limit?: number } = {}): Promise<T[]> {
  const p = new URLSearchParams();
  if (q.siteId) p.set('siteId', q.siteId);
  if (q.type) p.set('type', q.type);
  if (q.limit) p.set('limit', String(q.limit));
  const j = await getJson<{ contacts?: T[] }>(`/api/contacts${p.size ? `?${p}` : ''}`);
  return j.contacts ?? [];
}
