// Web のログインの状態（ログインしているか・メール・会社・権限。トークンは返さない）。本体は lib/hp-account/web-routes.ts
import { sessionInfo } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function GET() { return sessionInfo(); }
