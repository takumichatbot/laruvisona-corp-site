/* サイトに出す、LARUbot のチャットの窓と LARU SEO の記事の一覧の、入切の文と型（Web とアプリで同じ）。決まりは lib/hp-account/laru-switch.ts。2026-12-31 */
/** 入切を出すか：プランに含まれる・この会社が使っている（使っているか分からないときも）・出せない */
export type LaruWay = 'plan' | 'own' | 'none';
export type LaruKind = 'chat' | 'articles';
/** 画面に出す様子と、押したときに送る中身（PUT /api/sites/[id] の settings_json_patch） */
export type LaruSwitchState = Record<LaruKind, { way: LaruWay; on: boolean; patch: Record<string, unknown> }>;

export const LARU_SWITCH: Record<LaruKind, { label: string; plan: string; own: string; none: string }> = {
  chat: {
    label: 'チャットの窓を出す（LARUbot）',
    plan: 'いまの LARU HP のプランに含まれています。サイトの隅にチャットのボタンが出て、訪問者の質問に AI が答えます。',
    own: 'この会社の LARUbot を、このサイトに出します。サイトの隅にチャットのボタンが出て、訪問者の質問に AI が答えます。',
    none: '訪問者の質問に、AI が 24 時間答えるチャットを、サイトに出せます。Bot 付きの LARU HP のプランか、LARUbot のプランで使えます。',
  },
  articles: {
    label: '記事の一覧を出す（LARU SEO）',
    plan: 'いまの LARU HP のプランに含まれています。サイトの下の方に「コラム」が出て、記事はこのサイトのページとして開きます。記事がまだ無いうちは出ません。',
    own: 'この会社の LARU SEO の記事を、サイトの下の方の「コラム」に並べます。記事はこのサイトのページとして開きます。記事がまだ無いうちは出ません。',
    none: 'AI が書いた検索向けの記事を、サイトの「コラム」に出せます。SEO 付きの LARU HP のプランか、LARU SEO のプランで使えます。',
  },
};
