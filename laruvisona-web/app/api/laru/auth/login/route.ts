// Web のログインを始める（ブラウザの管理画面だけ。アプリはアプリの中で完結するログイン）。本体は lib/hp-account/web-routes.ts
import { loginStart } from '@/lib/hp-account/web-routes';

export const dynamic = 'force-dynamic';
export async function GET(req: Request) { return loginStart(req); }
