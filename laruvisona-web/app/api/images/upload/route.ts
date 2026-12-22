import { NextResponse } from 'next/server';
import { createClient as createAdminClient, type SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { claimBuilderUsage } from '@/lib/ai-access';
// DBの生メッセージ（テーブル名・列名・制約名）をそのまま返さない
import { safeErrorMessage } from '@/lib/api-error';
import { IMAGE_BUCKET, refuseWhileDeleting } from '@/lib/account-deletion';
import { companyImageFolder, storageFrom, type BucketApi } from '@/lib/storage';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { builderAccessRefusal, freeUploadRefusal } from '@/lib/hp-account/plan';

function getAdminStorage() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const user = ctx.user;
  const laru = ctx.scope.mode === 'larubot';
  // LARU アカウント：写真を置くのはサイトの編集（admin と member）。置き場所は、サーバーの設定（LARUHP_STORAGE）で決めた所だけ（lib/storage.ts の storageFrom）
  const refused = laru ? (siteWriteRefusal(ctx.scope) ?? companyRefusal(ctx.scope)) : null;
  if (refused) return refused;
  const admin = laru ? null : getAdminStorage();
  let bucket: BucketApi;
  try { bucket = storageFrom(admin, IMAGE_BUCKET); }
  catch (e) {
    console.error('[images/upload] 写真の置き場所の設定がありません（LARUHP_STORAGE）', (e as Error)?.message);
    return NextResponse.json({ error: '写真を置けません。少し時間をおいてもう一度お試しください' }, { status: 503 });
  }
  const denied = await builderAccessRefusal(ctx);
  if (denied) return denied;
  // アカウントの削除中は受け付けない（消している写真の置き場所に、新しい写真を置かせない。lib/account-deletion.ts）
  // LARU アカウントの削除は larubot が行う（会社の削除の知らせ）。HP の削除の流れは今の形だけ
  if (!laru) {
    const deleting = await refuseWhileDeleting(getAdminStorage(), user.id, '写真を追加');
    if (deleting) return deleting;
  }

  // multipart を全部読み込む前に、宣言サイズで打ち切る。
  // file.size を見るのは formData() のあと＝すでにメモリに載せたあとなので、
  // 大きな本文を並べて投げられるとサイズ判定に届く前に落ちる。
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > 12_000_000) {
    return NextResponse.json({ error: 'ファイルサイズは10MB以下にしてください' }, { status: 413 });
  }
  const formData = await req.formData();
  const file = formData.get('file') as File | null;
  if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 });

  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const allowed = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'];
  if (!allowed.includes(ext)) {
    return NextResponse.json({ error: 'サポートされていないファイル形式です' }, { status: 400 });
  }
  if (file.size > 10 * 1024 * 1024) {
    return NextResponse.json({ error: 'ファイルサイズは10MB以下にしてください' }, { status: 400 });
  }
  const limited = await claimBuilderUsage(ctx.db as unknown as SupabaseClient, 'image-upload', 30);
  if (limited) return limited;
  // LARU アカウントの形の無料の会社は、会社の月の枚数（lib/hp-account/usage-budget.ts）からも取る
  const freeLimited = await freeUploadRefusal(ctx);
  if (freeLimited) return freeLimited;

  const input = Buffer.from(await file.arrayBuffer());

  // Verify file magic bytes (first 12 bytes)
  const MAGIC: Array<{ bytes: number[]; mask?: number[] }> = [
    { bytes: [0xff, 0xd8, 0xff] },                          // JPEG
    { bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }, // PNG
    { bytes: [0x47, 0x49, 0x46] },                          // GIF
    { bytes: [0x52, 0x49, 0x46, 0x46] },                    // WebP (RIFF)
  ];
  const isValidMagic = MAGIC.some(m => m.bytes.every((b, i) => input[i] === b));
  // AVIF starts with 'ftyp' at offset 4
  const isAvif = input[4] === 0x66 && input[5] === 0x74 && input[6] === 0x79 && input[7] === 0x70;
  if (!isValidMagic && !isAvif) {
    return NextResponse.json({ error: 'ファイルの形式が正しくありません' }, { status: 400 });
  }

  let buffer: Buffer;
  let contentType: string;
  let uploadExt: string;

  if (ext === 'gif') {
    // Keep GIFs as-is (animation)
    buffer = input;
    contentType = 'image/gif';
    uploadExt = 'gif';
  } else {
    // Convert to WebP with quality 85, fit inside 2000×2000px (prevents memory explosion from tall images)
    // rotate()：写真の向き（EXIF Orientation）を画素に反映してから縮める。WebP にすると向きの情報は残らないため、
    // これが無いと、スマホで縦に撮った写真が横向きで保存されていた（2026-11-08）
    buffer = await sharp(input)
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
    contentType = 'image/webp';
    uploadExt = 'webp';
  }

  // 置き場所：今の形は人ごと（user.id/）、LARU アカウントの形は会社ごと（company/<cid>/。会社の削除で片付ける単位）
  const folder = ctx.scope.mode === 'larubot' ? companyImageFolder(ctx.scope.cid ?? '') : user.id;
  const path = `${folder}/${Date.now()}.${uploadExt}`;

  const { error } = await bucket.upload(path, buffer, { contentType, upsert: false });

  if (error) {
    console.error('[images/upload] 写真を置けませんでした', error.message);
    return NextResponse.json({ error: safeErrorMessage(error, '処理できませんでした') }, { status: 500 });
  }

  // 置いている間に削除が始まっていた（または終わっていた）ら、置いた写真を消して断る。
  // 削除の片付け（写真の削除・最後の片付け）と入れ違いになって、写真だけが残るのを防ぐ（lib/account-deletion.ts）
  const late = admin ? await refuseWhileDeleting(admin, user.id, '写真を追加') : null;
  if (late) {
    const undo = await bucket.remove([path]);
    if (undo.error || !undo.data?.length) console.error('[account-delete] 削除中に置かれた写真を消せませんでした（運用で片付ける）', path);
    return late;
  }

  const { data: { publicUrl } } = bucket.getPublicUrl(path);

  return NextResponse.json({ url: publicUrl });
}
