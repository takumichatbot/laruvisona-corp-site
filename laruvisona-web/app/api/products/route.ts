import { NextResponse } from 'next/server';
import { hpContext, type HpDb } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteOwner, siteWriteRefusal, type SiteOwner } from '@/lib/hp-account/scope';
import { parseNewProduct, readStoredProducts, validProductId, type StoredProduct } from '@/lib/product-contract';
import { validOrderId } from '@/lib/order-contract';
import { readContactBody } from '@/lib/contact-contract';

const databaseError = () => NextResponse.json(
  { error: '商品情報を保存できませんでした', code: 'database_error' },
  { status: 503 },
);

type Client = HpDb;

/**
 * 商品の画像（1 枚）。https の URL だけ。undefined＝変えない・null や空＝外す。
 * 画像は /api/images/upload で上げたものの URL を受ける（公開のショップと Stripe の決済画面に出る）
 */
function productImage(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2_048) throw new Error('画像を確認してください');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('画像を確認してください'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('画像を確認してください');
  return url.toString();
}

async function ownedSite(supabase: Client, siteId: string, owner: SiteOwner) {
  return supabase.from('sites').select('id,settings_json,updated_at').eq('id', siteId).eq(owner.column, owner.value).maybeSingle();
}

async function changeProducts(
  supabase: Client,
  siteId: string,
  owner: SiteOwner,
  change: (products: StoredProduct[]) => StoredProduct[] | null,
) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await ownedSite(supabase, siteId, owner);
    if (current.error) return databaseError();
    if (!current.data) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
    let products: StoredProduct[];
    try { products = readStoredProducts((current.data.settings_json as Record<string, unknown> | null)?.products); }
    catch { return databaseError(); }
    const next = change(products);
    if (!next) return NextResponse.json({ error: '商品が見つかりません' }, { status: 404 });
    const settings = { ...((current.data.settings_json as Record<string, unknown>) || {}), products: next };
    const saved = await supabase
      .from('sites')
      .update({ settings_json: settings })
      .eq('id', siteId)
      .eq(owner.column, owner.value)
      .eq('updated_at', current.data.updated_at)
      .select('id')
      .maybeSingle();
    if (saved.error) return databaseError();
    if (saved.data) return NextResponse.json({ products: next });
  }
  return NextResponse.json({ error: '別の画面で商品が変更されています。読み直してください' }, { status: 409 });
}

// 今の形は Supabase のログイン、LARU アカウントの形は larubot のトークン（lib/hp-account/context.ts）。
// 商品は、読むのは会社の人なら誰でも、変えるのは admin と member（画面を描いたときの会社が違えば 409）
async function authenticated(req: Request, write: boolean): Promise<{ response: Response } | { supabase: Client; owner: SiteOwner }> {
  const c = await hpContext();
  if (!c.ok) return { response: c.response };
  const refused = write ? (siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope)) : companyRefusal(c.ctx.scope);
  if (refused) return { response: refused };
  return { supabase: c.ctx.db, owner: siteOwner(c.ctx.scope) };
}

export async function GET(req: Request) {
  const a = await authenticated(req, false);
  if ('response' in a) return a.response;
  const { supabase, owner } = a;
  const siteId = new URL(req.url).searchParams.get('siteId');
  if (!validOrderId(siteId)) return NextResponse.json({ error: 'サイトを確認してください' }, { status: 400 });
  const current = await ownedSite(supabase, siteId, owner);
  if (current.error) return databaseError();
  if (!current.data) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  try {
    const settings = (current.data.settings_json as Record<string, unknown>) || {};
    return NextResponse.json({ products: readStoredProducts(settings.products), collectShipping: settings.shopCollectShipping === true });
  } catch { return databaseError(); }
}

export async function POST(req: Request) {
  const a = await authenticated(req, true);
  if ('response' in a) return a.response;
  const { supabase, owner } = a;
  let input: Record<string, unknown>;
  let product: StoredProduct;
  try {
    input = await readContactBody(req);
    if (!validOrderId(input.siteId)) throw new Error('サイトを確認してください');
    const image = productImage(input.image);
    product = { id: crypto.randomUUID(), ...parseNewProduct(input), ...(image ? { images: [image] } : {}), createdAt: new Date().toISOString() };
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  const response = await changeProducts(supabase, input.siteId as string, owner, products => {
    if (products.length >= 500) throw new Error('商品は500件までです');
    return [product, ...products];
  }).catch(error => NextResponse.json({ error: (error as Error).message }, { status: 400 }));
  if (!response.ok) return response;
  return NextResponse.json({ product });
}

// PATCH：{ active } は販売の切り替え（今まで通り）。{ product, image? } は中身の編集（名前・説明・価格・在庫・カテゴリ・選択肢・画像）。
// 編集では id・登録日・販売中かどうかは変えない。画像は、送られたときだけ変える（null で外す）
export async function PATCH(req: Request) {
  const a = await authenticated(req, true);
  if ('response' in a) return a.response;
  const { supabase, owner } = a;
  const url = new URL(req.url);
  const siteId = url.searchParams.get('siteId');
  const productId = url.searchParams.get('productId');
  let change: { active: boolean } | { product: Omit<StoredProduct, 'id' | 'createdAt'>; image: string | null | undefined };
  try {
    const body = await readContactBody(req, 50_000);
    if (!validOrderId(siteId) || !validProductId(productId)) throw new Error('商品を確認してください');
    if (body.product !== undefined) {
      if (Object.keys(body).some(key => key !== 'product' && key !== 'image')) throw new Error('商品を確認してください');
      change = { product: parseNewProduct(body.product), image: productImage(body.image) };
    } else if (typeof body.active === 'boolean') {
      change = { active: body.active };
    } else throw new Error('商品を確認してください');
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  let saved: StoredProduct | null = null;
  const response = await changeProducts(supabase, siteId, owner, products => {
    const index = products.findIndex(product => product.id === productId);
    if (index < 0) return null;
    const next = [...products];
    const cur = next[index];
    if ('active' in change) next[index] = { ...cur, active: change.active };
    else {
      next[index] = {
        ...change.product,
        id: cur.id,
        createdAt: cur.createdAt,
        active: cur.active,
        images: change.image === undefined ? (Array.isArray(cur.images) ? cur.images : []) : change.image ? [change.image] : [],
      };
    }
    saved = next[index];
    return next;
  });
  if (!response.ok) return response;
  if ('active' in change) return NextResponse.json({ product: { id: productId, active: change.active } });
  return NextResponse.json({ product: saved });
}

export async function DELETE(req: Request) {
  const a = await authenticated(req, true);
  if ('response' in a) return a.response;
  const { supabase, owner } = a;
  const url = new URL(req.url);
  const siteId = url.searchParams.get('siteId');
  const productId = url.searchParams.get('productId');
  if (!validOrderId(siteId) || !validProductId(productId)) return NextResponse.json({ error: '商品を確認してください' }, { status: 400 });
  const response = await changeProducts(supabase, siteId, owner, products => {
    const next = products.filter(product => product.id !== productId);
    return next.length === products.length ? null : next;
  });
  if (!response.ok) return response;
  return NextResponse.json({ ok: true });
}
