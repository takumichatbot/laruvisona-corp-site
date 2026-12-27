/*
  見本：アフィリエイトのブログ「ひとりの台所」。2026-12-28
  実在の人のブログではない（書いている人・使った話・商品は、どれも作ったもの。商品の名前は、実在の品やお店をささない）。
  ・サイトの形は、「アフィリエイト」の画面の「サイトを作る」と同じ部品（lib/affiliate/starter.ts）。記事・商品カード・比べる表も、お客さまが作るものと同じ
  ・広告のリンクは、どこへも開かない（lib/samples/index.ts で外す。押すと「見本です」と出る）
  写真は、LARU HP の「AI で写真を作る」で作ったもの
*/
import type { Affiliate } from '../affiliate/data';
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import type { SamplePost, SampleSite } from './types';

const P = '/studio/samples/daidokoro';
const b = (id: string, type: Block['type'], data: Record<string, unknown>): Block => ({ id, type, data });
const seo = (title: string, description: string): SEOSettings => ({ title, description, keywords: '', ogTitle: '', ogDescription: '', ogImage: '' });
const DESIGN = {
  ink: '#2f2822', bg: '#fffdf8', accent: '#8a5a2b', onAccent: '#ffffff', surface: '#f8f2e7', line: '#e6dccb',
  bodyScale: 1.02, bodyLeading: 1.95, bodyTracking: 0.02, headingScale: 1, headingTracking: 0.05, headingWeight: 600,
  space: 'normal', radius: 12, buttonShape: 'soft', photoRatio: '4:3', titleRule: 'none',
};
const ABOUT = '一人暮らしの台所の道具を、使って確かめて書いています。';

const pages: Page[] = [
  { id: 'home', name: 'トップ', path: '/', seo: seo('ひとりの台所｜一人暮らしの台所の道具の話', ABOUT), blocks: [
    b('top', 'hero', { heading: '一人の台所は、\n狭いくらいがいい。', subheading: '半年より長く使った道具だけを、書いています。', ctaText: '使っている物を見る', ctaLink: '#tools', bgImage: `${P}/room.t93.w1200.webp`, bgImageAlt: '木の棚に器がならぶ、一人暮らしの小さな台所', heroLayout: 'split', bgColor: DESIGN.surface, textColor: DESIGN.ink }),
    b('new', 'news', { heading: '新しい記事', limit: '9', look: 'cards' }),
  ] },
  { id: 'tools', name: '使っている物', path: '/tools', seo: seo('使っている物｜ひとりの台所', '記事で紹介した、台所の道具の一覧です。'), blocks: [
    b('tools-h', 'heading', { text: '使っている物', subtext: '半年より長く使った物だけです。', align: 'center' }),
    b('tools-c', 'aff-cards', { heading: '', subtext: '', all: true, items: [] }),
    b('tools-t', 'aff-table', { heading: '一人分の鉢、選ぶときの見方', subtext: '', table: 'hachitbl' }),
  ] },
  { id: 'about', name: '書いている人', path: '/about', seo: seo('書いている人｜ひとりの台所', '一人暮らし 6 年目の mio が書いています。'), blocks: [
    b('about-h', 'heading', { text: '書いている人', subtext: 'mio', align: 'center' }),
    b('about-i', 'image', { src: `${P}/desk.t92.w1200.webp`, alt: '窓ぎわの机。ノートと、小さな植木鉢' }),
    b('about-p', 'paragraph', { text: '一人暮らし 6 年目。間口が 1.8 メートルの台所で、毎日自炊しています。\n買った日の感想は書きません。半年使って、まだ手がのびる物だけを書いています。', align: 'left' }),
    b('about-t', 'info-table', { heading: 'このサイトのこと', items: [
      { label: '広告のこと', value: 'このサイトは、広告のリンクから商品が売れると、報酬を受け取ることがあります。広告のある記事には「PR」と書いています。' },
      { label: '書き方のこと', value: 'よくない所も書きます。もらった物は、もらったと書きます。' },
      { label: '個人情報のこと', value: 'お問い合わせでいただいたお名前と連絡先は、お返事のためだけに使います。' },
    ] }),
  ] },
  { id: 'contact', name: 'お問い合わせ', path: '/contact', seo: seo('お問い合わせ｜ひとりの台所', '感想や、まちがいのお知らせはこちらから。'), blocks: [
    b('contact-f', 'contact', { heading: 'お問い合わせ', subtext: '記事の感想や、まちがいのお知らせ、お仕事のご相談はこちらから。', fields: ['name', 'email', 'message'], buttonText: '送信する', thankYouMessage: 'ありがとうございます。読んでから、メールでお返事します。', bgColor: DESIGN.bg, buttonColor: DESIGN.accent }),
  ] },
];

const A8 = (n: string) => `https://px.a8.net/svt/ejp?a8mat=SAMPLE+${n}+0&a8ejpredirect=https%3A%2F%2Fexample.com%2F${n}`;
const item = (id: string, name: string, note: string, photo: string, shops: Array<[string, string, 'a8' | 'rakuten']>) => ({ id, name, note, photo: `${P}/${photo}.w1200.webp`, shops: shops.map(([label, url, asp]) => ({ asp, url, label })), at: `2026-12-${id === 'hachi015' ? '20' : id === 'manaita0' ? '12' : '05'}T00:00:00Z` });
const affiliate: Affiliate = {
  since: '2026-06-01T00:00:00Z', theme: '一人暮らしの台所の道具', reader: '一人暮らしの人', about: ABOUT,
  author: { name: 'mio', text: '一人暮らし 6 年目。台所の道具は、半年使ってから書いています。', photo: `${P}/desk.t92.w1200.webp` },
  asp: { a8: '2026-06-01T00:00:00Z', rakuten: '2026-06-01T00:00:00Z' }, aspNext: true, inbox: null, from: {}, moved: {}, wp: null,
  items: [
    item('hachi015', '粉引きの鉢 15cm', '3 年使って、週に 4 回は出しています。欠けは 1 回もありません。電子レンジには使えません。', 'bowls.t87', [['お店で見る', A8('hachi'), 'a8'], ['楽天で見る', 'https://hb.afl.rakuten.co.jp/ichiba/sample.sample/?pc=https%3A%2F%2Fexample.com%2Fhachi', 'rakuten']]),
    item('manaita0', 'ひのきのまな板 S', '流しに渡して使える大きさ。立てて乾かせば、1 年たっても黒ずみはありません。', 'board.t88', [['お店で見る', A8('manaita'), 'a8']]),
    item('tetsu018', '鉄のフライパン 18cm', '目玉焼きが 1 つ、ちょうど焼けます。洗ったら、火にかけて乾かす手間はかかります。', 'pan.t89', [['お店で見る', A8('tetsu'), 'a8'], ['楽天で見る', 'https://hb.afl.rakuten.co.jp/ichiba/sample.sample/?pc=https%3A%2F%2Fexample.com%2Ftetsu', 'rakuten']]),
    item('mizukiri', '水切りかご（1 段・幅 32cm）', '一人分の食器なら、これで足ります。鍋を洗う日は、ふきんを敷いて置きます。', 'rack.t96', [['お店で見る', A8('mizukiri'), 'a8']]),
  ],
  tables: [{ id: 'hachitbl', title: '一人分の鉢、2 つを比べた', cols: ['向いている料理', 'しまいやすさ', '3 年後'], rows: [{ item: 'hachi015', name: '鉢 15cm', cells: ['めん・丼・サラダ', '重ねてしまえる', '欠けなし'] }, { item: '', name: '鉢 21cm', cells: ['大皿の料理', '棚に入らない', 'ふちが欠けた'] }], at: '2026-12-20T00:00:00Z' }],
};

const settings = {
  colorScheme: 'professional-blue', style: 'clean', designStyle: 'elegant', fontFamily: 'mincho', accentColor: DESIGN.accent, heroLayout: 'left', headerStyle: 'solid', animLevel: 'subtle',
  larubot: false, laruseo: false, notifyEmail: '', gaTrackingId: '', customCss: '', design: DESIGN, affiliate,
  globalFooter: {
    enabled: true, bgColor: '#2f2822', textColor: '#f8f2e7', logo: 'ひとりの台所', tagline: ABOUT,
    links: [{ label: '使っている物', href: '#tools' }, { label: '書いている人', href: '#about' }, { label: 'お問い合わせ', href: '#contact' }],
    copyright: 'これは LARU HP の見本です。実在の人のブログではありません。',
  },
} as unknown as SiteSettings;

const posts: SamplePost[] = [
  { id: 'hachi-15cm', title: '一人分の鉢を、3 年使って分かったこと', category: 'うつわ', published_at: '2026-12-20T00:00:00Z', image_url: `${P}/noodle.t89.w1200.webp`, views: 820, content: `引っ越した日に、つなぎのつもりで買った鉢を、もう 3 年使っています。いちばん出番が多いのは、ごはんでもサラダでもなく、**めん類**でした。

## 選ぶときに、大きさだけは間違えない

はじめに買った 21cm は、一人には大きすぎました。一人分なら 15cm。重ねてしまえるかどうかも、毎日のことなので効いてきます。粉引きの鉢 15cm は、うどんがちょうど一玉入ります。

[商品カード：粉引きの鉢 15cm](#card-hachi015)

## 洗いやすさは、高台で決まる

底の輪（高台）が高いと、伏せたときに水がたまりません。毎日洗う物なので、ここは見てから買いたい所です。内側に細かい線の入った鉢は、ごまや味噌が残りやすく、わたしは手放しました。

[比べる表：一人分の鉢、2 つを比べた](#table-hachitbl)

## まとめ

一枚目に買うなら、15cm の鉢。それで足りなくなってから、次を買えば十分です。` },
  { id: 'manaita', title: '小さい台所の、まな板の置き場所', category: '包丁とまな板', published_at: '2026-12-12T00:00:00Z', image_url: `${P}/board.t88.w1200.webp`, views: 540, content: `調理台が、40cm しかありません。まな板を置くと、もうボウルが置けない。そういう台所です。

## 流しに渡せば、場所が増える

まな板を、流しの上に橋のように渡して使います。切りくずをそのまま流せて、調理台も空く。気をつけるのは長さだけで、流しの奥行きより 3cm は長くないと、力を入れたときにずれます。

[商品カード：ひのきのまな板 S](#card-manaita0)

## 黒ずませないために、していること

- 使う前に、水でぬらす（食材の色が、しみにくい）
- 洗ったら、立てて乾かす（寝かせると、下の面が乾かない）
- 熱いお湯は、最後にかける

漂白は、1 年で 1 回だけしました。

## よくない所

木なので、食洗機には入りません。毎日食洗機を使う人には、向かないと思います。

## まとめ

置き場所が無いときは、まな板を小さくするより先に、「渡す所」をさがすのが早道でした。` },
  { id: 'tetsu-18cm', title: '鉄のフライパンは、18cm から始める', category: '鍋とフライパン', published_at: '2026-12-05T00:00:00Z', image_url: `${P}/pan.t89.w1200.webp`, views: 480, content: `「鉄は手入れが大変」と聞いて、3 年ためらいました。使ってみると、大変なのは、はじめの一週間だけでした。

## 一人なら、18cm で足りる

目玉焼き、ウインナー、ピーマンの炒め物。一人の朝と夜は、ほとんどこれで済みます。26cm は、火が鍋の端まで回らず、野菜が水っぽくなりました。

[商品カード：鉄のフライパン 18cm](#card-tetsu018)

## はじめの一週間に、したこと

1. 使う前に、くず野菜を油で炒める
2. 料理のあとは、洗剤を使わずに、お湯とたわしで洗う
3. 火にかけて乾かして、油をうすくぬる

7 日めの目玉焼きは、皿にすべり落ちました。

## 向かないと思う人

トマトソースや、酢を使う煮ものを、よく作る人。油の膜がとれて、また育て直しになります。

## まとめ

大きいのを買ってこわがるより、小さいのを毎日使うほうが、早く育ちました。` },
  { id: 'mizukiri', title: '水切りかごを、いちばん小さい物に替えた', category: '洗いもの', published_at: '2026-11-28T00:00:00Z', image_url: `${P}/rack.t96.w1200.webp`, views: 310, content: `大きいかごを置いていたころ、洗った食器は、次の食事までそのままでした。かごが「しまわなくてよい棚」になっていたのです。

## 小さくしたら、しまうようになった

2 段から、幅 32cm の 1 段へ。一人分の茶碗、汁椀、皿、コップで、ちょうど埋まります。次に洗う前に、しまわないと置けません。

[商品カード：水切りかご（1 段・幅 32cm）](#card-mizukiri)

## 鍋を洗う日は、どうするか

かごの横に、ふきんを敷いて伏せます。週に 3 回くらいです。毎日大きい鍋を使う人には、小さすぎると思います。

## まとめ

片付けられないのは、性格ではなく、かごの大きさのせいでした。` },
  { id: 'asagohan', title: '朝ごはんを、5 分で出すための配置', category: '台所の配置', published_at: '2026-11-20T00:00:00Z', image_url: `${P}/breakfast.t96.w1200.webp`, views: 260, content: `朝は、冷蔵庫と流しと火の前を、行ったり来たりしていました。数えてみたら、目玉焼きとみそ汁だけで、14 往復。

## 立ったまま、手が届く所に

- 火の左に、油と塩としょうゆ
- 頭の上の棚に、いつもの鉢と皿
- 足もとの引き出しに、フライパン 1 つ

使う順に、左から右へならべただけです。

## やめたこと

見える所に、きれいな瓶をならべるのをやめました。毎朝動かす物は、1 つでも少ないほうが早く済みます。

## まとめ

14 往復が、4 往復になりました。道具を買い足す前に、置き場所を変えてみるのが先でした。` },
  { id: 'utsuwa-6', title: '一人の食器は、六つで足りた', category: 'うつわ', published_at: '2026-11-12T00:00:00Z', image_url: `${P}/bowls.t87.w1200.webp`, views: 390, content: `引っ越しのときに、食器を 30 枚から 6 つにしました。1 年たって、買い足したのは 1 枚だけです。

## 残した六つ

1. 茶碗
2. 汁椀
3. [粉引きの鉢](#ad-hachi015)（めんも、丼も、サラダも）
4. 平たい皿 20cm
5. 小さい皿 12cm
6. 湯のみ

## 迷ったら、「週に何回使ったか」で決める

思い出や値段で考えると、1 枚も減りません。前の週に使った回数を、付せんに書いて貼りました。0 回が 3 週続いたら、手放します。

## 人が来る日は

紙皿を使います。年に 2 回なら、それで十分でした。

## まとめ

少ないと不便かと思っていましたが、不便だったのは、多すぎて取り出せないほうでした。` },
];

export const daidokoro: SampleSite = {
  slug: 'daidokoro', industry: 'blog', label: 'ブログ・アフィリエイト', name: 'ひとりの台所', note: '実在の人のブログではありません', pages, settings, posts,
};
