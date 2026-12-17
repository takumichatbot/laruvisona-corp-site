// サイトの A/B テストの結果（見た数・問い合わせの数・割合・判断）。Web の A/B テストの画面とアプリが読む。2026-12-17
// 見た数は settings_json.abStats、問い合わせは contacts の extra_fields.ab_variant（テストを始めた日から）。lib/ab-test.ts
import { owner, reply, fail } from '@/lib/scheduling/server';
import { abPairs, abVerdict, type Variant } from '@/lib/ab-test';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
  const id = (await params).id;
  const a = await owner(id);
  if (a.response) return a.response;
  const site = await a.db.from('sites').select('settings_json, blocks_json').eq('id', id).maybeSingle();
  if (site.error) return fail(site.error);
  if (!site.data) return reply({ error: 'サイトが見つかりません' }, 404);
  const s = (site.data.settings_json ?? {}) as Record<string, unknown>;
  const stats = (s.abStats && typeof s.abStats === 'object' ? s.abStats : {}) as Partial<Record<Variant, number>>;
  const startedAt = typeof s.abTestStartedAt === 'string' && Number.isFinite(Date.parse(s.abTestStartedAt)) ? s.abTestStartedAt : null;
  const conversions = { a: 0, b: 0 };
  for (const v of ['a', 'b'] as const) {
    let q = a.db.from('contacts').select('id', { count: 'exact', head: true }).eq('site_id', id).eq('extra_fields->>ab_variant', v);
    if (startedAt) q = q.gte('created_at', startedAt);
    const r = await q;
    if (r.error) return fail(r.error);
    conversions[v] = r.count ?? 0;
  }
  const views = { a: Number(stats.a) || 0, b: Number(stats.b) || 0 };
  return reply({
    views, conversions, startedAt,
    autoEndDays: typeof s.abTestAutoEndDays === 'number' ? s.abTestAutoEndDays : 14,
    winner: s.abWinner === 'a' || s.abWinner === 'b' ? s.abWinner : null,
    notes: { a: typeof s.abVariantANote === 'string' ? s.abVariantANote : '', b: typeof s.abVariantBNote === 'string' ? s.abVariantBNote : '' },
    pairs: abPairs(site.data.blocks_json),
    verdict: abVerdict(views, conversions),
  });
}
