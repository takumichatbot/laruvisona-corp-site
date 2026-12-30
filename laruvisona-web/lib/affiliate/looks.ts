/*
  ブログの見た目（着せ替え）。2026-12-28（オーナー「ブログサイトも、いろんなデザインとかバージョンつくれるといいよね」）
  1 つの見た目 ＝ 書体・字の大きさと形・トップの題の見せ方（lib/hero-looks.ts）・記事のならべ方（lib/news-looks.ts）・色ちがい。
  記事 1 本のページも、ならべ方にそろう（components/PostArticle.tsx）。
  ・着せ替えても、記事・商品・ページの文は変わらない（題と一覧の見せ方と、色・書体だけ）
  ・自分で選んだ色（配色に合わせていない欄）は、そのまま。ただし、トップの題の所は、見た目に合わせる
  ・実在の雑誌・新聞・サイトの見た目はまねない
*/
import type { HeroLook } from '../hero-looks';
import type { NewsLook } from '../news-looks';
import { normalizeDesign } from '../site-design';
import { colorRolesOf, ROLE_KEYS, type ColorRole } from '../theme-roles';
import type { Block, Page } from '@/types/laruHP';

export type Tone = { id: string; name: string; ink: string; bg: string; accent: string; onAccent: string; surface: string; line: string };
export type BlogLook = {
  id: string; name: string; /** どんな見た目か・何に向くか */ say: string; font: string;
  hero: HeroLook; /** 帯の文字を、まん中に */ center?: true; news: NewsLook; /** トップにならべる数（列がそろう数） */ count: number; /** 「よく読まれている記事」を、上に出す */ rank?: true;
  shape: Record<string, unknown>; tones: readonly [Tone, ...Tone[]];
};
const BASE = { bodyScale: 1.02, bodyLeading: 1.95, headingScale: 1, space: 'normal', photoRatio: '4:3', titleRule: 'none' };
const tone = (id: string, name: string, ink: string, bg: string, accent: string, onAccent: string, surface: string, line: string): Tone => ({ id, name, ink, bg, accent, onAccent, surface, line });
const W = '#ffffff';

export const BLOG_LOOKS: readonly BlogLook[] = [
  { id: 'warm', name: 'あたたかい', say: '生成りの地に、明朝の見出し。暮らし・料理・道具に', font: 'mincho', hero: 'band', center: true, news: 'cards', count: 9,
    shape: { bodyTracking: 0.02, headingTracking: 0.05, headingWeight: 600, radius: 12, buttonShape: 'soft' },
    tones: [tone('kinari', '生成り', '#2f2822', '#fffdf8', '#8a5a2b', W, '#f8f2e7', '#e6dccb'), tone('ai', '藍', '#1f2a3d', '#fdfdfb', '#2c4a7c', W, '#eef2f7', '#d8e0ea'), tone('matcha', '抹茶', '#29301f', '#fdfdf7', '#586a2c', W, '#f1f4e4', '#dee3cb')] },
  { id: 'magazine', name: '雑誌', say: '大きな題字と、1 本目を大きく。読み物・インタビュー・ファッションに', font: 'mincho', hero: 'mast', news: 'lead', count: 10,
    shape: { bodyTracking: 0.02, headingTracking: 0.04, headingWeight: 600, radius: 0, buttonShape: 'square' },
    tones: [tone('white', '白', '#191614', W, '#a62b2b', W, '#f6f4f2', '#dedad6'), tone('sand', '砂', '#2a211a', '#f3ede2', '#8a3a20', W, '#e9e0d0', '#d5c9b5'), tone('ink', '墨', '#f1ede6', '#1b1b1e', '#e6a57e', '#22130a', '#28282c', '#3f3f45')] },
  { id: 'photo', name: '写真', say: '写真を大きくならべる。旅・カメラ・お菓子・手づくりに', font: 'zen', hero: 'small', news: 'photo', count: 12,
    shape: { bodyTracking: 0.03, headingTracking: 0.04, headingWeight: 500, radius: 0, buttonShape: 'square' },
    tones: [tone('white', '白', '#1c1c1c', W, '#1c1c1c', W, '#f4f4f3', '#e4e4e2'), tone('gray', '灰', '#242628', '#ececea', '#33373a', W, '#e1e1de', '#cbcbc7'), tone('black', '黒', '#ececea', '#101112', '#e6e6e3', '#121212', '#1a1c1e', '#2f3235')] },
  { id: 'diary', name: '日記', say: '手書きのような文字と、大きな日付。毎日のこと・育児・勉強の記録に', font: 'klee', hero: 'small', news: 'diary', count: 10,
    shape: { bodyScale: 1.05, bodyLeading: 2.05, bodyTracking: 0.03, headingTracking: 0.04, headingWeight: 600, radius: 4, buttonShape: 'soft' },
    tones: [tone('blue', '青いインク', '#233145', '#f7fafd', '#2a5d98', W, '#eaf1f8', '#cfdce9'), tone('brown', '茶色のインク', '#3b2a1e', '#fcf6ec', '#8a5226', W, '#f4e9d7', '#e3d3ba'), tone('pencil', '鉛筆', '#2d2f31', '#f6f6f3', '#54585c', W, '#ebebe7', '#d6d6d1')] },
  { id: 'paper', name: '新聞', say: '段組みと線。文字で読ませる。考えごと・ニュース・本の感想に', font: 'mincho', hero: 'mast', news: 'paper', count: 10,
    shape: { bodyTracking: 0.01, headingTracking: 0.03, headingWeight: 800, radius: 0, buttonShape: 'square' },
    tones: [tone('sumi', '墨', '#1b1a18', '#f7f6f2', '#2b2925', W, '#eeece6', '#c9c6bc'), tone('ai', '藍', '#16233a', '#f7f8f9', '#1f3b6b', W, '#ebeef2', '#c5cdd8'), tone('red', '白と赤', '#121212', W, '#a11d1d', W, '#f3f3f3', '#d0d0d0')] },
  { id: 'rank', name: 'くらべる', say: 'よく読まれている記事を、番号つきで上に。買い物・道具・サービスの感想に', font: 'noto', hero: 'band', news: 'cards', count: 9, rank: true,
    shape: { bodyTracking: 0.01, headingTracking: 0.01, headingWeight: 800, radius: 12, buttonShape: 'soft' },
    tones: [tone('red', '朱', '#231a17', W, '#c2410c', W, '#fff4ec', '#f0dccd'), tone('blue', '青', '#14213a', W, '#1d4ed8', W, '#eef3ff', '#d6e0f7'), tone('green', '緑', '#14261c', W, '#157a3b', W, '#edf8f0', '#d2e8d9')] },
  { id: 'night', name: '夜', say: '暗い地に、写真を横いっぱいに。映画・音楽・ゲーム・お酒に', font: 'zen', hero: 'small', news: 'cover', count: 10,
    shape: { bodyTracking: 0.03, headingTracking: 0.05, headingWeight: 700, radius: 4, buttonShape: 'soft' },
    tones: [tone('gold', '金', '#ebe7dd', '#131416', '#d9ae5f', '#1a1408', '#1c1e21', '#34373c'), tone('sea', '深い海', '#e2eef0', '#0a2229', '#6fd0c6', '#06211f', '#11313a', '#2a4c56'), tone('violet', '紫', '#ece7f7', '#1c1433', '#c0a5f5', '#1b1230', '#281d47', '#443766')] },
  { id: 'pop', name: 'ポップ', say: '太い線と、あざやかな色。子ども・おやつ・イラスト・推し活に', font: 'rounded', hero: 'pop', news: 'pop', count: 9,
    shape: { bodyTracking: 0.02, headingTracking: 0.01, headingWeight: 900, radius: 18, buttonShape: 'pill' },
    tones: [tone('yellow', '黄色', '#1d1a2b', '#fffdf3', '#cf2766', W, '#ffe15a', '#e6dcae'), tone('sky', '水色', '#12233a', '#f7fdff', '#d13a1c', W, '#a5e6f7', '#c1e1eb'), tone('pink', '桃色', '#2b1730', '#fffafc', '#5b3fd1', W, '#ffc2dc', '#efcfde')] },
  { id: 'clear', name: 'すっきり', say: '白い地に、読みやすい文字。勉強・仕事・ガジェットに', font: 'noto', hero: 'band', news: 'cards', count: 9,
    shape: { bodyTracking: 0.01, headingTracking: 0.01, headingWeight: 700, radius: 10, buttonShape: 'soft' },
    tones: [tone('blue', '青', '#12222e', W, '#0369a1', W, '#f3f7fa', '#dde6ed'), tone('sumi', '墨', '#17191c', W, '#26292e', W, '#f4f4f5', '#e2e3e6'), tone('green', '緑', '#10261f', W, '#0f766e', W, '#effaf6', '#d5e8e1')] },
  { id: 'soft', name: 'やわらかい', say: '丸い文字と、若草の色。子育て・手づくり・ペットに', font: 'rounded', hero: 'arch', center: true, news: 'cards', count: 9,
    shape: { bodyTracking: 0.02, headingTracking: 0.02, headingWeight: 700, radius: 18, buttonShape: 'pill' },
    tones: [tone('green', '若草', '#26332a', '#fffffb', '#3d7350', W, '#f1f6ee', '#dbe6d6'), tone('sakura', '桜', '#3a2730', '#fffcfd', '#b23a68', W, '#fdf0f4', '#f1d9e2'), tone('sky', '空', '#22303c', '#fcfeff', '#256d9b', W, '#ebf5fb', '#d3e5f0')] },
];
export const lookById = (id: unknown): BlogLook => BLOG_LOOKS.find((x) => x.id === id) ?? BLOG_LOOKS[0];
export const toneOf = (look: BlogLook, id?: unknown): Tone => look.tones.find((x) => x.id === id) ?? look.tones[0];
/** settings_json.design に、そのまま入る形 */
export const designOf = (look: BlogLook, t: Tone = look.tones[0]): Record<string, unknown> => ({ ...BASE, ...look.shape, ink: t.ink, bg: t.bg, accent: t.accent, onAccent: t.onAccent, surface: t.surface, line: t.line });
/** いまの見た目（settings_json.blogLook に「magazine/red」の形で入れておく）。決めていないサイトは null */
export function lookNow(settings: unknown): { look: BlogLook; tone: Tone } | null {
  const v = (settings && typeof settings === 'object' ? (settings as { blogLook?: unknown }).blogLook : '') as unknown, [a, b] = typeof v === 'string' ? v.split('/') : [], look = BLOG_LOOKS.find((x) => x.id === a);
  return look ? { look, tone: toneOf(look, b) } : null;
}

const RANK_ID = 'blog-rank';
const COUNTS = new Set(['', '9', ...BLOG_LOOKS.map((x) => String(x.count))]);
/** トップの題の所に入れる色（題字・小さくは、地の色の上に。ほかは、うすい面の上に） */
const groundOf = (look: BlogLook): ColorRole => (look.hero === 'mast' || look.hero === 'small' ? 'bg' : 'surface');
export const rankBlock = (): Block => ({ id: RANK_ID, type: 'news', data: { heading: 'よく読まれている記事', limit: '5', look: 'rank', category: '' } });
export const newsData = (look: BlogLook): Record<string, unknown> => ({ limit: String(look.count), look: look.news });
/** 題の節に入れるもの。写真を入れている人の、いつもの形（写真を大きく・左右に分ける）は、帯の見た目では、そのまま残す */
export const heroData = (look: BlogLook, t: Tone, now: Record<string, unknown> = {}): Record<string, unknown> => {
  const g = groundOf(look), keep = !!now.bgImage && (look.hero === 'band' || look.hero === 'arch');
  return { look: keep ? 'plain' : look.hero, ...(keep ? {} : { heroLayout: look.center ? 'center' : 'left' }), bgColor: t[g as 'bg' | 'surface'], textColor: t.ink, colorRoles: { bgColor: g, textColor: 'ink' } };
};

export type Dressed = { pages: Page[]; settings: Record<string, unknown> };
/** 着せ替え。pages・settings は、もとの物を変えずに、新しい物を返す */
export function dressBlog(site: Dressed, look: BlogLook, t: Tone = look.tones[0]): Dressed {
  const old = normalizeDesign(site.settings.design), design = designOf(look, t), now = normalizeDesign(design), roles: ColorRole[] = ['accent', 'surface', 'bg', 'ink'];
  const same = (a: unknown, b: string) => typeof a === 'string' && a.trim().toLowerCase() === b.toLowerCase();
  // 色：配色に合わせている欄（役割つき）と、もとの配色と同じ色の欄は、新しい配色へ。自分で選んだ色は、そのまま
  const paint = (b: Block): Block => {
    const data = { ...b.data }, has = colorRolesOf(b.data), next: Record<string, ColorRole> = {};
    for (const k of ROLE_KEYS) {
      const role = has[k] ?? (site.settings.design && data[k] ? roles.find((r) => same(data[k], old[r])) : undefined);
      if (role) { next[k] = role; data[k] = now[role]; }
    }
    return { ...b, data: Object.keys(next).length ? { ...data, colorRoles: next } : data };
  };
  let heroDone = false, newsDone = false;
  const pages = site.pages.map((p, i) => ({ ...p, blocks: p.blocks.filter((b) => !(b.type === 'news' && b.id === RANK_ID)).flatMap((b): Block[] => {
    const x = paint(b);
    if (i) return [x];
    if (b.type === 'hero' && !heroDone) { heroDone = true; return [{ ...x, data: { ...x.data, ...heroData(look, t, x.data) } }]; }
    if (b.type === 'news' && !newsDone) { newsDone = true; const mine = COUNTS.has(String(x.data.limit ?? '')); return [...(look.rank ? [rankBlock()] : []), { ...x, data: { ...x.data, ...newsData(look), ...(mine ? {} : { limit: x.data.limit }) } }]; }
    return [x];
  }) }));
  const foot = site.settings.globalFooter as Record<string, unknown> | undefined, dark = t.bg !== W && Number.parseInt(t.bg.slice(1, 3), 16) < 90;
  // 下の帯：もとの配色の色で塗ってあれば、新しい配色へ（暗い配色では、地より少し明るい面に）
  const footer = foot && site.settings.design && same(foot.bgColor, old.ink) ? { ...foot, bgColor: dark ? t.surface : t.ink, textColor: dark ? t.ink : t.surface } : foot;
  return { pages, settings: { ...site.settings, fontFamily: look.font, design, accentColor: t.accent, designPreset: '', blogLook: `${look.id}/${t.id}`, ...(footer ? { globalFooter: footer } : {}) } };
}
