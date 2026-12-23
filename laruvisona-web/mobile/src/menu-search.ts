/*
  メニューの「さがす」：項目の多いメニュー（チャットは 31 個・HP は 27 個）から、ふだんの言葉で見つける。2026-12-22
  名前・説明・まとまりの名前に加えて、下の表の言葉でも当たる（「インスタ」→ 外部連携、「営業時間」→ 受付設定・予約の設定 など）。端末の中だけでさがす
  HP：サイトのホームの下のメニュー（一覧 menu-…）に付ける（オーナーの試用：サイトを消す所が見つからなかった。2026-12-23）
*/
import type { Block, Menu, MenuItem } from './laru-screens';

type Groups = Menu['services'][number]['groups'];
/** これより多いメニューにだけ、「さがす」欄を出す */
export const SEARCH_FROM = 12;

const WORDS: Record<string, string> = {
  'call.actions': 'やること 未対応 折り返し', 'call.shift': '担当 在席 引き継ぎ 外出 休み', 'call.onboarding': '電話番号 番号 はじめる 開始 転送のしかた', 'call.setup': 'オン オフ 設定', 'call.settings': '営業時間 定休日 休み あいさつ 挨拶 録音 名乗り 留守番電話 留守電',
  'call.line_notify': 'ライン 通知', 'call.qa': 'よくある質問 質問 答え 回答 faq 覚えさせる', 'call.voice': '男性 女性 速さ 言葉づかい', 'call.booking_settings': '枠 定休日 休み 営業時間 メニュー 担当者', 'call.bookings': '予約表 キャンセル 日時',
  'call.booking_mail': '予約 確認メール 前日 お知らせ', 'call.routing': '転送 取り次ぎ 担当者 スタッフ', 'call.roles': '担当 部署', 'call.topic_routes': '用件 振り分け 担当', 'call.on_call': '当番 夜間 緊急', 'call.callbacks': '折り返し かけ直す',
  'call.block': 'ブロック 迷惑 着信拒否 止める', 'call.partners': '取引先 業者', 'call.limits': '上限 使いすぎ 分', 'call.outbound': '営業電話 発信 かける フォローコール', 'call.guides': '音声案内 プッシュ 番号 ivr', 'call.manager': '提案 改善',
  'call.gaps': '質問 答え', 'call.promises': '期限 折り返し', 'call.stats': '件数 グラフ 分析 レポート',
  'bot.settings': '名前 色 見た目 デザイン あいさつ アイコン 営業時間', 'bot.design': '色 見た目 アイコン', 'bot.qa': 'よくある質問 質問 答え 回答 faq q&a 覚えさせる', 'bot.docs': 'pdf ファイル 覚えさせる 読み込む カタログ', 'bot.canned': 'テンプレート 返信',
  'bot.blocks': 'ブロック 迷惑 止める', 'bot.persona': '口調 性格 話し方 キャラクター', 'bot.booking_settings': '枠 定休日 休み 営業時間 メニュー 担当者', 'bot.bookings': '予約表 キャンセル 日時', 'bot.products': '商品 ショップ 在庫 値段 通販',
  'bot.ec_legal': '特商法 返品 送料', 'bot.install': 'コード 貼る 埋め込み ホームページ wordpress', 'bot.embed': '埋め込み 貼る', 'bot.maplink': '地図 グーグル 口コミ',
  'bot.integrations': 'ライン line インスタ instagram slack カレンダー グーグル 連携 つなぐ メール gmail', 'bot.sending_domain': 'メール 送信元 迷惑メール', 'bot.logs': '履歴', 'bot.analytics': '数字 件数 グラフ', 'bot.reports': '数字 週 月',
  'bot.aio': 'chatgpt', 'bot.push': 'ライン line 一斉 お知らせ 送る', 'bot.webhooks': '連携 エラー', 'bot.crm.followups': 'やること 期限', 'bot.crm.contacts': 'お客さま お客様 名簿 連絡先', 'bot.crm.duplicates': '重複 同じ人 まとめる',
  'bot.crm.card': '名刺 写真 登録', 'bot.crm.deals': '商談 見積もり 見積書 売上', 'bot.crm.calendar': '予定 スケジュール', 'bot.crm.mailbox': 'gmail', 'bot.crm.mails': '送信', 'bot.crm.visits': '予約', 'bot.crm.automation': '自動 ステップ メール',
  'bot.crm.forms': '問い合わせ 受付 届いた 見積もり アンケート', 'bot.crm.visitors': 'アクセス 会社', 'bot.crm.exports': 'ダウンロード 取り込み', 'bot.crm.settings': '項目 段階',
  'seo.home': 'やること 状態', 'seo.create': '書く 作る 新しい ブログ', 'seo.keywords': '言葉 ネタ テーマ', 'seo.rank': '検索順位 何位 google グーグル', 'seo.autopilot': '予約 スケジュール 毎週',
  'seo.setup': 'wordpress ワードプレス google グーグル サーチコンソール 連携 つなぐ', 'seo.performance': 'クリック 表示回数 アクセス 数字', 'seo.recon': '競合 ライバル', 'seo.improvements': '直す 提案', 'seo.rewrite': '書き直す リライト 直す',
  'account.profile': '表示名 担当者名', 'account.team': 'スタッフ 従業員 社員 追加 権限 外す', 'account.security': '二段階認証 認証アプリ 保存期間', 'account.notifications': '通知 知らせ メール',
  'account.notify_channels': 'slack スラック chatwork チャットワーク teams 通知', 'account.mail_access': '見られた 記録',
  'hp.contacts': 'お問い合わせ 受付 届いた 返信 フォーム', 'hp.booking': '枠 定休日 休み 営業時間 メニュー 担当者 カレンダー', 'hp.chatlogs': '履歴 チャット', 'hp.edit': 'ロゴ 動画 youtube 色 フォント 書体 テーマ 節 ページ 追加 並べ替え デザイン 見た目 地図 料金表 よくある質問 ヘッダー メニュー',
  'hp.blog': '記事 お知らせ ニュース 書く', 'hp.seo': '検索 google グーグル 説明 住所 電話番号 営業時間 店名 会社名 地図', 'hp.calendar': '予定 記事 予約', 'hp.translate': '英語 中国語 韓国語 外国語', 'hp.popups': 'お知らせ キャンペーン クーポン バナー',
  'hp.abtest': 'くらべる 比較 テスト', 'hp.shop': '商品 在庫 値段 通販 売る ec 決済', 'hp.orders': '発送 返金 売上 キャンセル', 'hp.loyalty': 'スタンプ 来店', 'hp.crm': 'お客さま お客様 顧客 段階 商談', 'hp.newsletter': 'メルマガ 一斉 配信 送る',
  'hp.sequences': '自動 ステップ お礼 シーケンス', 'hp.members': '会員 ログイン 限定', 'hp.publish': '公開 非公開 やめる 止める 出す', 'hp.site': '名前 店名 会社名 url 設定 届け先 メール 通知 アナリティクス ga4', 'hp.site.more': '計測 タグ ファビコン くわしい 設定',
  'hp.laru': 'チャット ボット 記事 seo larubot', 'hp.domain': 'url アドレス ドメイン', 'hp.share': 'qr url コピー 印刷 チラシ', 'hp.versions': '戻す 元に戻す 前の 復元 バックアップ', 'hp.site.manage': '消す 消したい 削除 コピー 複製 やめる',
  'hp.analytics': '数字 訪問 件数 グラフ pv', 'hp.heatmap': 'クリック 押された', 'hp.audit': '速さ 点数 改善 提案', 'hp.agency': 'クライアント 代理店 ブランド', 'hp.settings': 'instagram インスタ google グーグル 口コミ サーチコンソール レポート 連携 設定',
  'hp.export': 'ダウンロード csv データ',
};
/** 全角・半角、大文字・小文字、カタカナ・ひらがなの違いを無くす */
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・（）()「」]/g, '');

/** words：この項目の、ほかの呼び名（アプリの中の画面・larubot のメニューの words）。上の表の言葉も、合わせて見る */
export type Findable = { title: string; sub: string | null; screen: string; words?: string };
/** さがす言葉に当たるか（入れた言葉の全部を含む項目） */
const hit = (words: string[], it: Findable, group: string | null) => { const text = plain(`${it.title} ${it.sub ?? ''} ${group ?? ''} ${it.words ?? ''} ${WORDS[it.screen] ?? ''}`); return words.every((w) => text.includes(w)); };
/** 全部のサービスから、まとめてさがす（ホームの虫めがね）。題に当たるもの → 説明に当たるもの → 言いかえの表だけで当たるもの、の順 */
export function findPlaces<T extends Findable & { group: string | null }>(all: T[], query: string): T[] {
  const words = wordsOf(query);
  if (!words.length) return [];
  const has = (text: string) => { const t = plain(text); return words.every((w) => t.includes(w)); };
  const rank = (x: T) => (has(x.title) ? 0 : has(`${x.title} ${x.sub ?? ''}`) ? 1 : 2);
  return all.filter((x) => hit(words, x, x.group)).map((x) => ({ x, r: rank(x) })).sort((p, q) => p.r - q.r).map(({ x }) => x);
}
const wordsOf = (query: string) => query.split(/[\s\u3000]+/).map(plain).filter(Boolean);
/** extra：メニューには並べていない画面（さがしたときだけ、いちばん下のまとまりに出す） */
export function findMenu(groups: Groups, query: string, extra: MenuItem[] = []): Groups {
  const words = wordsOf(query);
  if (!words.length) return groups;
  const more = extra.filter((it) => hit(words, it, null));
  return [...groups.flatMap((g) => {
    const items = g.items.filter((it) => hit(words, it, g.title));
    return items.length ? [{ ...g, items }] : [];
  }), ...(more.length ? [{ title: 'ほかの画面', items: more }] : [])];
}

/** HP のサイトのホームの下のメニュー（画面の記述の一覧 menu-…）か */
export const isMenuList = (b: Block): b is ListBlock => b.type === 'list' && /^menu-/.test(b.id);
type ListBlock = Extract<Block, { type: 'list' }>;
/** 一覧のどの行を見せるか（行の並びのまま）。何も入れていなければ、全部 */
export function findRows(b: ListBlock, query: string): boolean[] {
  const words = wordsOf(query);
  return b.items.map((r) => !words.length || hit(words, { title: r.title, sub: r.sub, screen: r.open?.kind === 'screen' ? r.open.screen : `hp.${r.id}` }, b.title));   // プランで使えない行は、行き先がプランなので、行の名前から
}
