import { MONTHLY } from '@/lib/laruhp-facts';
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';

// GET /api/referral/stats
// Returns referral stats for the authenticated user.
// referral code = first 8 chars of user.id
// referral link = https://laruvisona.jp/laruHP/r/{code}

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';
const COMMISSION_RATE = 0.20; // 20% of monthly fee

const PLAN_PRICES: Record<string, number> = {
  hp: MONTHLY.hp, lite: 4980, 'hp-bot': 4980, 'hp-bot-seo': 9800, agency: 19800,
};

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const user = c.ctx.user;

  const referralCode = user.id.slice(0, 8);
  const referralUrl = `${APP_URL}/laruHP/r/${referralCode}`;

  // Find profiles that were referred by this user
  // 紹介は人ごと（profiles.referred_by）。今の形は Supabase、LARU アカウントの形は新しい DB
  const service = c.ctx.service();
  const { data: referrals } = await service
    .from('profiles')
    .select('id, plan, subscription_status, created_at')
    .eq('referred_by', user.id)
    .order('created_at', { ascending: false });

  const list = ((referrals || []) as { id: string; plan: string | null; subscription_status: string | null; created_at: string }[]).map(r => ({
    id: r.id.slice(0, 8),
    plan: r.plan,
    status: r.subscription_status,
    joinedAt: r.created_at,
    monthlyFee: PLAN_PRICES[r.plan || 'hp'] || MONTHLY.hp,
    commission: Math.floor((PLAN_PRICES[r.plan || 'hp'] || MONTHLY.hp) * COMMISSION_RATE),
  }));

  const activeReferrals = list.filter(r => r.status === 'active');
  const totalCommission = activeReferrals.reduce((sum, r) => sum + r.commission, 0);
  const pendingCommission = list.filter(r => r.status !== 'active').reduce((sum, r) => sum + r.commission, 0);

  return NextResponse.json({
    referralCode,
    referralUrl,
    total: list.length,
    active: activeReferrals.length,
    totalCommissionMonthly: totalCommission,
    pendingCommission,
    referrals: list,
  });
}
