// 法人向けセットの 1 枚の案内（A4 縦）。値段と中身は、公開しているページと同じ lib/set-plans.ts から読む
//   node --import ./tests/_resolve-ts.mjs tools/set-guide/make.mjs <出す場所>   → そのあと python3 tools/set-guide/meta.py <出す場所>（会社名と題）
//   透ける色・影・4 色より多い丸いグラデーションは使わない（Mac の「プレビュー」と iPhone で、灰色の四角や黒になる。12/31 に見つけた）
//   日付（〇月〇日 現在）は、作る日の日本の日付。電話の AI が予約まで入れることは、larubot が本物の電話で確かめてから書いた（2026-12-31。「Web の返事 25」）
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const WEB = path.resolve(import.meta.dirname, '../..'), OUT = path.resolve(process.argv[2] ?? 'set-guide-out'); fs.mkdirSync(OUT, { recursive: true });
const require = createRequire(WEB + '/package.json'); const { chromium } = require('playwright'); const QR = require('qrcode');
const { SETS, savingOf, annualOf, SET_OVER_YEN } = await import(WEB + '/lib/set-plans.ts');
const { shownYen, beforeTax, taxed } = await import(WEB + '/lib/consumption-tax.ts');
const { COMPANY_PHONE } = await import(WEB + '/lib/company-contact.ts');
const { service } = await import(WEB + '/lib/laru-app.ts');
const yen = (n) => n.toLocaleString('ja-JP');
const TODAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
const URL_ = 'https://laruvisona.jp/sets';
const qr = await QR.toString(URL_, { type: 'svg', errorCorrectionLevel: 'M', margin: 0, color: { dark: '#062133', light: '#ffffff' } });
const D = {
  call: '<path d="M6.6 3.8 9 3.3l1.6 3.9-1.9 1.5a11 11 0 0 0 5.6 5.6l1.5-1.9 3.9 1.6-.5 2.4a2.4 2.4 0 0 1-2.5 1.9A14.4 14.4 0 0 1 4.7 6.3 2.4 2.4 0 0 1 6.6 3.8Z"/>',
  chat: '<path d="M12 4.2c4.7 0 8.3 3.1 8.3 7.1s-3.6 7.1-8.3 7.1c-1 0-1.9-.1-2.8-.4L4.9 19.8l.9-3.6a6.7 6.7 0 0 1-2.1-4.9c0-4 3.6-7.1 8.3-7.1Z"/>',
  hp: '<rect x="3.8" y="5" width="16.4" height="14" rx="2.6"/><path d="M3.8 9.4h16.4"/>',
  seo: '<path d="m4 16.6 5.2-5.4 3.7 3.5L20 7.4M15 7.2h5.2v5.2"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${D[k]}</svg>`;
const tone = (k) => `--c:${service(k).color};--s:${service(k).soft}`;
const mark = (k) => `<i class="mark" style="${tone(k)}">${icon(k)}</i>`;
const [L, M, P] = SETS;
// セットの中身（set-plans.ts の what）が、下の表に書いた数と合っているかを確かめる。変わったら、ここで止まる
const what = (s, k) => s.items.find((x) => x.service === k).what;
const need = (s, k, ...words) => { for (const w of words) if (!what(s, k).includes(w)) throw new Error(`${s.name} の ${k}：「${w}」が、セットの中身に無い（${what(s, k)}）`); };
need(L, 'call', '50 件', '1 日に 2 件'); need(M, 'call', '130 件', '1 日に 6 件', '2 通話'); need(P, 'call', '300 件', '1 日に 14 件', '3 通話');
need(L, 'chat', '500 回', '1 名'); need(M, 'chat', '3,000 回', '5 名', '分析・一斉配信'); need(P, 'chat', '8,000 回', '上限なし', '顧客と案件の管理・自動メール');
need(L, 'seo', '5 本'); need(M, 'seo', '10 本'); need(P, 'seo', '30 本', '自動で投稿'); for (const s of SETS) need(s, 'hp', '作る・公開・予約・ブログ・ショップ');
const SVC = [
  ['call', '電話', 'LARU CALL', 'AI が 24 時間、電話に出ます。予約はその場で取り、そのほかのご用件は、受付票で知らせます。'],
  ['chat', 'チャット', 'LARUbot', 'サイトと LINE の問い合わせに、AI が答えます。担当者への切り替えも、同じ画面でできます。'],
  ['hp', 'ホームページ', 'LARU HP', '写真と言葉を選んで、会社やお店のホームページを作ります。予約もブログも、ショップも。'],
  ['seo', '記事', 'LARU SEO', '検索から見つけてもらう記事を、AI が書きます。ホームページに、そのまま載せられます。'],
];
const JOIN = [['call', 'hp', ['電話とチャットの AI が、', 'その場で予約を取ります']], ['seo', 'hp', ['AI が書いた記事が、', 'ホームページに載ります']], ['call', 'chat', ['電話もチャットも、', '1 つのアプリに届きます']]];
const ROW = [
  ['call', '電話', '受けられる数', [['月 50 件', '1 日に 2 件くらい'], ['月 130 件', '1 日に 6 件くらい・同時に 2 通話'], ['月 300 件', '1 日に 14 件くらい・同時に 3 通話']]],
  ['chat', 'チャット', 'AI の返事の数', [['月 500 回', '1 名で使う'], ['月 3,000 回', '5 名まで・分析・一斉配信'], ['月 8,000 回', '人数の上限なし・顧客管理・自動メール']]],
  ['hp', 'ホームページ', 'どのセットも同じ', [['作る・公開・予約', 'ブログ・ショップも'], ['作る・公開・予約', 'ブログ・ショップも'], ['作る・公開・予約', 'ブログ・ショップも']]],
  ['seo', '記事', 'AI が書く本数', [['月 5 本', ''], ['月 10 本', ''], ['月 30 本', '自動で投稿']]],
];
const nb = (t) => t.replace(/(\d) (?=[^\s\d])/g, '$1\u00a0').replace(/([月に]) (?=\d)/g, '$1\u00a0').replace(/AI (?=[がのは])/g, 'AI\u00a0');
const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>LARU 法人向けセットのご案内</title>
<link rel="stylesheet" href="/fonts/zen-kaku-gothic-new/400.css"><link rel="stylesheet" href="/fonts/zen-kaku-gothic-new/500.css"><link rel="stylesheet" href="/fonts/zen-kaku-gothic-new/700.css"><link rel="stylesheet" href="/fonts/zen-kaku-gothic-new/900.css"><link rel="stylesheet" href="/fonts/space-grotesk/500.css"><link rel="stylesheet" href="/fonts/space-grotesk/700.css">
<style>${fs.readFileSync(new URL('./flyer.css', import.meta.url), 'utf8')}</style></head><body><main>
<section class="hero">
  <header><img src="/pub/laru-app/laru-logo.svg" alt="LARU" class="logo"><p>法人向けセットのご案内</p></header>
  <div class="hero-text">
    <h1><span>電話も、チャットも、</span><span>ホームページも。</span><span>ひとつの契約で。</span></h1>
    <p class="lead">LARU の 4 つのサービスを、会社の大きさに合わせてまとめました。申し込みも、毎月のお支払いも、1 回で済みます。</p>
    <p class="from"><span>月額</span><b>${shownYen(L.monthly)}</b><span>円から（税込）</span><em>はじめの月は無料</em></p>
  </div>
  <div class="bill"><div class="slips">${M.items.map((x, i) => `<div data-n="${i}" style="${tone(x.service)}"><span>${icon(x.service)}${service(x.service).product}</span><u></u><u></u></div>`).join('')}</div>
    <div class="sheet"><p class="sheet-h"><b>毎月のご請求</b><span>見本</span></p><ul>${M.items.map((x) => `<li style="${tone(x.service)}"><i>${icon(x.service)}</i><span>${x.name}</span><em>含む</em></li>`).join('')}</ul><p class="sum"><span>合計（税込）</span><b>${shownYen(M.monthly)}<small>円</small></b></p></div></div>
</section>
<section class="svc">${SVC.map(([k, jp, en, t]) => `<div style="${tone(k)}"><h2>${mark(k)}<span>${jp}<small>${en}</small></span></h2><p>${nb(t)}</p></div>`).join('')}</section>
<section class="join"><h2><span>いっしょに使うと、</span><span>つながります</span></h2><ul>${JOIN.map(([a, b, t]) => `<li><span class="pair">${mark(a)}<s></s>${mark(b)}</span><span class="two">${t.map((x) => `<span>${nb(x)}</span>`).join('')}</span></li>`).join('')}</ul></section>
<section class="plans">
  <div class="main-bg"></div>
  <table>
    <colgroup><col class="c0"><col><col class="cm"><col></colgroup>
    <thead><tr><th class="corner"><b>3 つのセット</b><span>値段は、月額（税込）です</span></th>${SETS.map((s) => `<th${s.main ? ' class="m"' : ''}>${s.main ? '<em>おすすめ</em>' : ''}<b class="name">${s.name}</b><span class="who">${s.lead}</span><span class="price"><b>${shownYen(s.monthly)}</b>円</span><span class="ex">${beforeTax(s.monthly)}</span></th>`).join('')}</tr></thead>
    <tbody>${ROW.map(([k, label, unit, cells]) => `<tr><th><div>${mark(k)}<p><b>${label}</b><small>${unit}</small></p></div></th>${cells.length === 1 ? `<td colspan="3" class="wide"><b>${cells[0][0]}</b><small>${cells[0][1]}</small></td>` : cells.map(([a, b], i) => `<td${i === 1 ? ' class="m"' : ''}><b>${nb(a)}</b>${b ? `<small>${nb(b).split('・').map((x) => `<span>${x}</span>`).join('<wbr>')}</small>` : ''}</td>`).join('')}</tr>`).join('')}
      <tr class="save"><th><span>別々に契約するより</span></th>${SETS.map((s) => `<td${s.main ? ' class="m"' : ''}><b>月 ${yen(savingOf(s))}円 お得</b></td>`).join('')}</tr>
      <tr class="year"><th><span>年払い</span><small>10 か月分で、1 年使えます</small></th>${SETS.map((s) => `<td${s.main ? ' class="m"' : ''}><b>${yen(taxed(annualOf(s)))}円</b></td>`).join('')}</tr>
    </tbody>
  </table>
</section>
<section class="how">
  <div class="steps"><h2>使い始めるまで</h2><ol>
    <li><b>申し込む</b><span>下の QR コードから。相談だけでも、無料です。</span></li>
    <li><b>はじめの設定</b><span>会社やお店のことを、質問に答えて入れます。</span></li>
    <li><b>使い始める</b><span>電話は、いまの番号から転送して受けられます。</span></li></ol></div>
  <div class="rules"><h2>契約の決まり</h2><ul>
    <li>月払いは、はじめの月が無料（電話は 30 件まで）。最低 6 か月のご契約です。</li>
    <li>2 か月目から、月の件数をこえた電話も止めずに受けて、1 件 ${yen(taxed(SET_OVER_YEN))}円（税込）です。</li>
    <li>電話番号の用意代を、はじめの 1 回だけ 1,100円（税込）いただきます。</li>
    <li>お支払いはカードです。年払いは、請求書（銀行振込）も選べます。</li>
    <li>いまのご契約からも替えられます。残りの日数は、日割りで差し引きます。</li>
    <li>1 つのサービスだけのご契約もできます。安く済むほうをお伝えします。</li></ul></div>
</section>
<footer>
  <a class="qr" href="${URL_}">${qr}</a>
  <div class="go"><p>申し込みと、くわしい中身</p><a href="${URL_}"><b>laruvisona.jp/sets</b></a><small>スマートフォンのカメラで読み取れます</small></div>
  <div class="ask"><p>ご相談（無料）</p><a href="${COMPANY_PHONE.href}"><b>${COMPANY_PHONE.display}</b></a><small>この番号に出るのも、LARU の AI です</small><a href="mailto:info@laruvisona.jp">info@laruvisona.jp</a></div>
  <div class="co"><b>株式会社LaruVisona</b><span>代表取締役 齋藤 匠</span><a href="https://laruvisona.jp">laruvisona.jp</a></div>
</footer>
<p class="note"><span>${TODAY} 現在の内容です。「お得」は、同じ中身を別々に契約したときの、いちばん安い合計とくらべた額です（どちらも税込）。</span><span>電話の転送の設定と通話料は、ご契約中の電話会社のものになります。</span></p>
</main></body></html>`;
fs.writeFileSync(path.join(OUT, 'flyer.html'), html);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 794, height: 1123 } }); const miss = [];
await p.route('http://flyer.test/**', async (r) => { const u = new URL(r.request().url()).pathname; const f = u === '/' ? path.join(OUT, 'flyer.html') : u.startsWith('/fonts/') ? WEB + '/node_modules/@fontsource/' + u.slice(7) : WEB + '/public/' + u.slice(5); if (!fs.existsSync(f)) { miss.push(u); return r.fulfill({ status: 404, body: '' }); } const type = { '.html': 'text/html', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[path.extname(f)] ?? 'application/octet-stream'; await r.fulfill({ body: fs.readFileSync(f), contentType: type, headers: { 'access-control-allow-origin': '*' } }); });
await p.goto('http://flyer.test/', { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500);
const pdf = path.join(OUT, 'LARU_法人向けセットのご案内.pdf');
await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true, tagged: true });
// はみ出し：紙の外・枠の外に出た文字が無いか
const over = await p.evaluate(() => { const out = []; const H = 297 * 96 / 25.4, W = 210 * 96 / 25.4; for (const el of document.querySelectorAll('main *')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 0.5 || r.bottom > H + 0.5 || r.left < -0.5) && !el.closest('.slips')) out.push([el.className || el.tagName, Math.round(r.right), Math.round(r.bottom)]); if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' && el.children.length === 0) out.push(['はみ出し', el.textContent.slice(0, 20)]); } return { out: out.slice(0, 8), bottom: Math.max(...[...document.querySelectorAll('main > *')].map((e) => e.getBoundingClientRect().bottom)) * 25.4 / 96 }; });
console.log(JSON.stringify({ miss, over }), fs.statSync(pdf).size); await b.close();
