/*
  業種別の見本：旅館「旅宿 みなも」。2026-12-28
  実在の宿ではない。LARU HP の部品（制作スタジオで置ける節）だけで組んである＝お客さまが同じ形を作れる。
  写真は、LARU HP の「AI で写真を作る」で作ったもの（露天の 1 枚は、会社の見本の絵）。英語・中国語・韓国語の訳は ryokan-words.ts
*/
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import type { SampleSite } from './types';
import { RYOKAN_WORDS } from './ryokan-words';

const P = '/studio/samples/ryokan';
const b = (id: string, type: Block['type'], data: Record<string, unknown>): Block => ({ id, type, data });
const seo = (title: string, description: string): SEOSettings => ({ title, description, keywords: '', ogTitle: '', ogDescription: '', ogImage: '' });
/** ボタンの行き先（「ご予約」のページの、入力の欄） */
const ASK = '#contact', ASK_TEXT = '空き状況をたずねる';
/** 地の色・文字・差し色：生成りの紙と、沢の苔の色 */
const DESIGN = {
  ink: '#28261f', bg: '#fbfaf6', accent: '#3f5b4b', onAccent: '#ffffff', surface: '#f1eee5', line: '#dcd6c8',
  bodyScale: 1.03, bodyLeading: 2.1, bodyTracking: 0.03, headingScale: 1, headingTracking: 0.08, headingWeight: 500,
  space: 'roomy', radius: 2, buttonShape: 'square', readWidth: 36, photoRatio: '4:3', titleRule: 'short',
};
const HERO = { heroLayout: 'left', compositionStyle: 'immersive', adaptiveLayout: true, bgColor: '#1d241f', textColor: '#ffffff' };

const pages: Page[] = [
  { id: 'top', name: 'はじめに', path: '/', seo: seo('旅宿 みなも｜沢沿いに六室だけの、信州の山の宿', '信州の山あい、沢沿いに六室だけの宿です。源泉かけ流しの露天と、山の食事。テレビは置いていません。'), blocks: [
    b('t1', 'hero', { ...HERO, heading: '何もしない一日を、\nちゃんと過ごす。', subheading: '信州の山あい、沢沿いに六室だけの宿です。', ctaText: ASK_TEXT, ctaLink: ASK, bgImage: `${P}/bath-dawn.t56.w1440.webp`, bgImageWidth: 1440, bgImageHeight: 960, bgImageAlt: '夜明けの露天風呂。湯気の向こうに、霧のかかった山が見える' }),
    b('t2', 'paragraph', { align: 'center', text: '部屋は、六つだけです。テレビも、館内放送もありません。\n聞こえるのは、沢の音と、薪のはぜる音。\n着いたら、まず湯へ。あとは、好きなだけ何もしないでください。' }),
    b('t3', 'cards', { heading: '泊まる・浸かる・食べる', columns: '3', items: [
      { photo: `${P}/room-sawa.w1200.webp`, title: '六つの部屋', text: 'どの部屋も、窓は沢に向いています。朝は、障子が明るくなって目が覚めます。', linkText: 'お部屋を見る', link: '#rooms' },
      { photo: `${P}/bath-hinoki.w1200.webp`, title: '三つの湯', text: '源泉をそのまま引いた露天が一つと、予約のいらない貸切の檜風呂が二つ。', linkText: '湯のことを読む', link: '#bath' },
      { photo: `${P}/dinner.w1200.webp`, title: '山の食事', text: '川の魚と、その日に採れた山のもの。器は、近くの窯のものを使っています。', linkText: 'お食事を見る', link: '#dinner' },
    ] }),
    b('t4', 'slides', { heading: '季節のたより', ratio: '16/9', autoplay: '8', wide: true, items: [
      { photo: `${P}/stream.w1200.webp`, alt: '新緑の沢と苔むした岩', title: '四月から六月', text: '沢の道に、山菜が出ます。朝の散歩は、女将がご案内します。' },
      { photo: `${P}/lounge.w1200.webp`, alt: '囲炉裏のある広間。鉄瓶から湯気が立っている', title: '九月から十一月', text: '囲炉裏に、火が入ります。栗と、きのこの季節です。' },
      { photo: `${P}/bath-snow.w1200.webp`, alt: '雪の中の露天風呂', title: '十二月から三月', text: '雪見の湯。駅までのお迎えは、冬も毎日出します。' },
    ] }),
    b('t5', 'steps', { heading: '一日のながれ', items: [
      { title: '15:00　お着き', text: '駅からの車が着くころ、お部屋の用意ができています。まずは、お茶を一杯。' },
      { title: '16:00　明るいうちの湯', text: '沢がよく見えるのは、日が落ちる前の一時間です。' },
      { title: '18:30　夕食', text: '個室の食事処で、二時間ほどかけてお出しします。' },
      { title: '21:00　囲炉裏のまわりで', text: '本と、温かいお酒を。眠くなるまで、どうぞ。' },
      { title: '7:00　朝の湯と、朝食', text: '湯から上がったら、土鍋のごはんが炊けています。' },
      { title: '11:00　お発ち', text: '急がない朝のために、少し遅めにしています。' },
    ] }),
    b('t6', 'cta', { heading: '日にちが決まっていなくても', subtext: '「この月の平日で」「静かな部屋がいい」だけでも、空いている日をお調べします。', buttonText: ASK_TEXT, buttonLink: ASK, bgColor: '#f1eee5' }),
  ] },
  { id: 'rooms', name: 'お部屋', path: '/rooms', seo: seo('お部屋と料金｜旅宿 みなも', '沢の間・森の間・離れ みなも。六室のお部屋と、1 泊 2 食の料金です。'), blocks: [
    b('r1', 'heading', { text: 'お部屋', subtext: '六室とも、沢に向いた畳のお部屋です。', align: 'center' }),
    b('r2', 'cards', { columns: '3', items: [
      { photo: `${P}/room-sawa.w1200.webp`, title: '沢の間（三室）', text: '八畳に、沢を見下ろす広縁。二名さままで。いちばん沢の音が近いお部屋です。' },
      { photo: `${P}/room-mori.w1200.webp`, title: '森の間（二室）', text: '十畳に、椅子の席。三名さままで。午後の光がいちばん長く入ります。' },
      { photo: `${P}/room-hanare.w1200.webp`, title: '離れ みなも（一室）', text: '十畳と六畳に、お部屋だけの石の露天。四名さままで。母屋から渡り廊下で一分です。' },
    ] }),
    b('r3', 'price-table', { heading: '料金', subtext: '1 泊 2 食・2 名さまで 1 室のときの、お一人の料金です（税・サービス料込み）。\n入湯税 150 円は、別にいただきます。', plans: [
      { name: '沢の間', price: '¥24,200', period: '平日', description: '休前日は ¥28,600\n一人旅は、平日にかぎり ¥30,800', highlighted: false, buttonText: ASK_TEXT, buttonLink: ASK },
      { name: '離れ みなも', price: '¥41,800', period: '平日', description: '休前日は ¥47,300\nお部屋の露天は、いつでも\n夕食は、お部屋でもお出しします', highlighted: true, buttonText: ASK_TEXT, buttonLink: ASK },
      { name: '森の間', price: '¥27,500', period: '平日', description: '休前日は ¥31,900\n小さなお子さまのいる方に', highlighted: false, buttonText: ASK_TEXT, buttonLink: ASK },
    ] }),
    b('r4', 'info-table', { heading: 'お部屋にあるもの', items: [
      { label: '寝具', value: '羽毛の布団。ベッドがよい方は、低い寝台をご用意します（森の間・離れ）' },
      { label: '水まわり', value: '洗面・お手洗いは、全室にあります。お風呂は、離れだけにあります' },
      { label: 'Wi-Fi', value: '全室で使えます。電波は、広縁がいちばん入ります' },
      { label: 'ないもの', value: 'テレビ・時計。携帯の電波は、入りにくい時間があります' },
    ] }),
  ] },
  { id: 'bath', name: '湯', path: '/bath', seo: seo('湯のこと｜旅宿 みなも', '源泉かけ流しの露天と、予約のいらない貸切の檜風呂。'), blocks: [
    b('b1', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: `${P}/bath-dawn.t56.w1440.webp`, alt: '夜明けの露天風呂', title: '沢の音を聞きながら、浸かる', text: '加水も、加温もしていません。' }] }),
    b('b2', 'paragraph', { align: 'center', text: '裏の山から湧いた湯を、そのまま引いています。\n熱い日とぬるい日があります。それも、山の湯です。' }),
    b('b3', 'cards', { columns: '2', items: [
      { photo: `${P}/bath-snow.w1200.webp`, title: '露天の石風呂', text: '男の方と女の方の時間を、二時間ごとに入れ替えます。いちばん静かなのは、夜明けの一時間です。' },
      { photo: `${P}/bath-hinoki.w1200.webp`, title: '貸切の檜風呂（二つ）', text: '予約はいりません。空いていれば、内から鍵をかけてお使いください。' },
    ] }),
    b('b4', 'info-table', { heading: '湯のきまり', items: [
      { label: '泉質', value: '単純温泉（弱アルカリ性）。湯口で 43 度ほど' },
      { label: '使える時間', value: '15:00〜24:00、5:30〜10:30' },
      { label: 'タオル', value: '湯のそばに、大きいものも小さいものも置いてあります' },
      { label: '日帰り', value: '申し訳ありません。お泊まりの方だけにしています' },
    ] }),
  ] },
  { id: 'dinner', name: 'お食事', path: '/dinner', seo: seo('お食事｜旅宿 みなも', '川の魚と山のもの。土鍋のごはん。食べられないものは、前の日までにお知らせください。'), blocks: [
    b('d1', 'heading', { text: '山で採れたものを、山で食べる', subtext: '献立は、その日の朝に決めます。', align: 'center' }),
    b('d2', 'cards', { columns: '2', items: [
      { photo: `${P}/dinner.w1200.webp`, title: '夕食', text: '前菜、椀、川魚の塩焼き、山の野菜、信州の牛、土鍋のごはん。九品ほどを、ゆっくりお出しします。' },
      { photo: `${P}/breakfast.w1200.webp`, title: '朝食', text: '炊きたてのごはんと、味噌汁、焼き魚。小鉢は、前の日の山のものです。' },
    ] }),
    b('d3', 'tabs', { heading: 'お食事のご相談', items: [
      { label: '食べられないものがあるとき', body: 'アレルギーや苦手なものは、前の日の昼までにお知らせください。同じ品数で、別のものをお作りします。' },
      { label: '菜食の方', body: '肉と魚を使わない献立もできます。だしも、昆布と椎茸に替えます。三日前までにお知らせください。' },
      { label: 'お子さま', body: '三歳から小学生までの献立があります。離乳食は、温めるだけのお手伝いをします。' },
      { label: 'お酒', body: '信州の蔵の日本酒を、二十ほど。飲みくらべの三杯もあります。' },
    ] }),
  ] },
  { id: 'guide', name: 'ご案内', path: '/guide', seo: seo('ご案内・よくある質問｜旅宿 みなも', 'チェックイン、お車と電車での来かた、取り消しのきまり、よくある質問。'), blocks: [
    b('g0', 'slides', { ratio: '16/9', autoplay: '0', wide: true, items: [{ photo: `${P}/exterior.w1200.webp`, alt: '日が落ちたころの宿。沢の横の石畳に、行灯がともっている', title: '沢の音のするほうへ', text: '駅から、お迎えの車で四十分です。' }] }),
    b('g1', 'info-table', { heading: '宿のこと', items: [
      { label: 'お着き', value: '15:00〜18:00（遅くなる日は、お電話ください）' },
      { label: 'お発ち', value: '11:00 まで' },
      { label: 'お支払い', value: '現金・クレジットカード・QR コード決済' },
      { label: '取り消し', value: '7 日前まで無料。6 日前から 30%、前の日 50%、当日 100%' },
      { label: '駐車場', value: '8 台（無料）。電気自動車の充電は、1 台分' },
      { label: 'お休み', value: '毎週水曜日と、1 月の第 3 週' },
    ] }),
    b('g2', 'two-col', { col1Title: '電車で', col1Text: '最寄りの駅まで、新宿から特急で二時間半ほど。\n駅から宿までは、お迎えの車で四十分です。\n14:10 に、駅の西口を出ます（ご予約の方だけ）。', col2Title: 'お車で', col2Text: '高速道路のインターから、四十五分ほど。\n十二月から三月は、冬のタイヤでお越しください。\n最後の二キロは道が細いので、ゆっくりお願いします。' }),
    b('g3', 'faq', { heading: 'よくある質問', items: [
      { q: '一人でも泊まれますか？', a: '平日は、お一人でもお受けしています。沢の間をご用意します。' },
      { q: '子どもと一緒に泊まれますか？', a: '三歳から、お受けしています。森の間が、いちばんゆっくりしていただけます。' },
      { q: '雪の日でも行けますか？', a: 'お迎えの車は、冬も毎日出しています。道が閉まる日は、こちらからお電話します。取り消しの料金はいただきません。' },
      { q: '着くのが遅くなりそうです', a: '20:00 までなら、夕食をお出しできます。それより遅い日は、お部屋におにぎりをご用意します。' },
      { q: '英語で話せる人はいますか？', a: 'お着きの時間は、英語の話せる者がおります。このホームページも、英語・中国語・韓国語で読めます。' },
      { q: '仕事をしたいのですが', a: '広間の奥に、机が三つあります。朝の九時から夕方の五時までは、静かにお使いいただけます。' },
    ] }),
  ] },
  { id: 'stay', name: 'ご予約', path: '/stay', seo: seo('空き状況のおたずね｜旅宿 みなも', 'ご希望の日を送っていただければ、半日のうちにお返事します。'), blocks: [
    b('s1', 'steps', { heading: 'ご予約の前に', subtext: 'この画面では、まだ決まりません。空きをお調べしてから、お返事します。', items: [
      { title: 'ご希望を送る', text: '日にちは、だいたいでかまいません。' },
      { title: '半日のうちに、お返事', text: '空いているお部屋と、料金をお知らせします。' },
      { title: 'お返事で、決まり', text: '前払いはありません。当日にお支払いください。' },
    ] }),
    b('s2', 'contact', { heading: '空き状況のおたずね', subtext: '', buttonText: 'この内容でたずねる', buttonColor: '#3f5b4b', bgColor: '#f1eee5', thankYouMessage: 'ありがとうございます。半日のうちに、メールでお返事します。', items: [
      { label: 'お着きの日', type: 'date', required: true, choices: '', placeholder: '', url: '', key: 'day' },
      { label: '泊数', type: 'select', required: true, choices: '1 泊\n2 泊\n3 泊より長く', placeholder: '', url: '', key: 'nights' },
      { label: 'ご希望のお部屋', type: 'radio', required: true, choices: '沢の間\n森の間\n離れ みなも\nまかせる', placeholder: '', url: '', key: 'room' },
      { label: '人数', type: 'select', required: true, choices: '1 名\n2 名\n3 名\n4 名', placeholder: '', url: '', key: 'guests' },
      { label: 'お迎えの車', type: 'checkbox', required: false, choices: '駅からの車に乗る', placeholder: '', url: '', key: 'ride' },
      { label: 'お名前', type: 'name', required: true, choices: '', placeholder: '山田 花子', url: '', key: 'name' },
      { label: 'メールアドレス', type: 'email', required: true, choices: '', placeholder: 'example@example.com', url: '', key: 'email' },
      { label: '電話番号', type: 'tel', required: false, choices: '', placeholder: '090-0000-0000', url: '', key: 'phone' },
      { label: 'ご要望', type: 'textarea', required: false, choices: '', placeholder: '食べられないもの、お祝いのことなど', url: '', key: 'message' },
    ] }),
  ] },
];

const settings = {
  colorScheme: 'professional-blue', style: 'clean', designStyle: 'elegant', fontFamily: 'mincho', accentColor: DESIGN.accent, heroLayout: 'left', headerStyle: 'solid', animLevel: 'subtle',
  larubot: false, laruseo: false, notifyEmail: '', gaTrackingId: '', customCss: '', design: DESIGN, designPreset: 'refined',
  globalFooter: {
    enabled: true, bgColor: '#28261f', textColor: '#f1eee5', logo: '旅宿 みなも', tagline: 'お電話は、9:00 から 20:00 まで。\n宿の仕事で出られないときは、こちらから折り返します。',
    links: [{ label: 'お部屋', href: '#rooms' }, { label: '湯', href: '#bath' }, { label: 'お食事', href: '#dinner' }, { label: 'ご案内', href: '#guide' }, { label: 'ご予約', href: '#stay' }],
    copyright: 'これは LARU HP の見本です。実在の宿ではありません。',
  },
} as unknown as SiteSettings;

export const ryokan: SampleSite = {
  slug: 'ryokan', industry: 'hotel', label: '旅館・ホテル', name: '旅宿 みなも', pages, settings, words: RYOKAN_WORDS,
  chat: {
    hello: 'こんばんは。旅宿 みなもです。\nお部屋のこと、来かたのこと、何でもどうぞ。',
    talks: [
      { q: '何時に着けばいいですか？', a: 'お着きは、15:00 から 18:00 です。遅くなる日は、お電話をください。\n20:00 までなら、夕食もお出しできます。', to: 'guide', toText: 'ご案内を見る', keys: ['何時', 'チェックイン', '時間', '遅', 'check', 'arriv', 'late', '几点', '入住', '몇 시', '체크인', '늦'] },
      { q: '駅まで迎えに来てもらえますか？', a: 'はい。14:10 に、駅の西口をお迎えの車が出ます。宿までは四十分です。\n空きをたずねるときに、「駅からの車に乗る」を選んでください。', to: 'stay', toText: '空き状況をたずねる', keys: ['駅', '迎え', '送迎', '電車', 'バス', 'station', 'pick', 'train', '车站', '接', '역', '마중', '픽업'] },
      { q: '子どもと一緒に泊まれますか？', a: '三歳から、お受けしています。森の間が、いちばんゆっくりしていただけます。', to: 'rooms', toText: 'お部屋を見る', keys: ['子ども', '子供', 'こども', '赤ちゃん', '家族', 'child', 'kid', 'famil', '孩子', '儿童', '아이', '가족'] },
      { q: '食べられないものがあります', a: '前の日の昼までにお知らせください。同じ品数で、別のものをお作りします。\n菜食の献立は、三日前までにお願いします。', to: 'dinner', toText: 'お食事を見る', keys: ['食べ', 'アレルギ', '苦手', '菜食', 'ベジ', 'ヴィーガン', 'food', 'allerg', 'vege', 'vegan', '过敏', '素食', '忌口', '알레르기', '채식', '음식'] },
      { q: 'いくらで泊まれますか？', a: '沢の間は、平日のお一人が 24,200 円からです（1 泊 2 食・2 名さまで 1 室）。\n日にちを送っていただければ、空きと一緒にお調べします。', to: 'rooms', toText: '料金を見る', keys: ['いくら', '料金', '値段', '予算', 'price', 'cost', 'much', 'rate', '多少钱', '价格', '얼마', '요금', '가격'] },
    ],
  },
};
