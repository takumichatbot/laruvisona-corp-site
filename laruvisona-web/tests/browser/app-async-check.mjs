// ストアアプリ（同梱画面）の、遅れて返る応答・控えの失敗・アカウントの切り替え・ログアウトを確かめる（2026-11-08・2 回目）。
// 隔離環境（API :3320・認証/DB :54321）に向けたブラウザ（Chromium のスマホ幅）。ネイティブの代わりではない。
//   APP=http://127.0.0.1:5173 API=http://127.0.0.1:3320 GW=http://127.0.0.1:54321 SB_SERVICE_KEY=… SB_ANON_KEY=… node tests/browser/app-async-check.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_FROM ? process.env.PLAYWRIGHT_FROM + '/' : import.meta.url);
const { chromium } = require('playwright');
const sharp = require(process.cwd() + '/node_modules/sharp');
const APP = process.env.APP || 'http://127.0.0.1:5173', API = process.env.API || 'http://127.0.0.1:3320', GW = process.env.GW || 'http://127.0.0.1:54321';
for (const u of [APP, API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
const SERVICE = process.env.SB_SERVICE_KEY, ANON = process.env.SB_ANON_KEY;
const out = process.env.OUTPUT_DIR || '/tmp/app-async'; fs.mkdirSync(out, { recursive: true });
const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa', SITE_A2 = '33333333-3333-4333-8333-aaaaaaaaaaa2', SITE_B = '22222222-2222-4222-8222-bbbbbbbbbbbb';
const A = ['user-a@local.test', 'Local-Pass-a-2026'], B = ['user-b@local.test', 'Local-Pass-b-2026'];
const only = (process.env.ONLY || '').split(',').filter(Boolean);
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); };
const rest = async (path, init = {}) => (await fetch(`${GW}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } })).json();
const token = async ([email, password]) => (await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json());
const BASE = (t) => ({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks: [
  { id: 'b-hero', type: 'hero', data: { heading: 'Aの工務店', subheading: '暮らしに合わせた家づくり', bgImage: '' } },
  { id: 'b-about', type: 'paragraph', data: { text: t } }] }] });
const serverText = async (id = SITE_A) => (await rest(`sites?id=eq.${id}&select=blocks_json`))[0].blocks_json.pages[0].blocks[1].data.text;
const reset = async () => {
  for (const id of [SITE_A, SITE_A2]) await rest(`sites?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: BASE('初期の文章'), seo_json: { title: '初期のタイトル' }, published: false, published_html: null }) });
};

/** 応答を止めておき、合図で返す。fetchFirst=true ならサーバーには先に届けて結果だけ止める */
function hold(page, test, { fetchFirst = true, once = true } = {}) {
  let release; const gate = new Promise((r) => { release = r; });
  let hit; const reached = new Promise((r) => { hit = r; });
  let used = false;
  const handler = async (route, req) => {
    if ((once && used) || !test(req)) return route.fallback();
    used = true;
    if (fetchFirst) { const resp = await route.fetch(); hit(); await gate; await route.fulfill({ response: resp }).catch(() => {}); }
    else { hit(); await gate; await route.continue().catch(() => {}); }
  };
  page.route(`${API}/**`, handler);
  return { reached, release: () => release(), stop: () => page.unroute(`${API}/**`, handler) };
}
const isPut = (id) => (req) => req.method() === 'PUT' && req.url().endsWith(`/api/sites/${id}`);

const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
async function fresh(name) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'ja-JP' });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  p.dialogs = [];
  p.on('dialog', (d) => { p.dialogs.push(d.message()); (p.acceptDialogs === false ? d.dismiss() : d.accept()).catch(() => {}); });
  p.shot = (n) => p.screenshot({ path: `${out}/${name}-${n}.png` }).catch(() => {});
  // ログアウトはアカウントの画面にある（2026-12-14：LARU の形）。いまの画面に無ければ、右上のアカウントから開く
  p.logout = async () => { if (await p.locator('[data-testid="logout"]').count() === 0) { await p.click('[data-testid="account-top"]'); await p.waitForSelector('[data-testid="logout"]'); } await p.click('[data-testid="logout"]'); };
  p.login = async ([email, pw]) => { await p.waitForSelector('#email'); await p.fill('#email', email); await p.fill('#password', pw); await p.click('button[type=submit]'); };
  p.status = async () => p.locator('[data-testid="save-status"]').evaluate((e) => ({ text: e.textContent, dirty: e.getAttribute('data-dirty'), draft: e.getAttribute('data-draft') })).catch(() => null);
  p.text = () => p.locator('[data-field="b-about:text"]');
  p.storedDraft = (account, site) => p.evaluate(([a, s]) => {
    for (const k of Object.keys(localStorage)) if (k.includes(`laruhp.app.draft:${a}:${s}`)) return JSON.parse(localStorage.getItem(k));
    return null;
  }, [account, site]);
  await p.goto(`${APP}/`);
  return { ctx, p };
}
async function scenario(name, fn) {
  if (only.length && !only.some((o) => name.startsWith(o))) return;
  await reset();
  const { ctx, p } = await fresh(name);
  try { await fn(p); }
  catch (e) { fail++; console.log(`FAIL ${name}：途中で止まった ${String(e.message).split('\n')[0]}`); await p.shot('stopped'); }
  finally { await ctx.close(); }
}
const aId = (await token(A)).user.id, bId = (await token(B)).user.id;
const openA = async (p, id = SITE_A) => { await p.login(A); await p.waitForSelector('[data-testid="home"]'); await p.click(`[data-site="${id}"]`); await p.waitForSelector('[data-testid="save-status"]'); };

try {
  /* ── A：保存中に足した編集 ── */
  await scenario('A-保存中の追加入力', async (p) => {
    await openA(p);
    await p.text().fill('一回目に送る文章');
    const h = hold(p, isPut(SITE_A));
    await p.click('[data-testid="save"]');
    await h.reached;
    await p.text().fill('保存中に足した文章');
    h.release(); h.stop();
    await p.waitForFunction(() => !document.querySelector('[data-testid="save-status"]')?.textContent?.includes('保存しています'), null, { timeout: 10000 });
    await p.waitForTimeout(300);
    const st = await p.status();
    const draft = await p.storedDraft(aId, SITE_A);
    check('A：サーバーには送った時点の内容が入る', (await serverText()) === '一回目に送る文章', await serverText());
    check('A：送ったあとに足した入力は「未保存」のまま', st && /保存していない/.test(st.text), st);
    check('A：控えを消さない（足した入力が控えに残る）', draft?.blocks_json?.pages?.[0]?.blocks?.[1]?.data?.text === '保存中に足した文章', draft);
    check('A：未保存の間は公開できない', await p.locator('[data-testid="publish"]').isDisabled());
    await p.shot('after');
    await p.click('[data-testid="save"]');
    await p.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.textContent === '保存済み', null, { timeout: 10000 });
    check('A：もう一度保存すると、足した入力も保存され、控えは消える', (await serverText()) === '保存中に足した文章' && !(await p.storedDraft(aId, SITE_A)), await serverText());
  });

  /* ── B：控えの書き込みに失敗する ── */
  const failDraftWrites = (p) => p.evaluate(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (String(k).includes('laruhp.app.draft')) throw new Error('injected: quota'); return orig.call(this, k, v); };
  });
  await scenario('B-控えの失敗', async (p) => {
    await openA(p);
    await failDraftWrites(p);
    await p.text().fill('控えに書けない編集');
    await p.waitForTimeout(300);
    const st = await p.status();
    check('B：控えに書けなかったら「控えています」と出さない', st && !/控えています/.test(st.text), st);
    check('B：控えに書けなかったことを出す', st && /控えに失敗|控えられて/.test(st.text), st);
    // 画面を離れようとすると止める（失われるため）
    p.acceptDialogs = false;
    await p.click('text=サイト一覧へ');
    await p.waitForTimeout(300);
    check('B：控えがないまま画面を離れようとすると確認が出て、断れば編集に残る', p.dialogs.length === 1 && (await p.text().inputValue()) === '控えに書けない編集', p.dialogs);
    p.acceptDialogs = true;
    // 別の端末が保存 → 食い違い → 最新を読み込む：編集はメモリから捨てない
    const cur = (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json;
    cur.pages[0].blocks[0].data.subheading = '別の端末の見出し';
    await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: cur }) });
    await p.click('[data-testid="save"]');
    await p.waitForSelector('[data-testid="conflict"]');
    await p.click('[data-testid="conflict"] button');
    await p.waitForSelector('[data-testid="held-draft"]', { timeout: 8000 }).catch(() => {});
    check('B：食い違いのあと最新を読み込んでも、控えに書けなかった編集を選べる（メモリから）', await p.locator('[data-testid="held-draft"]').count() === 1, await p.status());
    await p.shot('held');
    // 期限切れ → 同じアカウントで入り直す → 編集を選べる
    await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.includes('app.session')) { const s = JSON.parse(localStorage.getItem(k)); s.access_token = 'x.y.z'; s.refresh_token = 'revoked'; localStorage.setItem(k, JSON.stringify(s)); } });
    await p.click('[data-testid="save"]').catch(() => {});
    await p.click('text=サイト一覧へ').catch(() => {});
    await p.waitForSelector('#email', { timeout: 10000 });
    await p.login(A); await p.waitForSelector('[data-testid="home"]');
    await p.click(`[data-site="${SITE_A}"]`); await p.waitForSelector('[data-testid="save-status"]');
    check('B：期限切れで入り直しても（同じアカウント）、控えに書けなかった編集を選べる', await p.locator('[data-testid="held-draft"]').count() === 1 || (await p.text().inputValue()) === '控えに書けない編集', await p.status());
  });

  /* ── C：送り直し（応答を失った保存） ── */
  await scenario('C-送り直し', async (p) => {
    await openA(p);
    await p.text().fill('応答を失う保存');
    // サーバーには届くが、画面には応答が返らない
    let lost = false;
    await p.route(`${API}/api/sites/${SITE_A}`, async (route, req) => {
      if (req.method() === 'PUT' && !lost) { lost = true; await route.fetch(); return route.abort('failed'); }
      return route.fallback();
    });
    await p.click('[data-testid="save"]');
    await p.waitForFunction(() => /保存できていません/.test(document.querySelector('[data-testid="save-status"]')?.textContent || ''), null, { timeout: 10000 });
    // その間に別の端末が検索設定を変える（版が進む）
    await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ seo_json: { title: '別の端末のタイトル' } }) });
    await p.click('[data-testid="save"]');
    await p.waitForTimeout(1500);
    const st = await p.status();
    check('C：同じ内容を送り直しても、間に別の変更があれば「保存済み」にせず食い違いとして止める', await p.locator('[data-testid="conflict"]').count() === 1 && !/^保存済み$/.test(st?.text || ''), st);
    check('C：食い違いのままでは公開できない（確かめていない別の端末の内容を出さない）', await p.locator('[data-testid="publish"]').isDisabled());
    await p.shot('conflict');
  });
  await scenario('C-本当の送り直し', async (p) => {
    await openA(p);
    await p.text().fill('応答を失う保存2');
    let lost = false;
    await p.route(`${API}/api/sites/${SITE_A}`, async (route, req) => {
      if (req.method() === 'PUT' && !lost) { lost = true; await route.fetch(); return route.abort('failed'); }
      return route.fallback();
    });
    await p.click('[data-testid="save"]');
    await p.waitForFunction(() => /保存できていません/.test(document.querySelector('[data-testid="save-status"]')?.textContent || ''), null, { timeout: 10000 });
    await p.click('[data-testid="save"]');
    await p.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.textContent === '保存済み', null, { timeout: 10000 }).catch(() => {});
    check('C：間に誰の変更もない送り直しは、最新と全部一致を確かめて「保存済み」にする', (await p.status())?.text === '保存済み' && await p.locator('[data-testid="conflict"]').count() === 0, await p.status());
  });

  /* ── 遅れて返る応答と、アカウントの境界 ── */
  for (const [label, path, shown] of [
    ['サイト一覧', (u) => u.endsWith('/api/sites'), async (p) => p.locator(`[data-site="${SITE_A}"], [data-site="${SITE_A2}"]`).count()],
    ['受付一覧', (u) => u.includes('/api/contacts'), async (p) => p.locator('[data-testid="contacts"]').count()],
    ['契約', (u) => u.endsWith('/api/account/status'), async (p) => (await p.content()).includes('user-a@local.test') ? 1 : 0],
  ]) {
    for (const fetchFirst of [true, false]) {
      await scenario(`境界-${label}-${fetchFirst ? 'Aの結果' : 'Aの失敗'}`, async (p) => {
        await p.login(A); await p.waitForSelector('[data-testid="home"]');
        const h = hold(p, (req) => req.method() === 'GET' && path(req.url()), { fetchFirst });
        if (label === 'サイト一覧') await p.click('[data-testid="account-top"]').then(() => p.waitForSelector('[data-testid="contract-status"]')).then(() => p.click('text=サイト一覧へ'));
        if (label === '受付一覧') await p.goto(`${APP}/?open=${encodeURIComponent(`/laruHP/contacts?site=${SITE_A}`)}`);
        if (label === '契約') await p.click('[data-testid="account-top"]');
        await h.reached;
        await p.logout();
        await p.login(B); await p.waitForSelector('[data-testid="home"]');
        await p.waitForSelector(`[data-site="${SITE_B}"]`);
        h.release(); await p.waitForTimeout(800); h.stop();
        const leaked = await shown(p);
        check(`境界：A の${label}の応答（${fetchFirst ? '結果' : '失敗・401'}）が B のログイン後に返っても、B の画面に出さない・B の画面を壊さない`,
          leaked === 0 && await p.locator(`[data-site="${SITE_B}"]`).count() === 1 && await p.locator('#email').count() === 0, { leaked, url: p.url() });
      });
    }
  }

  await scenario('境界-写真の送信中に別サイトへ', async (p) => {
    await openA(p, SITE_A);
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#a33' } }).jpeg().toBuffer();
    fs.writeFileSync(`${out}/p.jpg`, jpeg);
    const h = hold(p, (req) => req.method() === 'POST' && req.url().endsWith('/api/images/upload'));
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-photo="b-hero:bgImage"]')]);
    await chooser.setFiles(`${out}/p.jpg`);
    await h.reached;
    await p.click('text=サイト一覧へ');
    await p.click(`[data-site="${SITE_A2}"]`); await p.waitForSelector('[data-testid="save-status"]');
    h.release(); await p.waitForTimeout(800); h.stop();
    const img = await p.locator('[data-block="b-hero"] img').count();
    const st = await p.status();
    check('境界：サイト 1 の写真の送信が、サイト 2 を開いたあとに終わっても、サイト 2 に付けない', img === 0 && !/保存していない/.test(st?.text || ''), { img, st });
    check('境界：サイト 1 の控えにも勝手に付けない（選び直してもらう）', !(await p.storedDraft(aId, SITE_A)), await p.storedDraft(aId, SITE_A));
  });

  await scenario('境界-保存の途中でログアウト→B', async (p) => {
    await openA(p);
    await p.text().fill('A の保存中の文章');
    const h = hold(p, isPut(SITE_A));
    await p.click('[data-testid="save"]');
    await h.reached;
    await p.logout();
    await p.login(B); await p.waitForSelector('[data-testid="home"]');
    h.release(); await p.waitForTimeout(800); h.stop();
    check('境界：A の保存の応答が B のログイン後に返っても、B の画面は B のまま', await p.locator(`[data-site="${SITE_B}"]`).count() === 1 && !(await p.content()).includes('A の保存中の文章'));
    check('境界：B の端末の控えに A の内容を書かない', !(await p.storedDraft(bId, SITE_A)) && !(await p.storedDraft(bId, SITE_B)));
  });

  await scenario('境界-保存中に期限切れ', async (p) => {
    await openA(p);
    await p.text().fill('期限切れの間の文章');
    await p.route(`${API}/api/sites/${SITE_A}`, (route, req) => req.method() === 'PUT'
      ? route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Unauthorized"}' }) : route.fallback());
    await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.includes('app.session')) { const s = JSON.parse(localStorage.getItem(k)); s.refresh_token = 'revoked'; localStorage.setItem(k, JSON.stringify(s)); } });
    await p.click('[data-testid="save"]');
    await p.waitForSelector('#email', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(500);
    check('境界：保存中に期限が切れたらログイン画面（あとから編集画面で上書きしない）', await p.locator('#email').count() === 1 && await p.locator('[data-testid="save-status"]').count() === 0);
    check('境界：期限切れでも控えは残る', (await p.storedDraft(aId, SITE_A))?.blocks_json?.pages?.[0]?.blocks?.[1]?.data?.text === '期限切れの間の文章');
  });

  await scenario('境界-別画面へ移ったあとの応答', async (p) => {
    await openA(p);
    await p.text().fill('移動前に送った文章');
    const h = hold(p, isPut(SITE_A));
    await p.click('[data-testid="save"]');
    await h.reached;
    await p.click('text=サイト一覧へ');
    await p.waitForSelector('[data-testid="sites"]');
    h.release(); await p.waitForTimeout(800); h.stop();
    check('境界：一覧へ移ったあとに保存の応答が返っても、一覧のまま（編集画面に戻さない）', await p.locator('[data-testid="sites"]').count() === 1 && await p.locator('[data-testid="save-status"]').count() === 0);
    await p.click(`[data-site="${SITE_A}"]`); await p.waitForSelector('[data-testid="save-status"]');
    check('境界：開き直すと保存済みの内容（控えは残らない）', (await p.text().inputValue()) === '移動前に送った文章' && await p.locator('[data-testid="held-draft"], [data-testid="restored"]').count() === 0, await p.status());
  });

  await scenario('境界-プレビューを開いたままログアウト', async (p) => {
    await openA(p);
    await p.click('[data-testid="preview"]'); await p.waitForSelector('[data-testid="preview-overlay"]');
    await p.evaluate(() => document.querySelector('[data-testid="account-top"]').click());   // プレビューの上からは押せないので、画面の操作で開く
    await p.waitForSelector('[data-testid="logout"]'); await p.click('[data-testid="logout"]');
    await p.waitForSelector('#email');
    check('境界：ログアウトでプレビューを閉じる（次の人に前の人のプレビューを見せない）', await p.locator('[data-testid="preview-overlay"]').count() === 0);
  });

  /* ── ログアウト：この端末だけ ── */
  await scenario('ログアウト-この端末だけ', async (p) => {
    const web = await token(A);   // 同じ人の Web（別のログイン状態）
    await p.login(A); await p.waitForSelector('[data-testid="home"]');
    await p.logout(); await p.waitForSelector('#email');
    const r = await fetch(`${GW}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: web.refresh_token }) });
    check('ログアウト：アプリのログアウトで、Web（別のログイン状態）は終わらない', r.status === 200, r.status);
    check('ログアウト：端末の認証情報は消える', await p.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('app.session') && localStorage.getItem(k)).length) === 0);
  });
  await scenario('ログアウト-通信断', async (p) => {
    await p.login(A); await p.waitForSelector('[data-testid="home"]');
    await p.route(`${GW}/auth/v1/logout**`, (route) => route.abort('failed'));
    await p.logout();
    await p.waitForTimeout(1500);
    const msg = await p.locator('[data-testid="login-message"]').textContent().catch(() => '');
    check('ログアウト（通信断）：端末からは消し、サーバー側の終了を確かめられなかったと出す（「ログアウトしました」とだけ出さない）', /確認できていません|確かめられ/.test(msg || ''), msg);
    await p.reload(); await p.waitForTimeout(1500);
    check('ログアウト（通信断）：再起動しても前の利用者に戻らない', await p.locator('#email').count() === 1);
  });
} finally { await b.close(); }
console.log(`${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
