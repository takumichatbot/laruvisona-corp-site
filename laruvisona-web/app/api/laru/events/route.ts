// larubot.tokyo からの知らせ（会社の削除・所属の変更・利用者の削除・会社で起きたこと）の受け口（RFC 8935 の形）。
// larubot.tokyo 側の 6 回目の返事（2026-12-15）の 2-1。決まりは lib/laru-auth/security-event.ts と SQL の laruhp_security_event。
// 会社で起きたこと（events/activity：電話の受付・予約・担当者の呼び出し・フォーム・記事ができた。28 回目の 4 章）は、
// 同じ知らせを 2 回出さないように控えてから 202 を返し、返したあとで、その会社をアプリで使った人の端末へ通知を出す
// （lib/laru-auth/activity-push.ts。出せなくても送り直しは求めない。遅れた通知は出さないため）。
// エージェンシーの会社の所属の変更は、クライアントの会社にも同じように効かせる（larubot は、エージェンシーの会社の分だけ送る。「Web の返事 10」の 2-4）。
// 会社から外れた・会社が消えた知らせでは、その会社の端末の控え（90 の 18）も外す。外れた人・消えた人が作ったサイトの知らせの届け先は、会社に残っている人へ付け替える（lib/hp-account/company-people.ts）。
//
// 会社の記事が変わった（events/content-changed。larubot 側の「Web の返事 03」への答え・2026-12-25）：
// ・どの会社でも：その会社のサイトの記事（/hp/…/articles）の、手元の控え（5 分）を捨てる。次に開かれたときに、いまの記事を読む
// ・運営の会社の記事なら：会社のサイトのブログ（/blog・/blog/page/N・/blog/[slug]・サイトマップ）の作り置きを古いものにして、
//   202 を返したあとで、自分で 1 回開いて作り直す（lib/blog-refresh.ts）
// 同じ知らせの 2 回目でも行う（何度しても同じ。1 回目のあとでサーバーが再起動していても、作り直せるように）。
//
// 法人向けセットの電話が、月の件数をこえた分（events/call-overage。「Web の返事 23」の 2 章の⑥・2026-12-31）：次の請求に足す（lib/hp-account/call-over.ts）。
// 同じ知らせの 2 回目でも行う（1 回目で請求に足せずに 503 を返したとき、送り直しで足せるように。同じ期間は 1 回だけ）
//
// - 新しい DB（LARUHP_PGRST_URL・LARUHP_PGRST_JWT_SECRET）と larubot のログイン（LARUBOT_ISSUER）が有効なときだけ動く。それまでは 404
// - 受け取れたら 202（同じ jti の 2 回目も 202）。署名・iss・aud・形が合わないときは 400（RFC 8935 の err）
// - 記録できないとき・larubot の鍵が読めないときは 503（larubot が間をあけて送り直す）
// - 会社の削除：サイトの行は SQL がその場で消す（独自ドメインは domain_release_queue）。写真・HP の Web の契約・会社ごとの控えは、
//   202 を返したあとで片付ける（lib/hp-account/company-gone.ts。できなかった分は、毎日の /api/cron/laru-companies がやり直す）
import { after, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { larubotConfigFromEnv, larubotKeysFromEnv } from '@/lib/laru-auth/larubot-token';
import {
  SECURITY_EVENT_CONTENT_TYPE,
  createSecurityEventVerifier,
  securityEventErrorCode,
  securityEventRpcArgs,
} from '@/lib/laru-auth/security-event';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { forgetPushCompany, notifyActivity } from '@/lib/laru-auth/activity-push';
import { leaveClients, leaveCompany, personDeleted } from '@/lib/hp-account/company-people';
import { clientLinksOf } from '@/lib/hp-account/plan';
import { cleanUpGoneCompany, goneLine } from '@/lib/hp-account/company-gone';
import { blogRefreshPlan, markBlogStale, warmBlog } from '@/lib/blog-refresh';
import { billCallOver } from '@/lib/hp-account/call-over';
import { SET_OPS, viaResend } from '@/lib/hp-account/set-mail';
import { articleHolder } from '@/lib/hp-account/article-target';
import { pingPages, pingUrls } from '@/lib/search-ping';
import { appOrigin } from '@/lib/public-site-url';
import { stripe } from '@/lib/stripe';
import { forgetContent } from '@/lib/hp-seo-content';

const MAX_BODY_BYTES = 16 * 1024;

function reject(err: string, description: string) {
  return NextResponse.json({ err, description }, { status: 400 });
}

export async function POST(req: Request) {
  const larubot = larubotConfigFromEnv();
  const keys = larubotKeysFromEnv();
  const db = postgrestConfigFromEnv();
  if (!larubot || !keys || !db) return new Response(null, { status: 404 });

  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== SECURITY_EVENT_CONTENT_TYPE) return reject('invalid_request', 'Content-Type は application/secevent+jwt にしてください');
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) return reject('invalid_request', '本文が大きすぎます');
  const token = (await req.text()).trim();
  if (!token || Buffer.byteLength(token) > MAX_BODY_BYTES) return reject('invalid_request', '本文がありません（か、大きすぎます）');

  let event;
  try {
    event = await createSecurityEventVerifier({ issuer: larubot.issuer, audience: larubot.audience, keys })(token);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'set_invalid';
    if (message === 'jwks_unavailable') return new Response(null, { status: 503 });
    return reject(securityEventErrorCode(message), message);
  }

  const service = serviceDb(db);
  const { data, error } = await service.rpc('laruhp_security_event', securityEventRpcArgs(event));
  if (error) {
    console.error('[laru/events] 記録できません', event.kind, error.message);
    return new Response(null, { status: 503 });
  }
  const result = data as { duplicate?: boolean; sites?: unknown[] } | null;
  if (!result?.duplicate) console.info('[laru/events] 受け取りました', event.kind, event.kind === 'activity' ? event.type : event.kind === 'content-changed' ? `${event.service}${event.slug ? ' 1 件' : ' 一覧'}` : event.kind === 'call-overage' ? `${event.start}〜${event.end}` : `sites=${Array.isArray(result?.sites) ? result.sites.length : 0}`);

  // エージェンシーの会社の所属が変わった：前に出た札（クライアントの会社のもの）も、同じ時刻で使えなくする
  const pushDb = service as unknown as SupabaseClient;
  let clients: string[] = [];
  if (event.kind === 'membership-changed') {
    const links = await clientLinksOf(service, event.cid);
    clients = links?.map((l) => l.cid) ?? [];
    let failed = !links;
    for (let i = 0; i < clients.length && !failed; i += 25) {
      const done = await Promise.all(clients.slice(i, i + 25).map((cid) => service.rpc('laruhp_security_event', {
        ...securityEventRpcArgs(event), p_jti: `${event.jti.slice(0, 100)}:client:${cid.slice(0, 90)}`, p_cid: cid,
      })));
      failed = done.some((r) => r.error);
    }
    if (failed) {
      console.error('[laru/events] クライアントの会社に、所属の変更を反映できません', `clients=${clients.length}`);
      return new Response(null, { status: 503 });
    }
  }

  // 会社から外れた（役割が無い）・会社が消えた：その会社の通知を、その人（会社）の端末へ出さない。
  // 2 回目の知らせ（同じ jti）でも外す（1 回目で外せずに 503 を返したとき、送り直しで外れるように）
  const forget = event.kind === 'membership-changed' && event.perm === null ? { cid: [event.cid, ...clients], sub: event.sub }
    : event.kind === 'company-deleted' ? { cid: event.cid } : null;
  if (forget) {
    const r = await forgetPushCompany(pushDb, forget);
    if ('error' in r) {
      console.error('[laru/events] 端末の会社の控えを外せません', event.kind, r.error);
      return new Response(null, { status: 503 });
    }
  }
  const left = event.kind === 'membership-changed' && event.perm === null ? await leaveCompany(pushDb, event.cid, event.sub)
    : event.kind === 'user-deleted' ? await personDeleted(pushDb, event.sub) : null;
  const leftClients = event.kind === 'membership-changed' && event.perm === null && clients.length ? await leaveClients(pushDb, clients, event.sub) : null;
  if ((left && 'error' in left) || (leftClients && 'error' in leftClients)) {
    console.error('[laru/events] 外れた人のサイトの届け先を替えられません', event.kind, left && 'error' in left ? left.error : leftClients && 'error' in leftClients ? leftClients.error : '');
    return new Response(null, { status: 503 });
  }
  // 会社が消えた：写真・Web の契約・会社ごとの控えを片付ける（何度しても同じなので、送り直しでも行う）
  if (event.kind === 'company-deleted') {
    const { cid } = event;
    after(async () => {
      try {
        const r = await cleanUpGoneCompany(pushDb, cid);
        (r.left.length ? console.error : console.info)('[laru/events] 消えた会社の片付け', goneLine(r));
      } catch (e) { console.error('[laru/events] 消えた会社を片付けられません', (e as Error)?.message?.slice(0, 120)); }
    });
  }
  // 会社の記事が変わった：その会社のサイトの記事の控えを捨てる。会社のサイトのブログなら、作り置きを古いものにして、返したあとで作り直す
  if (event.kind === 'content-changed') {
    // お客さまのサイトの記事の ID は、会社の ID と同じ（lib/hp-account/site-laru.ts）。控えが無ければ、何も起きない
    forgetContent(event.cid);
    const plan = blogRefreshPlan(event.cid, event.slug);
    if (plan) {
      try { markBlogStale(plan); } catch (e) { console.error('[laru/events] ブログの作り置きに印を付けられません', (e as Error)?.message?.slice(0, 120)); return new Response(null, { status: 503 }); }
      after(async () => {
        try { const r = await warmBlog(plan); console.info('[laru/events] ブログを作り直しました', r.map((x) => `${x.path}=${x.status ?? '開けない'}`).join(' ')); }
        catch (e) { console.error('[laru/events] ブログを作り直せません', (e as Error)?.message?.slice(0, 120)); }
      });
    }
    // 検索エンジンへも知らせる（lib/search-ping.ts）。会社のサイトのブログは /blog、お客さまの記事は、いま出しているサイトの /articles
    const { cid, slug } = event;
    if (slug && !result?.duplicate) {
      after(async () => {
        try {
          const site = plan ? null : await articleHolder(pushDb, cid);
          if (plan) await pingUrls([`${appOrigin()}/blog/${slug}`]); else if (site) await pingPages(site, [`/articles/${slug}`]);
        } catch (e) { console.warn('[laru/events] 検索エンジンへ知らせられません', (e as Error)?.message?.slice(0, 120)); }
      });
    }
  }
  // 電話のこえた分：請求に足す。できなければ 503（larubot が送り直す）
  if (event.kind === 'call-overage') {
    const r = await billCallOver({ db: pushDb, stripe, mail: viaResend, ops: SET_OPS }, event);
    console.info('[laru/events] 電話のこえた分', `over=${event.over}`, r);
    if (r === 'retry') return new Response(null, { status: 503 });
  }
  // 会社で起きたこと：返したあとで通知を出す（1 回目だけ）
  if (event.kind === 'activity' && !result?.duplicate) {
    after(async () => {
      try {
        const r = await notifyActivity(pushDb, event);
        if ('error' in r) console.error('[laru/events] 通知の送り先を読めません', event.type, r.error);
        else if ('stale' in r) console.info('[laru/events] 古い知らせなので通知しません', event.type);
        else console.info('[laru/events] 通知', event.type, `sent=${r.sent} failed=${r.failed} skipped=${r.skipped}${'unavailable' in r ? ' 鍵なし' : ''}`);
      } catch (e) {
        console.error('[laru/events] 通知できません', event.type, (e as Error)?.message?.slice(0, 120));
      }
    });
  }
  return new Response(null, { status: 202 });
}
