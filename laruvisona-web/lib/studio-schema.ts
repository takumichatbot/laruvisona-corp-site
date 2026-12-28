// 制作画面（スタジオ）で、ブロックごとに「何を直せるか」を決める表。
//
// 編集画面・プレビュー・公開ページで見え方をそろえるため、描画は公開用の
// exportToHTML に一本化してある。こちらが持つのは「触れる項目」の定義だけ。
//
// 項目名は、はじめての人が読んで分かる言葉にする。
// 内部の呼び名（hero, cta, slug…）を画面に出さない。

import { HERO_LOOK_OPTIONS } from './hero-looks';
import { NEWS_LOOK_OPTIONS } from './news-looks';
import type { Block } from '@/types/laruHP';
import { contactItems, formVia, ITEM_TYPES, itemRow } from '@/lib/contact-items';
import { sortSections } from '@/lib/section-order';
import { AFTER_WORDS } from '@/lib/meetings';
import { VIA_HELP } from '@/lib/site-form';

export type FieldType =
  | 'text' | 'multiline' | 'color' | 'image' | 'select' | 'toggle' | 'number' | 'list'
  /** アフィリエイトの商品・比べる表から選ぶ（選べるものは、サイトの控えから。lib/affiliate/picks.ts） */
  | 'pick';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  /** 入力欄の下に出す短い説明。無ければ出さない */
  hint?: string;
  placeholder?: string;
  /** help：選び先の説明。old：前からある形（いま選んでいる節にだけ出す。新しくは選べない） */
  options?: Array<{ value: string; label: string; help?: string; old?: boolean }>;
  min?: number;
  max?: number;
  /** type: 'list' のとき、1件あたりの項目 */
  item?: FieldDef[];
  /** type: 'list' のとき、追加したときの初期値 */
  itemDefault?: Record<string, unknown>;
  /** 文字列の配列（画像の並びなど）を扱う */
  ofStrings?: boolean;
  /** type: 'pick' のとき：何から選ぶか・いくつも選べるか */
  from?: 'aff-items' | 'aff-tables';
  many?: boolean;
  /** 同じ節（繰り返しの中では、同じ 1 件）の、ほかの項目がその値のときだけ出す */
  showIf?: { key: string; in: string[] };
  /** 前からある項目：この名前の値が入っている節にだけ出す（新しい形に替わったもの） */
  old?: string;
}
/** 書いていないときの値：問い合わせの「届け方」はメール・「予約の受け方」は希望の日時・「よくある質問」はここに書く */
const UNSET: Record<string, string> = { via: 'mail', mode: 'simple', source: 'own' };
/** いま出す項目か（showIf）。data：同じ節の、いまの値 */
export const fieldShown = (f: FieldDef, data: Record<string, unknown> | null | undefined): boolean => (!f.old || !!data?.[f.old]) && (
  !f.showIf || f.showIf.in.includes(String(data?.[f.showIf.key] || UNSET[f.showIf.key] || '')));

/** いま選べるもの（old は、それを選んでいる節にだけ出す） */
export const optionsOf = (f: FieldDef, value: unknown) => (f.options ?? []).filter((o) => !o.old || o.value === String(value ?? ''));

export interface BlockDef {
  /** 画面に出す名前 */
  label: string;
  /** 何のための節かを一言で */
  purpose: string;
  fields: FieldDef[];
}

const ALIGN: FieldDef = {
  key: 'align', label: '文字の寄せ', type: 'select',
  options: [{ value: 'left', label: '左' }, { value: 'center', label: '中央' }, { value: 'right', label: '右' }],
};

/** 予約の節：公開したページで、案内文・選べる時間・ボタンの文字が出る受け方（「空いている時間から選んでもらう」では、ボタンだけが出る） */
const ASKS = { key: 'mode', in: ['simple', 'calendar'] };

export const BLOCK_DEFS: Record<string, BlockDef> = {
  hero: {
    label: '最初の画面', purpose: '来た人が最初に見る場所。何の店かと、次にしてほしいことを置く',
    fields: [
      { key: 'heading', label: 'いちばん大きく出すことば', type: 'multiline', hint: '改行した位置で折り返します' },
      { key: 'subheading', label: '店名・ひとこと', type: 'text' },
      // ブログの見た目を選んだサイトにだけ出す（お店のサイトの、最初の画面の組み方は「見せ方」で選ぶ）
      { key: 'look', label: '題の見せ方', type: 'select', old: 'look', options: [...HERO_LOOK_OPTIONS], hint: '記事が主役のサイト向きの形では、写真に文字を重ねません' },
      { key: 'ctaText', label: 'ボタンの文字', type: 'text', placeholder: 'ご予約フォームへ' },
      { key: 'ctaLink', label: 'ボタンの行き先', type: 'text', placeholder: '#booking' },
      { key: 'bgImage', label: '写真', type: 'image' },
      { key: 'bgImageAlt', label: '写真の説明', type: 'text', hint: '目の見えない方の読み上げと、写真が出ないときに使います' },
      {
        key: 'bgImagePosition', label: '写真の見せ場（パソコン）', type: 'select',
        hint: '切り取られたときに、どこを残すか',
        options: [
          { value: '', label: '中央' }, { value: '50% 20%', label: '上より' },
          { value: '50% 80%', label: '下より' }, { value: '20% 50%', label: '左より' },
          { value: '80% 50%', label: '右より' },
        ],
      },
      {
        key: 'bgImagePositionSp', label: '写真の見せ場（スマホ）', type: 'select',
        hint: 'スマホは縦に長く切られるので、別に決められます',
        options: [
          { value: '', label: 'パソコンと同じ' }, { value: '50% 20%', label: '上より' },
          { value: '50% 80%', label: '下より' }, { value: '20% 50%', label: '左より' },
          { value: '80% 50%', label: '右より' },
        ],
      },
      { key: 'heroVideo', label: '動く背景（mp4）', type: 'text', hint: '写真が先に出て、動画はあとから重なります。音は出ません。端末が「動きを減らす」設定のときは読み込みません' },
      { key: 'heroVideoWebm', label: '動く背景（webm・任意）', type: 'text' },
      { key: 'bgColor', label: '地の色', type: 'color' },
      { key: 'textColor', label: '文字の色', type: 'color' },
    ],
  },
  heading: {
    label: '見出し', purpose: '話題の区切り',
    fields: [
      { key: 'text', label: '見出し', type: 'text' },
      { key: 'subtext', label: '補足', type: 'text' },
      ALIGN,
    ],
  },
  paragraph: {
    label: '文章', purpose: '考えていること、店の成り立ち',
    fields: [
      { key: 'text', label: '本文', type: 'multiline', hint: '空の行を入れると段落が変わります' },
      ALIGN,
    ],
  },
  image: {
    label: '写真', purpose: '1枚の写真',
    fields: [
      { key: 'src', label: '写真', type: 'image' },
      { key: 'alt', label: '写真の説明', type: 'text' },
      { key: 'height', label: '高さ（px）', type: 'number', min: 120, max: 900 },
    ],
  },
  gallery: {
    label: '写真をならべる', purpose: '仕上がり・商品・店内',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'images', label: '写真', type: 'list', ofStrings: true, itemDefault: {} },
      {
        key: 'columns', label: '横に並べる数', type: 'select',
        options: [{ value: '2', label: '2枚' }, { value: '3', label: '3枚' }],
      },
    ],
  },
  // スライド・写真つきカード・ご利用の流れ・会社概要の表（2026-12-23：ひと通りの部品をそろえる。オーナーの問い）
  slides: {
    label: 'スライド', purpose: '写真を 1 枚ずつ大きく見せて、横に切り替える',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      {
        key: 'items', label: '写真', type: 'list',
        itemDefault: { photo: '', alt: '', title: '', text: '', link: '' },
        item: [
          { key: 'photo', label: '写真', type: 'image' },
          { key: 'alt', label: '写真の説明', type: 'text', hint: '目の見えない方の読み上げと、写真が出ないときに使います' },
          { key: 'title', label: '写真に重ねる見出し', type: 'text' },
          { key: 'text', label: '写真に重ねるひとこと', type: 'text' },
          { key: 'link', label: '押したときの行き先', type: 'text', placeholder: '#booking' },
        ],
      },
      { key: 'ratio', label: '写真の形', type: 'select', options: [{ value: '16/9', label: 'よこ長（ワイド）' }, { value: '4/3', label: 'よこ長（ふつう）' }, { value: '1/1', label: '正方形' }] },
      { key: 'wide', label: '画面の幅いっぱいに出す', type: 'toggle', hint: 'ページのいちばん上に置くと、最初の画面の写真を切り替えるような見せ方になります' },
      {
        key: 'autoplay', label: '自動で切り替える', type: 'select',
        options: [{ value: '5', label: '5 秒ごと' }, { value: '8', label: 'ゆっくり（8 秒ごと）' }, { value: '0', label: '自動では切り替えない' }],
        hint: '見ている人は、止める・進めるを自分で選べます。端末が「動きを減らす」設定のときは、自動では動きません',
      },
    ],
  },
  'price-table': {
    label: 'メニューと料金', purpose: 'いくらで何をしてもらえるか',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '補足', type: 'text', placeholder: '表示は税込です' },
      {
        key: 'plans', label: 'メニュー', type: 'list',
        itemDefault: { name: '新しいメニュー', price: '0', period: '円', description: '', features: [], highlighted: false, buttonText: 'このメニューで予約する', buttonLink: '#booking' },
        item: [
          { key: 'name', label: '名前', type: 'text' },
          { key: 'price', label: '金額', type: 'text', placeholder: '6,600' },
          { key: 'period', label: '単位', type: 'text', placeholder: '円' },
          { key: 'description', label: '説明', type: 'text' },
          { key: 'highlighted', label: 'おすすめとして目立たせる', type: 'toggle' },
          { key: 'buttonText', label: 'ボタンの文字', type: 'text' },
        ],
      },
    ],
  },
  team: {
    label: '担当する人', purpose: '誰に見てもらえるかが分かると、予約の不安が減る',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      {
        key: 'items', label: '人', type: 'list',
        itemDefault: { name: '氏名', role: '担当', bio: '', photo: '' },
        item: [
          { key: 'photo', label: '写真', type: 'image' },
          { key: 'name', label: '名前', type: 'text' },
          { key: 'role', label: '肩書き', type: 'text' },
          { key: 'bio', label: '紹介', type: 'text' },
        ],
      },
    ],
  },
  faq: {
    label: 'よくある質問', purpose: '問い合わせの手前で答えておく',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      {
        key: 'source', label: '質問の出どころ', type: 'select',
        options: [
          { value: 'own', label: 'ここに書く', help: 'このページだけの質問と答えを、下に書きます。' },
          { value: 'laru', label: 'LARUbot の Q&A から出す', help: 'チャットと電話の AI が答えている質問のうち、「サイトに出す」にしたものを出します。LARUbot で直すと、ここも替わります。' },
        ],
      },
      {
        key: 'items', label: '質問と答え', type: 'list', showIf: { key: 'source', in: ['own'] },
        itemDefault: { q: '質問', a: '答え' },
        item: [
          { key: 'q', label: '質問', type: 'text' },
          { key: 'a', label: '答え', type: 'multiline' },
        ],
      },
    ],
  },
  hours: {
    label: '営業時間', purpose: 'いつ行けるか',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      {
        key: 'schedule', label: '曜日', type: 'list',
        itemDefault: { day: '月', hours: '10:00〜19:00', closed: false },
        item: [
          { key: 'day', label: '曜日', type: 'text' },
          { key: 'hours', label: '時間', type: 'text', placeholder: '10:00〜19:00' },
          { key: 'closed', label: '定休日', type: 'toggle' },
        ],
      },
      { key: 'note', label: '注意書き', type: 'multiline' },
    ],
  },
  'info-table': {
    label: '表（会社概要・メニュー）', purpose: '会社概要・お品書きなどを、2 列の表にまとめる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      {
        key: 'items', label: '項目', type: 'list',
        itemDefault: { label: '', value: '' },
        item: [
          { key: 'label', label: '項目の名前', type: 'text', placeholder: '所在地' },
          { key: 'value', label: '内容', type: 'multiline', hint: '空のままの項目は、公開したページに出ません。電話番号・メールアドレス・URL は、押せる形になります' },
        ],
      },
    ],
  },
  meeting: {
    label: '打ち合わせの予約', purpose: '商談・相談の日時を、空いている時間から選んでもらう（お店の予約は「予約」の節）',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '説明', type: 'text' },
      // 選べるものは、larubot の「日程調整」のリンク（lib/meetings.ts。編集の画面が入れる）
      { key: 'link', label: '出す日程調整', type: 'select', options: [], hint: '空いている時間・会い方・お知らせは、LARUbot の「日程調整」で決めたとおりに出ます' },
    ],
  },
  'aff-cards': {
    label: '商品カード（アフィリエイト）', purpose: 'すすめたい商品を、写真とひとこと付きのカードで出す',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '説明', type: 'text' },
      { key: 'all', label: '登録した商品を、全部ならべる', type: 'toggle', hint: '新しい順にならびます。あとから登録した商品も、公開し直さなくても出ます' },
      { key: 'items', label: '出す商品', type: 'pick', from: 'aff-items', many: true, showIf: { key: 'all', in: ['false', ''] }, hint: '上から順にならびます。リンクやひとことを直すと、公開し直さなくても替わります' },
    ],
  },
  'aff-table': {
    label: '比べる表（アフィリエイト）', purpose: '使った物を、同じ見方で比べる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '説明', type: 'text' },
      { key: 'table', label: '出す表', type: 'pick', from: 'aff-tables', hint: '表の中身を直すと、公開し直さなくても替わります' },
    ],
  },
  booking: {
    label: '予約', purpose: '来てほしい日時を受け取る',
    fields: [
      { key: 'mode', label: '予約の受け方', type: 'select', options: [
        { value: 'simple', label: '希望の日時を送ってもらう', help: 'お店が空きを確かめて、返事をします。設定をしなくても、すぐに使えます。' },
        { value: 'schedule', label: '空いている時間から選んでもらう', help: 'その場で予約が決まります。変更と取り消しも、お客さまが自分でできます。営業時間・担当者・メニューは「予約管理」で決めます。' },
        { value: 'calendar', label: '以前の固定枠カレンダー', old: true },
      ] },
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '案内文', type: 'multiline', showIf: ASKS },
      { key: 'serviceTypes', label: '選べるメニュー', type: 'list', ofStrings: true, showIf: ASKS },
      { key: 'timeSlots', label: '選べる時間', type: 'list', ofStrings: true, showIf: ASKS },
      { key: 'buttonText', label: '送信ボタンの文字', type: 'text', showIf: ASKS },
      // 前からある形。いま使っている節にだけ出す（新しくは「サイト全体」の「スマホの下に出すボタン」で。lib/quick-bar.ts）
      { key: 'stickyCta', label: 'スマホの画面下に予約ボタンを出す', type: 'toggle', showIf: ASKS, old: 'stickyCta' },
      { key: 'stickyCtaText', label: 'そのボタンの文字', type: 'text', showIf: ASKS, old: 'stickyCta' },
      { key: 'bgColor', label: '地の色', type: 'color' },
      { key: 'buttonColor', label: 'ボタンの色', type: 'color' },
    ],
  },
  services: {
    label: '商品・サービス', purpose: '提供する内容と料金を伝える',
    fields: [
      {key:'heading',label:'見出し',type:'text'}, {key:'subtext',label:'補足',type:'text'},
      {key:'columns',label:'横に並べる数',type:'select',options:[{value:'2',label:'2列'},{value:'3',label:'3列'}]},
      {key:'items',label:'商品・サービスの一覧',type:'list',itemDefault:{icon:'',title:'商品名を入力してください',description:'',price:''},item:[
        {key:'icon',label:'番号の代わりの文字（任意）',type:'text',placeholder:'空のときは 01・02 の番号'},{key:'title',label:'名前',type:'text'},
        {key:'description',label:'説明',type:'multiline'},{key:'price',label:'料金',type:'text'}
      ]}
    ]
  },
  cards: {
    label: '写真つきカード', purpose: 'メニュー・事例・商品を、写真と短い説明でならべる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '補足', type: 'text' },
      { key: 'columns', label: '横に並べる数', type: 'select', options: [{ value: '2', label: '2列' }, { value: '3', label: '3列' }, { value: '4', label: '4列' }] },
      {
        key: 'items', label: 'カード', type: 'list',
        itemDefault: { photo: '', title: '', text: '', linkText: '', link: '' },
        item: [
          { key: 'photo', label: '写真', type: 'image' },
          { key: 'title', label: '名前', type: 'text' },
          { key: 'text', label: '説明', type: 'multiline' },
          { key: 'linkText', label: 'リンクの文字', type: 'text', placeholder: 'くわしく見る' },
          { key: 'link', label: 'リンクの行き先', type: 'text', placeholder: '#contact', hint: '空のときは、リンクを出しません' },
        ],
      },
    ],
  },
  steps: {
    label: 'ご利用の流れ', purpose: '申し込みから終わりまでの順番を、番号を付けて見せる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '補足', type: 'text' },
      {
        key: 'items', label: '手順', type: 'list',
        itemDefault: { title: '', text: '' },
        item: [
          { key: 'title', label: 'すること', type: 'text', placeholder: 'お問い合わせ' },
          { key: 'text', label: '説明', type: 'multiline' },
        ],
      },
    ],
  },
  testimonials: {
    label:'お客様の声',purpose:'掲載許可を得た、実際のお客様の声を紹介する。見本はそのまま公開しない',
    fields:[{key:'heading',label:'見出し',type:'text'},
      {key:'items',label:'お客様の声',type:'list',itemDefault:{name:'',age:'',text:'',rating:0},item:[
        {key:'name',label:'お名前・イニシャル',type:'text'},{key:'age',label:'年代などの補足',type:'text'},
        {key:'text',label:'いただいた声',type:'multiline'},
        {key:'rating',label:'実際の評価',type:'select',options:[{value:'0',label:'星を出さない'},...['1','2','3','4','5'].map(value=>({value,label:value+'点'}))]}
      ]}
    ]
  },
  'three-col': {
    label:'3つの特徴',purpose:'大切な特徴を3つに分けて伝える',
    fields:[1,2,3].flatMap(n=>[
      {key:`col${n}Title`,label:`特徴${n}の見出し`,type:'text' as const},
      {key:`col${n}Text`,label:`特徴${n}の説明`,type:'multiline' as const}
    ])
  },
  contact: {
    label: 'お問い合わせ', purpose: '予約以外の相談を受け取る',
    fields: [
      // 届け方（larubot の「Web の返事 13」）。選ばないかぎり、いままでと同じ「メールで受け取る」
      { key: 'via', label: '届け方', type: 'select', options: [
        { value: 'mail', label: 'メールで受け取る（ふつうのフォーム）', help: VIA_HELP.mail },
        { value: 'larubot', label: 'LARUbot とつなぐ', help: VIA_HELP.larubot },
      ] },
      { key: 'hideCredit', label: 'フォームの下の「by LARU」を消す', type: 'toggle', hint: '有料プランの方が選べます', showIf: { key: 'via', in: ['larubot'] } },
      // 選ぶものは、LARUbot の日程調整のリンク（画面が入れる。lib/meetings.ts の afterChoices）
      { key: 'afterMeet', label: AFTER_WORDS.label, type: 'select', options: [], hint: AFTER_WORDS.hint, showIf: { key: 'via', in: ['larubot'] } },
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '案内文', type: 'multiline' },
      { key: 'items', label: '入れてもらう項目', type: 'list', showIf: { key: 'via', in: ['mail'] },
        hint: 'お名前・メールアドレス・電話番号は、返信や「電話をかける」に使えるように、その種類を選んでください。見出しの無い項目と、選ぶものの無い項目は出ません',
        item: [
          { key: 'label', label: '見出し', type: 'text', placeholder: '例：ご希望のメニュー' },
          { key: 'type', label: '種類', type: 'select', options: ITEM_TYPES.map((t) => ({ value: t.value, label: t.label })) },
          { key: 'required', label: '必ず入れてもらう（必須）', type: 'toggle', showIf: { key: 'type', in: ITEM_TYPES.map((t) => t.value).filter((v) => v !== 'notice') } },
          { key: 'choices', label: '選ぶもの（1 行に 1 つ）', type: 'multiline', placeholder: 'カット\nカラー\nパーマ', showIf: { key: 'type', in: ['select', 'radio', 'checkbox'] } },
          { key: 'placeholder', label: '欄の中の薄い文字（書き方の例）', type: 'text', showIf: { key: 'type', in: ['name', 'email', 'tel', 'text', 'textarea'] } },
          { key: 'url', label: '読んでもらうページ', type: 'text', placeholder: 'https://… または /privacy', showIf: { key: 'type', in: ['consent'] } },
        ],
        itemDefault: { label: '', type: 'text', required: false, choices: '', placeholder: '', url: '' } },
      { key: 'buttonText', label: '送信ボタンの文字', type: 'text' },
      { key: 'thankYouMessage', label: '送ったあとに出す文', type: 'multiline', placeholder: '送信が完了しました。2営業日以内にご連絡いたします。', showIf: { key: 'via', in: ['mail'] } },
      { key: 'bgColor', label: '地の色', type: 'color' },
      { key: 'buttonColor', label: 'ボタンの色', type: 'color' },
    ],
  },
  'two-col': {
    label: '2つ並べる', purpose: 'アクセスと連絡先など、対になる情報',
    fields: [
      { key: 'col1Title', label: '左の見出し', type: 'text' },
      { key: 'col1Text', label: '左の本文', type: 'multiline' },
      { key: 'col2Title', label: '右の見出し', type: 'text' },
      { key: 'col2Text', label: '右の本文', type: 'multiline' },
    ],
  },
  map: {
    label: '地図', purpose: '場所',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'embedUrl', label: '地図の埋め込みURL', type: 'text', hint: 'Googleマップの「共有」→「地図を埋め込む」で出るURL' },
      { key: 'height', label: '高さ（px）', type: 'number', min: 200, max: 700 },
    ],
  },
  cta: {
    label: 'ひと押し', purpose: '最後にもう一度、行き先を示す',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '補足', type: 'text' },
      { key: 'buttonText', label: 'ボタンの文字', type: 'text' },
      { key: 'buttonLink', label: 'ボタンの行き先', type: 'text' },
      { key: 'bgColor', label: '地の色', type: 'color' },
    ],
  },
  tabs: {
    label: '折りたたみ', purpose: '長い一覧を分けて見せる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      {
        key: 'items', label: '見出しと中身', type: 'list',
        itemDefault: { label: '見出し', body: '' },
        item: [
          { key: 'label', label: '見出し', type: 'text' },
          { key: 'body', label: '中身', type: 'multiline' },
        ],
      },
    ],
  },
  news: {
    label: 'お知らせ・記事の一覧', purpose: 'ブログで公開した記事を、新しい順にならべる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'limit', label: 'ならべる数', type: 'select', options: ['3', '5', '6', '9', '10', '12'].map((n) => ({ value: n, label: `${n}件` })).concat({ value: '0', label: 'すべて（20件まで）' }) },
      { key: 'look', label: 'ならべ方', type: 'select', options: [...NEWS_LOOK_OPTIONS], hint: '記事のページも、この形にそろいます' },
      { key: 'category', label: '出す分類', type: 'text', placeholder: '（空のままなら、全部の記事）', hint: 'ブログで付けた分類（カテゴリ）を書くと、その記事だけを出します。ページを分けるときに使います' },
    ],
  },
  'shop-grid': {
    label: 'ショップの商品', purpose: 'ショップに登録した商品をならべて、その場で買えるようにする',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '補足', type: 'multiline' },
      { key: 'bgColor', label: '地の色', type: 'color' },
    ],
  },
  newsletter: {
    label: 'メールの登録', purpose: 'お知らせのメールを受け取りたい人の、メールアドレスを集める',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'subtext', label: '案内文', type: 'multiline', hint: 'どんなメールが、どのくらい届くかを書くと、登録しやすくなります' },
      { key: 'placeholder', label: '入力欄の中の薄い文字', type: 'text', placeholder: 'メールアドレス' },
      { key: 'buttonText', label: 'ボタンの文字', type: 'text' },
      { key: 'bgColor', label: '地の色', type: 'color' },
      { key: 'buttonColor', label: 'ボタンの色', type: 'color' },
    ],
  },
  'member-gate': {
    label: '会員限定', purpose: '登録してログインした人だけが読める文章を置く',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'teaser', label: 'ログインの前に見せる文', type: 'multiline' },
      { key: 'content', label: '会員だけが読める文章', type: 'multiline', hint: '公開したページの中には入りません。ログインした人にだけ届きます。行の頭に「# 」で見出し、「- 」で箇条書きになります' },
      { key: 'bgColor', label: '地の色', type: 'color' },
      { key: 'buttonColor', label: 'ボタンの色', type: 'color' },
    ],
  },
  video: {
    label: '動画', purpose: '店内や仕事の様子を、動画で見せる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'url', label: '動画の URL', type: 'text', placeholder: 'https://www.youtube.com/watch?v=…', hint: 'YouTube・Vimeo の動画の URL を貼り付けます（ショート動画も使えます）' },
      { key: 'aspectRatio', label: '形', type: 'select', options: [{ value: '16/9', label: 'よこ長（ふつうの動画）' }, { value: '9/16', label: 'たて長（ショート動画）' }, { value: '1/1', label: '正方形' }, { value: '4/3', label: 'よこ長（4:3）' }] },
    ],
  },
  'before-after': {
    label: 'ビフォーアフター', purpose: '施工・施術の前と後を、つまみを動かして見比べてもらう',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'beforeImage', label: '前の写真', type: 'image', hint: '前と後の両方の写真を入れると、公開したページに出ます。同じ向き・同じ大きさの写真が向いています' },
      { key: 'beforeLabel', label: '前の写真に付ける文字', type: 'text', placeholder: 'ビフォー' },
      { key: 'afterImage', label: '後の写真', type: 'image' },
      { key: 'afterLabel', label: '後の写真に付ける文字', type: 'text', placeholder: 'アフター' },
    ],
  },
  instagram: {
    label: 'Instagram', purpose: 'Instagram の最新の投稿を、自動でならべる',
    fields: [
      { key: 'heading', label: '見出し', type: 'text' },
      { key: 'username', label: 'ユーザー名', type: 'text', placeholder: 'yourshop', hint: '@ のあとの文字。フォローのボタンに使います' },
      { key: 'photos', label: '写真（自分で選ぶとき）', type: 'list', ofStrings: true, hint: '設定の「Instagram連携」が済んでいれば、空のままで最新の投稿が出ます。連携しないときは、ここに写真を入れてください' },
      { key: 'columns', label: '横に並べる数', type: 'select', options: [{ value: '3', label: '3枚' }, { value: '4', label: '4枚' }] },
    ],
  },
};

/** 文字だけの並びのうち、写真の URL の並び（写真を選ぶ欄にする） */
export const isPhotoList = (f: FieldDef): boolean => f.ofStrings === true && (f.key === 'images' || f.key === 'photos');

/** 中身を、ほかの画面で用意する節：編集の画面に出す案内（web：Web の画面、app：アプリの画面の名前） */
export const BLOCK_GUIDES: Record<string, { text: string; label: string; web: string; app: string }> = {
  news: { text: '記事は「ブログ」で書きます。公開した記事が、ここに新しい順にならびます。', label: 'ブログを開く', web: '/laruHP/blog', app: 'hp.blog' },
  'shop-grid': { text: '商品の名前・写真・値段・在庫は「ショップ」で決めます。', label: 'ショップを開く', web: '/laruHP/shop', app: 'hp.shop' },
  newsletter: { text: '登録した人の一覧と、メールの一斉送信は「メール」にあります。', label: 'メールを開く', web: '/laruHP/newsletter', app: 'hp.newsletter' },
  'member-gate': { text: '登録した会員の一覧は「会員管理」にあります。', label: '会員管理を開く', web: '/laruHP/members', app: 'hp.members' },
  'aff-cards': { text: 'ここに出す商品（広告のリンク・写真・ひとこと）は「アフィリエイト」で登録します。独自ドメインで公開すると、サイトに出ます。', label: 'アフィリエイトを開く', web: '/laruHP/affiliate', app: 'hp.aff' },
  'aff-table': { text: '比べる表は「アフィリエイト」で作ります。独自ドメインで公開すると、サイトに出ます。', label: 'アフィリエイトを開く', web: '/laruHP/affiliate', app: 'hp.aff' },
  instagram: { text: '最新の投稿を自動で出すには、設定の「Instagram連携」をしてください。', label: 'Instagram連携を開く', web: '/laruHP/settings#instagram', app: 'hp.settings.instagram' },
};

/** 編集の画面に出す、いまの値。問い合わせの「入れてもらう項目」は、まだ自分で決めていなければ、いま出ている項目を並べる（直したときに、はじめて節に入る） */
export function fieldValue(block: Block, f: FieldDef): unknown {
  const data = (block.data ?? {}) as Record<string, unknown>;
  if (block.type === 'contact' && f.key === 'items' && !Array.isArray(data.items)) return contactItems(data).map(itemRow);
  if (block.type === 'contact' && f.key === 'via') return formVia(data);
  if (block.type === 'booking' && f.key === 'mode') return data.mode || UNSET.mode;
  if (block.type === 'faq' && f.key === 'source') return data.source || UNSET.source;
  return data[f.key];
}

/** 一覧に出す名前。定義が無いブロックでも、それらしい名前を返す */
export function blockLabel(block: Block): string {
  const def = BLOCK_DEFS[block.type];
  if (def) return def.label;
  return block.type;
}


/** 一覧に出す1行の要約。中身の最初の文字を使う */
export function blockSummary(block: Block): string {
  const d = block.data as Record<string, unknown>;
  for (const k of ['heading', 'text', 'col1Title', 'label', 'alt']) {
    const v = d[k];
    if (typeof v === 'string' && v.trim()) return v.replace(/\s+/g, ' ').slice(0, 24);
  }
  const items = d.items ?? d.plans ?? d.images ?? d.photos ?? d.schedule;
  if (Array.isArray(items)) return `${items.length}件`;
  return '';
}

/* ── ヒアリング ─────────────────────────────────────────────────────── */

export interface IntakeAnswers {
  /** 何の仕事か */
  industry: string;
  /** 店名・屋号 */
  name: string;
  /** 地域 */
  area: string;
  /** 誰に来てほしいか */
  audience: string;
  /** 来た人にしてほしいこと */
  goal: 'booking' | 'contact' | 'visit' | 'buy';
  /** ひとこと */
  description: string;
  /** 電話番号（載せたい人だけ。空なら電話の導線は作らない） */
  phone?: string;
}

export const GOALS: Array<{ value: IntakeAnswers['goal']; label: string; note: string }> = [
  { value: 'booking', label: '予約してほしい', note: '日時を選んで送れる欄を置きます' },
  { value: 'contact', label: '相談してほしい', note: '問い合わせの欄を目立つ場所に置きます' },
  { value: 'visit', label: '店に来てほしい', note: '地図・営業時間・道順を前に出します' },
  { value: 'buy', label: '買ってほしい', note: '商品と料金を前に出します' },
];

export const INDUSTRY_CHOICES: Array<{ value: string; label: string }> = [
  { value: 'beauty', label: '美容室・サロン' },
  { value: 'restaurant', label: '飲食店・カフェ' },
  { value: 'clinic', label: '整体・治療院' },
  { value: 'dental', label: '歯科' },
  { value: 'legal', label: '士業・相談業' },
  { value: 'construction', label: '工事・施工' },
  { value: 'education', label: '教室・スクール' },
  { value: 'fitness', label: 'ジム・スタジオ' },
  { value: 'retail', label: '物販・小売' },
  { value: 'photo', label: '写真・制作' },
  { value: 'pet', label: 'ペット' },
  { value: 'realestate', label: '不動産' },
  // 公開している業種ページ（lib/laruhp-public.ts の LARUHP_INDUSTRIES）と
  // ここが食い違うと、その業種の「この業種で試す」が黙って美容室になる。
  // 実際、hotel・wedding・accounting の3つが抜けていて、旅館や式場の人が
  // 押すと髪を切る店の下書きが出ていた。検査で一致を縛っている。
  { value: 'hotel', label: 'ホテル・旅館' },
  { value: 'wedding', label: 'ウェディング' },
  { value: 'accounting', label: '税理士・会計士' },
];

/** 目的に合わせて、節の並びを入れ替える */
export function orderForGoal(blocks: Block[], goal: IntakeAnswers['goal']): Block[] {
  const weight = (b: Block): number => {
    const base: Record<string, number> = {
      nav: 0, hero: 1, heading: 2, paragraph: 3, 'price-table': 5, services: 5,
      tabs: 6, team: 7, gallery: 8, testimonials: 9, faq: 10, hours: 11,
      booking: 12, 'two-col': 13, map: 14, contact: 15, cta: 16,
      'shop-grid': 5, 'before-after': 8, video: 8, news: 9.5, 'member-gate': 11.5, instagram: 14.5, newsletter: 15.5,
      cards: 5, steps: 6.5, slides: 8, 'info-table': 13.5, 'aff-cards': 5, 'aff-table': 6, meeting: 12,
    };
    let w = base[b.type] ?? 12;
    if (goal === 'booking' && b.type === 'booking') w = 4.5;
    if (goal === 'contact' && b.type === 'contact') w = 4.5;
    if (goal === 'visit' && (b.type === 'hours' || b.type === 'map')) w = 4.5;
    if (goal === 'buy' && (b.type === 'price-table' || b.type === 'services' || b.type === 'shop-grid')) w = 3.5;
    return w;
  };
  return sortSections(blocks, weight);
}

/** 節を足したときの初めの中身（Web の制作スタジオとアプリで同じ。2026-12-17 にスタジオの画面から移した）。
    色は、サイト全体の配色に合わせておく（colorRoles：lib/theme-roles.ts）。数値の色は、配色の設定が無い作品のときに使う */
export function defaultBlockData(type: string): Record<string, unknown> {
  const base: Record<string, Record<string, unknown>> = {
    hero: { heading: '', subheading: '', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111', colorRoles: { bgColor: 'bg', textColor: 'ink' } },
    heading: { text: '見出し', subtext: '', align: 'center' },
    paragraph: { text: '', align: 'left' },
    image: { src: '', alt: '', height: 320 },
    gallery: { heading: '写真', images: [], columns: '2' },
    'price-table': { heading: 'メニューと料金', subtext: '', plans: [] },
    team: { heading: '担当する人', items: [] },
    faq: { heading: 'よくある質問', items: [] },
    hours: { heading: '営業時間', schedule: [], note: '' },
    booking: { mode: 'simple', heading: 'ご予約', subtext: '', serviceTypes: [], timeSlots: ['10:00', '11:00', '13:00'], buttonText: 'この内容で予約を申し込む', buttonColor: '#2563eb', bgColor: '#f8fafc', stickyCta: true, stickyCtaText: 'ご予約へ', colorRoles: { buttonColor: 'accent', bgColor: 'surface' } },
    contact: { heading: 'お問い合わせ', subtext: '', fields: ['name', 'email', 'phone', 'message'], buttonText: '送信する', buttonColor: '#2563eb', bgColor: '#ffffff', colorRoles: { buttonColor: 'accent', bgColor: 'bg' } },
    'two-col': { col1Title: '', col1Text: '', col2Title: '', col2Text: '' },
    map: { heading: '地図', embedUrl: '', height: 320 },
    cta: { heading: '', subtext: '', buttonText: '', buttonLink: '#contact', bgColor: '#111827', colorRoles: { bgColor: 'surface', textColor: 'ink' } },
    tabs: { heading: '', items: [] },
    services: {heading:'商品・サービス',items:[]},
    testimonials: {heading:'お客様の声',items:[]},
    'three-col': {col1Title:'',col1Text:'',col2Title:'',col2Text:'',col3Title:'',col3Text:''},
    news: { heading: 'お知らせ', limit: '5', look: 'list', category: '' },
    'shop-grid': { heading: 'ショップ', subtext: '', bgColor: '#ffffff', colorRoles: { bgColor: 'bg' } },
    newsletter: { heading: 'お知らせのメール', subtext: '新しいメニューやお休みのお知らせを、メールでお届けします。', placeholder: 'メールアドレス', buttonText: '登録する', bgColor: '#f8fafc', buttonColor: '#2563eb', colorRoles: { buttonColor: 'accent', bgColor: 'surface' } },
    'member-gate': { heading: '会員限定', teaser: 'この続きは、会員の方だけが読めます。登録は無料です。', content: '', bgColor: '#f8fafc', buttonColor: '#2563eb', colorRoles: { buttonColor: 'accent', bgColor: 'surface' } },
    video: { heading: '', url: '', aspectRatio: '16/9' },
    'before-after': { heading: 'ビフォーアフター', beforeImage: '', beforeLabel: 'ビフォー', afterImage: '', afterLabel: 'アフター' },
    instagram: { heading: 'Instagram', username: '', photos: [], columns: '3' },
    slides: { heading: '', items: [], ratio: '16/9', wide: false, autoplay: '5' },
    cards: { heading: '', subtext: '', columns: '3', items: [] },
    steps: { heading: 'ご利用の流れ', subtext: '', items: [] },
    'aff-cards': { heading: '使っている物', subtext: '', items: [] },
    'aff-table': { heading: '', subtext: '', table: '' },
    meeting: { heading: '打ち合わせのご予約', subtext: 'ご都合のよい日時を選ぶだけで、予約できます。', link: '' },
    // 項目の名前だけ先に置く（内容を入れた項目だけが、公開したページに出る）
    'info-table': { heading: '会社概要', items: ['会社名', '所在地', '電話番号', '代表者', '設立', '事業内容'].map((label) => ({ label, value: '' })) },
  };
  return base[type] ?? {};
}
