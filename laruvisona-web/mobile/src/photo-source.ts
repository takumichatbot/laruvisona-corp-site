/*
  写真の「ほかの選び方」：写真素材（Unsplash）・AI で作る・いまのホームページの写真。2026-12-22
  ・どれを出すかは、サーバーの記述（写真の欄の sources）が決める。選んだら、その写真の URL を欄に入れる（保存は、いつもの「保存」）
  ・写真素材：Unsplash の決まりで、撮った人と Unsplash の名前をリンクつきで出し、選んだことを知らせる（tools.used）
  ・AI で作る：頼む文が Google へ送られるので、同意を確かめてから（tools.make の中）
  ・いまのホームページ：お客さまのホームページの写真を並べ、選んだ 1 枚を、こちらの置き場所に取り込む（tools.bring）
  ・よその文字（撮った人の名前・写真の説明）は textContent でだけ入れる
*/
import { aiSheet } from './ai-sheet';
import type { PhotoSource } from './laru-screens';
import { openSheet } from './sheet';
import { h, icon } from './ui';

export type PhotoItem = { id: string; url: string; thumb: string; alt: string; credit: string | null; creditUrl: string | null; track: string | null };
/** words：すぐ選べる言葉。query：いまさがしている言葉。home：Unsplash のページ。from：写真があったページ */
export type PhotoPage = { items: PhotoItem[]; more: boolean; words: string[]; query: string; home: string | null; from: string | null };
export type PhotoResult<T> = { ok: true; value: T } | { ok: false; message: string };
export type PhotoTools = {
  stock(query: string, page: number, industry: string | null): Promise<PhotoResult<PhotoPage>>;
  used(item: PhotoItem): void;
  make(prompt: string, aspect: string | null): Promise<PhotoResult<{ url: string }>>;
  site(url: string): Promise<PhotoResult<PhotoPage>>;
  bring(item: PhotoItem, from: string | null): Promise<PhotoResult<{ url: string }>>;
  open(url: string): void;
};
type Ask = { label: string; sources: PhotoSource[]; industry: string | null; aspect: string | null; tools: PhotoTools; live: () => boolean; done: (url: string) => void };

/* ── サーバーの答えの読み取り ── */
const https = (v: unknown): string | null => { if (typeof v !== 'string' || v.length > 2048) return null; try { return new URL(v).protocol === 'https:' ? v : null; } catch { return null; } };
const web = (v: unknown): string | null => { if (typeof v !== 'string' || v.length > 2048) return null; try { return /^https?:$/.test(new URL(v).protocol) ? v : null; } catch { return null; } };
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export function photoPageOf(body: Record<string, unknown>): PhotoPage {
  const items = (Array.isArray(body.photos) ? body.photos : []).flatMap((x: unknown): PhotoItem[] => {
    const p = x && typeof x === 'object' ? x as Record<string, unknown> : null;
    const url = web(p?.url);
    if (!p || !url || !text(p.id, 80)) return [];
    return [{ id: text(p.id, 80), url, thumb: web(p.thumb) ?? url, alt: text(p.alt, 120), credit: text(p.credit, 80) || null, creditUrl: https(p.credit_url), track: https(p.track) }];
  });
  return {
    items, more: body.more === true, query: text(body.query, 80), home: https(body.home), from: web(body.from),
    words: (Array.isArray(body.words) ? body.words : []).map((w: unknown) => text(w, 20)).filter(Boolean).slice(0, 8),
  };
}

/** この版のアプリの編集の画面（サイトの文章と写真）で出すもの。人・施術の前後は、本物の写真でないとだますことになるので、写真素材と AI を出さない（HP のサーバーの lib/app-screens/hp/photo-source.ts と同じ決まり） */
export const sourcesFor = (blockType: string): PhotoSource[] => (['team', 'before-after', 'testimonials', 'cards'].includes(blockType) ? ['site'] : ['stock', 'ai', 'site']);

const CHOICES: Record<PhotoSource, { title: string; sub: string }> = {
  stock: { title: '写真素材から選ぶ', sub: 'プロが撮った写真を、無料でサイトに使えます' },
  ai: { title: 'AI で写真を作る', sub: 'どんな写真がほしいかを、言葉で伝えます' },
  site: { title: 'いまのホームページから選ぶ', sub: 'お持ちのホームページの写真を取り込みます' },
};

export function photoSourceSheet(o: Ask): void {
  const go: Record<PhotoSource, () => void> = { stock: () => gridSheet('stock', o), ai: () => makeSheet(o), site: () => gridSheet('site', o) };
  if (o.sources.length === 1) return go[o.sources[0]]();
  const s = openSheet({ title: '写真の選び方', testid: 'photo-source' },
    h('ul', { class: 'pick-rows' }, ...o.sources.map((k) => h('li', {}, h('button', { type: 'button', class: 'pick-row', 'data-testid': `photo-${k}`, onClick: () => { s.close(); go[k](); } },
      h('span', { class: 'pick-row-main' }, h('span', { class: 'pick-row-title', text: CHOICES[k].title }), h('span', { class: 'pick-row-sub', text: CHOICES[k].sub })), icon('chevron', 18))))),
    h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'やめる')));
}

function makeSheet(o: Ask): void {
  aiSheet({
    title: 'AI で写真を作る', text: '作った写真を、この欄に入れます（まだ保存しません）。1 枚に 10〜30 秒かかります。料理・商品・人・仕上がりは、実物の写真を使ってください。',
    label: 'どんな写真か', placeholder: '例：朝の光が入る、落ち着いた美容室の店内', max: 200, ok: '作る', testid: 'photo-make',
    run: async (prompt) => {
      const r = await o.tools.make(prompt, o.aspect);
      if (!r.ok) return r;
      if (o.live()) o.done(r.value.url);
      return { ok: true };
    },
  });
}

function gridSheet(kind: 'stock' | 'site', o: Ask): void {
  const stock = kind === 'stock';
  // type は url にしない（https:// の無い入力を、端末が英語の文で止めてしまう。付けるのはサーバー）
  const input = h('input', { type: stock ? 'search' : 'text', class: 'input', inputmode: stock ? 'search' : 'url', enterkeyhint: stock ? 'search' : 'go', maxlength: stock ? '80' : '2000',
    placeholder: stock ? '例：美容室 明るい' : 'https://example.com', 'aria-label': stock ? 'さがす言葉' : 'ホームページの URL', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-testid': 'photo-query' });
  const ask = h('button', { type: 'submit', class: 'secondary', 'data-testid': 'photo-search' }, stock ? 'さがす' : '写真を見る');
  const words = h('div', { class: 'chips photo-words', role: 'group', 'aria-label': 'よく使う言葉', hidden: true });
  const status = h('p', { class: 'hint', role: 'status', 'data-testid': 'photo-status', hidden: true });
  const grid = h('ul', { class: 'photo-grid', 'data-testid': 'photo-grid' });
  const more = h('button', { type: 'button', class: 'secondary', 'data-testid': 'photo-more', hidden: true }, 'もっと見る');
  const by = h('p', { class: 'hint' });
  const link = (label: string, url: string) => h('button', { type: 'button', class: 'link inline', onClick: () => o.tools.open(url) }, label);
  if (stock) by.append('写真は ', link('Unsplash', 'https://unsplash.com/?utm_source=laru_hp&utm_medium=referral'), ' のものです。');
  else by.textContent = 'ご自分のホームページの写真だけを使ってください。選んだ写真は、こちらに取り込みます。';
  const s = openSheet({ title: CHOICES[kind].title, testid: `photo-${kind}-sheet` },
    h('form', { class: 'photo-ask', onSubmit: (e: Event) => { e.preventDefault(); input.blur(); void load(input.value.trim(), 1); } }, input, ask),
    words, status, grid, more, by,
    h('div', { class: 'sheet-actions stay' }, h('button', { type: 'button', class: 'secondary', 'data-testid': 'photo-close', onClick: () => s.close() }, 'やめる')));
  let open = true, turn = 0, page = 1, query = '', from: string | null = null, busy = false;
  void s.closed.then(() => { open = false; });
  const say = (t: string, warn = false) => { status.textContent = t; status.className = warn ? 'note warn' : 'hint'; status.hidden = !t; };

  async function load(q: string, next: number) {
    if (!stock && !q) return say('ホームページの URL を入れてください。', true);
    const mine = ++turn;
    if (next === 1) grid.replaceChildren();
    more.hidden = true;
    ask.disabled = true;
    say(stock ? '写真をさがしています…' : 'ホームページを読んでいます…（20 秒ほどかかることがあります）');
    const r = await (stock ? o.tools.stock(q, next, o.industry) : o.tools.site(q));
    if (!open || mine !== turn) return;
    ask.disabled = false;
    if (!r.ok) { more.hidden = next === 1; return say(r.message, true); }
    const v = r.value;
    page = next; query = v.query || q; from = v.from;
    grid.append(...v.items.map(cell));
    more.hidden = !v.more;
    say(grid.children.length ? '' : '見つかりませんでした。ほかの言葉でお試しください。', !grid.children.length);
    words.replaceChildren(...v.words.map((w) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(w === query), 'data-testid': 'photo-word', onClick: () => { input.value = w; void load(w, 1); } }, w)));
    words.hidden = !v.words.length;
  }

  function cell(p: PhotoItem): HTMLElement {
    const img = h('img', { src: p.thumb, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    const pick = h('button', { type: 'button', class: 'photo-cell', 'data-testid': 'photo-pick', 'aria-label': `この写真を使う${p.credit ? `（撮影：${p.credit}）` : p.alt ? `（${p.alt}）` : ''}` }, img);
    const li = h('li', {}, pick, p.credit ? (p.creditUrl ? h('button', { type: 'button', class: 'photo-by', 'aria-label': `撮影した ${p.credit} さんのページを開く`, onClick: () => o.tools.open(p.creditUrl!) }, p.credit) : h('span', { class: 'photo-by', text: p.credit })) : null);
    img.addEventListener('error', () => { li.remove(); });       // 読めない写真は出さない
    pick.addEventListener('click', async () => {
      if (busy) return;
      if (stock) { o.tools.used(p); s.close(); if (o.live()) o.done(p.url); return; }
      busy = true;
      pick.classList.add('busy');
      say('写真を取り込んでいます…');
      const r = await o.tools.bring(p, from);
      busy = false;
      if (!open) return;
      pick.classList.remove('busy');
      if (!r.ok) return say(r.message, true);
      s.close();
      if (o.live()) o.done(r.value.url);
    });
    return li;
  }

  more.addEventListener('click', () => void load(query, page + 1));
  if (stock) void load('', 1); else setTimeout(() => { try { input.focus({ preventScroll: true }); } catch { /* そのまま */ } }, 60);
}
