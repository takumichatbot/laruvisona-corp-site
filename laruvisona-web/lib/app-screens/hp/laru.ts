/*
  HP：サイトに、LARUbot のチャットの窓と、LARU SEO の記事の一覧を出すか。2026-12-22
  ・LARU HP のプランに含まれるときは、切っていなければ出る。含まれないときも、この会社が LARUbot・LARU SEO を使っていれば出せる
    （どの会社の物を・出してよいかの決まりは lib/hp-account/site-laru.ts。公開ページも同じ決まりを使う）
  ・公開し直さなくても、すぐに変わる（公開ページが配信のときに付けるため）
  ・サイトを 2 つ以上持つ会社では、記事を公開するのは 1 つのサイト。どのサイトかを出し、ここで替えられる（lib/hp-account/article-target.ts）
  ・答え方・見た目・会話は「チャット」のタブ、記事を作る・直すのは「SEO」のタブ（larubot の画面）
*/
import { noteSeoInUse, operatorCompany, targetView } from '@/lib/hp-account/article-target';
import { laruForSettings } from '@/lib/hp-account/site-laru';
import { laruEntitlement } from '@/lib/laru-entitlement';
import { companyServices, serviceInUse, type CompanyService } from '@/lib/laru-auth/company-plans';
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, toScreen, vBool, type Block, type Field, type Screen } from '../wire';
import { listSites, loadSite, planOf, publicUrl, siteIdOf, type SiteRow } from './common';

/** 入切を出すか：プランに含まれる・この会社が使っている・使っているか分からない（読めないとき。出しても、使えるかは設置タグの側が決める） */
type Way = 'plan' | 'own' | 'none';
const wayOf = (inPlan: boolean, laru: boolean, s: CompanyService | undefined): Way => (inPlan ? 'plan' : !laru ? 'none' : s === undefined || serviceInUse(s) ? 'own' : 'none');

/** 記事を、いまどのサイトのページとして公開しているか（まだ公開していなければ、何も出さない） */
async function targetBlocks(e: Env, site: SiteRow, planSeo: boolean, seoInUse: boolean): Promise<Block[]> {
  const cid = e.ctx.scope.mode === 'larubot' ? e.ctx.scope.cid : null;
  if (operatorCompany(cid)) return [{ type: 'note', tone: 'info', text: 'この会社（運営）の記事は、会社のサイトのブログで公開しています。HP のサイトには、一覧（コラム）だけを出します。' }];
  const sites = await listSites(e);
  // larubot で LARU SEO を契約した直後など、まだ合わせていなければ、合わせ直す（次に開いたときに出る）
  if (cid && seoInUse) await noteSeoInUse(e.ctx.service(), cid, sites);
  const view = targetView(sites, site.id, planSeo);
  if (!view) return [];
  const url = publicUrl(site);
  if (view.here) return [{ type: 'note', tone: 'ok', text: 'LARU SEO の記事は、このサイトのページとして公開しています。', ...(url ? { action: { label: '記事の一覧を見る', open: { url: `${url}/articles` } } } : {}) }];
  const now = `LARU SEO の記事は、いま「${view.holder.name}」のページとして公開しています（1 つの会社で、公開するのは 1 つのサイトです）。`;
  if (view.refusal || !isAdmin(e.ctx)) return [{ type: 'note', tone: 'info', text: view.refusal ? `${now}${view.refusal}` : `${now}替えられるのは、会社の管理者です。` }];
  return [{ type: 'note', tone: 'info', text: now }, { type: 'buttons', items: [{
    label: 'このサイトに替える', method: 'POST', path: doPath('site.article-target', { site: site.id }),
    confirm: { title: '記事を公開するサイトを替えますか？', text: `これからは、「${site.name}」のページとして公開します。「${view.holder.name}」の記事の URL を開いた人は、新しい URL へ自動で送られます。`, ok: '替える' },
  }] }];
}

async function laruScreen(e: Env): Promise<Screen> {
  const [{ site }, plan, services] = await Promise.all([loadSite(e), planOf(e), companyServices(e.ctx)]);
  const settings = (site.settings_json ?? {}) as Record<string, unknown>;
  const ent = laruEntitlement(plan.plan, plan.status);
  const on = laruForSettings(settings, ent);
  const laru = e.ctx.scope.mode === 'larubot';
  const chat = wayOf(ent.bot, laru, services ? services.bot : undefined);
  const seo = wayOf(ent.seo, laru, services ? services.seo : undefined);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  const fields: Field[] = [];
  if (chat !== 'none') {
    fields.push({ key: 'chat', label: 'チャットの窓を出す（LARUbot）', type: 'toggle', value: on.chat, readonly: !write,
      help: chat === 'plan' ? 'いまの LARU HP のプランに含まれています。サイトの隅にチャットのボタンが出て、訪問者の質問に AI が答えます。'
        : 'この会社の LARUbot を、このサイトに出します。サイトの隅にチャットのボタンが出て、訪問者の質問に AI が答えます。' });
  }
  if (seo !== 'none') {
    fields.push({ key: 'articles', label: '記事の一覧を出す（LARU SEO）', type: 'toggle', value: on.blog, readonly: !write,
      help: seo === 'plan' ? 'いまの LARU HP のプランに含まれています。サイトの下の方に「コラム」が出て、記事はこのサイトのページとして開きます。記事がまだ無いうちは出ません。'
        : 'この会社の LARU SEO の記事を、サイトの下の方の「コラム」に並べます。記事はこのサイトのページとして開きます。記事がまだ無いうちは出ません。' });
  }
  if (fields.length) {
    blocks.push({ type: 'form', id: 'laru', fields, unsaved: 'まだ保存していません。',
      ...(write ? { submit: { label: '保存する', method: 'PATCH' as const, path: doPath('site.laru', { site: site.id }) } } : {}) });
    if (!site.published) blocks.push({ type: 'note', tone: 'info', text: 'このサイトは、まだ非公開です。公開すると、入れたものが出ます。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
    blocks.push({ type: 'note', tone: 'info', text: '保存すると、公開し直さなくても、すぐに変わります。チャットの答え方・見た目・会話は「チャット」のタブ、記事を作る・直すのは「SEO」のタブで行えます。' });
    if (seo !== 'none') blocks.push(...await targetBlocks(e, site, ent.seo, ent.seo || (!!services && serviceInUse(services.seo))));
    const url = publicUrl(site);
    if (site.published && url) blocks.push({ type: 'buttons', items: [{ label: 'サイトを見る', open: { url } }] });
  }
  if (chat === 'none') blocks.push({ type: 'note', tone: 'info', title: 'チャットの窓（LARUbot）', text: '訪問者の質問に、AI が 24 時間答えるチャットを、サイトに出せます。Bot 付きの LARU HP のプランか、LARUbot のプランで使えます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  if (seo === 'none') blocks.push({ type: 'note', tone: 'info', title: '記事の一覧（LARU SEO）', text: 'AI が書いた検索向けの記事を、サイトの「コラム」に出せます。SEO 付きの LARU HP のプランか、LARU SEO のプランで使えます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  return { screen: 'hp.laru', title: 'チャットと SEO の記事', sub: site.name, blocks };
}

export const laruModule: Module = {
  screens: { 'hp.laru': laruScreen },
  ops: {
    'site.laru': {
      method: 'PATCH',
      async run(e: OpEnv) {
        const { site, version } = await loadSite(e);
        const plan = await planOf(e);
        const ent = laruEntitlement(plan.plan, plan.status);
        const on = laruForSettings((site.settings_json ?? {}) as Record<string, unknown>, ent);
        const patch: Record<string, unknown> = {};
        // 変えた入切だけを書く（触っていない「切」を、切ると決めたことにしない。あとで LARU SEO が付いたときに、記事が出るように）
        // プランに含まれるときは、ふつうの入切（プランが変われば、それに合わせて消える）。含まれないときは「この会社の物を出す」の印
        const chat = vBool(e.values, 'chat');
        if (chat !== undefined && chat !== on.chat) Object.assign(patch, ent.bot && chat ? { larubot: true } : { larubot: ent.bot ? chat : true, larubotOwn: chat && !ent.bot });
        const articles = vBool(e.values, 'articles');
        if (articles !== undefined && articles !== on.blog) Object.assign(patch, ent.seo && articles ? { laruseo: true } : { laruseo: ent.seo ? articles : true, laruseoOwn: articles && !ent.seo });
        if (!Object.keys(patch).length) return { message: '変更はありません。' };
        need(await e.api('PUT', `/api/sites/${site.id}`, { settings_json_patch: patch, ...(version ? { expected_version: version } : {}) }), '保存できませんでした');
        return { screen: await laruScreen(e), message: site.published ? '保存しました。公開中のサイトは、もう変わっています。' : '保存しました。' };
      },
    },
    /** LARU SEO の記事を公開するサイトを、このサイトに替える（会社の管理者だけ） */
    'site.article-target': {
      method: 'POST',
      async run(e: OpEnv) {
        need(await e.api('POST', `/api/sites/${siteIdOf(e)}/article-target`), '記事の公開先を替えられませんでした');
        return { screen: await laruScreen(e), message: '記事を公開するサイトを替えました。' };
      },
    },
  },
};
