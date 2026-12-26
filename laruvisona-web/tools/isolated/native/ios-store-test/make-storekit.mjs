#!/usr/bin/env node
/*
  手元の StoreKit の試験で使う商品の一覧（Laru.storekit）を、アプリの商品の一覧（mobile/src/billing-catalog.ts）から作る。2026-12-22
  値段は App Store に登録した日本の値段（mobile/src/store-sample.ts と同じ）。本物の App Store には何もしない
    node --import ./tests/_resolve-ts.mjs tools/isolated/native/ios-store-test/make-storekit.mjs   … この場所の Laru.storekit に書き出す（laruvisona-web で）
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOBILE = path.join(HERE, '..', '..', '..', '..', 'mobile', 'src');
const { PLANS, OPTIONS, EXTRAS, NUMBER_FEE, SERVICE_INFO } = await import(path.join(MOBILE, 'billing-catalog.ts'));
const sample = fs.readFileSync(path.join(MOBILE, 'store-sample.ts'), 'utf8');
const YEN = Object.fromEntries([...sample.slice(sample.indexOf('const YEN'), sample.indexOf('};', sample.indexOf('const YEN'))).matchAll(/'([a-z0-9_.]+)': (\d+)/g)].map((m) => [m[1], m[2]]));
const keyOf = (id) => id.replace(/^jp\.laruvisona\.laru\./, '').replace(/\.monthly$/, '');
let n = 6846000000; const id = () => String(++n);
const words = (d, product) => [{ description: d.lead.slice(0, 55), displayName: `${product} ${d.name}`.slice(0, 35), locale: 'ja' }];
const price = (d) => { const p = YEN[keyOf(d.apple)]; if (!p) throw new Error(`値段が無い：${d.apple}`); return p; };

/** App Store と同じ分け方：サービスごとに 1 つ・発信のオプションで 1 つ・ほかのオプションは 1 つずつ。groupNumber は 1 がいちばん上（高いもの） */
const groups = [];
const group = (name, items, product) => {
  const gid = id();
  const sorted = [...items].sort((a, b) => Number(price(b)) - Number(price(a)));
  groups.push({ id: gid, localizations: [], name, subscriptions: sorted.map((d, i) => ({
    adHocOffers: [], codeOffers: [], displayPrice: price(d), familyShareable: false, groupNumber: i + 1, internalID: id(), introductoryOffer: null,
    localizations: words(d, product), productID: d.apple, recurringSubscriptionPeriod: 'P1M', referenceName: `${product} ${d.name}`, subscriptionGroupID: gid, type: 'RecurringSubscription', winbackOffers: [],
  })) });
};
for (const s of ['hp', 'bot', 'seo', 'call']) group(SERVICE_INFO[s].product, PLANS.filter((d) => d.service === s), SERVICE_INFO[s].product);
group('LARU CALL 発信のオプション', OPTIONS.filter((d) => d.group === 'outbound'), 'LARU CALL');
for (const d of OPTIONS.filter((x) => !x.group)) group(`LARU CALL ${d.name}`, [d], 'LARU CALL');

const out = {
  appPolicies: { eula: '', policies: [{ locale: 'ja', policyText: '', policyURL: '' }] },
  identifier: 'LARU2026', nonRenewingSubscriptions: [],
  products: [...EXTRAS, NUMBER_FEE].map((d) => ({ displayPrice: price(d), familyShareable: false, internalID: id(), localizations: words(d, 'LARU CALL'), productID: d.apple, referenceName: `LARU CALL ${d.name}`, type: 'Consumable' })),
  settings: { _failTransactionsEnabled: false, _locale: 'ja', _storefront: 'JPN', _storeKitErrors: [] },
  subscriptionGroups: groups, version: { major: 4, minor: 0 },
};
fs.writeFileSync(path.join(HERE, 'Laru.storekit'), `${JSON.stringify(out, null, 2)}\n`);
console.log(`Laru.storekit：定期購入 ${groups.reduce((a, g) => a + g.subscriptions.length, 0)}・まとまり ${groups.length}・1 回きりの商品 ${out.products.length}`);
