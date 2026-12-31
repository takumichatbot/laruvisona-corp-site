/*
  サイトのホーム（Web の管理画面のホーム・アプリの「HP」のホーム）に出すもの。2026-12-31
  ・面（写真と見出し）：一覧とホームのカードに、そのサイトの最初の画面の写真を出す（どのサイトかが、ひと目で分かる）
  ・次にすること：公開までの手順・公開したばかりのときの手順。アプリ（lib/app-screens/hp/site.ts）と同じ出し分け
  ・きょうの予約：空いている時間から選んでもらう予約を使っているサイトだけ
  ここは読むだけ。読めないものは null（画面は、その分を出さないだけで止まらない）
*/
import type { SupabaseClient } from '@supabase/supabase-js';
import { pagesFromBlocksJson } from './site-export';
import { checkPublishReadiness, placeholderPlaces, placesText } from './publish-readiness';
import { jstDay } from './scheduling/config';
import { BLOCK } from './scheduling/shop-booking';
import type { Page } from '@/types/laruHP';

export type SiteFace = { photo: string | null; heading: string };
type LooseBlock = { type?: unknown; data?: Record<string, unknown> | null };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/** 絵として出してよい URL（http(s) か、同じサイトの道。data: などは、大きいので出さない） */
const photoUrl = (v: unknown): string | null => { const u = text(v).trim(); return /^https?:\/\/\S+$/.test(u) || /^\/(?!\/)\S*$/.test(u) ? u : null; };
const firstPage = (raw: unknown): LooseBlock[] => {
  const pages = Array.isArray(raw) ? [{ blocks: raw }] : (raw as { pages?: unknown } | null)?.pages;
  const blocks = Array.isArray(pages) ? (pages[0] as { blocks?: unknown } | undefined)?.blocks : null;
  return Array.isArray(blocks) ? (blocks as LooseBlock[]) : [];
};

/** サイトの面：最初の画面の写真（無ければ、ページの中のはじめの写真）と、見出し（例文の印は外す） */
export function siteFace(raw: unknown): SiteFace {
  const blocks = firstPage(raw), hero = blocks.find((b) => b?.type === 'hero')?.data ?? null;
  let photo = photoUrl(hero?.bgImage);
  for (const b of photo ? [] : blocks) {
    const d = b?.data ?? {}, list = [d.src, d.image, d.imageUrl, ...(Array.isArray(d.images) ? d.images.map((x) => (typeof x === 'string' ? x : (x as { url?: unknown; src?: unknown } | null)?.url ?? (x as { src?: unknown } | null)?.src)) : [])];
    photo = list.map(photoUrl).find(Boolean) ?? null;
    if (photo) break;
  }
  return { photo, heading: text(hero?.heading).replaceAll('【例】', '').replace(/\s+/g, ' ').trim().slice(0, 60) };
}

/** 公開したばかりのサイト：まだあまり見られていない・問い合わせもほとんど無いあいだだけ、次にすることを出す（50 回見られるか、問い合わせが 3 件になったら出さない） */
export const AFTER_VIEWS = 50, AFTER_CONTACTS = 3;
export const isFresh = (views: number | null | undefined, contacts: number): boolean => (views ?? 0) < AFTER_VIEWS && contacts < AFTER_CONTACTS;

/** 手順の 1 つ。go：押したときの行き先（画面が、自分の道に替える） */
export type HomeStep = { id: 'draft' | 'words' | 'photo' | 'publish' | 'try' | 'tell' | 'google' | 'index'; title: string; text?: string; done: boolean };
type ForSteps = { name?: string | null; published?: boolean | null; view_count?: number | null; blocks_json?: unknown; seo_json?: unknown; settings_json?: unknown };

const pagesOf = (site: ForSteps): Page[] => pagesFromBlocksJson(site.blocks_json as never, (site.seo_json ?? undefined) as never) as unknown as Page[];

/** 公開までにすること（下書き → 自分の言葉 → 写真 → 公開）。済んだものには印が付く */
export function stepsToPublish(site: ForSteps): HomeStep[] {
  const pages = pagesOf(site);
  const items = checkPublishReadiness({ name: site.name ?? '', pages, notifyEmail: null, ownerEmail: null, booking: null });
  const words = items.find((i) => i.id === 'placeholder'), photo = items.find((i) => i.id === 'hero-photo');
  const places = words && !words.ok ? placeholderPlaces(pages) : [];
  return [
    { id: 'draft', title: 'サイトの下書きを作る', done: true },
    { id: 'words', title: '例文を、自分の言葉にする', done: !!words?.ok, ...(words?.ok ? {} : { text: `例文のままの所：${placesText(places, 5)}` }) },
    { id: 'photo', title: '最初の画面の写真を替える', done: !!photo?.ok, ...(photo?.ok ? {} : { text: photo?.detail.startsWith('見本') ? 'いまは、見本の写真です。' : 'まだ写真がありません。' }) },
    { id: 'publish', title: '公開する', done: false, text: '公開すると、だれでも見られるようになり、訪問の数も数えはじめます。' },
  ];
}

/** 公開したら、次にすること（1 通ためす → 知らせる → 検索に出す） */
export function stepsAfterPublish(site: ForSteps, contacts: number, o: { registered: boolean }): HomeStep[] {
  if (!site.published || !isFresh(site.view_count, contacts)) return [];
  const hasForm = pagesOf(site).some((p) => (p.blocks ?? []).some((b) => b.type === 'contact' || b.type === 'booking'));
  const hidden = (site.settings_json as { noIndex?: unknown } | null | undefined)?.noIndex === true;
  return [
    hasForm
      ? { id: 'try', title: '自分で 1 通送って、届くか確かめる', text: '公開したサイトを開いて、お問い合わせか予約を 1 通送ってみてください。', done: contacts > 0 }
      : { id: 'try', title: '公開したサイトを見てみる', text: '写真や文字の大きさを、スマートフォンで確かめてください。', done: false },
    { id: 'tell', title: 'お店の人やお客さまに知らせる', text: 'URL は、そのまま送れます。QR コードは、レジや名刺に使えます。', done: false },
    hidden
      ? { id: 'index', title: '検索の結果に出す', text: 'いまは、検索の結果に出ない設定です。集客に使うときは「検索に出す」に替えてください。', done: false }
      : { id: 'google', title: 'Google に見つけてもらう', text: '検索に出るまで、数日から数週間かかることがあります。Google に登録すると、見つけてもらいやすくなります。', done: o.registered },
  ];
}

export type TodayBookings = { count: number; items: Array<{ at: string; name: string; what: string; staff: string }> };
/** きょうの予約（日本の日付）。予約の受け付けを使っていないサイトと、読めないときは null */
export async function todayBookings(db: SupabaseClient, siteId: string, now = new Date()): Promise<TodayBookings | null> {
  const day = jstDay(now), from = new Date(`${day}T00:00:00+09:00`), to = new Date(from.getTime() + 86_400_000);
  const calendar = await db.from('hp_booking_calendars').select('config').eq('site_id', siteId).maybeSingle();
  if (calendar.error || (calendar.data?.config as { enabled?: unknown } | null)?.enabled !== true) return null;
  const r = await db.from('hp_appointments').select('service_id,service_name,staff_name,starts_at,name').eq('site_id', siteId).eq('status', 'confirmed')
    .gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at').limit(200);
  if (r.error) return null;
  const rows = ((r.data ?? []) as Array<Record<string, unknown>>).filter((x) => x.service_id !== BLOCK);
  const at = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  return { count: rows.length, items: rows.slice(0, 4).map((x) => ({ at: at(String(x.starts_at)), name: text(x.name), what: text(x.service_name), staff: text(x.staff_name) })) };
}
