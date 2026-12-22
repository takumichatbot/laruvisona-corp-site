/*
  HP のサーバーの「アプリ内課金の口」の替え玉（hp-replay.mjs の --store）。Mac の手元の StoreKit の試験（ios-store-test）で使う。2026-12-22
  ・買う前の確かめ（intent）・取引の受け取り（store/apple）・契約の様子（account/status）だけを、本物と同じ形で返す
  ・署名は確かめない（手元の StoreKit の試験の取引は、App Store の署名ではない）。届いた取引と更新の情報は、そのまま控えに残す
    （控え：--store-file。あとで隔離環境の本物の HP のサーバーへ渡して、受け取れる形かを確かめる）
*/
import fs from 'node:fs';

export const TEST_ACCOUNT_TOKEN = '11111111-2222-4333-8444-555555555555';
const payload = (jws) => { try { return JSON.parse(Buffer.from(String(jws).split('.')[1], 'base64url').toString('utf8')); } catch { return null; } };
/** 同時に 1 つだけのまとまり（App Store の定期購入のグループと同じ分け方） */
const slotOf = (id) => { const [svc, item] = id.replace(/^jp\.laruvisona\.laru\./, '').split('.'); return svc !== 'call_option' ? svc : /^(followcall|sales_call)/.test(item) ? 'outbound' : item; };

export function createStoreStandIn({ file, base }) {
  const subs = new Map();   // まとまり → { productId, end, on, revoked }
  const kept = [];
  const json = (o, status = 200) => ({ status, type: 'application/json', text: JSON.stringify(o) });
  const usable = (x) => !!x && !x.revoked && x.end > Date.now();
  return {
    kept,
    /** 替え玉が答える要求なら答え、そうでなければ null */
    handle(method, pathname, raw) {
      if (method === 'POST' && pathname === '/api/laru/store/intent') {
        const b = JSON.parse(raw || '{}');
        return json({ allowed: true, reason: usable(subs.get(slotOf(b.product_id ?? ''))) ? 'change_in_store' : 'ok', account_token: TEST_ACCOUNT_TOKEN });
      }
      if (method === 'POST' && pathname === '/api/laru/store/apple') {
        const b = JSON.parse(raw || '{}'); const tx = payload(b.transaction); const renewal = b.renewal ? payload(b.renewal) : null;
        if (!tx) return json({ error: 'invalid_request' }, 400);
        kept.push({ at: new Date().toISOString(), transaction: b.transaction, renewal: b.renewal ?? null, tx, renewalInfo: renewal });
        if (file) fs.writeFileSync(file, `${JSON.stringify(kept, null, 1)}\n`);
        if (tx.type === 'Consumable') return json({ kind: 'credits', sent: true, left: 88, error: null });
        const old = subs.get(slotOf(tx.productId));
        if (!old || (tx.expiresDate ?? 0) >= old.end) subs.set(slotOf(tx.productId), { productId: tx.productId, end: tx.expiresDate ?? 0, on: renewal ? renewal.autoRenewStatus === 1 : old?.on ?? true, revoked: !!tx.revocationDate });
        return json({ kind: 'subscription', state: tx.revocationDate ? 'revoked' : 'active', period_end: tx.expiresDate ? new Date(tx.expiresDate).toISOString() : null, sent: true, error: null });
      }
      if (method === 'GET' && pathname === '/api/account/status') {
        const hp = subs.get('hp'); const plan = hp?.productId.replace(/^jp\.laruvisona\.laru\.hp\./, '').replace(/\.monthly$/, '').replaceAll('_', '-') ?? null;
        return json({ ...base, ...(usable(hp) ? { plan, effective_plan: plan, subscription_status: 'active', billing_source: 'app_store', contract_ends_at: new Date(hp.end).toISOString(), auto_renew: hp.on }
          : { plan, effective_plan: 'free', subscription_status: hp ? 'canceled' : null, billing_source: hp ? 'app_store' : null, contract_ends_at: null, auto_renew: null }) });
      }
      return null;
    },
  };
}
