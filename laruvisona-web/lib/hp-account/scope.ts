// 「だれのサイトか」と「その会社で何ができるか」（つなぎ替え・2026-12-15）。
//
// サイトは、今の形（supabase）では作った人のもの（sites.user_id）、
// LARU アカウントの形（larubot）では会社のもの（sites.company_public_id ＝ トークンの cid）。
// 会社の中の権限（larubot.tokyo 側の 5 回目の返事・supabase/newdb の RLS と同じ決まり）：
//   admin    … 何でもできる（公開・削除・独自ドメイン・契約）
//   member   … 下書きの保存はできる。公開・削除はできない
//   readonly … 見るだけ
// DB の RLS も同じ決まりで止めるが、API は先に分かりやすい言葉で断る（RLS だけだと「見つかりません」になる）。
import { NextResponse } from 'next/server';
import { COMPANY_HEADER, companyMismatch } from '@/lib/laru-auth/company';
import type { HpScope } from './context';

/**
 * 自分の（会社の）サイトだけに絞る列と値。使い方：.eq(owner.column, owner.value)
 * （絞り込みを包む関数にすると、supabase-js の型が深すぎて型の確かめが止まるため、列と値を返す）
 */
export function siteOwner(scope: HpScope): { column: 'user_id' | 'company_public_id'; value: string } {
  return scope.mode === 'larubot'
    ? { column: 'company_public_id', value: scope.cid ?? '' }
    : { column: 'user_id', value: scope.userId };
}

const refuse = (status: number, code: string, error: string) => NextResponse.json({ error, code }, { status });

/** 会社を開いていない（LARU アカウントで cid の無いトークン）。サイトにかかわる API は使えない */
export function companyRefusal(scope: HpScope): Response | null {
  if (scope.mode !== 'larubot' || scope.cid) return null;
  return refuse(403, 'company_required', '会社が選ばれていません。アカウントの画面で会社を選んでください');
}

/** 下書きの保存など（admin・member） */
export function siteWriteRefusal(scope: HpScope): Response | null {
  const c = companyRefusal(scope);
  if (c || scope.mode !== 'larubot') return c;
  if (scope.perm === 'admin' || scope.perm === 'member') return null;
  return refuse(403, 'perm_readonly', 'この会社では閲覧のみの権限です。保存・変更はできません');
}

/** 公開・削除・独自ドメイン・契約など（admin だけ） */
export function siteAdminRefusal(scope: HpScope): Response | null {
  const c = companyRefusal(scope);
  if (c || scope.mode !== 'larubot') return c;
  if (scope.perm === 'admin') return null;
  return refuse(403, 'perm_admin_required', 'この操作は、会社の管理者だけができます');
}

/**
 * 書き込みの会社の取り違えを止める（larubot.tokyo 側の 6 回目の返事の 2-6）。
 * 画面を描いたときの会社（x-laru-cid）が、いまのトークンの会社と違えば 409（別の画面・タブで会社を切り替えたあと）。
 * 今の形（supabase）では見ない。
 */
export function companyChangedRefusal(req: Request, scope: HpScope): Response | null {
  if (scope.mode !== 'larubot') return null;
  if (!companyMismatch(req.headers.get(COMPANY_HEADER), scope.cid)) return null;
  return refuse(409, 'company_changed', '会社が切り替わっています。画面を読み込み直してから、もう一度お試しください（この変更は保存していません）');
}

/**
 * 記事など、保存がそのまま公開に出るもの（サイトと違い、下書きと公開が分かれていない）。
 * member は下書きだけ：公開する・予約する・公開中のものを直すのは admin（larubot 側の 5 回目の返事の決まり）。今の形では断らない
 */
export function postPublishRefusal(scope: HpScope, input: { published?: boolean; scheduled_at?: string | null }, currentlyPublished = false): Response | null {
  if (currentlyPublished || input.published === true || !!input.scheduled_at) return siteAdminRefusal(scope);
  return null;
}

export type SiteOwner = ReturnType<typeof siteOwner>;
/** いま開いている会社の ID（今の形では null） */
export const scopeCid = (scope: HpScope): string | null => (scope.mode === 'larubot' ? scope.cid : null);

/** サーバーの関数の「持ち主」の引数（今の形は p_owner＝人、新しい DB は p_company＝会社。supabase/newdb の 9-7） */
export function ownerArg(scope: HpScope): { p_owner: string } | { p_company: string | null } {
  return scope.mode === 'larubot' ? { p_company: scope.cid } : { p_owner: scope.userId };
}
