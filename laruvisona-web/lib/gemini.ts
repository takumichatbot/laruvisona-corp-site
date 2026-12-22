/*
  Google の Gemini の呼び方（写真を作る・文を読み取る）を 1 か所に。2026-12-22
  ・写真：gemini-nano-banana-2.1。前に使っていた Imagen 4 は 2026-08-17 に終わり、AI で写真を作る機能が動かなくなっていた
    （https://ai.google.dev/gemini-api/docs/deprecations）。今のすすめの口は interactions（https://ai.google.dev/gemini-api/docs/image-generation）
  ・文：gemini-3.8-flash（前は gemini-2.5-flash。今は、前から使っている人だけに開いている）
  ・頼んだ文と答えを Google に置かない（store: false。何もしないと 55 日残る）
  ・モデルが使えない・頼み方を断られたときは、次の呼び方・次のモデルで試す。混み合っているときは、そう返す
  ・鍵は見出し（x-goog-api-key）で渡す。URL・記録には入れない
*/
export const GEMINI_IMAGE = 'gemini-nano-banana-2.1';
export const GEMINI_IMAGE_BEFORE = 'gemini-3.1-flash-lite-image';
export const GEMINI_TEXT = 'gemini-3.8-flash';
export const GEMINI_TEXT_BEFORE = 'gemini-2.5-flash';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
/** interactions の答えの形の版（@google/genai 2.10 と同じ） */
const REVISION = '2026-05-20';
/** 1 枚の値段の見込み（円）：1K で 0.034 ドルほど＋頼む文 */
export const GEMINI_IMAGE_YEN = 7;

export type Aspect = '16:9' | '4:3' | '1:1' | '3:4';
export type Picture = { ok: true; bytes: Buffer; mime: string; model: string } | { ok: false; reason: 'busy' | 'refused' | 'failed'; status: number };

type Json = Record<string, unknown>;
type Get = typeof fetch;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** interactions の答えの、いちばん新しい写真 */
function fromSteps(j: Json): { data: string; mime: string } | null {
  for (const step of [...list(j.steps)].reverse()) {
    if (obj(step)?.type !== 'model_output') continue;
    for (const c of [...list(obj(step)?.content)].reverse()) {
      const x = obj(c);
      if (x?.type === 'image' && typeof x.data === 'string' && x.data) return { data: x.data, mime: typeof x.mime_type === 'string' ? x.mime_type : 'image/jpeg' };
    }
  }
  return null;
}
/** generateContent の答えの写真 */
function fromCandidates(j: Json): { data: string; mime: string } | null {
  for (const c of list(j.candidates)) for (const p of list(obj(obj(c)?.content)?.parts)) {
    const d = obj(obj(p)?.inlineData);
    if (typeof d?.data === 'string' && d.data) return { data: d.data, mime: typeof d.mimeType === 'string' ? d.mimeType : 'image/png' };
  }
  return null;
}
const BLOCKED = /safety|prohibited|blocked|image_other|content_blocked/i;

async function call(get: Get, key: string, path: string, body: Json, waitMs: number): Promise<{ status: number; json: Json; blocked: boolean }> {
  const r = await get(`${BASE}/${path}`, {
    method: 'POST', signal: AbortSignal.timeout(waitMs), body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Api-Revision': REVISION, 'x-goog-api-key': key },
  });
  const json = obj(await r.json().catch(() => null)) ?? {};
  const err = obj(json.error);
  const feedback = obj(json.promptFeedback);
  const finish = list(json.candidates).map((c) => String(obj(c)?.finishReason ?? '')).join(' ');
  const blocked = BLOCKED.test(`${err?.code ?? ''} ${err?.status ?? ''} ${feedback?.blockReason ?? ''} ${finish}`) || (!r.ok && BLOCKED.test(String(err?.message ?? '')));
  return { status: r.status, json, blocked };
}

/** 写真を 1 枚作る */
export async function makePicture(prompt: string, aspect: Aspect, key: string, o: { get?: Get; waitMs?: number } = {}): Promise<Picture> {
  const get = o.get ?? fetch, waitMs = o.waitMs ?? 55_000;
  const viaSteps = (model: string) => () => call(get, key, 'interactions', { model, input: [{ type: 'text', text: prompt }], response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: aspect, image_size: '1K' }, store: false }, waitMs)
    .then((r) => ({ ...r, found: fromSteps(r.json), model }));
  const viaContent = (model: string) => () => call(get, key, `models/${model}:generateContent`, { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } } }, waitMs)
    .then((r) => ({ ...r, found: fromCandidates(r.json), model }));
  let last = 0;
  for (const ask of [viaSteps(GEMINI_IMAGE), viaContent(GEMINI_IMAGE), viaSteps(GEMINI_IMAGE_BEFORE), viaContent(GEMINI_IMAGE_BEFORE)]) {
    let r: Awaited<ReturnType<typeof ask>>;
    try { r = await ask(); } catch (e) { console.error('[gemini] 写真を作れませんでした', (e as Error)?.name); return { ok: false, reason: (e as Error)?.name === 'TimeoutError' ? 'busy' : 'failed', status: 0 }; }
    if (r.found) return { ok: true, bytes: Buffer.from(r.found.data, 'base64'), mime: r.found.mime, model: r.model };
    last = r.status;
    if (r.blocked) return { ok: false, reason: 'refused', status: r.status };
    if (r.status === 429 || r.status >= 500) return { ok: false, reason: 'busy', status: r.status };
    if (r.status === 401 || r.status === 403) break;   // 鍵の問題：モデルを替えても同じ
    console.error('[gemini] この呼び方では作れなかったので、次を試します', r.model, r.status, String(obj(r.json.error)?.message ?? obj(r.json.error)?.code ?? '').slice(0, 160));
  }
  console.error('[gemini] 写真を作れませんでした', last);
  return { ok: false, reason: 'failed', status: last };
}

/** 文を読み取らせる（答えの文だけを返す）。作れなければ throw */
export async function askGemini(prompt: string, key: string, o: { get?: Get; waitMs?: number } = {}): Promise<string> {
  const get = o.get ?? fetch, waitMs = o.waitMs ?? 45_000;
  let status = 0;
  // 考える時間は短く（low）。その指定を受けないときは、指定なしで。それもだめなら、前のモデルで
  for (const [model, light] of [[GEMINI_TEXT, true], [GEMINI_TEXT, false], [GEMINI_TEXT_BEFORE, false]] as const) {
    const r = await call(get, key, `models/${model}:generateContent`, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      ...(light ? { generationConfig: { thinkingConfig: { thinkingLevel: 'low' } } } : {}),
    }, waitMs);
    const text = list(r.json.candidates).flatMap((c) => list(obj(obj(c)?.content)?.parts)).map((p) => (obj(p)?.thought === true ? '' : String(obj(p)?.text ?? ''))).join('').trim();
    if (text) return text;
    status = r.status;
    if (r.status !== 400 && r.status !== 404) break;
    console.error('[gemini] このモデルでは読めなかったので、次を試します', model, r.status, String(obj(r.json.error)?.message ?? '').slice(0, 160));
  }
  throw new Error(`gemini_text_${status}`);
}
