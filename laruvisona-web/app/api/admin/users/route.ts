import { NextResponse } from 'next/server';
import { isAdminEmail } from '@/lib/adminAuth';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { safeProfile } from '@/lib/admin-safe-profile';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { assembleCompanies, laruOperator, loadOperatorRaw } from '@/lib/hp-account/operator';

async function isAdmin(supabase: Awaited<ReturnType<typeof createClient>>) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  return isAdminEmail(user.email);
}

/** LARU アカウントの形：人ではなく会社ごと（lib/hp-account/operator.ts） */
async function laruCompanies(req: Request) {
  const op = await laruOperator(req);
  if (!op.ok) return NextResponse.json({ error: op.status === 403 ? 'Forbidden' : '読み込めませんでした' }, { status: op.status });
  try {
    return NextResponse.json({ mode: 'larubot', companies: assembleCompanies(await loadOperatorRaw(op.db)) });
  } catch {
    return NextResponse.json({ error: '会社を読み込めませんでした' }, { status: 503 });
  }
}

export async function GET(req: Request) {
  if (accountModeOrInvalid() === 'larubot') return laruCompanies(req);
  const supabase = await createClient();
  if (!await isAdmin(supabase)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const service = await createServiceClient();

  // Paginate through all users (max 1000/page)
  let allAuthUsers: Awaited<ReturnType<typeof service.auth.admin.listUsers>>['data']['users'] = [];
  let page = 1;
  while (true) {
    const { data } = await service.auth.admin.listUsers({ perPage: 1000, page });
    allAuthUsers = [...allAuthUsers, ...(data?.users ?? [])];
    if ((data?.users ?? []).length < 1000) break;
    page++;
  }

  const [profilesRes, sitesRes] = await Promise.all([
    service.from('profiles').select('*'),
    service.from('sites').select('user_id'),
  ]);

  const profileMap = new Map((profilesRes.data ?? []).map(p => [p.id, p]));
  const siteCountMap = new Map<string, number>();
  for (const s of sitesRes.data ?? []) {
    siteCountMap.set(s.user_id, (siteCountMap.get(s.user_id) ?? 0) + 1);
  }

  /*
    auth の項目（登録日・最終ログイン）を先に置き、profiles をあとから広げていた。
    profiles にも created_at があるので、**登録日が profiles の作成日で上書き**されていた
    （2026-09-19 に確認）。通常は同じ瞬間だが、profiles を作り直した人では食い違う。
    auth 側を最後に置いて、上書きされないようにする。
  */
  const users = allAuthUsers.map(u => ({
    // 秘密の値（token など）は返さない。持っているかだけ（lib/admin-safe-profile.ts）
    ...safeProfile(profileMap.get(u.id)),
    id: u.id,
    email: u.email,
    created_at: u.created_at,
    last_sign_in_at: u.last_sign_in_at,
    site_count: siteCountMap.get(u.id) ?? 0,
    // 登録時に残した流入（2026-09-26 以降の登録者だけ。以前の人は空のまま＝不明）
    acq_source: typeof u.user_metadata?.acq_source === 'string' ? u.user_metadata.acq_source : null,
    acq_medium: typeof u.user_metadata?.acq_medium === 'string' ? u.user_metadata.acq_medium : null,
    acq_campaign: typeof u.user_metadata?.acq_campaign === 'string' ? u.user_metadata.acq_campaign : null,
    acq_landing: typeof u.user_metadata?.acq_landing === 'string' ? u.user_metadata.acq_landing : null,
    // 登録画面で入れた事業名が auth 側に残っているか（値そのものは profiles 側で扱う）
    signup_business_name_in_auth: typeof u.user_metadata?.business_name === 'string' && u.user_metadata.business_name.trim() !== '',
  }));

  return NextResponse.json({ users });
}
