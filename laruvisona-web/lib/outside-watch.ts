/*
  外のサービスの見張り（起動のあとと、6 時間ごと。/api/cron/config-check から）。2026-12-27
  鍵が「ある」だけでは、動くとは限らない。Google の速さの点数は、鍵なしの枠が 0 になっていて（quota_limit_value 0）、1 度も出ていなかった。
  お金のかからない聞き方で、本当に答えるかを確かめる。鍵・URL・答えの中身は、返さないしログにも書かない
  ・speed：PageSpeed Insights API。測るページを渡さずに聞く（鍵が使えれば「url が無い」の 400。断られれば 403・枠が無ければ 429）
  ・places：お店さがし・口コミ。東京駅の ID だけを聞く（ID だけなら無料）。新しい口で断られたら、以前の口（lib/google-places.ts と同じ順）
  ・photos：写真素材を 1 枚だけさがす。答えの「1 時間の回数」も返す（50 は試しの枠。Unsplash に申し込むと増える）
  ・google：Search Console をつなぐ鍵の組。使えない更新の鍵でわざと聞く（組が合っていれば invalid_grant・合わなければ invalid_client）
  ・domains：独自ドメインを足す口（Render）。いまの登録を 1 件だけ読む
*/
import { speedKey } from './pagespeed';

type Env = Record<string, string | undefined>;
/** refused：鍵・設定を断られた（運営が直すこと）・limited：回数の枠を使い切った・unknown：つながらない・off：鍵が無い */
export type OutsideState = 'ok' | 'refused' | 'limited' | 'unknown' | 'off';
export type Outside = { speed: OutsideState; places: OutsideState; photos: OutsideState; photosPerHour: number | null; google: OutsideState; domains: OutsideState };

const TOKYO_STATION = 'ChIJC3Cf2PuLGGAROO00ukl8JwA';
const BAD_KEY = /API_KEY_|API key (?:not valid|expired)|keyInvalid/i;
type Answer = { status: number; text: string; headers: Headers };

export async function outsideAlive(env: Env = process.env, get: typeof fetch = fetch): Promise<Outside> {
  const ask = async (url: string, init: RequestInit = {}): Promise<Answer | null> => {
    try { const r = await get(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(15_000) }); return { status: r.status, text: (await r.text()).slice(0, 4000), headers: r.headers }; }
    catch { return null; }
  };
  const common = (a: Answer): OutsideState => (a.status === 429 ? 'limited' : a.status === 401 || a.status === 403 || BAD_KEY.test(a.text) ? 'refused' : a.status >= 200 && a.status < 300 ? 'ok' : 'unknown');

  const speed = async (): Promise<OutsideState> => {
    const key = speedKey(env);
    if (!key) return 'off';
    const a = await ask(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?key=${encodeURIComponent(key)}`);
    return !a ? 'unknown' : a.status === 400 && !BAD_KEY.test(a.text) ? 'ok' : common(a);
  };
  const places = async (): Promise<OutsideState> => {
    const key = env.GOOGLE_PLACES_API_KEY;
    if (!key) return 'off';
    const a = await ask(`https://places.googleapis.com/v1/places/${TOKYO_STATION}`, { headers: { 'x-goog-api-key': key, 'x-goog-fieldmask': 'id' } });
    if (a && common(a) !== 'refused') return a.status === 404 ? 'ok' : common(a);
    const b = await ask(`https://maps.googleapis.com/maps/api/place/details/json?${new URLSearchParams({ place_id: TOKYO_STATION, fields: 'place_id', key })}`);
    const status = b && /"status"\s*:\s*"([A-Z_]+)"/.exec(b.text)?.[1];
    return status === 'OK' || status === 'NOT_FOUND' ? 'ok' : status === 'REQUEST_DENIED' ? 'refused' : status === 'OVER_QUERY_LIMIT' ? 'limited' : 'unknown';
  };
  let photosPerHour: number | null = null;
  const photos = async (): Promise<OutsideState> => {
    if (!env.UNSPLASH_ACCESS_KEY) return 'off';
    const a = await ask('https://api.unsplash.com/search/photos?query=shop&per_page=1', { headers: { Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}`, 'Accept-Version': 'v1' } });
    if (!a) return 'unknown';
    const n = Number(a.headers.get('x-ratelimit-limit'));
    photosPerHour = Number.isFinite(n) && n > 0 ? n : null;
    // 使い切ったときの断りは 403（本文が Rate Limit Exceeded）
    return a.status === 403 && /rate limit/i.test(a.text) ? 'limited' : common(a);
  };
  const google = async (): Promise<OutsideState> => {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return 'off';
    const a = await ask('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: 'laru-check', grant_type: 'refresh_token' }),
    });
    return !a ? 'unknown' : /"invalid_grant"/.test(a.text) ? 'ok' : /"(?:invalid_client|unauthorized_client|deleted_client|disabled_client)"/.test(a.text) ? 'refused' : 'unknown';
  };
  const domains = async (): Promise<OutsideState> => {
    if (!env.RENDER_API_KEY || !env.RENDER_SERVICE_ID) return 'off';
    const a = await ask(`https://api.render.com/v1/services/${encodeURIComponent(env.RENDER_SERVICE_ID)}/custom-domains?limit=1`, { headers: { Authorization: `Bearer ${env.RENDER_API_KEY}`, Accept: 'application/json' } });
    return !a ? 'unknown' : a.status === 404 ? 'refused' : common(a);
  };
  const [s, p, ph, g, d] = await Promise.all([speed(), places(), photos(), google(), domains()]);
  return { speed: s, places: p, photos: ph, photosPerHour, google: g, domains: d };
}

const NAME: Record<Exclude<keyof Outside, 'photosPerHour' | 'speed'>, string> = {
  places: 'Google のお店さがし・口コミ（Places API）', photos: '写真素材（Unsplash）', google: 'Google 検索の成績をつなぐ鍵（Search Console）', domains: '独自ドメインの登録（Render）',
};
/** 運営へ知らせる行（鍵・設定を断られたものだけ。つながらない・枠を使い切ったは、時間がたてば戻るので知らせない）。
    速さの点数（speed）は知らせない：出なくても、ページの重さと直し方は出る（ログには残る） */
export function outsideTrouble(o: Outside): { key: string; lines: string[] } | null {
  const bad = (Object.keys(NAME) as Array<keyof typeof NAME>).filter((k) => o[k] === 'refused');
  if (!bad.length) return null;
  return { key: `outside-${bad.join('-')}`, lines: [`断られているもの：${bad.map((k) => NAME[k]).join('・')}`, '鍵が消えたか、鍵の制限・API の有効化が変わったおそれがあります。Render の環境変数と、それぞれの管理画面を確かめてください。'] };
}
