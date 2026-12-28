/*
  見本のサイトと同じ形で、自分のサイトを作りはじめる。2026-12-28
  残すもの：ページの分け方・節の並び・色と書体・写真（「見本の写真です」の印つき）。
  残さないもの：見本の事実。文は全部「【例】」にする（公開の準備で見つかる・AI でまとめて書ける・使わない所をまとめて外せる。lib/draft-fill.ts）。金額は、例としても残さない
  ひな形（lib/studio-start.ts の makeStarterSite）と同じ形のものを返す＝そのあとの画面は、どちらで始めても同じ
*/
import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import { firstSettings } from '@/lib/quick-bar';
import { SAMPLE_PHOTO_ALT_PREFIX } from '@/lib/studio-image';
import type { IntakeAnswers } from '@/lib/studio-schema';
import { kissa } from './kissa';
import { kurashi } from './kurashi';
import { ryokan } from './ryokan';
import { yuian } from './yuian';
import type { SampleSite } from './types';

/** 見本ごとの直し。その見本だけの言い方を、同じ業種のどのお店でも使える言い方にする */
type Start = {
  /** ページの名前と URL */
  pages?: Record<string, { name: string; path: string }>;
  /** 使わない節 */
  drop?: readonly string[];
  /** 文の言い換え（節の番号:元の文 → 入れる文）。書いたとおりに入る（{name} は、お店の名前に）。「【例】」を付けるかも、ここで決める */
  say?: Record<string, string>;
};
const START: Record<string, { sample: SampleSite; how: Start }> = {
  // 予約の欄は「ご予約」のページに 1 つ（はじめのページの分は外す。ボタンは、そのページへ行く）
  // 予約は「希望の日時を送ってもらう」で始まるので、見本の「その場で決まります」「空いている時間を見る」は、その受け方に合う言い方に替える
  yuian: { sample: yuian, how: { drop: ['t4'], say: {
    't1:空いている時間を見る': 'ご予約はこちら', 't2:切ってから、毎日がはじまる': '大切にしていること', 't5:お知らせと、髪の話': 'お知らせ', 'm1:時間を選ぶ': 'この内容で予約する', 's2:朝の、乾かし方': 'お手入れのしかた', 's3:空いている時間を見る': 'ご予約はこちら',
    'm3:十五分までなら、そのままお待ちします。それより遅れるときは、確認のメールから時間を変えてください。': '【例】十五分までなら、そのままお待ちします。それより遅れるときは、お電話ください。',
    'y2:予約から、当日まで': 'ご予約の流れ', 'y2:メニューと時間を選ぶ': '【例】希望の日時を送る', 'y2:その場で決まります。お店からの返事を待つことはありません。': '【例】来てほしい日の三日前までに、お送りください。',
    'y2:確認のメールが届く': '【例】お店からお返事します', 'y2:時間を変えるときも、取り消すときも、このメールから。十二時間前までできます。': '【例】空きを確かめて、次の日の昼までにご連絡します。それで、ご予約が決まります。',
    'y2:前の日に、もう一度お知らせ': '【例】当日', 'y2:うっかり忘れないように、メールをお送りします。': '【例】ご都合が変わったときは、早めにお知らせください。',
  } } },
  ryokan: { sample: ryokan, how: { say: { 'd1:山で採れたものを、山で食べる': 'お食事', 'r4:ないもの': 'ご用意のないもの'} } },
  kurashi: { sample: kurashi, how: {
    pages: { works: { name: 'お仕事の例', path: '/works' }, how: { name: 'ご依頼の流れ', path: '/flow' }, soudan: { name: 'ご相談', path: '/contact' } },
    say: { 't3:つくった家': 'お仕事の例', 't3:この家を見る': 'くわしく見る', 'w0:つくった家': 'お仕事の例', 'h1:家ができるまで': 'ご依頼の流れ', 'w1t:住む人': 'ご依頼の中身', 'w2t:住む人': 'ご依頼の中身', 'w3t:住む人': 'ご依頼の中身', 'w1t:建てた所': '場所', 'w2t:建てた所': '場所', 'w3t:建てた所': '場所', 'c3:お金のことで、よく聞かれること': 'よくある質問', 'a3:暮らし設計室': '{name}' },
  } },
  kissa: { sample: kissa, how: {
    pages: { mame: { name: 'お持ち帰り', path: '/takeout' }, sodan: { name: 'ご予約', path: '/yoyaku' } }, drop: ['b2'],
    say: { 't3:よく頼まれる、三つ': 'おすすめ', 't3:珈琲の種類と値段': 'メニューを見る', 't3:食べものの値段': 'メニューを見る', 't3:甘いものの値段': 'メニューを見る', 't5:店の話': 'お知らせ', 't6:席をとっておく': 'ご予約はこちら', 'm1:珈琲': '飲みもの', 'm2:食べもの': '食べもの', 'm3:甘いもの': '甘いもの', 'b1:家でいれる方に': 'お持ち帰り', 'b1:取り置きを頼む': 'お問い合わせ', 'o1b:座る所': 'お席' },
  } },
};
/** 見本の番号（画面で選ぶときの値。デザインの名前と、重ならないように頭を付ける） */
export const SAMPLE_PICK = 'sample:';
export type StartSample = { slug: string; name: string; pages: number; design: Record<string, unknown>; fontFamily: string };
/** その業種の見本。無ければ null */
export function sampleForIndustry(industry: string): StartSample | null {
  const s = Object.values(START).find((x) => x.sample.industry === industry)?.sample;
  return s ? { slug: s.slug, name: s.name, pages: s.pages.length, design: (s.settings as unknown as { design: Record<string, unknown> }).design, fontFamily: String(s.settings.fontFamily) } : null;
}

const YEN = /[¥￥]\s?[\d０-９][\d０-９,，]*|[\d０-９][\d０-９,，]*(?:\s?[〜~～]\s?[\d０-９][\d０-９,，]*)?\s?万?\s?円/g;
const flat = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).reduce((a, l) => (a ? `${a}${/[。、！？]$/.test(a) ? '' : '。'}${l}` : l), '');
const isPrice = (t: string) => t.trim() !== '' && t.replace(YEN, '').trim() === '';
/** 例にする：1 つの文にして、頭に印を付ける。金額は「○○円」に */
const mark = (t: string): string => { const one = flat(t).replace(YEN, '○○円'); return one ? `【例】${one}` : ''; };
const EMPTY: SEOSettings = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function makeFromSample(slug: string, intake: IntakeAnswers): { name: string; pages: Page[]; settings: SiteSettings } | null {
  const start = Object.hasOwn(START, slug) ? START[slug] : null;
  if (!start) return null;
  const { sample, how } = start, name = intake.name.trim() || '店名を入力してください';
  const lead = [intake.area, intake.description].filter(Boolean).join('｜'), phone = (intake.phone ?? '').trim();
  const block = (b: Block, i: number): Block | null => {
    if (how.drop?.includes(b.id)) return null;
    const d = structuredClone(b.data) as Row;
    /** 名前や見出し：言い換えがあればそれ、無ければそのまま */
    const keep = (v: unknown) => how.say?.[`${b.id}:${str(v)}`] ?? str(v);
    /** 中身の文：言い換えがあればそれ、無ければ例に */
    const say = (v: unknown) => how.say?.[`${b.id}:${str(v)}`]?.replace('{name}', name) ?? mark(str(v));
    const rows = (key: string, change: (r: Row) => Row) => { d[key] = (Array.isArray(d[key]) ? d[key] as Row[] : []).map((r) => change({ ...r })); };
    if ('heading' in d) d.heading = keep(d.heading);
    if ('subtext' in d) d.subtext = say(d.subtext);
    switch (b.type) {
      case 'hero':
        d.heading = name; d.subheading = lead || mark(str(b.data.subheading)); d.ctaText = keep(d.ctaText);
        if (d.bgImage) d.bgImageAlt = `${SAMPLE_PHOTO_ALT_PREFIX}公開前にご自身の写真へ差し替えてください。`;
        break;
      case 'heading': d.text = keep(d.text); break;
      case 'paragraph': d.text = say(d.text); break;
      case 'cards': rows('items', (r) => ({ ...r, title: say(r.title), text: say(r.text), ...(r.linkText ? { linkText: keep(r.linkText) } : {}) })); break;
      case 'slides': rows('items', (r) => ({ ...r, title: say(r.title), text: say(r.text) })); break;
      case 'steps': rows('items', (r) => ({ title: say(r.title), text: say(r.text) })); break;
      // お品書き（値段だけの表）は、品名も例に。そのほかの表は、名前（「お支払い」など）を残して、中身だけを例に
      case 'info-table': { const menu = (Array.isArray(d.items) ? d.items as Row[] : []).every((r) => isPrice(str(r.value))); rows('items', (r) => ({ label: menu ? say(r.label) : keep(r.label), value: menu ? '【例】○○円' : say(r.value) })); break; }
      case 'price-table': rows('plans', (r) => ({ ...r, name: say(r.name), price: '【例】○○円', period: '', description: '', features: [], buttonText: keep(r.buttonText) })); break;
      case 'faq': rows('items', (r) => ({ q: say(r.q), a: say(r.a) })); break;
      case 'tabs': rows('items', (r) => ({ ...r, label: keep(r.label), body: say(r.body) })); break;
      case 'two-col': for (const n of ['1', '2']) { d[`col${n}Title`] = keep(d[`col${n}Title`]); d[`col${n}Text`] = say(d[`col${n}Text`]); } break;
      case 'hours': d.schedule = ['平日', '土曜', '日曜・祝日'].map((day) => ({ day, hours: '', closed: false })); d.note = '【例】定休日や、最終受付の時間を書きます'; break;
      case 'cta': d.heading = say(b.data.heading); d.buttonText = keep(d.buttonText); break;
      // 見本の項目（部屋・豆の名前など）は持ち込まない。何を聞くかは、フォームの編集で足せる
      case 'contact': delete d.items; Object.assign(d, { heading: 'お問い合わせ', subtext: `ご用件をお送りください。${phone ? `お電話（${phone}）でも承ります。` : ''}`, fields: ['name', 'email', 'phone', 'message'], buttonText: '送信する', thankYouMessage: '' }); break;
      case 'news': break;
      // 人：見本の顔・名前・経歴は持ち込まない（1 人分の書き方だけ）
      case 'team': d.items = [{ photo: '', name: '【例】お名前', role: '【例】担当', bio: '【例】得意なことや、お休みの曜日を書きます' }]; break;
      // 予約：すぐ使える「希望日時を受け取る」形で始める（空いている時間から選ぶ形は、予約の設定をしてから。lib/studio-start.ts と同じ中身）
      case 'booking': Object.assign(d, { mode: 'simple', heading: 'ご予約', subtext: '希望日時をお送りください。確認後にご連絡します。', serviceTypes: [], timeSlots: ['10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00'], buttonText: '希望日時を送る' }); break;
      default: return null;   // 中身を確かめていない節は、持ち込まない
    }
    return { id: `${b.id}-${i}`, type: b.type, data: d };
  };
  const pages = sample.pages.map((p, n): Page => {
    const as = how.pages?.[p.id] ?? { name: p.name, path: p.path };
    return { id: p.id, name: as.name, path: as.path, blocks: p.blocks.flatMap((b, i) => block(b, i) ?? []), seo: { ...EMPTY, title: n ? `${as.name}｜${name}` : [name, intake.area].filter(Boolean).join(' | '), description: n ? '' : intake.description.slice(0, 110) } };
  });
  const s = structuredClone(sample.settings) as SiteSettings & { globalFooter?: Row };
  const foot = (s.globalFooter ?? {}) as Row;
  return { name: intake.name.trim() || '無題のサイト', pages, settings: { ...s, ...firstSettings(pages, phone), notifyEmail: '', globalFooter: { ...foot, logo: name, tagline: phone ? `お電話：${phone}` : '', links: pages.slice(1).map((p) => ({ label: p.name, href: `#${p.id}` })), copyright: `© ${name}` } } as unknown as SiteSettings };
}
