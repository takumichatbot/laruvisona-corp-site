// Web で会社を切り替える（larubot の更新で cid を替える）。本体は lib/hp-account/web-routes.ts
import { switchCompany } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function POST(req: Request) { return switchCompany(req); }
