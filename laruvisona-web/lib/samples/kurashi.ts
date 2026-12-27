/*
  業種別の見本：工務店「暮らし設計室」。2026-12-28
  実在の会社ではない（家・住む人・費用も、作ったもの）。LARU HP の部品（制作スタジオで置ける節）だけで組んである＝お客さまが同じ形を作れる。
  旅館の見本と違う形にしてある：最初の画面は文字と写真を左右に・ゴシック・建てた家ごとの表・家づくりの順番・お知らせの記事
  写真は、LARU HP の「AI で写真を作る」で作ったもの
*/
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import type { SamplePost, SampleSite } from './types';

const P = '/studio/samples/kurashi';
const PHOTO = { exterior: `${P}/exterior.t70.w1200.webp`, living: `${P}/living.t88.w1200.webp`, kitchen: `${P}/kitchen.t89.w1200.webp`, stairs: `${P}/stairs.t81.w1200.webp`, deck: `${P}/deck.t86.w1200.webp`, hands: `${P}/hands.t84.w1200.webp` };
const b = (id: string, type: Block['type'], data: Record<string, unknown>): Block => ({ id, type, data });
const seo = (title: string, description: string): SEOSettings => ({ title, description, keywords: '', ogTitle: '', ogDescription: '', ogImage: '' });
const ASK = '#contact', ASK_TEXT = '家の相談をする';
/** 白い壁と、杉の色 */
const DESIGN = {
  ink: '#2b2925', bg: '#ffffff', accent: '#87552f', onAccent: '#ffffff', surface: '#f6f3ed', line: '#e2dbcf',
  bodyScale: 1.02, bodyLeading: 1.95, bodyTracking: 0.02, headingScale: 1.06, headingTracking: 0.03, headingWeight: 600,
  space: 'roomy', radius: 4, buttonShape: 'soft', readWidth: 40, photoRatio: '4:3', titleRule: 'none',
};
/** 1 軒ずつの表 */
const house = (id: string, at: string, people: string, size: string, time: string, cost: string) => b(id, 'info-table', { heading: '', items: [
  { label: '建てた所', value: at }, { label: '住む人', value: people }, { label: '広さ', value: size }, { label: 'かかった時間', value: time }, { label: '費用', value: cost },
] });

const pages: Page[] = [
  { id: 'top', name: 'はじめに', path: '/', seo: seo('暮らし設計室｜一年に六棟だけの、木の家の工務店', '設計も大工も、同じ会社の人がします。一年に六棟だけ、木の家を建てている工務店です。'), blocks: [
    b('t1', 'hero', { heading: '朝、窓を\n開けたくなる家。', subheading: '設計も、大工も、同じ会社の人がします。\n一年に六棟だけの、小さな工務店です。', ctaText: ASK_TEXT, ctaLink: ASK, bgImage: PHOTO.living, bgImageAlt: '大きな窓の向こうに庭が見える、木の梁の居間', heroLayout: 'split', bgColor: DESIGN.surface, textColor: DESIGN.ink }),
    b('t2', 'paragraph', { align: 'left', text: '打ち合わせで聞いたことを、大工に伝える。\n会社が分かれていると、これがむずかしい。\nだから、設計室のとなりに作業場があります。' }),
    b('t3', 'cards', { heading: 'つくった家', columns: '3', items: [
      { photo: PHOTO.kitchen, title: '庭を囲む家', text: '台所からも、居間からも、同じ庭が見えます。', linkText: 'この家を見る', link: '#works' },
      { photo: PHOTO.stairs, title: '本と暮らす家', text: '階段の下に、家でいちばん人気の席をつくりました。', linkText: 'この家を見る', link: '#works' },
      { photo: PHOTO.deck, title: '朝の長い家', text: '晴れた日の朝ごはんは、外で食べるそうです。', linkText: 'この家を見る', link: '#works' },
    ] }),
    b('t4', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: PHOTO.hands, alt: '杉の板に鉋をかける大工の手元', title: '図面を描いた人のとなりで、木を刻む', text: '迷ったら、その場で聞けます。', link: '#how' }] }),
    b('t5', 'news', { heading: 'お知らせ', limit: '3', look: 'cards' }),
    b('t6', 'cta', { heading: '土地がまだでも、大丈夫です', subtext: 'どの町で、いくらくらいで、どんな家が建つのか。そこから一緒に考えます。', buttonText: ASK_TEXT, buttonLink: ASK, bgColor: DESIGN.surface }),
  ] },
  { id: 'works', name: 'つくった家', path: '/works', seo: seo('つくった家｜暮らし設計室', '庭を囲む家・本と暮らす家・朝の長い家。広さと、かかった時間と、費用も載せています。'), blocks: [
    b('w0', 'heading', { text: 'つくった家', subtext: '広さも費用も、住んでいる方の了解をもらって載せています。', align: 'left' }),
    b('w1', 'slides', { ratio: '16/9', autoplay: '0', wide: false, items: [
      { photo: PHOTO.living, alt: '居間。窓の向こうに、もみじの庭', title: '庭を囲む家', text: '窓を開けると、床がそのまま庭のほうへ続きます。' },
      { photo: PHOTO.kitchen, alt: '木の天井の台所。奥の食卓からも庭が見える', title: '', text: '洗いものをしながら、庭で遊ぶ子どもが見えます。' },
    ] }),
    house('w1t', '海まで歩いて十分の住宅地', 'ご夫婦と、小学生が二人', '31 坪（102 ㎡）・二階建て', '設計五か月・工事六か月', '2,960 万円（税込み。土地と庭は別）'),
    b('w2', 'slides', { ratio: '16/9', autoplay: '0', wide: false, items: [{ photo: PHOTO.stairs, alt: '階段の下の本棚と、座れる場所', title: '本と暮らす家', text: '持っている本を数えてから、棚の長さを決めました。二千冊、入ります。' }] }),
    house('w2t', '駅から歩いて十五分、坂の途中', 'ご夫婦お二人', '25 坪（84 ㎡）・二階建て', '設計四か月・工事六か月', '2,480 万円（税込み。土地と庭は別）'),
    b('w3', 'slides', { ratio: '16/9', autoplay: '0', wide: false, items: [{ photo: PHOTO.deck, alt: '朝の光が入る、広い木のデッキ。食卓に朝ごはんが並んでいる', title: '朝の長い家', text: '東の山から日が上がるので、デッキを東に向けました。' }] }),
    house('w3t', '山の見える高台', 'ご夫婦と、お母さま', '29 坪（96 ㎡）・平屋', '設計五か月・工事七か月', '3,080 万円（税込み。土地と庭は別）'),
    b('w4', 'cta', { heading: '建った家を、見に来ませんか', subtext: '一年に六回ほど、住む前の家を見ていただける日があります。', buttonText: '見学したい', buttonLink: ASK, bgColor: DESIGN.surface }),
  ] },
  { id: 'how', name: '家ができるまで', path: '/how', seo: seo('家ができるまで｜暮らし設計室', 'はじめの相談から、住みはじめたあとの点検まで。どこでお金がかかるのかも書いています。'), blocks: [
    b('h1', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: PHOTO.hands, alt: '鉋をかける大工の手元。削りくずが丸まっている', title: '家ができるまで', text: '相談から住みはじめるまで、だいたい一年です。' }] }),
    b('h2', 'steps', { heading: '', items: [
      { title: 'はじめの相談（無料）', text: '一時間ほど。家族のことと、いまの家で困っていることを聞かせてください。' },
      { title: '土地を見に行く（無料）', text: 'まだの方とは、一緒に探します。風と日当たりは、行ってみないと分かりません。' },
      { title: '間取りの案（五万円）', text: '三週間ほどで、模型をお見せします。やめる場合も、図面はお渡しします。' },
      { title: '設計の契約と、細かい打ち合わせ', text: '四か月から五か月。コンセントの場所も、棚の高さも、一緒に決めます。' },
      { title: '見積もりと、工事の契約', text: '「一式」とは書きません。かかるお金を、一つずつ全部並べます。' },
      { title: '工事（六か月ほど）', text: '現場は、いつ見に来ても大丈夫です。週に一度、写真もお送りします。' },
      { title: 'お引き渡し', text: '鍵と一緒に、手入れの手帳をお渡しします。床の傷の直しかたも書いてあります。' },
      { title: '住みはじめてから', text: '三か月、一年、そのあとは二年ごと。建てた大工が、見に行きます。' },
    ] }),
    b('h3', 'tabs', { heading: '見えない所の話', items: [
      { label: '地震', body: '全部の家で、柱と梁の一本ずつに、どれだけ力がかかるかを計算しています。耐震等級は 3 を基本にしています。' },
      { label: '暑さと寒さ', body: '窓は、ガラスを三枚重ねた木の窓です。冬の朝、廊下と居間の温度の差が 3 度より小さくなるように作ります。引き渡しの前に、測ってからお渡しします。' },
      { label: '木', body: '柱と梁は、国産の杉と檜。床は、素足で歩ける無垢の板です。冬は少しすき間ができ、夏は閉じます。それも、木です。' },
      { label: '手入れ', body: '外の板は、十年に一度、塗り直しをおすすめしています。いまの費用で、だいたい 40 万円です。建てる前に、お伝えしています。' },
    ] }),
  ] },
  { id: 'cost', name: '費用', path: '/cost', seo: seo('費用｜暮らし設計室', '20 坪の平屋で 2,280 万円から。建物のほかにかかるお金も、全部書いています。'), blocks: [
    b('c1', 'price-table', { heading: '費用', subtext: '設計料と消費税の入った、建物の費用です。', plans: [
      { name: '小さな平屋', price: '2,280万円', period: 'から', description: '20 坪・一人か二人で\n工事は五か月ほど', highlighted: false, buttonText: ASK_TEXT, buttonLink: ASK },
      { name: '二階建て', price: '2,880万円', period: 'から', description: '30 坪・三人か四人で\n工事は六か月ほど\nいちばん多い広さです', highlighted: true, buttonText: ASK_TEXT, buttonLink: ASK },
      { name: '二世帯', price: '4,350万円', period: 'から', description: '45 坪・五人か六人で\n工事は八か月ほど', highlighted: false, buttonText: ASK_TEXT, buttonLink: ASK },
    ] }),
    b('c2', 'info-table', { heading: 'ほかにかかるお金', items: [
      { label: '地面の工事', value: '0〜150 万円。土地を決める前に、調べることをおすすめします' },
      { label: '庭と駐車場', value: '150〜400 万円。住んでから少しずつ作る方もいます' },
      { label: '水道とガス', value: '30〜100 万円。前の道に管が来ているかで変わります' },
      { label: '手続き', value: '60〜100 万円。登記・火災保険・住宅ローンの手数料など' },
    ] }),
    b('c3', 'faq', { heading: 'お金のことで、よく聞かれること', items: [
      { q: '予算が、まだ決まっていません', a: '毎月いくらなら無理がないかを、一緒に計算するところから始めます。家の話は、そのあとで大丈夫です。' },
      { q: '見積もりのあとで、高くなることはありますか？', a: '途中で何かを変えたときだけです。変えるときは、その場で金額をお伝えして、決めてもらってから進めます。' },
      { q: '払うのは、いつですか？', a: '工事の契約のときに 1 割、柱が立ったときに 3 割、屋根と壁ができたときに 3 割、お引き渡しのときに 3 割です。' },
      { q: '直すだけでも頼めますか？', a: 'お受けしています。木の家なら、床下と屋根裏を見てから、直すのと建て替えるのと、両方の費用をお出しします。' },
    ] }),
  ] },
  { id: 'about', name: '会社のこと', path: '/about', seo: seo('会社のこと｜暮らし設計室', '設計三人、大工六人。一年に六棟だけ建てています。'), blocks: [
    b('a1', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: PHOTO.exterior, alt: '夕方の家。黒い板の壁に、窓の明かり', title: '一年に、六棟だけ', text: '大工が六人なので、これより多くは建てられません。' }] }),
    b('a2', 'paragraph', { align: 'left', text: '家を建てると、直しに行く家も増えます。\n十年前の家の雨どいを直して、お茶を飲む。\nそういう付き合いができる数にしています。' }),
    b('a3', 'info-table', { heading: '会社のこと', items: [
      { label: '会社の名前', value: '暮らし設計室' }, { label: '人', value: '設計が三人、大工が六人、事務が一人' }, { label: '建てる家', value: '木の家だけ。一年に六棟' },
      { label: 'お伺いできる町', value: '作業場から、車で一時間まで。困ったときに、その日に行ける広さです' },
      { label: 'お休み', value: '水曜日と、第二・第四の火曜日。ご相談は、土曜と日曜も受けています' },
    ] }),
  ] },
  { id: 'soudan', name: 'ご相談', path: '/soudan', seo: seo('家の相談｜暮らし設計室', 'はじめの相談は無料です。土地がまだの方も、直したい方も、見学だけの方も。'), blocks: [
    b('s1', 'two-col', { col1Title: 'お話しすること', col1Text: '家族のこと、いまの家で困っていること、だいたいの予算。\n間取りの希望は、まとまっていなくて大丈夫です。', col2Title: 'しないこと', col2Text: '相談のあとで、こちらから何度も電話をすることはありません。\nその場で契約をお願いすることもありません。' }),
    b('s2', 'contact', { heading: '家の相談を申し込む', subtext: '二日のうちに、メールでお返事します。', buttonText: 'この内容で申し込む', buttonColor: DESIGN.accent, bgColor: DESIGN.surface, thankYouMessage: 'ありがとうございます。二日のうちに、メールでお返事します。', items: [
      { label: 'ご相談の内容', type: 'radio', required: true, choices: '新しく建てたい\nいまの家を直したい\n土地から探したい\n家を見学したい', placeholder: '', url: '', key: 'what' },
      { label: '考えている家', type: 'select', required: false, choices: '小さな平屋\n二階建て\n二世帯\nまだ決まっていない', placeholder: '', url: '', key: 'plan' },
      { label: '建物の予算', type: 'select', required: false, choices: 'まだ分からない\n2,500 万円まで\n3,000 万円まで\n3,500 万円まで\n3,500 万円より上', placeholder: '', url: '', key: 'budget' },
      { label: '会う場所', type: 'radio', required: true, choices: '作業場で\nいまの家で\nオンラインで', placeholder: '', url: '', key: 'place' },
      { label: 'ご希望の日', type: 'date', required: false, choices: '', placeholder: '', url: '', key: 'day' },
      { label: 'お名前', type: 'name', required: true, choices: '', placeholder: '山田 太郎', url: '', key: 'name' },
      { label: 'メールアドレス', type: 'email', required: true, choices: '', placeholder: 'example@example.com', url: '', key: 'email' },
      { label: '電話番号', type: 'tel', required: false, choices: '', placeholder: '090-0000-0000', url: '', key: 'phone' },
      { label: 'いまの家で、困っていること', type: 'textarea', required: false, choices: '', placeholder: '冬の洗面所が寒い、など', url: '', key: 'message' },
    ] }),
  ] },
];

const settings = {
  colorScheme: 'professional-blue', style: 'clean', designStyle: 'modern', fontFamily: 'zen', accentColor: DESIGN.accent, heroLayout: 'left', headerStyle: 'solid', animLevel: 'subtle',
  larubot: false, laruseo: false, notifyEmail: '', gaTrackingId: '', customCss: '', design: DESIGN, designPreset: '',
  globalFooter: {
    enabled: true, bgColor: '#2b2925', textColor: '#f6f3ed', logo: '暮らし設計室', tagline: 'お電話は、9:00 から 18:00 まで。\n作業中で出られないときは、夕方までに折り返します。',
    links: [{ label: 'つくった家', href: '#works' }, { label: '家ができるまで', href: '#how' }, { label: '費用', href: '#cost' }, { label: '会社のこと', href: '#about' }, { label: 'ご相談', href: '#soudan' }],
    copyright: 'これは LARU HP の見本です。実在の会社ではありません。',
  },
} as unknown as SiteSettings;

const posts: SamplePost[] = [
  { id: 'kengaku', title: '住む前の家を、見に来ませんか', category: '見学会', published_at: '2026-12-21T00:00:00Z', image_url: PHOTO.exterior, views: 412, content: `黒い板の壁の家が、もうすぐできます。お引き渡しの前の土曜と日曜に、中を見ていただけることになりました。

## 見てほしい所

- **玄関の土間。** 自転車を二台、濡れたまま入れられます
- **二階の窓。** 夕方、西の空がよく見えます。明るいうちに来て、暮れるまでいてもらうのがおすすめです
- **廊下の温度。** 暖房は一階の一台だけです。廊下に立って、確かめてください

## 来かた

一時間に二組ずつ、ご案内しています。申し込みの画面で「家を見学したい」を選んでください。場所は、お返事のメールでお知らせします。

小さなお子さんも一緒にどうぞ。階段の上には、柵を付けておきます。` },
  { id: 'samui', title: '洗面所が寒いのは、広さのせいではありませんでした', category: '家の話', published_at: '2026-12-08T00:00:00Z', image_url: PHOTO.stairs, views: 638, content: `「冬の洗面所が寒い」。相談で、いちばんよく聞く話です。

先月、建ってから三十二年の家に、温度計を五つ置かせてもらいました。朝の六時、居間が 16 度のとき、洗面所は 7 度でした。

## 寒い理由は、床の下にありました

窓が小さいのに寒いので、床下に入ってみました。床板の下に入っていたはずの断熱材が、落ちていました。冷たい風が、床のすぐ下を通っていたのです。

## 直すのにかかったもの

| したこと | 費用 | かかった日 |
|---|---|---|
| 床の下に断熱材を入れ直す | 18 万円 | 2 日 |
| 窓の内側に、もう一枚窓を付ける | 9 万円 | 半日 |

次の週の朝は、13 度でした。建て替えなくても、直せる寒さはあります。床下を見に行くのは、無料です。` },
  { id: 'jouto', title: '柱が立つ日に、来てもらいました', category: '現場から', published_at: '2026-11-26T00:00:00Z', image_url: PHOTO.hands, views: 287, content: `家の骨組みは、一日で立ちます。朝の七時に土台だけだった所に、夕方には屋根の形ができています。

作業場で刻んだ柱は、九十六本。一本ずつ、行き先の番号が書いてあります。

この日は、住むご家族に来てもらいました。いちばん太い柱の、壁に隠れる所に、四人で名前を書きました。次にこの字を見るのは、五十年後の大工かもしれません。

現場には、いつ来てもらってもかまいません。お菓子はいりません。暑い日に、日陰で見ていてください。` },
];

export const kurashi: SampleSite = {
  slug: 'kurashi', industry: 'construction', label: '工務店・リフォーム', name: '暮らし設計室', note: '実在の会社ではありません', pages, settings, posts,
  chat: {
    hello: 'こんにちは。暮らし設計室です。\n費用のこと、土地のこと、何でもどうぞ。',
    talks: [
      { q: 'いくらくらいで建ちますか？', a: '30 坪の二階建てで、2,880 万円からです（設計料と消費税も入っています）。\n庭や手続きにかかるお金も、費用のページに書いています。', to: 'cost', toText: '費用を見る', keys: ['いくら', '費用', '値段', '金額', '坪', '予算', '価格'] },
      { q: '土地が、まだ決まっていません', a: '大丈夫です。一緒に探します。\n土地にお金をかけすぎると、家が小さくなります。先に、両方の予算を決めるのがおすすめです。', to: 'soudan', toText: '家の相談をする', keys: ['土地', '場所', '探'] },
      { q: 'どのくらいの時間がかかりますか？', a: 'はじめの相談から住みはじめるまで、だいたい一年です。\n設計に四か月から五か月、工事に六か月ほどかかります。', to: 'how', toText: '家ができるまで', keys: ['時間', '期間', '何か月', 'いつ', '工期'] },
      { q: 'いまの家を直すだけでも、頼めますか？', a: 'お受けしています。木の家なら、床下と屋根裏を見てから、直すのと建て替えるのと、両方の費用をお出しします。見に行くのは、無料です。', to: 'soudan', toText: '家の相談をする', keys: ['直', 'リフォーム', 'リノベ', '修理', '寒', '古い'] },
      { q: '建った家を見られますか？', a: '一年に六回ほど、住む前の家を見ていただける日があります。\n申し込みの画面で「家を見学したい」を選んでください。', to: 'works', toText: 'つくった家を見る', keys: ['見学', '見たい', '見られ', 'モデルハウス', '展示場'] },
    ],
  },
};
