// DomainStore の実装。
//
// 読み取りは利用者のセッション（RLSが効く）、状態の書き換えは service role で
// security definer の関数を呼ぶ。関数は service_role にしか実行権限が無いので、
// 利用者の資格情報でPostgRESTから直接叩くことはできない。
//
// 所有者の確認は、書き込みの前に必ず利用者のセッション側で行う
// （service role は RLS を素通りするため、ここを飛ばすと他人のサイトを触れる）。

import { adminDomainHolder } from '@/lib/hp-account/company-brand';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import type { HpContext, HpDb } from '@/lib/hp-account/context';
import { siteOwner } from '@/lib/hp-account/scope';
import type {
  DomainStore, DomainRecord, OwnedSite, ApplyCheckInput, ApplyCheckResult, QueueEntry,
} from '@/lib/domain-service';
import type { DomainStatus } from '@/lib/domain';

const COLS = 'id, site_id, host, status, verification_token, render_domain_id, last_error, last_checked_at, operation_epoch, render_register_started_at, ownership_verified_at, external_registration_owned, release_operation_id, release_lease_until, redirects_to';

type Rpc = { ok?: boolean; reason?: string; switched?: boolean; row?: DomainRecord; entries?: QueueEntry[] };

export class DomainStoreReadError extends Error {
  readonly code: string | undefined;
  constructor(code: string | undefined) {
    super('domain store unavailable');
    this.name = 'DomainStoreReadError';
    this.code = code;
  }
}

export function isDomainMigrationMissing(error: unknown): boolean {
  const code = error instanceof DomainStoreReadError ? error.code : undefined;
  return code === '42P01' || code === 'PGRST205';
}

/**
 * ctx（lib/hp-account/context.ts）を渡すと、その DB と持ち主で動く（つなぎ替え・2026-12-15）：
 *   今の形 … 利用者の Supabase・service role、持ち主は作った人（user_id）
 *   LARU アカウントの形 … 新しい DB（RLS は会社）・その service role、持ち主は会社（company_public_id）。getOwnedSite の userId は使わない
 * 渡さないときは、これまでどおり Supabase（http の確かめなどの呼び出し）。
 */
export async function createDomainStore(ctx?: HpContext): Promise<DomainStore> {
  const user = (ctx ? ctx.db : await createClient()) as unknown as HpDb;
  const admin = (ctx ? ctx.service() : createServiceClient()) as unknown as HpDb;
  const ownerOf = (userId: string) => (ctx ? siteOwner(ctx.scope) : { column: 'user_id' as const, value: userId });

  async function rpc(name: string, args: Record<string, unknown>): Promise<{ data: Rpc | null; error: string | null }> {
    const { data, error } = await admin.rpc(name, args);
    if (error) return { data: null, error: error.message };
    return { data: (data ?? null) as Rpc | null, error: null };
  }

  return {
    async getOwnedSite(siteId, userId): Promise<OwnedSite | null> {
      const owner = ownerOf(userId);
      const { data, error } = await user
        .from('sites')
        .select('id, custom_domain')
        .eq('id', siteId)
        .eq(owner.column, owner.value)
        .maybeSingle();
      if (error) throw new DomainStoreReadError((error as { code?: string }).code);
      return (data as OwnedSite | null) ?? null;
    },

    async listDomains(siteId): Promise<DomainRecord[]> {
      const { data, error } = await user
        .from('site_domains')
        .select(COLS)
        .eq('site_id', siteId)
        .order('created_at', { ascending: true });
      if (error) throw new DomainStoreReadError((error as { code?: string }).code);
      return (data ?? []) as DomainRecord[];
    },

    async getDomain(siteId, host): Promise<DomainRecord | null> {
      const { data, error } = await user
        .from('site_domains')
        .select(COLS)
        .eq('site_id', siteId)
        .eq('host', host)
        .maybeSingle();
      if (error) throw new DomainStoreReadError((error as { code?: string }).code);
      return (data as DomainRecord | null) ?? null;
    },

    async addDomain(siteId, host, token) {
      const { data, error } = await admin
        .from('site_domains')
        .insert({ site_id: siteId, host, status: 'pending_ownership' as DomainStatus, verification_token: token })
        .select(COLS)
        .single();
      if (error) {
        // 23505 = unique違反。別サイトが先に押さえている（同時登録もここに来る）
        if ((error as { code?: string }).code === '23505') return { ok: false as const, reason: 'taken' as const };
        return { ok: false as const, reason: 'error' as const, message: error.message };
      }
      return { ok: true as const, row: data as DomainRecord };
    },

    async applyCheck(input: ApplyCheckInput): Promise<ApplyCheckResult> {
      const { data, error } = await rpc('laruhp_domain_apply_check', {
        p_site_id: input.siteId,
        p_host: input.host,
        p_fencing_token: input.fencingToken,
        p_epoch: input.epoch,
        p_status: input.status,
        p_render_domain_id: input.renderDomainId,
        p_last_error: input.lastError,
        p_make_primary: input.makePrimary,
        p_redirects_to: input.redirectsTo ?? null,
      });
      if (error) return { ok: false, reason: 'error', message: error };
      if (!data?.ok) {
        const reason = data?.reason === 'gone' ? 'gone' as const
          : data?.reason === 'releasing' ? 'releasing' as const : 'error' as const;
        return { ok: false, reason };
      }
      return { ok: true, switched: !!data.switched };
    },

    async setPrimary(siteId, host, fencingToken, epoch) {
      const { data, error } = await rpc('laruhp_domain_set_primary', {
        p_site_id: siteId, p_host: host, p_fencing_token: fencingToken, p_epoch: epoch,
      });
      if (error) return { ok: false as const, reason: 'error' as const, message: error };
      if (!data?.ok) {
        const reason = data?.reason === 'not_connected' ? 'not_connected' as const
          : data?.reason === 'gone' ? 'gone' as const : 'error' as const;
        return { ok: false as const, reason };
      }
      return { ok: true as const };
    },

    async beginRelease(siteId, host) {
      const { data, error } = await rpc('laruhp_domain_begin_release', { p_site_id: siteId, p_host: host });
      if (error) return { ok: false as const, reason: 'error' as const, message: error };
      if (!data?.ok || !data.row) {
        const r = data?.reason;
        const reason = r === 'gone' ? 'gone' as const
          : r === 'in_progress' ? 'in_progress' as const : 'error' as const;
        return { ok: false as const, reason };
      }
      return { ok: true as const, row: data.row };
    },

    async finishRelease(siteId, host, fencingToken, epoch, externalSettled) {
      const { data, error } = await rpc('laruhp_domain_finish_release', {
        p_site_id: siteId, p_host: host, p_fencing_token: fencingToken, p_epoch: epoch,
        p_external_settled: externalSettled,
      });
      if (error) return { ok: false, message: error };
      if (!data?.ok) return { ok: false, message: data?.reason ?? 'unknown' };
      return { ok: true };
    },

    async markReleaseFailed(siteId, host, epoch, message) {
      await rpc('laruhp_domain_mark_release_failed', {
        p_site_id: siteId, p_host: host, p_epoch: epoch, p_message: message,
      });
    },

    async markRegisterStarted(siteId, host, fencingToken, epoch) {
      // 記録できたかを返す。外部登録はこの結果を見てから呼ぶ。
      const { data, error } = await rpc('laruhp_domain_mark_register_started', {
        p_site_id: siteId, p_host: host, p_fencing_token: fencingToken, p_epoch: epoch,
      });
      if (error) return { ok: false as const, reason: 'error' as const, message: error };
      if (!data?.ok) {
        const r = data?.reason;
        const reason = r === 'gone' ? 'gone' as const
          : r === 'releasing' ? 'releasing' as const
          : r === 'stale' ? 'stale' as const : 'error' as const;
        return { ok: false as const, reason };
      }
      return { ok: true as const };
    },

    async pinReleaseTarget(siteId, host, epoch, operationId, renderDomainId) {
      const { data, error } = await rpc('laruhp_domain_pin_release_target', {
        p_site_id: siteId, p_host: host, p_epoch: epoch,
        p_operation_id: operationId, p_render_domain_id: renderDomainId,
      });
      if (error) return { ok: false as const, reason: 'error' as const, message: error };
      if (!data?.ok) {
        return { ok: false as const, reason: data?.reason === 'gone' ? 'gone' as const : 'stale' as const };
      }
      return { ok: true as const, renderDomainId: (data as { render_domain_id?: string | null }).render_domain_id ?? null };
    },

    async claimRelease(siteId, host, epoch, operationId) {
      const { data, error } = await rpc('laruhp_domain_claim_release', {
        p_site_id: siteId, p_host: host, p_epoch: epoch, p_operation_id: operationId,
      });
      if (error) return { ok: false as const, reason: 'error' as const, message: error };
      if (!data?.ok) {
        return { ok: false as const, reason: data?.reason === 'gone' ? 'gone' as const : 'stale' as const };
      }
      return { ok: true as const, renderDomainId: (data as { render_domain_id?: string | null }).render_domain_id ?? null };
    },

    async enqueueOrphanRegistration(siteId, host, renderDomainId, fencingToken, epoch, message) {
      // 失敗を握りつぶさない。ここが積めないと、作った外部登録を追えなくなる。
      const { data, error } = await rpc('laruhp_domain_enqueue_orphan_registration', {
        p_site_id: siteId, p_host: host, p_render_domain_id: renderDomainId,
        p_fencing_token: fencingToken, p_epoch: epoch, p_message: message,
      });
      if (error) return { ok: false, message: error };
      if (!data?.ok) return { ok: false, message: data?.reason ?? 'unknown' };
      return { ok: true, id: (data as { id?: string }).id };
    },

    async pendingQueue(host) {
      const { data, error } = await rpc('laruhp_domain_pending_queue', { p_host: host });
      if (error) throw new DomainStoreReadError(undefined);
      const entries = (data as { entries?: QueueEntry[] } | null)?.entries;
      return Array.isArray(entries) ? entries : [];
    },

    async resolveQueueEntry(id, note) {
      const { data, error } = await rpc('laruhp_domain_resolve_queue_entry', { p_id: id, p_note: note });
      if (error) return { ok: false };
      return { ok: !!data?.ok };
    },

    async isAgencyAdminHost(host) {
      // 代理店の管理画面ドメインは profiles 側（LARU アカウントの形は会社の代理店の設定。lib/hp-account/company-brand.ts）で
      // 登録される別経路。候補として登録できてしまうと、そのまま外部解除まで進める。
      // service role で見る（他人・ほかの会社の行なので利用者からは読めない）。
      const held = await adminDomainHolder(admin, ctx?.scope.mode === 'larubot' ? 'larubot' : 'supabase', host);
      if (held === undefined) throw new DomainStoreReadError('agency_admin_domain');
      return held !== null;
    },
  };
}
