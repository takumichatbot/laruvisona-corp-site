import type { Block } from '@/types/laruHP';
import { sortSections } from '@/lib/section-order';
import { INFO_TITLE, KIND_ORDER, MORE_INDUSTRIES } from '@/lib/industry-more';

/**
 * 最初の下書きに置く「書き方の見本」。
 *
 * 「入力してください」だけが並ぶと、開いた瞬間に記入用紙に見える。
 * かといって、実績・料金・お客様の声を本人のものとして書くことはしない。
 * だから文は必ず【例】で始め、何をどう書けばよいかが読めば分かる形にする。
 * 【例】は公開前の確認で「例文のまま」として止まる（lib/placeholder-text.ts）。
 * {area} は、入力された地域に置き換える（無ければ「〇〇市」）。
 */
export interface StarterGuide {
  /** 「サービス」の各項目。キーはひな形の項目名 */
  services?: Record<string, string>;
  /** 「メニューと料金」の各項目の説明。キーはひな形のメニュー名 */
  plans?: Record<string, string>;
  /** 見出しの下の3つの枠。[見出し, 本文] */
  features?: Array<[string, string]>;
  /** 相談からの流れ。flow と同じ数 */
  flowText?: string[];
  /** 紹介文（ひとことが空のとき） */
  intro?: string;
  /** 2つ並べる枠。[見出し, 本文] ×2（ひな形の案内を業種に合わせて置き換える） */
  twoCol?: Array<[string, string]>;
  /** 紹介文の節が無い業種に、見出しと紹介文を足す。[見出し, 本文] */
  about?: [string, string];
}

export const INDUSTRY_BLUEPRINTS: Record<
  string,
  {
    label: string;
    reason: string;
    gallery: string;
    services: string;
    flow: string[];
    order: string[];
    guide?: StarterGuide;
  }
> = {
  beauty: {
    label: 'スタイルから、予約の相談へ',
    reason: '仕上がりを知り、メニューを選び、予約を相談する順番です。',
    gallery: 'スタイル・店内',
    services: '施術メニュー',
    flow: ['ご相談', 'メニューのご案内', 'ご来店'],
    order: [
      'hero',
      'gallery',
      'price-table',
      'services',
      'paragraph',
      'tabs',
      'team',
      'faq',
      'hours',
      'map',
      'booking',
      'contact',
      'cta',
    ],
    guide: {
      plans: {
        'カット': '【例】シャンプー・ブローが込みかどうかと、所要時間の目安を書きます。',
        'カラー': '【例】根元のリタッチ・全体カラーなど、選べる内容を書きます。',
        'パーマ': '【例】扱っているパーマの種類と、どんな仕上がりの方に向くかを書きます。',
      },
      flowText: [
        '【例】ご希望の日時とメニューを、フォームかお電話でお知らせください。',
        '【例】髪の状態とご希望を伺い、合うメニューと料金をご案内します。',
        '【例】当日の流れや、駐車場の有無・道順を書きます。',
      ],
      intro: '【例】お店を始めたきっかけと、どんな方に来てほしいかを短く書きます。',
    },
  },
  restaurant: {
    label: 'メニューから、来店へ',
    reason: '食事や空間を知り、営業時間と場所を確かめて来店する順番です。',
    gallery: '料理とお店の様子',
    services: 'お食事・お飲み物',
    flow: ['メニューを知る', '営業日を確認', 'ご来店'],
    order: [
      'hero',
      'services',
      'price-table',
      'gallery',
      'paragraph',
      'hours',
      'map',
      'two-col',
      'faq',
      'booking',
      'contact',
      'cta',
    ],
    guide: {
      services: {
        'ランチコース': '【例】季節の食材を使った○○料理など、昼にお出ししている料理を書きます',
        'ディナーコース': '【例】夜のコースやおすすめの一品など、夜にお出ししている料理を書きます',
        'カフェタイム': '【例】飲み物や甘いものなど、ゆっくり過ごせるメニューを書きます',
      },
      intro: '【例】食材・調理法・店内づくりなど、お店の特徴を書きます',
    },
  },
  construction: {
    label: '仕事を知って、相談へ',
    reason: '施工写真と仕事の進め方を見て、安心して相談するための構成です。',
    gallery: '施工写真',
    services: '住まいのご相談',
    flow: ['お問い合わせ', 'ご要望を伺う', '進め方をご案内'],
    order: [
      'hero',
      'gallery',
      'paragraph',
      'services',
      'three-col',
      'tabs',
      'faq',
      'contact',
      'hours',
      'map',
      'cta',
    ],
    guide: {
      services: {
        '新築工事': '【例】注文住宅など、新築でお受けしている内容を書きます。',
        'リフォーム': '【例】地域密着で、小さな修理からリフォームまで対応しています。',
        '外構・庭工事': '【例】駐車場・フェンス・植栽など、家まわりで対応している工事を書きます。',
      },
      features: [
        ['対応地域', '【例】{area}を中心に対応しています（対応している市区町村を書きます）'],
        ['許可・保険', '【例】取得している建設業許可や、加入している保険があれば書きます'],
        ['工期・費用の目安', '【例】工事内容によって異なります。目安を載せられる場合はここに書きます'],
      ],
      flowText: [
        '【例】お電話かフォームで、工事の内容とご希望の時期をお知らせください。',
        '【例】現地を拝見し、ご予算やお住まいでの困りごとを伺います。',
        '【例】お見積りと工期をご説明し、ご納得いただいてからご契約です。',
      ],
      intro: '【例】どんな工事を、どの地域で、どんな考えでお受けしているかを短く書きます。',
    },
  },
  retail: {
    label: '商品から、お店への接点へ',
    reason: '商品の魅力と取り扱い内容、場所・購入の案内をまとめます。',
    gallery: '商品ギャラリー',
    services: '取り扱い商品',
    flow: ['商品を知る', '取り扱いを確認', 'お店へ相談'],
    order: [
      'hero',
      'services',
      'gallery',
      'paragraph',
      'tabs',
      'two-col',
      'hours',
      'map',
      'faq',
      'contact',
      'cta',
    ],
    // 通販の決済・送料は機能として持っていないので、見本に出さない（店頭での案内にそろえる）
    guide: {
      twoCol: [
        ['営業時間・定休日', '【例】営業時間・定休日を記載します'],
        ['在庫・商品のご相談', '【例】在庫や商品についての相談方法を案内します'],
      ],
      about: ['お店について', '【例】品ぞろえ・素材・選び方など、お店の特徴を書きます'],
    },
  },
  clinic: {
    label: '施術を知って、相談へ',
    reason:
      '対応内容と相談の流れを知ってから予約へ進みます。効果を断定する例文は入れません。',
    gallery: '院内の様子',
    services: '対応内容',
    flow: ['ご相談', 'お困りごとを伺う', 'ご案内'],
    order: [
      'hero',
      'paragraph',
      'three-col',
      'services',
      'tabs',
      'gallery',
      'faq',
      'hours',
      'map',
      'booking',
      'contact',
      'cta',
    ],
    guide: {
      services: {
        '全身矯正': '【例】どんな施術か、所要時間の目安とあわせて書きます。',
        '肩こり・腰痛集中': '【例】気になる部位を中心にした施術があれば、その内容を書きます。',
        '初回体験': '【例】初めての方の流れ（お話を伺う時間など）を書きます。',
      },
      // 効果を約束する言い方にしない。「こういう方に」までにとどめる。
      features: [
        ['【例】肩・首のこり', '【例】デスクワークで同じ姿勢が続く方に。'],
        ['【例】腰の重さ', '【例】立ち仕事や家事で、腰に負担がかかる方に。'],
        ['【例】姿勢のくせ', '【例】ご自身の体の使い方を見直したい方に。'],
      ],
      flowText: [
        '【例】ご希望の日時を、フォームかお電話でお知らせください。',
        '【例】いつから、どんなときに気になるかを伺います。',
        '【例】施術の内容と料金をご説明してから始めます。',
      ],
      intro: '【例】院を開いた理由と、どんな方に来てほしいかを短く書きます。',
    },
  },
};
/* 2026-12-30 に足した業種（lib/industry-more.ts）も、同じ決まりで組み立てる */
for (const [id, m] of Object.entries(MORE_INDUSTRIES))
  INDUSTRY_BLUEPRINTS[id] = {
    label: 'できることから、相談へ',
    reason: '何をしているかを知り、進め方と費用の考え方を確かめて、相談する順番です。',
    gallery: m.gallery,
    services: m.services.title,
    flow: m.flow?.items.map(([title]) => title) ?? [],
    order: [...KIND_ORDER[m.kind]],
    guide: {
      services: Object.fromEntries(m.services.items),
      features: m.features.items.map(([title, text]) => [title, text]),
      intro: m.intro,
    },
  };
/** 会社概要・団体概要の表のはじめの行（空の行は公開したページに出ない。例文は、公開の前の確認で止まる） */
function infoRows(kind: string, ctx: { area?: string; name?: string }): Array<{ label: string; value: string }> {
  const name = (ctx.name || '').trim(), area = (ctx.area || '').trim(), group = kind === 'group';
  return [
    { label: group ? '団体名' : '会社名', value: name || (group ? '【例】団体の正式な名前を書きます' : '【例】会社の正式な名前を書きます') },
    { label: group ? '活動の場所' : '所在地', value: area ? `${area}\n【例】番地や建物の名前まで書きます` : '【例】都道府県から、番地や建物の名前まで書きます' },
    { label: group ? '代表' : '代表者', value: '【例】代表の方のお名前を書きます' },
    { label: group ? 'はじまり' : '設立', value: '【例】始めた年と月を書きます' },
    { label: group ? '活動の目的' : '事業内容', value: group ? '【例】何のための集まりかを書きます' : '【例】主な事業を書きます' },
  ];
}
/** 新規作成だけ。既存サイトの並びは自動で変更しない。 */
export function composeIndustry(blocks: Block[], industry: string, ctx: { area?: string; name?: string } = {}): Block[] {
  const spec = INDUSTRY_BLUEPRINTS[industry];
  if (!spec) return blocks;
  const next = blocks.map((b) => ({ ...b, data: { ...b.data } }));
  if (!next.some((b) => b.type === 'gallery'))
    next.push({
      id: 'start-gallery',
      type: 'gallery',
      data: {
        heading: spec.gallery,
        images: [],
        columns: '2',
        photoRatio: '4:3',
      },
    });
  for (const b of next) {
    if (b.type === 'gallery') b.data.heading = spec.gallery;
    if (b.type === 'services' && b.data.heading !== '商品について')
      b.data.heading = spec.services;
  }
  const guide = spec.guide;
  if (guide) {
    const area = (ctx.area || '').trim() || '○○市・△△市';
    const fill = (t: string) => t.replace(/\{area\}/g, area);
    // 置き換えるのは、ひな形のまま（入力待ちの文）の箇所だけ。書かれた文には触れない。
    // 入力待ち、または汎用の【例】のままの箇所だけを、業種の見本で置き換える
    const waiting = (v: unknown) => typeof v === 'string' && (v === '' || /入力してください/.test(v) || /^【例】/.test(v));
    for (const b of next) {
      if (b.type === 'services' && guide.services)
        b.data.items = (b.data.items as Record<string, unknown>[] | undefined)?.map((item) => {
          const key = String(item.title ?? '').replace(/^【例】/, '');
          return guide.services![key] && waiting(item.description) ? { ...item, description: guide.services![key] } : item;
        });
      if (b.type === 'price-table' && guide.plans)
        b.data.plans = (b.data.plans as Record<string, unknown>[] | undefined)?.map((plan) => {
          const key = String(plan.name ?? '').replace(/^【例】/, '');
          return guide.plans![key] && waiting(plan.description) ? { ...plan, description: guide.plans![key] } : plan;
        });
      if (b.type === 'three-col' && guide.features && waiting(b.data.col1Text))
        guide.features.forEach(([title, text], i) => {
          b.data[`col${i + 1}Title`] = fill(title);
          b.data[`col${i + 1}Text`] = fill(text);
        });
      if (b.type === 'paragraph' && guide.intro && waiting(b.data.text)) b.data.text = guide.intro;
      if (b.type === 'two-col' && guide.twoCol && !b.data.anchorId && waiting(b.data.col1Text) && waiting(b.data.col2Text))
        guide.twoCol.forEach(([title, text], i) => {
          b.data[`col${i + 1}Title`] = title;
          b.data[`col${i + 1}Text`] = text;
        });
    }
    if (guide.about && !next.some((b) => b.type === 'paragraph'))
      next.push(
        { id: 'start-about-heading', type: 'heading', data: { text: guide.about[0], subtext: '', align: 'center' } },
        { id: 'start-about', type: 'paragraph', data: { text: guide.about[1], align: 'center' } },
      );
  }
  if (
    ['construction', 'clinic', 'beauty'].includes(industry) &&
    !next.some((b) => b.type === 'tabs')
  )
    next.push({
      id: 'start-flow',
      type: 'tabs',
      data: {
        heading: 'ご相談からの流れ',
        items: spec.flow.map((title, i) => ({
          label: `${i + 1}. ${title}`,
          body: spec.guide?.flowText?.[i] || '実際の流れを入力してください',
        })),
      },
    });
  const more = MORE_INDUSTRIES[industry];
  if (more?.flow && !next.some((b) => b.type === 'steps'))
    next.push({ id: 'start-flow', type: 'steps', data: { heading: more.flow.title, subtext: '', items: more.flow.items.map(([title, text]) => ({ title, text })) } });
  const info = more ? INFO_TITLE[more.kind] : undefined;
  if (more && info && !next.some((b) => b.type === 'info-table'))
    next.push({ id: 'start-info', type: 'info-table', data: { heading: info, items: infoRows(more.kind, ctx) } });
  // 見出しは、すぐ下の中身と同じ位置へ動かす（lib/section-order.ts）。
  return sortSections(next, (b) => {
    const i = spec.order.indexOf(b.type);
    return i < 0 ? 5 : i;
  });
}
