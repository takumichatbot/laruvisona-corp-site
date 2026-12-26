// 用途ごとの鍵（署名・トークン）。専用の鍵（環境変数）があればそれを使い、無いか短ければ、サーバーの強い鍵から用途を分けて作る。2026-12-22
// - 元にする鍵は LARUHP_PGRST_JWT_SECRET（新しい DB の札の鍵。LARU アカウントの形では必ずある、32 文字以上の乱数）
// - 専用の鍵の入れ忘れ・短い鍵で、その機能が丸ごと使えなくなるのを防ぐ（本番で、ニュースレターが 503 で送れない形になっていた）
// - ADMIN_SECRET からは作らない：ここで作る鍵の署名は、お客さまのメールや会員のブラウザに出る。ADMIN_SECRET が短いと、総当たりの手がかりになる
// - 用途（purpose）の文字を変えると、前に作った署名が無効になる。変えないこと
import { createHmac } from 'node:crypto';

type Env = Record<string, string | undefined>;
const MIN = 32;

/** own：専用の鍵の候補（前から順に、足りる長さのものを使う）。どれも使えないときは '' */
export function serverKey(purpose: 'newsletter' | 'members' | 'analytics' | 'domain-probe' | 'booking', own: Array<string | undefined>, env: Env = process.env): string {
  const mine = own.find((v) => (v ?? '').length >= MIN);
  if (mine) return mine;
  const base = env.LARUHP_PGRST_JWT_SECRET ?? '';
  return base.length >= MIN ? createHmac('sha256', base).update(`laruhp:${purpose}:v1`).digest('hex') : '';
}
