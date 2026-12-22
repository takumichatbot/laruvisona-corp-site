// メールの会社（Resend）が、送ったメールのその後（届いた・戻ってきた・開いた・押された）を知らせてくれる形になっているか。2026-12-22
//
// - 知らせの受け口は app/api/resend/webhook/route.ts。署名の鍵は RESEND_WEBHOOK_SECRET（環境変数）か、無ければ Resend の API から
//   この受け口の設定を探して読む（人が鍵を書き写さなくてよいように。鍵はメモリの中だけ・ログにも答えにも出さない）
// - mailSetup()：設定の様子を見る（apply:false は読むだけ）。apply:true で、無ければ受け口を足し、止まっていれば・足りない出来事があれば直す
// - API の鍵が「送るだけ」の権限のときは、読むことも足すこともできない（key: 'restricted'）
import { Resend, type WebhookEvent } from 'resend';

export const MAIL_EVENTS = ['email.delivered', 'email.bounced', 'email.complained', 'email.delivery_delayed', 'email.opened', 'email.clicked'] as const satisfies readonly WebhookEvent[];

type ApiErrorLike = { name?: string; message?: string; statusCode?: number | null } | null;
type Hook = { id: string; endpoint: string; status: string; events: readonly string[] | null };
type DomainRow = { id: string; name: string; status: string };
export type MailClient = {
  webhooks: {
    list: () => Promise<{ data: { data: Hook[] } | null; error: ApiErrorLike }>;
    get: (id: string) => Promise<{ data: { signing_secret?: string } | null; error: ApiErrorLike }>;
    create: (p: { endpoint: string; events: WebhookEvent[] }) => Promise<{ data: { id: string } | null; error: ApiErrorLike }>;
    update: (id: string, p: { events?: WebhookEvent[]; status?: 'enabled' | 'disabled' }) => Promise<{ data: { id: string } | null; error: ApiErrorLike }>;
  };
  domains: {
    list: () => Promise<{ data: { data: DomainRow[] } | null; error: ApiErrorLike }>;
    get: (id: string) => Promise<{ data: { open_tracking?: boolean; click_tracking?: boolean; tracking_subdomain?: string | null } | null; error: ApiErrorLike }>;
  };
};

export type MailSetup = {
  key: 'missing' | 'restricted' | 'ok' | 'error';
  webhook: 'ok' | 'missing' | 'disabled' | 'events' | 'created' | 'updated' | 'failed' | 'unknown';
  domains: Array<{ name: string; status: string; open: boolean | null; click: boolean | null; tracking: string | null }>;
};

export const webhookEndpoint = (env: Record<string, string | undefined> = process.env) =>
  `${(env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp').replace(/\/+$/, '')}/api/resend/webhook`;

const clientFromEnv = (): MailClient | null => (process.env.RESEND_API_KEY ? (new Resend(process.env.RESEND_API_KEY) as unknown as MailClient) : null);
const restricted = (e: ApiErrorLike) => !!e && (e.name === 'restricted_api_key' || e.statusCode === 401 || e.statusCode === 403);
const same = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

export async function mailSetup(o: { apply: boolean; client?: MailClient | null; endpoint?: string }): Promise<MailSetup> {
  const client = o.client === undefined ? clientFromEnv() : o.client;
  const endpoint = o.endpoint ?? webhookEndpoint();
  const out: MailSetup = { key: 'missing', webhook: 'unknown', domains: [] };
  if (!client) return out;
  const hooks = await client.webhooks.list();
  if (hooks.error || !hooks.data) { out.key = restricted(hooks.error) ? 'restricted' : 'error'; return out; }
  out.key = 'ok';
  const mine = hooks.data.data.find((h) => same(h.endpoint, endpoint));
  const lacks = mine ? MAIL_EVENTS.filter((e) => !(mine.events ?? []).includes(e)) : [];
  if (!mine) out.webhook = 'missing';
  else if (mine.status !== 'enabled') out.webhook = 'disabled';
  else out.webhook = lacks.length ? 'events' : 'ok';
  if (o.apply && out.webhook !== 'ok') {
    const r = mine
      ? await client.webhooks.update(mine.id, { status: 'enabled', events: [...new Set([...(mine.events ?? []), ...MAIL_EVENTS])] as WebhookEvent[] })
      : await client.webhooks.create({ endpoint, events: [...MAIL_EVENTS] });
    out.webhook = r.error || !r.data ? 'failed' : mine ? 'updated' : 'created';
  }
  const domains = await client.domains.list();
  for (const d of domains.data?.data ?? []) {
    const x = (await client.domains.get(d.id)).data;
    out.domains.push({ name: d.name, status: d.status, open: x?.open_tracking ?? null, click: x?.click_tracking ?? null, tracking: x?.tracking_subdomain ?? null });
  }
  return out;
}

/* ── 受け口の署名の鍵 ── */
const KEEP_MS = 6 * 60 * 60_000;
const MISS_MS = 10 * 60_000;   // 見つからなかったときに、次に探すまで（受け口を叩かれても、Resend を呼び続けない）
let kept: { secret: string | null; until: number } | null = null;
export function forgetWebhookSecret() { kept = null; }

export async function resendWebhookSecret(o: { client?: MailClient | null; endpoint?: string; now?: () => number } = {}): Promise<string | null> {
  if (process.env.RESEND_WEBHOOK_SECRET) return process.env.RESEND_WEBHOOK_SECRET;
  const now = (o.now ?? Date.now)();
  if (kept && kept.until > now) return kept.secret;
  let secret: string | null = null;
  try {
    const client = o.client === undefined ? clientFromEnv() : o.client;
    const endpoint = o.endpoint ?? webhookEndpoint();
    const mine = client ? (await client.webhooks.list()).data?.data.find((h) => same(h.endpoint, endpoint) && h.status === 'enabled') : undefined;
    const got = mine && client ? (await client.webhooks.get(mine.id)).data?.signing_secret : null;
    secret = typeof got === 'string' && got ? got : null;
  } catch { secret = null; }
  kept = { secret, until: now + (secret ? KEEP_MS : MISS_MS) };
  return secret;
}
