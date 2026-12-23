import { growing } from './grow';
import { openSheet } from './sheet';
import { h } from './ui';

/**
 * AI に頼む文を聞く小さな画面（記事の本文の「AI で直す」「AI で画像」・写真の「AI で作る」）。送っている間は押せない（1 秒たつと「処理しています…」）。
 * だめなときは、画面の中に文を出す（閉じない）
 */
export function aiSheet(o: { title: string; text: string; label: string; placeholder: string; max: number; ok: string; testid: string;
  run: (v: string) => Promise<{ ok: true } | { ok: false; message: string; fields?: Record<string, string> }> }) {
  const area = growing(h('textarea', { class: 'input', rows: '3', maxlength: String(o.max), placeholder: o.placeholder, 'aria-label': o.label, 'data-testid': `${o.testid}-text` }) as HTMLTextAreaElement, 8);
  const status = h('p', { class: 'note warn', role: 'status', hidden: true, 'data-testid': `${o.testid}-status` });
  const ok = h('button', { type: 'button', class: 'primary', 'data-testid': `${o.testid}-ok` }, o.ok) as HTMLButtonElement;
  const s = openSheet({ title: o.title, text: o.text, testid: o.testid },
    h('label', { class: 'field-label', text: o.label }), area, status,
    h('div', { class: 'sheet-actions' }, ok, h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'やめる')));
  ok.addEventListener('click', async () => {
    const v = area.value.trim();
    if (!v) { status.textContent = `${o.label}を入れてください。`; status.hidden = false; return; }
    const label = ok.textContent;
    ok.disabled = true;
    ok.setAttribute('aria-busy', 'true');
    const timer = setTimeout(() => { ok.textContent = '処理しています…'; }, 1000);
    let res: Awaited<ReturnType<typeof o.run>>;
    try { res = await o.run(v); } catch { res = { ok: false, message: '通信できませんでした。電波の良い所で、もう一度お試しください。' }; }
    clearTimeout(timer);
    ok.textContent = label;
    ok.disabled = false;
    ok.removeAttribute('aria-busy');
    if (res.ok) return s.close();
    status.textContent = (res.fields && Object.values(res.fields)[0]) || res.message;
    status.hidden = false;
  });
  setTimeout(() => { try { area.focus({ preventScroll: true }); } catch { /* そのまま */ } }, 60);
}
