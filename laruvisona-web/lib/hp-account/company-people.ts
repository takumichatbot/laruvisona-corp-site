// 会社の人（LARU アカウントの形で、HP が知っている範囲）：お知らせを、だれに届けるか。2026-12-22
// - HP は会社の名簿を持たない（名簿は larubot）。知っているのは、ログインした人（profiles）と、その人が最後に使った会社だけ
// - サイトの知らせは、まず作った人（sites.user_id）へ。作った人が会社から外れた・利用者を削除したときは、残っている人に付け替える（知らせの届け先が無くならないように）
import type { SupabaseClient } from '@supabase/supabase-js';
import { unlinkInstagramPerson } from '../instagram-link';
import { clientLink, companyBillingSub } from './plan';

type Db = Pick<SupabaseClient, 'from'>;
export type Person = { id: string; email: string | null };

/** その会社を最後に使った人（新しい順） */
export async function companyPeople(db: Db, cid: string, limit = 200): Promise<Person[] | { error: string }> {
  const { data, error } = await db.from('profiles').select('id, email, last_login_at').eq('larubot_company_public_id', cid)
    .order('last_login_at', { ascending: false, nullsFirst: false }).limit(limit);
  if (error) return { error: error.message };
  return ((data ?? []) as Person[]).map((p) => ({ id: String(p.id), email: p.email ?? null }));
}

/**
 * 会社へのメールの届け先：prefer（作った人など）→ 契約をした人 → 最後に使った人。メールの無い人は飛ばす。except の人は選ばない。
 * クライアントの会社に届け先が居ないときは、エージェンシーの会社の人（まだ、だれもその会社を開いていないなど）
 */
export async function contactPerson(db: Db, cid: string, prefer: Array<string | null | undefined> = [], except: string | null = null): Promise<Person | null> {
  const first = prefer.filter((x): x is string => !!x && x !== except);
  const billing = await companyBillingSub(db, cid);
  const ids = [...new Set([...first, ...(billing && billing !== except ? [billing] : [])])];
  if (ids.length) {
    const { data, error } = await db.from('profiles').select('id, email').in('id', ids);
    if (error) throw new Error(`company_contact:${error.message}`);
    const byId = new Map(((data ?? []) as Person[]).map((p) => [String(p.id), p]));
    for (const id of ids) { const p = byId.get(id); if (p?.email) return { id, email: p.email }; }
  }
  const people = await companyPeople(db, cid, 20);
  if (!Array.isArray(people)) throw new Error(`company_contact:${people.error}`);
  const found = people.find((p) => p.email && p.id !== except);
  if (found) return found;
  const agency = await agencyOf(db, cid);
  return agency ? contactPerson(db, agency, [], except) : null;
}
/** その人のメール（控えに無い・読めないときは null） */
export async function emailOf(db: Db, sub: string): Promise<string | null> {
  const { data } = await db.from('profiles').select('email').eq('id', sub).maybeSingle();
  return (data as { email?: string | null } | null)?.email ?? null;
}
/** クライアントの会社の、エージェンシーの会社（ふつうの会社・読めないときは null） */
export async function agencyOf(db: Db, cid: string): Promise<string | null> {
  const r = await clientLink(db as Parameters<typeof clientLink>[0], cid);
  return r.ok ? r.link?.agency ?? null : null;
}

/** その人が作ったサイトの「作った人」を、会社に残っている人へ付け替える（残っている人が居なければ空） */
async function handOver(db: Db, cid: string, sub: string): Promise<{ ok: true } | { error: string }> {
  let next: Person | null;
  try { next = await contactPerson(db, cid, [], sub); } catch (e) { return { error: (e as Error).message }; }
  const { error } = await db.from('sites').update({ user_id: next?.id ?? null }).eq('company_public_id', cid).eq('user_id', sub);
  return error ? { error: error.message } : { ok: true };
}

/** 会社から外れた：最後に使った会社の印を外し（週次レポート・ブラウザの通知を、もう届けない）、作ったサイトを引き継ぐ。何度呼んでも同じ */
export async function leaveCompany(db: Db, cid: string, sub: string): Promise<{ ok: true } | { error: string }> {
  const { error } = await db.from('profiles').update({ larubot_company_public_id: null }).eq('id', sub).eq('larubot_company_public_id', cid);
  if (error) return { error: error.message };
  if (!(await unlinkInstagramPerson(db, cid, sub)).ok) return { error: 'instagram_unlink' };   // その人の Instagram を、この会社のサイトに出し続けない
  return handOver(db, cid, sub);
}

/**
 * エージェンシーの会社から外れた：クライアントの会社にも、もう入れない（larubot の「Web の返事 10」の 2-4。知らせはエージェンシーの会社の分だけ届く）。
 * クライアントの会社は多いことがあるので、その人が関わっている会社だけを片付ける。担当者として直接招待されていれば、次に開いたときに、また結び付く
 */
export async function leaveClients(db: Db, clients: string[], sub: string): Promise<{ ok: true } | { error: string }> {
  const mine = new Set<string>();
  for (let i = 0; i < clients.length; i += 150) {
    const part = clients.slice(i, i + 150);
    const [made, linked, last] = await Promise.all([
      db.from('sites').select('company_public_id').eq('user_id', sub).in('company_public_id', part).limit(1000),
      db.from('sites').select('company_public_id').eq('settings_json->instagramLink->>by', sub).in('company_public_id', part).limit(1000),
      db.from('profiles').select('larubot_company_public_id').eq('id', sub).in('larubot_company_public_id', part).limit(1),
    ]);
    const error = made.error ?? linked.error ?? last.error;
    if (error) return { error: error.message };
    for (const r of [...(made.data ?? []), ...(linked.data ?? [])] as Array<{ company_public_id: string }>) mine.add(r.company_public_id);
    for (const r of (last.data ?? []) as Array<{ larubot_company_public_id: string }>) mine.add(r.larubot_company_public_id);
  }
  for (const cid of mine) { const r = await leaveCompany(db, cid, sub); if ('error' in r) return r; }
  return { ok: true };
}

/** 利用者が削除された（profiles の行は、知らせを受けたときに消えている）：作ったサイトを、会社ごとに引き継ぐ */
export async function personDeleted(db: Db, sub: string): Promise<{ ok: true } | { error: string }> {
  const { data, error } = await db.from('sites').select('company_public_id').eq('user_id', sub).limit(1000);
  if (error) return { error: error.message };
  for (const cid of new Set(((data ?? []) as Array<{ company_public_id: string | null }>).map((s) => s.company_public_id).filter((x): x is string => !!x))) {
    const r = await handOver(db, cid, sub);
    if ('error' in r) return r;
  }
  return { ok: true };
}
