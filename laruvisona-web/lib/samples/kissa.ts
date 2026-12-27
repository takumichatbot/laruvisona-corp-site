/*
  業種別の見本：喫茶店「喫茶 余白」。2026-12-28
  実在のお店ではない。LARU HP の部品（制作スタジオで置ける節）だけで組んである＝お客さまが同じ形を作れる。
  ほかの見本と違う形にしてある：濃い地の色・和の書体・写真のすぐ下の値段の表・曜日ごとの営業時間・豆の取り置き（選んだ豆が、そのまま欄に入る）
  写真は、LARU HP の「AI で写真を作る」で作ったもの
*/
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import type { SamplePost, SampleSite } from './types';

const P = '/studio/samples/kissa';
const PHOTO = { room: `${P}/room.t95.w1200.webp`, pour: `${P}/pour.t73.w1200.webp`, toast: `${P}/toast.t91.w1200.webp`, cake: `${P}/cheesecake.t71.w1200.webp`, counter: `${P}/counter.t92.w730.webp`, window: `${P}/mado.t87.w800.webp` };
const b = (id: string, type: Block['type'], data: Record<string, unknown>): Block => ({ id, type, data });
const seo = (title: string, description: string): SEOSettings => ({ title, description, keywords: '', ogTitle: '', ogDescription: '', ogImage: '' });
/** 焙煎した豆の色と、灯りの色 */
const DESIGN = {
  ink: '#efe6d8', bg: '#1d1814', accent: '#c98f52', onAccent: '#1d1814', surface: '#28211b', line: '#43382e',
  bodyScale: 1.02, bodyLeading: 2.05, bodyTracking: 0.03, headingScale: 1.02, headingTracking: 0.08, headingWeight: 500,
  space: 'roomy', radius: 2, buttonShape: 'pill', readWidth: 38, photoRatio: '4:3', titleRule: 'none',
};
/** 写真と、そのすぐ下の値段の表 */
const menu = (id: string, photo: string, alt: string, title: string, text: string, items: Array<[string, string]>): Block[] => [
  b(id, 'slides', { ratio: '16/9', autoplay: '0', wide: false, items: [{ photo, alt, title, text }] }),
  b(`${id}t`, 'info-table', { heading: '', items: items.map(([label, value]) => ({ label, value })) }),
];

const pages: Page[] = [
  { id: 'top', name: 'はじめに', path: '/', seo: seo('喫茶 余白｜席が九つの、静かな喫茶店', '珈琲と、トーストと、チーズケーキ。音楽をかけていない、席が九つの喫茶店です。'), blocks: [
    b('t1', 'hero', { heading: '用のない日に、\n来てください。', subheading: '珈琲と、トーストと、チーズケーキ。\n席が九つの、喫茶店です。', ctaText: 'メニューを見る', ctaLink: '#menu', bgImage: PHOTO.room, bgImageAlt: '朝の光が入る店の中。長い木のカウンターと、棚にならぶ器', heroLayout: 'center', compositionStyle: 'immersive', adaptiveLayout: true, bgColor: '#1d1814', textColor: '#ffffff' }),
    b('t2', 'paragraph', { align: 'center', text: '音楽は、かけていません。\n聞こえるのは、湯を注ぐ音と、時計の音。\nお話は、小さな声でどうぞ。' }),
    b('t3', 'cards', { heading: 'よく頼まれる、三つ', columns: '3', items: [
      { photo: PHOTO.pour, title: '珈琲', text: '注文を受けてから、豆をひきます。五分ほど、待ってください。', linkText: '珈琲の種類と値段', link: '#menu' },
      { photo: PHOTO.toast, title: 'トースト', text: '厚さは三センチ。バターは、溶けきる前が食べごろです。', linkText: '食べものの値段', link: '#menu' },
      { photo: PHOTO.cake, title: 'チーズケーキ', text: '一日に八切れ。夕方には、ないことが多いです。', linkText: '甘いものの値段', link: '#menu' },
    ] }),
    b('t4', 'hours', { heading: '開いている時間', schedule: [
      { day: '月・火・木・金', hours: '8:00〜18:00', closed: false }, { day: '水', hours: '', closed: true }, { day: '土・日', hours: '8:00〜20:00', closed: false },
    ], note: '最後の注文は、閉める三十分前までです。' }),
    b('t5', 'news', { heading: '店の話', limit: '3', look: 'list' }),
    b('t6', 'cta', { heading: '土曜と日曜は、席をとっておけます', subtext: '前の日の夜までに、知らせてください。平日は、そのままどうぞ。', buttonText: '席をとっておく', buttonLink: '#contact', bgColor: DESIGN.surface }),
  ] },
  { id: 'menu', name: 'メニュー', path: '/menu', seo: seo('メニュー｜喫茶 余白', '珈琲は 600 円から。トースト、チーズケーキ、珈琲ゼリーも。'), blocks: [
    b('m0', 'heading', { text: 'メニュー', subtext: '二杯目の珈琲は、半分の値段です。', align: 'center' }),
    ...menu('m1', PHOTO.pour, '湯を細く注いで、珈琲をいれているところ', '珈琲', '紙のフィルターで、一杯ずついれます。', [['余白ブレンド（深煎り）', '620 円'], ['朝のブレンド（中煎り）', '600 円'], ['今月の一種類', '720 円'], ['カフェオレ', '680 円'], ['冷たい珈琲（六月から九月）', '650 円']]),
    ...menu('m2', PHOTO.toast, '厚切りのトーストと、半熟のゆで卵', '食べもの', 'パンは、注文を受けてから焼きます。七分ほどかかります。', [['厚切りトースト', '450 円'], ['あんとバターのトースト', '620 円'], ['たまごのサンドイッチ', '780 円'], ['ゆで卵', '120 円']]),
    ...menu('m3', PHOTO.cake, '黒い皿にのった、焼いたチーズケーキ', '甘いもの', 'ケーキは、一日に八切れ。アイスクリームには、熱い珈琲をかけられます。', [['チーズケーキ', '580 円'], ['珈琲ゼリー', '520 円'], ['バニラのアイスクリーム', '380 円']]),
  ] },
  { id: 'mame', name: '豆', path: '/mame', seo: seo('豆の取り置き｜喫茶 余白', '店で出している豆を、100 グラムからお分けしています。'), blocks: [
    b('b1', 'price-table', { heading: '家でいれる方に', subtext: '店で出している豆を、お分けしています。ひかずに、豆のままお渡しします。', plans: [
      { name: '余白ブレンド', price: '980円', period: '/ 100 グラム', description: '深煎り\n牛乳を入れてもおいしい', highlighted: false, buttonText: '取り置きを頼む', buttonLink: '#contact' },
      { name: '朝のブレンド', price: '950円', period: '/ 100 グラム', description: '中煎り\nパンに合います', highlighted: false, buttonText: '取り置きを頼む', buttonLink: '#contact' },
      { name: '飲みくらべ', price: '1,900円', period: '/ 三種類', description: '今月の一種類も入ります\n五十グラムずつ', highlighted: false, buttonText: '取り置きを頼む', buttonLink: '#contact' },
    ] }),
    b('b2', 'steps', { heading: '家でいれるとき', items: [
      { title: '豆は、一杯に十五グラム', text: '大さじに、すりきり三杯です。' },
      { title: '湯は、沸いてから一分待つ', text: '熱すぎると、苦みが先に出ます。' },
      { title: 'はじめは、少しだけ', text: '全体が湿るくらい注いで、三十秒待ちます。ふくらんだら、豆が新しいしるしです。' },
      { title: 'あとは、細くゆっくり', text: '二分半で、カップ一杯になります。' },
    ] }),
  ] },
  { id: 'mise', name: '店のこと', path: '/mise', seo: seo('店のこと｜喫茶 余白', '席は九つ。電源は奥の机だけ。お一人の方が、いちばん多い店です。'), blocks: [
    b('o1', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: PHOTO.room, alt: '店の中。カウンターの奥に、大きな窓', title: '席は、九つです', text: 'カウンターに五つ、窓のそばに二つ、奥の机に二つ。' }] }),
    b('o1b', 'cards', { heading: '座る所', subtext: '奥の机の二席は、電源が使えます。', columns: '2', items: [
      { photo: PHOTO.counter, title: 'カウンター', text: 'いれるところが、いちばんよく見えます。椅子は、少し高めです。', linkText: '', link: '' },
      { photo: PHOTO.window, title: '窓のそば', text: '雨の日は、ここから埋まります。本を忘れたら、棚からどうぞ。', linkText: '', link: '' },
    ] }),
    b('o2', 'info-table', { heading: '店のこと', items: [
      { label: '場所', value: '川沿いの道。古い時計屋の、二軒となり' },
      { label: 'お支払い', value: '現金・クレジットカード・QR コード決済' },
      { label: '電源', value: '奥の机だけにあります。二時間まででお願いします' },
      { label: 'Wi-Fi', value: 'ありません' },
      { label: 'お子さま', value: 'どうぞ。カウンターの椅子は背が高いので、窓のそばの席をご用意します' },
      { label: 'たばこ', value: '吸えません' },
    ] }),
    b('o3', 'faq', { heading: 'よく聞かれること', items: [
      { q: '一人でも入れますか？', a: 'お一人の方が、いちばん多い店です。二人まででお願いしています。' },
      { q: '本を読んでいてもいいですか？', a: 'もちろんです。棚の本も、好きに読んでください。' },
      { q: '写真を撮ってもいいですか？', a: '注文したものは、どうぞ。ほかのお客さんが入らないようにしてください。' },
      { q: '雨の日に、傘を借りられますか？', a: '入口に五本あります。次に来るときに、返してください。' },
    ] }),
  ] },
  { id: 'sodan', name: '席と取り置き', path: '/seki', seo: seo('席と、豆の取り置き｜喫茶 余白', '土曜と日曜の席と、豆の取り置きは、前の日の夜までに。'), blocks: [
    b('s1', 'contact', { heading: '席と、豆の取り置き', subtext: '前の日の夜までに送ってください。夜の九時までに、お返事します。', buttonText: 'この内容で送る', buttonColor: DESIGN.accent, bgColor: DESIGN.surface, thankYouMessage: 'ありがとうございます。夜の九時までに、メールでお返事します。', items: [
      { label: 'ご用件', type: 'radio', required: true, choices: '席をとっておいてほしい\n豆を取り置いてほしい', placeholder: '', url: '', key: 'what' },
      { label: '豆', type: 'checkbox', required: false, choices: '余白ブレンド\n朝のブレンド\n飲みくらべ', placeholder: '', url: '', key: 'beans' },
      { label: '来る日', type: 'date', required: true, choices: '', placeholder: '', url: '', key: 'day' },
      { label: '時間', type: 'select', required: true, choices: '8:00〜10:00\n10:00〜12:00\n12:00〜15:00\n15:00〜18:00\n18:00〜20:00（土・日）', placeholder: '', url: '', key: 'time' },
      { label: '人数', type: 'radio', required: true, choices: '1 人\n2 人', placeholder: '', url: '', key: 'guests' },
      { label: 'お名前', type: 'name', required: true, choices: '', placeholder: '山田 花子', url: '', key: 'name' },
      { label: 'メールアドレス', type: 'email', required: true, choices: '', placeholder: 'example@example.com', url: '', key: 'email' },
      { label: 'ひとこと', type: 'textarea', required: false, choices: '', placeholder: '窓のそばの席がいい、など', url: '', key: 'message' },
    ] }),
  ] },
];

const settings = {
  colorScheme: 'professional-blue', style: 'clean', designStyle: 'elegant', fontFamily: 'kaisei', accentColor: DESIGN.accent, heroLayout: 'center', headerStyle: 'solid', animLevel: 'subtle',
  larubot: false, laruseo: false, notifyEmail: '', gaTrackingId: '', customCss: '', design: DESIGN, designPreset: '',
  globalFooter: {
    enabled: true, bgColor: '#130f0c', textColor: '#d8ccba', logo: '喫茶 余白', tagline: '電話はありません。\nご用の方は、「席と取り置き」から送ってください。',
    links: [{ label: 'メニュー', href: '#menu' }, { label: '豆', href: '#mame' }, { label: '店のこと', href: '#mise' }, { label: '席と取り置き', href: '#sodan' }],
    copyright: 'これは LARU HP の見本です。実在のお店ではありません。',
  },
} as unknown as SiteSettings;

const posts: SamplePost[] = [
  { id: 'asa', title: '八時台が、いちばん静かです', category: '店のこと', published_at: '2026-12-19T00:00:00Z', image_url: PHOTO.room, views: 356, content: `「いつ行けば空いていますか」と、よく聞かれます。

一週間、三十分ごとに席を数えてみました。平日の八時から九時は、多い日でも三人でした。逆に、土曜の二時から四時は、だいたい埋まっています。

| 時間 | 平日 | 土・日 |
|---|---|---|
| 8 時から 10 時 | 空いています | 空いています |
| 12 時から 14 時 | 半分くらい | 埋まりがち |
| 14 時から 16 時 | 半分くらい | 埋まっています |

朝の八時台は、東の窓から光が入って、カウンターの上に器の影がのびます。店をやっていて、いちばん好きな時間です。

静かに過ごしたい方は、朝に来てください。` },
  { id: 'kongetsu', title: '今月の一種類は、エチオピアです', category: '珈琲', published_at: '2026-12-05T00:00:00Z', image_url: PHOTO.pour, views: 241, content: `今月は、エチオピアの豆を浅めに焼いています。

いつものブレンドより、明るい色です。はじめのひと口は、紅茶に近いかもしれません。冷めてくると、あんずのような甘さが出てきます。**熱いうちに半分、冷めてから半分**、がおすすめです。

## 合うもの

- あんとバターのトースト
- 何も食べない（これがいちばん合います）

豆も、五十グラムからお分けしています。「飲みくらべ」に入っています。` },
  { id: 'cake', title: 'チーズケーキを、八切れにしている理由', category: '甘いもの', published_at: '2026-11-22T00:00:00Z', image_url: PHOTO.cake, views: 498, content: `「もっと焼けばいいのに」と、言われます。

うちのオーブンは小さくて、丸い型が一つしか入りません。二回焼くと、二回目は焼き色が薄くなります。前の日に焼いておくと、底がしめります。

いろいろ試して、朝に一つだけ焼いて、八つに切ることにしました。

夕方に来てくださった方には、申し訳ないと思っています。前の日の夜までに知らせてもらえれば、一切れ、とっておきます。` },
];

export const kissa: SampleSite = {
  slug: 'kissa', industry: 'restaurant', label: '飲食店・カフェ', name: '喫茶 余白', pages, settings, posts,
  chat: {
    hello: 'いらっしゃいませ。喫茶 余白です。\n席のこと、豆のこと、何でもどうぞ。',
    talks: [
      { q: '予約しなくても入れますか？', a: '平日は、そのままどうぞ。\n土曜と日曜の二時から四時は、埋まりがちです。前の日の夜までに知らせてもらえれば、席をとっておきます。', to: 'sodan', toText: '席をとっておく', keys: ['予約', '席', '空い', '混', '待'] },
      { q: '何時まで開いていますか？', a: '平日は 18:00 まで、土曜と日曜は 20:00 までです。最後の注文は、閉める三十分前まで。\n水曜日は、お休みです。', to: 'top', toText: '開いている時間を見る', keys: ['何時', '時間', '休み', '定休', '営業', '開い'] },
      { q: 'パソコンで仕事をしてもいいですか？', a: '奥の机に、電源が二つあります。二時間まででお願いします。\nWi-Fi はありません。', to: 'mise', toText: '店のことを見る', keys: ['パソコン', '仕事', '電源', 'wi', 'Wi', '作業', 'コンセント'] },
      { q: '子どもと一緒でも大丈夫ですか？', a: 'どうぞ。カウンターの椅子は背が高いので、窓のそばの席をご用意します。', to: 'mise', toText: '店のことを見る', keys: ['子ども', '子供', 'こども', '赤ちゃん', 'ベビーカー'] },
      { q: '豆だけ買えますか？', a: 'はい。100 グラムからお分けしています。\n取り置きもできます。前の日の夜までに、知らせてください。', to: 'mame', toText: '豆を見る', keys: ['豆', '買', '持ち帰', 'テイクアウト'] },
    ],
  },
};
