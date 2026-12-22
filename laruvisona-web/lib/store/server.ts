// アプリ内課金の route が共通で使うもの（窓口の依存・ストアの確かめの設定・答えの形）。2026-12-16
import { NextResponse } from 'next/server';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { sandboxCompaniesFromEnv, type GatewayDeps } from './gateway';

/** LARU アカウントの形で、新しい DB があるときだけ。無ければ null（route は 404） */
export function gatewayDepsFromEnv(env: NodeJS.ProcessEnv = process.env): GatewayDeps | null {
  if (accountModeOrInvalid(env) !== 'larubot') return null;
  const cfg = postgrestConfigFromEnv(env);
  if (!cfg) return null;
  return { db: serviceDb(cfg), larubot: hpServerClientFromEnv(env), sandboxCompanies: sandboxCompaniesFromEnv(env) };
}

export const notFound = () => new Response(null, { status: 404 });
export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** 本文を JSON で読む（大きすぎるもの・形の違うものは null） */
export async function readJson(req: Request, max = 64_000): Promise<Record<string, unknown> | null> {
  const text = await req.text().catch(() => '');
  if (!text || text.length > max) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
