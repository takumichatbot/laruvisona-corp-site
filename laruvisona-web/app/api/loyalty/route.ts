import { NextResponse } from 'next/server';
import { hpContext, hpServiceDb, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, ownerArg, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { cardUrlOf, changeCard, loyaltyRules, newCardToken, type LoyaltyCard } from '@/lib/loyalty-cards';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loyaltyTokenHash,
  loyaltyTokenMatches,
  parseCardCommand,
  parseLoyaltyCommand,
  readCardBody,
  readLoyaltyBody,
  validLoyaltyCardId,
  validLoyaltyToken,
} from '@/lib/loyalty-contract';

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function databaseError() {
  return reply({ error: '処理を完了できませんでした。時間をおいてもう一度お試しください' }, 500);
}

// ログイン（今の形は Supabase、LARU アカウントの形は larubot のトークン）。スタンプカードは、見るのは会社の人、変えるのは admin と member
async function signedIn(req: Request, write: boolean): Promise<{ ctx: HpContext } | { response: Response }> {
  const c = await hpContext();
  if (!c.ok) return { response: c.response.status === 401 ? reply({ error: 'ログインしてください' }, 401) : c.response };
  const refused = write ? (siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope)) : companyRefusal(c.ctx.scope);
  return refused ? { response: refused } : { ctx: c.ctx };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const siteId = searchParams.get('siteId');
  const cardId = searchParams.get('cardId');
  const token = searchParams.get('token');
  const service = hpServiceDb();

  if (cardId) {
    if (!validLoyaltyCardId(cardId) || !validLoyaltyToken(token)) return reply({ error: 'カードが見つかりません' }, 404);
    const { data: card, error } = await service
      .from('loyalty_cards')
      .select('id, customer_name, stamps, max_stamps, reward, card_name, site_id, created_at, public_token_hash')
      .eq('id', cardId)
      .single();
    if (error || !card || !loyaltyTokenMatches(token, card.public_token_hash)) return reply({ error: 'カードが見つかりません' }, 404);
    const { data: site, error: siteError } = await service.from('sites').select('name, industry').eq('id', card.site_id).single();
    if (siteError || !site) return databaseError();
    const { public_token_hash: _secret, ...safeCard } = card;
    void _secret;
    return reply({ card: safeCard, site });
  }

  if (!siteId || !validLoyaltyCardId(siteId)) return reply({ error: 'サイトを確認してください' }, 400);
  const a = await signedIn(req, false);
  if ('response' in a) return a.response;
  const owner = siteOwner(a.ctx.scope);
  const { data: site, error: siteError } = await a.ctx.db
    .from('sites').select('id, name, settings_json').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError || !site) return reply({ error: 'サイトが見つかりません' }, 404);
  const { data: cards, error: cardsError } = await service
    .from('loyalty_cards')
    .select('id, customer_name, customer_phone, stamps, max_stamps, reward, created_at, last_stamped_at')
    .eq('site_id', siteId).order('created_at', { ascending: false });
  if (cardsError) return databaseError();
  const config = (site.settings_json as Record<string, unknown> | null)?.loyalty_config ?? null;
  return reply({ cards, config });
}

export async function POST(req: Request) {
  const a = await signedIn(req, true);
  if ('response' in a) return a.response;
  const owner = siteOwner(a.ctx.scope);

  let command;
  try {
    command = parseLoyaltyCommand(await readLoyaltyBody(req));
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : '入力を確認してください' }, 400);
  }

  const { data: site, error: siteError } = await a.ctx.db
    .from('sites').select('id, settings_json').eq('id', command.siteId).eq(owner.column, owner.value).single();
  if (siteError || !site) return reply({ error: 'サイトが見つかりません' }, 404);
  const service = a.ctx.service();

  if (command.action === 'configure') {
    const { data, error } = await service.rpc('laruhp_loyalty_configure', {
      p_site: command.siteId,
      ...ownerArg(a.ctx.scope),
      p_config: { maxStamps: command.maxStamps, reward: command.reward, cardName: command.cardName },
    });
    if (error || !(data as { ok?: boolean } | null)?.ok) return databaseError();
    return reply({ ok: true });
  }

  const { maxStamps, reward, cardName } = loyaltyRules(site.settings_json);
  const token = newCardToken();
  const { data: card, error } = await service.from('loyalty_cards').insert({
    site_id: command.siteId,
    customer_name: command.customerName,
    customer_phone: command.customerPhone || null,
    stamps: 0,
    max_stamps: maxStamps,
    reward,
    card_name: cardName,
    public_token_hash: loyaltyTokenHash(token),
  }).select('id').single();
  if (error || !card?.id) return databaseError();
  const cardUrl = cardUrlOf(card.id, token);
  return reply({ ok: true, cardId: card.id, cardUrl });
}

/** 自分の会社のサイトの、発行したカード 1 枚。無ければ 404 */
async function ownCard(ctx: HpContext, cardId: string): Promise<{ card: LoyaltyCard; settings: unknown } | { response: Response }> {
  const { data: card, error } = await ctx.service().from('loyalty_cards').select('id, site_id, customer_name, stamps, max_stamps, reward').eq('id', cardId).maybeSingle();
  if (error) return { response: databaseError() };
  const owner = siteOwner(ctx.scope);
  const site = card ? await ctx.db.from('sites').select('id, settings_json').eq('id', card.site_id).eq(owner.column, owner.value).maybeSingle() : null;
  if (site?.error) return { response: databaseError() };
  if (!card || !site?.data) return { response: reply({ error: 'カードが見つかりません' }, 404) };
  return { card: card as LoyaltyCard, settings: site.data.settings_json };
}

/** 1 枚への操作：本文なし＝スタンプを押す。ほかは lib/loyalty-cards.ts */
export async function PATCH(req: Request) {
  const cardId = new URL(req.url).searchParams.get('cardId');
  if (!validLoyaltyCardId(cardId)) return reply({ error: 'カードを確認してください' }, 400);
  const a = await signedIn(req, true);
  if ('response' in a) return a.response;
  let command;
  try { command = parseCardCommand(await readCardBody(req)); }
  catch (error) { return reply({ error: error instanceof Error ? error.message : '入力を確認してください' }, 400); }
  if (command.action !== 'stamp') {
    const own = await ownCard(a.ctx, cardId);
    if ('response' in own) return own.response;
    const r = await changeCard(a.ctx.service() as unknown as SupabaseClient, own.card, loyaltyRules(own.settings), command);
    return r.ok ? reply({ ok: true, ...r.body }) : reply({ error: r.error }, r.status);
  }
  const { data, error } = await a.ctx.service().rpc('laruhp_loyalty_add_stamp', {
    p_card: cardId,
    ...ownerArg(a.ctx.scope),
  });
  const result = data as { ok?: boolean; stamps?: number; maxStamps?: number; completed?: boolean; reward?: string | null } | null;
  if (error?.message?.includes('card_not_found')) return reply({ error: 'カードが見つかりません' }, 404);
  if (error || !result?.ok || !Number.isInteger(result.stamps) || !Number.isInteger(result.maxStamps)) return databaseError();
  return reply({
    ok: true,
    stamps: result.stamps,
    maxStamps: result.maxStamps,
    completed: Boolean(result.completed),
    reward: result.completed ? result.reward : null,
  });
}

/** カードを消す（お客さまのお名前と電話番号も消える。カードの URL は開けなくなる） */
export async function DELETE(req: Request) {
  const cardId = new URL(req.url).searchParams.get('cardId');
  if (!validLoyaltyCardId(cardId)) return reply({ error: 'カードを確認してください' }, 400);
  const a = await signedIn(req, true);
  if ('response' in a) return a.response;
  const own = await ownCard(a.ctx, cardId);
  if ('response' in own) return own.response;
  const { data, error } = await a.ctx.service().from('loyalty_cards').delete().eq('id', own.card.id).select('id');
  return error || !data?.length ? databaseError() : reply({ ok: true });
}
