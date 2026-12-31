import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createServiceClient } from '@/lib/supabase/server';
import { exportToHTML } from '@/lib/html-export';
import { pagesFromBlocksJson } from '@/lib/site-export';
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import { hasServiceAccess } from '@/lib/subscription-access';
import { publicPages } from '@/lib/page-switch';
import { pingPages } from '@/lib/search-ping';
import { canonicalBase } from '@/lib/public-site-url';
import { sitePublishedEmail } from '@/lib/site-published-email';
import { Resend } from 'resend';
import { registerWhenReady, syncPublicationTarget } from '@/lib/publication-target-sync';
import { releaseArticleTarget, syncArticleTargetLater, targetHold } from '@/lib/hp-account/article-target';
import { syncSiteFormsLater } from '@/lib/hp-account/site-form-sync';
import { siteContentVersion, readExpectedVersion } from '@/lib/site-version';
import { readContactBody } from '@/lib/contact-contract';
import { refuseWhileDeleting } from '@/lib/account-deletion';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { abPairs } from '@/lib/ab-test';
import { companyChangedRefusal, scopeCid, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { laruEntitlementFor, readPlan } from '@/lib/hp-account/plan';
import { isBookingOnly } from '@/lib/scheduling/booking-only';
import { setBookingPage } from '@/lib/scheduling/booking-page';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  // LARU アカウント：公開は会社の admin だけ。画面を描いたときの会社が今の会社と違えば 409
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;

  // アカウントの削除中は公開しない（消している途中のサイトを、新しく公開させない。lib/account-deletion.ts）
  // LARU アカウントの削除は larubot が行い、会社の削除の知らせでサイトが消える（supabase/newdb の 10）
  if (ctx.mode === 'supabase') {
    const deleting = await refuseWhileDeleting(createServiceClient(), user.id, '公開');
    if (deleting) return deleting;
  }

  /* 画面が確かめた版（lib/site-version.ts）。送られたときは、その版の中身だけを公開する。
     確かめたあとに別の画面・端末で保存された内容を、この公開で出さない（2026-11-08）。
     送られないとき（以前の画面）は従来どおり、いま保存されている内容を出す。 */
  let expected: string | undefined;
  if ((req.headers.get('content-type') || '').includes('application/json')) {
    let body: Record<string, unknown>;
    try { body = await readContactBody(req, 4_000); } catch { return NextResponse.json({ error: '公開の指定を確認してください' }, { status: 400 }); }
    if (Object.keys(body).some((k) => k !== 'expected_version')) return NextResponse.json({ error: '公開の指定を確認してください' }, { status: 400 });
    if (body.expected_version !== undefined) {
      expected = readExpectedVersion(body.expected_version);
      if (!expected) return NextResponse.json({ error: '版を確認してください' }, { status: 400 });
    }
  }

  // Paywall: require active subscription to publish
  // 管理者はバイパス（ダッシュボードは管理者を「有効」表示するため、ここも揃えないと
  // 契約済み表示なのにプラン選択モーダルが出る不整合が起きる）
  const adminEmails = [process.env.ADMIN_EMAIL, process.env.NEXT_PUBLIC_ADMIN_EMAIL]
    .filter(Boolean).join(',')
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = adminEmails.includes((user.email || '').toLowerCase());

  // 契約（今の形は人の profiles、LARU アカウントの形は会社の laruhp_company_plans）
  const contract = await readPlan(ctx, 'subscription_status', { requireProfile: true });
  if (!contract.ok) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  const profile = contract.row;

  // trialing も通す。ここだけ active 限定にしていたため、試用中の人は
  // サイトを作れるのに公開だけできなかった（lib/subscription-access.ts）。
  if (!isAdmin && !hasServiceAccess(profile?.subscription_status)) {
    return NextResponse.json(
      { error: 'subscription_required', message: 'サイトの公開にはサブスクリプションが必要です' },
      { status: 403 }
    );
  }

  const { data: site, error: fetchError } = await ctx.db
    .from('sites')
    .select('*')
    .eq('id', id)
    .eq(owner.column, owner.value)
    .single();

  if (fetchError && fetchError.code !== 'PGRST116') {
    return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  }
  if (!site) {
    return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  }
  const STALE = { error: 'version_conflict', message: '確認したあとに、別の画面や端末でこのサイトが保存されています。最新の内容を読み込んで確かめてから公開してください' };
  if (expected && siteContentVersion(site) !== expected) {
    return NextResponse.json({ ...STALE, current_version: siteContentVersion(site) }, { status: 409 });
  }

  // v1 (Block[]) と v2 ({ v: 2, pages: Page[] }) の読み分けは lib/site-export.ts に置いている。
  // 公開と書き出しで読み方がずれないように、両方ここを通す。
  const seoSettings: SEOSettings = site.seo_json as SEOSettings;
  const pages: Page[] = pagesFromBlocksJson(
    site.blocks_json as Block[] | { v: number; pages: Page[] },
    seoSettings,
  );

  const html = exportToHTML(
    pages,
    seoSettings,
    site.settings_json as SiteSettings,
    site.name,
    { name: site.name, industry: site.industry ?? undefined, siteId: site.id, slug: site.slug ?? undefined }
  );

  const service = ctx.service();
  let write = service
    .from('sites')
    .update({ published: true, published_html: html })
    .eq('id', id)
    .eq(owner.column, owner.value);
  // 版を指定された公開は、読んだ行のままのときだけ書く（読んでから書くまでに保存が入れば出さない）
  if (expected) write = write.eq('updated_at', site.updated_at);
  const { data: updated, error: updateError } = await write.select('slug, updated_at').maybeSingle();

  if (updateError) return NextResponse.json({ error: 'サイトを公開できませんでした' }, { status: 500 });
  if (!updated) {
    if (expected) return NextResponse.json(STALE, { status: 409 });
    return NextResponse.json({ error: 'サイトを公開できませんでした' }, { status: 500 });
  }

  // 予約のページだけを出していたサイト：ホームページを公開したので、その印は外す（あとで非公開にしたとき、予約のページだけが残らないように。外せなければ、毎晩の確かめが外す）
  if (isBookingOnly(site.settings_json)) await setBookingPage(service, { id: site.id, slug: updated.slug, custom_domain: site.custom_domain, published: true, settings_json: site.settings_json, updated_at: updated.updated_at }, false).catch(() => false);

  // A 案と B 案を、はじめて公開したとき：今日から数え始める（「始める」を押し忘れて、前の問い合わせまで数えないように。lib/ab-test.ts）。
  // できなくても公開は成功（比べる画面から、数え直せる）
  const counting = !!(site.settings_json as Record<string, unknown> | null)?.abTestStartedAt && /data-ab="b"/.test(site.published_html ?? '');
  if (abPairs(site.blocks_json).length && !counting) await startCounting(service, id);

  // Bust ISR cache for this slug
  if (updated?.slug) revalidatePath(`/hp/${updated.slug}`);

  // はじめての公開だけ、本人へURLを送る。
  // 公開できたのに何も残らないと、タブを閉じた時点で自分のサイトの場所が
  // 分からなくなる。公開そのものは終わっているので、送信の失敗で
  // 公開を失敗扱いにはしない。
  if (!site.published && user.email) {
    try {
      if (process.env.RESEND_API_KEY) {
        const mail = sitePublishedEmail({
          siteName: site.name,
          url: canonicalBase({ slug: updated.slug, custom_domain: site.custom_domain }),
        });
        await new Resend(process.env.RESEND_API_KEY).emails.send(
          { from: 'LARU HP <noreply@laruvisona.jp>', to: user.email, subject: mail.subject, html: mail.html },
          // 何度公開し直しても、最初の1通だけ。
          { idempotencyKey: `laruhp-site-published-${id}` },
        );
      }
    } catch (error) {
      console.error('[sites/publish] 公開のお知らせを送れませんでした', {
        name: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  // 公開自体は完了済みなので、履歴保存だけの失敗を公開失敗には戻さない。
  // 成否を返して、利用者と運用側が「履歴も保存済み」と誤認しないようにする。
  const versionResult = await service.from('site_versions').insert({
    site_id: id,
    label: new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }),
    blocks_json: site.blocks_json,
    seo_json: site.seo_json,
    settings_json: site.settings_json,
  });

  /*
    検索エンジンに「このURLが出た」と知らせる（lib/search-ping.ts）。

    これまで公開しても**どこにも伝えていなかった。** 見つけてもらえるのは、
    どこかからリンクされるか、クロールが偶然通るまで。
    「検索流入を継続的に獲得」と売っている製品で、いちばん最初の一歩が
    抜けていた。

    はじめての公開では、2 ページ目から先も一度に知らせる。公開し直したときは、トップだけ。
    独自ドメインのサイトも送る（2026-12-31 まで送っていなかった。そのドメインにもこのサーバーが答えるので、鍵のファイルを返せる）。

    **届かなくても公開は成功。** 投げるだけで、公開そのものは止めない。
  */
  const paths = ['/', ...(site.published ? [] : publicPages(html).map((p) => p.path))];
  const sent = await pingPages({ ...site, slug: updated.slug, published: true }, paths);
  const indexnow = sent.ok ? 'sent' : sent.reason === 'hidden' || sent.reason === 'recent' ? `skipped_${sent.reason}` : `failed_${sent.reason}`;
  if (indexnow.startsWith('failed_')) console.error('[publish] IndexNow へ送れませんでした:', updated.slug, indexnow);

  /*
    LARU SEO の記事の正規の公開先（Publication Target）。公開を終え、記事ページが 200 を返すのを確かめてから登録する
    （lib/publication-target-sync.ts）。登録できなくても公開は止めない（登録前は LARU 側が正規のまま＝安全）。
    LARU アカウントの形では、会社で 1 つのサイトに決めて、答えを返したあとで登録する（lib/hp-account/article-target.ts）。
  */
  let seoPublication = 'later';
  if (ctx.mode === 'larubot') {
    await syncArticleTargetLater(service, scopeCid(ctx.scope), 'site_published');
    // 「LARUbot とつなぐ」にした問い合わせの欄：フォームの受け付けを始める・止める（lib/hp-account/site-form-sync.ts）
    await syncSiteFormsLater(service, scopeCid(ctx.scope), id, 'site_published');
  }
  else {
    const ownerSeo = (await laruEntitlementFor(ctx)).seo;
    const seoTarget = await registerWhenReady(
      { id: site.id, slug: updated.slug, custom_domain: site.custom_domain, settings_json: site.settings_json },
      { event: 'site_published', ownerSeo },
    );
    seoPublication = seoTarget.kind === 'skipped' ? `skipped:${seoTarget.reason}` : seoTarget.kind;
  }

  return NextResponse.json({
    success: true,
    seoPublication,
    versionSaved: !versionResult.error,
    ...versionResult.error ? { warning: '公開は完了しましたが、版履歴を保存できませんでした' } : {},
    slug: updated.slug,
    url: `/hp/${updated.slug}`,
    indexnow,
    content_version: siteContentVersion(site),
  });
}

/** A/B テストの数え始めの日を付ける（見た数も 0 から）。間に別の保存が入っていたら、読み直す */
async function startCounting(service: ReturnType<HpContext['service']>, id: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const { data } = await service.from('sites').select('settings_json, updated_at').eq('id', id).maybeSingle();
    if (!data) return;
    const settings = { ...(data.settings_json as Record<string, unknown> | null ?? {}), abStats: null, abWinner: null, abTestStartedAt: new Date().toISOString() };
    const w = await service.from('sites').update({ settings_json: settings }).eq('id', id).eq('updated_at', data.updated_at).select('id');
    if (w.error) { console.error('[publish] A/B テストの数え始めを書けませんでした', w.error.code); return; }
    if (w.data?.length) return;
  }
}

// Unpublish
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  // 非公開も公開と同じく、LARU アカウントでは会社の admin だけ
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;
  const { data: owned, error: ownedError } = await ctx.db.from('sites').select('id, slug, custom_domain, published, settings_json').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (ownedError) return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!owned) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  /*
    記事ページが消える前に、LARU SEO の公開先を止める（deactivate・site_unpublished）。
    止められなかったら非公開を保留する（LARU 側の旧入口が 404 の記事ページへ 301 し続ける時間を作らない）。
  */
  if (owned.published) {
    // LARU アカウントの形では、会社にほかの公開中のサイトがあれば、記事はそちらへ移す
    const safe = ctx.mode === 'larubot'
      ? await releaseArticleTarget(ctx.service(), scopeCid(ctx.scope) ?? '', id, 'site_unpublished', 'site_unpublished')
      : (await syncPublicationTarget(owned, 'deactivate', { event: 'site_unpublished', ownerSeo: (await laruEntitlementFor(ctx)).seo, reason: 'site_unpublished' })).safeForRemoval;
    if (!safe) return NextResponse.json({ error: targetHold('非公開'), code: 'publication_target_pending' }, { status: 503 });
  }

  const { data: unpublished, error } = await ctx.service()
    .from('sites')
    .update({ published: false, published_html: null })
    .eq('id', id)
    .eq(owner.column, owner.value)
    .select('id')
    .maybeSingle();

  if (error || !unpublished) return NextResponse.json({ error: 'サイトを非公開にできませんでした' }, { status: 500 });
  if (ctx.mode === 'larubot') await syncSiteFormsLater(ctx.service(), scopeCid(ctx.scope), id, 'site_unpublished');
  return NextResponse.json({ success: true });
}
