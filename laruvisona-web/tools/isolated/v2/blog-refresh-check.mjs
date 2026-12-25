#!/usr/bin/env node
/*
  会社のサイトのブログ（/blog・/blog/[slug]・サイトマップ）の「作り直し」を、本番と同じ組み立て（next build ＋ server.js）で確かめる。2026-12-25
  larubot 側の「Web の返事 03」への答え：記事が変わった知らせ（/api/laru/events の content-changed）で、次に開いた人に新しいものが出ること。

    node blog-refresh-check.mjs fake --port 9871
        記事の口の替え玉（larubot の代わり。/api/seo/public/{id}/articles・/api/seo/public_article_data/{id}/{slug}）。
        POST /__set { articles?, down? } で中身を替える・落とす。GET /__hits で、読まれた回数
    node blog-refresh-check.mjs run --hp http://127.0.0.1:3345 --fake http://127.0.0.1:9871 --state <隔離環境 v2 の置き場> --cid <運営の会社の公開 ID>
        HP（本番の組み立て）へ、偽物の larubot の鍵で署名した知らせを送って、ページを開いて確かめる

  ふつうは blog-refresh-check.sh から使う（組み立て・起動・片付けまで）。本番・本物の larubot にはつながない。
*/
import http from 'node:http';
import { mintSecurityEvent } from './fake-larubot.mjs';

const mode = process.argv[2];
const arg = (k, d = '') => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (mode === 'fake') {
  const PORT = Number(arg('port', '9871'));
  // hasMoreBroken：「続きがある」を、いつも偽で返す（数え方が当てにならない相手の替え玉）
  const state = { articles: [], down: false, hasMoreBroken: false, hits: { list: 0, article: 0 } };
  const summary = (a) => ({ slug: a.slug, title: a.title, meta_description: a.description ?? `${a.title}の説明`, thumbnail_url: null, published_date: a.published ?? '2026-12-01T00:00:00Z', updated_at: a.updated ?? '2026-12-01T00:00:00Z' });
  http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
      if (req.method === 'POST' && u.pathname === '/__set') { Object.assign(state, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); return json(200, { ok: true, articles: state.articles.length, down: state.down }); }
      if (u.pathname === '/__hits') return json(200, state.hits);
      const list = /^\/api\/seo\/public\/([^/]+)\/articles$/.exec(u.pathname);
      const one = /^\/api\/seo\/public_article_data\/([^/]+)\/([^/]+)$/.exec(u.pathname);
      if (!list && !one) return json(404, { error: 'not_found' });
      if (list) state.hits.list++; else state.hits.article++;
      if (state.down) return json(503, { error: 'unavailable' });
      if (list) {
        // 本物と同じく、1 回に返すのは 24 件まで（頼まれた数が多くても）
        const limit = Math.min(24, Math.max(1, Number(u.searchParams.get('limit')) || 12)); const page = Math.max(1, Number(u.searchParams.get('page')) || 1);
        const from = (page - 1) * limit; const rows = state.articles.slice(from, from + limit);
        return json(200, { articles: rows.map(summary), has_more: state.hasMoreBroken ? false : from + rows.length < state.articles.length });
      }
      const a = state.articles.find((x) => x.slug === decodeURIComponent(one[2]));
      return a ? json(200, { article: { ...summary(a), content: a.html, content_format: 'html' } }) : json(404, { error: 'not_found' });
    });
  }).listen(PORT, '127.0.0.1', () => console.log(`記事の口の替え玉：http://127.0.0.1:${PORT}`));
} else if (mode === 'run') {
  const HP = arg('hp'), FAKE = arg('fake'), STATE = arg('state'), CID = arg('cid');
  if (!HP || !FAKE || !STATE || !CID) { console.error('--hp --fake --state --cid が要ります'); process.exit(2); }
  for (const u of [HP, FAKE]) if (new URL(u).hostname !== '127.0.0.1') { console.error('つなぐ先は 127.0.0.1 だけ'); process.exit(2); }
  const TYPE = 'https://larubot.tokyo/events/content-changed';
  let ok = 0, ng = 0;
  const check = (label, pass, detail) => { if (pass) ok++; else ng++; console.log(`${pass ? 'OK  ' : 'FAIL'} ${label}${pass ? '' : `  ${JSON.stringify(detail ?? '')}`}`); };
  const set = (o) => fetch(`${FAKE}/__set`, { method: 'POST', body: JSON.stringify(o) }).then((r) => r.json());
  const hits = () => fetch(`${FAKE}/__hits`).then((r) => r.json());
  const page = async (path) => { const r = await fetch(`${HP}${path}`, { redirect: 'manual' }); return { status: r.status, text: await r.text(), cache: r.headers.get('x-nextjs-cache') ?? '' }; };
  /** 知らせを送る。答えの状態の番号 */
  const notify = async (body, o = {}) => {
    const token = mintSecurityEvent(STATE, { type: o.type ?? TYPE, body, jti: o.jti });
    const r = await fetch(`${HP}/api/laru/events`, { method: 'POST', headers: { 'content-type': 'application/secevent+jwt' }, body: token });
    return r.status;
  };
  /** 作り直しが済むのを待つ（HP が、自分でページを開いて作り直す。1 ページあたり 1.5 秒ほど） */
  const settle = () => sleep(6500);
  const A1 = (text) => ({ slug: 'a1', title: '記事 1', html: `<p>${text}</p>`, updated: '2026-12-25T10:00:00Z' });
  const A2 = { slug: 'a2', title: '記事 2', html: '<p>BODY-A2</p>', updated: '2026-12-25T11:00:00Z' };

  // ── 別の通し（--scenario builddown）：組み立て（next build）のときに larubot が落ちていた。
  //    配備は止まらない（組み立ての間は、投げない）。ブログは「いま読み込めません」で出て、戻ったら、知らせ（または 10 分）で直る
  if (arg('scenario', 'full') === 'builddown') {
    let list = await page('/blog'); let map = await page('/sitemap.xml'); const home = await page('/');
    check('組み立てのときに落ちていた：組み立ては通り、サイトは動く（トップは 200）', home.status === 200, { home: home.status });
    check('組み立てのときに落ちていた：/blog は「いま読み込めません」（200・検索に出さない）で出る。サイトマップは、記事なしで出る', list.status === 200 && list.text.includes('記事をいま読み込めませんでした') && /noindex/.test(list.text) && map.status === 200 && map.text.includes('<urlset') && !map.text.includes('/blog/'), { list: list.status, notice: list.text.includes('記事をいま読み込めませんでした'), noindex: /noindex/.test(list.text), map: map.status });
    await set({ articles: [A1('NEW-1')], down: false });
    const code = await notify({ cid: CID, service: 'seo', slug: 'a1' }); await settle();
    list = await page('/blog'); const one = await page('/blog/a1'); map = await page('/sitemap.xml');
    check('戻ったあと、知らせで直る：一覧・記事のページ・サイトマップ', code === 202 && list.text.includes('記事 1') && !/noindex/.test(list.text) && one.status === 200 && one.text.includes('NEW-1') && map.text.includes('/blog/a1'), { code, list: list.text.includes('記事 1'), noindex: /noindex/.test(list.text), one: one.status, map: map.text.includes('/blog/a1') });
    console.log(`== ブログの作り直し（組み立てのときに落ちていた）：OK ${ok}／FAIL ${ng}`);
    process.exit(ng ? 1 : 0);
  }

  // はじめの形（組み立てのときに読んだ記事と同じ）
  await set({ articles: [A1('OLD-1')], down: false });
  let list = await page('/blog'); let one = await page('/blog/a1'); let map = await page('/sitemap.xml');
  check('はじめ：一覧に記事 1・記事のページに本文・サイトマップに記事', list.status === 200 && list.text.includes('記事 1') && one.status === 200 && one.text.includes('OLD-1') && map.text.includes('/blog/a1'), { list: list.status, one: one.status });

  await set({ articles: [A1('NEW-1')] });
  one = await page('/blog/a1');
  check('直しただけ（知らせの前）：まだ前の本文が出る（作り置きが効いている）', one.status === 200 && one.text.includes('OLD-1'), { cache: one.cache });

  let code = await notify({ cid: CID, service: 'seo', slug: 'a1' }); await settle();
  one = await page('/blog/a1');
  check('知らせのあと：次に開いた 1 回目から、新しい本文が出る', code === 202 && one.status === 200 && one.text.includes('NEW-1') && !one.text.includes('OLD-1'), { code, cache: one.cache, old: one.text.includes('OLD-1') });

  await set({ articles: [A2, A1('NEW-1')] });
  code = await notify({ cid: CID, service: 'seo', slug: 'a2' }); await settle();
  list = await page('/blog'); const two = await page('/blog/a2'); map = await page('/sitemap.xml');
  check('記事を足した：一覧・その記事のページ・サイトマップに出る', code === 202 && list.text.includes('記事 2') && two.status === 200 && two.text.includes('BODY-A2') && map.text.includes('/blog/a2'), { code, list: list.text.includes('記事 2'), two: two.status, map: map.text.includes('/blog/a2') });

  await set({ articles: [A1('NEW-1')] });
  code = await notify({ cid: CID, service: 'seo', slug: 'a2' }); await settle();
  list = await page('/blog'); const gone = await page('/blog/a2'); map = await page('/sitemap.xml');
  check('記事を消した（公開をやめた）：一覧・サイトマップから消え、記事のページは 404', code === 202 && !list.text.includes('記事 2') && gone.status === 404 && !map.text.includes('/blog/a2'), { code, list: list.text.includes('記事 2'), gone: gone.status, map: map.text.includes('/blog/a2') });

  // larubot が落ちているとき：前のページが出続ける（404・空の一覧にしない）
  await set({ articles: [A1('NEW-2')], down: true });
  code = await notify({ cid: CID, service: 'seo', slug: 'a1' }); await settle();
  one = await page('/blog/a1'); list = await page('/blog'); map = await page('/sitemap.xml');
  check('larubot が落ちているとき：記事のページは、前のものが出続ける（404 にならない）', code === 202 && one.status === 200 && one.text.includes('NEW-1'), { code, one: one.status, cache: one.cache });
  check('larubot が落ちているとき：一覧・サイトマップも、前のものが出続ける', list.status === 200 && list.text.includes('記事 1') && !/noindex/.test(list.text) && map.text.includes('/blog/a1'), { list: list.status, has: list.text.includes('記事 1'), noindex: /noindex/.test(list.text), map: map.text.includes('/blog/a1') });
  await sleep(1500); one = await page('/blog/a1');
  check('larubot が落ちているとき：もう一度開いても、前のもの', one.status === 200 && one.text.includes('NEW-1'), { one: one.status });

  // まだ一度も作っていない記事のページ：落ちている間に開かれても、「無い（404）」として作り置かない
  const A3 = { slug: 'a3', title: '記事 3', html: '<p>BODY-A3</p>', updated: '2026-12-25T12:00:00Z' };
  await set({ articles: [A3, A1('NEW-2')], down: true });
  const three = await page('/blog/a3');
  check('larubot が落ちているとき：まだ作っていない記事のページは、404 にしない（一時的なエラーで返す）', three.status >= 500, { status: three.status, cache: three.cache });

  // 戻ったあと：落ちている間に来た知らせの分は、知らせを送り直さなくても、開けば新しくなる
  await set({ down: false });
  let waited = null; const t0 = Date.now();
  for (let i = 0; i < 30 && waited === null; i++) { one = await page('/blog/a1'); if (one.status === 200 && one.text.includes('NEW-2')) waited = Date.now() - t0; else await sleep(4000); }
  check(`larubot が戻ったあと：知らせを送り直さなくても、開けば新しくなる（${waited === null ? '出なかった' : `${Math.round(waited / 1000)} 秒`}）`, waited !== null, { one: one.status, cache: one.cache });
  const three2 = await page('/blog/a3');
  check('larubot が戻ったあと：落ちている間に開かれた記事のページも、開ける（エラーを作り置いていない）', three2.status === 200 && three2.text.includes('BODY-A3'), { status: three2.status, cache: three2.cache });

  await set({ articles: [A3, A1('NEW-3')] });
  code = await notify({ cid: CID, service: 'seo', slug: 'a1' }); await settle();
  one = await page('/blog/a1');
  check('larubot が戻ったあと：知らせで、新しい本文が出る', code === 202 && one.status === 200 && one.text.includes('NEW-3'), { code, one: one.status, cache: one.cache });

  const h0 = await hits();
  code = await notify({ cid: 'another-company', service: 'seo', slug: 'a1' }); await sleep(3000);
  const h1 = await hits();
  check('ほかの会社の知らせ：受け取るが、何も作り直さない（larubot への読み取りが増えない）', code === 202 && h1.list === h0.list && h1.article === h0.article, { code, h0, h1 });

  const jti = `dup-${Date.now()}`;
  const c1 = await notify({ cid: CID, service: 'seo', slug: 'a1' }, { jti }); const c2 = await notify({ cid: CID, service: 'seo', slug: 'a1' }, { jti });
  check('同じ知らせの 2 回目：202（送り直しを繰り返させない）', c1 === 202 && c2 === 202, { c1, c2 });
  code = await notify({ cid: CID, service: 'seo', slug: '../admin' });
  check('形の合わない slug：400', code === 400, { code });
  code = await notify({ cid: CID, service: 'hp', slug: 'a1' });
  check('知らないサービス：受け取って控えるだけ（202）', code === 202, { code });
  // ── 一覧のページ送り（新しい 24 件より前の記事への道）。2026-12-25：本番で、24 件より前の記事が、一覧にもサイトマップにも出ていなかった
  const cards = (html) => new Set(html.match(/href="\/blog\/(?!page\/)[A-Za-z0-9._-]+"/g) ?? []).size;
  const inMap = (xml) => new Set(xml.match(/\/blog\/(?!page\/)[A-Za-z0-9._-]+<\/loc>/g) ?? []).size;
  /** 知らせのあとに温めていないページ：1 回目は前のものが出て、裏で作り直される。少し置いて開き直したものを見る */
  const fresh = async (path) => { await page(path); await sleep(2500); return page(path); };
  const many = Array.from({ length: 29 }, (_, i) => ({ slug: `m${i + 1}`, title: `まとめ ${i + 1}`, html: `<p>M-${i + 1}</p>`, updated: '2026-12-20T00:00:00Z' }));
  await set({ articles: [A1('NEW-3'), ...many] });
  code = await notify({ cid: CID, service: 'seo', slug: 'm1' }); await settle();
  list = await page('/blog'); let p2 = await fresh('/blog/page/2'); map = await page('/sitemap.xml');
  check('記事が 30 本：1 ページ目は 24 本と「次のページ」（「前のページ」は無い）', code === 202 && list.status === 200 && cards(list.text) === 24 && list.text.includes('href="/blog/page/2"') && !list.text.includes('前のページ'), { code, cards: cards(list.text), next: list.text.includes('href="/blog/page/2"') });
  check('2 ページ目：残りの 6 本・「前のページ」は /blog・自分の URL が正規・題に「2ページ目」', p2.status === 200 && cards(p2.text) === 6 && p2.text.includes('href="/blog"') && p2.text.includes('前のページ') && !p2.text.includes('次のページ') && p2.text.includes('rel="canonical" href="https://laruvisona.jp/blog/page/2"') && p2.text.includes('ブログ（2ページ目）'), { status: p2.status, cards: cards(p2.text), canonical: p2.text.includes('rel="canonical" href="https://laruvisona.jp/blog/page/2"'), title: p2.text.includes('ブログ（2ページ目）') });
  check('サイトマップ：30 本ぜんぶ（24 件で切れない）', inMap(map.text) === 30, { n: inMap(map.text) });
  const p3 = await page('/blog/page/3'); const p1 = await page('/blog/page/1'); const p02 = await page('/blog/page/02'); const px = await page('/blog/page/x'); const bare = await page('/blog/page');
  check('無いページ：3 ページ目・「02」・文字・番号なしは 404。/blog/page/1 は /blog へ', p3.status === 404 && [307, 308].includes(p1.status) && p02.status === 404 && px.status === 404 && bare.status === 404, { p3: p3.status, p1: p1.status, p02: p02.status, px: px.status, bare: bare.status });
  const older = await page('/blog/m29');
  check('2 ページ目にしか無い記事のページも開ける', older.status === 200 && older.text.includes('M-29'), { status: older.status });

  await set({ hasMoreBroken: true });
  code = await notify({ cid: CID, service: 'seo', slug: 'm2' }); await settle();
  list = await page('/blog'); map = await page('/sitemap.xml');
  check('「続きがある」が当てにならないとき：それでも「次のページ」を出し、サイトマップも 30 本', list.text.includes('href="/blog/page/2"') && cards(list.text) === 24 && inMap(map.text) === 30, { next: list.text.includes('href="/blog/page/2"'), n: inMap(map.text) });

  await set({ articles: [A1('NEW-3'), ...many.slice(0, 10)], hasMoreBroken: false });
  code = await notify({ cid: CID, service: 'seo', slug: 'm29' }); await settle();
  list = await page('/blog'); p2 = await fresh('/blog/page/2'); map = await page('/sitemap.xml');
  check('記事が 11 本に減った：「次のページ」が消え、2 ページ目は 404、サイトマップは 11 本', cards(list.text) === 11 && !list.text.includes('次のページ') && p2.status === 404 && inMap(map.text) === 11, { cards: cards(list.text), p2: p2.status, n: inMap(map.text) });

  await settle();
  one = await page('/blog/a1');
  check('終わり：記事のページは、いまの本文のまま', one.status === 200 && one.text.includes('NEW-3'), { one: one.status });

  console.log(`== ブログの作り直し：OK ${ok}／FAIL ${ng}`);
  process.exit(ng ? 1 : 0);
} else {
  console.error('fake か run を指定'); process.exit(2);
}
