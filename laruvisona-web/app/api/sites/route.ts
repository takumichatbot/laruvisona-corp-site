import { keepServerOwnedSettings, laruEntitlement } from '@/lib/laru-entitlement';
import { siteContentVersion } from '@/lib/site-version';
import { NextResponse } from 'next/server';
import { makeSiteSlug } from '@/lib/site-slug';
import { createServiceClient } from '@/lib/supabase/server';
import { siteCreationAccess } from '@/lib/site-creation-access';
import { siteLimitText } from '@/lib/site-limit-text';
import { isSeoPlan, initialSeoKeywords, startLarubotAutopilot } from '@/lib/larubot-seo';
import { alertLarubotFailure } from '@/lib/larubot-alert';
import { entitlementChange, syncSiteEntitlement } from '@/lib/hp-entitlement-sync';
import { readSiteCreate } from '@/lib/site-write-contract';
import { refuseWhileDeleting } from '@/lib/account-deletion';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, scopeCid, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { withCompanyIds } from '@/lib/hp-account/site-laru';
import { createSiteArgs, readPlan } from '@/lib/hp-account/plan';
import { familySiteRoom, staffAddRefusal } from '@/lib/hp-account/client-companies';
import { withoutClientMemo } from '@/lib/agency-client';

// GET /api/sites — list user's sites（LARU アカウントでは、いま開いている会社のサイト）
// ?include=data で、サイトごとの控え（data：予約の枠など）も返す（予約・代理店の画面）
export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const noCompany = companyRefusal(ctx.scope);
  if (noCompany) return noCompany;

  const owner = siteOwner(ctx.scope);
  const withData = new URL(req.url).searchParams.get('include') === 'data';
  const { data, error } = await ctx.db
    .from('sites')
    .select(`id, name, slug, industry, published, created_at, updated_at, view_count, custom_domain, settings_json${withData ? ', data' : ''}`)
    .eq(owner.column, owner.value)
    .order('updated_at', { ascending: false });

  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
  // LARU アカウントの形では、LARUbot・LARU SEO の識別子に会社の ID を入れて返す（lib/hp-account/site-laru.ts）
  const cid = scopeCid(ctx.scope);
  return NextResponse.json({ sites: cid ? ((data ?? []) as unknown as Array<{ settings_json: unknown }>).map((s) => withoutClientMemo({ ...s, settings_json: withCompanyIds(s.settings_json, cid) }, ctx.scope)) : data });
}

// POST /api/sites — create new site
export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  const laru = ctx.scope.mode === 'larubot';
  // LARU アカウント：サイトを増やすのは会社の admin だけ（上限・契約は会社ごと）
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope) ?? await staffAddRefusal(ctx);
  if (refused) return refused;
  // アカウントの削除中は作らない（作ったサイトが、外部の後始末をせずに消えるのを防ぐ。lib/account-deletion.ts）
  // LARU アカウントの削除は larubot が行う（会社の削除の知らせ。新しい DB は削除の途中の会社にサイトを作らない）
  if (!laru) {
    const deleting = await refuseWhileDeleting(createServiceClient(), user.id, 'サイトを作成');
    if (deleting) return deleting;
  }

  // Plan limit check（今の形は人の profiles、LARU アカウントの形は会社の契約）
  const contract = await readPlan(ctx, 'plan, subscription_status', { requireProfile: true });
  if (!contract.ok) {
    return NextResponse.json({ error: 'ご契約を確認できませんでした' }, { status: 503 });
  }
  const profile = contract.row;

  const plan = profile?.plan as string | null;
  const subStatus = profile?.subscription_status as string | null;

  // 契約が無くても作れる。止めるのは公開のとき（publish が別に見ている）。
  // 以前ここで 403 を返していたので、登録した直後の人は
  // 4つの質問に答えて「保存」を押した瞬間に行き止まりだった。
  const access = siteCreationAccess(user.email ?? undefined, plan, subStatus,
    [process.env.ADMIN_EMAIL, process.env.NEXT_PUBLIC_ADMIN_EMAIL]);

  let input;
  try { input = await readSiteCreate(req); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }

  // 公開URLに入る値。決まりは lib/site-slug.ts にだけ置く。
  // ここで独自に組むと、直す側（PATCH）の決まりと食い違い、
  // 「生まれた時点で、直す側では通らない値」ができる。実際そうなっていた。
  const slug = makeSiteSlug(input.name);

  // エージェンシー：上限は、エージェンシーの会社とクライアントの会社を合わせた数で見る
  const room = await familySiteRoom(ctx, access.limit);
  if (!room) return NextResponse.json({ error: 'サイトの数を確認できませんでした' }, { status: 503 });
  if (room.full) return NextResponse.json({ error: `サイトは、クライアントの会社の分も合わせて ${access.limit} 件まで作成できます。`, code: 'site_limit', limit: access.limit, current: room.count, free: false }, { status: 403 });

  const result = await ctx.service().rpc('laruhp_create_site', createSiteArgs(ctx, room.limit, {
    p_name: input.name,
    p_slug: slug,
    p_industry: input.industry,
    p_blocks: input.blocks,
    p_seo: input.seo,
    // 接続情報（public_id）は作成時に受け取らない。契約時の自動連携だけが書く（lib/laru-entitlement.ts）。
    // LARU アカウントの形で、LARUbot・LARU SEO の付いたプランの会社なら、初めから入れておく（あとで契約したときは lib/hp-account/company-sites.ts が入れる）
    p_settings: input.settings && typeof input.settings === 'object'
      ? { ...keepServerOwnedSettings(null, input.settings as Record<string, unknown>), ...(laru && laruEntitlement(plan, subStatus).bot ? { larubot: true } : {}), ...(laru && laruEntitlement(plan, subStatus).seo ? { laruseo: true } : {}) }
      : input.settings,
  }));
  if (result.error || !result.data || typeof result.data !== 'object') {
    return NextResponse.json({ error: 'サイトを作成できませんでした' }, { status: 503 });
  }
  const outcome = result.data as { ok?: boolean; reason?: string; site?: unknown; count?: number; limit?: number };
  if (!outcome.ok && outcome.reason === 'site_limit') {
    // 契約していない人に「プランをアップグレード」と言っても意味が通らない。
    // その人が今いる場所から見た言葉にする。
    return NextResponse.json({
      error: access.paying
        ? siteLimitText(plan, access.limit)
        : `無料でお試しいただけるサイトは${access.limit}つです。いまのサイトはそのまま編集できます。公開するときにプランをお選びください。`,
      code: 'site_limit', limit: access.limit, current: outcome.count, free: !access.paying,
    }, { status: 403 });
  }
  if (!outcome.ok || !outcome.site) return NextResponse.json({ error: 'サイトを作成できませんでした' }, { status: 503 });

  /*
    契約のときに預かった LARUbot / LARUSEO の識別子を、このサイトへ移す。

    料金ページから契約した人は、契約の時点でまだサイトが無い。
    そのとき発行された public_id は、以前は**どこにも残らず消えていた**
    （lib/larubot-provision.ts に経緯を書いた）。識別子が無いと埋め込みタグが
    出ないので、「毎週AIがSEO記事を自動公開」が契約した日から動かない。

    移せなくてもサイトの作成は成功として返す。サイトはもう出来ているので、
    ここで失敗を返すと「作れなかった」と思わせるほうの混乱になる。
    ただし**黙らない。**
  */
  const created = outcome.site as { id?: string };
  // 契約のときに預かった LARUbot / LARU SEO の識別子（profiles の預かり）は今の形だけ。
  // LARU アカウントの形では、会社が larubot の会社そのもの（つなぎ替えのあとの契約の流れで決める）
  if (created.id && !laru) {
    try {
      const svc = createServiceClient();
      const held = await svc.from('profiles')
        .select('pending_larubot_public_id, pending_laruseo_public_id').eq('id', user.id).maybeSingle();
      /*
        列がまだ無いと、PostgREST はこの問い合わせを**丸ごと**失敗させる。
        例外ではなく error が返るので、見ないと黙って「預けた分は無い」に
        なってしまう。まさに直している型の失敗なので、ここで見る。
        （supabase/profiles_pending_larubot.sql を実行する）
      */
      if (held.error) {
        console.error('[larubot] held public ids could not be read:', user.id, held.error.message);
      }
      const bot = held.data?.pending_larubot_public_id as string | null | undefined;
      const seoId = held.data?.pending_laruseo_public_id as string | null | undefined;
      if (bot || seoId) {
        /*
          ⚠️ サイトへ書けたことを確かめてから、預かりを空にする。

          2026-09-19まで、書けたかを見ずに空にしていた。supabase-js は
          例外ではなく error を返すので、書けなくても catch には来ない。
          その場合、識別子は**HP側のどこにも残らない**（LARUbot側にだけ
          テナントがある）。契約は通っているのにボットもSEOも付かず、
          運営が気づく手段も無かった。
        */
        const moved = await svc.from('sites').update({
          settings_json: {
            ...(input.settings as Record<string, unknown>),
            ...(bot ? { larubotPublicId: bot, larubot: true } : {}),
            ...(seoId ? { laruseoPublicId: seoId, laruseo: true } : {}),
          },
        }).eq('id', created.id).eq('user_id', user.id).select('id');
        if (moved.error || moved.data?.length !== 1) {
          // 預かりは残す。次のサイト作成でもう一度移せる。運営にも知らせる。
          console.error('[larubot] 預かった public_id をサイトへ移せませんでした:', created.id, moved.error?.message ?? 'no rows');
          await alertLarubotFailure({
            kind: 'link', userId: user.id, plan: null, siteId: created.id,
            reason: moved.error?.message ?? 'no_rows',
          });
        } else {
          // 移したら空にする。残すと2件目のサイトにも同じ識別子が入る。
          await svc.from('profiles')
            .update({ pending_larubot_public_id: null, pending_laruseo_public_id: null })
            .eq('id', user.id);
          /*
            サイトが無いまま契約した人は、契約時に site_id 付きの権利を送れていない（register も site_id なし）。
            紐付けたこの時点を「この会社の HP バンドルが有効になった時刻」として、いまの権利を送る（失敗は再送待ち）。
          */
          const change = entitlementChange({ plan: null, status: null }, { plan, status: subStatus });
          if (change) {
            await syncSiteEntitlement(svc, {
              id: created.id, user_id: user.id, slug: null, custom_domain: null,
              settings_json: { ...(input.settings as Record<string, unknown>), ...(bot ? { larubotPublicId: bot } : {}), ...(seoId ? { laruseoPublicId: seoId } : {}) },
            }, { ...change, eventAt: new Date().toISOString(), event: 'site_linked' });
          }
        }

        /*
          預かっていたということは、**サイトが無い状態で契約した人**。
          そのとき register は site_id なしで通っているので、
          はじめのキーワードの材料（店名・業種・エリア）が無いまま
          自動運転だけ始まっている。ここで材料を渡す。

          ⚠️ 記事を作るのはあちら。こちらは材料を渡して頼むだけ。
          generate_first は再送しても2本目が出ない（あちらで止めている）。
        */
        if (seoId && isSeoPlan(plan)) {
          const keywords = initialSeoKeywords({
            name: input.name,
            industry: input.industry,
            city: (() => {
              const bi = ((input.settings as Record<string, unknown>)?.businessInfo ?? {}) as Record<string, unknown>;
              return typeof bi.city === 'string' ? bi.city : (typeof bi.address === 'string' ? bi.address : null);
            })(),
          });
          if (keywords.length) {
            const started = await startLarubotAutopilot({ publicId: seoId, keywords, generateFirst: true });
            if (!started.ok) {
              console.error('[larubot] 最初のサイトでキーワードを渡せませんでした:', created.id, started.reason, started.status ?? '');
            }
          }
        }
      }
    } catch (e) {
      // 列がまだ無い場合もここに来る（supabase/profiles_pending_larubot.sql を実行する）
      console.error('[larubot] held public ids not applied to new site:', created.id, (e as Error)?.message);
    }
  }

  // 中身の版（lib/site-version.ts）。作った画面は、次の保存でこれを送る
  return NextResponse.json({ site: outcome.site, content_version: siteContentVersion(outcome.site) }, { status: 201 });
}
