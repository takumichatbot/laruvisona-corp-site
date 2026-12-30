#!/usr/bin/env node
/*
  手元の検証専用の、外のサービスの偽物（2026-12-22）。本物へは 1 回もつながない・費用は出ない。
    node tools/isolated/v2/fake-web.mjs [--port 9860]
  HP サービスを LARUHP_V2_FAKE_WEB=1 で起動すると（isolated-v2.sh api-start）、次の行き先だけがここへ来る（no-external-fetch.cjs）：
  ・api.unsplash.com：さがす（1 回 20 枚・2 ページまで。「なし」は 0 枚・「混雑」は 403）・使ったことの知らせ
  ・generativelanguage.googleapis.com：写真を 1 枚返す・ホームページの読み取り（決まった答え）
  ・aoba.fake-shop.example：Shift_JIS の古いホームページ（写真つき）／empty.fake-shop.example：文の無いページ
  ・blog.fake-shop.example：WordPress のブログ（/wp-json/wp/v2/posts。12 本）／item.fake-shop.example：お店の商品のページ（/gone… は 404）
  GET /__test：来た頼みの控え・POST /__test：控えを空にする
*/
import http from 'node:http';
import sharp from 'sharp';
const i = process.argv.indexOf('--port');
const PORT = Number(i > 0 ? process.argv[i + 1] : 9860);
const log = { searches: [], used: [], pictures: [], reads: [], photos: [] };
const read = (req) => new Promise((r) => { const s = []; req.on('data', (d) => s.push(d)); req.on('end', () => r(Buffer.concat(s).toString('utf8'))); });
export async function picture(seed, w = 1200, hgt = 800) {
  const hue = [...String(seed)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},55%,72%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360},45%,38%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.7}" cy="${hgt * 0.35}" r="${hgt * 0.16}" fill="#fff" opacity=".5"/></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
}
const SHOP = `<!doctype html><html><head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"><title>あおば工務店</title></head><body>
<h1>あおば工務店</h1><p>足立区で創業40年。屋根と外壁の工事をしています。見積もりは無料です。お気軽にご相談ください。</p>
<img src="/img/roof.jpg" alt="屋根の工事" width="600" height="400"><img src="/img/logo.png" alt="ロゴ"><img src="/img/wall.jpg" alt="外壁塗装"><img src="/img/tiny.jpg" alt="小さい写真"><a href="/works.html">施工例</a>
<footer>〒120-0034 東京都足立区千住1-2-3 TEL 03-1234-5678 営業時間 月〜土 8:00〜18:00 定休日：日曜</footer></body></html>`;
const WORKS = '<!doctype html><html><head><meta charset="Shift_JIS"><title>施工例</title></head><body><h1>施工例</h1><img src="/img/veranda.jpg" alt="ベランダの防水"></body></html>';
/** 手元の表（TextDecoder で全部の 2 バイトを読んで、逆に引く）で Shift_JIS にする */
let table = null;
function sjis(text) {
  if (!table) {
    table = new Map(); const dec = new TextDecoder('shift_jis', { fatal: true });
    for (let a = 0x81; a <= 0xfc; a++) { if (a >= 0xa0 && a < 0xe0) continue; for (let b = 0x40; b <= 0xfc; b++) { if (b === 0x7f) continue; try { const c = dec.decode(Uint8Array.of(a, b)); if (c.length === 1 && !table.has(c)) table.set(c, [a, b]); } catch { /* 無い組 */ } } }
  }
  return Buffer.from([...text].flatMap((c) => (c.charCodeAt(0) < 0x80 ? [c.charCodeAt(0)] : table.get(c) ?? [0x3f])));
}
const EXTRACTED = { businessName: 'あおば工務店', phone: '03-1234-5678', address: '〒120-0034 東京都足立区千住1-2-3', email: '', description: '足立区で創業40年。屋根と外壁の工事をしています。見積もりは無料です。', catchphrase: '', industry: 'construction',
  services: [{ name: '屋根の工事', description: '雨もり・瓦のずれを直します', price: '' }, { name: '外壁塗装', description: '見積もりは無料です', price: '見積もり' }], hours: ['月〜土 8:00〜18:00', '定休日：日曜'] };

const wpPost = (n) => ({
  id: 100 + n, date_gmt: `2025-${String(n).padStart(2, '0')}-10T03:00:00`, link: `https://blog.fake-shop.example/kitchen/post-${n}/`, title: { rendered: `台所の話 ${n} &amp; つづき` },
  content: { rendered: `<!-- wp:paragraph --><p>これは、前のブログの ${n} 本目の記事です。<strong>毎日</strong>使っています。</p><!-- /wp:paragraph --><h2>使ってみて</h2><p>軽くて、しまいやすいです。</p>${n % 3 === 0 ? `<p><a href="https://px.a8.net/svt/ejp?a8mat=WP${n}&amp;a8ejpredirect=https%3A%2F%2Fitem.fake-shop.example%2Fwp-${n}" rel="nofollow">前から使っている道具 ${n}</a><br><img border="0" width="1" height="1" src="https://www1.a8.net/0.gif?a8mat=WP${n}" alt=""></p>` : ''}<figure><img src="https://blog.fake-shop.example/img/post-${n}.jpg" alt="写真 ${n}"></figure>` },
  _embedded: { 'wp:featuredmedia': [{ source_url: `https://blog.fake-shop.example/img/top-${n}.jpg` }], 'wp:term': [[{ taxonomy: 'category', name: n % 2 ? 'うつわ' : '鍋とフライパン' }], []] },
});
http.createServer(async (req, res) => {
  const host = String(req.headers['x-fake-host'] ?? ''); const u = new URL(req.url, 'http://x'); const raw = await read(req);
  const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (u.pathname === '/__test') { if (req.method === 'POST') for (const k of Object.keys(log)) log[k] = []; return json(200, log); }
  if (host === 'api.unsplash.com') {
    if (req.headers.authorization !== 'Client-ID isolated-v2') return json(401, { errors: ['OAuth error'] });
    const used = /^\/photos\/([\w-]+)\/download$/.exec(u.pathname);
    if (used) { log.used.push(used[1] + u.search); return json(200, { url: 'https://images.unsplash.com/x' }); }
    const q = u.searchParams.get('query') ?? '', page = Number(u.searchParams.get('page') ?? 1);
    log.searches.push(Object.fromEntries(u.searchParams));
    if (q === '混雑') { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Rate Limit Exceeded'); }
    const n = q === 'なし' ? 0 : 20;
    return json(200, { total: n * 2, total_pages: n ? 2 : 0, results: Array.from({ length: n }, (_, k) => { const id = `${q.replace(/\W+/g, '-').slice(0, 14) || 'x'}-${page}-${k + 1}`; const at = `https://images.unsplash.com/photo-${id}?ixid=M3wx${page}${k}%3D&ixlib=rb-4.1.0`;
      return { id, alt_description: `sample ${id}`, urls: { regular: `${at}&w=1080`, small: `${at}&w=400`, thumb: `${at}&w=200` }, user: { name: ['Annie Spratt', 'Kenji Yamada', 'Very Long Photographer Name Smith'][k % 3], links: { html: 'https://unsplash.com/@sample' } }, links: { download_location: `https://api.unsplash.com/photos/${id}/download?ixid=M3wx${page}${k}%3D` } }; }) });
  }
  // 検索エンジンへの知らせ（lib/indexnow.ts）。鍵そのものは控えない（形だけ）
  if (host === 'api.indexnow.org') { const b = JSON.parse(raw || '{}'); (log.indexnow ??= []).push({ host: b.host, urls: b.urlList, keyLocation: b.keyLocation, key: /^[A-Za-z0-9-]{8,128}$/.test(b.key ?? '') }); return json(202, {}); }
  if (host === 'generativelanguage.googleapis.com') {
    const body = JSON.parse(raw || '{}'); const prompt = JSON.stringify(body);
    if (/response_modalities|"image"|responseModalities|imageConfig|image_config/i.test(prompt) && !prompt.includes('移行元')) {
      log.pictures.push(prompt.slice(0, 600));
      if (prompt.includes('こわい')) return json(200, { steps: [], promptFeedback: { blockReason: 'SAFETY' } });
      return json(200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: (await picture(prompt.length, 1376, 768)).toString('base64') }] }] });
    }
    log.reads.push(prompt.slice(0, 4000));
    const text = JSON.stringify(EXTRACTED);
    return json(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] });
  }
  if (host === 'blog.fake-shop.example' && u.pathname.startsWith('/wp-json/wp/v2/posts')) {
    const per = Number(u.searchParams.get('per_page') ?? 10), page = Number(u.searchParams.get('page') ?? 1), all = Array.from({ length: 12 }, (_, k) => wpPost(12 - k)), list = all.slice((page - 1) * per, page * per);
    if (!list.length) return json(400, { code: 'rest_post_invalid_page_number' });
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-WP-Total': String(all.length) }); return res.end(JSON.stringify(list));
  }
  if (host === 'item.fake-shop.example') { res.writeHead(u.pathname.startsWith('/gone') ? 404 : 200, { 'Content-Type': 'text/html' }); return res.end('<html><body>商品</body></html>'); }
  if (host.endsWith('.fake-shop.example')) {
    if (u.pathname.startsWith('/img/')) { log.photos.push(u.pathname); const small = u.pathname.includes('tiny'); res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(await picture(u.pathname, small ? 90 : 1200, small ? 60 : 800)); }
    const page = host.startsWith('empty.') ? '<html><body><p>準備中</p></body></html>' : u.pathname === '/' ? SHOP : u.pathname === '/works.html' ? WORKS : null;
    if (!page) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(sjis(page));
  }
  json(404, { error: 'not found' });
}).listen(PORT, '127.0.0.1', () => console.log(`外のサービスの偽物：http://127.0.0.1:${PORT}`));
