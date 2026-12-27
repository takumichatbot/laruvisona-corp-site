/*
  毎晩の見回り：公開中のサイトの、すすめている商品のお店のページが、まだあるか。2026-12-28（/api/cron/affiliate-check）
  ・1 つの商品は、1 週間に 1 回だけ見る（お店に、何度も行かない）
  ・新しく「無い」になったものだけ、サイトの知らせの届け先へ、まとめて 1 通送る（同じ商品で、何度も送らない）
*/
import { Resend } from 'resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { mailFrom } from '../mail-from';
import { buildMail, type Mail } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { notifySiteColumns, siteNotifyEmail, type NotifySite } from '../site-notify';
import type { Get } from './check';
import { nightlyCheck } from './watch';

export function goneMail(site: { id: string; name: string }, items: string[]): Mail {
  return buildMail(`【LARU HP】お店のページが無くなった商品があります（${site.name}）`, {
    head: 'LARU HP　アフィリエイト', lead: [`「${site.name}」で紹介している商品のうち、お店のページが見つからなかったものが ${items.length} つあります。`, 'そのままだと、押した人が買えません。別の商品のリンクに貼り直すか、外してください。1 回直すと、使っている記事が全部替わります。'],
    rows: [['商品', items.slice(0, 30).join('\n')]], button: { label: '直す画面を開く', url: `${appOrigin()}/laruHP/affiliate?siteId=${site.id}` },
    after: ['アプリでは、HP の「アフィリエイト」の「商品とリンク」から直せます。', 'お店の都合で、しばらく開けないだけのこともあります。'], foot: ['このメールは、LARU HP が自動でお送りしています。', '株式会社LaruVisona', 'info@laruvisona.jp'],
  });
}
export type Sender = (to: string, mail: Mail, key: string) => Promise<boolean>;
const resend: Sender = async (to, m, key) => {
  if (!process.env.RESEND_API_KEY) return false;
  const r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU HP'), to, subject: m.subject, text: m.text, html: m.html }, { idempotencyKey: key });
  if (r.error) console.error('[affiliate-check] 知らせのメールを送れませんでした', r.error.name);
  return !r.error;
};
export async function affiliateNight(db: SupabaseClient, now: Date, o: { get?: Get; send?: Sender } = {}): Promise<{ sites: number; checked: number; gone: number; mails: number }> {
  const n = await nightlyCheck(db, now, { get: o.get });
  let mails = 0;
  for (const g of n.gone) {
    try {
      const { data } = await db.from('sites').select(notifySiteColumns()).eq('id', g.siteId).maybeSingle(), site = data as unknown as NotifySite | null, to = site ? await siteNotifyEmail(db, site) : null;
      if (site && to && await (o.send ?? resend)(to, goneMail(site, g.items), `aff-gone-${g.siteId}-${now.toISOString().slice(0, 10)}`)) mails++;
    } catch (e) { console.error('[affiliate-check] 知らせられませんでした', (e as Error)?.message?.slice(0, 120)); }
  }
  return { sites: n.sites, checked: n.checked, gone: n.gone.reduce((s, x) => s + x.items.length, 0), mails };
}
