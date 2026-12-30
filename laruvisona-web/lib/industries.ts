/*
  業種の一覧と、さがし方（Web の制作スタジオと、アプリの「新しいサイト」で同じ）。2026-12-30

  オーナーの希望：IT などが無い。数が多くて見づらくなったら「もっと見る」と検索。
  ・はじめに出すのは TOP の 8 つ。「もっと見る」で、まとまりごとに全部。さがす欄は、名前と words（言い換え・読み）で探す
  ・無い仕事は、自分で書ける（other＋settings_json.trade）。AI に渡す業種の名前・画面の名前は industryName を通す
  ・下書きの中身（例・節・書き方の見本）は、前からの 15 は lib/templates.ts・studio-start.ts・studio-blueprints.ts、足した分は lib/industry-more.ts
  業種ページ（laruhp.com/<業種>）があるのは、前からの 15 だけ（lib/laruhp-public.ts）。
*/
export type IndustryGroup = 'shop' | 'body' | 'pro' | 'life' | 'learn' | 'solo';
export const INDUSTRY_GROUPS: ReadonlyArray<{ id: IndustryGroup; label: string }> = [
  { id: 'shop', label: 'お店・宿' },
  { id: 'body', label: '美容・健康・医療' },
  { id: 'pro', label: '会社・専門の仕事' },
  { id: 'life', label: '住まい・くらし' },
  { id: 'learn', label: '学び・子ども・地域' },
  { id: 'solo', label: '個人の仕事・作品' },
];

export type Industry = { value: string; label: string; group: IndustryGroup; words: string };
const row = (group: IndustryGroup) => (value: string, label: string, words: string): Industry => ({ value, label, group, words });
const shop = row('shop'), body = row('body'), pro = row('pro'), life = row('life'), learn = row('learn'), solo = row('solo');

/** 一覧に無い仕事（自分で書く） */
export const OTHER_INDUSTRY = 'other';
export const TRADE_MAX = 30;

export const ALL_INDUSTRIES: readonly Industry[] = [
  shop('restaurant', '飲食店・カフェ', 'いんしょくてん 食堂 レストラン 喫茶店 きっさてん ごはん 定食 ランチ ラーメン そば うどん 寿司 すし 焼肉 やきにく イタリアン フレンチ 中華 カレー 弁当 デリ キッチンカー テイクアウト コーヒー'),
  shop('bakery', 'パン・お菓子', 'ぱんや パン屋 ベーカリー おかし ケーキ 洋菓子 和菓子 わがし スイーツ チョコレート 焼き菓子 パティスリー クッキー'),
  shop('bar', '居酒屋・バー', 'いざかや 飲み屋 酒場 お酒 スナック ワイン ビール 立ち飲み ダイニングバー パブ ナイト'),
  shop('retail', '物販・小売', 'こうり 雑貨 ざっか ショップ 販売 食器 器 うつわ 家具 インテリア おみやげ 文具 本屋 書店 古本 セレクトショップ 通販 ネットショップ ec 商店 スーパー ドラッグストア 八百屋 魚屋 肉屋 精肉店 酒屋 米屋 おもちゃ'),
  shop('apparel', '洋服・アクセサリー', 'アパレル ファッション ようふく 服 古着 靴 くつ バッグ 着物 きもの 呉服 ジュエリー 時計 帽子 眼鏡 めがね'),
  shop('flower', '花屋・園芸', 'はなや フラワー ブーケ 花束 植物 観葉植物 グリーン ガーデニング 生花 せいか 苗 盆栽'),
  shop('car', '車・バイク', 'くるま 自動車 じどうしゃ 中古車 整備 車検 板金 カーショップ レンタカー 自転車 洗車 コーティング カスタム'),
  shop('recycle', '買取・リサイクル', 'かいとり 中古 古物 質屋 しちや 骨董 こっとう ブランド品 リユース 古道具 アンティーク'),
  shop('hotel', 'ホテル・旅館', 'りょかん 宿 やど 民宿 民泊 ゲストハウス ペンション 温泉 グランピング キャンプ場 貸別荘 宿泊'),
  shop('travel', '旅行・観光・体験', 'りょこう ツアー ガイド アクティビティ 遊び 体験 かんこう 船 ダイビング 釣り 観光案内 旅行会社'),

  body('beauty', '美容室・サロン', 'びようしつ 美容院 びよういん ヘアサロン 理容室 床屋 とこや バーバー カット カラー ヘア'),
  body('esthetic', 'ネイル・まつげ・エステ', 'ネイルサロン アイラッシュ マツエク まつエク 脱毛 だつもう フェイシャル 痩身 リラクゼーション リラク メイク アイブロウ'),
  body('clinic', '整体・治療院', 'せいたい 接骨院 せっこついん 整骨院 鍼灸 しんきゅう はり マッサージ カイロ もみほぐし 柔道整復 ほぐし'),
  body('fitness', 'ジム・スタジオ', 'フィットネス ヨガ ピラティス パーソナル トレーニング トレーナー 筋トレ 運動 加圧'),
  body('medical', '病院・クリニック', 'びょういん 医院 いいん 内科 小児科 皮膚科 眼科 耳鼻科 整形外科 心療内科 産婦人科 診療所 薬局 やっきょく 訪問診療 美容外科 美容クリニック'),
  body('dental', '歯科', 'しか 歯医者 はいしゃ デンタル 歯科医院 矯正 インプラント ホワイトニング'),
  body('care', '介護・福祉', 'かいご ふくし デイサービス 訪問介護 老人ホーム グループホーム 障がい 障害 就労支援 放課後等デイサービス 訪問看護 ケアマネ ヘルパー'),

  pro('it', 'IT・Web・システム開発', 'アイティー ウェブ web サイト制作 ホームページ制作 アプリ開発 ソフトウェア ソフト プログラミング プログラマー エンジニア システム saas クラウド ai 人工知能 dx 情報 通信 ネットワーク インフラ サーバー ゲーム se データ セキュリティ スタートアップ'),
  pro('design', 'デザイン・広告・映像', 'でざいん グラフィック ロゴ チラシ 印刷 いんさつ 看板 かんばん 動画 映像制作 広告代理店 マーケティング pr 企画 編集 出版 sns運用 クリエイティブ'),
  pro('consulting', 'コンサル・研修', 'コンサルティング 経営 コーチング セミナー 講師 中小企業診断士 補助金 起業 業務改善 研修会社 アドバイザー'),
  pro('legal', '士業・相談業', 'しぎょう 弁護士 べんごし 司法書士 行政書士 社労士 社会保険労務士 弁理士 土地家屋調査士 法律 法務 相続 登記 許認可 離婚 ビザ'),
  pro('accounting', '税理士・会計士', 'ぜいりし 会計 かいけい 経理 記帳 確定申告 決算 税金 公認会計士 税務'),
  pro('money', '保険・お金の相談', 'ほけん ファイナンシャルプランナー fp 保険代理店 ライフプラン 住宅ローン 家計 資産 金融'),
  pro('staffing', '人材・採用', 'じんざい 派遣 はけん 人材紹介 求人 転職 採用代行 アウトソーシング キャリア 就職'),
  pro('manufacturing', '製造・工場', 'せいぞう ものづくり メーカー 金属加工 部品 機械 食品工場 縫製 樹脂 町工場 oem 溶接 鉄工所 木工 試作'),
  pro('wholesale', '卸・商社', 'おろし 問屋 とんや 貿易 ぼうえき 輸入 輸出 仕入れ 業務用 しょうしゃ 代理店'),
  pro('logistics', '運送・引越し', 'うんそう ひっこし 引っ越し 引越 物流 配送 トラック 軽貨物 宅配 倉庫 タクシー バス 送迎 運転代行 ドライバー'),
  pro('farm', '農業・水産・食品', 'のうぎょう 農家 農園 果物 野菜 お米 漁業 ぎょぎょう 牧場 酒蔵 直売 林業 食品 加工品 畜産'),

  life('construction', '工事・施工', 'こうじ 工務店 こうむてん リフォーム 建築 建設 塗装 外壁 屋根 大工 電気工事 水道 設備 解体 内装 外構 造園 エクステリア 設計事務所 左官 土木'),
  life('realestate', '不動産', 'ふどうさん 賃貸 売買 仲介 マンション 土地 管理会社 空き家 貸しスペース コワーキング レンタルオフィス アパート'),
  life('cleaning', '清掃・ハウスクリーニング', 'せいそう 掃除 そうじ エアコン ビルメンテナンス クリーニング店 洗濯 コインランドリー 害虫駆除 除菌'),
  life('repair', '修理・便利屋', 'しゅうり べんりや 鍵 かぎ 水漏れ 家電 網戸 スマホ修理 パソコン修理 不用品回収 遺品整理 片付け 草刈り 家事代行 何でも屋'),
  life('pet', 'ペット', '犬 いぬ 猫 ねこ トリミング 動物病院 ペットホテル しつけ ブリーダー ドッグ キャット'),
  life('photo', '写真・制作', 'しゃしん カメラマン フォトスタジオ 写真館 撮影 さつえい 出張撮影 七五三 フォトグラファー'),
  life('wedding', 'ウェディング', '結婚式 けっこんしき ブライダル 結婚相談所 婚活 ドレス 前撮り 式場'),
  life('event', 'イベント・会場', '催し もよおし 司会 音響 レンタルスペース ライブハウス 展示会 貸し会場 パーティー 会議室 舞台'),
  life('funeral', '葬儀・お墓', 'そうぎ 葬式 おそうしき 家族葬 仏壇 墓石 霊園 終活 供養'),

  learn('education', '教室・スクール', 'きょうしつ 塾 学習塾 じゅく 習い事 ピアノ 音楽教室 英会話 書道 料理教室 プログラミング教室 ダンス 家庭教師 オンライン講座 資格 学校 絵画教室 そろばん'),
  learn('nursery', '保育園・こども', 'ほいくえん 幼稚園 ようちえん 学童 託児所 ベビーシッター 子育て こども園 子供'),
  learn('npo', 'NPO・団体', '一般社団法人 財団 ボランティア 協会 組合 商店街 自治会 町内会 同窓会 学会 だんたい 支援'),
  learn('club', 'クラブ・サークル', 'チーム スポーツクラブ 少年団 野球 サッカー バスケ テニス ゴルフ 同好会 部活 ランニング 合唱 劇団'),
  learn('temple', 'お寺・神社・教会', 'おてら 寺院 じんじゃ 祈祷 御朱印 永代供養 ご祈願 坐禅 礼拝'),

  solo('freelance', 'フリーランス・個人の仕事', '個人事業主 こじん ポートフォリオ ライター 通訳 翻訳 在宅 秘書 代行 編集者 個人 自己紹介 名刺がわり インフルエンサー ユーチューバー youtuber'),
  solo('artist', '作家・アーティスト', 'さっか ハンドメイド 画家 陶芸 イラストレーター イラスト 音楽 バンド 歌手 シンガー 俳優 モデル 書家 作品 ギャラリー 手芸 ミュージシャン 漫画'),
  solo('fortune', '占い・カウンセリング', 'うらない 占い師 タロット 占星術 スピリチュアル 心理 カウンセラー セラピスト 悩み相談'),
  solo(OTHER_INDUSTRY, 'そのほか', 'その他 ほか 自由'),
];

/** はじめに出す 8 つ（使う人の多い順。ここに無い業種は「もっと見る」か、さがす） */
export const TOP_INDUSTRIES: readonly string[] = ['restaurant', 'beauty', 'clinic', 'construction', 'it', 'legal', 'education', 'retail'];
const BY = new Map(ALL_INDUSTRIES.map((x) => [x.value, x]));
export const industryOf = (value: unknown): Industry | null => (typeof value === 'string' ? BY.get(value) ?? null : null);
export const topIndustries = (): Industry[] => TOP_INDUSTRIES.map((v) => BY.get(v)!);
export const groupedIndustries = (): Array<{ id: IndustryGroup; label: string; items: Industry[] }> =>
  INDUSTRY_GROUPS.map((g) => ({ ...g, items: ALL_INDUSTRIES.filter((x) => x.group === g.id) }));

/** 自分で書いた業種（改行・記号を外して 30 字まで） */
export const cleanTrade = (v: unknown): string =>
  (typeof v === 'string' ? v.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>"'`\\{}]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TRADE_MAX) : '');
/** 業種の名前。自分で書いた業種（そのほか＋trade）は、その言葉。知らない値は空（推測して言わない） */
export function industryName(value: unknown, trade?: unknown): string {
  const own = cleanTrade(trade);
  if (value === OTHER_INDUSTRY) return own;
  return industryOf(value)?.label ?? '';
}
/** サイトの設定に入っている、自分で書いた業種 */
export const tradeOf = (settings: unknown): string =>
  cleanTrade(settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>).trade : '');

/* ── さがす ── */
/** くらべるときの形：半角・小文字・カタカナにして、区切りを外す */
const fold = (v: string): string => v.normalize('NFKC').toLowerCase()
  .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/[\s・,、。/／\-＿_()（）]/g, '');
const KEYS = ALL_INDUSTRIES.map((x) => ({ item: x, label: fold(x.label), parts: x.label.split('・').map(fold), words: x.words.split(/\s+/).filter(Boolean).map(fold) }));
/** 仕事の名前のあとに付く言葉（「ラーメン屋」「歯医者さん」）。外しても探せるように */
const TAIL = /(?:サン|屋|ヤ|店|会社|業|師|士|サービス|関係|系)$/;

/**
 * 言葉で探す。近い順：名前がそのまま → 名前の途中 → 言い換え。空・当てはまらないときは []（「そのほか」は、結果には入れない）
 */
export function searchIndustries(q: string): Industry[] {
  const all = q.trim().split(/[\s　]+/).map(fold).filter(Boolean);
  if (!all.length) return [];
  const score = (k: (typeof KEYS)[number], w: string): number => {
    if (k.parts.includes(w) || k.label === w) return 100;
    if (k.parts.some((p) => p.startsWith(w))) return 80;
    if (k.words.includes(w)) return 75;
    if (w.length >= 2 && k.label.includes(w)) return 60;
    if (k.words.some((x) => x.startsWith(w))) return w.length >= 2 ? 50 : 35;
    if (w.length >= 2 && k.words.some((x) => x.includes(w))) return 40;
    // 打った言葉の方が長い（「ラーメン屋」「渋谷のネイルサロン」）：2 字以上の言い換えが入っていれば当てる
    const inside = [...k.parts, ...k.words].filter((x) => x.length >= 2 && w.includes(x)).sort((a, b) => b.length - a.length)[0];
    if (inside) return 20 + Math.min(15, inside.length * 2);
    const short = w.replace(TAIL, '');
    return short.length >= 2 && short !== w && [...k.parts, ...k.words].some((x) => x.startsWith(short)) ? 18 : 0;
  };
  return KEYS.filter((k) => k.item.value !== OTHER_INDUSTRY)
    .map((k, i) => { const each = all.map((w) => score(k, w)); return { k, i, n: each.every((x) => x > 0) ? Math.min(...each) * 10 + Math.max(...each) / 10 : 0 }; })
    .filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 12).map((x) => x.k.item);
}

/** ブログ・アフィリエイトを探している言葉（お店のサイトではなく、専用の始め方へ案内する） */
const BLOG = ['ブログ', 'アフィリエイト', 'アフィリ', 'フクギョウ', '副業', '広告収入', '報酬', 'レビュー', '紹介', '商品紹介', '日記', 'オススメ', '趣味'].map(fold);
export function isBlogWord(q: string): boolean {
  const w = fold(q);
  return w.length >= 2 && BLOG.some((x) => x.startsWith(w) || w.includes(x));
}
