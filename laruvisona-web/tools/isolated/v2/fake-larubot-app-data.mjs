/*
  偽物の larubot：アプリが読む「プランの状態」と、電話・チャット・SEO の中身（2026-12-17）。手元の検証専用。

  ・プランの状態：GET /api/v1/companies/{cid}/plans（larubot.tokyo 側の 19 回目の返事の 3 章の形）
  ・中身の口：「LARU HP 側から larubot.tokyo 側へのお願い（2026-12-17）」の案の形
      GET  /api/v1/companies/{cid}/call/receptions[?limit&before&state]・/{id}　POST …/{id}/handled
      GET  /api/v1/companies/{cid}/chat/conversations[?limit&before&state]・/{id}　POST …/{id}/messages
      GET  /api/v1/companies/{cid}/seo/articles[?limit&before&status]・/{id}　POST …/{id}/publish
    本物の larubot の答えが決まったら、ここを合わせる。
  ・どれも実在しない見本（名前・電話番号・会話・記事）。時刻は「いま」から何分前、で作る（開いた日の「今日」に並ぶ）
  ・/__test/app-data（POST）：{ reply, publish, missing: ['call'|'chat'|'seo'], denied: [...], setup, limit, tzOffsetMin, webSession, setupScreens } で、出し方を切り替える
    （tzOffsetMin：「今日」を数える時間帯。既定は日本時間の 540。画面を撮るときに、撮る側の時間帯に合わせる）
*/
const PRODUCT = { call: 'LARU CALL', chat: 'LARUbot', seo: 'LARU SEO' };

const NAMES = ['田中', '鈴木', '佐藤', '高橋', '伊藤', '渡辺', '山本', '中村', '小林', '加藤'];
const CALL_TITLES = ['外壁の塗り替えの見積もり', 'キッチンの交換の相談', '営業時間の確認', '浴室リフォームの現地調査の日程', '見積書の再送のお願い', '屋根の雨漏りの相談', '工事の日程の変更', '担当者への折り返しのお願い', '玄関ドアの交換の費用', '床の張り替えの相談'];

function seedCompany(cid) {
  if (cid !== 'cmp_test') return { receptions: [], conversations: [], articles: [] };
  // 電話：新しい 6 件は手で作り、古い分は同じ形で並べる（「さらに読み込む」を確かめられる数にする）
  const receptions = [
    { id: '1042', min: 25, name: '田中 様', number: '090-0000-0142', title: '外壁の塗り替えの見積もり', callback: true, handled: false, sec: 95,
      summary: '外壁の塗り替えの見積もりのご依頼。築 15 年・2 階建て。今週中の折り返しをご希望。',
      fields: [['ご用件', '外壁の塗り替えの見積もり'], ['お名前', '田中 様'], ['折り返し先', '090-0000-0142'], ['ご希望の日時', '平日の午後']],
      transcript: [['ai', 'お電話ありがとうございます。さくら住まい工房です。ご用件をうかがいます。'], ['caller', '外壁の塗り替えの見積もりをお願いしたいのですが。'], ['ai', 'ありがとうございます。建物の築年数と階数を教えていただけますか。'], ['caller', '築 15 年で、2 階建てです。'], ['ai', '承知しました。担当者から折り返します。ご都合のよい時間はございますか。'], ['caller', '平日の午後なら出られます。']] },
    { id: '1041', min: 130, name: '鈴木 様', number: '080-0000-0241', title: 'キッチンの交換の相談', callback: true, handled: false, sec: 142,
      summary: 'キッチンの交換のご相談。ショールームの見学もご希望。土曜日の午前に折り返しをご希望。',
      fields: [['ご用件', 'キッチンの交換の相談'], ['お名前', '鈴木 様'], ['折り返し先', '080-0000-0241'], ['ご希望の日時', '土曜日の午前']],
      transcript: [['ai', 'お電話ありがとうございます。さくら住まい工房です。'], ['caller', 'キッチンを新しくしたくて、相談できますか。'], ['ai', 'はい。担当者から折り返します。ご希望の日時を教えてください。'], ['caller', '土曜日の午前でお願いします。']] },
    { id: '1040', min: 245, name: '佐藤 様', number: '03-0000-0340', title: '営業時間の確認', callback: false, handled: true, sec: 48, by: '見本 太郎',
      summary: '営業時間のお問い合わせ。平日 9 時から 18 時とお伝えしました。折り返しは不要です。',
      fields: [['ご用件', '営業時間の確認'], ['お名前', '佐藤 様']],
      transcript: [['ai', 'お電話ありがとうございます。さくら住まい工房です。'], ['caller', '営業時間を教えてください。'], ['ai', '平日の 9 時から 18 時まで営業しております。']] },
    { id: '1039', min: 330, name: null, number: null, title: null, callback: false, handled: true, sec: 12, by: '見本 太郎',
      summary: 'ご用件をうかがう前に、お電話が切れました。', fields: [], transcript: null },
    { id: '1038', min: 60 * 26, name: '高橋 様', number: '090-0000-0438', title: '浴室リフォームの現地調査の日程', callback: true, handled: true, sec: 121, by: '見本 太郎',
      summary: '浴室リフォームの現地調査の日程のご相談。来週の火曜日をご希望。', fields: [['ご用件', '浴室リフォームの現地調査の日程'], ['お名前', '高橋 様'], ['折り返し先', '090-0000-0438']], transcript: null },
    { id: '1037', min: 60 * 50, name: '伊藤 様', number: '080-0000-0537', title: '見積書の再送のお願い', callback: false, handled: true, sec: 64, by: '見本 太郎',
      summary: '先週お送りした見積書を、もう一度メールで送ってほしいとのご依頼。', fields: [['ご用件', '見積書の再送のお願い'], ['お名前', '伊藤 様']], transcript: null },
  ];
  for (let i = 0; i < 36; i++) {
    const id = String(1036 - i);
    const name = `${NAMES[i % NAMES.length]} 様`;
    const title = CALL_TITLES[(i + 5) % CALL_TITLES.length];
    receptions.push({ id, min: 60 * (72 + i * 7), name, number: `090-0000-${String(1000 + i).padStart(4, '0')}`, title, callback: i % 3 === 0, handled: true, sec: 40 + ((i * 37) % 160), by: '見本 太郎',
      summary: `${title}のお電話。担当者が対応しました。`, fields: [['ご用件', title], ['お名前', name]], transcript: null });
  }
  const conversations = [
    { id: 'c_2051', min: 12, startMin: 19, channel: 'web', name: null, open: true, unread: true,
      messages: [['visitor', 'リフォームの相談をしたいです。', 19], ['ai', 'ありがとうございます。どの場所のリフォームをお考えですか。', 19], ['visitor', '浴室です。費用の目安を知りたいです。', 16], ['ai', '浴室のリフォームは、内容によって 80 万円から 150 万円ほどが目安です。くわしい費用は、現地を拝見してからお出しします。', 16], ['visitor', '担当の方と直接お話しできますか？', 12], ['ai', '担当者におつなぎします。少しお待ちください。', 12]] },
    { id: 'c_2050', min: 80, startMin: 86, channel: 'line', name: '山田 様', open: false, unread: false,
      messages: [['visitor', '土曜日に見学はできますか？', 86], ['ai', 'はい、土曜日は 10 時から 17 時までショールームを開けております。ご予約なしでもご覧いただけます。', 86], ['visitor', 'ありがとうございます。行ってみます。', 80]] },
    { id: 'c_2049', min: 185, startMin: 190, channel: 'web', name: null, open: false, unread: false,
      messages: [['visitor', 'お見積もりは無料ですか？', 190], ['ai', 'はい、お見積もりは無料です。現地の調査も無料でうかがいます。', 190], ['visitor', 'わかりました。', 185]] },
    { id: 'c_2048', min: 60 * 25, startMin: 60 * 25 + 8, channel: 'web', name: '小林 様', open: false, unread: false,
      messages: [['visitor', '対応エリアを教えてください。', 60 * 25 + 8], ['ai', '東京都と神奈川県の全域にうかがいます。', 60 * 25 + 8], ['visitor', '横浜市ですが、大丈夫ですか。', 60 * 25 + 3], ['staff', '担当の見本です。横浜市もうかがえます。ご希望の日をお知らせください。', 60 * 25]] },
    { id: 'c_2047', min: 60 * 49, startMin: 60 * 49 + 4, channel: 'line', name: null, open: false, unread: false,
      messages: [['visitor', '工事の期間はどのくらいですか？', 60 * 49 + 4], ['ai', '浴室のリフォームは、3 日から 5 日ほどが目安です。', 60 * 49]] },
  ];
  const body = (lead, points) => `<h2>${lead}</h2><p>外壁や水まわりのリフォームは、時期と進め方で、費用と仕上がりが変わります。この記事では、はじめての方にも分かるように、順番にまとめます。</p><h3>まず確かめること</h3><ul>${points.map((p) => `<li>${p}</li>`).join('')}</ul><h3>費用の目安</h3><table><thead><tr><th>内容</th><th>目安</th><th>期間</th></tr></thead><tbody><tr><td>部分の補修</td><td>10 万円から</td><td>1 日から</td></tr><tr><td>全体の工事</td><td>80 万円から</td><td>1 週間から</td></tr></tbody></table><blockquote>見積もりは、2 社以上で比べると、内容の違いが分かりやすくなります。</blockquote><h3>まとめ</h3><p>気になる所が見つかったら、早めに相談するのが近道です。<a href="https://example.jp/contact">お問い合わせはこちら</a>。</p><script>window.__bad = 1</script>`;
  const articles = [
    { id: 'a_907', title: '浴室リフォームで失敗しない 3 つの点', status: 'scheduled', keyword: '浴室リフォーム 失敗', updMin: 60 * 5, schedMin: -60 * 44, description: '浴室のリフォームで、あとから困りやすい 3 つの点と、その防ぎ方をまとめます。', points: ['広さと出入り口の幅', '換気と掃除のしやすさ', '工事の間のお風呂の使い方'] },
    { id: 'a_906', title: '外壁塗装の時期の見分け方と、費用の目安', status: 'published', keyword: '外壁塗装 時期', updMin: 60 * 30, pubMin: 60 * 30, url: 'https://example.jp/blog/gaiheki-jiki', description: '外壁の塗り替えは、いつ頼むのがよいか。見た目で分かる合図と、費用の目安をまとめます。', points: ['手で触ると白い粉が付く', '細かいひびが入っている', '前の塗り替えから 10 年以上たっている'] },
    { id: 'a_905', title: 'キッチンの交換にかかる日数と、工事の流れ', status: 'draft', keyword: 'キッチン 交換 日数', updMin: 60 * 52, description: 'キッチンの交換は、何日かかるのか。工事の流れと、その間の過ごし方をまとめます。', points: ['いまのキッチンの大きさ', '配管の位置', 'ごみの出し方'] },
    { id: 'a_904', title: '屋根の雨漏りを見つけたら、最初にすること', status: 'published', keyword: '屋根 雨漏り 応急処置', updMin: 60 * 24 * 6, pubMin: 60 * 24 * 6, url: 'https://example.jp/blog/amamori', description: '雨漏りを見つけたときに、まず自分でできることと、頼むときの伝え方をまとめます。', points: ['ぬれている場所の写真を撮る', 'バケツと布で受ける', '雨の日と晴れの日の様子を書き留める'] },
    { id: 'a_903', title: '床の張り替えは、重ね張りと張り替えのどちらがよいか', status: 'published', keyword: '床 張り替え 重ね張り', updMin: 60 * 24 * 12, pubMin: 60 * 24 * 12, url: 'https://example.jp/blog/yuka', description: '床の工事の 2 つのやり方を、費用・日数・仕上がりで比べます。', points: ['床の下の傷み', '段差の出かた', 'ドアとの当たり'] },
    { id: 'a_902', title: '玄関ドアの交換で、家の印象を変える', status: 'draft', keyword: '玄関ドア 交換', updMin: 60 * 24 * 13, description: '玄関ドアを替えると、見た目と使いやすさがどう変わるかをまとめます。', points: ['断熱', '鍵の種類', '色と取っ手'] },
    { id: 'a_901', title: 'リフォームの見積書の読み方', status: 'published', keyword: 'リフォーム 見積書 見方', updMin: 60 * 24 * 20, pubMin: 60 * 24 * 20, url: 'https://example.jp/blog/mitsumori', description: '見積書の「一式」の中身と、比べるときに見る所をまとめます。', points: ['工事の範囲', '材料の名前と数', '保証の期間'] },
  ].map((a) => ({ ...a, body_html: body(a.title, a.points) }));
  return { receptions, conversations, articles };
}

export function createAppData({ now = Date.now } = {}) {
  let data = new Map();
  const FLAGS = () => ({ reply: false, publish: false, missing: [], denied: [], setup: 'ready', limit: 'ok', tzOffsetMin: 540, webSession: false, setupScreens: false });
  let flags = FLAGS();
  const of = (cid) => { if (!data.has(cid)) data.set(cid, seedCompany(cid)); return data.get(cid); };
  const ago = (min) => new Date(now() - min * 60_000).toISOString();
  const dayOf = (iso) => new Date(Date.parse(iso) + flags.tzOffsetMin * 60_000).toISOString().slice(0, 10);
  const today = (iso) => dayOf(iso) === dayOf(new Date(now()).toISOString());
  const fail = (status, error, error_description) => [status, { error, error_description }];
  const days = (n) => new Date(now() + n * 86_400_000).toISOString();

  /** その会社のプランの状態（見本）。cmp_test：全部をアプリで契約中。cmp_b：LARUbot の無料だけ。ほか：何も無い */
  function plans(cid) {
    if (cid === 'cmp_test') {
      const store = (product) => ({ store: 'app_store', product, state: 'active', period_end: days(21), auto_renew: true });
      return {
        bot: { plan: 'starter', source: 'app_store', manage: 'app', limit: 'ok', store: store('jp.laruvisona.laru.bot.starter.monthly'), in_app_screens: flags.setupScreens ? ['setup'] : [] },
        seo: { plan: 'starter', source: 'app_store', manage: 'app', limit: 'ok', store: store('jp.laruvisona.laru.seo.starter.monthly'), in_app_screens: flags.setupScreens ? ['setup'] : [] },
        call: { plan: 'standard', source: 'app_store', manage: 'app', limit: flags.limit, in_app: true, setup: flags.setup,
          calls: flags.limit === 'reached' ? { included: 130, used: 130, credits: 0, left: 0, period_end: days(21) } : { included: 130, used: 42, credits: 0, left: 88, period_end: days(21) },
          options: {}, store: store('jp.laruvisona.laru.call.standard.monthly') },
      };
    }
    if (cid === 'cmp_b') return { bot: { plan: 'free', source: 'free', manage: 'app', limit: 'ok', store: null }, seo: { plan: null, source: null, manage: null, limit: 'ok', store: null }, call: { plan: null, source: null, manage: null, limit: 'ok', in_app: false, setup: 'none', calls: null, options: {}, store: null } };
    return { bot: { plan: null, source: null }, seo: { plan: null, source: null }, call: { plan: null, source: null, setup: 'none' } };
  }

  const receptionRow = (r) => ({ id: r.id, at: ago(r.min), caller_name: r.name, caller_number: r.number, title: r.title, callback: r.callback, handled: r.handled, duration_sec: r.sec });
  const receptionFull = (r, canHandle) => ({ ...receptionRow(r), summary: r.summary, fields: r.fields.map(([label, value]) => ({ label, value })),
    transcript: r.transcript ? r.transcript.map(([who, text]) => ({ who, text })) : null,
    handled_by: r.handled ? r.by ?? null : null, handled_at: r.handled ? r.handledAt ?? ago(Math.max(1, r.min - 20)) : null, can_handle: canHandle });
  const lastVisitor = (c) => [...c.messages].reverse().find((m) => m[0] === 'visitor')?.[1] ?? null;
  const conversationRow = (c) => ({ id: c.id, at: ago(c.min), started_at: ago(c.startMin), channel: c.channel, visitor_name: c.name, preview: lastVisitor(c), open: c.open, unread: c.unread });
  const conversationFull = (c, canReply) => ({ ...conversationRow(c), messages: c.messages.map(([who, text, min]) => ({ who, text, at: ago(min) })), can_reply: canReply && flags.reply });
  const articleRow = (a) => ({ id: a.id, title: a.title, status: a.status, keyword: a.keyword, updated_at: ago(a.updMin),
    published_at: a.status === 'published' ? ago(a.pubMin ?? a.updMin) : null, scheduled_at: a.status === 'scheduled' ? ago(a.schedMin) : null, url: a.status === 'published' ? a.url ?? null : null });
  const articleFull = (a, canPublish) => ({ ...articleRow(a), description: a.description, body_html: a.body_html, can_publish: canPublish && flags.publish && a.status !== 'published' });

  /** ページ送り：?limit（上限 50）と ?before（前の答えの next＝最後の行の id） */
  function pageOf(rows, query) {
    const limit = Math.max(1, Math.min(50, Number(query.get('limit')) || 30));
    const before = query.get('before');
    const from = before ? rows.findIndex((r) => r.id === before) + 1 : 0;
    const items = rows.slice(from, from + limit);
    return { items, next: from + limit < rows.length && items.length ? items[items.length - 1].id : null };
  }

  return {
    reset() { data = new Map(); flags = FLAGS(); },
    setFlags(next) { flags = { ...flags, ...next }; return flags; },
    getFlags() { return flags; },
    /**
     * who：{ permOf(cid) → その会社での権限（admin・member・readonly）。会社に入っていなければ null }
     * 答え：[status, json]。この部品の道でなければ null
     */
    handle(method, pathname, query, body, who) {
      const m = /^\/api\/v1\/companies\/([^/]+)\/(plans|call\/receptions|chat\/conversations|seo\/articles)(?:\/([^/]+))?(?:\/(handled|messages|publish))?$/.exec(pathname);
      if (!m) return null;
      const cid = decodeURIComponent(m[1]);
      const [, , kind, rawId, action] = m;
      const id = rawId ? decodeURIComponent(rawId) : null;
      const perm = who.permOf(cid);
      if (!perm) return fail(403, 'forbidden', 'この会社のメンバーではありません。');
      if (kind === 'plans') return method === 'GET' && !id ? [200, { cid, services: plans(cid) }] : [404, { error: 'not_found' }];
      const svc = kind.split('/')[0];
      if (flags.missing.includes(svc)) return [404, { error: 'not_found' }];
      const p = plans(cid)[svc === 'chat' ? 'bot' : svc];
      if (!p.plan && !p.source) return fail(403, 'no_contract', `この会社は ${PRODUCT[svc]} をご契約いただいていません。`);
      if (flags.denied.includes(svc)) return fail(403, 'forbidden', `${PRODUCT[svc]} の内容を見る権限がありません。会社の管理者にご確認ください。`);
      const d = of(cid);
      const write = perm === 'admin' || perm === 'member';

      if (svc === 'call') {
        if (!id) {
          if (method !== 'GET') return [405, { error: 'method_not_allowed' }];
          const all = d.receptions;
          const rows = query.get('state') === 'open' ? all.filter((r) => !r.handled) : all;
          const pg = pageOf(rows, query);
          return [200, { cid, counts: { today: all.filter((r) => today(ago(r.min))).length, open: all.filter((r) => !r.handled).length }, items: pg.items.map(receptionRow), next: pg.next }];
        }
        const r = d.receptions.find((x) => x.id === id);
        if (!r) return fail(404, 'not_found', 'この受付は見つかりませんでした。');
        if (!action && method === 'GET') return [200, receptionFull(r, write)];
        if (action === 'handled' && method === 'POST') {
          if (!write) return fail(403, 'forbidden', '「対応済み」を付ける権限がありません。');
          if (typeof body.handled !== 'boolean') return fail(400, 'invalid_request', 'handled は true か false で送ってください。');
          r.handled = body.handled; r.by = body.handled ? '見本 太郎' : null; r.handledAt = body.handled ? new Date(now()).toISOString() : null;
          return [200, receptionFull(r, write)];
        }
        return [404, { error: 'not_found' }];
      }
      if (svc === 'chat') {
        if (!id) {
          if (method !== 'GET') return [405, { error: 'method_not_allowed' }];
          const all = d.conversations;
          const rows = query.get('state') === 'open' ? all.filter((c) => c.open) : all;
          const pg = pageOf(rows, query);
          return [200, { cid, counts: { today: all.filter((c) => today(ago(c.min))).length, open: all.filter((c) => c.open).length }, items: pg.items.map(conversationRow), next: pg.next }];
        }
        const c = d.conversations.find((x) => x.id === id);
        if (!c) return fail(404, 'not_found', 'この会話は見つかりませんでした。');
        if (!action && method === 'GET') { c.unread = false; return [200, conversationFull(c, write)]; }
        if (action === 'messages' && method === 'POST') {
          if (!write || !flags.reply) return fail(403, 'forbidden', 'この会話には返信できません。');
          const text = typeof body.text === 'string' ? body.text.trim() : '';
          if (!text || text.length > 1000) return fail(400, 'invalid_request', '返信は 1〜1000 文字で送ってください。');
          c.messages.push(['staff', text, 0]); c.min = 0; c.open = false;
          return [200, conversationFull(c, write)];
        }
        return [404, { error: 'not_found' }];
      }
      // seo
      if (!id) {
        if (method !== 'GET') return [405, { error: 'method_not_allowed' }];
        const all = d.articles;
        const status = query.get('status');
        const rows = status && status !== 'all' ? all.filter((a) => a.status === status) : all;
        const pg = pageOf(rows, query);
        const n = (s) => all.filter((a) => a.status === s).length;
        return [200, { cid, counts: { published: n('published'), scheduled: n('scheduled'), draft: n('draft'), this_month: all.filter((a) => a.updMin < 60 * 24 * 14).length }, items: pg.items.map(articleRow), next: pg.next }];
      }
      const a = d.articles.find((x) => x.id === id);
      if (!a) return fail(404, 'not_found', 'この記事は見つかりませんでした。');
      if (!action && method === 'GET') return [200, articleFull(a, perm === 'admin')];
      if (action === 'publish' && method === 'POST') {
        if (perm !== 'admin' || !flags.publish) return fail(403, 'forbidden', 'この記事は、ここからは公開できません。');
        a.status = 'published'; a.pubMin = 0; a.updMin = 0; a.url = a.url ?? `https://example.jp/blog/${a.id}`;
        return [200, articleFull(a, true)];
      }
      return [404, { error: 'not_found' }];
    },
  };
}
