import sharp from 'sharp';
import { getGeminiKey, getAdminStorage } from '@/lib/imagen';
import { HERO_VIDEO_PATH, buildHeroVideoPrompt, buildShowcaseVideoPrompt, videoStoragePath } from '@/lib/veo-prompt';
import { storageFrom } from '@/lib/storage';

// Google Veo 3.1 での短尺ループ動画の生成＋Supabase Storage保存。
//
// 用途は業種別ショーケースの「雰囲気」だけ。数秒・無音・ループ前提で使う。
// 画像ライブラリ(Imagen)と同じ鍵・同じバケットを使い、絵作りも既存のヒーロー画像を
// 種にする（image-to-video）ので、静止画と動画で絵柄がちぐはぐにならない。
//
// 重要: 生成は遅く（数十秒〜数分）、画像より一桁高い。
// 表示のたびに生成する自己修復方式にはせず、管理画面から明示的に作って貯める。

export { buildShowcaseVideoPrompt, videoStoragePath, buildHeroVideoPrompt, HERO_VIDEO_PATH };

const VEO_MODEL = 'veo-3.1-generate-preview';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface VeoOperation {
  name?: string;
  done?: boolean;
  error?: { message?: string };
  response?: {
    generateVideoResponse?: {
      generatedSamples?: { video?: { uri?: string } }[];
    };
  };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * 1本生成して Storage に保存し、公開URLを返す。失敗時は理由つきで返す（例外は投げない）。
 * seedImageUrl を渡すと image-to-video になり、既存のヒーロー画像の絵柄を引き継ぐ。
 */
export async function generateVeoToStorage(opts: {
  industry: string;
  /** 指定するとこのプロンプト・保存先で作る（LPヒーローなど業種以外の用途） */
  promptOverride?: string;
  storagePathOverride?: string;
  seedImageUrl?: string | null;
  durationSeconds?: '4' | '6' | '8';
  /** 既定は 1080p。APIが受け付けない場合は自動で外して720pにフォールバックする */
  resolution?: '720p' | '1080p';
  maxWaitMs?: number;
  model?: string;
}): Promise<{ url: string | null; reason?: string; detail?: string; usedSeed?: boolean; usedResolution?: string }> {
  const apiKey = getGeminiKey();
  if (!apiKey) return { url: null, reason: 'no_api_key' };

  const duration = opts.durationSeconds || '4';
  // 解像度を指定しないと 720p になる。LPのファーストビューは横幅いっぱいに
  // 引き伸ばすので、720p だと細い線やグラデーションの粗が出る。既定を1080pにする。
  const wantResolution = opts.resolution || '1080p';
  const maxWait = opts.maxWaitMs ?? 4 * 60 * 1000;

  // 種画像（Imagenで作ったヒーロー）を JPEG にして渡す。webp のままだと受け付けない。
  let image: { bytesBase64Encoded: string; mimeType: string } | undefined;
  if (opts.seedImageUrl) {
    try {
      const res = await fetch(opts.seedImageUrl);
      if (res.ok) {
        const jpeg = await sharp(Buffer.from(await res.arrayBuffer()))
          .resize({ width: 1280, height: 720, fit: 'cover' })
          .jpeg({ quality: 90 })
          .toBuffer();
        // predictLongRunning は inlineData を受け付けない（あれは generateContent 用）。
        image = { bytesBase64Encoded: jpeg.toString('base64'), mimeType: 'image/jpeg' };
      }
    } catch {
      // 種画像が取れなくても text-to-video で続行する
    }
  }

  // 1) 生成を開始（長時間処理なので即座に operation 名が返る）
  const model = opts.model || VEO_MODEL;
  const startOnce = async (withImage: boolean, withResolution: boolean) =>
    fetch(`${API_BASE}/models/${model}:predictLongRunning?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: opts.promptOverride || buildShowcaseVideoPrompt(opts.industry), ...(withImage && image ? { image } : {}) }],
        parameters: {
          aspectRatio: '16:9',
          durationSeconds: Number(duration),
          ...(withResolution ? { resolution: wantResolution } : {}),
        },
      }),
    });

  let opName: string;
  let usedSeed = !!image;
  let usedResolution: string = wantResolution;
  try {
    let start = await startOnce(true, true);

    // 解像度の指定が通らないモデル/プランなら、指定を外して720pで作り直す。
    // 画質より「1本できること」を優先する。
    if (!start.ok) {
      const body = await start.text().catch(() => '');
      if (start.status === 400 && /resolution/i.test(body)) {
        usedResolution = '720p (resolution 指定が拒否された)';
        start = await startOnce(true, false);
      } else if (start.status === 400 && image && /image|inlineData|bytesBase64Encoded/i.test(body)) {
        // 種画像が原因で弾かれたなら、画像なしで一度だけ作り直す。
        // 絵柄の一致より「動画が1本できること」を優先する。
        usedSeed = false;
        start = await startOnce(false, true);
      } else {
        return {
          url: null, reason: `start_failed_${start.status}`,
          detail: body.replace(/key=[^&"\s]+/g, 'key=***').slice(0, 500),
        };
      }
    }

    // 解像度を外した結果まだ種画像で落ちる場合の、もう一段のフォールバック
    if (!start.ok && image) {
      const body = await start.text().catch(() => '');
      if (start.status === 400 && /image|inlineData|bytesBase64Encoded/i.test(body)) {
        usedSeed = false;
        start = await startOnce(false, usedResolution === wantResolution);
      } else {
        return {
          url: null, reason: `start_failed_${start.status}`,
          detail: body.replace(/key=[^&"\s]+/g, 'key=***').slice(0, 500),
        };
      }
    }
    if (!start.ok) {
      const body = (await start.text().catch(() => '')).replace(/key=[^&"\s]+/g, 'key=***').slice(0, 500);
      return { url: null, reason: `start_failed_${start.status}`, detail: body };
    }
    const op = await start.json() as VeoOperation;
    if (!op.name) return { url: null, reason: 'no_operation_name' };
    opName = op.name;
  } catch {
    return { url: null, reason: 'start_error' };
  }

  // 2) 完了まで待つ
  const deadline = Date.now() + maxWait;
  let videoUri: string | undefined;
  while (Date.now() < deadline) {
    await sleep(10000);
    try {
      const res = await fetch(`${API_BASE}/${opName}?key=${apiKey}`);
      if (!res.ok) continue;
      const op = await res.json() as VeoOperation;
      if (op.error?.message) {
        // 何で落ちたのかを残す（安全フィルタ・入力画像の拒否などは本文にしか出ない）
        return { url: null, reason: 'generation_error', detail: op.error.message.slice(0, 500) };
      }
      if (!op.done) continue;
      videoUri = op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
      break;
    } catch {
      // 一時的な失敗は次の巡回で拾う
    }
  }
  if (!videoUri) return { url: null, reason: 'timeout_or_no_uri' };

  // 3) 取得して保存。生成物はGoogle側に2日しか残らないので、必ず自前に置く。
  try {
    const dl = await fetch(videoUri, { headers: { 'x-goog-api-key': apiKey } });
    if (!dl.ok) return { url: null, reason: `download_failed_${dl.status}` };
    const mp4 = Buffer.from(await dl.arrayBuffer());

    const admin = getAdminStorage();
    const path = opts.storagePathOverride || videoStoragePath(opts.industry);
    const { error } = await storageFrom(admin, 'site-images')
      .upload(path, mp4, { contentType: 'video/mp4', upsert: true });
    if (error) return { url: null, reason: 'storage_upload_failed' };
    return { url: storageFrom(admin, 'site-images').getPublicUrl(path).data.publicUrl, usedSeed, usedResolution };
  } catch {
    return { url: null, reason: 'download_error' };
  }
}


/** この鍵で使えるモデル名の一覧。Veo のモデルIDを実地で確認するための診断用。 */
export async function listAvailableModels(): Promise<{ models: string[] } | { error: string }> {
  const apiKey = getGeminiKey();
  if (!apiKey) return { error: 'no_api_key' };
  try {
    const res = await fetch(`${API_BASE}/models?key=${apiKey}&pageSize=200`);
    if (!res.ok) return { error: `list_failed_${res.status}` };
    const data = await res.json() as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
    return {
      models: (data.models || [])
        .filter(m => /veo|video/i.test(m.name || '') || (m.supportedGenerationMethods || []).includes('predictLongRunning'))
        .map(m => `${m.name} [${(m.supportedGenerationMethods || []).join(',')}]`),
    };
  } catch {
    return { error: 'list_error' };
  }
}
