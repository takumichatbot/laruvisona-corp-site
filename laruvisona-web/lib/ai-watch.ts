/*
  AI のモデルの見張り（起動のあとと、6 時間ごと。/api/cron/config-check から）。2026-12-22
  ・AI の会社は、モデルを終わらせることがある。Imagen 4 が 2026-08-17 に終わったことに気づかず、AI で写真を作る機能が止まったままだった。
    使っているモデルがまだあるかを、名前を引くだけの口（お金はかからない）で確かめ、無くなっていたら運営へ知らせる
  ・deep：本当に 1 回ずつ頼んでみる（写真 1 枚と短い文。合わせて 7 円ほど）。モデルや呼び方を替えたときに、LARUHP_AI_DEEP_CHECK=1 で起動して 1 回だけ行う
*/
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { askClaude, CLAUDE_FAST, CLAUDE_WRITER, claudeText } from './ai-claude';
import { askGemini, GEMINI_IMAGE, GEMINI_TEXT, makePicture } from './gemini';

type Env = NodeJS.ProcessEnv;
export type Alive = 'ok' | 'gone' | 'unknown' | 'off';

const geminiKey = (env: Env) => env.GEMINI_API_KEY || env.GOOGLE_AI_API_KEY || '';

/** 使っているモデルが、まだあるか。gone：無くなった・unknown：確かめられなかった（鍵・通信の問題）・off：鍵が無い */
export async function aiModels(env: Env = process.env, get: typeof fetch = fetch): Promise<Record<string, Alive>> {
  const look = async (url: string, headers: Record<string, string>): Promise<Alive> => {
    try { const r = await get(url, { headers, signal: AbortSignal.timeout(15_000) }); return r.ok ? 'ok' : r.status === 404 ? 'gone' : 'unknown'; } catch { return 'unknown'; }
  };
  const base = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
  const claude = (m: string) => (env.ANTHROPIC_API_KEY ? look(`${base}/v1/models/${m}`, { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }) : Promise.resolve<Alive>('off'));
  const gem = (m: string) => (geminiKey(env) ? look(`https://generativelanguage.googleapis.com/v1beta/models/${m}`, { 'x-goog-api-key': geminiKey(env) }) : Promise.resolve<Alive>('off'));
  const names = [CLAUDE_FAST, CLAUDE_WRITER, GEMINI_TEXT, GEMINI_IMAGE];
  const got = await Promise.all([claude(CLAUDE_FAST), claude(CLAUDE_WRITER), gem(GEMINI_TEXT), gem(GEMINI_IMAGE)]);
  return Object.fromEntries(names.map((n, i) => [n, got[i]]));
}

/** 本当に 1 回ずつ頼む。答えの中身は返さない（長さ・大きさ・かかった時間だけ） */
export async function aiDeepCheck(env: Env = process.env): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const run = async (name: string, fn: () => Promise<string>) => {
    const t = Date.now();
    try { out[name] = `ok ${await fn()} ${Date.now() - t}ms`; } catch (e) { out[name] = `NG ${(e as { status?: number })?.status ?? ''} ${(e as Error)?.message?.slice(0, 120) ?? ''}`.trim(); }
  };
  const ask = async (model: string, max_tokens: number) => {
    const m = await askClaude(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 40_000, maxRetries: 0 }), { model, max_tokens, messages: [{ role: 'user', content: '次の JSON だけを返してください：{"ok":true}' }] });
    if (!/"ok"\s*:\s*true/.test(claudeText(m))) throw new Error(`答えの形が違う（${m.stop_reason}）`);
    return `${m.model} out=${m.usage?.output_tokens ?? '?'}`;
  };
  if (env.ANTHROPIC_API_KEY) await Promise.all([run('claudeFast', () => ask(CLAUDE_FAST, 100)), run('claudeWriter', () => ask(CLAUDE_WRITER, 2000))]);
  const key = geminiKey(env);
  if (key) {
    await run('geminiText', async () => { const t = await askGemini('次の JSON だけを返してください：{"ok":true}', key); if (!/"ok"\s*:\s*true/.test(t)) throw new Error('答えの形が違う'); return `chars=${t.length}`; });
    await run('geminiImage', async () => {
      const p = await makePicture('A small bright cafe interior with wooden tables, natural light, no people, no text.', '16:9', key);
      if (!p.ok) throw new Error(`${p.reason} ${p.status}`);
      const m = await sharp(p.bytes).metadata();
      return `${p.model} ${m.width}x${m.height} ${p.mime} ${Math.round(p.bytes.length / 1024)}KB`;
    });
  }
  return out;
}
