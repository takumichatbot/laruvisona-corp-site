/*
  法人向けのセットを申し込む前に：電話・チャット・記事を、別に契約していないか。2026-12-30
  別に契約したままセットを申し込むと、二重の請求になる。larubot の「買えるかの確かめ」（store/eligibility。アプリの購入の前に使っている口と同じ。読むだけ）に聞く。
  別の契約があるときは、ページから申し込ませず、相談へ案内する（いまの契約の残りを、日割りで差し引いて替えるため）
  電話は、同時に受ける本数の空きも見ている。セットに合う段の名前で聞く（小さい段で聞くと、大きいセットで足りないことに気づけない。「Web の返事 23」の 2 章）
*/
import { storeApi, type HpServerClient } from '@/lib/laru-auth/hp-server-client';
import { SETS, type SetId, type SetService } from '@/lib/set-plans';

export type ApartService = Exclude<SetService, 'hp'>;
/** 聞くときに使う商品の名前（セットに入っている段と同じ） */
const ASK: Readonly<Record<SetId, Readonly<Record<ApartService, string>>>> = {
  'set-lite': { call: 'call.entry.monthly', chat: 'bot.starter.monthly', seo: 'seo.lite.monthly' },
  'set-standard': { call: 'call.standard.monthly', chat: 'bot.professional.monthly', seo: 'seo.starter.monthly' },
  'set-pro': { call: 'call.pro.monthly', chat: 'bot.laru_cloud.monthly', seo: 'seo.pro.monthly' },
};
const SERVICES: readonly ApartService[] = ['call', 'chat', 'seo'];
/** 別の契約がある：Web で・ほかのストアで・同じストアで */
const APART = new Set(['web_active', 'store_active', 'change_in_store']);
/** いまは新しい申し込みを受けていない（電話の回線がいっぱいのときなど） */
const CLOSED = new Set(['capacity_full', 'not_open']);
export const APART_NAME: Readonly<Record<ApartService, string>> = { call: 'LARU CALL', chat: 'LARUbot', seo: 'LARU SEO' };

/** closed：いま申し込めないセット（電話の空きが足りない） */
export type Apart = { ok: true; services: ApartService[]; closed: SetId[] } | { ok: false };
/** set：申し込むセット。省くと 3 つとも見る（申し込みの画面を開いたとき。別の契約の有無は 1 回、電話の空きはセットごとに） */
export async function apartContracts(larubot: Pick<HpServerClient, 'post'> | null, cid: string, sub: string, set?: SetId): Promise<Apart> {
  if (!larubot) return { ok: false };
  const first = set ?? SETS[0].id, ask: Array<{ set: SetId; service: ApartService }> = [...SERVICES.map((service) => ({ set: first, service })), ...(set ? [] : SETS.slice(1).map((s) => ({ set: s.id, service: 'call' as const })))];
  try {
    const got = await Promise.all(ask.map(async (x) => ({ ...x, reason: (await storeApi(larubot).eligibility({ cid, sub, product: ASK[x.set][x.service], store: 'apple' })).reason })));
    return { ok: true, services: SERVICES.filter((s) => got.some((x) => x.service === s && APART.has(x.reason))), closed: [...new Set(got.filter((x) => CLOSED.has(x.reason)).map((x) => x.set))] };
  } catch (e) {
    console.error('[set] 別の契約があるかを確かめられませんでした', { cid, reason: e instanceof Error ? e.message.slice(0, 80) : 'error' });
    return { ok: false };
  }
}
export const apartText = (services: readonly ApartService[]): string => `${services.map((x) => APART_NAME[x]).join('・')} を、いま別にご契約中です。このまま申し込むと二重のお支払いになるので、いまのご契約の残りを日割りで差し引いて、こちらでお替えします。`;
