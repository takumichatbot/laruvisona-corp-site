// ストアアプリ（試作）の同梱画面を、ブラウザ（Chromium のスマホ幅）で隔離環境に向けて確かめる（2026-11-08）。
// iOS シミュレーター・Android エミュレーター・実機の代わりではない（ネイティブの写真選択・通知・安全領域・キーボードは別）。
//   APP=http://127.0.0.1:5173 API=http://127.0.0.1:3320 GW=http://127.0.0.1:54321 SB_SERVICE_KEY=… OUTPUT_DIR=… node tests/browser/app-poc-check.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_FROM ? process.env.PLAYWRIGHT_FROM + '/' : import.meta.url);
const { chromium } = require('playwright');
const sharp = require(process.cwd() + '/node_modules/sharp');
const APP = process.env.APP || 'http://127.0.0.1:5173', API = process.env.API || 'http://127.0.0.1:3320', GW = process.env.GW || 'http://127.0.0.1:54321';
for (const u of [APP, API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
const SERVICE = process.env.SB_SERVICE_KEY, ANON = process.env.SB_ANON_KEY;
const out = process.env.OUTPUT_DIR || '/tmp/app-poc'; fs.mkdirSync(out, { recursive: true });
const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa', SITE_B = '22222222-2222-4222-8222-bbbbbbbbbbbb';
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail ?? '')}`); };
const rest = async (path, init = {}) => (await fetch(`${GW}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } })).json();
const token = async (email, password) => (await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json());

const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP' });
const p = await ctx.newPage();
const errors = []; let blockedScripts = 0, externalBlocked = 0;   // 隔離環境は外部への接続を止めている（プレビューの文字の書体など） p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource: the server responded with a status of (401|404|409|400)/.test(m.text())) { if (/Blocked script execution in 'about:srcdoc'/.test(m.text())) blockedScripts++; else if (/ERR_TUNNEL_CONNECTION_FAILED/.test(m.text())) externalBlocked++; else errors.push('console: ' + m.text()); } });  // 拒否・食い違い・期限切れは、確かめている想定の応答
const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
const login = async (email, pw) => { await p.fill('#email', email); await p.fill('#password', pw); await p.click('button[type=submit]'); };
try {
  // 初期化：A のサイトを既知の内容へ
  await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ published: false, published_html: null, blocks_json: { v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks: [
    { id: 'b-hero', type: 'hero', data: { heading: 'Aの工務店', subheading: '暮らしに合わせた家づくり', bgImage: '' } },
    { id: 'b-about', type: 'paragraph', data: { text: '地域で30年、住まいの相談を受けてきました。' } }] }] } }) });

  // 通知から開いた（未ログイン）→ ログイン後にその受付一覧へ
  await p.goto(`${APP}/?open=${encodeURIComponent(`/laruHP/contacts?site=${SITE_A}`)}`);
  await p.waitForSelector('#email'); await shot('01-login');
  await login('user-a@local.test', 'Local-Pass-a-2026');
  await p.waitForSelector('[data-testid="contacts"], [data-testid="contacts-denied"], .note.info');
  check('通知の行き先（自分のサイトの受付一覧）を、ログインのあとに開く', await p.locator('h1').textContent() === '受付一覧' && await p.locator('[data-testid="contacts-denied"]').count() === 0);
  await shot('02-contacts-after-login');
  // 他社のサイトの受付を開こうとする（通知 URL の書き換え）→ 拒否
  await p.goto(`${APP}/?open=${encodeURIComponent(`/laruHP/contacts?site=${SITE_B}`)}`);
  await p.waitForSelector('[data-testid="contacts-denied"]');
  check('他社のサイトの受付は開けない（拒否の表示）', true); await shot('03-contacts-denied');
  // 許可していない行き先（外部 URL・別のパス）は無視してホームへ
  await p.goto(`${APP}/?open=${encodeURIComponent('https://evil.example/laruHP/contacts?site=' + SITE_A)}`);
  await p.waitForSelector('[data-testid="home"]');
  check('外部 URL の行き先は受け付けず、ホーム（サイトの一覧つき）を出す', (await p.locator('[data-site]').count()) >= 1 && (await p.locator('[data-site="22222222-2222-4222-8222-bbbbbbbbbbbb"]').count()) === 0);

  // サイト → 文章を直す → 保存
  await p.click(`[data-site="${SITE_A}"]`);
  await p.waitForSelector('[data-testid="save-status"]');
  await shot('04-site');
  const text = p.locator('[data-field="b-about:text"]');
  await text.fill('アプリから直した文章');
  check('文章を直すと「保存していない変更」と出て、公開は押せない', (await p.textContent('[data-testid="save-status"]')).includes('保存していない') && await p.locator('[data-testid="publish"]').isDisabled());
  await p.click('[data-testid="save"]');
  await p.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.textContent === '保存済み');
  const saved1 = (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json.pages[0].blocks[1].data.text;
  check('保存すると既存の API で保存される（A のサイト）', saved1 === 'アプリから直した文章', saved1);
  await shot('05-saved');

  // 写真：OS の選択画面の代わりに file input（Capacitor のブラウザ実装）→ 既存のアップロード API
  const jpeg = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#0a7' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  fs.writeFileSync(`${out}/portrait-exif6.jpg`, jpeg);
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-photo="b-hero:bgImage"]')]);
  await chooser.setFiles(`${out}/portrait-exif6.jpg`);
  await p.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.textContent?.includes('保存していない'), null, { timeout: 15000 });
  const img = await p.locator('[data-block="b-hero"] img').getAttribute('src');
  check('写真を選ぶと、アップロードされて画面に入る（未保存）', /\/storage\/v1\/object\/public\/site-images\//.test(img || ''), img);
  await p.click('[data-testid="save"]');
  await p.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.textContent === '保存済み');
  const stored = await (await fetch(img)).arrayBuffer();
  const meta = await sharp(Buffer.from(stored)).metadata();
  check('保存された写真は正しい向き（縦長 200x400）', meta.width === 200 && meta.height === 400, [meta.width, meta.height]);
  await shot('06-photo-saved');

  // プレビュー：公開と同じ書き出しを、スクリプトを動かさない iframe（sandbox=""）で重ねて見せる（既存の共有プレビューは公開済みしか出さない）
  await p.click('[data-testid="preview"]');
  const frameEl = p.locator('[data-testid="preview-frame"]');
  await frameEl.waitFor();
  const sandbox = await frameEl.getAttribute('sandbox');
  const fr = p.frameLocator('[data-testid="preview-frame"]');
  await fr.locator('body').waitFor();
  const frameText = await fr.locator('body').textContent();
  const frameCanRun = await p.evaluate(() => { const f = document.querySelector('[data-testid="preview-frame"]'); try { return !!f.contentWindow.document; } catch { return false; } });
  check('プレビューは公開前の内容（保存済み）を、スクリプトなし・出どころなしの iframe で出す（この画面に届かない）', sandbox === '' && frameText.includes('アプリから直した文章') && frameCanRun === false, { sandbox, frameCanRun });
  await p.waitForTimeout(1600);   // スクリプトなしでも、出し入れの動き（CSS）は 1 秒後に表示へ進む
  await shot('07-preview');
  // 書き出しのスクリプトは、動けば <html> に lhp-js を付ける。付いていなければ動いていない
  const htmlClass = (await fr.locator('html').getAttribute('class')) || '';
  const hasScripts = (await fr.locator('script').count()) > 0;
  check('プレビューの中のスクリプトは動かない（書き出しにスクリプトはあるが、lhp-js が付かない）', hasScripts && !htmlClass.includes('lhp-js'), { htmlClass, hasScripts, blockedScripts });
  check('プレビューに「動きのある部分は動かない（見た目の確認用）」と出す（初版の制限）', (await p.locator('[data-testid="preview-limit"]').textContent() || '').includes('動きのある部分'));
  await p.click('[data-testid="preview-close"]');
  check('プレビューを閉じると編集に戻る', await p.locator('[data-testid="preview-overlay"]').count() === 0 && await p.locator('[data-testid="save-status"]').count() === 1);

  // 公開（隔離先）
  await p.click('[data-testid="publish"]');
  await p.waitForFunction(() => !document.querySelector('[data-testid="publish-note"]')?.hidden);
  const pub = (await rest(`sites?id=eq.${SITE_A}&select=published,published_html`))[0];
  check('公開すると、保存した内容が隔離先に公開される', pub.published === true && pub.published_html.includes('アプリから直した文章'));
  await shot('08-published');

  // 別の端末（Web など）で保存されたあとに、この画面で保存 → 食い違い（上書きしない）
  const other = await token('user-a@local.test', 'Local-Pass-a-2026');
  const cur = await (await fetch(`${API}/api/sites/${SITE_A}`, { headers: { Authorization: `Bearer ${other.access_token}` } })).json();
  const bj = structuredClone(cur.site.blocks_json); bj.pages[0].blocks[0].data.subheading = '別の端末で直した見出し';
  const put = await fetch(`${API}/api/sites/${SITE_A}`, { method: 'PUT', headers: { Authorization: `Bearer ${other.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks_json: bj, expected_version: cur.content_version }) });
  await text.fill('アプリでさらに直した文章');
  await p.click('[data-testid="save"]');
  await p.waitForSelector('[data-testid="conflict"]');
  const afterConflict = (await rest(`sites?id=eq.${SITE_A}&select=blocks_json`))[0].blocks_json.pages[0];
  check('別の端末の保存のあと：この画面の保存は止まり（409）、別の端末の内容は残る・この画面の文章も消えない', put.status === 200 && afterConflict.blocks[0].data.subheading === '別の端末で直した見出し' && afterConflict.blocks[1].data.text !== 'アプリでさらに直した文章' && await text.inputValue() === 'アプリでさらに直した文章');
  check('食い違いのあとは公開できない', await p.locator('[data-testid="publish"]').isDisabled());
  await shot('09-conflict');
  // 最新を読み込む → 控えは自動では戻さず「開く」を出す
  await p.click('[data-testid="conflict"] button');
  await p.waitForSelector('[data-testid="held-draft"]');
  check('最新を読み込むと、別の端末の内容が出て、この端末の変更は「開く」で選べる（自動では戻さない）',
    (await p.locator('[data-field="b-hero:subheading"]').inputValue()) === '別の端末で直した見出し' && (await p.locator('[data-field="b-about:text"]').inputValue()) !== 'アプリでさらに直した文章');
  await shot('10-held-draft');
  await p.click('[data-testid="held-draft"] button');
  check('「この端末の変更を開く」で戻る（未保存のまま）', (await p.locator('[data-field="b-about:text"]').inputValue()) === 'アプリでさらに直した文章' && (await p.textContent('[data-testid="save-status"]')).includes('保存していない'));

  // 再起動（読み込み直し）：未保存の控えが戻る（版が同じなら自動、違えば選ばせる）
  await p.reload(); await p.waitForSelector('[data-testid="home"]');
  await p.click(`[data-site="${SITE_A}"]`); await p.waitForSelector('[data-testid="save-status"]');
  check('再起動後：保存していない変更は、この端末の控えから戻る（版が同じため自動）', (await p.locator('[data-field="b-about:text"]').inputValue()) === 'アプリでさらに直した文章' && await p.locator('[data-testid="restored"]').count() === 1);
  await shot('11-restored-after-restart');

  // アカウントと契約（A：カード払いの契約なし）。購入・料金への導線がないこと。
  // 削除は「削除する」と入力すると押せる（A はほかの確認で使うので押さない。押したときの流れは tests/browser/app-delete-check.mjs）
  await p.goto(`${APP}/`); await p.waitForSelector('[data-testid="home"]');
  await p.click('[data-testid="account-top"]'); await p.waitForSelector('[data-testid="contract-status"]');
  check('契約の状態が出る（A：ご契約中）', (await p.textContent('[data-testid="contract-status"]')) === 'ご契約中');
  await shot('14-account-a');
  await p.click('[data-testid="delete-start"]'); await p.waitForSelector('[data-testid="delete-scope"]');
  check('削除の画面：消えるもの・残るものを分けて出し、A は解約不要の案内', await p.locator('[data-testid="delete-retained"] li').count() >= 1 && await p.locator('[data-testid="delete-ready"]').count() === 1 && await p.locator('[data-testid="delete-blocked"]').count() === 0);
  const finalDisabled = () => p.locator('[data-testid="delete-final"]').isDisabled();
  const untouched = await finalDisabled();
  await p.fill('#delete-confirm', '削除');
  const partial = await finalDisabled();
  await p.fill('#delete-confirm', '削除する');
  check('最後の削除ボタンは、「削除する」と入力するまで押せない（入力すると押せる。A は押さない）', untouched && partial && !(await finalDisabled()), { untouched, partial });
  await shot('15-delete-a');
  const html = await p.content();
  check('画面に購入・料金・プラン変更・Web の設定への導線がない', !/plans|checkout|upgrade|料金プラン|プラン変更|購入/.test(html.replace(/料金や契約の変更はできません/g, '')), html.match(/plans|checkout|upgrade|料金プラン|プラン変更|購入/g));

  // 期限切れ（サーバー側でセッションを失効）→ ログインへ。控えは残る
  await fetch(`${GW}/auth/v1/admin/users/${cur.site.user_id}/factors`, { headers: { apikey: SERVICE } }).catch(() => {});
  // ログインの情報は安全な保存先（ブラウザでは localStorage の laruhp.app.session）。平文の Preferences（CapacitorStorage.*）には置かない
  check('ログインの情報を Preferences（平文）に置いていない', await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('CapacitorStorage.') && k.includes('session')).length) === 0);
  await p.evaluate(() => { const k = 'laruhp.app.session'; const s = JSON.parse(localStorage.getItem(k)); s.access_token = 'x.y.z'; s.refresh_token = 'revoked'; s.expires_at = Math.floor(Date.now() / 1000) + 3600; localStorage.setItem(k, JSON.stringify(s)); });
  await p.reload(); await p.waitForSelector('#email, [data-testid="load-error"], [data-testid="login-message"]', { timeout: 15000 });
  check('トークンが使えなくなったら、ログイン画面に戻る（空白や他人の画面にしない）', await p.locator('#email').count() === 1);
  await shot('12-expired');

  // パスワードの再設定：Web のページを開かず、アプリの中で既存の API に頼む（隔離環境ではメールは出ない）
  await p.click('[data-testid="reset-open"]'); await p.waitForSelector('#reset-email');
  await p.fill('#reset-email', 'user-a@local.test'); await p.click('form button[type=submit]');
  await p.waitForSelector('[data-testid="reset-status"]:not([hidden])');
  check('パスワードの再設定はアプリの中で頼める（登録の有無は答えない）', (await p.textContent('[data-testid="reset-status"]')).includes('登録があれば'));
  await shot('16-reset');
  await p.click('text=ログインに戻る'); await p.waitForSelector('#email');

  // B は「カード払いの契約中・最低利用期間中」にしておく（隔離環境のプロフィールだけ。Stripe には問い合わせない）
  const bId = (await token('user-b@local.test', 'Local-Pass-b-2026')).user.id;
  const bBefore = (await rest(`profiles?id=eq.${bId}&select=stripe_customer_id,subscription_status,contract_starts_at`))[0];
  const bStart = new Date(Date.now() - 30 * 864e5).toISOString();
  await rest(`profiles?id=eq.${bId}`, { method: 'PATCH', body: JSON.stringify({ stripe_customer_id: 'cus_local_only', subscription_status: 'active', contract_starts_at: bStart }) });

  // アカウント切替：B でログイン → A のサイト・控えは出ない
  await login('user-b@local.test', 'Local-Pass-b-2026');
  await p.waitForSelector('[data-testid="home"]');
  const bSites = await p.locator('[data-site]').evaluateAll((els) => els.map((e) => e.getAttribute('data-site')));
  check('B に切り替えると、B のサイトだけが出る', bSites.length === 1 && bSites[0] === SITE_B, bSites);
  await p.click(`[data-site="${SITE_B}"]`); await p.waitForSelector('[data-testid="save-status"]');
  check('B の画面に A の控え（未保存の変更）は出ない', await p.locator('[data-testid="restored"], [data-testid="held-draft"]').count() === 0 && !(await p.content()).includes('アプリでさらに直した文章'));
  await shot('13-account-b');
  await p.click('text=サイト一覧へ').catch(() => {});
  await p.goto(`${APP}/`); await p.waitForSelector('[data-testid="home"]');
  await p.click('[data-testid="account-top"]'); await p.waitForSelector('[data-testid="contract-status"]');
  check('B：最低利用期間中は、解約できる日を出す', (await p.textContent('[data-testid="cancel-info"]')).includes('から解約できます'));
  // 契約中の削除（2026-12-02 の方針 a）：削除はできる。確認の前に「最低利用期間の終わりまで請求が続き、その日に自動で解約」と、その日を出す
  await p.click('[data-testid="delete-start"]'); await p.waitForSelector('[data-testid="delete-billing"]');
  const bEnds = new Date(bStart); bEnds.setMonth(bEnds.getMonth() + 6);
  const bDay = `${bEnds.getFullYear()}年${bEnds.getMonth() + 1}月${bEnds.getDate()}日`;
  const bBilling = await p.textContent('[data-testid="delete-billing"]');
  check('B：契約中（最低利用期間中）は、削除しても最低利用期間の終わり（その日）まで請求が続くことを確認の前に出し、削除の確認欄は使える',
    bBilling.includes('最低利用期間の終わり') && bBilling.includes(bDay) && !(await p.locator('#delete-confirm').isDisabled())
      && await p.locator('[data-testid="delete-blocked"]').count() === 0, { bBilling, bDay });
  await shot('17-delete-b-billing');
  await rest(`profiles?id=eq.${bId}`, { method: 'PATCH', body: JSON.stringify(bBefore) });
  await p.click('[data-testid="account-top"]'); await p.click('[data-testid="logout"]'); await p.waitForSelector('#email');
  check('ログアウトでログイン画面へ（アカウントの画面から）', true);
  check('画面のエラーなし', errors.length === 0, errors);
} catch (e) {
  fail++; console.log('FAIL 途中で止まった', e.message.split('\n')[0], JSON.stringify({ notes: await p.locator('.note').allTextContents().catch(() => []), errors }));
  await shot('99-stopped').catch(() => {});
} finally { await b.close(); }
console.log(`外部への接続（隔離環境で止めたもの）: ${externalBlocked}`); console.log(`${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
