/*
  下書きの箱の MCP（Model Context Protocol）の口。2026-12-28
  URL を 1 つ登録するだけで、ChatGPT・Claude などが「下書きに入れる」道具として使える。ためない・流さない形（1 回の頼みに、1 つの JSON で答える）。
  新しい決まり（2026-07-28：initialize が無く、頼みごとに版を書く）と、前の決まり（〜2025-11-25：initialize から始める）の両方に答える。GET・DELETE は 405
    https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
    https://modelcontextprotocol.io/specification/2026-07-28/changelog
*/
import { inboxDraft, inboxInfo, type OpenInbox } from './inbox';
import { AffRefusal } from './service';

export type McpAnswer = { status: number; body: unknown | null };
type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {});
const NEW = '2026-07-28';
const OLD = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const K = { version: 'io.modelcontextprotocol/protocolVersion', server: 'io.modelcontextprotocol/serverInfo' };
const text = (s: string, isError = false) => ({ content: [{ type: 'text', text: s }], ...(isError ? { isError: true } : {}) });
export const MCP_TOOLS = [
  {
    name: 'create_draft', title: '下書きに入れる', description: '書いた記事を、LARU の下書きに入れる。公開はされない（公開は、本人が LARU の画面で確かめてから行う）。',
    inputSchema: { type: 'object', additionalProperties: false, required: ['title', 'content'], properties: {
      title: { type: 'string', description: '記事の題（160 字まで）' }, content: { type: 'string', description: '本文。Markdown（見出しは ## と ###）。商品カードは、get_site の products にある mark を、1 行だけの段落で置く' },
      category: { type: 'string', description: '分類（例：うつわ）' }, from: { type: 'string', description: '書いた AI の名前（例：ChatGPT）' } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  { name: 'get_site', title: 'サイトのことを見る', description: 'このサイトのテーマ・読む人・もうある記事の題・登録してある商品と、書くときの決まりを読む。記事を書く前に、必ず 1 回呼ぶ。', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
] as const;
/** 見出しの値（日本語などは =?base64?…?= で届く） */
const headerText = (v: string | null): string | null => { const m = v ? /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v) : null; return m ? Buffer.from(m[1], 'base64').toString('utf8') : v; };

/** 1 つの頼みに答える。allow：下書きを作ってよいか（1 日の数の上限） */
export async function answerMcp(o: { db: unknown; box: OpenInbox; msg: unknown; header: (name: string) => string | null; now: Date; allow: () => Promise<boolean> }): Promise<McpAnswer> {
  const m = obj(o.msg), id = typeof m.id === 'string' || typeof m.id === 'number' ? m.id : null, method = typeof m.method === 'string' ? m.method : '', p = obj(m.params), meta = obj(p._meta);
  const info = { name: 'laru-hp-drafts', title: `LARU HP の下書き（${o.box.site.name}）`, version: '1.0.0' };
  const modern = typeof meta[K.version] === 'string';
  const ok = (result: Rec): McpAnswer => ({ status: 200, body: { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, _meta: { [K.server]: info } } : result } });
  const bad = (code: number, message: string, status = 200, data?: Rec): McpAnswer => ({ status, body: { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } } });
  if (m.jsonrpc !== '2.0' || !method) return bad(-32600, 'Invalid Request', 400);
  const version = o.header('mcp-protocol-version');
  if (modern) {
    if (version !== meta[K.version]) return bad(-32020, 'Header mismatch: MCP-Protocol-Version', 400);
    if (version !== NEW) return bad(-32022, 'Unsupported protocol version', 400, { supported: [NEW, ...OLD], requested: version });
    if (o.header('mcp-method') !== method) return bad(-32020, 'Header mismatch: Mcp-Method', 400);
    if (method === 'tools/call' && headerText(o.header('mcp-name')) !== p.name) return bad(-32020, 'Header mismatch: Mcp-Name', 400);
  } else if (version && version !== NEW && !OLD.includes(version)) return bad(-32022, 'Unsupported protocol version', 400, { supported: [NEW, ...OLD], requested: version });
  if (id === null) return { status: 202, body: null };   // 知らせ（initialized など）
  const instructions = `「${o.box.site.name}」の記事を書く手伝いをするための道具です。先に get_site で決まりと、もうある記事を読んでください。本人が話していない体験や数字は作らず、書けた記事を create_draft で下書きに入れて、本人に確かめてもらってください。`;
  switch (method) {
    case 'server/discover': return ok({ supportedVersions: [NEW], capabilities: { tools: {} }, instructions, ttlMs: 3_600_000, cacheScope: 'private' });
    case 'initialize': return ok({ protocolVersion: OLD.includes(String(p.protocolVersion)) ? p.protocolVersion : OLD[0], capabilities: { tools: {} }, serverInfo: info, instructions });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: MCP_TOOLS, ...(modern ? { ttlMs: 3_600_000, cacheScope: 'private' } : {}) });
    case 'tools/call': {
      if (p.name === 'get_site') return ok(text(JSON.stringify(await inboxInfo(o.db, o.box), null, 1)));
      if (p.name !== 'create_draft') return bad(-32602, `Unknown tool: ${String(p.name).slice(0, 60)}`);
      if (!(await o.allow())) return ok(text('きょう入れられる下書きの数（100 本）に届きました。あした、もう一度入れてください。', true));
      try { const d = await inboxDraft(o.db, o.box, obj(p.arguments), o.now); return ok(text(`「${d.title}」を、下書きに入れました。まだ公開されていません。LARU の「アフィリエイト」の「届いた下書き」で、本人が読んで、直してから公開します。`)); }
      catch (e) { if (e instanceof AffRefusal) return ok(text(e.message, true)); throw e; }
    }
    default: return bad(-32601, 'Method not found', modern ? 404 : 200);
  }
}
