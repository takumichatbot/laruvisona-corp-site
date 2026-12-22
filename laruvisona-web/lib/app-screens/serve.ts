/*
  アプリの画面の口の本体（/api/app/screens/{screen}・/api/app/do/{op}）。2026-12-17
  ・だれが・どの会社として、は今までどおり hpContext()（アプリは Authorization: Bearer）
  ・答えの形は、larubot の口と同じ：画面の記述、または { message, screen, open }。
    断りは { error, error_description, fields } と HTTP の状態（アプリの src/laru-screens.ts が読む形）
*/
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal } from '@/lib/hp-account/scope';
import { createInternalApi } from './internal-api';
import type { Env, Registry } from './registry';
import { AppFail, type Values } from './wire';

const KEY = /^[A-Za-z0-9_.-]{1,60}$/;
const noStore = { 'Cache-Control': 'no-store' };

function failResponse(e: unknown): Response {
  if (e instanceof AppFail) {
    return NextResponse.json({
      error: e.extra.code ?? (e.status === 400 ? 'invalid_request' : e.status === 403 ? 'forbidden' : e.status === 404 ? 'not_found' : e.status === 409 ? 'conflict' : 'unavailable'),
      error_description: e.description,
      ...(e.extra.fields ? { fields: e.extra.fields } : {}),
    }, { status: e.status, headers: noStore });
  }
  console.error('[app-screens] 画面の記述を作れませんでした', e);
  return NextResponse.json({ error: 'server_error', error_description: 'いまは、表示できませんでした。時間をおいて、もう一度お試しください。' }, { status: 503, headers: noStore });
}

/** 今ある API の断り（{ error, code }）を、アプリが読む形（error_description）にも入れて返す */
async function asAppRefusal(res: Response): Promise<Response> {
  const d = await res.clone().json().catch(() => null) as { error?: unknown; code?: unknown } | null;
  const text = d && typeof d.error === 'string' && /[\u3040-\u30ff\u4e00-\u9fff]/.test(d.error) ? d.error : '';
  return NextResponse.json({ ...(d ?? {}), error: typeof d?.code === 'string' ? d.code : 'forbidden', ...(text ? { error_description: text } : {}) }, { status: res.status, headers: noStore });
}

async function envOf(req: Request): Promise<{ ok: true; env: Env } | { ok: false; response: Response }> {
  const c = await hpContext();
  if (!c.ok) return c;
  const { ctx } = c;
  const noCompany = companyRefusal(ctx.scope);
  if (noCompany) return { ok: false, response: await asAppRefusal(noCompany) };
  const params: Record<string, string> = {};
  for (const [k, v] of new URL(req.url).searchParams) if (KEY.test(k) && !(k in params)) params[k] = v.slice(0, 2000);
  const cid = ctx.scope.mode === 'larubot' ? ctx.scope.cid : null;
  return { ok: true, env: { api: createInternalApi(req, { cid }), ctx, params, now: new Date(), ver: screensVersion(req.headers.get('x-laruhp-client')) } };
}

export async function serveScreen(req: Request, registry: Registry, name: string): Promise<Response> {
  const r = await envOf(req);
  if (!r.ok) return r.response;
  try { return NextResponse.json(await registry.screen(name, r.env), { headers: noStore }); }
  catch (e) { return failResponse(e); }
}

const MAX_BODY = 1_000_000;
async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) throw new AppFail(413, '送る内容が大きすぎます。');
  const text = await req.text();
  if (text.length > MAX_BODY) throw new AppFail(413, '送る内容が大きすぎます。');
  if (!text.trim()) return {};
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new AppFail(400, '送る内容を読めませんでした。'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new AppFail(400, '送る内容を読めませんでした。');
  return v as Record<string, unknown>;
}

export async function serveOp(req: Request, registry: Registry, name: string): Promise<Response> {
  const r = await envOf(req);
  if (!r.ok) return r.response;
  // 書き込み：画面を描いたときの会社が、いまの会社と違えば断る（各 API も同じ確かめをするが、先に、分かる言葉で断る）
  const changed = companyChangedRefusal(req, r.env.ctx.scope);
  if (changed) return asAppRefusal(changed);
  try {
    const body = await readBody(req);
    const values = body.values && typeof body.values === 'object' && !Array.isArray(body.values) ? body.values as Values : {};
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string' && x.length <= 300).slice(0, 200) : [];
    const done = await registry.run(name, req.method.toUpperCase(), { ...r.env, values, ids, body });
    return NextResponse.json(done, { headers: noStore });
  } catch (e) { return failResponse(e); }
}

/**
 * アプリが分かる「画面の記述」の版（X-LARUHP-Client: app; screens=2）。書いていないアプリは 1。
 * 2：送る前の確かめ（submit.confirm）・終わったら戻る（back）・入力を変えたときの文（unsaved）・ヒートマップの部品（heat）
 * 古いアプリには、確かめなしで動いてしまう操作（メールの一斉送信）を出さない
 */
export function screensVersion(header: string | null): number {
  const m = /(?:^|;)\s*screens=(\d{1,3})\s*(?:;|$)/.exec(header ?? '');
  return m ? Math.max(1, Number(m[1])) : 1;
}
