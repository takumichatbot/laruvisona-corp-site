/*
  お店からお客さまへのメール・お店へのお知らせのメールの、共通の形（予約・ショップの注文）。2026-12-27
  文字だけの版と、HTML の版を、同じ中身から作る。色は付けすぎない（どのお店の名前で届いても、おかしくないように）
*/
import { escapeContactHtml as esc, singleLine } from './contact-contract';
import { siteLink, type PublicSite } from './public-site-url';

export type Mail = { subject: string; text: string; html: string };
export type ShopRow = PublicSite & { id: string; name: string; settings_json?: unknown };
/** お店の名前・サイト・連絡先（連絡先は「SEO設定」の、お店の情報） */
export type ShopFacts = { id: string; name: string; home: string; phone: string; address: string };
export function shopFacts(site: ShopRow): ShopFacts {
  const st = (site.settings_json && typeof site.settings_json === 'object' ? site.settings_json : {}) as { businessInfo?: Record<string, unknown> };
  const info = (k: string) => (typeof st.businessInfo?.[k] === 'string' ? singleLine(st.businessInfo[k] as string).slice(0, 200) : '');
  return { id: site.id, name: singleLine(site.name) || 'お店', home: siteLink(site), phone: info('phone'), address: `${info('city')}${info('address')}` };
}
/** お客さまあてのメールの終わり：お店の名前と連絡先 */
export const shopFoot = (s: ShopFacts): string[] => [s.name, ...(s.phone ? [`電話：${s.phone}`] : []), ...(s.address ? [`住所：${s.address}`] : []), s.home, 'このメールは自動でお送りしています。返信はできません。'];
export const contactLine = (s: ShopFacts): string => (s.phone ? `お店（${s.phone}）へ直接ご連絡ください` : 'お店へ直接ご連絡ください');

/** お店の人が書いた文で、1 行が次の URL だけのときは、何が開くか分かるボタンにする（口コミの URL は長く、そのままでは読めない）。ほかの URL は、そのまま押せる */
const URL_BUTTONS: Array<[RegExp, string]> = [
  [/^https:\/\/(search\.google\.com\/local\/writereview\?|g\.page\/r\/)/, 'Google で感想を書く'],
  [/^https:\/\/[^/?#]+(\/hp\/[^/?#]+)?\/reserve$/, '空いている時間を見る'],
];
export type MailParts = { head: string; lead: string[]; /** お店の人が書いた文（自動で送るメール）。https の URL は押せるようにする */ body?: string; /** 「このお知らせを止める」の URL */ stop?: string; rows: Array<[string, string]>; button?: { label: string; url: string }; after?: string[]; /** 文の下に並べる、小さなリンク（ほかの言葉のページなど） */ links?: Array<{ label: string; url: string; lang?: string }>; foot: string[] };
export function buildMail(subject: string, p: MailParts): Mail {
  const rows = p.rows.filter(([, v]) => v);
  const text = [
    ...p.lead, ...(p.body ? [p.body] : []), '', ...rows.map(([k, v]) => (v.includes('\n') ? `${k}：\n${v}` : `${k}：${v}`)),
    ...(p.button ? ['', `▼ ${p.button.label}`, p.button.url] : []),
    ...(p.after?.length ? ['', ...p.after] : []), ...(p.links?.length ? ['', ...p.links.flatMap((l) => [`▼ ${l.label}`, l.url])] : []), '', '――――――――――', ...p.foot, ...(p.stop ? [`このお知らせを止める：${p.stop}`] : []),
  ].join('\n');
  const br = (t: string) => esc(t).replace(/\n/g, '<br>');
  const link = (u: string) => `<a href="${u}" style="color:#0369a1;word-break:break-all">${u}</a>`;
  const linked = (t: string) => esc(t).split('\n').map((row) => {
    const label = URL_BUTTONS.find(([re]) => !/\s/.test(row.trim()) && re.test(row.trim()))?.[1];
    return label ? `<a href="${row.trim()}" style="display:inline-block;margin:6px 0;background:#1f2937;color:#fff;text-decoration:none;font-weight:700;font-size:15px;line-height:1.4;padding:12px 22px;border-radius:10px">${label}</a>`
      : row.replace(/https:\/\/[^\s<>"'（）「」、。]+/g, link);
  }).join('<br>');
  const html = `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f4f5f6;color:#1f2937;font-family:-apple-system,BlinkMacSystemFont,'Hiragino Sans','Yu Gothic UI','Segoe UI',sans-serif">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:28px 26px">
<p style="margin:0 0 18px;font-size:13px;font-weight:700;color:#4b5563">${esc(p.head)}</p>
${p.lead.map((t) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.8">${br(t)}</p>`).join('')}
${p.body ? `<div style="font-size:15px;line-height:1.9">${linked(p.body)}</div>` : ''}
${rows.length ? `<table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:14px;line-height:1.7">${rows.map(([k, v]) => `<tr><td style="padding:9px 12px 9px 0;border-top:1px solid #eceef0;color:#6b7280;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:9px 0;border-top:1px solid #eceef0;word-break:break-word">${br(v)}</td></tr>`).join('')}</table>` : ''}
${p.button ? `<p style="margin:22px 0;text-align:center"><a href="${esc(p.button.url)}" style="display:inline-block;background:#1f2937;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 26px;border-radius:10px">${esc(p.button.label)}</a></p>` : ''}
${(p.after ?? []).map((t) => `<p style="margin:0 0 8px;font-size:13px;line-height:1.7;color:#4b5563">${br(t)}</p>`).join('')}
${p.links?.length ? `<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #eceef0;font-size:14px;line-height:2">${p.links.map((l) => `<a href="${esc(l.url)}"${l.lang ? ` lang="${esc(l.lang)}"` : ''} style="color:#0369a1">${esc(l.label)}</a>`).join('<br>')}</p>` : ''}
</div>
<div style="max-width:560px;margin:14px auto 0;padding:0 26px;font-size:12px;line-height:1.8;color:#6b7280">${p.foot.map((t) => esc(t)).join('<br>')}${p.stop ? `<br><a href="${esc(p.stop)}" style="color:#6b7280">このお知らせを止める</a>` : ''}</div>
</body></html>`;
  return { subject: singleLine(subject).slice(0, 200), text, html };
}
