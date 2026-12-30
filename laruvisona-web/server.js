const { createServer } = require('http');
const { parse } = require('url');
const next = require('next');
const { WebSocketServer } = require('ws');
const { verifyBridgeToken } = require('./lib/bridge-relay-auth');
const webpush = require('web-push');
const fs = require('fs');
const path = require('path');

const dev = process.env.NODE_ENV !== 'production';
const port = parseInt(process.env.PORT || '3000', 10);
// Bridge relay 専用の鍵。会員サイトの JWT_SECRET とは共有しない。
// 未設定なら誰も relay に接続できない（fail-closed）。
const BRIDGE_SECRET = process.env.BRIDGE_JWT_SECRET || '';
if (!BRIDGE_SECRET) {
  console.warn('[relay] BRIDGE_JWT_SECRET が未設定のため relay 接続を全て拒否します');
}
const SUB_FILE = path.join('/tmp', 'bridge_push_sub.json');

// 定期の処理（自動のメール・週次レポート・予約の前日の知らせ）が、自分の API を呼ぶための合言葉。このプロセスの中だけで使う。
// 環境変数の入れ忘れで、これらが丸ごと止まらないように、無ければ起動のたびに作る（値はログに出さない）。
const RETENTION_FROM_ENV = !!process.env.RETENTION_SECRET;
if (!RETENTION_FROM_ENV) process.env.RETENTION_SECRET = require('crypto').randomBytes(32).toString('hex');

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    'mailto:' + (process.env.VAPID_EMAIL || 'admin@laruvisona.jp'),
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

function safeSend(ws, data) {
  try { if (ws.readyState === 1) ws.send(JSON.stringify(data)); } catch {}
}

async function sendPushNotification(payload) {
  if (!process.env.VAPID_PUBLIC_KEY) return;
  try {
    const sub = JSON.parse(fs.readFileSync(SUB_FILE, 'utf-8'));
    await webpush.sendNotification(sub, JSON.stringify(payload));
  } catch { /* no subscription or send failed */ }
}

const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = createServer(async (req, res) => {
    try {
      await handle(req, res, parse(req.url, true));
    } catch (err) {
      res.statusCode = 500;
      res.end('Internal Server Error');
    }
  });

  // macs: Map<macId, { ws, name }>
  const macs = new Map();
  // Expose to Next.js API routes so quick-task POST can forward directly to mac_agent
  global.relayMacs = macs;
  const clients = [];

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = parse(req.url);
    if (pathname !== '/relay') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  function broadcastMacList() {
    const list = [...macs.entries()].map(([id, m]) => ({ id, name: m.name }));
    clients.forEach(c => safeSend(c, { type: 'mac_list', macs: list }));
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const role = url.searchParams.get('role') || '';
    const macId = url.searchParams.get('mac_id') || 'default';
    const macName = url.searchParams.get('mac_name') || macId;

    if (role !== 'mac' && role !== 'client') {
      safeSend(ws, { type: 'auth_error' });
      ws.close(4001);
      return;
    }

    if (!verifyBridgeToken(token, role, BRIDGE_SECRET)) {
      safeSend(ws, { type: 'auth_error' });
      ws.close(4001);
      return;
    }

    // ハートビート: 死んだ接続を検知・掃除（半開き接続でマップが汚れるのを防ぐ）
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    if (role === 'mac') {
      macs.set(macId, { ws, name: macName });
      console.log(`[relay] mac connected: ${macId} (${macName}) — total macs: ${macs.size}`);
      safeSend(ws, { type: 'relay_ready' });
      broadcastMacList();
      // backward compat: also send mac_online
      clients.forEach(c => safeSend(c, { type: 'mac_online', mac_id: macId, mac_name: macName }));

      // Mac 接続時: キューに溜まったショートカットタスクを処理
      setTimeout(() => {
        const queue = global.bridgeQuickQueue;
        if (!queue || queue.length === 0) return;
        const pending = queue.filter(t => !t.mac_id || t.mac_id === macId);
        global.bridgeQuickQueue = queue.filter(t => t.mac_id && t.mac_id !== macId);
        for (const task of pending) {
          if (task.project) safeSend(ws, { type: 'select_project', project: task.project });
          safeSend(ws, { type: 'message', content: task.input });
          console.log(`[relay] queued task forwarded to ${macId}: ${task.input.slice(0, 40)}`);
        }
      }, 1500); // Mac の初期化を待つ

      ws.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString());
          // keepalive ping は吸収（クライアントへ流さない）
          if (msg.type === 'ping') return;
          // Tag message with source mac
          const tagged = { ...msg, mac_id: macId };
          clients.forEach(c => safeSend(c, tagged));

          if (msg.type === 'done') {
            const activeClients = clients.filter(c => c.readyState === 1);
            if (activeClients.length === 0) {
              const ok = msg.exit_code === 0;
              sendPushNotification({
                title: ok ? 'Claude Code 完了' : 'Claude Code エラー',
                body: ok ? `${macName}: 実行が正常に完了しました` : `${macName}: 終了コード ${msg.exit_code}`,
                url: '/laruHP/bridge',
              });
            }
          }
        } catch {}
      });
      ws.on('close', () => {
        macs.delete(macId);
        console.log(`[relay] mac disconnected: ${macId} — total macs: ${macs.size}`);
        broadcastMacList();
        clients.forEach(c => safeSend(c, { type: 'mac_offline', mac_id: macId }));
      });

    } else if (role === 'client') {
      clients.push(ws);
      const online = macs.size > 0;
      safeSend(ws, { type: 'mac_status', online });
      broadcastMacList();
      // iPhone が繋いだとき: Mac にバッファを送るよう通知
      macs.forEach(({ ws: macWs }) => safeSend(macWs, { type: 'client_connected' }));

      ws.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString());
          const targetId = msg.mac_id || (macs.size > 0 ? [...macs.keys()][0] : null);
          const target = targetId ? macs.get(targetId) : null;
          if (target) target.ws.send(JSON.stringify(msg));
          else safeSend(ws, { type: 'error', message: 'Macがオフラインです' });
        } catch {}
      });
      const removeClient = () => {
        const i = clients.indexOf(ws);
        if (i > -1) clients.splice(i, 1);
      };
      ws.on('close', removeClient);
      ws.on('error', removeClient);
    }
  });

  // Durable payment holds/refunds: bounded reconciliation, never overlapping per process.
  // Other instances are safe through database locks and provider idempotency keys.
  let bookingPaymentRunning = false;
  async function reconcileBookingPayments() {
    if (dev || process.env.HP_BOOKING_PREPAY_ENABLED !== '1' || !process.env.ADMIN_SECRET || bookingPaymentRunning) return;
    bookingPaymentRunning = true;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/cron/booking-payments`, {
        method:'POST', headers:{Authorization:`Bearer ${process.env.ADMIN_SECRET}`},
        signal:AbortSignal.timeout(55000),
      });
      if (!r.ok) console.warn('[booking-payments] reconciliation incomplete:',r.status);
    } catch {console.warn('[booking-payments] reconciliation unavailable');}
    finally {bookingPaymentRunning=false;}
  }
  setInterval(reconcileBookingPayments,60000).unref();

  // New scheduling reminders use a durable DB queue. Run often enough for the
  // two-hour notice; database leases make multiple instances safe.
  let bookingReminderRunning = false;
  async function sendBookingReminders() {
    if (dev || !process.env.ADMIN_SECRET || !process.env.RESEND_API_KEY || bookingReminderRunning) return;
    bookingReminderRunning = true;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/cron/booking-reminders`, {
        method:'POST',headers:{Authorization:`Bearer ${process.env.ADMIN_SECRET}`},
        signal:AbortSignal.timeout(55000),
      });
      if (!r.ok) console.warn('[booking-reminders] delivery incomplete:',r.status);
      const legacy = await fetch(`http://127.0.0.1:${port}/api/booking/reminders`, {
        method:'POST',headers:{Authorization:`Bearer ${process.env.ADMIN_SECRET}`},
        signal:AbortSignal.timeout(55000),
      });
      if (!legacy.ok) console.warn('[booking-reminders] legacy delivery incomplete:',legacy.status);
    } catch {console.warn('[booking-reminders] delivery unavailable');}
    finally {bookingReminderRunning=false;}
  }
  setTimeout(sendBookingReminders,45000).unref();
  setInterval(sendBookingReminders,15*60000).unref();

  let bookingNotificationRunning = false;
  async function retryBookingNotifications() {
    if (dev || !process.env.ADMIN_SECRET || !process.env.RESEND_API_KEY || bookingNotificationRunning) return;
    bookingNotificationRunning = true;
    try {
      const r=await fetch(`http://127.0.0.1:${port}/api/cron/booking-notifications`,{method:'POST',headers:{Authorization:`Bearer ${process.env.ADMIN_SECRET}`},signal:AbortSignal.timeout(55000)});
      if(!r.ok)console.warn('[booking-notifications] retry incomplete:',r.status);
    } catch {console.warn('[booking-notifications] retry unavailable');}
    finally {bookingNotificationRunning=false;}
  }
  setTimeout(retryBookingNotifications,75000).unref();
  setInterval(retryBookingNotifications,5*60000).unref();

  let shopNotificationRunning = false;
  async function retryShopNotifications() {
    if (dev || !process.env.ADMIN_SECRET || !process.env.RESEND_API_KEY || shopNotificationRunning) return;
    shopNotificationRunning = true;
    try {
      const r=await fetch(`http://127.0.0.1:${port}/api/cron/shop-notifications`,{method:'POST',headers:{Authorization:`Bearer ${process.env.ADMIN_SECRET}`},signal:AbortSignal.timeout(55000)});
      if(!r.ok)console.warn('[shop-notifications] retry incomplete:',r.status);
    } catch {console.warn('[shop-notifications] retry unavailable');}
    finally {shopNotificationRunning=false;}
  }
  setTimeout(retryShopNotifications,90000).unref();
  setInterval(retryShopNotifications,5*60000).unref();

  // LARU HP バンドルの権利同期（/api/hp/entitlement）の再送。届かなかった分だけ、控えた event_at のまま送り直す
  let hpEntitlementRunning = false;
  async function retryHpEntitlements() {
    if (dev || !process.env.ADMIN_SECRET || !process.env.LARU_HP_API_SECRET || hpEntitlementRunning) return;
    hpEntitlementRunning = true;
    try {
      const r=await fetch(`http://127.0.0.1:${port}/api/cron/hp-entitlement-retry`,{method:'POST',headers:{Authorization:`Bearer ${process.env.ADMIN_SECRET}`},signal:AbortSignal.timeout(55000)});
      if(!r.ok)console.warn('[hp-entitlement] retry incomplete:',r.status);
    } catch {console.warn('[hp-entitlement] retry unavailable');}
    finally {hpEntitlementRunning=false;}
  }
  setTimeout(retryHpEntitlements,105000).unref();
  setInterval(retryHpEntitlements,5*60000).unref();

  // アプリ内課金：正本（larubot・会社の契約）へ渡せなかった購入だけを送り直す。買った直後に反映されない時間を短くする
  let storeRetryRunning = false;
  async function retryStorePurchases() {
    if (dev || !process.env.ADMIN_SECRET || storeRetryRunning) return;
    storeRetryRunning = true;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/cron/store-reconcile?unsent=1`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}` }, signal: AbortSignal.timeout(55000) });
      if (!r.ok && r.status !== 404) console.warn('[store-reconcile] retry incomplete:', r.status);
    } catch { console.warn('[store-reconcile] retry unavailable'); }
    finally { storeRetryRunning = false; }
  }
  setTimeout(retryStorePurchases, 120000).unref();
  setInterval(retryStorePurchases, 5 * 60000).unref();

  // 1 日 1 回（JST 4 時台）：知らせの取りこぼしの守り。順に 1 本ずつ動かし、答え（数だけ）をログに残す
  //   laru-companies … larubot で閉じた会社／store-reconcile … アプリ内課金の今の状態／subscription-sync … Stripe の契約の今の状態
  // 起動の 3 分あとに 1 回だけ、消す・直すをしない「見るだけ」で数を出す（本番で、答えの形が想定どおりかを確かめるため）
  //   company-sites … 会社ごとに 1 つ、LARU SEO の記事を公開するサイトを、larubot に登録し直す
  //   mail-setup … メールの会社（Resend）が、届いた・開いたを知らせてくれる設定か。足す・直すのは LARUHP_RESEND_WEBHOOK_AUTO=1 のときだけ
  const MAIL_SETUP = `/api/cron/mail-setup${process.env.LARUHP_RESEND_WEBHOOK_AUTO === '1' ? '?apply=1' : ''}`;
  //   instagram-tokens … サイトに出す Instagram の鍵をのばす（60 日で切れる）
  //   tidy-events … 見られた記録の、古い分を消す（lib/event-retention.ts）
  //   customers … 問い合わせ・予約・注文・会員の方を、LARU の「お客さま」の名簿に送り直す
  const NIGHTLY = ['/api/cron/laru-companies', '/api/cron/store-reconcile', '/api/cron/subscription-sync', '/api/cron/company-sites', '/api/cron/instagram-tokens', '/api/cron/affiliate-check', '/api/cron/referral', '/api/cron/tidy-events', '/api/cron/customers', '/api/cron/booking-pages', MAIL_SETUP];
  async function adminCron(pathname, body) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${pathname}`, {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10 * 60000),
      });
      console.log(`[nightly] ${pathname} ${r.status} ${(await r.text()).slice(0, 1500)}`);
    } catch (e) { console.warn(`[nightly] ${pathname} error:`, e?.message); }
  }
  let nightlyKey = '';
  async function maybeNightly() {
    if (dev || !process.env.ADMIN_SECRET) return;
    const jst = new Date(Date.now() + 9 * 3600 * 1000);
    const key = jst.toISOString().slice(0, 10);
    if (jst.getUTCHours() !== 4 || nightlyKey === key) return;
    nightlyKey = key;
    for (const p of NIGHTLY) await adminCron(p);
  }
  setInterval(maybeNightly, 20 * 60000).unref();
  setTimeout(async () => {
    if (dev || !process.env.ADMIN_SECRET) return;
    await adminCron('/api/cron/laru-companies?dry=1');
    await adminCron('/api/cron/subscription-sync', { dryRun: true });
    await adminCron(MAIL_SETUP);
    // どの機能が、設定の足りる形か（あるか・足りる長さかだけ。値は出さない）・写真の置き場所と AI のモデルを使えるか
    await adminCron(`/api/cron/config-check${process.env.LARUHP_AI_DEEP_CHECK === '1' ? '?deep=1' : ''}`);
    // 名簿に、まだ送っていない分があれば送る（出したばかりのとき・larubot が止まっていたあと）
    await adminCron('/api/cron/customers');
    // 写真の置き場所を移すとき（Supabase → AWS S3）：今あるものを写す。終わったら LARUHP_STORAGE_COPY を外す（lib/storage-move.ts）
    if (process.env.LARUHP_STORAGE_COPY === '1') await adminCron('/api/cron/storage-copy');
  }, 180000).unref();
  // 写真の置き場所・AI のモデルの見張り（6 時間ごと。使えなければ運営へメール。lib/storage-watch.ts・lib/ai-watch.ts）
  setInterval(() => { if (!dev && process.env.ADMIN_SECRET) void adminCron('/api/cron/config-check'); }, 6 * 3600 * 1000).unref();

  // 30秒ごとに全接続へ ping。前回 pong が無ければ切断（死んだ接続を掃除）。
  // 猶予は最大60秒なので Cloudflare 経由の pong 遅延では誤切断しない。
  const hbInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) { try { ws.terminate(); } catch {} return; }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    });
  }, 30000);
  wss.on('close', () => clearInterval(hbInterval));

  server.listen(port, () => console.log(`> Ready on port ${port}`));

  // ── 定期実行スケジューラ（常時起動のこのプロセスが内部APIを叩く）──────────────
  // Render は単一インスタンスのため、外部cron無しでステップ配信・週次レポートを動かす。
  const SELF = `http://127.0.0.1:${port}`;

  async function triggerSequences() {
    if (!process.env.RETENTION_SECRET) return;
    try {
      const r = await fetch(`${SELF}/api/sequences/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RETENTION_SECRET}` },
      });
      if (!r.ok) console.warn('[cron] sequences/execute:', r.status);
    } catch (e) { console.warn('[cron] sequences error:', e?.message); }
  }
  // ステップ配信: 15分ごと（起動30秒後に初回）
  setTimeout(triggerSequences, 30 * 1000);
  setInterval(triggerSequences, 15 * 60 * 1000);

  // 予約投稿: 予約時刻を過ぎた記事を公開する。10分ごと。
  // これが無いと、カレンダーで予約しても永久に公開されない。
  async function triggerScheduledPosts() {
    if (!process.env.ADMIN_SECRET) return;
    try {
      const r = await fetch(`${SELF}/api/cron/publish-scheduled`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}` },
        signal: AbortSignal.timeout(55000),
      });
      if (!r.ok) console.warn('[cron] publish-scheduled:', r.status);
    } catch (e) { console.warn('[cron] publish-scheduled error:', e?.message); }
  }
  setTimeout(triggerScheduledPosts, 45 * 1000);
  setInterval(triggerScheduledPosts, 10 * 60 * 1000);

  // 自動で投稿（アフィリエイト）: 決めた曜日・時刻の記事を、ためた話から作る。10分ごと（lib/affiliate/auto-run.ts）。
  // 1 本に 20〜40 秒かかるので、前の回が終わるまで、次は始めない。作った・休んだ回があったときだけ、数をログに残す
  let autoPostRunning = false;
  async function triggerAutoPosts() {
    if (dev || !process.env.ADMIN_SECRET || autoPostRunning) return;
    autoPostRunning = true;
    try {
      const r = await fetch(`${SELF}/api/cron/auto-post`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}` }, signal: AbortSignal.timeout(9 * 60000) });
      const text = (await r.text()).slice(0, 400);
      if (!r.ok) console.warn('[cron] auto-post:', r.status);
      else if (!/"due":0\b/.test(text) && /"due"/.test(text)) console.log(`[cron] auto-post ${text}`);
    } catch (e) { console.warn('[cron] auto-post error:', e?.message); }
    finally { autoPostRunning = false; }
  }
  setTimeout(triggerAutoPosts, 75 * 1000).unref();
  setInterval(triggerAutoPosts, 10 * 60 * 1000).unref();

  // 出た・直ったブログの記事を、検索エンジンへ知らせる（IndexNow）。10分ごと（lib/search-ping.ts）。送ったときだけログに残す
  async function triggerSearchPing() {
    if (dev || !process.env.ADMIN_SECRET) return;
    try {
      const r = await fetch(`${SELF}/api/cron/search-ping`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}` }, signal: AbortSignal.timeout(55000) });
      const text = (await r.text()).slice(0, 200);
      if (!r.ok) console.warn('[cron] search-ping:', r.status);
      else if (!/"posts":0\b/.test(text)) console.log(`[cron] search-ping ${text}`);
    } catch (e) { console.warn('[cron] search-ping error:', e?.message); }
  }
  setTimeout(triggerSearchPing, 105 * 1000).unref();
  setInterval(triggerSearchPing, 10 * 60 * 1000).unref();

  // LARUbot で決めた「料金を変える日」：夜の 11 時台と朝の 4 時台に読み、その日の朝に知らせる（いつ何をするかは app/api/cron/price-day）。30分ごと。何かしたときだけログに残す
  async function triggerPriceDay() {
    if (dev || !process.env.ADMIN_SECRET) return;
    try {
      const r = await fetch(`${SELF}/api/cron/price-day`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.ADMIN_SECRET}` }, signal: AbortSignal.timeout(10 * 60000) });
      const text = (await r.text()).slice(0, 300);
      if (!r.ok && r.status !== 404) console.warn('[cron] price-day:', r.status, text);
      else if (/"sweep"|"due":[1-9]/.test(text)) console.log(`[cron] price-day ${text}`);
    } catch (e) { console.warn('[cron] price-day error:', e?.message); }
  }
  setTimeout(triggerPriceDay, 135 * 1000).unref();
  setInterval(triggerPriceDay, 30 * 60 * 1000).unref();

  // デプロイ後の一括再公開: html-export の EXPORT_VERSION が上がっていたら、
  // 古いバージョンの published_html だけを作り直す。
  //
  // これは顧客のサイトの中身を書き換える処理で、生成物はデータベースに残る。
  // コードを戻しても表示は戻らない。自社ページだけを先に出したいときに、
  // 起動しただけで全顧客の再生成が始まってしまうと、出す範囲を選べない。
  //
  // そのため、既定では走らせない。走らせるのは REPUBLISH_ON_BOOT=1 を
  // 明示したときだけ。控え（GET /api/admin/published-html-backup）を取ってから
  // 立てる。手順は docs/rebuild-migration-2026-09-11.md にある。
  async function triggerRepublishOutdated() {
    if (!process.env.ADMIN_SECRET) return;
    if (process.env.REPUBLISH_ON_BOOT !== '1') {
      console.log('[republish] 起動時の一括再生成はしない（REPUBLISH_ON_BOOT=1 のときだけ走る）');
      return;
    }
    try {
      const r = await fetch(`${SELF}/api/admin/republish-all`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.ADMIN_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ onlyOutdated: true }),
      });
      if (r.ok) {
        const d = await r.json();
        if (d.total > 0) console.log(`[republish] v${d.version}: ${d.updated}/${d.total} sites regenerated`, d.failed?.length ? JSON.stringify(d.failed) : '');
      } else {
        console.warn('[republish] status', r.status);
      }
    } catch (e) { console.warn('[republish] error:', e?.message); }
  }
  setTimeout(triggerRepublishOutdated, 60 * 1000); // 起動60秒後（Nextのウォームアップ後）

  // 日次バッチ: JST 9時台に1回（リテンション・予約リマインダー）
  // 週次ダイジェストは月曜だけ。DB台帳でも同一週の重複を防ぐ。
  let _lastDailyKey = '';
  async function postCron(pathname) {
    try {
      const r = await fetch(`${SELF}${pathname}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RETENTION_SECRET}` },
      });
      if (!r.ok) console.warn(`[cron] ${pathname}:`, r.status);
    } catch (e) { console.warn(`[cron] ${pathname} error:`, e?.message); }
  }
  async function maybeDaily() {
    if (!process.env.RETENTION_SECRET) return;
    const jst = new Date(Date.now() + 9 * 3600 * 1000);
    const hour = jst.getUTCHours();
    const dayKey = `${jst.getUTCFullYear()}-${jst.getUTCMonth()}-${jst.getUTCDate()}`;
    if (hour === 9 && _lastDailyKey !== dayKey) {
      _lastDailyKey = dayKey;
      await postCron('/api/retention/send');
      // 毎日呼び、週キーの台帳で月曜の初回送信と翌日以降の失敗再試行を両立する。
      await postCron('/api/digest/send');
    }
  }
  setInterval(maybeDaily, 30 * 60 * 1000); // 30分ごとに判定
});
