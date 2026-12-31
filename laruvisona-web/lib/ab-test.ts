// サイトの A/B テスト（同じ種類の節の A 案と B 案を、訪問者の半分ずつに見せる）。2026-12-17
//
// ・B 案：節の data.abVariant が 'b'。同じページに、同じ種類の A 案（abVariant 無し）があるときだけ組になる
//   （公開のページの振り分けは lib/html-export.ts の abVariantResolver と同じ決まり）
// ・見た数：公開のページが、はじめて振り分けたときに数える（settings_json.abStats。/api/sites/ab-track）
// ・成果：その訪問者が送った問い合わせ・予約の申し込み（contacts.extra_fields.ab_variant。/api/contact）
// ・どちらが良いかは、見た数ではなく「見た人のうち、問い合わせた割合」で比べる（2 つの割合の差の検定。95%）
//   以前の画面は見た数そのものを比べていた（振り分けは半分ずつなので、差は偶然でしか出ない）
import type { Block, Page } from '@/types/laruHP';

export type Variant = 'a' | 'b';
type Pages = Array<Pick<Page, 'id' | 'name' | 'blocks'>>;

/** blocks_json（1 ページの古い形・v2）からページの並びへ */
export function pagesOfBlocksJson(raw: unknown): Pages {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Array.isArray((raw as { pages?: unknown }).pages)) return (raw as { pages: Pages }).pages;
  return [{ id: 'page-main', name: 'トップページ', blocks: Array.isArray(raw) ? raw as Block[] : [] }];
}

export const isB = (b: Block) => (b?.data as Record<string, unknown> | undefined)?.abVariant === 'b';
/** この節から B 案を作れるか（同じ種類の B 案が、そのページにまだ無い節） */
export const canVary = (blocks: Block[], b: Block) => !isB(b) && !blocks.some((o) => o.type === b.type && isB(o));
/** B 案の節に、比べる相手（同じ種類の A 案）があるか。無ければ、全員にその節が出る */
export const hasPartner = (blocks: Block[], b: Block) => blocks.some((o) => o.type === b.type && !isB(o));
/** B 案を作る：節の写しを、すぐ下に足す。作れない節なら null */
export function withVariant(blocks: Block[], blockId: string, newId: string): Block[] | null {
  const at = blocks.findIndex((b) => b.id === blockId), from = blocks[at];
  if (!from || !canVary(blocks, from)) return null;
  const next = [...blocks];
  next.splice(at + 1, 0, { ...structuredClone(from), id: newId, data: { ...structuredClone(from.data ?? {}), abVariant: 'b' } } as Block);
  return next;
}
/** 比べるものを変えたとき・終えたとき：数を 0 に戻す（数え始めの日は、次に公開したときに付く。app/api/sites/[id]/publish） */
export const AB_CLEAR = { abStats: null, abWinner: null, abTestStartedAt: null } as const;

/** 組になっている種類（ページごと）。B 案だけ・A 案だけの種類は入れない */
export function abPairs(raw: unknown): Array<{ pageId: string; pageName: string; type: string }> {
  const out: Array<{ pageId: string; pageName: string; type: string }> = [];
  for (const p of pagesOfBlocksJson(raw)) {
    const blocks = Array.isArray(p.blocks) ? p.blocks : [];
    const types = new Set(blocks.filter(isB).map((b) => b.type));
    for (const t of types) if (blocks.some((o) => o.type === t && !isB(o))) out.push({ pageId: p.id, pageName: String(p.name ?? ''), type: t });
  }
  return out;
}

/**
 * 勝った案だけを残す（組になっている種類だけ）。
 * A に決めたとき：その種類の B 案を消す。B に決めたとき：その種類の A 案を消し、B 案の印を外して、ふつうの節にする。
 * 組になっていない種類・ほかの節には触れない。返すのは v2 の形（1 ページの古い形も v2 にする）
 */
export function applyAbWinner(raw: unknown, winner: Variant): { blocks_json: Record<string, unknown>; changed: number } {
  const rest = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
  let changed = 0;
  const pages = pagesOfBlocksJson(raw).map((p) => {
    const blocks = Array.isArray(p.blocks) ? p.blocks : [];
    const paired = new Set(blocks.filter(isB).map((b) => b.type).filter((t) => blocks.some((o) => o.type === t && !isB(o))));
    if (!paired.size) return p;
    const next: Block[] = [];
    for (const b of blocks) {
      if (!paired.has(b.type)) { next.push(b); continue; }
      const keep = winner === 'b' ? isB(b) : !isB(b);
      if (!keep) { changed++; continue; }
      if (winner === 'b') {
        const { abVariant, ...data } = (b.data ?? {}) as Record<string, unknown>;
        void abVariant;
        next.push({ ...b, data: data as Block['data'] });
      } else next.push(b);
    }
    return { ...p, blocks: next };
  });
  return { blocks_json: { ...rest, v: 2, pages }, changed };
}

/** 結果の読み方（2 つの割合の差の検定。両方 100 人以上・成果が合わせて 10 件以上で判断する） */
export type AbVerdict = {
  rate: Record<Variant, number>;   // 問い合わせの割合（%・小数 1 桁）
  decided: boolean;
  leader: Variant | null;
  confidence: '99%' | '95%' | null;
  /** 画面に出す一文 */
  text: string;
};
export function abVerdict(views: Record<Variant, number>, conversions: Record<Variant, number>): AbVerdict {
  const va = Math.max(0, views.a || 0), vb = Math.max(0, views.b || 0);
  const ca = Math.min(Math.max(0, conversions.a || 0), va || Infinity), cb = Math.min(Math.max(0, conversions.b || 0), vb || Infinity);
  const pct = (c: number, v: number) => (v ? Math.round((c / v) * 1000) / 10 : 0);
  const rate = { a: pct(ca, va), b: pct(cb, vb) };
  if (va < 100 || vb < 100 || ca + cb < 10) {
    const need: string[] = [];
    if (va < 100 || vb < 100) need.push(`見た人が両方 100 人以上（いま A ${va}・B ${vb}）`);
    if (ca + cb < 10) need.push(`問い合わせが合わせて 10 件以上（いま ${ca + cb} 件）`);
    return { rate, decided: false, leader: null, confidence: null, text: `まだ判断できません。${need.join('・')}になると、どちらが良いかが分かります。` };
  }
  const p = (ca + cb) / (va + vb);
  const se = Math.sqrt(p * (1 - p) * (1 / va + 1 / vb));
  const z = se > 0 ? (cb / vb - ca / va) / se : 0;
  const leader: Variant | null = z > 0 ? 'b' : z < 0 ? 'a' : null;
  const abs = Math.abs(z);
  const confidence = abs >= 2.576 ? '99%' : abs >= 1.96 ? '95%' : null;
  if (!confidence || !leader) {
    return { rate, decided: false, leader, confidence: null, text: '差は、まだ偶然の範囲です。もう少し続けると、はっきりします。' };
  }
  return { rate, decided: true, leader, confidence, text: `${leader.toUpperCase()} 案のほうが、問い合わせになりやすいです（${confidence} の確かさ）。` };
}

/**
 * 見分けるのに要る人数の目安（それぞれの案。95% の確かさ・見落とし 2 割まで）。
 * base：いまの問い合わせの割合（0〜1）。lift：見分けたい差（0.2 なら 1.2 倍）。
 * 以前の画面は、見た数の半々からの差で計算していた（成果の割合ではないので、目安にならなかった）
 */
export function abSampleNeeded(base: number, lift: number): number {
  const p1 = Math.min(Math.max(base, 0.001), 0.95);
  const p2 = Math.min(p1 * (1 + Math.max(lift, 0.01)), 0.999);
  const pbar = (p1 + p2) / 2;
  const n = (1.96 * Math.sqrt(2 * pbar * (1 - pbar)) + 0.8416 * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p2 - p1) ** 2;
  return Math.ceil(n);
}

/** 目安に使う、いまの問い合わせの割合（両方を合わせた割合。まだ問い合わせが無いときは 3% と見る） */
export const AB_ASSUMED_RATE = 0.03;
export function abBaseRate(views: Record<Variant, number>, conversions: Record<Variant, number>): { rate: number; assumed: boolean } {
  const v = Math.max(0, views.a || 0) + Math.max(0, views.b || 0);
  const c = Math.max(0, conversions.a || 0) + Math.max(0, conversions.b || 0);
  return v > 0 && c > 0 ? { rate: Math.min(c / v, 0.95), assumed: false } : { rate: AB_ASSUMED_RATE, assumed: true };
}
