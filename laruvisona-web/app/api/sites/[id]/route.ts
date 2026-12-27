import { keepServerOwnedSettings } from '@/lib/laru-entitlement';
import { NextResponse } from 'next/server';
import { readSitePatch, readSiteUpdate } from '@/lib/site-write-contract';
import { siteSlugProblem } from '@/lib/site-slug';
import { laruEntitlementFor } from '@/lib/hp-account/plan';
import { syncPublicationTarget } from '@/lib/publication-target-sync';
import { releaseArticleTarget, settingsEffect, syncArticleTargetLater, targetHold, TARGET_SETTING_KEYS } from '@/lib/hp-account/article-target';
import { dropSiteForms, syncSiteFormsAfterSave, syncSiteFormsLater } from '@/lib/hp-account/site-form-sync';
import { companyPublicId, entitlementBeforeSiteDelete } from '@/lib/hp-entitlement-sync';
import { siteContentVersion, readExpectedVersion, VERSION_CONFLICT_MESSAGE } from '@/lib/site-version';
import { hpContext, type HpContext, type HpDb, type HpScope } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, scopeCid, siteAdminRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { withCompanyIds } from '@/lib/hp-account/site-laru';
import { readUnpublishedChanges } from '@/lib/unpublished-changes';
import { withoutClientMemo } from '@/lib/agency-client';

/**
 * 画面へ返す形：LARU アカウントの形では、LARUbot・LARU SEO の識別子に会社の ID を入れる（保存では受け取らない。lib/laru-entitlement.ts）。
 * クライアントの会社の人には、代理店のメモを返さない（lib/agency-client.ts）
 */
const shown = <T extends { settings_json?: unknown }>(scope: HpScope, site: T): T =>
  withoutClientMemo(scope.mode === 'larubot' && site && 'settings_json' in site ? { ...site, settings_json: withCompanyIds(site.settings_json, scopeCid(scope)) } : site, scope);

/**
 * 設定の保存で、LARU SEO の記事の公開先にできなくなる（記事を切った・検索に出さない・閲覧パスワードを付けた）なら、保存の前に公開先を移すか止める。
 * できるようになる・保存できなかったときは、保存のあとで合わせ直す（lib/hp-account/article-target.ts。LARU アカウントの形だけ）
 */
async function saveSettings(ctx: HpContext, id: string, incoming: Record<string, unknown>, whole: boolean, save: () => Promise<Response>): Promise<Response> {
  const cid = scopeCid(ctx.scope);
  if (ctx.mode !== 'larubot' || !cid || (!whole && !TARGET_SETTING_KEYS.some((k) => k in incoming))) return save();
  const db = ctx.service();
  const { data: site } = await db.from('sites').select('id, published, settings_json').eq('id', id).eq('company_public_id', cid).maybeSingle();
  const saved = (site?.settings_json ?? {}) as Record<string, unknown>;
  const effect = site ? await settingsEffect(db, cid, site as { id: string; published: boolean }, saved, whole ? incoming : { ...saved, ...incoming }) : 'same';
  if (effect === 'off' && !(await releaseArticleTarget(db, cid, id, 'seo_disabled', 'settings_changed'))) {
    return NextResponse.json({ error: targetHold('保存'), code: 'publication_target_pending' }, { status: 503 });
  }
  const res = await save();
  // 保存できなかったとき（ほかの画面で変わっていた、など）は、設定は前のまま：このサイトへ戻す
  if (effect !== 'same') await syncArticleTargetLater(db, cid, 'settings_changed', res.ok || effect !== 'off' ? {} : { prefer: id });
  return res;
}

// GET /api/sites/[id]（LARU アカウントでは、いま開いている会社のサイト）
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const noCompany = companyRefusal(ctx.scope);
  if (noCompany) return noCompany;

  const { id } = await params;
  const owner = siteOwner(ctx.scope);
  const { data, error } = await ctx.db
    .from('sites')
    .select('*')
    .eq('id', id)
    .eq(owner.column, owner.value)
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  // ?changes=1：公開中のサイトで、保存した内容が、公開したときの内容と違うか（アプリの「保存した変更が、まだ公開されていません」）。
  // 版を 1 つ読んで書き出すので、頼まれたときだけ確かめる。確かめられないときは null（lib/unpublished-changes.ts）
  const wantsChanges = new URL(req.url).searchParams.get('changes') === '1';
  return NextResponse.json({
    site: shown(ctx.scope, data), content_version: siteContentVersion(data),
    ...(wantsChanges ? { unpublished_changes: await readUnpublishedChanges(ctx.db, data) } : {}),
  });
}

// PUT /api/sites/[id]
//
// settings_json は「丸ごと置き換え」と「一部だけ更新」の2つを受ける。
//
//   settings_json        …… 送った内容でそのまま置き換える（従来どおり）
//   settings_json_patch  …… 送った項目だけを、いま保存されている設定に重ねる
//
// 編集画面は後者を使う。前者だと、画面を開いたときの設定を丸ごと送り返すため、
//   ・別の画面で変えた通知先が、古い値へ戻る
//   ・取り消したプレビュー用URLが、また有効になる
//   ・編集画面が知らない設定（連携・商品・配信の予約）が消える
// といったことが、保存のたびに起きる。
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  // LARU アカウント：保存は admin と member（readonly は見るだけ）。画面を描いたときの会社が今の会社と違えば 409
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;
  let body: Record<string, unknown>;
  try { body = await readSiteUpdate(req); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const { name, industry, blocks_json, seo_json, settings_json, settings_json_patch } = body;
  const expected = readExpectedVersion(body.expected_version);
  /*
    版を送らない保存（2026-11-08 より前に開いたタブ・古いアプリ）。
    いきなり断ると、開いたままの Web の画面が保存できなくなる。移行の間は従来どおり受け付け、数を記録する。
    SITE_WRITE_REQUIRE_VERSION=1 にすると 428 で断る（読み込み直しを促す）。切り替えの条件は docs の移行手順を参照。
  */
  if (!expected) {
    if (process.env.SITE_WRITE_REQUIRE_VERSION === '1') {
      return NextResponse.json({ error: 'version_required', message: 'この画面は古い版です。ページを読み込み直してから保存してください（この画面の変更は保存していません）' }, { status: 428 });
    }
    console.info('[site-write] legacy write without expected_version', { site: id });
  }

  const update: Record<string, unknown> = {};
  if (name !== undefined) update.name = name;
  if (industry !== undefined) update.industry = industry;
  if (blocks_json !== undefined) update.blocks_json = blocks_json;
  if (seo_json !== undefined) update.seo_json = seo_json;

  if (settings_json_patch !== undefined) {
    if (settings_json_patch === null || typeof settings_json_patch !== 'object' || Array.isArray(settings_json_patch)) {
      return NextResponse.json({ error: 'settings_json_patch はオブジェクトで送ってください' }, { status: 400 });
    }
  }
  if (settings_json !== undefined && (settings_json === null || typeof settings_json !== 'object' || Array.isArray(settings_json))) {
    return NextResponse.json({ error: 'settings_json はオブジェクトで送ってください' }, { status: 400 });
  }
  // 画面が読んだ版を送ってきたときは、版を確かめて書く（食い違えば 409。黙って上書きしない）
  const patchIn = settings_json_patch as Record<string, unknown> | undefined;
  const wholeIn = settings_json as Record<string, unknown> | undefined;
  /** 保存できたあと：「LARUbot とつなぐ」にした問い合わせの欄のフォームを合わせる（中身・名前・届け先が替わったとき。lib/hp-account/site-form-sync.ts） */
  const withForms = async (work: Promise<Response>): Promise<Response> => {
    const res = await work;
    if (res.ok && ctx.mode === 'larubot' && (blocks_json !== undefined || name !== undefined || 'notifyEmail' in (patchIn ?? wholeIn ?? {}))) await syncSiteFormsAfterSave(ctx.service(), scopeCid(ctx.scope), id, blocks_json);
    return res;
  };
  if (expected) {
    const save = () => versionedUpdate(ctx.db, id, ctx.scope, update, expected, patchIn, wholeIn);
    return withForms(patchIn || wholeIn ? saveSettings(ctx, id, (patchIn ?? wholeIn)!, !patchIn, save) : save());
  }

  if (settings_json_patch !== undefined) {
    return withForms(saveSettings(ctx, id, patchIn!, false, () => mergeSettingsAndUpdate(ctx.db, id, ctx.scope, update, patchIn!)));
  }

  if (settings_json !== undefined) {
    // 接続情報（LARUbot / LARU SEO の public_id）は保存済みの値を保つ（lib/laru-entitlement.ts）
    if (settings_json === null || typeof settings_json !== 'object' || Array.isArray(settings_json)) {
      return NextResponse.json({ error: 'settings_json はオブジェクトで送ってください' }, { status: 400 });
    }
    const { data: current, error: currentError } = await ctx.db
      .from('sites').select('settings_json').eq('id', id).eq(owner.column, owner.value).maybeSingle();
    if (currentError) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    update.settings_json = keepServerOwnedSettings(
      current.settings_json as Record<string, unknown> | null, settings_json as Record<string, unknown>);
  }

  const save = async () => {
    const { data, error } = await ctx.db
      .from('sites')
      .update(update)
      .eq('id', id)
      .eq(owner.column, owner.value)
      .select()
      .maybeSingle();

    if (error) return NextResponse.json({ error: 'サイトを保存できませんでした' }, { status: 503 });
    if (!data) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
    return NextResponse.json({ site: shown(ctx.scope, data), content_version: siteContentVersion(data) });
  };
  return withForms(wholeIn ? saveSettings(ctx, id, wholeIn, true, save) : save());
}

/**
 * 版を確かめて書く（2026-11-08。lib/site-version.ts）。
 *
 *   ・いま保存されている中身の版が、画面が読んだ版（expected）と違えば、書かずに 409。
 *     画面の編集はそのまま残る（自動で読み直したり、重ねたり、送り直したりしない）。
 *   ・同じなら、読んだ行の updated_at を条件にした 1 回の UPDATE で書く。比べてから書くまでに
 *     別の書き込みが入れば 0 行になるので、読み直して比べ直す（中身が変わっていれば 409）。
 *     連携の控えなど中身に関わらない更新だけが入っていた場合は、そのまま書ける。
 *   ・保存の応答を受け取れずに同じ内容を送り直した場合（いまの中身＝送られた内容）は、保存済みとして返す。
 */
async function versionedUpdate(
  db: HpDb,
  id: string,
  scope: HpScope,
  baseUpdate: Record<string, unknown>,
  expected: string,
  patch: Record<string, unknown> | undefined,
  replace: Record<string, unknown> | undefined,
) {
  const owner = siteOwner(scope);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: current, error: readError } = await db
      .from('sites').select('*').eq('id', id).eq(owner.column, owner.value).maybeSingle();
    if (readError) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
    if (!current) return NextResponse.json({ error: 'Site not found' }, { status: 404 });

    const saved = (current.settings_json as Record<string, unknown>) || {};
    const settings = patch ? keepServerOwnedSettings(saved, { ...saved, ...patch })
      : replace ? keepServerOwnedSettings(saved, replace) : undefined;
    const next = { ...baseUpdate, ...(settings ? { settings_json: settings } : {}) };
    const currentVersion = siteContentVersion(current);
    if (currentVersion !== expected) {
      // 版が違えば、内容が重なって見えても書かずに 409（2026-11-08 改め）。
      // 以前は「送られた部分を今の行に重ねても変わらない」なら 200・unchanged と最新の版を返していたが、
      // 「A がブロックを保存して応答を失う → B が検索設定を変える → A が同じブロックを送り直す」でも 200 になり、
      // A の画面は B の変更を確かめないまま最新の版を持ち、B の内容を公開できてしまった。
      // 送り直しかどうかは、この情報（request_already_applied）と最新の内容を見て、画面の側が決める（確かめた内容と全部一致するときだけ採る）。
      const requestAlreadyApplied = siteContentVersion({ ...current, ...next }) === currentVersion;
      return NextResponse.json(
        { error: VERSION_CONFLICT_MESSAGE, code: 'version_conflict', current_version: currentVersion, request_already_applied: requestAlreadyApplied },
        { status: 409 },
      );
    }
    const { data, error } = await db
      .from('sites')
      .update(next)
      .eq('id', id)
      .eq(owner.column, owner.value)
      .eq('updated_at', current.updated_at)
      .select()
      .maybeSingle();
    if (error) return NextResponse.json({ error: 'サイトを保存できませんでした' }, { status: 503 });
    if (data) return NextResponse.json({ site: shown(scope, data), content_version: siteContentVersion(data) });
  }
  return NextResponse.json({ error: VERSION_CONFLICT_MESSAGE, code: 'version_conflict' }, { status: 409 });
}

/**
 * 設定の一部だけを更新する。
 *
 * 「読む → 重ねる → 書く」の途中で、別の画面が同じ行を更新することがある。
 * そのまま書くと、こちらが読んだ古い値で、相手の変更を消してしまう
 * （別のタブで変えた通知先が戻る、取り消したプレビュー用URLが復活する、など）。
 *
 * そこで、読んだときの updated_at と一致する行にだけ書く。
 * 一致しなければ、その間に誰かが書いたということなので、読み直して重ね直す。
 * sites には更新のたびに updated_at を進める仕掛け（trigger）があるので、
 * 「間に別の更新が入ったか」はこの値で分かる。
 */
async function mergeSettingsAndUpdate(
  db: HpDb,
  id: string,
  scope: HpScope,
  baseUpdate: Record<string, unknown>,
  patch: Record<string, unknown>,
) {
  const owner = siteOwner(scope);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: current, error: readError } = await db
      .from('sites').select('settings_json, updated_at').eq('id', id).eq(owner.column, owner.value).maybeSingle();
    if (readError) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const saved = current.settings_json as Record<string, unknown> || {};
    // 接続情報（LARUbot / LARU SEO の public_id）は保存済みの値を保つ（lib/laru-entitlement.ts）
    const merged = keepServerOwnedSettings(saved, { ...saved, ...patch });
    const { data, error } = await db
      .from('sites')
      .update({ ...baseUpdate, settings_json: merged })
      .eq('id', id)
      .eq(owner.column, owner.value)
      .eq('updated_at', current.updated_at)   // 読んだときのままなら書く
      .select()
      .maybeSingle();

    if (error) return NextResponse.json({ error: 'サイトを保存できませんでした' }, { status: 503 });
    if (data) return NextResponse.json({ site: shown(scope, data), content_version: siteContentVersion(data) });
    // 1件も当たらなかった = 間に別の更新が入った。読み直してやり直す
  }
  return NextResponse.json(
    { error: '別の画面で同じサイトが更新されています。少し待ってから、もう一度保存してください' },
    { status: 409 },
  );
}

// PATCH /api/sites/[id] — partial update: slug or settings_patch
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;
  let body: Record<string, unknown>;
  try { body = await readSitePatch(req); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }

  // settings_patch: merge into existing settings_json
  if (body.settings_patch !== undefined) {
    if (body.settings_patch === null || typeof body.settings_patch !== 'object' || Array.isArray(body.settings_patch)) {
      return NextResponse.json({ error: 'settings_patch はオブジェクトで送ってください' }, { status: 400 });
    }
    // PUT の settings_json_patch と同じ扱い（間に入った更新を上書きしない）
    const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
    if (refused) return refused;
    const patch = body.settings_patch as Record<string, unknown>;
    return saveSettings(ctx, id, patch, false, () => mergeSettingsAndUpdate(ctx.db, id, ctx.scope, {}, patch));
  }

  // booking_config：予約の枠（sites.data.bookingConfig）だけを置き換える。ほかの控え（data の中の別の項目）は触らない。
  // 今まで予約の画面が sites を直接書いていた所（LARU アカウントの形では画面から表を書かない）
  if (body.booking_config !== undefined) {
    const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
    if (refused) return refused;
    const cur = await ctx.db.from('sites').select('data').eq('id', id).eq(owner.column, owner.value).maybeSingle();
    if (cur.error) return NextResponse.json({ error: '予約の設定を読み込めませんでした' }, { status: 503 });
    if (!cur.data) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
    const prev = (cur.data as { data?: unknown }).data;
    const data = { ...(prev && typeof prev === 'object' && !Array.isArray(prev) ? prev as Record<string, unknown> : {}), bookingConfig: body.booking_config };
    const up = await ctx.db.from('sites').update({ data }).eq('id', id).eq(owner.column, owner.value).select('id').maybeSingle();
    if (up.error) return NextResponse.json({ error: '予約の設定を保存できませんでした' }, { status: 503 });
    if (!up.data) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
    return NextResponse.json({ ok: true, data });
  }

  // custom_domain はここでは扱わない。
  //
  // 以前はこの経路でも custom_domain を書き換えられた。所有確認もRenderへの
  // 登録も通らないため、/api/sites/[id]/domain 側の検証をまるごと迂回できた。
  // 配信先（proxy.ts）と決済の戻り先許可リスト（lib/site-origin.ts）は
  // sites.custom_domain を信頼しているので、ここを開けたままにはできない。
  if ('custom_domain' in body) {
    return NextResponse.json(
      { error: '独自ドメインは /api/sites/[id]/domain から設定してください' },
      { status: 400 },
    );
  }

  // 公開の URL が変わるので、LARU アカウントでは会社の admin だけ
  const refusedSlug = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refusedSlug) return refusedSlug;
  const { slug } = body;
  // 決まりは lib/site-slug.ts にだけ置く。ここに書き写すと、作る側と食い違う。
  const slugProblem = siteSlugProblem(slug);
  if (slugProblem) return NextResponse.json({ error: slugProblem }, { status: 400 });

  // 重なりは全部のサイトで見る（LARU アカウントの DB では、利用者の権限だと自分の会社のサイトしか見えないため）
  const lookup = ctx.mode === 'larubot' ? ctx.service() : ctx.db;
  const { data: existing, error: existingError } = await lookup.from('sites').select('id').eq('slug', slug).neq('id', id).limit(1);
  if (existingError) return NextResponse.json({ error: 'URLの重複を確認できませんでした' }, { status: 503 });
  if (existing && existing.length > 0) {
    return NextResponse.json({ error: 'このURLは既に使われています' }, { status: 409 });
  }

  const { data, error } = await ctx.service()
    .from('sites')
    .update({ slug })
    .eq('id', id)
    .eq(owner.column, owner.value)
    .select()
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'URLを変更できませんでした' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  // LARU SEO の記事の公開先も、新しい URL に替える
  if (ctx.mode === 'larubot' && data.published) await syncArticleTargetLater(ctx.service(), scopeCid(ctx.scope), 'slug_changed');
  if (ctx.mode === 'larubot') await syncSiteFormsLater(ctx.service(), scopeCid(ctx.scope), id, 'slug_changed');
  return NextResponse.json({ site: shown(ctx.scope, data) });
}

// DELETE /api/sites/[id]（LARU アカウントでは、サイトを消すのは会社の admin だけ。画面の会社が違えば 409）
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(ctx.scope);

  const { id } = await params;
  /*
    削除の前に、LARU SEO の公開先を退役させる（retire・site_deleted。記事は消えない・再契約で戻せる）。
    退役できなかったら削除を保留する（記事ページが消えたあとも LARU 側の旧入口が 301 し続けないように）。
  */
  const { data: target, error: targetError } = await ctx.db
    .from('sites').select('id, user_id, slug, custom_domain, settings_json').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (targetError) return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (target) {
    // LARU アカウントの形では、会社にほかの公開中のサイトがあれば、記事はそちらへ移す（lib/hp-account/article-target.ts）
    const safe = ctx.mode === 'larubot'
      ? await releaseArticleTarget(ctx.service(), scopeCid(ctx.scope) ?? '', id, 'site_deleted', 'site_deleted')
      : (await syncPublicationTarget(target, 'retire', { event: 'site_deleted', ownerSeo: (await laruEntitlementFor(ctx)).seo, reason: 'site_deleted' })).safeForRemoval;
    if (!safe) return NextResponse.json({ error: targetHold('削除'), code: 'publication_target_pending' }, { status: 503 });
    /*
      LARUbot へ site_deleted（HP 由来の Bot・SEO をゼロに。データ・public_id は残る）。削除後は控えを置けないので、その場で送る。
      届かなかった（5xx・通信エラー）ときだけ削除を保留。同じ会社を使う別のサイトが残るなら送らない（会社ごと止めない）。
      LARU アカウントの形では、Bot・SEO は会社の契約（laruhp_company_plans）で決まり、サイトを消しても変わらないので送らない
      （会社の契約と LARUbot の取り扱いは、決済のつなぎ替えで larubot と決める）。
    */
    if (ctx.mode === 'supabase') {
      const service = ctx.service();
      const pid = companyPublicId(target.settings_json);
      const others = pid ? await service.from('sites').select('id, settings_json').eq('user_id', ctx.user.id) : { data: [] as { id: string; settings_json: unknown }[] };
      const shared = ((others.data ?? []) as { id: string; settings_json: unknown }[]).some((s) => s.id !== target.id && companyPublicId(s.settings_json) === pid);
      if (pid && !shared) {
        const { data: ownerRow } = await service.from('profiles').select('plan').eq('id', ctx.user.id).maybeSingle();
        if (!(await entitlementBeforeSiteDelete(service, target, (ownerRow?.plan as string | null) ?? null))) {
          return NextResponse.json({ error: 'AIチャットの契約情報を切り替えられなかったため、削除を保留しました。少し時間をおいてもう一度お試しください', code: 'entitlement_pending' }, { status: 503 });
        }
      }
    }
  }
  const { data: deleted, error } = await ctx.db
    .from('sites')
    .delete()
    .eq('id', id)
    .eq(owner.column, owner.value)
    .select('id');

  if (error) return NextResponse.json({ error: 'サイトを削除できませんでした' }, { status: 503 });
  if (deleted?.length !== 1) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  // 問い合わせの欄につないでいた LARUbot の Web フォームも片付ける（できなくても、サイトは消えている）
  if (ctx.mode === 'larubot' && target) await dropSiteForms(target.settings_json, id);
  return NextResponse.json({ success: true });
}
