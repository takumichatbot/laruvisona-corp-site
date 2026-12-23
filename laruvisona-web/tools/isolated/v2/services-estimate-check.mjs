#!/usr/bin/env node
/*
  /services の見積もりの試算：「この内容で相談する（無料）」で、選んだ内容が、下のお問い合わせフォーム（larubot.tokyo の埋め込み）の
  「お問い合わせ内容」に入る形になること（larubot の引数 laru_message。2026-12-23・larubot 側の「Web の返事 02」）。
    HP を立てて（NEXT_PUBLIC_LARUBOT_FORM_ID が要る）：  node tools/isolated/v2/services-estimate-check.mjs [--api http://127.0.0.1:3330]
  larubot.tokyo へは、つながない（フォームの読み込みは、ここで止めて、URL だけを見る）。本番には一切つながない。
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const API = arg('--api', process.env.API ?? 'http://127.0.0.1:3330');
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'estimate'); fs.mkdirSync(OUT, { recursive: true });
let good = 0; const ng = [];
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };

const b = await chromium.launch();
for (const [name, viewport] of [['パソコン', { width: 1280, height: 900 }], ['スマホ', { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport, locale: 'ja-JP', isMobile: name === 'スマホ', hasTouch: name === 'スマホ', reducedMotion: 'reduce' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  const p = await ctx.newPage(); p.setDefaultTimeout(20000);
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  // フォーム（larubot.tokyo）の読み込みは、ここで止める。開こうとした URL と、こちらのサーバーへ送ったものを覚える
  const formLoads = []; const posts = [];
  await ctx.route(/^https:\/\/larubot\.tokyo\//, (r) => {
    const u = new URL(r.request().url());
    if (!u.pathname.startsWith('/f/')) return r.abort();   // チャットの窓などは、ここでは読み込まない
    formLoads.push(u.href);
    return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>form</title><p>フォーム（確かめ用の代わり）</p>' });
  });
  await ctx.route(/fonts\.g|googletagmanager|google-analytics|cdnjs\.cloudflare\.com/, (r) => r.abort());
  p.on('request', (r) => { if (r.method() !== 'GET' && r.url().startsWith(API)) posts.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  const check = async (title, fn) => { try { await fn(); good++; console.log(`OK｜${name}：${title}`); } catch (e) { ng.push(`${name}：${title}`); console.log(`NG｜${name}：${title}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => undefined); } };
  const frame = () => p.locator('iframe[title="お問い合わせフォーム"]');
  const message = async () => new URL(await frame().getAttribute('src')).searchParams.get('laru_message');
  const press = async () => { await p.locator('#estimate-result a[href="#contact"]').click(); await p.waitForTimeout(500); };

  await p.goto(`${API}/services`, { waitUntil: 'domcontentloaded' });
  await p.locator('#estimate').scrollIntoViewIfNeeded();
  await p.waitForTimeout(1200);

  await check('料金の一覧：金額と、大きさで金額がどう変わるかが、試算と同じ数字で書いてある', async () => {
    const cards = (await p.locator('#services').innerText()).replace(/\s+/g, ' ');
    for (const t of ['¥120,000〜', '¥40,000〜', '直す所 1か所ごとの金額です', '原因調査のみは ¥25,000', '¥250,000〜', '6ページ目からは、1ページ ¥50,000〜', '¥400,000〜', '2画面まで。 3画面目からは、1画面 ¥200,000〜', '¥1,200,000〜', '6画面まで。 7画面目からは、1画面 ¥200,000〜', 'まずは1画面・2週間 ¥200,000〜', '月額 ¥25,000〜']) is(cards.includes(t), `一覧に「${t}」が無い`);
    for (const old of ['¥150,000', '¥300,000', '¥500,000', '¥1,500,000', '¥30,000']) is(!cards.includes(old), `前の金額「${old}」が残っている`);
    await p.locator('#services').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${name === 'スマホ' ? 'sp' : 'pc'}-0-cards.png`, fullPage: false });
  });

  await check('初めは、ふつうのフォーム（引数なし）。試算の説明に、いつ送られるかが書いてある', async () => {
    const src = await frame().getAttribute('src');
    is(/^https:\/\/larubot\.tokyo\/f\/[A-Za-z0-9_-]+$/.test(src), `フォームの URL：${src}`);
    is((await p.locator('#estimate').innerText()).includes('選んだ内容は、「この内容で相談する」を押すまで、どこにも送られません。'), '説明の文');
    eq(await p.getByTestId('estimate-carry').count(), 0, '試算の箱は、まだ無い');
  });

  let firstText = '';
  await check('相談のボタン：選んだ内容が、フォームの「お問い合わせ内容」に入る形で開き直す。問い合わせ欄へ移る', async () => {
    await p.locator('input[name="estimate-kind"]').nth(2).check({ force: true });   // ホームページを作りたい・作り直したい
    for (let i = 0; i < 3; i++) await p.locator('button[aria-label="1 つ増やす"]').click();   // 5 → 8 ページ
    const result = await p.locator('#estimate-result').innerText();
    is(result.includes('押すと、選んだ内容を下のお問い合わせフォームに入れます。'), 'ボタンの下の説明');
    // 大きさで金額を足す（2026-12-24）：5 ページまで ¥250,000、6 ページ目から 1 ページ ¥50,000
    is(/¥400,000〜/.test(result) && result.includes('6 ページ目から 1 ページ ¥50,000 × 3 ページ'), `8 ページの目安と、その出どころ：${result.replace(/\s+/g, ' ').slice(0, 300)}`);
    const before = formLoads.length;
    await press();
    firstText = await message();
    is(firstText && firstText.startsWith('【試算の内容】laruvisona.jp/services\n') && firstText.includes('ページの数：8 ページ') && /目安：¥400,000〜（税別）/.test(firstText), `入る文：${firstText}`);
    is(Array.from(firstText).length <= 500, '500 字まで');
    eq(formLoads.length, before + 1, 'フォームを開き直すのは 1 回');
    is(new URL(formLoads.at(-1)).searchParams.get('laru_message') === firstText, '開いた URL の引数');
    const box = p.getByTestId('estimate-carry');
    is((await box.locator('pre').innerText()) === firstText, '箱に出す文と、フォームに入れる文が同じ');
    is((await box.innerText()).includes('下のフォームの「お問い合わせ内容」に、この内容を入れました。'), '入れたことを伝える');
    is(!(await box.innerText()).includes('開き直しました'), '初めは、開き直しの知らせを出さない');
    is(new URL(p.url()).hash === '#contact', `移る先：${p.url()}`);
    is(!new URL(p.url()).search, 'このページの URL には、何も足さない');
    await p.screenshot({ path: `${OUT}/${name === 'スマホ' ? 'sp' : 'pc'}-1-carry.png` });
  });

  await check('同じ内容で押し直しても、フォームは開き直さない（入力していた文字を消さない）', async () => {
    const before = formLoads.length;
    await press(); await press();
    eq(formLoads.length, before, '開き直しの回数');
    eq(await message(), firstText, '入っている文');
  });

  await check('選び直して押すと、新しい内容で開き直し、入力が消えることを伝える', async () => {
    await p.locator('button[aria-label="1 つ増やす"]').click();   // 9 ページ
    const before = formLoads.length;
    await press();
    const next = await message();
    is(next !== firstText && next.includes('ページの数：9 ページ'), `入る文：${next}`);
    eq(formLoads.length, before + 1, '開き直すのは 1 回');
    is((await p.getByTestId('estimate-carry').innerText()).includes('選び直した内容で、フォームを開き直しました。入力していた文字があれば、もう一度お願いします。'), '開き直しの知らせ');
  });

  await check('写す・メールの道も残っている。こちらのサーバーへは、何も送っていない。よこにはみ出さない', async () => {
    const box = p.getByTestId('estimate-carry');
    await box.getByRole('button', { name: 'この内容を写す' }).click(); await p.waitForTimeout(300);
    is((await box.innerText()).includes('写しました'), '写したことを伝える');
    const mail = await box.getByRole('link', { name: 'メールで送る' }).getAttribute('href');
    is(mail.startsWith('mailto:info@laruvisona.jp?subject=') && decodeURIComponent(mail).includes('ページの数：9 ページ'), `メール：${mail.slice(0, 80)}`);
    eq(posts, [], 'GET のほかの通信');
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    is(over <= 0, `よこにはみ出す（${over}px）`);
    eq(errors, [], '画面のエラー');
  });
  await ctx.close();
}
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
