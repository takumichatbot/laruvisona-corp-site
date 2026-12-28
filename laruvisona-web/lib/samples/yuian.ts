/*
  業種別の見本：美容室「結い庵」。2026-12-28
  実在のお店ではない。案内のページ（/laruHP）の動く見本と同じお店を、5 ページのサイトにして、予約まで押せるようにしたもの。
  ほかの見本と違う形：空いている時間から選ぶ予約（お客さまのサイトで動くものと同じ画面。中身だけが見本。lib/samples/booking.ts）・担当する人・縦長の写真
  写真は、全部 AI で作ったもの（人も、実在しない。docs/reference-sites/salon）
*/
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import type { SamplePost, SampleSite } from './types';

const P = '/studio/samples/yuian';
const PHOTO = { room: `${P}/room.t91.w1440.webp`, bob: `${P}/bob.w900.webp`, long: `${P}/long.w900.webp`, short: `${P}/short.w900.webp`, gray: `${P}/gray.w900.webp`, yuki: `${P}/yuki.w512.webp`, terauchi: `${P}/terauchi.w512.webp`, mamiya: `${P}/mamiya.w512.webp` };
const b = (id: string, type: Block['type'], data: Record<string, unknown>): Block => ({ id, type, data });
const seo = (title: string, description: string): SEOSettings => ({ title, description, keywords: '', ogTitle: '', ogDescription: '', ogImage: '' });
/** 白い紙と、木の鏡台の色 */
const DESIGN = {
  ink: '#2a2724', bg: '#ffffff', accent: '#8a6a43', onAccent: '#ffffff', surface: '#f7f4ef', line: '#e2dcd2',
  bodyScale: 1.03, bodyLeading: 2.05, bodyTracking: 0.02, headingScale: 1, headingTracking: 0.06, headingWeight: 600,
  space: 'roomy', radius: 2, buttonShape: 'square', readWidth: 36, photoRatio: '4:5', titleRule: 'short',
};

const pages: Page[] = [
  { id: 'top', name: 'はじめに', path: '/', seo: seo('結い庵｜朝、鏡の前でうまくいく髪を', '乾かすだけでまとまるように切っています。席が三つの、予約制の美容室です。空いている時間から、その場で予約できます。'), blocks: [
    b('t1', 'hero', { heading: '朝、鏡の前で\nうまくいく髪を。', subheading: '乾かすだけでまとまるように、切っています。\n席が三つの、予約制の美容室です。', ctaText: '空いている時間を見る', ctaLink: '#booking', bgImage: PHOTO.room, bgImageAlt: '自然光の入る店の中。左官の壁と、木の鏡台と、革張りの椅子', heroLayout: 'split', bgColor: '#ffffff', textColor: '#2a2724' }),
    b('t2', 'heading', { text: '切ってから、毎日がはじまる', subtext: '', align: 'center' }),
    b('t2p', 'paragraph', { align: 'left', text: '仕上がりがきれいなのは、当たり前だと思っています。\nわたしたちが見ているのは、そのあとの毎朝です。\n\nご自分で乾かしたときに、まとまるか。ふた月たって伸びても、形が崩れないか。\nそこから逆算して、切る所と、切る量を決めます。' }),
    b('t3', 'cards', { heading: '髪の例', subtext: '朝、家ですることは、書いてある分だけです。', columns: '3', items: [
      { photo: PHOTO.bob, title: '肩につかない長さ', text: '前から後ろへ乾かすと、毛先が内側に入ります。朝は四分くらい。', linkText: '', link: '' },
      { photo: PHOTO.short, title: 'えりあしの短い髪', text: '後ろは、タオルでふいたら、ほとんど終わりです。', linkText: '', link: '' },
      { photo: PHOTO.gray, title: '白髪を生かす色', text: '伸びてきても、境目が目立ちません。', linkText: 'ほかの髪も見る', link: '#style' },
    ] }),
    b('t4', 'booking', { mode: 'schedule', heading: '空いている時間から、選べます', subtext: '', buttonColor: DESIGN.accent, bgColor: DESIGN.surface }),
    b('t5', 'news', { heading: 'お知らせと、髪の話', limit: '3', look: 'list' }),
    b('t6', 'cta', { heading: 'はじめての方は、お話に二十分いただきます', subtext: '写真は、無くても大丈夫です。「朝、どこが決まらないか」を聞かせてください。', buttonText: 'メニューと料金を見る', buttonLink: '#menu', bgColor: DESIGN.surface }),
  ] },
  { id: 'menu', name: 'メニュー', path: '/menu', seo: seo('メニューと料金｜結い庵', 'カット 6,600円、カラーとカット 13,200円から。シャンプーと仕上げは、全部に入っています。'), blocks: [
    b('m1', 'price-table', { heading: 'メニューと料金', subtext: 'シャンプーと仕上げは、全部に入っています。長さで、料金は変わりません。', plans: [
      { name: 'カット', price: '6,600', period: '円', description: '一時間半くらい', features: ['骨格と、生えぐせを見て切ります', '乾かし方を、その場でいっしょに', '前髪の直しは、ひと月以内なら無料'], highlighted: false, buttonText: '時間を選ぶ', buttonLink: '#yoyaku' },
      { name: 'カラーとカット', price: '13,200', period: '円から', description: '二時間半くらい', features: ['白髪をぼかす染め方も、同じ料金', '根元だけなら 9,900円', '色が長もちする洗い方をお伝えします'], highlighted: true, buttonText: '時間を選ぶ', buttonLink: '#yoyaku' },
      { name: 'トリートメント', price: '8,800', period: '円', description: '一時間くらい', features: ['広がりや、うねりが気になる方へ', 'カットと同じ日にもできます', '四回ほどで、扱いやすくなります'], highlighted: false, buttonText: '時間を選ぶ', buttonLink: '#yoyaku' },
    ] }),
    b('m2', 'tabs', { heading: 'そのほか', items: [
      { label: 'パーマ', body: 'パーマとカット　14,300円から\n前髪だけのパーマ　3,300円\n\nくせを生かすか、伸ばして落ち着かせるかは、髪を見てご相談します。' },
      { label: 'ヘッドスパ', body: '四十分　5,500円\n二十分（ほかのメニューに足すとき）　3,300円\n\n炭酸のお湯で洗ってから、首と肩までほぐします。寝てしまう方が、ほとんどです。' },
      { label: '着付け', body: '髪のセット　5,500円から\n着付け　11,000円から\n\n早い時間のご用意もできます。朝は七時から。二週間前までに、お知らせください。' },
      { label: '学生・子ども', body: '高校生まで　4,400円\n小学生まで　3,300円\n\nはじめての子は、椅子に座れなくても大丈夫です。落ち着くまで、待ちます。' },
    ] }),
    b('m3', 'faq', { heading: 'はじめての方へ', items: [
      { q: '写真を持っていったほうがいいですか？', a: 'あると助かりますが、無くても大丈夫です。朝、どこが決まらないかを教えてもらえれば、そこから決めていきます。' },
      { q: 'メニューが決まっていません', a: '「カット」を選んでください。お話してから変えられます。' },
      { q: '担当者は、選んだほうがいいですか？', a: 'どちらでも。選ばなければ、その時間に手が空いている者が担当します。' },
      { q: '予約の時間に遅れそうです', a: '十五分までなら、そのままお待ちします。それより遅れるときは、確認のメールから時間を変えてください。' },
    ] }),
  ] },
  { id: 'style', name: '髪の例', path: '/style', seo: seo('髪の例と、朝の乾かし方｜結い庵', '肩につかない長さ、えりあしの短い髪、白髪を生かす色。朝、家ですることも書いてあります。'), blocks: [
    b('s1', 'cards', { heading: '髪の例', subtext: 'どれも、乾かしただけの写真です。', columns: '2', items: [
      { photo: PHOTO.bob, title: '肩につかない長さ', text: '前から後ろへ乾かすと、毛先が内側に入ります。朝にかかるのは、四分くらい。ふた月は、この形がもちます。', linkText: '', link: '' },
      { photo: PHOTO.long, title: '胸までの長さ', text: '下のほうだけ、軽くしてあります。八割乾いたら、手でにぎるだけ。巻かなくても、動きます。', linkText: '', link: '' },
      { photo: PHOTO.short, title: 'えりあしの短い髪', text: '後ろは、タオルでふいたら、ほとんど終わりです。前髪だけ、指で横へ流してください。', linkText: '', link: '' },
      { photo: PHOTO.gray, title: '白髪を生かす色', text: '隠すのをやめて、白い所に合わせて、まわりを明るくしました。伸びてきても、境目が目立ちません。', linkText: '', link: '' },
    ] }),
    b('s2', 'steps', { heading: '朝の、乾かし方', items: [
      { title: '根元だけ、濡らす', text: '寝ぐせは、毛先ではなく、根元についています。' },
      { title: '前から後ろへ、風を当てる', text: '下から当てると、広がります。手で押さえながら、上から。' },
      { title: '八割で、手を止める', text: '形が決まるのは、ここです。あとは冷たい風で、おしまい。' },
    ] }),
    b('s3', 'cta', { heading: 'お店で、いっしょに乾かしてみます', subtext: '切ったあとに、ご自分の手でやってもらいます。', buttonText: '空いている時間を見る', buttonLink: '#yoyaku', bgColor: DESIGN.surface }),
  ] },
  { id: 'salon', name: '人と店', path: '/salon', seo: seo('人と店｜結い庵', '三人でしている、席が三つの美容室です。火曜日はお休みです。'), blocks: [
    b('o1', 'team', { heading: '担当する人', items: [
      { photo: PHOTO.yuki, name: '結城 奈緒', role: '店主', bio: '切るのは、二十一年目。乾かすだけで決まる髪が得意です。' },
      { photo: PHOTO.terauchi, name: '寺内 悠', role: 'スタイリスト', bio: 'くせのある髪、量の多い髪の相談をよく受けます。木曜はお休み。' },
      { photo: PHOTO.mamiya, name: '間宮 千夏', role: 'スタイリスト', bio: '白髪をぼかす色と、ヘッドスパ。着付けもします。水曜はお休み。' },
    ] }),
    b('o2', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: PHOTO.room, alt: '店の中。左官の壁に、木の鏡台と大きな鏡', title: '席は、三つです', text: 'となりの席とは、腕を広げても届かないくらい、離してあります。' }] }),
    b('o3', 'hours', { heading: '開いている時間', schedule: [
      { day: '月・水・木', hours: '10:00〜19:00', closed: false }, { day: '火', hours: '', closed: true }, { day: '金', hours: '10:00〜20:00', closed: false }, { day: '土', hours: '9:00〜19:00', closed: false }, { day: '日', hours: '9:00〜18:00', closed: false },
    ], note: '' }),
    b('o4', 'info-table', { heading: 'お店のこと', items: [
      { label: '場所', value: '大学通り。花屋の二階です' },
      { label: '階段', value: '十四段あります。つらい方は、下から声をかけてください' },
      { label: 'お支払い', value: '現金・クレジットカード・QR コード決済' },
      { label: '駐車場', value: 'ありません。近くの駐車場の、一時間分をお出しします' },
      { label: 'お子さま', value: '平日は、ベビーカーのまま入れます。土日は、先に知らせてください' },
      { label: 'お電話', value: '切っているあいだは、出られません。ご予約は、このサイトからどうぞ' },
    ] }),
  ] },
  { id: 'yoyaku', name: 'ご予約', path: '/yoyaku', seo: seo('ご予約｜結い庵', '空いている時間を見て、その場で予約できます。変更は、十二時間前まで。'), blocks: [
    b('y1', 'booking', { mode: 'schedule', heading: 'ご予約', subtext: '', buttonColor: DESIGN.accent, bgColor: DESIGN.surface }),
    b('y2', 'steps', { heading: '予約から、当日まで', items: [
      { title: 'メニューと時間を選ぶ', text: 'その場で決まります。お店からの返事を待つことはありません。' },
      { title: '確認のメールが届く', text: '時間を変えるときも、取り消すときも、このメールから。十二時間前までできます。' },
      { title: '前の日に、もう一度お知らせ', text: 'うっかり忘れないように、メールをお送りします。' },
    ] }),
    b('y3', 'contact', { heading: '予約の前に、聞きたいこと', subtext: '次の日の昼までに、お返事します。', buttonText: '送る', buttonColor: DESIGN.accent, bgColor: '#ffffff', thankYouMessage: 'ありがとうございます。次の日の昼までに、メールでお返事します。', items: [
      { label: 'お名前', type: 'name', required: true, choices: '', placeholder: '山田 花子', url: '', key: 'name' },
      { label: 'メールアドレス', type: 'email', required: true, choices: '', placeholder: 'example@example.com', url: '', key: 'email' },
      { label: '聞きたいこと', type: 'textarea', required: true, choices: '', placeholder: 'くせが強くて、まとまりません。など', url: '', key: 'message' },
    ] }),
  ] },
];

const settings = {
  colorScheme: 'professional-blue', style: 'clean', designStyle: 'elegant', fontFamily: 'mincho', accentColor: DESIGN.accent, heroLayout: 'split', headerStyle: 'solid', animLevel: 'subtle',
  larubot: false, laruseo: false, notifyEmail: '', gaTrackingId: '', customCss: '', design: DESIGN, designPreset: '',
  // スマホの下に出すボタン（lib/quick-bar.ts）。架空のお店なので、電話番号と LINE は無い
  quickBar: { on: true, items: ['contact', 'booking'], line: '' },
  globalFooter: {
    enabled: true, bgColor: '#2a2724', textColor: '#e8e2d8', logo: '結い庵', tagline: '大学通り、花屋の二階。\n火曜日は、お休みです。',
    links: [{ label: 'メニュー', href: '#menu' }, { label: '髪の例', href: '#style' }, { label: '人と店', href: '#salon' }, { label: 'ご予約', href: '#yoyaku' }],
    copyright: 'これは LARU HP の見本です。実在のお店ではありません。写真は AI で作りました。',
  },
} as unknown as SiteSettings;

const posts: SamplePost[] = [
  { id: 'aki', title: '空いている時間が、見られるようになりました', category: 'お知らせ', published_at: '2026-12-18T00:00:00Z', image_url: PHOTO.room, views: 312, content: `「今日、空いていますか」というお電話に、出られないことが続いていました。

切っているあいだは、手が離せません。折り返すころには、もうほかのお店に行かれていて、申し訳なく思っていました。

これからは、「ご予約」のページで、空いている時間がそのまま見られます。メニューと時間を選ぶと、その場で決まります。

- 変えるときは、確認のメールから
- 十二時間前までなら、取り消しもできます

電話が苦手な方も、夜中に思い立った方も、どうぞ。` },
  { id: 'ame', title: '雨の日に、前髪が割れる方へ', category: '髪の話', published_at: '2026-12-04T00:00:00Z', image_url: PHOTO.short, views: 587, content: `雨の日に前髪が割れるのは、髪のせいではなく、乾かす順番のせいかもしれません。

## 前髪は、いちばん先に

後ろから乾かしていると、前髪はそのあいだに、割れたまま乾いてしまいます。

1. タオルでふいたら、すぐに前髪へ
2. 右から左、左から右と、風を振る
3. 乾いてから、横へ流す

これだけで、だいぶ違います。**二十秒で済む**ので、明日の朝、やってみてください。

それでも割れるときは、生えぐせです。次に来たときに、教えてください。切り方で直せることがあります。` },
  { id: 'mae', title: '染める前の日に、しないでほしいこと', category: '髪の話', published_at: '2026-11-20T00:00:00Z', image_url: PHOTO.gray, views: 431, content: `ひとつだけ、お願いがあります。

染める日の朝と、前の日の夜は、頭を洗わないで来てください。

頭の皮ふから出るあぶらが、薬から守ってくれます。洗ったばかりだと、しみやすくなります。

整髪料がついたままでも、大丈夫です。お店で落とします。` },
];

export const yuian: SampleSite = {
  slug: 'yuian', industry: 'beauty', label: '美容室・サロン', name: '結い庵', pages, settings, posts,
  // 予約の画面の中身。お店の人が「予約」の画面で入れるものと同じ（lib/scheduling/config.ts）
  booking: {
    services: [
      { id: 'cut', name: 'カット', duration: 90, buffer: 0, price: 6600, staffIds: ['yuki', 'terauchi', 'mamiya'], resourceIds: [] },
      { id: 'color', name: 'カラーとカット', duration: 150, buffer: 0, price: 13200, staffIds: ['yuki', 'terauchi', 'mamiya'], resourceIds: [] },
      { id: 'treatment', name: 'トリートメント', duration: 60, buffer: 0, price: 8800, staffIds: ['yuki', 'terauchi', 'mamiya'], resourceIds: [] },
      { id: 'spa', name: 'ヘッドスパ', duration: 40, buffer: 0, price: 5500, staffIds: ['mamiya'], resourceIds: [] },
    ],
    // 日・月・火・水・木・金・土（分で書く。10:00 ＝ 600）
    weekly: [[540, 1080], [600, 1140], null, [600, 1140], [600, 1140], [600, 1200], [540, 1140]],
    staff: [{ id: 'yuki', name: '結城 奈緒', off: [] }, { id: 'terauchi', name: '寺内 悠', off: [4] }, { id: 'mamiya', name: '間宮 千夏', off: [3] }],
    step: 30, leadMinutes: 60, advanceDays: 60, cancelHours: 12,
  },
  chat: {
    hello: 'いらっしゃいませ。結い庵です。\n髪のこと、予約のこと、何でもどうぞ。',
    talks: [
      { q: '今週、空いていますか？', a: '空いている時間は、「ご予約」のページで見られます。\nメニューと時間を選ぶと、その場で決まります。', to: 'yoyaku', toText: '空いている時間を見る', keys: ['空い', '予約', '今日', '明日', '今週', '土曜', '日曜'] },
      { q: 'カットはいくらですか？', a: 'カットは 6,600円です。シャンプーと仕上げも入っています。\n高校生までは 4,400円、小学生までは 3,300円です。', to: 'menu', toText: 'メニューと料金を見る', keys: ['いくら', '料金', '値段', 'カット', '学生'] },
      { q: '白髪が気になっています', a: '染めて隠すほかに、白い所を生かして、まわりを明るくする方法もあります。伸びてきても、境目が目立ちません。\nどちらも、料金は同じです。', to: 'style', toText: '髪の例を見る', keys: ['白髪', 'しらが', '染め', 'カラー', '色'] },
      { q: '子どもを連れて行ってもいいですか？', a: 'どうぞ。平日は、ベビーカーのまま入れます。\n土曜と日曜は席が埋まりやすいので、予約のときに一言お知らせください。', to: 'salon', toText: 'お店のことを見る', keys: ['子ども', '子供', 'こども', '赤ちゃん', 'ベビーカー'] },
      { q: '時間を変えたいときは？', a: '確認のメールから、ご自分で変えられます。十二時間前までなら、取り消しもできます。\nそれより後は、お電話ください。', to: 'yoyaku', toText: '予約の決まりを見る', keys: ['変え', '変更', 'キャンセル', '取り消', '遅れ'] },
    ],
  },
};
