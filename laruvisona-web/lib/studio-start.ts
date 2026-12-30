import { applyTemplateData, getTemplateForIndustry } from "@/lib/templates";
import { DESIGN_PRESETS } from "@/lib/site-design";
import { orderForGoal, type IntakeAnswers } from "@/lib/studio-schema";
import type { Block, Page, SEOSettings } from "@/types/laruHP";
import { composeIndustry } from '@/lib/studio-blueprints';
import { firstSettings } from '@/lib/quick-bar';
import { starterTemplate } from '@/lib/starter-template';
import type { ColorRole, RoleKey } from '@/lib/theme-roles';
import { MORE_INDUSTRIES } from '@/lib/industry-more';

/*
 * 見本写真は「こんな写真を入れる場所」と分かれば十分。
 * 業種に合う自前の写真が無い業種は、自前で作った中立の見本画像（public/studio/placeholders/）を使う。
 * 別業種の写真（工務店に海辺の別荘、写真館に工業用セラミック等）は、実績と誤解されるので使わない。
 */
export const STARTER_EXAMPLES: Record<
  string,
  {
    name: string;
    area: string;
    audience: string;
    description: string;
    photo: string;
    goal: IntakeAnswers["goal"];
  }
> = {
  beauty: {
    name: "結い庵",
    area: "東京都国立市",
    audience: "朝の髪のお手入れを楽にしたい方",
    description: "一人ひとりの髪と向き合う、予約制のヘアサロン。",
    photo: "/salon/hero-1200.jpg",
    goal: "booking",
  },
  restaurant: {
    name: "喫茶 余白",
    area: "神奈川県鎌倉市",
    audience: "ゆっくりひと息つきたい方",
    description: "季節の味と、ゆっくり流れる時間を。",
    photo: "/studio/references/cafe-v1.webp",
    goal: "visit",
  },
  clinic: {
    name: "のぞみ整体院",
    area: "千葉県船橋市",
    audience: "毎日の体の使い方を見直したい方",
    description: "一人ひとりのお悩みを伺い、体と向き合う整体院です。",
    photo: "/studio/references/clinic-v1.webp",
    goal: "booking",
  },
  construction: {
    name: "暮らし設計室",
    area: "東京都世田谷区",
    audience: "自分らしい住まいを考えている方",
    description: "暮らしの話からはじめる、住まいづくり。",
    photo: "/studio/placeholders/construction.webp",
    goal: "contact",
  },
  retail: {
    name: "日々のうつわ",
    area: "京都府京都市",
    audience: "日々の道具を大切に選びたい方",
    description: "いつもの食卓に、長く使いたい一品を。",
    photo: "/studio/references/tableware-v1.webp",
    goal: "buy",
  },

  dental: {
    name: "しろは歯科クリニック",
    area: "埼玉県さいたま市",
    audience: "痛くなる前に通いたい方",
    description: "説明をしてから始める、歯の治療とお手入れ。",
    photo: "/studio/placeholders/dental.webp",
    goal: "booking",
  },
  legal: {
    name: "みなも法務事務所",
    area: "東京都千代田区",
    audience: "はじめて専門家に相談する方",
    description: "むずかしい話を、わかる言葉で。",
    photo: "/studio/placeholders/office.webp",
    goal: "contact",
  },
  education: {
    name: "こはる学習室",
    area: "神奈川県横浜市",
    audience: "勉強のしかたから見直したい方",
    description: "解き方より先に、つまずいた場所を見つけます。",
    photo: "/studio/placeholders/education.webp",
    goal: "contact",
  },
  fitness: {
    name: "スタジオ しるべ",
    area: "大阪府大阪市",
    audience: "運動を続けられなかった方",
    description: "続けられる量から、はじめる。",
    photo: "/studio/placeholders/fitness.webp",
    goal: "booking",
  },
  photo: {
    name: "写真室 ひなた",
    area: "福岡県福岡市",
    audience: "かしこまらない写真を残したい方",
    description: "その日の空気ごと、写しておく。",
    photo: "/studio/placeholders/photo.webp",
    goal: "contact",
  },
  pet: {
    name: "トリミング もこ",
    area: "愛知県名古屋市",
    audience: "はじめて預ける飼い主の方",
    description: "その子のペースに合わせて、整えます。",
    photo: "/studio/placeholders/pet.webp",
    goal: "booking",
  },
  realestate: {
    name: "常盤台不動産",
    area: "東京都板橋区",
    audience: "この街で暮らしを探している方",
    description: "物件より先に、この街の話から。",
    photo: "/studio/placeholders/realestate.webp",
    goal: "contact",
  },
  hotel: {
    name: "旅宿 みなも",
    area: "長野県松本市",
    audience: "静かな時間を過ごしたい方",
    description: "何もしない一日を、ちゃんと過ごす宿。",
    photo: "/company/concepts/retreat.webp",
    goal: "booking",
  },
  wedding: {
    name: "リトルハウス",
    area: "神奈川県鎌倉市",
    audience: "小さな式を考えている方",
    description: "呼びたい人だけを呼ぶ、一日のかたち。",
    photo: "/studio/placeholders/wedding.webp",
    goal: "contact",
  },
  accounting: {
    name: "さくら会計事務所",
    area: "東京都足立区",
    audience: "はじめて顧問をつける事業者の方",
    description: "数字の話を、経営の言葉にして返します。",
    photo: "/studio/placeholders/office.webp",
    goal: "contact",
  },
  // 2026-12-30 に足した業種（lib/industry-more.ts。「そのほか」は、下の共通の例を使う）
  ...Object.fromEntries(Object.entries(MORE_INDUSTRIES).flatMap(([id, m]) => (m.example ? [[id, { ...m.example, photo: `/studio/placeholders/${id}.webp`, goal: m.goal }]] : []))),
};
export const exampleFor = (industry: string) =>
  STARTER_EXAMPLES[industry] || {
    name: "あなたの屋号",
    area: "活動している地域",
    audience: "サービスを届けたい方",
    description: "大切にしていることを、あなたの言葉で。",
    photo: "/studio/placeholders/general.webp",
    goal: "contact" as const,
  };
/** 電話番号を tel: リンクにする。番号の形でなければ空（電話の導線は作らない）。 */
export function phoneHref(value: string): string {
  const digits = value.replace(/[\s\-‐－ー()（）]/g, "").replace(/^＋/, "+");
  const half = digits.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  return /^\+?\d{10,13}$/.test(half) ? `tel:${half}` : "";
}
const EMPTY: SEOSettings = {
  title: "",
  description: "",
  keywords: "",
  ogTitle: "",
  ogDescription: "",
  ogImage: "",
};

/** はじめのサイトの、節ごとの色の役割（地の色・文字の色・ボタンの色を、サイト全体の配色のどれに合わせるか） */
const STARTER_ROLES: Partial<Record<Block["type"], Partial<Record<RoleKey, ColorRole>>>> = {
  hero: { bgColor: "bg", textColor: "ink" },
  booking: { bgColor: "surface", buttonColor: "accent" },
  contact: { bgColor: "bg", buttonColor: "accent" },
  cta: { bgColor: "surface", textColor: "ink" },
};

/** 選ぶ前の完成像と、選んだ後の編集内容は同じデータから作る。AIの生成処理ではない。 */
export function makeStarterSite(intake: IntakeAnswers, presetId: string) {
  const preset =
    DESIGN_PRESETS.find((p) => p.id === presetId) || DESIGN_PRESETS[0];
  const template = getTemplateForIndustry(intake.industry);
  let blocks: Block[] = template
    ? applyTemplateData(template, {
        name: intake.name || "店名を入力してください",
        address: intake.area,
        description: intake.description,
        catchphrase: "",
        phone: "",
        services: [],
        hours: [],
      })
    : [];
  blocks = starterTemplate(blocks, intake.description);
  if (!blocks.some((b) => b.type === "hero"))
    blocks.unshift({
      id: "start-hero",
      type: "hero",
      data: { heading: intake.name, subheading: intake.description },
    });
  const destinations: Record<
    IntakeAnswers["goal"],
    {
      type: Block["type"];
      text: string;
      link: string;
      data: Record<string, unknown>;
    }
  > = {
    booking: {
      type: "booking",
      text: "ご予約フォームへ",
      link: "#booking",
      data: {
        heading: "ご予約のご相談",
        subtext: "希望日時をお送りください。確認後にご連絡します。",
        // 時間とボタンの文字（前は無く、選ぶ欄が空・ボタンの文字が空のまま公開されていた。2026-12-22）
        mode: "simple",
        timeSlots: ["10:00", "11:00", "13:00", "14:00", "15:00", "16:00", "17:00"],
        buttonText: "希望日時を送る",
        bgColor: preset.design.bg,
        buttonColor: preset.design.accent,
      },
    },
    contact: {
      type: "contact",
      text: "相談する",
      link: "#contact",
      data: {
        heading: "お問い合わせ",
        subtext: "ご相談内容をお送りください。",
        fields: ["name", "email", "phone", "message"],
        buttonText: "送信する",
        bgColor: preset.design.bg,
        buttonColor: preset.design.accent,
      },
    },
    visit: {
      type: "two-col",
      text: "アクセスを見る",
      link: "#start-access",
      data: {
        col1Title: "アクセス",
        col1Text: intake.area
          ? `${intake.area}\n【例】○○駅から徒歩○分など、来店方法を書きます`
          : "【例】住所と、○○駅から徒歩○分など、来店方法を書きます",
        col2Title: "営業時間",
        col2Text: "【例】営業時間と定休日を書きます",
      },
    },
    buy: {
      type: "services",
      text: "商品を見る",
      link: "#start-products",
      data: {
        heading: "商品について",
        // 金額・在庫・通販の決済は作らない。何を載せる場所かだけを示す。
        items: [
          { title: "【例】主な商品", description: "【例】主な商品やサービスを紹介します", price: "" },
          { title: "【例】おすすめの品", description: "【例】季節のおすすめなど、いま紹介したい品を書きます", price: "" },
          { title: "【例】選び方のご案内", description: "【例】用途や贈り先に合わせた選び方を書きます", price: "" },
        ],
      },
    },
  };
  // 営業時間の節がもうある業種では、来店の案内の右側を「駐車場・目印」にする（営業時間が 2 か所に並ばないように）
  if (blocks.some((b) => b.type === "hours"))
    destinations.visit.data = { ...destinations.visit.data, col2Title: "駐車場・目印", col2Text: "【例】駐車場の有無や、目印になる建物を書きます" };
  const target = destinations[intake.goal];
  if (!blocks.some((b) => b.type === target.type))
    blocks.push({
      id: "start-destination",
      type: target.type,
      data: target.data,
    });
  blocks = blocks.map((b, i) => ({
    ...b,
    id: `start-${i}-${b.type}`,
    data: { ...b.data },
  }));
  // 予約・連絡欄は生成側が固定アンカーを持つ。それ以外はブロックのIDへ向ける。
  const destination = blocks.find((b) => b.type === target.type)!;
  const link = target.link;
  if (["visit", "buy"].includes(intake.goal))
    destination.data = {
      ...destination.data,
      ...target.data,
      anchorId: link.slice(1),
    };
  const photo = exampleFor(intake.industry).photo;
  blocks = blocks.map((b) =>
    b.type === "hero"
      ? {
          ...b,
          data: {
            ...b.data,
            heading: intake.name || "店名を入力してください",
            subheading: [intake.area, intake.description]
              .filter(Boolean)
              .join("｜"),
            ctaText: target.text,
            ctaLink: link,
            bgImage: photo,
            bgImageWidth: intake.industry === "beauty" ? 1200 : ["restaurant","clinic","retail"].includes(intake.industry) ? 1448 : 1440,
            bgImageHeight: intake.industry === "beauty" ? 896 : ["restaurant","clinic","retail"].includes(intake.industry) ? 1086 : 960,
            bgImageAlt:
              "サンプル写真。公開前にご自身の写真へ差し替えてください。",
            bgColor: preset.design.bg,
            textColor: preset.design.ink,
          },
        }
      : b,
  );
  if (intake.audience.trim())
    blocks.splice(1, 0, {
      id: "start-audience",
      type: "paragraph",
      data: {
        text: `${intake.audience.trim()}へ。\n${intake.description}`,
        align: "center",
      },
    });
  // 電話番号を入れた人にだけ、電話へつなぐ。番号は本人が入れたものだけを使う。
  const phone = (intake.phone || "").trim();
  const dial = phoneHref(phone);
  if (dial) {
    const call = {
      heading: "お電話でのご相談",
      subtext: "",
      buttonText: `電話する（${phone}）`,
      buttonLink: dial,
      // ボタンは差し色で塗られる。帯まで差し色にすると、ボタンが帯に溶けて文字だけに見えた。
      bgColor: preset.design.surface,
      textColor: preset.design.ink,
    };
    const cta = blocks.find((b) => b.type === "cta");
    if (cta) cta.data = { ...cta.data, ...call };
    else blocks.push({ id: "start-call", type: "cta", data: call });
    for (const b of blocks)
      if (b.type === "contact" || b.type === "booking")
        b.data = { ...b.data, subtext: `${String(b.data.subtext || "")}お電話（${phone}）でも承ります。` };
  }
  blocks = composeIndustry(orderForGoal(blocks, intake.goal), intake.industry, { area: intake.area, name: intake.name });
  // 節ごとの色も、選んだデザインに合わせる（2026-12-22）。ひな形に書いてある色のままだと、
  // 茶色の店のサイトに、桃色の地・紺のボタン・黒のボタンが混ざっていた。役割で持つので、あとで配色を替えても付いてくる（lib/theme-roles.ts）
  blocks = blocks.map((b) => {
    const roles = STARTER_ROLES[b.type];
    return roles ? { ...b, data: { ...b.data, ...Object.fromEntries(Object.entries(roles).map(([key, role]) => [key, preset.design[role]])), colorRoles: { ...roles } } } : b;
  });
  const seo = {
    ...EMPTY,
    title: [intake.name, intake.area].filter(Boolean).join(" | "),
    description: intake.description.slice(0, 110),
  };
  const pages: Page[] = [
    { id: "page-main", name: "トップページ", path: "/", blocks, seo },
  ];
  return {
    name: intake.name || "無題のサイト",
    pages,
    settings: {
      ...firstSettings(pages, phone),
      colorScheme: "professional-blue",
      style: "clean",
      designStyle: preset.designStyle,
      fontFamily: preset.fontFamily,
      accentColor: preset.design.accent,
      heroLayout: "split" as const,
      headerStyle: "solid" as const,
      animLevel: "subtle" as const,
      larubot: false,
      laruseo: false,
      notifyEmail: "",
      gaTrackingId: "",
      customCss: "",
      design: { ...preset.design },
      designPreset: preset.id,
    },
  };
}
