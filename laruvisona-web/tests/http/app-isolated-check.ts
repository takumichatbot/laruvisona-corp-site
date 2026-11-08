/* eslint-disable @typescript-eslint/no-explicit-any -- 隔離環境の応答をそのまま確かめる検査用（本体のコードではない） */
/**
 * ストアアプリ化の検証（2026-11-08）：隔離した小さな Supabase（GoTrue + PostgreSQL + PostgREST + ローカルの保存先）に
 * 向けた実サーバー（:3320）で、保存・公開の食い違い、通知の宛先、写真、認証（Bearer）、パスワードの設定を確かめる。
 * 本番・Supabase 本番・外部の通知／メール／決済／AI には一切つながない（接続先は 127.0.0.1 だけ）。
 *
 *   SB_ANON_KEY=… SB_SERVICE_KEY=… node --import ./tests/_resolve-ts.mjs tests/http/app-isolated-check.ts
 */
import sharp from 'sharp';

const API = process.env.API_BASE || 'http://127.0.0.1:3320';
const GW = process.env.GATEWAY || 'http://127.0.0.1:54321';
const ANON = process.env.SB_ANON_KEY!, SERVICE = process.env.SB_SERVICE_KEY!;
const MAIL_DIR = process.env.MAIL_DIR || '';
for (const u of [API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
process.env.NEXT_PUBLIC_SUPABASE_URL = GW;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;

const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa';
let pass = 0, fail = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) pass++; else fail++;
  const line = `${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`;
  results.push(line); console.log(line);
}

async function login(email: string, password: string) {
  const r = await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const b = await r.json();
  return { status: r.status, access: b.access_token as string, refresh: b.refresh_token as string, user: b.user?.id as string };
}
async function api(token: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${token}`);
  const r = await fetch(`${API}${path}`, { ...init, headers });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
}
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${GW}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  return r.json();
}
const putJson = (body: unknown): RequestInit => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const postJson = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function withText(blocks: any, text: string) {
  const b = structuredClone(blocks); b.pages[0].blocks[1].data.text = text; return b;
}

(async () => {
  /* ── 認証（Bearer）・アカウントの境界 ── */
  const a1 = await login('user-a@local.test', 'Local-Pass-a-2026');
  const a2 = await login('user-a@local.test', 'Local-Pass-a-2026');      // 同じ人の別の端末
  const b = await login('user-b@local.test', 'Local-Pass-b-2026');
  check('ログイン（GoTrue の password grant）：A の 2 端末・B', a1.status === 200 && a2.status === 200 && b.status === 200 && a1.refresh !== a2.refresh);
  const list = await api(a1.access, '/api/sites');
  const ids = (list.body.sites || []).map((x: { id: string }) => x.id);
  check('Bearer で既存のサイト一覧 API が A として動く（A のサイトだけ）', list.status === 200 && ids.includes(SITE_A) && !ids.includes('22222222-2222-4222-8222-bbbbbbbbbbbb'), ids);
  check('B のトークンで A のサイトは 404（RLS と user_id の両方）', (await api(b.access, `/api/sites/${SITE_A}`)).status === 404);
  const bContacts = await api(b.access, `/api/contacts?siteId=${SITE_A}`);
  check('B のトークンで A のサイトの受付一覧は空（他社の受付を出さない）', bContacts.status === 200 && bContacts.body.contacts?.length === 0, bContacts);
  check('トークンなし・壊れたトークンは 401', (await fetch(`${API}/api/sites`)).status === 401 && (await api('aaa.bbb.ccc', '/api/sites')).status === 401);

  /* ── 保存の食い違い（同じ版を開いた A1／A2） ── */
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json }) });
  const g1 = await api(a1.access, `/api/sites/${SITE_A}`), g2 = await api(a2.access, `/api/sites/${SITE_A}`);
  const v0 = g1.body.content_version;
  check('GET が中身の版を返す（2 端末で同じ）', typeof v0 === 'string' && v0 === g2.body.content_version, [v0, g2.body.content_version]);
  const s1 = await api(a1.access, `/api/sites/${SITE_A}`, putJson({ blocks_json: withText(g1.body.site.blocks_json, 'A1の文章'), expected_version: v0 }));
  check('A1 の保存（読んだ版のまま）は通り、新しい版を返す', s1.status === 200 && s1.body.content_version && s1.body.content_version !== v0, s1.status);
  const s2 = await api(a2.access, `/api/sites/${SITE_A}`, putJson({ blocks_json: withText(g2.body.site.blocks_json, 'A2の文章'), expected_version: v0 }));
  const afterConflict = (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json.pages[0].blocks[1].data.text;
  check('A2 の保存（古い版）は 409 で書かれない・A1 の内容が残る', s2.status === 409 && s2.body.code === 'version_conflict' && afterConflict === 'A1の文章', { status: s2.status, afterConflict });
  const s2again = await api(a2.access, `/api/sites/${SITE_A}`, putJson({ blocks_json: withText(g2.body.site.blocks_json, 'A2の文章'), expected_version: v0 }));
  check('A2 がもう一度送っても 409（自動で上書きしない）', s2again.status === 409);
  const lost = await api(a1.access, `/api/sites/${SITE_A}`, putJson({ blocks_json: withText(g1.body.site.blocks_json, 'A1の文章'), expected_version: v0 }));
  // 2026-11-08（2 回目）：版が違えば、送り直しでも 409（request_already_applied を添える）。保存済みかどうかは画面が最新と比べて決める（tests/http/app-v2-check.ts）
  const afterLost = (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json.pages[0].blocks[1].data.text;
  check('応答を受け取れずに A1 が同じ内容を送り直した：重ねて書かず、409＋request_already_applied', lost.status === 409 && lost.body.request_already_applied === true && afterLost === 'A1の文章', lost);
  const legacy = await api(a1.access, `/api/sites/${SITE_A}`, putJson({ blocks_json: withText(g1.body.site.blocks_json, 'A1の文章') }));
  check('以前の画面（版を送らない）の保存は従来どおり通る（互換）', legacy.status === 200);
  // 中身に関わらない更新（共有プレビューの鍵・連携の控え）では食い違いにしない
  const vNow = (await api(a1.access, `/api/sites/${SITE_A}`)).body.content_version;
  await api(a1.access, `/api/sites/${SITE_A}/preview-token`, { method: 'POST' });
  check('共有プレビューの鍵を発行しても版は変わらない', (await api(a1.access, `/api/sites/${SITE_A}`)).body.content_version === vNow);

  /* ── 保存と公開のつなぎ目（A2 が確かめていない版を、A2 の公開で出さない） ── */
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ published: false, published_html: null }) });   // 前回の結果を消してから
  const p1 = await api(a2.access, `/api/sites/${SITE_A}`);                       // A2 が確認した版
  const pv = p1.body.content_version;
  const s3 = await api(a1.access, `/api/sites/${SITE_A}`, putJson({ blocks_json: withText(p1.body.site.blocks_json, 'A1があとで直した文章'), expected_version: pv }));
  const pub409 = await api(a2.access, `/api/sites/${SITE_A}/publish`, postJson({ expected_version: pv }));
  const html1 = (await rest(`sites?id=eq.${SITE_A}&select=published,published_html`))[0];
  check('A2 の公開（確認した版が古い）は 409・A1 があとで直した内容は公開されない', pub409.status === 409 && pub409.body.error === 'version_conflict' && !String(html1.published_html || '').includes('A1があとで直した文章'), { status: pub409.status, published: html1.published });
  const pubOk = await api(a1.access, `/api/sites/${SITE_A}/publish`, postJson({ expected_version: s3.body.content_version }));
  const html2 = (await rest(`sites?id=eq.${SITE_A}&select=published_html`))[0].published_html as string;
  check('確認した版での公開は通り、その版の内容が出る（隔離先の公開）', pubOk.status === 200 && html2.includes('A1があとで直した文章') && pubOk.body.content_version === s3.body.content_version, pubOk.status);
  check('公開しても版は変わらない（続けて保存できる）', (await api(a1.access, `/api/sites/${SITE_A}`)).body.content_version === s3.body.content_version);
  check('版を送らない公開（以前の画面）は従来どおり通る', (await api(a1.access, `/api/sites/${SITE_A}/publish`, { method: 'POST' })).status === 200);

  /* ── 写真：向き・保存先の利用者・形式・上限 ── */
  // 400x200 の横長の画素に「90° 回して表示（Orientation 6）」を付けた写真＝見た目は縦長 200x400
  const jpeg = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#c00' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const before = await sharp(jpeg).resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  const bm = await sharp(before).metadata();
  check('再現（修正前の処理）：向きを反映せずに WebP にすると横長のまま（400x200）', bm.width === 400 && bm.height === 200, [bm.width, bm.height]);
  const form = new FormData(); form.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'photo.jpg');
  const up = await api(a1.access, '/api/images/upload', { method: 'POST', body: form });
  const key = String(up.body.url || '').split('/site-images/')[1] || '';
  const stored = key ? await (await fetch(`${GW}/storage/v1/object/public/site-images/${key}`)).arrayBuffer() : new ArrayBuffer(0);
  const sm = stored.byteLength ? await sharp(Buffer.from(stored)).metadata() : { width: 0, height: 0 };
  check('修正後：アップロード後の写真は縦長（200x400）', up.status === 200 && sm.width === 200 && sm.height === 400, { status: up.status, size: [sm.width, sm.height] });
  check('保存先は A の利用者の場所（{userId}/…）', key.startsWith(`${a1.user}/`), key);
  const heic = new FormData(); heic.append('file', new Blob([Buffer.from('....ftypheic')], { type: 'image/heic' }), 'photo.heic');
  check('HEIC はサーバーでは受け付けない（アプリ側で JPEG にして送る）', (await api(a1.access, '/api/images/upload', { method: 'POST', body: heic })).status === 400);
  const big = new FormData(); big.append('file', new Blob([Buffer.concat([jpeg, Buffer.alloc(10 * 1024 * 1024)])], { type: 'image/jpeg' }), 'big.jpg');
  const bigRes = await api(a1.access, '/api/images/upload', { method: 'POST', body: big });
  check('10MB（10×1024×1024 バイト）を超える写真は断る（413 または 400）', bigRes.status === 413 || bigRes.status === 400, bigRes.status);
  check('ログインしていない写真の送信は 401', (await fetch(`${API}/api/images/upload`, { method: 'POST', body: form })).status === 401);

  /* ── 通知の宛先（偽の送信器。実際の通知サービスへは送らない） ── */
  const { sendUserPush } = await import('../../lib/push-notification');
  const { createServiceClient } = await import('../../lib/supabase/server');
  const db = createServiceClient();
  const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: 'BPa'.padEnd(87, 'x'), auth: 'auth-secret-xx' } });
  const E = 'https://push.example.test/device-shared', E2 = 'https://push.example.test/device-a-other';
  await rest('hp_push_subscriptions?id=not.is.null', { method: 'DELETE' });
  // 修正前の状態（以前のコードは user_id と endpoint の組で保存するだけ）を、そのまま作って再現する
  await rest('hp_push_subscriptions', { method: 'POST', body: JSON.stringify([
    { user_id: a1.user, endpoint: E, subscription: sub(E) }, { user_id: b.user, endpoint: E, subscription: sub(E) }, { user_id: a1.user, endpoint: E2, subscription: sub(E2) }]) });
  let delivered: string[] = [];
  const fake = async (s: unknown) => { delivered.push((s as { endpoint: string }).endpoint); };
  await sendUserPush(a1.user, { title: 'Aの工務店にお問い合わせ', body: 'x', url: `/laruHP/contacts?site=${SITE_A}`, tag: 't' }, db, fake);
  check('再現（修正前の登録状態）：A 宛ての通知が、B が使っている端末（共有の宛先）にも送られる', delivered.includes(E), delivered);
  // 修正後：B が同じ端末で通知を有効にする（POST /api/pwa）→ A の同じ宛先の登録は外れ、A の別の端末は残る
  await rest('hp_push_subscriptions?id=not.is.null', { method: 'DELETE' });
  const regA = await api(a1.access, '/api/pwa', postJson({ subscription: sub(E) }));
  const regA2 = await api(a1.access, '/api/pwa', postJson({ subscription: sub(E2) }));
  const regB = await api(b.access, '/api/pwa', postJson({ subscription: sub(E) }));
  delivered = [];
  await sendUserPush(a1.user, { title: 'Aの工務店にお問い合わせ', body: 'x', url: `/laruHP/contacts?site=${SITE_A}`, tag: 't' }, db, fake);
  check('修正後：B が同じ端末で登録すると、A 宛ては B の端末へ送らず、A の別の端末へは送る', regA.status === 200 && regA2.status === 200 && regB.status === 200 && !delivered.includes(E) && delivered.includes(E2), delivered);
  delivered = [];
  await sendUserPush(b.user, { title: 'B', body: 'x', url: '/laruHP/contacts', tag: 't' }, db, fake);
  check('B 宛ては B の端末へ届く', delivered.length === 1 && delivered[0] === E, delivered);
  const ownedA = await api(a1.access, '/api/pwa', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: E }) });
  const ownedB = await api(b.access, '/api/pwa', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: E }) });
  check('ログイン直後の確認：この端末の宛先は B のもの（A なら外す判断ができる）', ownedA.body.owned === false && ownedB.body.owned === true, [ownedA.body, ownedB.body]);
  const del = await api(b.access, '/api/pwa', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: E }) });
  delivered = [];
  await sendUserPush(b.user, { title: 'B', body: 'x', url: '/', tag: 't' }, db, fake);
  check('ログアウト（DELETE）後は B 宛ても送らない', del.status === 200 && delivered.length === 0, delivered);
  // 送れなかった宛先（通知サービスが 410）は無効にする
  await api(a1.access, '/api/pwa', postJson({ subscription: sub(E) }));
  const gone = async (s: unknown) => { if ((s as { endpoint: string }).endpoint === E) throw Object.assign(new Error('gone'), { statusCode: 410 }); };
  const r410 = await sendUserPush(a1.user, { title: 'A', body: 'x', url: '/', tag: 't' }, db, gone);
  const rowE = (await rest(`hp_push_subscriptions?user_id=eq.${a1.user}&endpoint=eq.${encodeURIComponent(E)}&select=disabled_at`))[0];
  check('端末側で購読を外した宛先（410）は、次に送ったときに無効になる', r410.failed === 1 && !!rowE?.disabled_at, { r410, rowE });

  /* ── セッション：更新・ログアウト・期限切れ ── */
  const refreshed = await (await fetch(`${GW}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: a2.refresh }) })).json();
  check('セッション更新（refresh_token）で新しいトークンが使える', !!refreshed.access_token && (await api(refreshed.access_token, '/api/sites')).status === 200);
  await fetch(`${GW}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${refreshed.access_token}` } });
  const reuse = await fetch(`${GW}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refreshed.refresh_token }) });
  check('ログアウト後はそのセッションを更新できない', reuse.status >= 400, reuse.status);
  const afterLogout = await api(refreshed.access_token, '/api/sites');
  results.push(`INFO ログアウト直後のアクセストークン：${afterLogout.status}（JWT は期限まで有効と扱われ得る。GoTrue の session 失効の扱いは下の結果を参照）`);
  console.log(results[results.length - 1]);

  /* ── Google で作ったアカウントにパスワードを付ける（実際の GoTrue・メールはローカルの受け口へ） ── */
  if (MAIL_DIR) {
    const g0 = await login('user-g@local.test', 'anything');
    check('Google で作ったアカウント（パスワードなし）は、そのままではパスワードでログインできない', g0.status === 400, g0.status);
    // アプリの「パスワード再設定」API（実物）。隔離環境では Resend の鍵が無いのでメールは送らない（リンクの発行までを通る）
    const req = await fetch(`${API}/api/auth/request-password-reset`, postJson({ email: 'user-g@local.test' }));
    check('アプリの「パスワード再設定」API は Google で作ったアカウントにも同じ応答（200・メールは隔離環境では送らない）', req.status === 200);
    // 同じリンクを、API と同じ手順（管理 API の generateLink → hashed_token → アプリの /api/auth/callback）で作って通す
    const gen = await (await fetch(`${GW}/auth/v1/admin/generate_link`, { method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'recovery', email: 'user-g@local.test', redirect_to: `${API}/api/auth/callback` }) })).json();
    const hashed = gen.hashed_token || gen.properties?.hashed_token;
    const cb = await fetch(`${API}/api/auth/callback?token_hash=${encodeURIComponent(hashed)}&type=recovery&next=${encodeURIComponent('/laruHP/auth/update-password')}`, { redirect: 'manual' });
    const setCookie = cb.headers.getSetCookie().join('; ');
    const sessionCookie = (setCookie.match(/sb-127-auth-token=base64-([^;]+)/) || [])[1];
    const session = sessionCookie ? JSON.parse(Buffer.from(decodeURIComponent(sessionCookie), 'base64').toString()) : null;
    check('アプリの /api/auth/callback が再設定のリンクを受け、パスワード設定画面へログイン状態で送る', /\/laruHP\/auth\/update-password/.test(cb.headers.get('location') || '') && !!session?.access_token, { status: cb.status, location: cb.headers.get('location'), cookie: !!sessionCookie });
    if (session?.access_token) {
      // 実行ごとに違うパスワード（2 回目以降の実行で「前と同じパスワード」の 422 にならないように）
      const gPass = `Local-Pass-g-${Date.now()}`;
      const set = await fetch(`${GW}/auth/v1/user`, { method: 'PUT', headers: { apikey: ANON, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: gPass }) });
      const g1 = await login('user-g@local.test', gPass);
      const ids = await (await fetch(`${GW}/auth/v1/admin/users/${g1.user}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } })).json();
      check('パスワードを付けると、メール＋パスワードでログインできる（同じ利用者 ID・Google の紐付けも残る）', set.status === 200 && g1.status === 200 && g1.user === session.user?.id && (ids.identities || []).some((i: { provider: string }) => i.provider === 'google'), { set: set.status, login: g1.status, providers: (ids.identities || []).map((i: { provider: string }) => i.provider) });
      const gl = await api(g1.access, '/api/sites');
      check('その人として既存の API が使える', gl.status === 200 && Array.isArray(gl.body.sites));
    }
  } else results.push('SKIP Google アカウント（MAIL_DIR 未指定）');

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
