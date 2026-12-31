#!/usr/bin/env node
/*
  Web の制作スタジオ：問い合わせの節の「届け方」（メールで受け取る・LARUbot とつなぐ）と「入れてもらう項目」（2026-12-27）。
    isolated-v2.sh api-start（ふつうの形）→  node tools/isolated/v2/web-form-check.mjs
  新しいサイトを作る → 項目を足す（完成像に出る）→ 保存 → つなぐ → 保存すると、LARUbot の画面を開けて、完成像がつないだ形になる → 戻す → 片付け
  https://larubot.tokyo への通信は、ブラウザの中で偽物の larubot へ振り替える。写真は OUT（既定：/tmp/laru-web-check/form）
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330', BOT = 'http://127.0.0.1:9810';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'form'); fs.mkdirSync(OUT, { recursive: true });
const NAME = 'あおぞら工務店 フォーム';
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(typeof m === 'string' ? m : JSON.stringify(m)); };
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.route('https://larubot.tokyo/**', async (r) => { const q = r.request(), u = new URL(q.url()); const x = await fetch(BOT + u.pathname + u.search, { method: q.method() }).catch(() => null); return x ? r.fulfill({ status: x.status, headers: Object.fromEntries(x.headers), body: Buffer.from(await x.arrayBuffer()) }) : r.abort(); });
const p = await ctx.newPage(); p.setDefaultTimeout(60000); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const own = () => p.evaluate(async () => (await (await fetch('/api/sites')).json()).sites);
for (const x of await own()) if (x.name === NAME) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id);
const frame = () => p.locator('iframe').first().contentFrame();
const box = p.locator('[data-contact-delivery]'), save = async () => { await p.getByRole('button', { name: '保存', exact: true }).click(); await p.waitForTimeout(150); await p.getByText(/^\d+:\d+ に保存$/).first().waitFor({ timeout: 30000 }); };
const data = async () => { const s = (await own()).find((x) => x.name === NAME); const j = await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i}`)).json()).site, s.id); return { id: s.id, contact: j.blocks_json.pages[0].blocks.find((x) => x.type === 'contact').data }; };
const openContact = async () => { await p.locator('.se-blocks button, .se-blocks [role="button"]').filter({ hasText: 'お問い合わせ' }).first().click(); await box.waitFor(); };

await check('新しいサイト：問い合わせの節を開くと、いちばん上に「届け方」。保存するまでは「メールで受け取る」だけ', async () => {
  await p.goto(`${API}/laruHP/studio?new=1`); await p.locator('.ls-industry-pills button', { hasText: '工事' }).first().click();
  await p.locator('input[autocomplete="organization"], .ls-field input').first().fill(NAME); await p.locator('button', { hasText: '雰囲気を選ぶ' }).click();
  await p.locator('.ls-mood-controls button[type="button"]', { hasText: /この|見せ方で|はじめる|編集/ }).last().click(); await p.locator('.se-add-block').waitFor();
  if (!(await p.locator('.se-blocks').getByText('お問い合わせ').count())) { await p.locator('.se-add-block').click(); await p.locator('.se-add-option', { hasText: 'お問い合わせ' }).first().click(); await p.waitForTimeout(500); }
  await openContact(); is(await box.locator('input[type="radio"]').count() === 1 && await box.locator('input[value="mail"]').isChecked(), 'はじめは、メールだけ'); is((await box.innerText()).includes('サイトを保存すると'), await box.innerText());
});

await check('項目を足す：いまの 4 つが並んでいて、足した「1 つ選ぶ」が、選ぶものつきで完成像に出る', async () => {
  const labels = () => p.locator('[data-field-path^="items."][data-field-path$=".label"] input').evaluateAll((xs) => xs.map((x) => x.value)); is((await labels()).join() === 'お名前,メールアドレス,電話番号,お問い合わせ内容', await labels());
  await p.locator('[data-field-key="items"] button', { hasText: '＋ 追加する' }).click(); const at = (k) => p.locator(`[data-field-path="items.4.${k}"]`);
  await at('label').locator('input').fill('希望の工事'); is(await at('choices').count() === 0, '1 行の文には「選ぶもの」を出さない'); await at('type').locator('select').selectOption('radio'); await at('choices').locator('textarea').fill('外壁\n屋根'); await at('required').locator('input').check();
  await frame().getByText('屋根', { exact: true }).waitFor(); is(await frame().locator('.lhp-form legend', { hasText: '希望の工事' }).count() === 1, '見出し'); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/1-own-items.png` });
  await p.locator('.se-settings-body').evaluate((e) => { e.scrollTop = 0; }); await p.screenshot({ path: `${OUT}/2-mail.png` });
});

await check('保存すると「LARUbot とつなぐ」も選べる。届け先が出る', async () => {
  await save(); await box.locator('input[value="larubot"]').waitFor(); is(/届け先：\s*\S+@/.test(await box.innerText()), await box.innerText()); const d = await data(); is(d.contact.items.length === 5 && !('via' in d.contact), d.contact);
});

await check('つなぐ：保存するとつながって、受付とお返事の画面を開ける。項目の欄はしまう。完成像は、つないだ形になる', async () => {
  await box.locator('input[value="larubot"]').check(); await box.getByText('保存すると、つながります。').waitFor({ timeout: 5000 }); is(await p.locator('[data-field-key="items"]').count() === 0, '項目の欄');
  await save(); await box.getByText('LARUbot とつながっています。').waitFor({ timeout: 30000 }); is((await box.innerText()).includes('サイトを公開すると、受け付けが始まります。'), await box.innerText());
  const links = await box.locator('[data-link-state] a').evaluateAll((xs) => xs.map((x) => `${x.textContent}|${x.href}|${x.target}`)); is(links.length === 2 && links[0].startsWith('フォームの受付を見る|https://larubot.tokyo/crm/webforms/inbox|_blank') && /^項目・自動のお返事などを直す\|https:\/\/larubot\.tokyo\/crm\/webforms\/open\/[\w-]+\|_blank$/.test(links[1]), links);
  const f = (await (await fetch(`${BOT}/__test/site-forms`)).json()).forms.at(-1); is(f.def.title === `お問い合わせ（${NAME}）` && f.def.fields.length === 5 && f.active === false, f.def);
  await frame().locator('laru-form').waitFor(); await p.waitForTimeout(1500); is(await frame().locator('laru-form').evaluate((e) => /これは見本です/.test(e.shadowRoot.textContent) && /by LARU/.test(e.shadowRoot.textContent) && e.shadowRoot.querySelectorAll('form').length === 1), '完成像の見本'); is(await frame().locator('#lhp-form-contact').isHidden(), 'HP の欄はしまう');
  await frame().locator('laru-form').scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/3-linked.png` });
});

await check('「by LARU」を消す・ボタンの文字は、すぐ完成像に出る。LARUbot で直した項目も、読み直すと出る', async () => {
  const st = await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i.id}/form?block=${encodeURIComponent(i.b)}`)).json()), { id: (await data()).id, b: await frame().locator('[data-lhp-laru-preview]').getAttribute('data-lhp-laru-preview') }); is(st.available && st.form && st.notify, st);
  const cb = box.locator('input[type="checkbox"]'); if (await cb.isDisabled()) { is(!st.paid && (await box.innerText()).includes('有料プランの方が選べます'), '契約の無い会社'); } else { await cb.check(); await p.waitForTimeout(1500); is(await frame().locator('laru-form').evaluate((e) => !/by LARU/.test(e.shadowRoot.textContent)), '名前が消えない'); }
  await p.locator('[data-field-key="buttonText"] input').fill('見積もりを頼む'); await p.waitForTimeout(1500); is(await frame().locator('laru-form').evaluate((e) => e.shadowRoot.querySelector('button').textContent.includes('見積もりを頼む')), 'ボタンの文字');
  const s = await (await fetch(`${BOT}/__test/site-forms`)).json(), f = s.forms.at(-1); await fetch(`${BOT}/__test/site-forms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ edit: { cid: f.cid, ref: f.ref, fields: [...f.def.fields.map((x) => (x.key === 'message' ? { ...x, label: 'ご相談' } : x)), { key: 'n1', type: 'file', label: '図面' }] } }) });
  await save(); await p.waitForTimeout(2500); is(await frame().locator('laru-form').evaluate((e) => /ご相談/.test(e.shadowRoot.textContent) && /図面/.test(e.shadowRoot.textContent)), 'LARUbot で直した項目');
});

await check('メールで受け取る形に戻す：LARUbot で直した項目が入る。入れられない「図面」は、そのことを言う。すぐ戻せば、もとのつながりのまま', async () => {
  const was = (await data()).contact.viaAt; await box.locator('input[value="mail"]').check(); await p.getByText('「図面」は、ふつうのフォームには入れられない').waitFor(); const labels = await p.locator('[data-field-path^="items."][data-field-path$=".label"] input').evaluateAll((xs) => xs.map((x) => x.value)); is(labels.join() === 'お名前,メールアドレス,電話番号,ご相談,希望の工事', labels);
  await p.waitForTimeout(1500); await frame().locator('.lhp-form-label', { hasText: 'ご相談' }).waitFor(); is(await frame().locator('laru-form').count() === 0, '完成像は HP の欄'); await box.locator('input[value="larubot"]').check(); await save(); is((await data()).contact.viaAt === was, '印が替わった'); await p.waitForTimeout(1500); is((await (await fetch(`${BOT}/__test/site-forms`)).json()).forms.at(-1).def.fields.some((x) => x.type === 'file'), '図面が消えた');
});

await check('「問い合わせ」の画面を開ける・画面のエラーは無い。片付け', async () => {
  await p.goto(`${API}/laruHP/contacts`); await p.getByRole('heading', { name: '問い合わせ' }).first().waitFor(); is(errors.length === 0, errors); for (const x of await own()) if (x.name === NAME) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id);
});
await b.close();
console.log(`== ${good} OK / ${ng.length} NG`); process.exit(ng.length ? 1 : 0);
