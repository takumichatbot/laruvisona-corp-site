/*
  LARUbot の Q&A のうち「サイトに出す」にした質問を読む（公開の口。名乗らない）。2026-12-28
    GET https://larubot.tokyo/embed/faq/{cid}.json → 200 { title, items: [{ q, a }] }／404 { code: "off" }（出すものが無い）
  10 分おぼえる（larubot の返事：5〜10 分おぼえてよい）。時間が過ぎたら、前の分を出しながら、裏で読み直す（サイトを開いた人を待たせない）。
  読めないあいだは、前に読めた分を出し続ける（larubot が落ちているあいだに、サイトから質問が消えないように）
*/
import { readFaq, type FaqState } from './site-faq';

const base = (): string => (process.env.LARUBOT_ISSUER || 'https://larubot.tokyo').replace(/\/+$/, '');
const CID = /^[A-Za-z0-9_:.-]{1,200}$/, KEEP = 600_000, AGAIN = 60_000, MAX = 500;
type Kept = { until: number; value: FaqState | null; going: Promise<FaqState> | null };
const kept = new Map<string, Kept>();
export const forgetFaq = () => kept.clear();
type Deps = { fresh?: boolean; fetchImpl?: typeof fetch; now?: () => number };

export async function siteFaq(cid: string | null | undefined, o: Deps = {}): Promise<FaqState> {
  if (!cid || !CID.test(cid)) return { state: 'off', items: [] };
  const now = (o.now ?? Date.now)();
  if (!kept.has(cid) && kept.size >= MAX) kept.clear();
  const k: Kept = kept.get(cid) ?? { until: 0, value: null, going: null };
  kept.set(cid, k);
  if (k.value && k.until > now && !o.fresh) return k.value;
  k.going ??= (async () => {
    let next: FaqState;
    try {
      const res = await (o.fetchImpl ?? fetch)(`${base()}/embed/faq/${encodeURIComponent(cid)}.json`, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(4_000) });
      const items = res.status === 404 ? [] : res.ok ? readFaq(await res.json().catch(() => null)) : null;
      next = items ? { state: items.length ? 'ok' : 'off', items } : { state: 'down', items: k.value?.items ?? [] };
    } catch { next = { state: 'down', items: k.value?.items ?? [] }; }
    k.value = next; k.until = now + (next.state === 'down' ? AGAIN : KEEP); k.going = null;
    return next;
  })();
  return k.value && !o.fresh ? k.value : k.going;
}
