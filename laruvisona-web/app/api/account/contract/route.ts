import { NextResponse } from 'next/server';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { laruContract } from '@/lib/hp-account/stripe-company';

/**
 * Web で申し込んだ契約（Stripe）の様子と、解約の手続き。2026-12-31
 *   GET  … 次の更新日・解約の手続きが済んでいるか・解約できる日・領収書（会社の管理者だけ。アプリ・請求書の契約や、契約の無い会社は contract: null）
 *   POST … { action: 'end' }（いまの期間の終わりで解約）・{ action: 'keep' }（解約をやめる）
 */
const run = async (req: Request) => (accountModeOrInvalid() === 'larubot' ? laruContract(req) : NextResponse.json({ error: 'not found' }, { status: 404 }));
export const GET = run;
export const POST = run;
