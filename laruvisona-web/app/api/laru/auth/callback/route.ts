// larubot のログインの画面からの戻り（laru-hp-web）。本体は lib/hp-account/web-routes.ts
import { loginCallback } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function GET(req: Request) { return loginCallback(req); }
