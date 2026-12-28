// 偽物の larubot の「LARU SEO の記事の公開先」と「記事を読む口」（隔離環境 v2 だけで使う）。
// 形は larubot.tokyo 側の 41 回目の返事（2026-12-23・出荷 382）の 2 章：
//   POST /api/hp/seo/publication-target   ヘッダー x-laru-secret
//        登録 { cid, site_id, canonical_base, article_path[, replace] }（action は要らない。同じものを何度送ってもよい）
//        止める { cid, site_id, action: deactivate | retire, reason }
//        答え { ok, changed, seo_enabled, registration: { site_id, canonical_base, state, redirects_to_hp } }
//        断り 401 unauthorized・400 invalid_request・404 not_found・409 cid_required / other_site_active / hp_cancelled
//   GET  /api/hp/seo/publication-target?cid=…   いまの登録の様子
//   GET  /api/seo/content/{cid}?page=&limit=    記事の一覧（publication：正規の公開先）
//   GET  /api/seo/content/{cid}/{slug}          記事 1 本（canonical_url・is_primary_target・indexable）
//        ?parts=1 を付けると、本文の札に、記事の部品の class（laru-…）が付く。1 本目は、本文が絵から始まる（lead_image_url）
//   GET  /api/seo/public/{id}/articles・/api/seo/public_article_data/{id}/{slug}   会社のブログが読む口（鍵なし。3 本目は、直す前の本文の形）
//   GET  /blog/{cid}/{slug}                     larubot の側の記事のページ。正規の公開先が HP のサイトなら、そこへ 301
// LARU SEO が付いたら、登録してあるサイトが正規の公開先になる。外れたら larubot の側へ戻る（HP は送り直さなくてよい）。
// 試験の口（本物には無い）：
//   POST /__test/seo { cid, seo?, hp_cancelled? }・{ down: true|false }（公開先の口だけ 503）・{ reset: true }
//   GET  /__test/seo?cid=…  → { seo, registration, calls（公開先の口に届いた本文と、鍵が合っていたか） }
const ARTICLE_PATH = '/articles/{slug}';
const OWN = 'https://larubot.test';   // larubot の側の記事の住所（偽物。HP は https の住所だけを受け取る）
// 記事の部品（2026-12-23・larubot 側の「Web のお願い 01」の 2）：?parts=1 を付けて読むと、本文の札に class（laru-…）が付く。付けなければ、今までどおり。
// 1 本目は、本文が絵から始まる（lead_image_url）。thumbnail_url は、その絵の縮小版（横 480px）
const IMG = 'https://img.larubot.test';
const LEAD = `<p><img src="${IMG}/first.webp" alt="外壁を塗り替えた家"></p>`;
const PARTS = (on) => {
  const c = (name) => (on ? ` class="${name}"` : '');
  return `${LEAD}<p${c('laru-lead')}>外壁塗装は、築 10 年がひとつの目安です。</p>`
    + `<h2>塗り替えの時期</h2><p>築 10 年がひとつの目安です。</p>`
    + `<ul${c('laru-cards')}><li><strong>足場の費用：</strong>全体の 2 割ほどです。</li><li><strong>塗料の費用：</strong>種類で変わります。</li></ul>`
    + `<h2>工事の流れ</h2><ol${c('laru-steps')}><li>現地を見ます。</li><li>見積もりを出します。</li></ol>`
    + `<h2>塗料の比較</h2><table${c('laru-table')}><thead><tr><th>塗料</th><th>耐用年数</th></tr></thead><tbody><tr><td>シリコン</td><td>10〜13 年</td></tr></tbody></table>`
    + `<blockquote${c('laru-note')}><p>築 10 年を過ぎたら、点検を受けると安心です。</p></blockquote>`
    + `<h2>よくある質問</h2><h3${c('laru-q')}>Q1. 工事は何日かかりますか？</h3><p${c('laru-a laru-a-end')}>10〜14 日ほどです。</p>`;
};
const ARTICLES = [
  { id: 9101, slug: 'first-article', title: 'はじめての外壁塗装で知っておきたいこと', meta_description: '外壁塗装の時期と費用の目安をまとめました。', content_html: PARTS(false), parts_html: PARTS(true), thumbnail_url: `${IMG}/first_thumb.webp`, lead_image_url: `${IMG}/first.webp`, published_at: '2026-12-20T01:00:00.000000', updated_at: '2026-12-21T01:00:00.000000' },
  { id: 9102, slug: 'second-article', title: '屋根の点検は、いつ頼むとよいか', meta_description: '台風の前後に見ておきたい場所。', content_html: '<h2>見る場所</h2><p>棟とといを見ます。</p>', published_at: '2026-12-18T01:00:00.000000', updated_at: '2026-12-18T01:00:00.000000' },
];
// 記事の終わりの案内（larubot の「Web の返事 19」）。当社の記事だけに付く。形は、本物の口の答えと同じ
const INVITE = { key: 'chat', title: 'この話を、自分のホームページで試す', text: 'ホームページの URL を入れると、AI がページを読んで、あなたの会社のことに答えはじめます。登録もカードも要りません。', label: '登録なしで試す', url: 'https://larubot.tokyo/try?utm_source=laruvisona&utm_medium=article' };
// 会社のブログ（laruvisona.jp/blog）が読む口の記事。3 本目は、larubot 側が直す前の本文の形（題の h1・入れ物の div）：HP の側で、札が文字にならないことを確かめる
const BLOG = [
  ...ARTICLES,
  { id: 9103, slug: 'old-shape', title: '入れ物の札が入った、前の形の記事', meta_description: '直す前の本文の形。', thumbnail_url: `${IMG}/old_thumb.webp`,
    content_html: `<h1>入れ物の札が入った、前の形の記事</h1> <div><img src="${IMG}/old.webp" alt="前の形"></div><div class="article-content" style="color:red"><p>本文の 1 段落目です。</p><section><p>入れ物の中の段落です。</p></section></div>`,
    published_at: '2026-12-10T01:00:00.000000', updated_at: '2026-12-10T01:00:00.000000' },
];

// secret：HP の鍵（LARU_HP_API_SECRET）を読む関数。空なら、どの呼び出しも 401
export function createSeo({ secret }) {
  let companies = new Map();   // cid → { seo, hpCancelled, reg: { site_id, canonical_base, article_path, state } | null }
  let calls = [];
  let down = false;
  const json = (status, body, headers = {}) => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }, text: JSON.stringify(body) });
  const refuse = (status, code) => json(status, { ok: false, code });
  const canonical = (c) => !!c && c.seo && c.reg?.state === 'active';
  const regOut = (c) => (c.reg ? { ...c.reg, redirects_to_hp: canonical(c) } : null);
  const publication = (c) => (canonical(c)
    ? { target_type: 'laruhp', canonical_base: c.reg.canonical_base, article_path: ARTICLE_PATH, canonical_policy: 'single_primary' }
    : { target_type: 'internal_blog', canonical_base: OWN, article_path: '/blog/{slug}', canonical_policy: 'single_primary' });
  const urlOf = (cid, c, slug) => (canonical(c) ? `${c.reg.canonical_base}/articles/${slug}` : `${OWN}/blog/${cid}/${slug}`);
  const item = (cid, c, a) => ({ id: a.id, slug: a.slug, title: a.title, meta_description: a.meta_description, thumbnail_url: a.thumbnail_url ?? null, published_at: a.published_at, updated_at: a.updated_at, canonical_url: urlOf(cid, c, a.slug) });

  // ?parts=1 のときだけ、部品の class を付けた本文を返す（付ける前の形しか持たない記事は、そのまま）
  const bodyOf = (a, url) => (url.searchParams.get('parts') === '1' && a.parts_html ? a.parts_html : a.content_html);

  function target(body) {
    if (typeof body.cid !== 'string' || !body.cid) return refuse(body.public_id ? 409 : 400, body.public_id ? 'cid_required' : 'invalid_request');
    const c = companies.get(body.cid);
    if (!c) return refuse(404, 'not_found');
    if (typeof body.site_id !== 'string' || !body.site_id) return refuse(400, 'invalid_request');
    const done = (changed) => json(200, { ok: true, changed, seo_enabled: c.seo, registration: regOut(c) });
    const action = body.action ?? 'register';
    if (action === 'register' || action === 'reactivate') {
      if (action === 'register' && (!/^https:\/\/[^\s]+[^/]$/.test(String(body.canonical_base ?? '')) || body.article_path !== ARTICLE_PATH)) return refuse(400, 'invalid_request');
      if (c.hpCancelled) return refuse(409, 'hp_cancelled');
      if (action === 'reactivate') {
        if (!c.reg || c.reg.site_id !== body.site_id) return refuse(409, 'not_registered');
        const changed = c.reg.state !== 'active'; c.reg.state = 'active';
        return done(changed);
      }
      if (c.reg && c.reg.site_id !== body.site_id && c.reg.state === 'active' && body.replace !== true) return refuse(409, 'other_site_active');
      const next = { site_id: body.site_id, canonical_base: body.canonical_base, article_path: ARTICLE_PATH, state: 'active' };
      const changed = JSON.stringify(c.reg) !== JSON.stringify(next);
      c.reg = next;
      return done(changed);
    }
    if (action !== 'deactivate' && action !== 'retire') return refuse(400, 'invalid_request');
    if (!c.reg) return done(false);
    if (c.reg.site_id !== body.site_id) return refuse(409, 'other_site_active');
    const state = action === 'retire' ? 'retired' : 'inactive';
    const changed = c.reg.state !== state; c.reg.state = state;
    return done(changed);
  }

  return {
    reset() { companies = new Map(); calls = []; down = false; },
    /** この口の道なら答えを返す。違えば null */
    handle(req, url, rawBody) {
      const route = `${req.method} ${url.pathname}`;
      if (route === 'POST /__test/seo') {
        let b = {}; try { b = JSON.parse(rawBody || '{}'); } catch { return refuse(400, 'invalid_request'); }
        if (b.reset) { this.reset(); return json(200, { ok: true }); }
        if (typeof b.down === 'boolean') down = b.down;
        if (typeof b.cid === 'string') {
          const c = companies.get(b.cid) ?? { seo: false, hpCancelled: false, reg: null };
          if (typeof b.seo === 'boolean') c.seo = b.seo;
          if (typeof b.hp_cancelled === 'boolean') { c.hpCancelled = b.hp_cancelled; if (c.hpCancelled && c.reg) c.reg.state = 'retired'; }
          companies.set(b.cid, c);
        }
        return json(200, { ok: true, down });
      }
      if (route === 'GET /__test/seo') {
        const cid = url.searchParams.get('cid') || '';
        const c = companies.get(cid);
        return json(200, { seo: c?.seo ?? null, registration: c ? regOut(c) : null, calls: calls.filter((x) => !cid || x.body.cid === cid) });
      }
      if (url.pathname === '/api/hp/seo/publication-target') {
        const key = secret();
        const auth = !!key && req.headers['x-laru-secret'] === key;
        if (req.method === 'GET') {
          if (!auth) return refuse(401, 'unauthorized');
          const cid = url.searchParams.get('cid') || '';
          const c = companies.get(cid);
          return c ? json(200, { ok: true, cid, seo_enabled: c.seo, registration: regOut(c) }) : refuse(404, 'not_found');
        }
        if (req.method !== 'POST') return refuse(405, 'method_not_allowed');
        let body = {}; try { body = JSON.parse(rawBody || '{}'); } catch { return refuse(400, 'invalid_request'); }
        const answer = !auth ? refuse(401, 'unauthorized') : down ? json(503, { ok: false, error: 'unavailable' }) : target(body);
        calls.push({ body, auth, status: answer.status });
        return answer;
      }
      const m = /^\/api\/seo\/content\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname);
      if (m && req.method === 'GET') {
        const cid = decodeURIComponent(m[1]);
        const c = companies.get(cid);
        if (!c || !c.seo) return json(404, { error: 'not_found' });
        if (!m[2]) return json(200, { items: ARTICLES.map((a) => item(cid, c, a)), has_next: false, total: ARTICLES.length, publication: publication(c) }, { 'cache-control': 'public, max-age=300' });
        const a = ARTICLES.find((x) => x.slug === decodeURIComponent(m[2]));
        if (!a) return json(404, { error: 'not_found' });
        // ETag は記事だけで決まる（公開先が替わっても同じ）：確かめ直しの印を付けて聞くと、前の答えのまま 304 になる
        const etag = `"a${a.id}"`;
        if (req.headers['if-none-match'] === etag) return { status: 304, headers: { etag }, text: '' };
        return json(200, { ...item(cid, c, a), content_html: bodyOf(a, url), lead_image_url: a.lead_image_url ?? '', author: '', status: 'published', indexable: true, is_primary_target: canonical(c), publication: publication(c) }, { 'cache-control': 'public, max-age=300', etag });
      }
      // 会社のブログが読む口（鍵なし）。一覧と、記事 1 本
      const list = /^\/api\/seo\/public\/([^/]+)\/articles$/.exec(url.pathname);
      if (list && req.method === 'GET') {
        return json(200, { success: true, articles: BLOG.map((x) => ({ slug: x.slug, title: x.title, meta_description: x.meta_description, thumbnail_url: x.thumbnail_url ?? null, published_date: x.published_at, updated_at: x.updated_at })), has_more: false });
      }
      const one = /^\/api\/seo\/public_article_data\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (one && req.method === 'GET') {
        const x = BLOG.find((y) => y.slug === decodeURIComponent(one[2]));
        if (!x) return json(404, { success: false, error: 'not_found' });
        return json(200, { success: true, article: { slug: x.slug, title: x.title, meta_description: x.meta_description, thumbnail_url: x.thumbnail_url ?? null, lead_image_url: x.lead_image_url ?? '', published_date: x.published_at, updated_at: x.updated_at, content: bodyOf(x, url), content_format: 'html', invite: x.slug === 'first-article' ? INVITE : null } });
      }
      const blog = /^\/blog\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (blog && req.method === 'GET') {
        const cid = decodeURIComponent(blog[1]); const c = companies.get(cid);
        const a = ARTICLES.find((x) => x.slug === decodeURIComponent(blog[2]));
        if (!c || !c.seo || !a) return { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, text: 'not found' };
        if (canonical(c)) return { status: 301, headers: { location: urlOf(cid, c, a.slug), 'cache-control': 'no-store' }, text: '' };
        return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, text: `<!doctype html><meta charset="utf-8"><title>${a.title}</title><link rel="canonical" href="${urlOf(cid, c, a.slug)}"><h1>${a.title}</h1>` };
      }
      return null;
    },
  };
}
