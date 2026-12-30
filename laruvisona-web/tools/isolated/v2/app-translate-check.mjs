#!/usr/bin/env node
/*
  アプリ：多言語翻訳を、画面から通す（偽物の Claude：fake-anthropic.mjs を立て、LARUHP_V2_FAKE_ANTHROPIC=1 で api-start）
  隔離環境 v2（tools/isolated/v2/isolated-v2.sh の start・api-start）と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。2026-12-22
    node tools/isolated/v2/app-translate-check.mjs
  本番には一切つながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810'; const A = 'http://127.0.0.1:9840/__test'; const HP = 'http://127.0.0.1:3330';
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'translate') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + extra)); if (!cond) fails.push(name); };
// 訳すサイト（公開中・独自ドメインつき）が無ければ作る
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..'); console.log(execFileSync('node', ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/v2/seed-sample-site.mjs'], { cwd: ROOT, encoding: 'utf8' }).trim());
await post(`${L}/__test/reset`, {}); await post(`${L}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await post(`${L}/__test/app-screens`, { enabled: true, examples: 'reply32' }); await post(A, {});
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(20000); await p.addInitScript(() => { new MutationObserver(() => document.querySelector('[data-testid="ai-yes"]')?.click()).observe(document, { childList: true, subtree: true }); });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(300); };
await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]'); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await settle();
await p.click('nav.tabbar button[data-tab="hp"]'); await settle();
{ const list = p.locator('[data-list="clients"] button').first(); if (await list.count()) { await list.click(); await settle(); } }   // サイトが 2 つ以上の会社は、一覧が先（いちばん新しく直したサイトが先頭）
await p.locator('main button', { hasText: '多言語翻訳' }).first().click(); await settle(); await p.screenshot({ path: `${OUT}1.png` });
const row = () => p.locator('main button', { hasText: 'English' }).first();
const run = async () => { await row().click(); await p.click('[data-testid="confirm-ok"]'); await p.waitForSelector('[data-testid="toast"]', { timeout: 60000 }); const t = await p.locator('[data-testid="toast"]').innerText(); await settle(); return t; };
const t0 = Date.now(); const m1 = await run(); console.log('   ', m1, `${Date.now() - t0}ms`, JSON.stringify(await (await fetch(A)).json())); ok('英語へ翻訳できる', /英語に訳しました（\d+件）/.test(m1), m1);
await p.screenshot({ path: `${OUT}2.png`, fullPage: true }); const body = await p.locator('main').innerText(); ok('翻訳のあとの見本と、言語別の URL が出る', /\[English\]/.test(body) && /lang=en/.test(body), body.slice(0, 300));
const url = (/https?:\/\/\S+lang=en/.exec(body) ?? [])[0] ?? ''; console.log('    URL', url);
// 公開ページ（独自ドメインの Host で、手元の HP サービスから読む）
const page = (query) => new Promise((done, bad) => { http.get({ host: '127.0.0.1', port: new URL(HP).port, path: `/${query}`, headers: { Host: new URL(url).host } }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => done(t)); }).on('error', bad); });
// 文の中の改行（<br>）では切らない（訳は、1 つの文としてまとめて付く）。下に並ぶ「日本語・English…」の行き来のリンクは、訳すものではない
const texts = (h) => h.replace(/<nav[^>]*data-lhp-langs[\s\S]*?<\/nav>/gi, '').replace(/<(script|style|textarea)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, ' ').split(/<[^>]*>/).map((x) => x.trim()).filter((x) => /[ぁ-んァ-ヶ一-龠]/.test(x));
const en = await page('?lang=en'); const left = texts(en).filter((x) => !x.includes('[English]'));
ok(`公開ページ（?lang=en）で、日本語の文が残らない（${texts(await page('')).length} 文）`, texts(en).length > 0 && left.length === 0, left.slice(0, 6).join(' / '));
ok('題名も訳に替わる', /<title>\[English\]/.test(en), (/<title>[^<]*/.exec(en) ?? [''])[0]);
await post(A, { drop: '2' }); const m2 = await run(); console.log('   ', m2, JSON.stringify(await (await fetch(A)).json())); ok('もう一度押す（全部そろっている）：訳し直す。1 つ抜けても、頼み直してそろう', /英語に訳しました/.test(m2), m2);
await post(A, { fail: 1 }); await row().click(); await p.click('[data-testid="confirm-ok"]'); await p.waitForTimeout(6000); const bad = await p.locator('body').innerText(); ok('AI に断られたら、わけが出る（前の訳は残る）', /接続に失敗しました|できませんでした/.test(bad) && /lang=en/.test(bad), bad.slice(0, 400)); await p.screenshot({ path: `${OUT}3.png` });
await b.close(); console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK'); process.exit(fails.length ? 1 : 0);
