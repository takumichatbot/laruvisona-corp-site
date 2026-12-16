// アプリの画面の記述（HP）。GET /api/app/screens/{screen}?site=…（lib/app-screens/serve.ts）
import { hpRegistry } from '@/lib/app-screens/hp';
import { serveScreen } from '@/lib/app-screens/serve';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ screen: string }> }) {
  return serveScreen(req, hpRegistry, (await params).screen);
}
