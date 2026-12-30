/*
  偽物の larubot：アプリが読む「プランの状態」と、電話・チャット・SEO の中身（2026-12-17）。手元の検証専用。

  ・形は、larubot.tokyo 側の 21 回目の返事（出荷 330）に合わせてある：
      GET  /api/v1/companies/{cid}/plans（いちばん上に sample_company）
      GET  /api/v1/companies/{cid}/call/receptions[?limit&before&state]・/{id}　POST …/{id}/handled
      GET  /api/v1/companies/{cid}/chat/conversations[?limit&before&state]・/{id}　POST …/{id}/messages（G の案）
      GET  /api/v1/companies/{cid}/seo/articles[?limit&before&status]・/{id}　POST …/{id}/publish（G の案）
      PUT・DELETE …/seo/articles/{id}（larubot.tokyo 側の 28 回目の 3 章。flags.articleEdit のときだけ can_edit・can_delete を true にする）
    電話：一覧の番号はマスクした形・中身はそのまま。状態は open／taken／done／none。SEO：公開の予定は無い・公開した時刻は無い。
    どの一覧・中身にも sample（見本か）が付く。
  ・会社：cmp_test＝全部を契約中（本物に見立てた見本のデータ）。cmp_b＝審査用の会社（sample_company。契約が無くても、口が「見本」を返す）。
  ・どれも実在しない見本（名前・電話番号・会話・記事）。時刻は「いま」から何分前、で作る（開いた日の「今日」に並ぶ）
  ・/__test/app-data（POST）：{ reply, publish, missing: ['call'|'chat'|'seo'], denied: [...], setup, limit, tzOffsetMin, webSession, setupScreens, sampleCompany } で、出し方を切り替える
    （tzOffsetMin：「今日」を数える時間帯。既定は日本時間の 540。画面を撮るときに、撮る側の時間帯に合わせる。sampleCompany：cmp_b を審査用の会社として扱うか。既定は true）
*/
const PRODUCT = { call: 'LARU CALL', chat: 'LARUbot', seo: 'LARU SEO' };

const NAMES = ['田中', '鈴木', '佐藤', '高橋', '伊藤', '渡辺', '山本', '中村', '小林', '加藤'];
const CALL_TITLES = ['外壁の塗り替えの見積もり', 'キッチンの交換の相談', '営業時間の確認', '浴室リフォームの現地調査の日程', '見積書の再送のお願い', '屋根の雨漏りの相談', '工事の日程の変更', '担当者への折り返しのお願い', '玄関ドアの交換の費用', '床の張り替えの相談'];

/** 審査用の会社の見本（larubot の 21 回目の返事の答えの例と同じ並び・同じ ID） */
function sampleCompany() {
  return {
    sample: true,
    receptions: [
      { id: 'sample-1', min: 25, name: '見本 太郎 様', number: '090-0000-0001', title: '外壁の塗り替えの見積もりのご依頼', callback: true, callbackLabel: '折り返し希望', handled: false, sec: 95,
        summary: '見本 太郎 様からのお電話です。外壁の塗り替えの見積もりのご依頼。築 15 年・2 階建て。今週中の折り返しをご希望です。',
        fields: [['ご用件', '外壁の塗り替えの見積もり'], ['折り返しのご希望', '折り返し希望（平日の午後）'], ['折り返し先', '090-****-0001'], ['誰から', '見本 太郎 様']],
        transcript: [['ai', 'お電話ありがとうございます。見本工務店です。'], ['caller', '外壁の塗り替えの見積もりをお願いしたいのですが。'], ['ai', 'かしこまりました。担当者から折り返しご連絡します。ご都合のよい時間はございますか。'], ['caller', '平日の午後でお願いします。']] },
      { id: 'sample-2', min: 170, name: '見本 花子 様', number: '080-0000-0002', title: '営業時間の確認', callback: false, callbackLabel: '不要', none: true, handled: true, sec: 42,
        summary: '見本 花子 様からのお電話です。土曜日の営業時間のお問い合わせ。AI が登録内容からお答えしました。',
        fields: [['ご用件', '土曜日の営業時間の確認'], ['折り返しのご希望', '不要（通話の中で回答済み）'], ['誰から', '見本 花子 様']],
        transcript: [['caller', '土曜日は何時までやっていますか。'], ['ai', '土曜日は 10 時から 17 時まで営業しております。']] },
      { id: 'sample-3', min: 60 * 24 + 50, name: null, number: '03-0000-0003', title: '資料の送付のご希望', callback: true, callbackLabel: '折り返し希望', handled: false, sec: 71,
        summary: '資料の送付のご希望のお電話です。', fields: [['ご用件', '資料の送付のご希望'], ['折り返しのご希望', '折り返し希望']], transcript: null },
      { id: 'sample-4', min: 60 * 49 + 50, name: '見本 次郎 様', number: '070-0000-0004', title: 'ご予約の変更のご相談', callback: true, callbackLabel: '折り返し希望', handled: true, sec: 120, by: '見本の担当者',
        summary: 'ご予約の変更のご相談のお電話です。担当者が対応しました。', fields: [['ご用件', 'ご予約の変更のご相談'], ['誰から', '見本 次郎 様']], transcript: null },
    ],
    conversations: [
      { id: 'sample-c1', min: 2, startMin: 8, channel: 'web', name: null, open: true, unread: true,
        messages: [['visitor', '土曜日に見学はできますか？', 8], ['ai', 'はい、土曜日は 10 時から 17 時まで見学いただけます。ご希望の時間はございますか。', 7], ['visitor', '担当の方と直接お話ししたいです。', 6], ['ai', '担当者におつなぎします。少々お待ちください。', 5]] },
      { id: 'sample-c2', min: 85, startMin: 91, channel: 'web', name: '見本 花子', open: false, unread: false, messages: [['visitor', '料金を教えてください', 91], ['ai', '内容によって変わります。まずはご相談ください。', 90]] },
      { id: 'sample-c3', min: 390, startMin: 396, channel: 'line', name: null, open: false, unread: false, messages: [['visitor', '駐車場はありますか', 396], ['ai', 'はい、建物の前に 2 台ぶんございます。', 395]] },
      { id: 'sample-c4', min: 60 * 48 + 10, startMin: 60 * 48 + 16, channel: 'web', name: null, open: false, unread: false,
        messages: [['visitor', '予約の変更をしたいです', 60 * 48 + 16], ['ai', '担当者におつなぎします。', 60 * 48 + 15], ['staff', '担当の見本です。ご希望の日時をお知らせください。', 60 * 48 + 14], ['visitor', '来週の火曜日の午後でお願いします。', 60 * 48 + 13], ['staff', '承知しました。火曜日の 14 時で変更しました。', 60 * 48 + 12]] },
    ],
    articles: [
      { id: 'sample-a1', title: '外壁塗装の時期の見分け方（見本）', status: 'published', keyword: '外壁塗装 時期', updMin: 60 * 66, crtMin: 60 * 67, description: '外壁の塗り替えの時期を、見た目で見分けるポイントをまとめました。',
        body_html: '<h2>塗り替えの目安</h2><p>外壁を手でさわって白い粉が付くときは、塗り替えの目安です。</p><h2>確かめる場所</h2><p>日当たりのよい南側と、雨のかかりやすい北側の両方を見ます。</p>' },
      { id: 'sample-a2', title: '屋根の点検でよくある質問（見本）', status: 'published', keyword: '屋根 点検', updMin: 60 * 149, crtMin: 60 * 150, description: '屋根の点検について、よくいただく質問をまとめました。', body_html: '<h2>点検の時期</h2><p>10 年に 1 回が目安です。</p>' },
      { id: 'sample-a3', title: '雨どいの掃除の手順（見本）', status: 'draft', keyword: '雨どい 掃除', updMin: 60 * 9, crtMin: 60 * 10, description: '雨どいの掃除の手順と、気を付けることを書いた下書きです。', body_html: '<h2>用意するもの</h2><p>軍手・ほうき・バケツを用意します。</p><p>（下書き：写真をあとで足します）</p>' },
      { id: 'sample-a4', title: '冬の結露の対策（見本）', status: 'draft', keyword: '結露 対策', updMin: 60 * 3, crtMin: 60 * 4, description: '冬の結露を減らす、手軽な対策の下書きです。', body_html: '<h2>換気</h2><p>朝と夜に 5 分ずつ窓を開けます。</p>' },
    ],
  };
}

function seedCompany(cid, flags) {
  if (cid === 'cmp_b' && flags.sampleCompany) return sampleCompany();
  if (cid !== 'cmp_test') return { receptions: [], conversations: [], articles: [] };
  // 電話：新しい 6 件は手で作り、古い分は同じ形で並べる（「さらに読み込む」を確かめられる数にする）
  const receptions = [
    { id: '1042', min: 25, name: '田中 様', number: '090-0000-0142', title: '外壁の塗り替えの見積もり', callback: true, callbackLabel: '折り返し希望', handled: false, sec: 95,
      summary: '外壁の塗り替えの見積もりのご依頼。築 15 年・2 階建て。今週中の折り返しをご希望。',
      fields: [['ご用件', '外壁の塗り替えの見積もり'], ['お名前', '田中 様'], ['折り返し先', '090-0000-0142'], ['ご希望の日時', '平日の午後']],
      transcript: [['ai', 'お電話ありがとうございます。さくら住まい工房です。ご用件をうかがいます。'], ['caller', '外壁の塗り替えの見積もりをお願いしたいのですが。'], ['ai', 'ありがとうございます。建物の築年数と階数を教えていただけますか。'], ['caller', '築 15 年で、2 階建てです。'], ['ai', '承知しました。担当者から折り返します。ご都合のよい時間はございますか。'], ['caller', '平日の午後なら出られます。']] },
    { id: '1041', min: 130, name: '鈴木 様', number: '080-0000-0241', title: 'キッチンの交換の相談', callback: true, callbackLabel: '折り返し希望', handled: false, takenBy: '見本 花子', sec: 142,
      summary: 'キッチンの交換のご相談。ショールームの見学もご希望。土曜日の午前に折り返しをご希望。',
      fields: [['ご用件', 'キッチンの交換の相談'], ['お名前', '鈴木 様'], ['折り返し先', '080-0000-0241'], ['ご希望の日時', '土曜日の午前']],
      transcript: [['ai', 'お電話ありがとうございます。さくら住まい工房です。'], ['caller', 'キッチンを新しくしたくて、相談できますか。'], ['ai', 'はい。担当者から折り返します。ご希望の日時を教えてください。'], ['caller', '土曜日の午前でお願いします。']] },
    { id: '1040', min: 245, name: '佐藤 様', number: '03-0000-0340', title: '営業時間の確認', callback: false, handled: true, sec: 48, by: '見本 太郎',
      summary: '営業時間のお問い合わせ。平日 9 時から 18 時とお伝えしました。折り返しは不要です。',
      fields: [['ご用件', '営業時間の確認'], ['お名前', '佐藤 様']],
      transcript: [['ai', 'お電話ありがとうございます。さくら住まい工房です。'], ['caller', '営業時間を教えてください。'], ['ai', '平日の 9 時から 18 時まで営業しております。']] },
    { id: '1039', min: 330, name: null, number: null, title: null, callback: false, none: true, handled: true, sec: 12,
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
    { id: 'a_907', title: '浴室リフォームで失敗しない 3 つの点', status: 'draft', keyword: '浴室リフォーム 失敗', updMin: 60 * 5, description: '浴室のリフォームで、あとから困りやすい 3 つの点と、その防ぎ方をまとめます。', points: ['広さと出入り口の幅', '換気と掃除のしやすさ', '工事の間のお風呂の使い方'] },
    { id: 'a_906', title: '外壁塗装の時期の見分け方と、費用の目安', status: 'published', keyword: '外壁塗装 時期', updMin: 60 * 30, pubMin: 60 * 30, url: 'https://example.jp/blog/gaiheki-jiki', description: '外壁の塗り替えは、いつ頼むのがよいか。見た目で分かる合図と、費用の目安をまとめます。', points: ['手で触ると白い粉が付く', '細かいひびが入っている', '前の塗り替えから 10 年以上たっている'] },
    { id: 'a_905', title: 'キッチンの交換にかかる日数と、工事の流れ', status: 'draft', keyword: 'キッチン 交換 日数', updMin: 60 * 52, description: 'キッチンの交換は、何日かかるのか。工事の流れと、その間の過ごし方をまとめます。', points: ['いまのキッチンの大きさ', '配管の位置', 'ごみの出し方'] },
    { id: 'a_904', title: '屋根の雨漏りを見つけたら、最初にすること', status: 'published', keyword: '屋根 雨漏り 応急処置', updMin: 60 * 24 * 6, pubMin: 60 * 24 * 6, url: 'https://example.jp/blog/amamori', description: '雨漏りを見つけたときに、まず自分でできることと、頼むときの伝え方をまとめます。', points: ['ぬれている場所の写真を撮る', 'バケツと布で受ける', '雨の日と晴れの日の様子を書き留める'] },
    { id: 'a_903', title: '床の張り替えは、重ね張りと張り替えのどちらがよいか', status: 'published', keyword: '床 張り替え 重ね張り', updMin: 60 * 24 * 12, pubMin: 60 * 24 * 12, url: 'https://example.jp/blog/yuka', description: '床の工事の 2 つのやり方を、費用・日数・仕上がりで比べます。', points: ['床の下の傷み', '段差の出かた', 'ドアとの当たり'] },
    { id: 'a_902', title: '玄関ドアの交換で、家の印象を変える', status: 'draft', keyword: '玄関ドア 交換', updMin: 60 * 24 * 13, description: '玄関ドアを替えると、見た目と使いやすさがどう変わるかをまとめます。', points: ['断熱', '鍵の種類', '色と取っ手'] },
    { id: 'a_901', title: 'リフォームの見積書の読み方', status: 'published', keyword: 'リフォーム 見積書 見方', updMin: 60 * 24 * 20, pubMin: 60 * 24 * 20, url: 'https://example.jp/blog/mitsumori', description: '見積書の「一式」の中身と、比べるときに見る所をまとめます。', points: ['工事の範囲', '材料の名前と数', '保証の期間'] },
  ].map((a) => ({ ...a, body_html: body(a.title, a.points) }));
  return { receptions, conversations, articles };
}

/** LARU HP の契約に入っているもの（どれも source は laru_hp）。法人向けのセットは、larubot の「Web の返事 23」の 2 章 */
const IN_HP = { 'hp-bot': { bot: 'starter' }, 'hp-bot-seo': { bot: 'starter', seo: 'laru_hp' },
  'set-lite': { bot: 'starter', seo: 'lite', call: 'entry' }, 'set-standard': { bot: 'professional', seo: 'starter', call: 'standard' }, 'set-pro': { bot: 'laru_cloud', seo: 'pro', call: 'pro' } };
export function createAppData({ now = Date.now, bought = () => [], fee = () => null, number = () => null, clientOf = () => null, hpPlanOf = () => null } = {}) {
  let data = new Map();
  // replyConflict：返信を 409（ほかの人が担当中）で断る（larubot の 24 回目の 6-2）
  // 返信の画像（31 回目の 1-2）：file_id で受ける。ホームページのチャット（channel が web）の会話だけ（LINE などは 400）
  // rate：会話の中身の読み取りを、この回数だけ 429（Retry-After: 9）で断る（38 回目の 1-4）
  // chatOps：会話の担当者向けの操作（larubot の 27 回目の G-2：受け持つ・担当を変える・メモ・完了と再開・AI に戻す・定型文）を出す
  const FLAGS = () => ({ setCalls: null, aiUsed: 12, articleEdit: false, reply: false, publish: false, missing: [], denied: [], setup: 'ready', limit: 'ok', botLimit: 'ok', tzOffsetMin: 540, webSession: false, setupScreens: false, sampleCompany: true, outbound: null, outboundScreen: true, replyConflict: false, chatOps: false, operateOff: false, rate: 0 });
  const seenClientIds = new Set();   // 返信の印（client_id）：同じ印は 1 回だけ送る
  const replies = [];               // 届いた返信（試験で、送られた形を確かめる。GET /__test/app-data/replies）
  const aiCalls = [];               // 記事の本文の AI に届いた頼み（35 回目の 5 章。GET /__test/app-data/ai）
  let memoSeq = 0;                  // メモの id（見本の会話のメモは s で始まる）
  let ctxPerm = null;               // いまの呼び出しの人の役割（メモを消せるか）
  let flags = FLAGS();
  const of = (cid) => { const key = `${cid}:${flags.sampleCompany}`; if (!data.has(key)) data.set(key, seedCompany(cid, flags)); return data.get(key); };
  const isSample = (cid) => cid === 'cmp_b' && flags.sampleCompany;
  const ago = (min) => new Date(now() - min * 60_000).toISOString();
  const dayOf = (iso) => new Date(Date.parse(iso) + flags.tzOffsetMin * 60_000).toISOString().slice(0, 10);
  const today = (iso) => dayOf(iso) === dayOf(new Date(now()).toISOString());
  const fail = (status, error, error_description) => [status, { error, error_description }];
  const days = (n) => new Date(now() + n * 86_400_000).toISOString();

  /** その会社のプランの状態（見本）。cmp_test：全部をアプリで契約中。cmp_b・新しい会社：LARUbot の無料だけ */
  // アプリ内課金で買ったもの（HP のサーバーがストアの口へ送った分）を、いまの契約に重ねる
  // usage：今月のチャットの AI の返事も付ける（?usage=1。「Web の返事 08」の 3 章）
  const AI_REPLIES = { free: 100, starter: 500, professional: 3000, laru_cloud: 8000 };
  function plans(cid, usage = false) {
    // クライアントの会社（「Web の返事 10」の 2-2）：チャットと記事は、エージェンシーの契約で使える（manage は none）。電話は、エージェンシーの会社だけ
    const agency = clientOf(cid);
    if (agency) {
      const on = agency.state === 'active';
      return { bot: { plan: on ? 'lite' : 'free', source: on ? 'laru_hp' : 'free', manage: 'none', limit: 'ok', ...(usage ? { ai_replies: on ? { used: 1450, included: 2000, left: 550, level: 'ok', resets_on: '2027-01-01', own: 120 } : null } : {}) },
        seo: on ? { plan: 'laru_hp', source: 'laru_hp', manage: 'none', limit: 'ok' } : { plan: null, source: null, manage: 'none', limit: 'ok' }, call: { plan: null, source: null, manage: 'none', limit: 'ok', in_app: true, setup: null } };
    }
    const out = seededPlans(cid), inHp = cid === 'cmp_test' ? undefined : IN_HP[hpPlanOf(cid)];   // cmp_test は、全部をアプリで契約中（見本）
    if (inHp) {
      const mine = (plan) => ({ plan, source: 'laru_hp', manage: 'none', limit: 'ok' });
      for (const k of ['bot', 'seo']) if (inHp[k]) out[k] = mine(inHp[k]);
      if (inHp.call) out.call = { ...mine(inHp.call), limit: flags.limit, in_app: true, setup: fee(cid) ? 'none' : flags.setup, ...(flags.setCalls ? { calls: { credits: 0, left: Math.max(0, flags.setCalls.included - flags.setCalls.used), period_end: days(21), ...flags.setCalls } } : {}) };
    }
    for (const x of bought(cid)) {
      if (!['trial', 'active', 'grace'].includes(x.state)) continue;
      const source = x.store === 'apple' ? 'app_store' : 'google_play';
      const mine = { plan: x.plan, source, manage: 'store', limit: 'ok', store: { store: source, product: x.product, state: x.state, period_end: x.period_end, auto_renew: x.auto_renew } };
      if (x.service === 'call_option') out.call = { ...out.call, options: { ...(out.call.options ?? {}), [x.plan]: mine } };
      else out[x.service] = { ...out[x.service], ...mine };
    }
    if (fee(cid)) out.call = { ...out.call, number_fee: fee(cid), ...(number(cid) ? { number_choice: number(cid) } : {}) };
    if (usage && out.bot?.plan) {
      const included = AI_REPLIES[out.bot.plan] ?? null, used = out.bot.limit === 'reached' ? included : flags.aiUsed;
      const d = new Date(now() + 9 * 3600_000);
      out.bot = { ...out.bot, ai_replies: included === null || used === null ? null : { used, included, left: Math.max(0, included - used), level: used >= included ? 'reached' : used >= included * 0.8 ? 'warn' : 'ok', resets_on: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10) } };
    }
    return out;
  }
  function seededPlans(cid) {
    if (cid === 'cmp_test') {
      const store = (product) => ({ store: 'app_store', product, state: 'active', period_end: days(21), auto_renew: true });
      return {
        bot: { plan: 'starter', source: 'app_store', manage: 'store', limit: flags.botLimit, store: store('jp.laruvisona.laru.bot.starter.monthly'), in_app_screens: flags.setupScreens ? ['setup'] : [] },
        seo: { plan: 'starter', source: 'app_store', manage: 'store', limit: 'ok', store: store('jp.laruvisona.laru.seo.starter.monthly'), in_app_screens: flags.setupScreens ? ['setup'] : [] },
        call: { plan: 'standard', source: 'app_store', manage: 'store', limit: flags.limit, in_app: true, setup: flags.setup,
          calls: flags.limit === 'reached' ? { included: 130, used: 130, credits: 0, left: 0, period_end: days(21) } : { included: 130, used: 42, credits: 0, left: 88, period_end: days(21) },
          options: {}, store: store('jp.laruvisona.laru.call.standard.monthly'),
          // AI からの発信を使っている会社だけ（larubot の 22 回目の返事の 3-2）。screen：その人が発信の画面を使えるか
          ...(flags.outbound ? { outbound: { plan: flags.outbound, label: flags.outbound === 'sales_call' ? '営業電話（AI）' : 'フォローコール', source: 'web', manage: 'web', screen: flags.outboundScreen !== false } } : {}) },
      };
    }
    if (cid === 'cmp_b') return { bot: { plan: 'free', source: 'free', manage: 'none', limit: 'ok' }, seo: { plan: null, source: null, manage: 'none', limit: 'ok' }, call: { plan: null, source: null, manage: 'none', limit: 'ok', in_app: true, setup: null } };
    // 新規登録したばかりの会社：LARUbot は無料プランから始まる（larubot の free）。ほかは契約なし
    return { bot: { plan: 'free', source: 'free', manage: 'none', limit: 'ok' }, seo: { plan: null, source: null }, call: { plan: null, source: null, setup: 'none' } };
  }

  // 電話：状態（open＝未対応・taken＝対応中・done＝完了・none＝対応不要）。一覧の番号はマスクした形、中身はそのまま
  const STATUS_LABEL = { open: '未対応', taken: '対応中', done: '完了', none: '対応不要' };
  const statusOf = (r) => (r.none ? 'none' : r.handled ? 'done' : r.takenBy ? 'taken' : 'open');
  const mask = (n) => (n ? n.replace(/^(\d{2,4})-(\d{2,4})-(\d{4})$/, (_m, a2, _b2, c2) => `${a2}-****-${c2}`) : null);
  const receptionRow = (r) => {
    const status = statusOf(r);
    return { id: r.id, at: ago(r.min), caller_name: r.name, caller_number: mask(r.number), title: r.title,
      callback: r.callback && status !== 'done' && status !== 'none', callback_label: r.callbackLabel ?? (r.callback ? '折り返し希望' : null),
      handled: status === 'done' || status === 'none', status, status_label: STATUS_LABEL[status],
      handled_by: status === 'done' ? r.by ?? null : status === 'taken' ? r.takenBy : null, handled_at: status === 'done' && r.by ? r.handledAt ?? ago(Math.max(1, r.min - 20)) : null, duration_sec: r.sec };
  };
  const receptionFull = (r, canHandle, sample, cid) => ({ ...receptionRow(r), cid, sample, caller_number: sample ? mask(r.number) : r.number, callback_number: sample ? null : r.number,
    summary: r.summary ?? null, fields: r.fields.map(([label, value]) => ({ label, value })),
    transcript: r.transcript ? r.transcript.map(([who, text]) => ({ who, text })) : null,
    can_handle: canHandle && statusOf(r) !== 'none', can_reopen: canHandle && statusOf(r) === 'none' });   // can_reopen：39 回目の 2 章
  const lastVisitor = (c) => [...c.messages].reverse().find((m) => m[0] === 'visitor')?.[1] ?? null;
  const firstVisitor = (c) => c.messages.find((m) => m[0] === 'visitor')?.[1] ?? null;
  const conversationRow = (c, sample) => ({ id: c.id, at: ago(c.min), started_at: ago(c.startMin), channel: c.channel, visitor_name: c.name, preview: (sample ? firstVisitor(c) : lastVisitor(c))?.slice(0, 80) ?? null, open: c.open, unread: c.unread, blocked: c.blocked === true });
  // 38 回目の 2-4：この相手を止める。どこまで止まるかの説明（確かめの画面に、そのまま出る）
  const BLOCK_HELP = '止めると、これからの発言は AI に渡らず、保存もされず、お知らせも届きません。会話は完了になります（これまでの記録は残ります）。';
  // G-2（flags.chatOps）：担当にできる人は 2 人。アプリを使っている本人は「1」（見本 太郎）とみなす
  const MEMBERS = [{ id: '1', name: '見本 太郎' }, { id: '2', name: '見本 花子' }];
  const CHAT_LABEL = { ai: 'AIが対応中', waiting: '未担当', staff: '対応中', customer: 'お客様の返信待ち', done: '完了' };
  const chatStatus = (c) => c.status ?? (c.open ? 'waiting' : 'ai');
  const conversationFull = (c, canReply, sample, cid) => {
    const base = { ...conversationRow(c, sample), cid, sample,
      messages: c.messages.map(([who, text, min, image]) => ({ who, text, at: ago(min), ...(image ? { image } : {}), ...(who === 'staff' && !sample ? { by: '見本 太郎' } : {}) })) };
    if (!flags.chatOps) return { ...base, can_reply: canReply && flags.reply };
    const status = chatStatus(c);
    const a = c.assignee ? MEMBERS.find((m) => m.id === c.assignee) : null;
    return { ...base, open: status === 'waiting' || status === 'staff' || status === 'customer', status, status_label: CHAT_LABEL[status],
      assignee: a ? { ...a, me: a.id === '1' } : null, members: MEMBERS,
      // 31 回目の 1-4：メモの id と、直す（書いた本人）・消す（本人か会社の管理者）の印。アプリを使っている本人は「見本 太郎」
      memos: (c.memos ?? []).slice(-20).map((x) => ({ ...x, can_edit: x.by === '見本 太郎', can_delete: x.by === '見本 太郎' || ctxPerm === 'admin' })),
      // 34 回目の 1 章（出荷 364）：操作できるか（LARU OS が動いていない会社＝flags.operateOff は false）と、画像を付けられるか（返信できる web の会話だけ）
      ...((reply) => ({ can_reply: reply, can_operate: !flags.operateOff, can_send_image: reply && c.channel === 'web' }))(canReply && flags.reply && !flags.operateOff && status !== 'done' && !c.blocked && (!a || a.id === '1')),
      can_block: canReply && !flags.operateOff, block_help: BLOCK_HELP };
  };
  // SEO：状態は published と draft だけ。公開した時刻・公開の予定は持っていない（いつも null）
  const articleRow = (a) => ({ id: a.id, title: a.title, status: a.status, keyword: a.keyword, created_at: ago(a.crtMin ?? a.updMin + 60), updated_at: ago(a.updMin),
    published_at: null, scheduled_at: null, url: a.status === 'published' ? a.url ?? null : null });
  const articleFull = (a, canPublish, sample, cid, canEdit = false) => ({ ...articleRow(a), cid, sample, description: a.description ?? null, body_html: a.body_html,
    can_publish: canPublish && flags.publish && a.status !== 'published', can_edit: canEdit && flags.articleEdit, can_delete: canEdit && flags.articleEdit });

  /** ページ送り：?limit（上限 50）と ?before（前の答えの next＝最後の行の id） */
  function pageOf(rows, query) {
    const limit = Math.max(1, Math.min(50, Number(query.get('limit')) || 30));
    const before = query.get('before');
    const from = before ? rows.findIndex((r) => r.id === before) + 1 : 0;
    const items = rows.slice(from, from + limit);
    return { items, next: from + limit < rows.length && items.length ? items[items.length - 1].id : null };
  }

  return {
    reset() { data = new Map(); flags = FLAGS(); replies.length = 0; aiCalls.length = 0; },
    aiCalls: () => aiCalls.slice(),
    replies: () => replies.slice(-20),
    setFlags(next) { flags = { ...flags, ...next }; return flags; },
    /** 受付を 1 件足す（いちばん新しい所に。POST /__test/app-data/reception）。例：AI が通話の中で答え終えた電話（callback: false・callbackLabel: '不要'） */
    addReception({ cid, ...r }) {
      const d = of(cid);
      if (!d) return false;
      d.receptions.unshift({ id: `t${d.receptions.length + 1}`, min: 1, name: null, number: null, title: null, callback: false, handled: false, sec: 40, fields: [], transcript: null, ...r });
      return true;
    },
    /** 会話に、外から発言を足す（開いたままの会話に、お客さまの新しい発言が来たときの試験。POST /__test/app-data/message） */
    addMessage({ cid, id, who = 'visitor', text, status }) {
      const c = of(cid)?.conversations.find((x) => x.id === id);
      if (!c) return false;
      if (c.blocked && who === 'visitor') return true;   // 止めている相手の発言は、残らない
      if (text) { c.messages.push([who, text, 0]); c.min = 0; if (who === 'visitor') c.unread = true; }
      if (status) { c.status = status; c.open = ['waiting', 'staff', 'customer'].includes(status); }
      return true;
    },
    getFlags() { return flags; },
    /**
     * who：{ permOf(cid) → その会社での権限（admin・member・readonly）。会社に入っていなければ null }
     * 答え：[status, json]。この部品の道でなければ null
     */
    handle(method, pathname, query, body, who) {
      const m = /^\/api\/v1\/companies\/([^/]+)\/(plans|call\/receptions|chat\/conversations|chat\/canned|seo\/articles)(?:\/([^/]+))?(?:\/(handled|messages|publish|read|claim|memo|resolve|release|block|ai))?(?:\/([^/]+))?$/.exec(pathname);
      if (!m) return null;
      const cid = decodeURIComponent(m[1]);
      const [, , kind, rawId, action, rawMemo] = m;
      const id = rawId ? decodeURIComponent(rawId) : null;
      const memoId = rawMemo ? decodeURIComponent(rawMemo) : null;
      if (rawMemo && action !== 'memo' && action !== 'ai') return [404, { error: 'not_found' }];
      const perm = who.permOf(cid);
      if (!perm) return fail(403, 'forbidden', 'この会社のメンバーではありません。');
      ctxPerm = perm;
      if (kind === 'plans') return method === 'GET' && !id ? [200, { cid, sample_company: isSample(cid), ...(clientOf(cid) ? { agency: clientOf(cid) } : {}), services: plans(cid, query.get('usage') === '1') }] : [404, { error: 'not_found' }];
      const svc = kind.split('/')[0];
      if (flags.missing.includes(svc)) return [404, { error: 'not_found' }];
      const p = plans(cid)[svc === 'chat' ? 'bot' : svc];
      const sample = isSample(cid);   // 審査用の会社：契約が無くても、口が見本を返す
      if (!p.plan && !p.source && !sample) return fail(403, 'forbidden', `${PRODUCT[svc]} のご契約がありません。`);
      if (flags.denied.includes(svc)) return fail(403, 'forbidden', `${PRODUCT[svc]} の内容を見る権限がありません。会社の管理者にご確認ください。`);
      const d = of(cid);
      const write = perm === 'admin' || perm === 'member';

      if (svc === 'call') {
        if (!id) {
          if (method !== 'GET') return [405, { error: 'method_not_allowed' }];
          const all = d.receptions;
          // 31 回目の 1-1：open＝だれも手を付けていない・taken＝対応中（ほかの state は 400）
          const st = query.get('state') ?? 'all';
          if (!['all', 'open', 'taken'].includes(st)) return fail(400, 'invalid_request', 'state は all・open・taken のどれかです。');
          const rows = st === 'open' ? all.filter((r) => statusOf(r) === 'open') : st === 'taken' ? all.filter((r) => statusOf(r) === 'taken') : all;
          const pg = pageOf(rows, query);
          return [200, { cid, sample, counts: { today: all.filter((r) => today(ago(r.min))).length, open: all.filter((r) => statusOf(r) === 'open').length, taken: all.filter((r) => statusOf(r) === 'taken').length },
            items: pg.items.map((r) => receptionRow(r)), next: pg.next }];
        }
        const r = d.receptions.find((x) => x.id === id);
        if (!r) return fail(404, 'not_found', 'その受付はありません。');
        if (!action && method === 'GET') return [200, receptionFull(r, write, sample, cid)];
        if (action === 'handled' && method === 'POST') {
          if (!write) return fail(403, 'forbidden', 'この受付を対応済みにする権限がありません。');
          if (typeof body.handled !== 'boolean') return fail(400, 'invalid_request', 'handled は true か false で送ってください。');
          if (r.none && body.handled) return fail(409, 'conflict', 'この受付は、対応の記録が要らない受付です。');
          r.none = false;   // 「対応が要る」：一度戻すと、もう自動では「対応不要」にならない（39 回目の 2 章）
          if (r.takenBy && body.handled) return fail(409, 'conflict', `${r.takenBy}さんが対応中です。`);
          r.handled = body.handled; r.by = body.handled ? (sample ? '見本の担当者' : '見本 太郎') : null; r.handledAt = body.handled ? new Date(now()).toISOString() : null;
          return [200, receptionFull(r, write, sample, cid)];
        }
        return [404, { error: 'not_found' }];
      }
      if (svc === 'chat') {
        if (kind === 'chat/canned') {
          if (!flags.chatOps || method !== 'GET' || id) return [404, { error: 'not_found' }];
          return [200, { cid, sample, items: [{ id: '1', title: 'お礼', text: 'お問い合わせありがとうございます。担当よりご連絡します。' }, { id: '2', title: '営業時間', text: '受付は 9 時から 18 時です。' }] }];
        }
        if (!id) {
          if (method !== 'GET') return [405, { error: 'method_not_allowed' }];
          const all = d.conversations;
          const rows = query.get('state') === 'open' ? all.filter((c) => c.open) : all;
          const pg = pageOf(rows, query);
          return [200, { cid, sample, counts: { today: all.filter((c) => today(ago(c.min))).length, open: all.filter((c) => c.open).length }, items: pg.items.map((c) => conversationRow(c, sample)), next: pg.next }];
        }
        const c = d.conversations.find((x) => x.id === id);
        if (!c) return fail(404, 'not_found', 'その会話はありません。');
        if (!action && method === 'GET') {
          if (flags.rate > 0) { flags.rate -= 1; return { status: 429, headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': '9', 'access-control-expose-headers': 'Retry-After' }, text: JSON.stringify({ error: 'rate_limited', error_description: '読み込みの回数が多いため、少しお待ちください。' }) }; }
          return [200, conversationFull(c, write, sample, cid)];   // アプリで読んでも、既読にはしない
        }
        // 既読にする（G-1。返信と同じときに出る口）。答えは、その会話のまだ読んでいない数
        if (action === 'read' && method === 'POST') {
          if (!flags.reply) return [404, { error: 'not_found' }];
          c.unread = false;
          return [200, { unread: 0 }];
        }
        // LARU OS が動いていない会社（34 回目の 1 章）：どの操作も 403
        if (flags.operateOff && action && action !== 'read' && method !== 'GET') return fail(403, 'forbidden', 'この会社では、担当者の対応（LARU OS）をお使いいただけません。');
        // G-2：担当者向けの操作（答えは、操作したあとの会話の中身）
        if (action === 'memo' && memoId && (method === 'PUT' || method === 'DELETE')) {
          if (!flags.chatOps) return [404, { error: 'not_found' }];
          if (!write) return fail(403, 'forbidden', 'この会話を操作する権限がありません。');
          const memo = (c.memos ?? []).find((x) => x.id === memoId);
          if (!memo) return fail(404, 'not_found', 'そのメモはありません。');
          if (method === 'PUT') {
            if (memo.by !== '見本 太郎') return fail(403, 'forbidden', 'メモを直せるのは、書いた本人だけです。');
            const text = typeof body?.text === 'string' ? body.text.trim() : '';
            if (!text || text.length > 4000) return fail(400, 'invalid_request', 'メモは 1〜4000 字で入れてください。');
            memo.text = text;
          } else {
            if (memo.by !== '見本 太郎' && perm !== 'admin') return fail(403, 'forbidden', 'メモを消せるのは、書いた本人と会社の管理者だけです。');
            c.memos = c.memos.filter((x) => x !== memo);
          }
          return [200, conversationFull(c, write, sample, cid)];
        }
        // 38 回目の 2-4：止める（{}）・もう一度受け付ける（{"undo": true}）。止めている間は、返信・担当・再開・もう一度止めるは 409（社内メモは書ける）
        if (action === 'block' && method === 'POST') {
          if (!flags.chatOps) return [404, { error: 'not_found' }];
          if (!write) return fail(403, 'forbidden', 'この会話を操作する権限がありません。');
          if (body?.undo === true) { c.blocked = false; return [200, conversationFull(c, write, sample, cid)]; }
          if (c.blocked) return fail(409, 'conflict', 'この相手は、もう止めてあります。');
          c.blocked = true; c.status = 'done'; c.open = false;
          return [200, conversationFull(c, write, sample, cid)];
        }
        if (c.blocked && ['claim', 'resolve', 'release', 'messages'].includes(action)) return fail(409, 'conflict', 'この相手は止めています。もう一度受け付けてから、操作してください。');
        if (['claim', 'memo', 'resolve', 'release'].includes(action) && method === 'POST') {
          if (!flags.chatOps) return [404, { error: 'not_found' }];
          // 見本の会話（審査用の会社）も同じ決まりで動く（見本の印に書くだけ・31 回目の 1-4）
          if (!write) return fail(403, 'forbidden', 'この会話を操作する権限がありません。');
          const b = body && typeof body === 'object' ? body : {};
          if (action === 'claim') {
            if (b.reassign === true) {
              if (!MEMBERS.some((x) => x.id === String(b.user_id))) return fail(400, 'invalid_request', 'その方は、この会社のメンバーではありません。');
              c.assignee = String(b.user_id);
            } else {
              if (c.assignee && c.assignee !== '1') return fail(409, 'conflict', '別の担当者が先に受け持ちました。画面を読み直してください。');
              c.assignee = '1';
            }
            if (chatStatus(c) !== 'done') c.status = 'staff';
          }
          if (action === 'memo') {
            const text = typeof b.text === 'string' ? b.text.trim() : '';
            if (!text || text.length > 4000) return fail(400, 'invalid_request', 'メモは 1〜4000 字で入れてください。');
            (c.memos ??= []).push({ id: `${sample ? 's' : ''}${++memoSeq}`, text, by: '見本 太郎', at: new Date(now()).toISOString() });
          }
          if (action === 'resolve') { c.status = b.reopen === true ? (c.assignee ? 'staff' : 'waiting') : 'done'; }
          if (action === 'release') { c.status = 'ai'; c.assignee = null; }
          c.open = ['waiting', 'staff', 'customer'].includes(chatStatus(c));
          return [200, conversationFull(c, write, sample, cid)];
        }
        if (action === 'messages' && method === 'POST') {
          if (!write || !flags.reply) return fail(403, 'forbidden', 'この会話には返信できません。');
          if (flags.chatOps && c.assignee && c.assignee !== '1') return fail(409, 'conflict', '別の担当者が対応中です。お客様には送っていません。');
          const text = typeof body.text === 'string' ? body.text.trim() : '';
          if (flags.replyConflict) return fail(409, 'conflict', '別の担当者が対応中です。お客様には送っていません。');
          const imageId = body.file_id;
          if (imageId !== undefined && c.channel !== 'web') return fail(400, 'invalid_request', 'この会話（LINE など）には、画像を送れません。文だけ送れます。お客様には送っていません。');
          if (imageId !== undefined && (typeof imageId !== 'string' || !/^file_\d+$/.test(imageId))) return fail(400, 'invalid_request', '画像（file_id）を読めません。もう一度預けてから送ってください（預けてから 24 時間で切れます）。');
          if ((!text && !imageId) || text.length > 4000) return fail(400, 'invalid_request', '返信は 1〜4000 文字で送ってください。');
          const clientId = typeof body.client_id === 'string' ? body.client_id : '';
          if (clientId && seenClientIds.has(`${cid}:${id}:${clientId}`)) return [200, conversationFull(c, write, sample, cid)];
          if (clientId) seenClientIds.add(`${cid}:${id}:${clientId}`);
          replies.push({ cid, id, text, file_id: imageId ?? null });
          // 文 → 画像の順に届く。画像の発言の文は控え（[担当者が画像を送信しました]）
          if (text) c.messages.push(['staff', text, 0]);
          if (imageId) c.messages.push(['staff', '[担当者が画像を送信しました]', 0, 'https://larubot.tokyo/static/preview/uploaded.png']);
          c.min = 0; c.open = false;
          return [200, conversationFull(c, write, sample, cid)];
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
        return [200, { cid, sample, counts: { published: n('published'), scheduled: 0, draft: n('draft'), this_month: all.filter((a) => a.updMin < 60 * 24 * 14).length }, items: pg.items.map(articleRow), next: pg.next }];
      }
      const a = d.articles.find((x) => x.id === id);
      if (!a) return fail(404, 'not_found', 'その記事はありません。');
      const writer = perm === 'admin' || perm === 'member';
      if (!action && method === 'GET') return [200, articleFull(a, perm === 'admin', sample, cid, writer)];
      // 直す（届いた項目だけ）・消す。閲覧だけの人は 403。入力がだめなら 400（fields）
      if (!action && (method === 'PUT' || method === 'DELETE')) {
        if (!writer || !flags.articleEdit) return fail(403, 'forbidden', 'この記事は、直したり消したりできません。');
        if (method === 'DELETE') { d.articles.splice(d.articles.indexOf(a), 1); return [200, { cid, deleted: true, id: a.id }]; }
        const b = body && typeof body === 'object' ? body : {};
        const fields = {};
        if (typeof b.title === 'string' && !b.title.trim()) fields.title = 'タイトルを入れてください。';
        if (typeof b.keyword === 'string' && !b.keyword.trim()) fields.keyword = '対策キーワードを入れてください。';
        if (typeof b.body_html === 'string' && !b.body_html.replace(/<[^>]*>/g, '').trim()) fields.body_html = '本文を入れてください。';
        if (Object.keys(fields).length) return [400, { error: 'invalid_request', error_description: Object.values(fields)[0], fields }];
        for (const k of ['title', 'description', 'keyword', 'body_html']) if (typeof b[k] === 'string') a[k] = k === 'body_html' ? b[k].replace(/<script[\s\S]*?<\/script>/gi, '') : b[k].trim();
        a.updMin = 0;
        return [200, articleFull(a, perm === 'admin', sample, cid, writer)];
      }
      // 35 回目の 5 章：本文の AI（どちらも保存しない）。見本の記事は AI を呼ばない（手直しは元の文のまま・画像は見本の画像）
      if (action === 'ai' && method === 'POST' && (memoId === 'rewrite' || memoId === 'image')) {
        if (!writer) return fail(403, 'forbidden', '記事を直す・消すのは、管理者とメンバーの方です。');
        const b = body && typeof body === 'object' ? body : {};
        aiCalls.push({ id: a.id, kind: memoId, body: b });
        if (memoId === 'rewrite') {
          const html = typeof b.html === 'string' ? b.html : '';
          if (!html.replace(/<[^>]*>/g, '').trim()) return [400, { error: 'invalid_request', error_description: '手直しする文を入れてください。', fields: { html: '手直しする文を入れてください。' } }];
          if (sample) return [200, { cid, html, note: '見本の会社なので、AI は使っていません（元の文のままです）。', sample: true }];
          // 頼みに「段落を分けて」とあれば、段落 2 つで返す（36 回目の 2 章：AI が段落を分けることがある）
          if (String(b.instruction ?? '').includes('段落を分けて')) return [200, { cid, html: '<p>一つ目の段落です。</p><p>二つ目の段落です。</p>', sample: false }];
          return [200, { cid, html: `<p><strong>AI で直した文：</strong>${html.replace(/<[^>]*>/g, '').slice(0, 200)}</p>`, sample: false }];
        }
        const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
        if (!prompt) return [400, { error: 'invalid_request', error_description: 'どんな画像かを入れてください。', fields: { prompt: 'どんな画像かを入れてください。' } }];
        return [200, { cid, url: 'https://example.jp/uploads/seo/ai-image.jpg', alt: prompt.slice(0, 100), sample, ...(sample ? { note: '見本の会社なので、AI は使っていません（見本の画像です）。' } : {}) }];
      }
      if (action === 'publish' && method === 'POST') {
        if (perm !== 'admin' || !flags.publish) return fail(403, 'forbidden', 'この記事は、ここからは公開できません。');
        a.status = 'published'; a.updMin = 0; a.url = a.url ?? `https://example.jp/blog/${a.id}`;
        return [200, articleFull(a, true, sample, cid)];
      }
      return [404, { error: 'not_found' }];
    },
  };
}
