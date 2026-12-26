#!/usr/bin/env node
/*
  紹介ページ（/app）を SNS・メールで共有したときの画像（1200×630）を、ページのいちばん上の場面から作る。2026-12-26
    （手元で next dev を立てて）node tools/laru-app-page/og.mjs http://localhost:3111   → public/laru-app/og.jpg
  場面の時刻は ?t=（開発のときだけ効く）で止める。文字・色・スマートフォンは、ページと同じもの
*/
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const { chromium } = req('playwright'); const sharp = req('sharp');
const base = process.argv[2] || 'http://localhost:3111';
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const p = await (await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2, locale: 'ja-JP' })).newPage();
await p.route(/larubot\.tokyo|googletagmanager|google-analytics/, (r) => r.abort());
await p.addInitScript(() => { const s = document.createElement('style'); s.textContent = `nextjs-portal,.la-top,.la-hero-get,.la-pause,.la-hero-lead{display:none!important}
.la-hero-in{min-height:630px!important;padding:0!important;width:1056px!important;grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr)!important;gap:0!important}
.la-hero-phone{width:262px!important;translate:0 -14px}.la-id{margin-bottom:34px!important}.la-id img{width:84px!important;height:84px!important;border-radius:20px!important}.la-id b{font-size:27px!important}.la-id span{font-size:18px!important;margin-top:6px!important}
.la-hero h1{font-size:77px!important;line-height:1.24!important}`; document.addEventListener('DOMContentLoaded', () => document.head.append(s)); });
await p.goto(`${base}/app?t=13`, { waitUntil: 'load' }); await p.waitForTimeout(3500);
const png = await p.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } });
await sharp(png).resize(1200, 630).jpeg({ quality: 88, mozjpeg: true }).toFile('public/laru-app/og.jpg');
await b.close(); console.log('public/laru-app/og.jpg');
