// Web のログアウト（larubot で取り消し、セッションを消し、larubot のログアウトへ）。本体は lib/hp-account/web-routes.ts
import { logout } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function POST(req: Request) { return logout(req); }
