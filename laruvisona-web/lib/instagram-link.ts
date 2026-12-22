// どの人がつないだ Instagram を、サイトに出すか（サイトの設定 instagramLink）。2026-12-22
// 書くのはサーバーだけ：画面からの保存では変えられない（lib/laru-entitlement.ts の SERVER_OWNED_SETTING_KEYS）。出すほうは lib/instagram-feed.ts
import type { SupabaseClient } from '@supabase/supabase-js';
import type { HpScope } from './hp-account/context';
import { siteOwner } from './hp-account/scope';

type Db = Pick<SupabaseClient, 'from'>;
export type InstagramLink = { by: string; username: string };

/** 会社（今の形では本人）の全部のサイトに、出す Instagram を書く。link が null なら、by の人の分だけ外す */
export async function linkInstagram(db: Db, scope: HpScope, by: string, link: InstagramLink | null): Promise<{ ok: boolean }> {
  const owner = siteOwner(scope);
  const { data, error } = await db.from('sites').select('id').eq(owner.column, owner.value).limit(500);
  if (error) return { ok: false };
  let ok = true;
  for (const { id } of (data ?? []) as Array<{ id: string }>) if (!(await setLink(db, id, by, link))) ok = false;
  return { ok };
}
/** 会社から外れた人の Instagram を、その会社のサイトから外す */
export async function unlinkInstagramPerson(db: Db, cid: string, by: string): Promise<{ ok: boolean }> {
  const { data, error } = await db.from('sites').select('id').eq('company_public_id', cid).eq('settings_json->instagramLink->>by', by).limit(500);
  if (error) return { ok: false };
  let ok = true;
  for (const { id } of (data ?? []) as Array<{ id: string }>) if (!(await setLink(db, id, by, null))) ok = false;
  return { ok };
}
async function setLink(db: Db, id: string, by: string, link: InstagramLink | null): Promise<boolean> {
  // 読んだときのままの行にだけ書く（間に入った保存を消さない。/api/sites/[id] の settings_json_patch と同じ）
  for (let i = 0; i < 4; i++) {
    const { data, error } = await db.from('sites').select('settings_json, updated_at').eq('id', id).maybeSingle();
    if (error) return false;
    if (!data) return true;
    const row = data as { settings_json: Record<string, unknown> | null; updated_at: string };
    const settings = { ...(row.settings_json ?? {}) };
    const now = settings.instagramLink as Partial<InstagramLink> | undefined;
    if (link) {
      if (now?.by === link.by && now?.username === link.username) return true;
      settings.instagramLink = link;
    } else {
      if (!now || now.by !== by) return true;
      delete settings.instagramLink;
    }
    const w = await db.from('sites').update({ settings_json: settings }).eq('id', id).eq('updated_at', row.updated_at).select('id').maybeSingle();
    if (w.error) return false;
    if (w.data) return true;
  }
  return false;
}
