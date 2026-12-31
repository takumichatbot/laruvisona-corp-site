/*
  管理画面の「さがす」（左のメニューの上・⌘K / Ctrl+K）に出す行き先。2026-12-31
  前は、ホームの画面にだけ、手で書いた一覧があって、名前がメニューとずれていた（ビルダー・ニュースレターなど）。
  名前と場所はメニュー（lib/laruhp-nav.ts）のまま。ここでは、ひとことの説明と、ほかの呼び方を足す。使い方のページも一緒にさがせる（lib/help/topics.ts）
*/
import { NAV_FOOTER, NAV_GROUPS, NAV_PRIMARY, type NavIconName, type NavItem } from './laruhp-nav';

export type FindItem = { id: string; label: string; sub: string; href: string; icon: NavIconName; words: string; kind: 'page' | 'help' };

/** メニューの行き先ごとの、ひとことの説明と、ほかの呼び方（さがすときに当たる言葉） */
export const FIND_WORDS: Record<string, { sub: string; words: string }> = {
  '/laruHP/dashboard': { sub: 'サイトの様子・公開・次にすること', words: 'ダッシュボード トップ サイト一覧 公開 公開する 公開し直す 非公開 url qr ログアウト お知らせ 通知 home' },
  '/laruHP/studio': { sub: 'サイトを作る・直す', words: '編集 ビルダー デザイン 写真 写真を替える 文章 文章を直す 色 色を変える 書体 フォント ページ ページを増やす ページを足す 節 ブロック メニュー ロゴ 地図 エディタ builder edit' },
  '/laruHP/contacts': { sub: '届いた連絡を読む・返す', words: 'お問い合わせ フォーム 返信 メール csv contact' },
  '/laruHP/blog': { sub: '記事を書く・公開する', words: '記事 お知らせ 投稿 コラム ai blog' },
  '/laruHP/calendar': { sub: '記事を公開する日を決める', words: '予約投稿 カレンダー 公開日 calendar' },
  '/laruHP/affiliate': { sub: '広告のリンク・商品カード・押された数', words: '広告 リンク a8 楽天 もしも 報酬 商品 pr affiliate' },
  '/laruHP/seo': { sub: '検索に出す店名・説明文・住所', words: '検索 google グーグル seo 住所 電話番号 営業時間 noindex アイコン' },
  '/laruHP/translate': { sub: '英語・中国語・韓国語のページ', words: '翻訳 英語 中国語 韓国語 外国語 インバウンド translate' },
  '/laruHP/popups': { sub: 'お知らせの小さな窓', words: 'バナー キャンペーン ポップアップ popup' },
  '/laruHP/ab-test': { sub: '2 つの案を比べる', words: 'ab テスト 比較 改善 variant' },
  '/laruHP/larubot-logs': { sub: 'チャットの窓を出す・消す、お客さまとの会話', words: 'ボット larubot 会話 会話ログ 履歴 ai 窓 非表示 消す' },
  '/laruHP/booking/schedule': { sub: '空き枠・担当者・設備', words: '予約 カレンダー 営業時間 メニュー スタッフ 席 テーブル 事前決済 reserve' },
  '/laruHP/shop': { sub: '商品を売る', words: '商品 販売 ec 通販 在庫 stripe クーポン shop' },
  '/laruHP/orders': { sub: '注文の一覧・発送・返金', words: '注文 発送 返金 order' },
  '/laruHP/loyalty': { sub: 'スタンプのカード', words: 'ポイント スタンプ カード 特典 loyalty' },
  '/laruHP/crm': { sub: '段階・メモ・次に連絡する日', words: '顧客 名簿 顧客管理 crm customer' },
  '/laruHP/newsletter': { sub: '登録した方へ、お知らせを一斉に送る', words: 'メルマガ ニュースレター 配信 一斉 登録者 newsletter mail' },
  '/laruHP/sequences': { sub: 'お礼や、次のご案内を自動で送る', words: 'ステップメール 自動返信 来店 お礼 口コミ sequence' },
  '/laruHP/members': { sub: '会員限定ページの会員', words: '会員 ログイン member' },
  '/laruHP/analytics': { sub: '訪問の数・見られたページ', words: 'アクセス解析 pv 訪問 分析 数字 analytics' },
  '/laruHP/heatmap': { sub: '押された所・読まれた所', words: 'クリック ヒートマップ heatmap' },
  '/laruHP/agency': { sub: 'クライアントの会社とサイト', words: '代理店 クライアント 制作会社 ホワイトラベル agency' },
  '/laruHP/partner': { sub: '紹介の URL と報酬', words: '紹介 報酬 パートナー' },
  '/laruHP/settings': { sub: 'いまのプラン・お支払い・解約・会社の切り替え', words: 'アカウント 解約 支払い カード パスワード ログイン 会社 まとめのメール settings' },
};

/** メニューには無いけれど、よくさがされる所 */
const EXTRA: FindItem[] = [
  { id: 'domain', label: '独自ドメイン', sub: '自分の住所（example.com）をつなぐ', href: '/laruHP/settings?tab=domain', icon: 'seo', words: 'ドメイン url 住所 dns cname domain', kind: 'page' },
  { id: 'connect', label: 'ほかのサービスとつなぐ', sub: 'Google 検索・Instagram・Google の口コミ', href: '/laruHP/settings?tab=integrations', icon: 'settings', words: '連携 インスタ instagram search console サーチコンソール 口コミ レビュー google', kind: 'page' },
  { id: 'export', label: '書き出し・退会', sub: 'サイトの HTML・問い合わせの控えの保存・退会', href: '/laruHP/settings?tab=danger', icon: 'settings', words: 'バックアップ ダウンロード エクスポート html 控え アカウント 削除 退会 export', kind: 'page' },
  { id: 'plans', label: '料金とプラン', sub: 'プランを選ぶ・変える', href: '/laruHP/plans', icon: 'report', words: '料金 課金 契約 アップグレード 値段 支払い 年払い 月払い お金 いくら plan', kind: 'page' },
  { id: 'new', label: '新しいサイトを作る', sub: '制作スタジオで、いちから作る', href: '/laruHP/studio', icon: 'studio', words: '新規 作成 追加 new', kind: 'page' },
  { id: 'contact', label: 'お問い合わせ', sub: '分からないこと・うまくいかないことを、LARU にきく', href: '/laruHP/contact', icon: 'contacts', words: 'サポート 質問 不具合 help support', kind: 'page' },
];
const fromNav = (i: NavItem): FindItem => ({ id: i.href, label: i.label, sub: FIND_WORDS[i.href]?.sub ?? '', href: i.href, icon: i.icon, words: FIND_WORDS[i.href]?.words ?? '', kind: 'page' });

/** 開いたときに出る一覧（client：クライアントの会社を開いているとき。クライアント管理は出さない） */
export function findPages(client: boolean): FindItem[] {
  return [...NAV_PRIMARY, ...NAV_GROUPS.flatMap((g) => g.items), ...NAV_FOOTER].filter((i) => !client || i.href !== '/laruHP/agency').map(fromNav).concat(EXTRA);
}

const flat = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
/** 名前に当たるものを先に、説明・ほかの呼び方に当たるものを後に。空白で区切った言葉は、全部に当たるものだけ */
export function findIn(items: FindItem[], query: string): FindItem[] {
  const q = flat(query).split(/\s+/).filter(Boolean);
  if (!q.length) return items.filter((i) => i.kind === 'page');
  const score = (i: FindItem): number => {
    const label = flat(i.label), all = `${label} ${flat(i.sub)} ${flat(i.words)}`;
    if (!q.every((w) => all.includes(w))) return 0;
    return (q.every((w) => label.includes(w)) ? (label.startsWith(q[0]) ? 4 : 3) : 1) + (i.kind === 'page' ? 0.5 : 0);
  };
  return items.map((i) => ({ i, s: score(i) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.i);
}
