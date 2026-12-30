#!/usr/bin/env node
/*
  いろいろな幅で、文字が 1 文字ずつの縦の列につぶれていないか・横にはみ出していないか（2026-12-28）
  見積もりシミュレーターの見出しが、390px では正しく、オーナーの iPhone（440px）では 1 文字ずつ縦に折れていた。よくある 1 つの幅だけでは見つからない
    HP を立てて： node tools/isolated/v2/widths-check.mjs [--api http://127.0.0.1:3330] [--pages /,/services]
    管理画面も（見本の人でログインして開く）： --login
*/
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const API = arg('--api', process.env.API ?? 'http://127.0.0.1:3330'), OUT = process.env.OUT ?? '/tmp/laru-web-check/widths'; fs.mkdirSync(OUT, { recursive: true });
const LOGIN = process.argv.includes('--login');
const MANAGE = 'dashboard,affiliate,studio?new=1,contacts,crm,booking/schedule,orders,shop,loyalty,members,newsletter,sequences,seo,analytics,heatmap,ab-test,translate,popups,blog,calendar,settings,domains,partner,larubot-logs'.split(',').map((x) => `/laruHP/${x}`).join(',');
const PAGES = (arg('--pages', '') || (LOGIN ? MANAGE : '') || '/,/services,/company,/laruHP,/laruHP/plans,/laruHP/tokusho,/laruHP/terms,/laruHP/faq,/laruHP/guide,/laruHP/simulator,/laruHP/demo,/laruHP/contact,/laruHP/affiliate,/blog').split(',');
const WIDTHS = [320, 360, 375, 390, 402, 414, 430, 440, 480, 540, 600, 680, 768, 834, 1024, 1180, 1366];
/** 1〜2 文字ぶんの幅に、3 行より多く折れている文字（縦の列につぶれている）・10 字までのリンクやボタンの名前が途中で折れている（「開発実／績」）・横のはみ出し */
const look = () => {
  const out = [], seen = new Set();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = n.textContent.replace(/\s+/g, ' ').trim(), el = n.parentElement;
    if (text.length < 5 || !el || seen.has(el) || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'OPTION'].includes(el.tagName)) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || !el.checkVisibility?.({ opacityProperty: false }) || s.writingMode !== 'horizontal-tb') continue;
    const r = document.createRange(); r.selectNodeContents(n); const box = [...r.getClientRects()].filter((x) => x.width > 0.5 && x.height > 1), size = parseFloat(s.fontSize) || 16;
    if (!box.length || box.length < 4) continue;
    const wide = Math.max(...box.map((x) => x.width)); if (wide >= size * 2.6) continue;
    seen.add(el); out.push(`${el.tagName.toLowerCase()}「${text.slice(0, 18)}」幅 ${Math.round(wide)}px・${box.length} 行`);
  }
  for (const el of document.querySelectorAll('a, button')) {
    const text = el.textContent.replace(/\s+/g, ' ').trim(); if (text.length < 2 || text.length > 10 || el.childElementCount || !el.checkVisibility?.() || [...el.parentElement.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim())) continue; // 文の中のリンクは、折れてよい
    const r = document.createRange(); r.selectNodeContents(el); const box = [...r.getClientRects()].filter((x) => x.width > 0.5 && x.height > 1).sort((a, z) => a.top - z.top), size = parseFloat(getComputedStyle(el).fontSize) || 16;
    let rows = 1; for (let i = 1; i < box.length; i++) if (box[i].top - box[i - 1].top > size * 0.8) rows++;
    if (rows > 1 && (text.length <= 6 || box.at(-1).width < size * 2.6)) out.push( // 「独自ドメイン／を設定」のような、意味の切れ目で 2 行になるカードは、よい
      `${el.tagName.toLowerCase()}「${text}」が ${rows} 行に折れる`);
  }
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  return { squeezed: out.slice(0, 6), over };
};
const b = await chromium.launch(), bad = []; let seen = 0, storageState;
if (LOGIN) {
  const ctx = await b.newContext({ locale: 'ja-JP' }), p = await ctx.newPage(); await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
  if (await p.locator('input[type="password"]').count()) { await p.locator('input[name="email"], input[type="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"], input[type="submit"]').first().click(); }
  await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 60_000 }); storageState = await ctx.storageState(); await ctx.close();
}
for (const page of PAGES) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ja-JP', reducedMotion: 'reduce', ...(storageState ? { storageState } : {}) }), p = await ctx.newPage(); p.setDefaultTimeout(40_000);
  await p.route(/google|clarity|fonts\.|larubot\.tokyo|unsplash/, (r) => r.abort());
  const res = await p.goto(API + page, { waitUntil: 'domcontentloaded' }).catch(() => null);
  if (!res || res.status() >= 400) { console.log(`—｜${page}｜開けない（${res?.status() ?? 'x'}）`); await ctx.close(); continue; }
  await p.waitForTimeout(LOGIN ? 3000 : 1200);
  const lines = [];
  for (const width of WIDTHS) {
    await p.setViewportSize({ width, height: 900 }); await p.waitForTimeout(180); seen++;
    const r = await p.evaluate(look); if (!r.squeezed.length && r.over <= 1) continue;
    lines.push(`${width}px：${[...r.squeezed, ...(r.over > 1 ? [`横に ${r.over}px はみ出す`] : [])].join('／')}`); if (lines.length === 1) await p.screenshot({ path: `${OUT}/ng${page.replace(/\W+/g, '-')}-${width}.png`, fullPage: false });
  }
  if (lines.length) { bad.push(page); console.log(`NG｜${page}\n    ${lines.join('\n    ')}`); } else console.log(`OK｜${page}`);
  await ctx.close();
}
await b.close();
console.log(`\n${PAGES.length - bad.length} OK／${bad.length} NG（${seen} とおり）${bad.length ? `：${bad.join('、')}` : ''}`);
process.exit(bad.length ? 1 : 0);
