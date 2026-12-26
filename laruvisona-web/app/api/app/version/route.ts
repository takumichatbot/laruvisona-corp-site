import { NextResponse } from 'next/server';
import { APP_VERSIONS } from '@/lib/app-version';

/** LARU アプリの、いまの版（ログインは要らない。会社・人の中身は何も返さない）。説明は lib/app-version.ts */
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(APP_VERSIONS, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
