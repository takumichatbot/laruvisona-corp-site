#!/usr/bin/env node
/*
  本物の FCM へ、サーバーと同じ送り方で通知を 1 通送る（2026-12-25）。Android の通知の確かめ（laru-android-push.mjs）から使う。
    ・送り手は、本番のサーバーと同じコード（lib/app-push-senders.ts の fcmSender）。中身の形・鍵の使い方が、本物の FCM で通ることを見る
    ・宛先は、エミュレーターの登録（hp-replay.mjs の --push が置いたファイルの token）だけ。お客さまの端末へは送らない
    ・鍵（サービスアカウントの JSON）は、ファイルから読むだけ。表示しない・書き出さない

    （laruvisona-web で）node --import ./tests/_resolve-ts.mjs tools/isolated/native/fcm-send-test.mjs \
        --key <サービスアカウントの JSON> --token-file <登録の控え> --title <見出し> --body <本文> --url </laru/call>

  終わりの 1 行：sent・unregistered（その登録は、もう無い）・error:<状態の番号と理由>。終了コードは sent と unregistered が 0
*/
import fs from 'node:fs';
import { fcmConfig, fcmSender } from '../../../lib/app-push-senders.ts';

const arg = (n, d = '') => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const keyFile = arg('key'), tokenFile = arg('token-file'), token0 = arg('token');
if (!keyFile || (!tokenFile && !token0)) { console.error('--key と --token-file が要ります'); process.exit(2); }
let token = token0;
if (!token) { const t = JSON.parse(fs.readFileSync(tokenFile, 'utf8')); token = t.token ?? t.removed ?? ''; }
if (!token) { console.log('error:no_token'); process.exit(1); }
const cfg = fcmConfig({ FCM_SERVICE_ACCOUNT_JSON: fs.readFileSync(keyFile, 'utf8') });
if (!cfg) { console.log('error:key_unreadable'); process.exit(1); }
try {
  const r = await fcmSender(cfg)({ token, platform: 'android' }, { title: arg('title', 'LARU'), body: arg('body', 'テストの通知です'), url: arg('url', '/laru/call') });
  console.log(r);
} catch (e) {
  console.log(`error:${e instanceof Error ? e.message.slice(0, 120) : 'unknown'}`); process.exit(1);
}
