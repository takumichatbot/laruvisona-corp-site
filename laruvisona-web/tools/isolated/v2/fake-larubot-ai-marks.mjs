/*
  偽物の larubot：AI へ送る操作の印（ai）を、画面の記述に付ける（larubot.tokyo 側の 38 回目の 2-1・出荷 371）。手元の検証専用。

  ・例（tests/fixtures の 23〜36 回目）は、印が付く前のもの。画面を返すときに、38 回目の「いつも ai: true の操作（27）」のとおりに付ける
  ・まぎらわしいが送らない操作には ai: false、印の要らない操作には何も付けない
  ・切り替えの欄（use_ai など、オンにして保存すると送り始めるもの）にも ai: true を付ける
*/
const ALWAYS = [
  ['POST', /^call\/qa$/], ['PUT', /^call\/qa\/[^/]+$/], ['POST', /^call\/qa\/import$/], ['POST', /^call\/gaps\/qa$/], ['POST', /^call\/voice\/preview$/],
  ['POST', /^bot\/qa$/], ['PUT', /^bot\/qa\/[^/]+$/], ['POST', /^bot\/qa\/import$/], ['POST', /^bot\/aio\/check$/], ['POST', /^bot\/crm\/automation\/suggest$/], ['POST', /^bot\/crm\/cards\/scan$/],
  ['POST', /^bot\/crm\/(contacts\/[^/]+\/mail|followups\/[^/]+|mail\/[^/]+)\/draft$/],
  ['POST', /^seo\/articles(\/(bulk|strategy|fix-slugs|repair-all|[^/]+\/(rewrite|repair|internal-links|meta-draft)))?$/], ['POST', /^seo\/keywords\/(from-url|mine|suggest)$/], ['POST', /^seo\/recon$/],
];
const NEVER = [/^seo\/articles\/audit-artifacts$/, /^seo\/performance\//];
const FIELDS = new Set(['use_ai', 'ai_write', 'ai_call']);

export function markAi(v) {
  if (Array.isArray(v)) { for (const x of v) markAi(x); return v; }
  if (!v || typeof v !== 'object') return v;
  if (typeof v.path === 'string' && v.path.includes('/app/') && v.ai === undefined) {
    const tail = v.path.split('/app/')[1].split('?')[0];
    const method = String(v.method ?? (v.fields ? 'PUT' : 'POST')).toUpperCase();
    if (NEVER.some((re) => re.test(tail))) v.ai = false;
    else if (ALWAYS.some(([m, re]) => m === method && re.test(tail))) v.ai = true;
  }
  if (v.type === 'toggle' && FIELDS.has(v.key) && v.ai === undefined) v.ai = true;
  for (const x of Object.values(v)) if (x && typeof x === 'object') markAi(x);
  return v;
}
