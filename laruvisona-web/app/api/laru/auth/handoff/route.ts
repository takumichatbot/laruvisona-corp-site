// 代理店の管理画面の独自ドメインへ、ログインを渡す（laruvisona.jp から来た 1 回だけの札）。本体は lib/hp-account/web-routes.ts
import { loginHandoff } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function GET(req: Request) { return loginHandoff(req); }
