// 問い合わせ・予約の知らせの送り先（LINE・Webhook）へ、試しに 1 通送る。管理者だけ。2026-12-22
// 保存してある設定へ送る（送り先を、この要求では受け取らない）。1 時間に 20 回まで
import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { lineChannelOf, lineProblem, postWebhook, pushLine } from '@/lib/contact-channels';
import { hpContext, hpServiceDb } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { claimPublicRate } from '@/lib/public-rate-limit';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  const body = await readContactBody(req, 1_000).catch(() => null);
  const channel = body?.channel;
  if (channel !== 'line' && channel !== 'webhook') return NextResponse.json({ error: '送り先を選んでください' }, { status: 400 });

  const owner = siteOwner(ctx.scope);
  const { data: site, error } = await ctx.db.from('sites').select('name, settings_json').eq('id', id).eq(owner.column, owner.value).maybeSingle();
  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const settings = (site.settings_json ?? {}) as Record<string, unknown>;
  const rate = await claimPublicRate(hpServiceDb(), 'notify-test', id, 20);
  if (rate === 'limited') return NextResponse.json({ error: '試しの送信が多すぎます。1 時間ほどおいて、もう一度お試しください' }, { status: 429 });
  if (rate === 'unavailable') return NextResponse.json({ error: '送れませんでした。時間をおいて、もう一度お試しください' }, { status: 503 });

  if (channel === 'line') {
    const line = lineChannelOf(settings.lineNotifyToken);
    if (!line) return NextResponse.json({ error: '先に、LINE の設定を保存してください' }, { status: 400 });
    const r = await pushLine(line, `【試しの知らせ】${site.name}\nサイトからの問い合わせと予約が、ここに届きます。`);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: lineProblem(r.status), code: 'line_failed' }, { status: 502 });
  }
  const url = typeof settings.webhookUrl === 'string' ? settings.webhookUrl.trim() : '';
  if (!url) return NextResponse.json({ error: '先に、送り先の URL を保存してください' }, { status: 400 });
  const r = await postWebhook(url, { type: 'test', siteName: String(site.name ?? ''), name: 'テスト', email: 'test@example.com', phone: null, message: '試しの送信です。サイトからの問い合わせと予約が、この形で届きます。', extraFields: null });
  return r.ok ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: r.code === 'error' ? '送り先につながりませんでした。URL を確かめてください' : `送り先が受け取りませんでした（番号 ${r.code}）。送り先の設定を確かめてください`, code: 'webhook_failed' }, { status: 502 });
}
