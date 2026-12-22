/*
  Google のお店の情報（店を名前でさがす・評価と口コミを読む）。2026-12-23
  口は 2 つある。鍵のプロジェクトで有効になっているほうだけが答えるので、新しい口で聞いて、断られたら以前の口で聞く（使えたほうを覚えておく）。
  ・新：Places API (New)  https://developers.google.com/maps/documentation/places/web-service/text-search ・ …/place-details
  ・旧：Places API (Legacy)  …/legacy/search-text ・ …/legacy/details（2026-10 から、新しいプロジェクトでは有効にできない）
  鍵は、URL を記録に書かないことで守る（旧の口は、鍵が URL に入る）。
*/
export type PlaceHit = { id: string; name: string; address: string };
export type PlaceReview = { author_name: string; rating: number; text: string; relative_time_description: string };
export type PlaceInfo = { name?: string; rating?: number; totalRatings?: number; reviews: PlaceReview[] };
/** refused：鍵か、API の有効化の問題（運営が直すこと）・not_found：その ID の店が無い・unavailable：Google に届かない */
type PlacesCode = 'refused' | 'not_found' | 'unavailable';
export class PlacesError extends Error { readonly code: PlacesCode; constructor(code: PlacesCode) { super(code); this.code = code; } }

type Get = typeof fetch;
let prefer: 'new' | 'legacy' = 'new';
export const resetPlacesChoice = () => { prefer = 'new'; };   // 試験用
const WAIT = 12_000;
const s = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

async function ask(get: Get, url: string, init?: RequestInit): Promise<Response> {
  try { return await get(url, { ...init, signal: AbortSignal.timeout(WAIT) }); } catch { throw new PlacesError('unavailable'); }
}
/** 使えないと分かった口（鍵で有効になっていない）なら null */
async function viaNew<T>(get: Get, key: string, path: string, mask: string, read: (d: Record<string, unknown>) => T, body?: object): Promise<T | null> {
  const r = await ask(get, `https://places.googleapis.com/v1/${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': mask }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (r.status === 403 || r.status === 401) return null;
  if (r.status === 404 || r.status === 400) throw new PlacesError('not_found');
  if (!r.ok) throw new PlacesError('unavailable');
  return read(await r.json().catch(() => ({})) as Record<string, unknown>);
}
async function viaLegacy<T>(get: Get, key: string, path: string, params: Record<string, string>, read: (d: Record<string, unknown>) => T): Promise<T | null> {
  const r = await ask(get, `https://maps.googleapis.com/maps/api/place/${path}/json?${new URLSearchParams({ ...params, language: 'ja', key })}`);
  if (!r.ok) throw new PlacesError('unavailable');
  const d = await r.json().catch(() => ({})) as Record<string, unknown>;
  if (d.status === 'REQUEST_DENIED') return null;
  if (d.status === 'NOT_FOUND' || d.status === 'INVALID_REQUEST') throw new PlacesError('not_found');
  if (d.status !== 'OK' && d.status !== 'ZERO_RESULTS') throw new PlacesError('unavailable');
  return read(d);
}
async function either<T>(a: () => Promise<T | null>, b: () => Promise<T | null>): Promise<T> {
  for (const way of prefer === 'new' ? ['new', 'legacy'] as const : ['legacy', 'new'] as const) {
    const got = await (way === 'new' ? a() : b());
    if (got !== null) { prefer = way; return got; }
  }
  console.error('[google-places] どちらの口も断られました（鍵の制限か、API が有効になっていない）');
  throw new PlacesError('refused');
}

/** 店を、名前と地域でさがす（多くて 8 件） */
export async function searchPlaces(query: string, key: string, get: Get = fetch): Promise<PlaceHit[]> {
  const q = query.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
  if (!q) return [];
  const clean = (list: PlaceHit[]) => list.filter((x) => x.id && x.name).slice(0, 8);
  return either(
    () => viaNew(get, key, 'places:searchText', 'places.id,places.displayName,places.formattedAddress', (d) => clean((Array.isArray(d.places) ? d.places as Array<Record<string, unknown>> : [])
      .map((p) => ({ id: s(p.id, 256), name: s((p.displayName as { text?: unknown } | undefined)?.text, 120), address: s(p.formattedAddress, 200).replace(/^日本、\s*/, '') }))),
    { textQuery: q, languageCode: 'ja', regionCode: 'JP', pageSize: 8 }),
    () => viaLegacy(get, key, 'textsearch', { query: q, region: 'jp' }, (d) => clean((Array.isArray(d.results) ? d.results as Array<Record<string, unknown>> : [])
      .map((p) => ({ id: s(p.place_id, 256), name: s(p.name, 120), address: s(p.formatted_address, 200).replace(/^日本、\s*/, '') })))),
  );
}

/** 評価と、新しい口コミ（Google が返す多くて 5 件） */
export async function placeInfo(id: string, key: string, get: Get = fetch): Promise<PlaceInfo> {
  return either(
    () => viaNew(get, key, `places/${encodeURIComponent(id)}?languageCode=ja`, 'displayName,rating,userRatingCount,reviews', (d) => ({
      name: s((d.displayName as { text?: unknown } | undefined)?.text, 120) || undefined, rating: num(d.rating), totalRatings: num(d.userRatingCount),
      reviews: (Array.isArray(d.reviews) ? d.reviews as Array<Record<string, unknown>> : []).slice(0, 5).map((v) => ({
        author_name: s((v.authorAttribution as { displayName?: unknown } | undefined)?.displayName, 80), rating: num(v.rating) ?? 0,
        text: s(((v.originalText ?? v.text) as { text?: unknown } | undefined)?.text, 4000), relative_time_description: s(v.relativePublishTimeDescription, 40),
      })),
    })),
    () => viaLegacy(get, key, 'details', { place_id: id, fields: 'name,rating,user_ratings_total,reviews' }, (d) => {
      const r = (d.result ?? {}) as Record<string, unknown>;
      return {
        name: s(r.name, 120) || undefined, rating: num(r.rating), totalRatings: num(r.user_ratings_total),
        reviews: (Array.isArray(r.reviews) ? r.reviews as Array<Record<string, unknown>> : []).slice(0, 5).map((v) => ({
          author_name: s(v.author_name, 80), rating: num(v.rating) ?? 0, text: s(v.text, 4000), relative_time_description: s(v.relative_time_description, 40),
        })),
      };
    }),
  );
}
