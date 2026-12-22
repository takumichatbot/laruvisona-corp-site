import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companyMerchant } from '@/lib/hp-account/company-merchant';
import { stripeConnectAvailable } from '@/lib/scheduling/payments';

// 公開ショップブロックが商品を取得する。公開・キャッシュ無効。
// payments：今オンラインで買えるか（2026-12-17）。公開したサイトの HTML は、公開したときの値で焼かれているため、
//   読むたびにここで決め直す（購入の受付を有効にしたあと、公開し直さなくても「レジに進む」が出る）。
//   LARU アカウントの形は、サイトの会社の口座が売れる状態のときだけ（larubot の控え。1 分）
export const dynamic = 'force-dynamic';

function admin() {
  return createServiceClient();
}

interface Variant { id: string; name: string; priceDelta: number; stock: number | null }
interface Product {
  id: string; name: string; description: string; price: number;
  images: string[]; stock: number | null; active: boolean; category: string;
  variantLabel?: string; variants?: Variant[];
}

export async function GET(req: Request) {
  const siteId = new URL(req.url).searchParams.get('siteId');
  if (!siteId) return NextResponse.json({ error: 'missing siteId' }, { status: 400 });

  const supabase = admin();
  const laru = accountModeOrInvalid() === 'larubot';
  const { data: site } = await supabase
    .from('sites')
    .select(laru ? 'settings_json, company_public_id' : 'settings_json')
    .eq('id', siteId)
    .eq('published', true)
    .single<{ settings_json: unknown; company_public_id?: string | null }>();
  if (!site) return NextResponse.json({ products: [] });

  let payments = process.env.HP_SHOP_PAYMENTS_ENABLED === '1' && stripeConnectAvailable();
  if (payments && laru) {
    try { payments = !!site.company_public_id && (await companyMerchant(site.company_public_id)).ready; }
    catch { payments = false; }
  }

  const all = (((site.settings_json as Record<string, unknown>) || {}).products as Product[]) || [];
  const products = all
    .filter(p => p.active)
    .map(p => ({
      id: p.id,
      name: p.name,
      description: p.description || '',
      price: p.price,
      images: p.images || [],
      stock: p.stock ?? null,
      category: p.category || 'その他',
      variantLabel: p.variantLabel || '',
      variants: (p.variants || []).map(v => ({ id: v.id, name: v.name, priceDelta: v.priceDelta || 0, stock: v.stock ?? null })),
    }));

  return NextResponse.json({ products, payments });
}
