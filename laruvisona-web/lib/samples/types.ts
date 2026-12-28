import type { Page, SiteSettings } from '@/types/laruHP';
import type { SampleBooking } from './booking';

export type SampleLang = 'en' | 'zh' | 'ko';
/** 見本のチャット：押した（書いた）ことに、決まった答えを返す。to はページの id（# の行き先） */
export type SampleTalk = { q: string; a: string; to?: string; toText?: string; /** 自分で書いた人の言葉に、これが入っていたら、この答え */ keys: string[] };

/** 見本の記事（お客さまのサイトの「お知らせ・ブログ」の記事と同じ形。本文は、記事を書く画面が保存する形）。views：多い順に「よく読まれている記事」に出す */
export type SamplePost = { id: string; title: string; category: string; published_at: string; image_url: string; content: string; views: number };

/** 業種別の見本のサイト（laruhp.com/demo/<slug>）。実在のお店ではない。中身は LARU HP の節だけで組む */
export type SampleSite = {
  /** URL の名前。ページの URL も含めて lib/samples/paths.ts にも書く（tests/samples.test.ts が照らし合わせる） */
  slug: string;
  /** 制作スタジオの業種（lib/laruhp-public の LARUHP_INDUSTRIES）。業種でないものは 'blog' */
  industry: string;
  label: string;
  /** お店の名前（作ったもの） */
  name: string;
  /** 札に出す断り（書かなければ「実在のお店ではありません」） */
  note?: string;
  pages: Page[];
  settings: SiteSettings;
  /** 訳（言葉 → 日本語の文 → 訳）。お客さまのサイトの「多言語翻訳」が作る対応表と同じ形 */
  words?: Partial<Record<SampleLang, Record<string, string>>>;
  posts?: SamplePost[];
  /** 予約の画面（/demo/<slug>/reserve）の中身。予約の節（mode: schedule）を置いた見本だけ */
  booking?: SampleBooking;
  chat?: { hello: string; talks: SampleTalk[] };
};
