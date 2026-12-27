import type { Page, SiteSettings } from '@/types/laruHP';

export type SampleLang = 'en' | 'zh' | 'ko';
/** 見本のチャット：押した（書いた）ことに、決まった答えを返す。to はページの id（# の行き先） */
export type SampleTalk = { q: string; a: string; to?: string; toText?: string; /** 自分で書いた人の言葉に、これが入っていたら、この答え */ keys: string[] };

/** 業種別の見本のサイト（laruhp.com/demo/<slug>）。実在のお店ではない。中身は LARU HP の節だけで組む */
export type SampleSite = {
  /** URL の名前。ページの URL も含めて lib/samples/paths.ts にも書く（tests/samples.test.ts が照らし合わせる） */
  slug: string;
  /** 制作スタジオの業種（lib/laruhp-public の LARUHP_INDUSTRIES） */
  industry: string;
  label: string;
  /** お店の名前（作ったもの） */
  name: string;
  pages: Page[];
  settings: SiteSettings;
  /** 訳（言葉 → 日本語の文 → 訳）。お客さまのサイトの「多言語翻訳」が作る対応表と同じ形 */
  words?: Partial<Record<SampleLang, Record<string, string>>>;
  chat?: { hello: string; talks: SampleTalk[] };
};
