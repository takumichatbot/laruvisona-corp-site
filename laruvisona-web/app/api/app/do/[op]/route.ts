// アプリの画面からの保存・実行（HP）。POST・PUT・PATCH・DELETE /api/app/do/{op}?site=…（lib/app-screens/serve.ts）
import { hpRegistry } from '@/lib/app-screens/hp';
import { serveOp } from '@/lib/app-screens/serve';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ op: string }> };
const run = async (req: Request, { params }: Ctx) => serveOp(req, hpRegistry, (await params).op);
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
