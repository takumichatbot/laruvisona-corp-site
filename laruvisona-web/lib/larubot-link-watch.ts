/*
  larubot とのサーバー同士の口のうち、読むだけの物が、いまの鍵と形で使えるか（config-check が、サーバーが立ち上がったときと 6 時間ごとに見る）。2026-12-28
  本物の larubot は、手元からは届かない。出したあとに、本番で形が合っているかを、ログの 1 行で確かめるため
  ・答えるのは数と「ok・だめな理由の名前」だけ。名前・予定の時刻は、答えにもログにも出さない
  ・見るのは、HP を使っている会社のうち 5 つまで（審査用の見本の会社は見ない）
*/
import { trialCompany } from './hp-account/article-target';
import { LarubotApiError, type HpServerClient } from './laru-auth/hp-server-client';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Larubot = Pick<HpServerClient, 'meetings' | 'calendarMembers' | 'calendarBusy' | 'mailStopped' | 'charges'>;
/** stopped：お知らせのメールを止めた方を聞く口（lib/mail-stop.ts）。これがだめだと、お知らせも自動のメールも送らない（止めた方へ送らないため）ので、見張る。charges：紹介の報酬に使うお支払いの一覧（読めたかどうかだけ。額も数も、ここには出さない） */
export type LinkState = { companies: number; meetings: string; calendars: string; busy: string; stopped: string; charges: string };
const why = (e: unknown): string => (e instanceof LarubotApiError ? [e.status, e.code, e.status === 400 ? [e.description, e.fields].filter(Boolean).join(' ') : ''].filter(Boolean).join(' ') : 'unreachable');

export async function larubotLinkState(db: Db, larubot: Larubot | null, now = new Date()): Promise<LinkState | 'not_used'> {
  if (!larubot) return 'not_used';
  const r = await db.from('sites').select('company_public_id').not('company_public_id', 'is', null).limit(500);
  const cids = [...new Set(((r.data ?? []) as Array<{ company_public_id: string }>).map((x) => x.company_public_id))].filter((c) => !trialCompany(c)).slice(0, 5);
  const out: LinkState = { companies: cids.length, meetings: cids.length ? 'ok' : 'none', calendars: cids.length ? 'ok' : 'none', busy: 'none', stopped: cids.length ? 'ok' : 'none', charges: cids.length ? 'ok' : 'none' };
  let people = 0, linked = 0;
  for (const cid of cids) {
    // 404：larubot で、まだ使っていない会社。だめな理由には入れない
    try { await larubot.meetings(cid); } catch (e) { if (!(e instanceof LarubotApiError && e.status === 404)) out.meetings = why(e); }
    try { await larubot.mailStopped(cid, ['config-check@laruvisona.jp']); } catch (e) { if (!(e instanceof LarubotApiError && e.status === 404)) out.stopped = why(e); }
    try { if ((await larubot.charges(cid, new Date(now.getTime() - 40 * 86_400_000).toISOString().slice(0, 10))).odd) out.charges = 'odd'; } catch (e) { out.charges = why(e); }
    try {
      const list = await larubot.calendarMembers(cid), on = list.find((m) => m.state === 'ok'); people += list.length; linked += list.filter((m) => m.state === 'ok').length;
      if (on && out.busy === 'none') {
        const day = (n: number) => new Date(now.getTime() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
        try { await larubot.calendarBusy(cid, { member: on.id, from: day(0), to: day(7) }); out.busy = 'ok'; } catch (e) { out.busy = why(e); }
      }
    } catch (e) { if (!(e instanceof LarubotApiError && e.status === 404)) out.calendars = why(e); }
  }
  if (out.calendars === 'ok') out.calendars = `ok（${people} 人・つないでいる ${linked} 人）`;
  return out;
}
