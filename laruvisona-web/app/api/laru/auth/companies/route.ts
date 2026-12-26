// その人の会社の一覧（Web の会社の切り替え）。中身は lib/hp-account/web-routes.ts
import { companiesInfo } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function GET() { return companiesInfo(); }
