import { LARUHP_ORIGIN, LARUHP_APP_ORIGIN, isLaruHpHost } from './lib/laruhp-host';
import { isAppOrigin, appCorsHeaders, appApiHosts } from '@/lib/app-api';
import { internalLaruHpPath, laruHpSitemapXml, publicPathFromLegacy } from './lib/laruhp-public';
import { guideArticle, guideSitemap, guideSlug } from './lib/laruhp-guide';
import { createServerClient } from '@supabase/ssr';
import {
  sitePasswordCookieName, sitePasswordCookieValid, sitePasswordMatches,
  sitePasswordPageHtml, sitePasswordToken,
} from '@/lib/site-password';
import { NextResponse, type NextRequest } from 'next/server';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { proxyRestGet } from '@/lib/proxy-rest';

const PROTECTED = [
  '/laruHP/dashboard',
  '/laruHP/builder',
  '/laruHP/settings',
  '/laruHP/contacts',
  '/laruHP/crm',
  '/laruHP/booking',
  '/laruHP/newsletter',
  '/laruHP/blog',
  '/laruHP/larubot-logs',
  '/laruHP/agency',
  '/laruHP/onboarding',
  '/laruHP/legacy',
  // /laruHP/admin は PIN 認証のみ（Supabase auth 不要）
];
// 新規ユーザー向けの導線。未ログインならログインではなく「新規登録」へ誘導する
// （LPのCTA「初月無料で始める」→ /laruHP/onboarding は新規顧客が大半のため）
const SIGNUP_FIRST = ['/laruHP/onboarding'];

const MAIN_HOST = (process.env.NEXT_PUBLIC_APP_URL || '')
  .replace(/^https?:\/\//, '')
  .replace(/\/$/, '');

// 開いているサイト：公開中か、ホームページは公開せずに予約のページだけを出しているもの（lib/scheduling/booking-only.ts。LARU アカウントの形だけ）
const openSite = (table = ''): string => accountModeOrInvalid(process.env) === 'larubot'
  ? `${table}or=(published.is.true,settings_json->>bookingOnly.eq.true)`
  : `${table}published=is.true`;

// 独自ドメイン → 公開中サイトの slug
//
// 以前は独自ドメインを一律 /hp/by-domain/<host> へ rewrite していたため、
// /shop も /post/<id> も存在しないパスもトップページが 200 で返っていた。
// ホストから slug を引いて /hp/<slug><path> へ渡すと、
// パス形式・サブドメイン形式と同じルートを通るので、
// 下層ページも 404 も本来の挙動になる。
//
// キャッシュは持たない。
// 5分キャッシュを入れていたときは、割当を A→B に変えても
// 同じインスタンスが旧Aへ案内し続けた（解除直後も同じ）。
// プロセス内Mapは複数インスタンス間で整合しないので、
// 「配信先の決定」には使わない。
// 参照は毎回1回のRESTで、ホストが顧客ドメインのときだけ走る。
async function slugForCustomDomain(host: string): Promise<string | null> {
  // 引けなければ未知のホストとして扱う（読み先は lib/proxy-rest.ts：今の形は Supabase、LARU アカウントの形は新しい DB）
  const d = await proxyRestGet(`sites?custom_domain=eq.${encodeURIComponent(host)}&${openSite()}&select=slug&limit=1`);
  if (Array.isArray(d) && d.length > 0 && typeof d[0]?.slug === 'string') return d[0].slug;
  return null;
}

// 別名ホスト（apex/www のもう一方、旧ドメイン）→ そのサイトの正規URL
//
// sites.custom_domain は「主な公開URL」1つだけ。
// 同じサイトに確認済みのホストがもう1つある場合（apex と www の両方、
// 独自ドメインを変えたあとの旧ホストなど）、そのホストは配信先ではなく
// 主な公開URLへの転送元として扱う。
//
// 転送先は必ず「そのホストが属するサイト自身」の正規URLから作る。
// site_domains.redirects_to（外部の転送設定を観測した記録）は使わない。
// 観測値を配信の宛先にすると、別サイトのホストや自分自身を指し得るため。
//
// キャッシュは持たない（slugForCustomDomain と同じ理由）。
async function aliasTargetForHost(host: string): Promise<string | null> {
  try {
    const d = await proxyRestGet(
      `site_domains`
      + `?host=eq.${encodeURIComponent(host)}`
      + `&status=in.(connected,legacy,alias)`
      + `&select=site_id,sites!inner(slug,custom_domain,published)`
      + `&${openSite('sites.')}&limit=1`,
    );
    if (!Array.isArray(d) || d.length === 0) return null;
    const site = d[0]?.sites as { slug?: unknown; custom_domain?: unknown } | undefined;
    if (!site) return null;

    const primary = typeof site.custom_domain === 'string' ? site.custom_domain.toLowerCase() : null;
    // 主な公開URLが自分自身 → 転送すると輪になる。転送しない。
    if (primary && primary === host.toLowerCase()) return null;
    if (primary) return `https://${primary}`;

    // 主な公開URLがまだ独自ドメインでないサイト（旧ホストだけ残っている等）は
    // 標準URLへ返す。MAIN_HOST が無ければ転送先を作れないので転送しない。
    if (!MAIN_HOST || typeof site.slug !== 'string' || !site.slug) return null;
    return `https://${MAIN_HOST}/hp/${site.slug}`;
  } catch { /* 引けなければ未知のホストとして扱う */ }
  return null;
}

// 代理店の管理画面ドメイン判定（service roleで参照）
//
// ここもキャッシュを持たない。代理店ドメインの解除が最大5分反映されず、
// 解除済みのホストから管理画面へ入れる時間ができるため。
async function isAgencyAdminDomain(host: string): Promise<boolean> {
  // 引けなければ管理ドメインとして扱わない。LARU アカウントの形は会社の代理店の設定（laruhp_company_brand。90 の 16）
  const d = await proxyRestGet(accountModeOrInvalid(process.env) === 'larubot'
    ? `laruhp_company_brand?admin_domain=eq.${encodeURIComponent(host)}&select=cid&limit=1`
    : `profiles?agency_admin_domain=eq.${encodeURIComponent(host)}&select=id&limit=1`);
  return Array.isArray(d) && d.length > 0;
}

// 閲覧パスワードが設定されたサイトを、**本文を配る前に**止める。
//
// これまでの作りは、ページを丸ごと配信してから、JSで白い覆いを被せるだけ
// だった。パスワードは公開HTMLに平文で入り、本文もそこに全部あった。
// 編集画面は「アクセス時にパスワードの入力が必要になります」と書いている。
// その約束を守るには、配る前に止めるしかない。
//
// ここ（配信の手前）で止める理由:
//   ページ側で出し分けると、ISR（revalidate=3600）のキャッシュに
//   **最初の1回の結果が載って全員に配られる。** 入口の画面が焼き付くか、
//   もっと悪ければ本文が焼き付いて誰でも見られる。
//
// 代わりに、パスワードのあるサイトだけを毎回1回のRESTで引く。
// キャッシュは持たない。持つと「パスワードを設定した直後に開いていられる
// 時間」ができる。このファイルの他の照会も同じ理由でキャッシュを持たない。
async function sitePasswordFor(slug: string): Promise<{ password: string; name: string } | null> {
  // 引けないとき（null）は止めない。引けないことを理由に、
  // パスワードを設定していないお店のサイトまで閉じてしまうほうが害が大きい。
  const d = await proxyRestGet(
    `sites?slug=eq.${encodeURIComponent(slug)}&published=is.true`
    + `&select=name,settings_json->>sitePassword&limit=1`,
  );
  const row = Array.isArray(d) ? d[0] : null;
  const password = row?.sitePassword;
  if (typeof password !== 'string' || !password) return null;
  return { password, name: typeof row?.name === 'string' ? row.name : 'このサイト' };
}

/** 入口で止めるべきなら Response を返す。通してよければ null。 */
async function sitePasswordGate(request: NextRequest, slug: string): Promise<NextResponse | null> {
  const site = await sitePasswordFor(slug);
  if (!site) return null;

  const cookieName = sitePasswordCookieName(slug);
  const noStore = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, private' };

  if (request.method === 'POST') {
    let attempt = '';
    try { attempt = String((await request.formData()).get('password') ?? ''); } catch { attempt = ''; }
    if (attempt && sitePasswordMatches(site.password, attempt)) {
      // 合鍵を渡して、同じURLをもう一度開かせる（再読み込みで再送信にならない）
      const back = NextResponse.redirect(request.nextUrl, 303);
      back.cookies.set(cookieName, sitePasswordToken(slug, site.password), {
        httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 60 * 60 * 12,
      });
      return back;
    }
    return new NextResponse(sitePasswordPageHtml(site.name, { failed: true }), { status: 401, headers: noStore });
  }

  if (sitePasswordCookieValid(slug, site.password, request.cookies.get(cookieName)?.value)) return null;
  return new NextResponse(sitePasswordPageHtml(site.name), { status: 401, headers: noStore });
}

export async function proxy(request: NextRequest) {
  const hostname = (request.headers.get('host') || '').split(':')[0];
  const pathname = request.nextUrl.pathname;

  /* ストアアプリの同梱画面からの API 呼び出し（lib/app-api.ts）。許可したアプリのオリジンにだけ CORS を返す。
     cookie は使わせない（Allow-Credentials を付けない）。トークンは Authorization: Bearer で届く。
     この分岐は、管理アプリの本来のホスト（NEXT_PUBLIC_APP_URL。手元の検証では LARUHP_APP_API_HOSTS も）だけで使う。案内サイト（laruhp.com）の /api 404・顧客ドメインの扱いは、
     下の通常の処理のまま（2026-11-08：早く返すことで、ホストの振り分けを飛ばしていたため狭めた）。
     CORS は「ブラウザに応答を読ませてよいか」だけで、認証の代わりにはしない（各 API が Bearer を GoTrue で確かめる）。 */
  const origin = request.headers.get('origin');
  const onAppHost = appApiHosts().includes((request.headers.get('host') || '').toLowerCase());
  if (onAppHost && pathname.startsWith('/api/') && isAppOrigin(origin)) {
    if (request.method === 'OPTIONS') return new NextResponse(null, { status: 204, headers: appCorsHeaders(origin) });
    const res = NextResponse.next({ request });
    for (const [k, v] of Object.entries(appCorsHeaders(origin))) res.headers.set(k, v);
    return res;
  }

  // 旧案内URLは本文を返さず正規ドメインへ恒久転送する。
  // /laruHP/studio・認証・顧客ドメインには適用しない。
  const legacyPublicPath = publicPathFromLegacy(pathname);
  const isCompanyHost = ['laruvisona.jp', 'www.laruvisona.jp'].includes(hostname.toLowerCase());
  const companyPublicPath = pathname === '/plans' ? '/plans' : legacyPublicPath;
  /*
    料金ページの「始める」は、決済をアプリ側（laruvisona.jp）で始めるために
    /laruHP/plans?checkout=… へ渡す（app/laruHP/plans/page.tsx の checkoutOnAppOrigin）。
    ここで laruhp.com へ送り返すと、laruhp.com 側が同じ受け渡しをもう一度して、
    **決済画面へ一度もたどり着けなかった**（2026-09-28 本番で確認）。
    決済の受け渡し（?checkout=）が付いた料金ページだけは送り返さない。
  */
  const isCheckoutHandoff = pathname === '/laruHP/plans' && request.nextUrl.searchParams.has('checkout');
  if (isCompanyHost && companyPublicPath && !isCheckoutHandoff && ['GET', 'HEAD'].includes(request.method)) {
    const to = new URL(LARUHP_ORIGIN);
    to.pathname = companyPublicPath;
    to.search = request.nextUrl.search;
    return NextResponse.redirect(to, 308);
  }

  // サービス自身の案内ホスト。顧客ドメインの解決や認証DBには渡さない。
  if (isLaruHpHost(hostname)) {
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new NextResponse(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (hostname.toLowerCase() === 'www.laruhp.com' || pathname === '/laruHP' || pathname === '/laruHP/') {
      const to = new URL(LARUHP_ORIGIN);
      to.pathname = pathname === '/laruHP' || pathname === '/laruHP/' ? '/' : pathname;
      to.search = request.nextUrl.search;
      return NextResponse.redirect(to, 308);
    }
    if (pathname === '/robots.txt') {
      return new NextResponse('User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: https://laruhp.com/sitemap.xml\n', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    if (pathname === '/sitemap.xml') {
      return new NextResponse(laruHpSitemapXml(undefined, await guideSitemap()), {
        headers: { 'Content-Type': 'application/xml; charset=utf-8' },
      });
    }
    // LARU の紹介リンク（laruhp.com/r/<文字>）：来たことを覚える cookie は、登録とお申し込みをする laruvisona.jp に置くので、そちらを通ってから案内のページへ（app/laruHP/r/[code]）
    const partner = /^\/r\/([A-Za-z0-9][A-Za-z0-9-]{2,29})\/?$/.exec(pathname);
    if (partner) {
      const to = new URL(LARUHP_APP_ORIGIN), where = request.nextUrl.searchParams.get('to');
      to.pathname = `/laruHP/r/${partner[1].toLowerCase()}`;
      if (where) to.searchParams.set('to', where.slice(0, 20));
      return NextResponse.redirect(to, { status: 302, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    }
    const publicRoute = internalLaruHpPath(pathname);
    if (publicRoute) {
      const to = request.nextUrl.clone();
      to.pathname = publicRoute;
      const response = NextResponse.rewrite(to);
      // 案内サイトの公開ページは、誰が見ても同じ内容で、個人のデータを含まない。
      // /laruHP 配下は force-dynamic のため、既定では private, no-store が付き、
      // CDNに一切乗らない。検索から人が来るページほど、その差が効く。
      // ここだけ、CDNには5分置いてよい・裏で更新してよい、と伝える。
      // 端末側には残さない（s-maxage はCDN向け、max-age=0 は利用者のブラウザ向け）。
      response.headers.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
      return response;
    }
    // 作成ガイドのうち、LARU SEO が書いた記事（lib/laruhp-guide.ts）。番号（200・301・404・410・503）を正しく返すために、ここで確かめてから渡す
    const seoGuide = guideSlug(pathname);
    if (seoGuide) {
      const found = await guideArticle(seoGuide);
      if (found?.kind === 'moved') {
        const to = new URL(`/articles/${found.slug}`, LARUHP_ORIGIN);
        to.search = request.nextUrl.search;
        return NextResponse.redirect(to, { status: 301, headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300' } });
      }
      const to = request.nextUrl.clone();
      if (found?.kind === 'ok') {
        to.pathname = `/laruHP/guide/article/${seoGuide}`;
        const response = NextResponse.rewrite(to);
        response.headers.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
        return response;
      }
      if (!found || found.kind === 'gone') {
        to.pathname = '/laruHP/guide/nowhere';
        to.search = found ? '?why=gone' : '?why=busy';
        return NextResponse.rewrite(to, found ? { status: 410, headers: { 'Cache-Control': 'public, max-age=0, s-maxage=60' } } : { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' } });
      }
    }
    // 公開画像・映像・JS/CSSだけを同じoriginで配る。制作・認証は既存originへ。
    const staticFile = /^\/(?:lp|studio|salon|company|brand|images|partner)\/.*\.(?:avif|webp|png|jpe?g|svg|mp4|webm|woff2?)$/i.test(pathname);
    // 検索エンジンの所有権確認ファイル。これを通さないと laruhp.com を
    // Search Console に登録できず、案内サイト側の検索状況を一切測れない。
    // （laruvisona.jp では配信できているが、この分岐に無いため laruhp.com では 404 になっていた）
    const siteVerification = /^\/google[0-9a-f]{16}\.html$/i.test(pathname);
    if (pathname.startsWith('/_next/') || staticFile || siteVerification ||
        ['/favicon.ico', '/laruhp-icon-192.png', '/laruhp-icon-512.png', '/apple-touch-icon.png', '/laruhp-manifest.json', '/indexnow-key.txt', '/laruHP/opengraph-image', '/api/domain-probe'].includes(pathname)) {
      return NextResponse.next();
    }
    if (pathname.startsWith('/laruHP/')) {
      const to = new URL(LARUHP_APP_ORIGIN);
      to.pathname = pathname;
      to.search = request.nextUrl.search;
      return NextResponse.redirect(to, 307);
    }
    // 無い住所：人が開いたときは、行き先の分かる「見つかりませんでした」のページを出す（app/laruHP/guide/nowhere。番号は 404）。
    // API とファイルをさがしに来たものには、今までどおり空の 404 だけを返す
    if (!/^\/api(?:\/|$)/.test(pathname) && !/\.[a-z0-9]{1,8}$/i.test(pathname)) {
      const to = request.nextUrl.clone();
      to.pathname = '/laruHP/guide/nowhere';
      to.search = '';
      return NextResponse.rewrite(to, { status: 404 });
    }
    return new NextResponse(null, { status: 404 });
  }

  /*
    標準URL（laruvisona.jp/hp/<slug>）からの直アクセス。

    サブドメインや独自ドメインは下で書き換えるときに見るが、この道は
    書き換えを通らないので、ここで見る。**どの入口も漏らさない。**
    下のパス（/post/x、/shop、sitemap.xml など）も全部止める。
    入口を1つでも開けておくと、そこから本文が読める。
  */
  const directSite = /^\/hp\/([^/]+)(?:\/|$)/.exec(pathname);
  if (directSite && !pathname.startsWith('/hp/post/')) {
    const gated = await sitePasswordGate(request, decodeURIComponent(directSite[1]));
    if (gated) return gated;
  }

  const isSystemHost =
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.vercel.app') ||
    hostname.endsWith('.onrender.com') ||
    hostname.endsWith('.local') ||
    (MAIN_HOST && (hostname === MAIN_HOST || hostname === `www.${MAIN_HOST}`));

  // Custom domain routing: rewrite non-system hostnames（主ドメインは即スキップ＝DB照会なし）
  //
  // /hp と /laruHP を「素通し」にしていたため、顧客のドメインから
  // /hp/<別サイトのslug>/post/<id> を開くと、そのホスト上に
  // 別サイトの記事・商品が 200 で表示できた。
  // 顧客ホストでは内部パスも例外にせず、必ずそのホストのサイト配下へ写す
  // （結果として存在しないパスになり 404 になる）。
  //
  // 例外は次の3つだけ:
  //   /_next, /api … 基盤。POSTを巻き込まないためにも書き換えない
  //   /hp/post/<id> … 公開済みHTMLの中に残っている旧い記事リンク。
  //                   このルートは本文を描画せず、その記事が属するサイトの
  //                   正規URLへ308で転送するだけなので、
  //                   別サイトの本文がこのホストに出ることはない。
  const isLegacyPostLink = /^\/hp\/post\/[^/]+\/?$/.test(pathname);
  // はじめの写真（制作スタジオが置く見本の写真）は、こちらの置き場所のファイル。独自ドメインのサイトでも、そのまま返す
  //（前は、独自ドメインで開くと、見本の写真だけが出なかった。2026-12-28）
  const isStarterPhoto = /^\/(?:studio|salon|company\/concepts)\/[\w./-]+\.(?:avif|webp|png|jpe?g)$/i.test(pathname);
  // 検索エンジンへの知らせ（IndexNow）の鍵。知らせたサイトの住所に置いてあることが決まり（公開している値。lib/search-ping.ts）
  if (pathname === '/indexnow-key.txt') return NextResponse.next();
  if (
    !isSystemHost &&
    !pathname.startsWith('/_next') &&
    !pathname.startsWith('/api') &&
    !isLegacyPostLink &&
    !isStarterPhoto
  ) {
    // /favicon.ico（リンクの無いところから、ブラウザや道具が決まって読みに来る）は、そのサイトのアイコンを返す（会社のアイコンを出さない）
    const sitePath = pathname === '/' ? '' : pathname === '/favicon.ico' ? '/site-icon.png' : pathname;
    // サブドメイン: <slug>.MAIN_HOST → /hp/<slug>（robots.txt/sitemap.xml等のサブパスもそのまま透過）
    // ワイルドカードDNS（*.MAIN_HOST → Render）を設定して初めて到達するホスト名なのでDB照会不要
    const sub = MAIN_HOST && hostname.endsWith(`.${MAIN_HOST}`)
      ? hostname.slice(0, -(MAIN_HOST.length + 1))
      : null;
    if (sub && !sub.includes('.')) {
      const gated = await sitePasswordGate(request, sub);
      if (gated) return gated;
      const url = request.nextUrl.clone();
      url.pathname = `/hp/${sub}${sitePath}`;
      return NextResponse.rewrite(url);
    }

    // 管理画面の独自ドメインなら、ルートをダッシュボードへ（/laruHP・/api は下で通常処理）
    if (await isAgencyAdminDomain(hostname)) {
      if (pathname === '/') {
        const url = request.nextUrl.clone();
        url.pathname = '/laruHP/dashboard';
        return NextResponse.rewrite(url);
      }
    } else {
      // 独自ドメイン。ホストから公開中サイトの slug を引き、
      // サブドメイン形式と同じルート（/hp/<slug><path>）へ渡す。
      // 未知のホストは 404（トップページを 200 で返さない）。
      const slug = await slugForCustomDomain(hostname);
      if (!slug) {
        // 主な公開URLではないが、このサイトの確認済みホスト（apex/wwwの
        // もう一方、旧ドメイン）なら、パスとクエリを保ったまま正規URLへ転送する。
        const target = await aliasTargetForHost(hostname);
        if (target) {
          const to = new URL(target);
          const base = to.pathname.replace(/\/$/, '');       // /hp/<slug> か ''
          const rest = pathname === '/' ? '' : pathname;
          to.pathname = `${base}${rest}` || '/';
          to.search = request.nextUrl.search;                // クエリはそのまま
          // 念のための輪の防止（同じホスト・同じパスへは転送しない）
          if (!(to.hostname.toLowerCase() === hostname.toLowerCase() && to.pathname === pathname)) {
            return NextResponse.redirect(to, 308);
          }
        }
        return new NextResponse(null, { status: 404 });
      }
      const gated = await sitePasswordGate(request, slug);
      if (gated) return gated;
      const url = request.nextUrl.clone();
      url.pathname = `/hp/${slug}${sitePath}`;
      return NextResponse.rewrite(url);
    }
  }

  /* LARU アカウントの形（LARUHP_ACCOUNTS=larubot）：管理画面の入口は、HP のセッションの cookie（HttpOnly）があるかだけを見る。
     中身（期限・取り消し・会社）は、画面が呼ぶサーバーの API が確かめる（lib/hp-account/web-login.ts）。Supabase には問い合わせない。
     設定が誤っているとき（invalid）は、Supabase へ黙って戻さず、cookie が無い人と同じにログインの画面へ */
  const mode = accountModeOrInvalid();
  if (mode !== 'supabase') {
    const isProtected = PROTECTED.some(p => pathname.startsWith(p));
    const hasSession = request.cookies.has('__Host-laru_s') || request.cookies.has('laru_s');
    if (isProtected && (mode === 'invalid' || !hasSession)) {
      const redirectUrl = new URL('/laruHP/auth/login', request.url);
      redirectUrl.searchParams.set('redirectTo', pathname);
      return NextResponse.redirect(redirectUrl);
    }
    return NextResponse.next({ request });
  }

  // Auth session handling for laruHP routes
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll(); },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();

  // Redirect unauthenticated users away from protected pages
  const isProtected = PROTECTED.some(p => pathname.startsWith(p));
  if (isProtected && !user) {
    const isSignupFirst = SIGNUP_FIRST.some(p => pathname.startsWith(p));
    const dest = isSignupFirst ? '/laruHP/auth/signup' : '/laruHP/auth/login';
    const redirectUrl = new URL(dest, request.url);
    redirectUrl.searchParams.set('redirectTo', pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // Auth pages are always accessible so users can switch accounts
  // The login page itself handles already-logged-in state

  return supabaseResponse;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
