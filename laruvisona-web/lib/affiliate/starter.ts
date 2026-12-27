/*
  アフィリエイトのサイトの、はじめの形（トップ・使っている物・書いている人・お問い合わせ）。2026-12-28
  Web（/laruHP/affiliate）とアプリ（hp.aff）の「サイトを作る」で、同じものを使う。中身は、本人が入れた言葉だけで作る（経歴や実績を、こちらで書かない）
  ・記事を公開すると、トップに写真つきでならぶ。リンクを貼ると、「使っている物」に出る。どちらも、ページを直さなくてよい
  ・お問い合わせとサイトの案内（広告・個人情報のこと）は、広告の会社の審査で見られる所なので、はじめから入れておく
*/
import type { Block, Page, SEOSettings } from '@/types/laruHP';

export type BlogLook = { id: string; name: string; say: string; font: string; design: Record<string, unknown> };
const BASE = { bodyScale: 1.02, bodyLeading: 1.95, headingScale: 1, space: 'normal', photoRatio: '4:3' };
export const BLOG_LOOKS: readonly BlogLook[] = [
  { id: 'warm', name: 'あたたかい', say: '生成りの地に、明朝の見出し。暮らし・料理・道具に', font: 'mincho',
    design: { ...BASE, ink: '#2f2822', bg: '#fffdf8', accent: '#8a5a2b', onAccent: '#ffffff', surface: '#f8f2e7', line: '#e6dccb', bodyTracking: 0.02, headingTracking: 0.05, headingWeight: 600, radius: 12, buttonShape: 'soft', titleRule: 'none' } },
  { id: 'clear', name: 'すっきり', say: '白い地に、読みやすい文字。勉強・仕事・ガジェットに', font: 'noto',
    design: { ...BASE, ink: '#12222e', bg: '#ffffff', accent: '#0369a1', onAccent: '#ffffff', surface: '#f3f7fa', line: '#dde6ed', bodyTracking: 0.01, headingTracking: 0.01, headingWeight: 700, radius: 10, buttonShape: 'soft', titleRule: 'none' } },
  { id: 'soft', name: 'やわらかい', say: '丸い文字と、若草の色。子育て・手づくり・ペットに', font: 'rounded',
    design: { ...BASE, ink: '#26332a', bg: '#fffffb', accent: '#3d7350', onAccent: '#ffffff', surface: '#f1f6ee', line: '#dbe6d6', bodyTracking: 0.02, headingTracking: 0.02, headingWeight: 700, radius: 18, buttonShape: 'pill', titleRule: 'none' } },
];
export const lookById = (id: unknown): BlogLook => BLOG_LOOKS.find((x) => x.id === id) ?? BLOG_LOOKS[0];

const one = (v: unknown, max: number) => (typeof v === 'string' ? Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');
/** サイトの紹介の、はじめの案（登録のときに聞かれる文にもなる）。言えることだけを書く */
export const introOf = (theme: string, reader: string): string => {
  const t = one(theme, 80), r = one(reader, 80);
  return !t ? '' : `${t}のことを書いている、個人のサイトです。${r ? `${r}に向けて、自分で使った物の話を書きます。` : '自分で使った物の話を書きます。'}`;
};
const seo = (title: string, description: string): SEOSettings => ({ title, description, keywords: '', ogTitle: '', ogDescription: '', ogImage: '' });
const b = (id: string, type: Block['type'], data: Record<string, unknown>): Block => ({ id, type, data });

export type StarterIn = { name: string; theme: string; reader?: string; about?: string; look?: string; author?: { name?: string; text?: string } };
/** POST /api/sites に、そのまま渡せる形 */
export function starterSite(i: StarterIn): { name: string; industry: string; blocks_json: { v: 2; pages: Page[] }; seo_json: SEOSettings; settings_json: Record<string, unknown> } {
  const name = one(i.name, 60) || 'わたしのブログ', theme = one(i.theme, 80), about = one(i.about, 300) || introOf(theme, i.reader ?? ''), look = lookById(i.look), who = one(i.author?.name, 40), me = (i.author?.text ?? '').trim().slice(0, 300), d = look.design;
  const head = seo(theme ? `${name}｜${theme}` : name, about);
  const pages: Page[] = [
    { id: 'home', name: 'トップ', path: '/', seo: head, blocks: [
      b('top', 'hero', { heading: name, subheading: about, ctaText: '', ctaLink: '', bgImage: '', heroLayout: 'left', bgColor: d.surface, textColor: d.ink, colorRoles: { bgColor: 'surface', textColor: 'ink' } }),
      b('new', 'news', { heading: '新しい記事', limit: '9', look: 'cards' }),
    ] },
    { id: 'tools', name: '使っている物', path: '/tools', seo: seo(`使っている物｜${name}`, `${name}で紹介した物の一覧です。`), blocks: [
      b('tools-h', 'heading', { text: '使っている物', subtext: '記事で紹介した物を、まとめています。', align: 'center' }),
      b('tools-c', 'aff-cards', { heading: '', subtext: '', all: true, items: [] }),
    ] },
    { id: 'about', name: '書いている人', path: '/about', seo: seo(`書いている人｜${name}`, about), blocks: [
      b('about-h', 'heading', { text: '書いている人', subtext: who, align: 'center' }),
      b('about-p', 'paragraph', { text: me || about, align: 'left' }),
      b('about-h2', 'heading', { text: 'このサイトのこと', subtext: '', align: 'center' }),
      b('about-t', 'info-table', { heading: '', items: [
        { label: 'サイトの名前', value: name },
        ...(who ? [{ label: '書いている人', value: who }] : []),
        { label: '広告のこと', value: 'このサイトは、広告のリンクから商品が売れると、報酬を受け取ることがあります。広告のある記事には「PR」と書いています。' },
        { label: '個人情報のこと', value: 'お問い合わせでいただいたお名前と連絡先は、お返事のためだけに使います。法律で決められたときのほかは、だれにも渡しません。' },
        { label: '広告の会社のこと', value: '広告の会社が、リンクが押されたことを数えるために、Cookie を使うことがあります。Cookie は、お使いのブラウザの設定で止められます。' },
      ] }),
    ] },
    { id: 'contact', name: 'お問い合わせ', path: '/contact', seo: seo(`お問い合わせ｜${name}`, `${name}へのお問い合わせはこちらから。`), blocks: [
      b('contact-f', 'contact', { heading: 'お問い合わせ', subtext: '記事の感想や、まちがいのお知らせ、お仕事のご相談はこちらから。', fields: ['name', 'email', 'message'], buttonText: '送信する', thankYouMessage: 'ありがとうございます。読んでから、メールでお返事します。', bgColor: d.bg, buttonColor: d.accent, colorRoles: { bgColor: 'bg', buttonColor: 'accent' } }),
    ] },
  ];
  return { name, industry: 'other', blocks_json: { v: 2, pages }, seo_json: head, settings_json: { fontFamily: look.font, heroLayout: 'left', design: look.design } };
}
