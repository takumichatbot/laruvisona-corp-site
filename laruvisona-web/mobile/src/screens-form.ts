/*
  画面の記述の「入力の項目」を、アプリの部品で組み立てる。2026-12-17（決まりは src/laru-screens.ts）
  ・値は、このまとまり（form）が持つ 1 つの入れ物（values）に入れる。部品は、そこを書き換えて知らせる（changed）
  ・show_if：同じまとまりの、ほかの項目の値で、出す・隠すを切り替える（値を変えるたびに見直す）
  ・だめな所は、その項目の下に出す（errorEls：「key」「group.key」「repeat.0.key」→ 出す所）
  ・larubot・利用者の文字は textContent でだけ入れる。HTML の本文（richtext）は、決めた要素だけに作り直して出し入れする
  ・secret（トークンなど）：larubot は値を返さない。入れたときだけ送る。入れている途中の文字は伏せる
*/
import { h } from './ui';
import { renderArticleBody, safeHref } from './article-view';
import { aiSheet } from './ai-sheet';
import { growing, oneLine } from './grow';
import { openSheet } from './sheet';
import { photoSourceSheet, type PhotoTools } from './photo-source';
import { blankItem, isShown, lineCount, longLine, pickTypes, rowHead, withScheme, type Field, type FieldOf, type Option, type Value, type Values } from './laru-screens';

/** 預ける。kind: 'file'：資料（PDF・Word・Excel・CSV など。larubot の 32 回目の 1-1）。無ければ画像だけ */
export type Upload = (file: File, kind?: 'file') => Promise<{ ok: true; fileId: string; url: string | null } | { ok: false; message: string }>;
/** 答え（AI の手直し・画像）：通ったら value、だめなら文（と項目ごとの文） */
export type AiResult<T> = { ok: true; value: T } | { ok: false; message: string; fields?: Record<string, string> };
/**
 * 記事の本文（記事を直す画面だけ）：見出しを 2 段（h2・h3）にして、AI で選んだ所を直す・画像を入れる（larubot の 35 回目の 5 章）。
 * どちらも保存しない（本文に入れるだけ。保存はいつもの「保存する」）。note：見本の記事のときの説明（AI は使っていない）
 */
export type RichArticle = {
  rewrite(html: string, instruction: string): Promise<AiResult<{ html: string; note: string | null }>>;
  image(prompt: string): Promise<AiResult<{ url: string; alt: string; note: string | null }>>;
};
export type FormUi = {
  /** だめな所の出し先 */
  errorEls: Map<string, HTMLElement>;
  /** 値が変わった（path：変わった項目） */
  changed: (path: string) => void;
  upload: Upload;
  /** 部品の名前（id）が、画面の中で重ならないようにする前置き */
  uid: string;
  /** 記事の本文の道具（記事を直す画面だけ） */
  richArticle?: RichArticle;
  /** 写真の「ほかの選び方」（写真素材・AI で作る・いまのホームページ）の道具（HP の画面だけ） */
  photos?: PhotoTools;
};
export type Built = { el: HTMLElement; sync: () => void };

let seq = 0;
const nextId = (ui: FormUi, path: string) => `${ui.uid}-${path.replace(/[^A-Za-z0-9_-]/g, '_')}-${++seq}`;

/* ── 音（声の試聴）：同時に鳴らすのは 1 つ ── */
let playing: { audio: HTMLAudioElement; button: HTMLElement } | null = null;
export function stopAudio() {
  if (!playing) return;
  try { playing.audio.pause(); } catch { /* そのまま */ }
  playing.button.setAttribute('aria-pressed', 'false');
  playing.button.textContent = '試聴';
  playing = null;
}
export function audioButton(url: string, label: string): HTMLElement {
  const btn = h('button', { type: 'button', class: 'audio-button', 'aria-pressed': 'false', 'aria-label': `${label}を試聴`, 'data-testid': 'audio-play' }, '試聴');
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (playing?.button === btn) return stopAudio();
    stopAudio();
    const audio = new Audio(url);
    audio.preload = 'none';
    playing = { audio, button: btn };
    btn.setAttribute('aria-pressed', 'true');
    btn.textContent = '止める';
    const end = () => { if (playing?.audio === audio) stopAudio(); };
    audio.addEventListener('ended', end);
    audio.addEventListener('error', end);
    void audio.play().catch(end);
  });
  return btn;
}

/* ── HTML の本文（richtext）：出すときも、取り出すときも、決めた要素だけ ── */
// 記事の形を変えないように、見出しの段（h2〜h4）・リンク・画像・表・引用・コードも、そのまま取り出す（属性は href・src・alt だけ）
const RICH_KEEP: Record<string, string> = {
  P: 'p', BR: 'br', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', U: 'u', H2: 'h2', H3: 'h3', H4: 'h4', UL: 'ul', OL: 'ol', LI: 'li', BLOCKQUOTE: 'blockquote', DIV: 'p',
  A: 'a', IMG: 'img', HR: 'hr', PRE: 'pre', CODE: 'code', MARK: 'mark', SMALL: 'small', SUB: 'sub', SUP: 'sup', FIGCAPTION: 'figcaption',
  TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TR: 'tr', TD: 'td', TH: 'th',
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;');
const httpsOnly = (raw: string | null) => { try { const u = new URL(raw ?? ''); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; } };
export function richHtml(root: Node): string {
  let out = '';
  let nodes = 0;
  const walk = (n: Node, depth: number) => {
    for (const c of Array.from(n.childNodes)) {
      if (++nodes > 6000) return;
      if (c.nodeType === Node.TEXT_NODE) { out += esc(c.textContent ?? ''); continue; }
      if (c.nodeType !== Node.ELEMENT_NODE) continue;
      const el = c as Element;
      const tag = RICH_KEEP[el.tagName.toUpperCase()];
      if (!tag || depth > 12) { walk(c, depth + 1); continue; }
      if (tag === 'br' || tag === 'hr') { out += `<${tag}>`; continue; }
      if (tag === 'img') {
        const src = httpsOnly(el.getAttribute('src'));
        if (src) out += `<img src="${escAttr(src)}" alt="${escAttr((el.getAttribute('alt') ?? '').slice(0, 200))}" loading="lazy">`;
        continue;
      }
      if (tag === 'a') {
        const href = safeHref(el.getAttribute('href'));
        if (!href) { walk(c, depth + 1); continue; }
        out += `<a href="${escAttr(href)}">`;
        walk(c, depth + 1);
        out += '</a>';
        continue;
      }
      out += `<${tag}>`;
      walk(c, depth + 1);
      out += `</${tag}>`;
    }
  };
  walk(root, 0);
  return out.replace(/<p><\/p>/g, '').trim();
}

/* 預けたばかりのファイルの見た目（file_id → 絵の URL・名前）。画面を出し直しても、まだ保存していない画像・ファイルを同じに出す */
const picked = new Map<string, { url: string | null; name: string }>();
function remember(fileId: string, url: string | null, name: string) {
  picked.delete(fileId);
  picked.set(fileId, { url, name });
  if (picked.size > 40) for (const k of picked.keys()) { picked.delete(k); break; }
}

/** 無いもの（null・false）を除く（append・replaceChildren は、無いものを受け取れない） */
const some = (...n: Array<Node | null | false | undefined>): Node[] => n.filter((x): x is Node => !!x);
const asValues = (v: Value | undefined): Values => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Values) : {});
const asItems = (v: Value | undefined): Values[] => (Array.isArray(v) ? (v as unknown[]).filter((x): x is Values => !!x && typeof x === 'object' && !Array.isArray(x)) : []);
/** datetime-local の欄の形（その端末の時刻で、YYYY-MM-DDTHH:MM） */
function localInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** perLine：1 行に 1 つの欄。max は 1 行の長さの上限なので、字数は数えず、長すぎる行があるときだけ知らせる */
/** quiet：上限に近づくまでは数を出さない（1 行の欄・上限の大きい欄。いつも出すと、画面が数字だらけになる） */
function counter(max: number | null, lines: number | null, read: () => string, perLine = false, quiet = false): { el: HTMLElement | null; update: () => void } {
  if (max === null && lines === null) return { el: null, update: () => undefined };
  const el = h('span', { class: 'counter', 'aria-hidden': 'true' });
  const update = () => {
    const v = read();
    el.hidden = quiet && max !== null && Array.from(v).length < max * 0.7;
    const parts: string[] = [];
    let over = false;
    if (max !== null && !perLine) { const n = Array.from(v).length; parts.push(`${n} / ${max} 字`); over = over || n > max; }
    if (lines !== null) { const n = lineCount(v); parts.push(`${n} / ${lines} 行`); over = over || n > lines; }
    if (max !== null && perLine && longLine(v, max)) { parts.push(`1 行 ${max} 字まで`); over = true; }
    el.textContent = parts.join('・');
    el.classList.toggle('over', over);
  };
  update();
  return { el, update };
}

function optionList(options: Option[], pick: (o: Option) => HTMLElement, cls: string, role: string, labelledby: string): HTMLElement {
  return h('div', { class: cls, role, 'aria-labelledby': labelledby }, ...options.map(pick));
}

/** 開いたままにした「くわしい設定」（保存して画面を出し直しても、開いておく）。鍵は、項目の並び */
const openFine = new Set<string>();

/** 項目のまとまりを組み立てる。values：このまとまりの値の入れ物。prefix：だめな所の鍵の前置き（「group.」「repeat.0.」） */
export function buildFields(fields: Field[], values: Values, prefix: string, ui: FormUi): Built {
  const syncs: Array<() => void> = [];
  const root = h('div', { class: 'fields' });
  const fine: Array<{ label: string; el: HTMLElement }> = [];   // 「くわしい設定」にたたむ項目
  const syncAll = () => { for (const s of syncs) s(); };

  for (const f of fields) {
    const path = prefix + f.key;
    const id = nextId(ui, path);
    const labelId = `${id}-label`;
    const set = (v: Value) => { values[f.key] = v; syncAll(); ui.changed(path); };
    const error = h('p', { class: 'field-error', role: 'alert', hidden: true, 'data-testid': 'field-error', 'data-path': path });
    ui.errorEls.set(path, error);
    const help = f.help ? h('p', { class: 'field-help', id: `${id}-help`, text: f.help }) : null;
    const mark = f.required && !f.readonly ? h('span', { class: 'required', text: '必須' }) : null;
    const label = (forId?: string) => h('label', { class: 'field-label', id: labelId, for: forId }, f.label || '（名前なし）', mark);
    const wrap = h('div', { class: `field field-${f.type}${f.readonly ? ' readonly' : ''}`, 'data-key': path, 'data-type': f.type });
    const described = help ? `${id}-help` : undefined;
    let childSync: (() => void) | null = null;
    const tail: Node[] = [];                 // 説明のあとに置くもの（足す候補など）

    switch (f.type) {
      case 'text': {
        const c = counter(f.max, null, () => String(values[f.key] ?? ''), false, true);
        const both = { id, placeholder: f.placeholder ?? undefined, autocomplete: 'off', readonly: f.readonly || undefined, 'aria-describedby': described, 'aria-required': f.required ? 'true' : undefined };
        // ふつうの文字の欄：長いときは下へ伸びる（住所・検索に出す題名など、右に隠れる分を無くす）。電話・メール・URL・数は、専用のキーボードの 1 行の欄
        // 数（input が number。larubot の「顧客の自由な項目」）：小数点の打てる数字のキーボード。中身は文字のまま送る（「1,000」「12.5」も、入れたとおり）
        const input = f.input === 'text' ? oneLine(h('textarea', both) as HTMLTextAreaElement)
          : h('input', { ...both, type: f.input === 'number' ? 'text' : f.input, inputmode: f.input === 'number' ? 'decimal' : f.input, autocapitalize: 'off', spellcheck: 'false' }) as HTMLInputElement;
        input.value = String(values[f.key] ?? '');
        input.addEventListener('input', () => { values[f.key] = input.value; c.update(); syncAll(); ui.changed(path); });
        // URL の欄：「example.com」だけを入れたら、欄を離れるときに https:// を付ける
        if (f.input === 'url') input.addEventListener('change', () => { const v = withScheme(input.value); if (v !== input.value) { input.value = v; input.dispatchEvent(new Event('input')); } });
        wrap.append(h('div', { class: 'field-head' }, label(id), c.el), input);
        break;
      }
      case 'textarea': {
        const c = counter(f.max, f.lines ? f.maxLines : null, () => String(values[f.key] ?? ''), f.lines, !f.lines && (f.max ?? 0) > 500);
        const area = h('textarea', { id, placeholder: f.placeholder ?? undefined, readonly: f.readonly || undefined, 'aria-describedby': described, 'aria-required': f.required ? 'true' : undefined });
        area.value = String(values[f.key] ?? '');
        // いちばん低い高さ。まだ空のときは、薄く出している書き方の例が、最後まで読める高さにする
        const lowest = () => { area.rows = Math.max(f.lines ? 3 : 2, area.value ? 0 : Math.min(4, Math.ceil((f.placeholder?.length ?? 0) / 19))); };
        lowest();
        area.addEventListener('input', () => { values[f.key] = area.value; c.update(); lowest(); syncAll(); ui.changed(path); });
        growing(area);
        wrap.append(h('div', { class: 'field-head' }, label(id), c.el), area);
        if (f.suggest.length && !f.readonly) {
          tail.push(h('div', { class: 'suggest', role: 'group', 'aria-label': `${f.label}に足す` }, ...f.suggest.map((s) => h('button', { type: 'button', class: 'chip add', 'data-testid': 'suggest',
            onClick: () => {
              const now = area.value.split('\n').map((x) => x.trim());
              if (now.includes(s.value)) return;
              area.value = area.value.trim() ? `${area.value.replace(/\s+$/, '')}\n${s.value}` : s.value;
              area.dispatchEvent(new Event('input'));
            } }, s.label))));
        }
        break;
      }
      case 'number': {
        // マイナスを入れることがある欄（min が無い・0 より小さい）：inputmode を付けない。小数点つきの数字のキーボードには、iPhone ではマイナスが無い
        // （HP の商品の「価格との差」・larubot の値引きの行の単価。larubot の「Web の返事 11」の 3 章）。付けないと、数字と記号のキーボードになる
        const signed = f.min === null || f.min < 0;
        const input = h('input', { id, type: 'number', inputmode: signed ? undefined : 'decimal', value: values[f.key] === null || values[f.key] === undefined ? '' : String(values[f.key]),
          min: f.min ?? undefined, max: f.max ?? undefined, step: f.step ?? undefined, readonly: f.readonly || undefined, 'aria-describedby': described });
        input.addEventListener('input', () => set(input.value.trim() === '' || Number.isNaN(input.valueAsNumber) ? null : input.valueAsNumber));
        wrap.append(label(id), h('div', { class: 'with-unit' }, input, f.unit ? h('span', { class: 'unit', text: f.unit }) : null));
        break;
      }
      case 'toggle': {
        const sw = h('button', { id, type: 'button', class: 'switch', role: 'switch', 'aria-checked': values[f.key] === true ? 'true' : 'false', 'aria-labelledby': labelId, 'aria-describedby': described, disabled: f.readonly || undefined, 'data-testid': 'switch' },
          h('span', { class: 'switch-knob', 'aria-hidden': 'true' }));
        sw.addEventListener('click', () => { const on = sw.getAttribute('aria-checked') !== 'true'; sw.setAttribute('aria-checked', on ? 'true' : 'false'); set(on); });
        // 名前の所を押しても切り替わる（押せる所を広くする）
        wrap.append(h('div', { class: 'toggle-row' }, h('span', { class: 'field-label', id: labelId, onClick: () => { if (!f.readonly) sw.click(); } }, f.label, mark), sw));
        break;
      }
      case 'select': {
        // 選び先の名前が長い（14 字より長い）・説明つきのとき：小さな画面で選ぶ。選んだ名前は、切らずに全部出す
        // （端末の選ぶ欄は、長い名前を途中で切るので、いまの設定が読めなくなる）
        if (f.options.some((o) => Array.from(o.label).length > 14 || o.help)) {
          const now = h('span', { class: 'pick-now' });
          const btn = h('button', { id, type: 'button', class: 'pick', 'aria-haspopup': 'dialog', 'aria-describedby': described, disabled: f.readonly || undefined, 'data-testid': 'pick' }, now);
          const paintNow = () => {
            const o = f.options.find((x) => x.value === values[f.key]);
            now.textContent = o ? o.label : '選んでください';
            btn.classList.toggle('empty', !o);
            btn.setAttribute('data-value', o ? o.value : '');
          };
          paintNow();
          btn.addEventListener('click', () => {
            const sheet = openSheet({ title: f.label || '選ぶ', testid: 'pick-sheet' },
              h('div', { class: 'radio-cards pick-list', role: 'radiogroup', 'aria-label': f.label || '選ぶ' }, ...f.options.map((o) => {
                const main = h('button', { type: 'button', class: 'radio-main', role: 'radio', 'aria-checked': values[f.key] === o.value ? 'true' : 'false', 'data-value': o.value, 'data-testid': 'pick-option' },
                  h('span', { class: 'radio-dot', 'aria-hidden': 'true' }),
                  h('span', { class: 'radio-text' }, h('span', { class: 'radio-label', text: o.label }), o.help ? h('span', { class: 'radio-help', text: o.help }) : null));
                main.addEventListener('click', () => { set(o.value); paintNow(); sheet.close(); });
                return h('div', { class: 'radio-card' }, main);
              })));
          });
          wrap.append(label(id), btn);
          break;
        }
        const sel = h('select', { id, disabled: f.readonly || undefined, 'aria-describedby': described, 'aria-required': f.required ? 'true' : undefined });
        const current = values[f.key];
        // まだ選んでいないとき：「選んでください」を出す（larubot の選び先に空の値があれば、それを使う）
        if ((current === null || current === undefined) && !f.options.some((o) => o.value === '')) sel.append(h('option', { value: '', disabled: true, selected: true, hidden: true }, '選んでください'));
        for (const o of f.options) sel.append(h('option', { value: o.value, selected: o.value === current || undefined }, o.label));
        sel.addEventListener('change', () => set(sel.value));
        wrap.append(label(id), sel);
        break;
      }
      case 'radio': {
        const cards: HTMLElement[] = [];
        const group = optionList(f.options, (o) => {
          const main = h('button', { type: 'button', class: 'radio-main', role: 'radio', 'aria-checked': values[f.key] === o.value ? 'true' : 'false', disabled: f.readonly || undefined, 'data-value': o.value, 'data-testid': 'radio' },
            h('span', { class: 'radio-dot', 'aria-hidden': 'true' }),
            h('span', { class: 'radio-text' }, h('span', { class: 'radio-label', text: o.label }), o.help ? h('span', { class: 'radio-help', text: o.help }) : null));
          main.addEventListener('click', () => { for (const c of cards) c.setAttribute('aria-checked', c === main ? 'true' : 'false'); set(o.value); });
          cards.push(main);
          return h('div', { class: 'radio-card' }, main, o.audio ? audioButton(o.audio, o.label) : null);
        }, 'radio-cards', 'radiogroup', labelId);
        wrap.append(h('span', { class: 'field-label', id: labelId }, f.label, mark), group);
        break;
      }
      case 'multi': {
        const picked = () => (Array.isArray(values[f.key]) ? (values[f.key] as string[]) : []);
        const group = optionList(f.options, (o) => {
          const chip = h('button', { type: 'button', class: 'chip', 'aria-pressed': picked().includes(o.value) ? 'true' : 'false', disabled: f.readonly || undefined, 'data-value': o.value, 'data-testid': 'chip' }, o.label);
          chip.addEventListener('click', () => {
            const on = chip.getAttribute('aria-pressed') !== 'true';
            chip.setAttribute('aria-pressed', on ? 'true' : 'false');
            const now = new Set(picked());
            if (on) now.add(o.value); else now.delete(o.value);
            set(f.options.map((x) => x.value).filter((x) => now.has(x)));   // larubot の並びのまま送る
          });
          return chip;
        }, 'chips', 'group', labelId);
        // 曜日のように、短い選び先が 5〜8 個のときは、同じ幅で 1 行に並べる
        if (f.options.length >= 5 && f.options.length <= 8 && f.options.every((o) => Array.from(o.label).length <= 2)) {
          group.classList.add('even');
          group.style.gridTemplateColumns = `repeat(${f.options.length}, minmax(0, 1fr))`;
        }
        wrap.append(h('span', { class: 'field-label', id: labelId }, f.label, mark), group);
        break;
      }
      case 'time':
      case 'date':
      case 'datetime': {
        const type = f.type === 'datetime' ? 'datetime-local' : f.type;
        const start = typeof values[f.key] === 'string' ? (values[f.key] as string) : null;
        const input = h('input', { id, type, value: f.type === 'datetime' ? localInput(start) : start ?? '', min: f.min ?? undefined, max: f.max ?? undefined, readonly: f.readonly || undefined, 'aria-describedby': described });
        input.addEventListener('input', () => {
          if (!input.value) return set(null);
          if (f.type !== 'datetime') return set(input.value);
          const d = new Date(input.value);
          set(Number.isNaN(d.getTime()) ? null : d.toISOString());
        });
        wrap.append(label(id), input);
        break;
      }
      case 'color': {
        const now = typeof values[f.key] === 'string' ? (values[f.key] as string) : null;
        const code = h('span', { class: 'color-code', text: now ?? '未設定' });
        const input = h('input', { id, type: 'color', value: now ?? '#0369A1', disabled: f.readonly || undefined, 'aria-describedby': described });
        input.addEventListener('input', () => { code.textContent = input.value.toUpperCase(); set(input.value.toUpperCase()); });
        wrap.append(label(id), h('div', { class: 'color-row' }, input, code));
        break;
      }
      case 'secret': {
        // 入っている値は larubot が返さない（set だけ）。入れたときだけ送る。入れている文字は伏せる（「見せる」で確かめられる）
        // type="password" にはしない（iOS が「パスワードを保存」を出すため）。文字は CSS で伏せる（.secret-input）
        const input = h('input', { id, type: 'text', class: 'secret-input', value: '', placeholder: f.set ? '変えるときだけ入れます' : f.placeholder ?? undefined,
          maxlength: f.max !== null ? String(f.max) : undefined, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
          readonly: f.readonly || undefined, 'aria-describedby': described, 'data-testid': 'secret-input' }) as HTMLInputElement;
        input.addEventListener('input', () => set(input.value));
        const reveal = h('button', { type: 'button', class: 'link', 'aria-pressed': 'false', 'data-testid': 'secret-reveal', onClick: () => {
          const show = !input.classList.contains('shown');
          input.classList.toggle('shown', show);
          reveal.textContent = show ? '隠す' : '見せる';
          reveal.setAttribute('aria-pressed', String(show));
        } }, '見せる');
        wrap.append(h('div', { class: 'field-head' }, label(id), f.set ? h('span', { class: 'pill-quiet', text: '入っています' }) : null),
          h('div', { class: 'secret-row' }, input, f.readonly ? null : reveal));
        break;
      }
      case 'image':
      case 'file': {
        const isImage = f.type === 'image';
        const status = h('p', { class: 'hint', role: 'status', hidden: true });
        const preview = h('div', { class: 'upload-preview' });
        const paint = (url: string | null, name: string | null, later?: string | null) => {
          const empty = () => h('span', { class: 'upload-empty', text: name ?? (values[f.key] ? '設定済み' : 'まだありません') });
          // 読めない画像は、次の住所（預けた先）を試し、それも読めなければ、絵の代わりに文字を出す
          // （Android では、選んだ写真のファイルを 2 回目に読めないことがある。2026-12-27 に本番で確かめた）
          const show = (at: string | null, next: string | null) => preview.replaceChildren(isImage && at ? h('img', { src: at, alt: `${f.label}（いまの画像）`, referrerpolicy: 'no-referrer', onError: () => (next && next !== at ? show(next, null) : preview.replaceChildren(empty())) }) : empty());
          show(url, later ?? null);
        };
        // はじめの見た目：保存してあるもの。まだ保存していない入力（ほかのまとまりを保存して出し直したあと）なら、預けたときのもの
        const start = values[f.key];
        const mine = typeof start === 'string' && start !== f.fileId ? picked.get(start) ?? null : null;
        if (mine) paint(mine.url, mine.name);
        else if (start === f.fileId) paint(f.url, null);
        // 繰り返しの中の写真（HP：ファイルの印が写真の URL そのもの）。保存してある写真は、その URL で見せる
        else if (isImage && typeof start === 'string' && /^https:\/\//.test(start)) paint(start, null);
        else paint(null, typeof start === 'string' ? '選んだファイル（まだ保存していません）' : null);
        const pick = h('input', { id, type: 'file', class: 'visually-hidden', accept: pickTypes(f.accept, isImage), disabled: f.readonly || undefined });
        const clear = h('button', { type: 'button', class: 'link danger', hidden: !values[f.key] || undefined, 'data-testid': 'upload-clear', onClick: () => { pick.value = ''; paint(null, null); clear.hidden = true; set(null); } }, '外す');
        pick.addEventListener('change', async () => {
          const file = pick.files?.[0];
          if (!file) return;
          if (f.maxMb !== null && file.size > f.maxMb * 1024 * 1024) { status.textContent = `${f.maxMb}MB までのファイルを選んでください。`; status.hidden = false; pick.value = ''; return; }
          status.textContent = '預けています…'; status.hidden = false;
          const r = await ui.upload(file, isImage ? undefined : 'file');
          if (!wrap.isConnected) return;
          if (!r.ok) { status.textContent = r.message; pick.value = ''; return; }
          status.hidden = true;
          const shown = isImage ? URL.createObjectURL(file) : r.url;
          remember(r.fileId, isImage && r.url ? r.url : shown, file.name);
          paint(shown, file.name, r.url);
          clear.hidden = false;
          set(r.fileId);
        });
        // 端末の写真のほかの選び方（HP の写真の欄。どれを出すかは、記述の sources）
        const others = isImage && !f.readonly && ui.photos && f.sources.length ? h('button', { type: 'button', class: 'upload-pick other', 'data-testid': 'upload-other', onClick: () => {
          status.hidden = true;
          photoSourceSheet({ label: f.label, sources: f.sources, industry: f.industry, aspect: f.aspect, tools: ui.photos!, live: () => wrap.isConnected,
            done: (url) => { pick.value = ''; remember(url, url, ''); paint(url, null); clear.hidden = false; set(url); } });
        } }, 'ほかの選び方') : null;
        wrap.append(h('span', { class: 'field-label', id: labelId }, f.label, mark), h('div', { class: 'upload' }, preview,
          h('div', { class: 'upload-actions' }, f.readonly ? null : h('label', { class: 'upload-pick', for: id, role: 'button', 'data-testid': 'upload-pick' }, isImage ? '画像を選ぶ' : 'ファイルを選ぶ'), pick, others, clear)), status);
        break;
      }
      case 'files': {
        // ファイルを何個か付ける（メールの添付・CSV の取り込み）。選ぶたびに larubot に預けて、file_id の並びを値にする
        const status = h('p', { class: 'hint', role: 'status', hidden: true });
        const list = h('ul', { class: 'file-list', 'data-testid': 'files-list' });
        const ids = (): string[] => (Array.isArray(values[f.key]) ? (values[f.key] as string[]) : []);
        const paintList = () => {
          list.replaceChildren(...ids().map((fid) => {
            const m = picked.get(fid);
            return h('li', { class: 'file-item' }, h('span', { class: 'file-name', text: m?.name ?? '付けたファイル' }),
              f.readonly ? null : h('button', { type: 'button', class: 'link danger', 'data-testid': 'files-remove', onClick: () => { set(ids().filter((x) => x !== fid)); paintList(); syncPick(); } }, '外す'));
          }));
          list.hidden = !ids().length;
        };
        const pick = h('input', { id, type: 'file', class: 'visually-hidden', multiple: f.max === 1 ? undefined : true, accept: pickTypes(f.accept, false), disabled: f.readonly || undefined }) as HTMLInputElement;
        const pickLabel = h('label', { class: 'upload-pick', for: id, role: 'button', 'data-testid': 'files-pick' }, 'ファイルを選ぶ');
        const syncPick = () => { const full = f.max !== null && ids().length >= f.max; pickLabel.hidden = full || f.readonly; };
        pick.addEventListener('change', async () => {
          const chosen = Array.from(pick.files ?? []);
          pick.value = '';
          if (!chosen.length) return;
          const room = f.max === null ? chosen.length : Math.max(0, f.max - ids().length);
          const take = chosen.slice(0, room);
          const notes: string[] = [];
          if (take.length < chosen.length) notes.push(`${f.max} 個までです。`);
          for (const file of take) {
            if (f.maxMb !== null && file.size > f.maxMb * 1024 * 1024) { notes.push(`「${file.name}」は ${f.maxMb}MB を超えています。`); continue; }
            status.textContent = `預けています…（${file.name}）`; status.hidden = false;
            const r = await ui.upload(file, 'file');
            if (!wrap.isConnected) return;
            if (!r.ok) { notes.push(`「${file.name}」：${r.message}`); continue; }
            remember(r.fileId, r.url, file.name);
            set([...ids().filter((x) => x !== r.fileId), r.fileId]);
            paintList(); syncPick();
          }
          status.textContent = notes.join(' '); status.hidden = !notes.length;
        });
        paintList(); syncPick();
        wrap.append(h('span', { class: 'field-label', id: labelId }, f.label, mark), list,
          h('div', { class: 'upload-actions' }, pickLabel, pick), status);
        break;
      }
      case 'richtext': {
        const c = counter(f.max, null, () => String(values[f.key] ?? '').replace(/<[^>]*>/g, ''));
        const editor = h('div', { id, class: 'rich article-body', contenteditable: f.readonly ? 'false' : 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': labelId, 'aria-describedby': described, 'data-testid': 'rich' });
        // はじめの中身：決めた要素だけに作り直して入れる（見出しの段・リンクはそのまま）。利用者が触るまでは、larubot の文字のまま持つ（触っていないのに「変えた」にしない）
        editor.append(...Array.from(renderArticleBody(String(values[f.key] ?? ''), { edit: true }).childNodes));
        // 本文の中のリンクは、押しても移らない（直す欄のため）
        editor.addEventListener('click', (ev) => { if ((ev.target as Element | null)?.closest?.('a')) ev.preventDefault(); });
        const read = () => { values[f.key] = richHtml(editor); c.update(); syncAll(); ui.changed(path); };
        editor.addEventListener('input', read);
        const tool = (text: string, cmd: string, arg?: string) => h('button', { type: 'button', class: 'rich-tool', 'data-cmd': cmd,
          onClick: () => { editor.focus(); try { document.execCommand(cmd, false, arg); } catch { /* 使えない端末では、そのまま */ } read(); } }, text);
        const art = f.readonly ? null : ui.richArticle ?? null;
        const tools = f.readonly ? null : h('div', { class: 'rich-tools', role: 'toolbar', 'aria-label': '文字の飾り' }, tool('太字', 'bold'),
          ...(art ? [tool('見出し', 'formatBlock', 'h2'), tool('小見出し', 'formatBlock', 'h3')] : [tool('見出し', 'formatBlock', 'h3')]),
          tool('本文', 'formatBlock', 'p'), tool('箇条書き', 'insertUnorderedList'));
        const aiStatus = art ? h('p', { class: 'hint', role: 'status', 'data-testid': 'rich-ai-status', hidden: true }) : null;
        if (art && tools && aiStatus) {
          const say = (text: string) => { aiStatus.textContent = text; aiStatus.hidden = !text; };
          // 本文の中で最後に選んでいた所（ボタンを押すと選びが外れる端末があるため、覚えておく）。画面が替わったら、聞くのをやめる
          let saved: Range | null = null;
          let attached = false;
          const onSel = () => {
            if (!editor.isConnected) { if (attached) document.removeEventListener('selectionchange', onSel); return; }
            attached = true;
            const sel = document.getSelection();
            if (sel && sel.rangeCount && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) saved = sel.getRangeAt(0).cloneRange();
          };
          document.addEventListener('selectionchange', onSel);
          const inEditor = (r: Range | null) => (r && editor.contains(r.commonAncestorContainer) ? r : null);
          const BLOCK = 'p,li,h2,h3,h4,blockquote,td,th,pre,figcaption';
          /**
           * 選んだ所を、直した文に入れ替える。
           * ・答えが 1 つの段落で、1 つの段落（見出し・箇条の 1 行など）の中を選んだとき：段落の枠を外して、文だけを入れる
           * ・答えが段落 2 つ以上で、段落（p）の中を選んだとき：その段落を、選んだ所の前と後ろに分けて、間に答えの段落をそのまま入れる
           *   （段落の中に段落を作らない。larubot の 36 回目の 2 章：段落 2 つ以上は、段落のまま入れる）
           * ・箇条の 1 行・表の枡・引用の中は、段落のまま入れられる。見出しなど段落を入れられない所は、改行でつなぐ
           * ・いくつもの段落にまたがって選んだときは、答えをそのまま入れる
           */
          const replaceRange = (r: Range, html: string) => {
            const made = renderArticleBody(html, { edit: true });
            const parts = Array.from(made.childNodes).filter((n) => n.nodeType === Node.ELEMENT_NODE || (n.textContent ?? '').trim());
            const multi = parts.filter((n) => n.nodeType === Node.ELEMENT_NODE).length >= 2;
            const host = (r.commonAncestorContainer.nodeType === Node.ELEMENT_NODE ? r.commonAncestorContainer as Element : r.commonAncestorContainer.parentElement)?.closest(BLOCK);
            const inline = !!host && editor.contains(host);
            const unwrap = () => {
              const nodes: Node[] = [];
              for (const n of parts) {
                if (n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName === 'P') {
                  if (nodes.length) nodes.push(document.createElement('br'));
                  nodes.push(...Array.from(n.childNodes));
                } else nodes.push(n);
              }
              return nodes;
            };
            if (inline && host && multi && host.tagName === 'P') {
              const tail = document.createRange();
              tail.setStart(r.endContainer, r.endOffset);
              tail.setEnd(host, host.childNodes.length);
              const after = tail.extractContents();
              r.deleteContents();
              let last: ChildNode = host;
              for (const n of parts) { last.after(n); last = n as ChildNode; }
              if ((after.textContent ?? '').trim() || (after as DocumentFragment).querySelector?.('img')) { const p = document.createElement('p'); p.append(after); last.after(p); }
              if (!(host.textContent ?? '').trim() && !host.querySelector('img')) host.remove();
              read();
              return;
            }
            const asBlocks = !inline || (multi && !!host && /^(LI|TD|TH|BLOCKQUOTE)$/.test(host.tagName));
            const frag = document.createDocumentFragment();
            frag.append(...(asBlocks ? parts : unwrap()));
            r.deleteContents();
            r.insertNode(frag);
            read();
          };
          /** 画像は、選んでいた所の段落のすぐ後ろ（どこも選んでいなければ、本文のいちばん後ろ）に、1 つの段落として入れる */
          const insertImage = (r: Range | null, url: string, alt: string) => {
            const p = h('p', {}, h('img', { src: url, alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
            let block: Node | null = r ? r.endContainer : null;
            while (block && block.parentNode !== editor) block = block.parentNode;
            if (block && block.parentNode === editor) editor.insertBefore(p, block.nextSibling); else editor.append(p);
            read();
          };
          tools.append(
            h('button', { type: 'button', class: 'rich-tool ai', 'data-testid': 'rich-ai-fix', onClick: () => {
              const r = inEditor(saved);
              if (!r || r.collapsed) return say('直したい所を、指でなぞって選んでから押してください。');
              const box = document.createElement('div');
              box.append(r.cloneContents());
              const html = richHtml(box);
              if (!html.replace(/<[^>]*>/g, '').trim()) return say('直したい所を、指でなぞって選んでから押してください。');
              if (html.length > 4000) return say('選んだ所が長すぎます（4,000 字まで）。短く選んでください。');
              say('');
              aiSheet({ title: '選んだ所を AI で直す', text: '直した文を、選んだ所に入れます（まだ保存しません。読んでから「保存する」を押してください）。',
                label: '直し方', placeholder: '例：やさしい言い方にする・塗料のことも入れる', max: 200, ok: '直す', testid: 'rich-ai-fix-sheet',
                run: async (instruction) => {
                  const res = await art.rewrite(html, instruction);
                  if (!res.ok) return res;
                  if (!editor.isConnected) return { ok: true };
                  replaceRange(r, res.value.html);
                  say(res.value.note ?? '選んだ所を直しました（まだ保存していません）。');
                  return { ok: true };
                } });
            } }, 'AI で直す'),
            h('button', { type: 'button', class: 'rich-tool ai', 'data-testid': 'rich-ai-image', onClick: () => {
              const r = inEditor(saved);
              say('');
              aiSheet({ title: 'AI で画像を入れる', text: '作った画像を、本文に入れます（まだ保存しません）。選んでいた所の段落の後ろに入ります。',
                label: 'どんな画像か', placeholder: '例：外壁を塗る職人のイラスト', max: 200, ok: '作って入れる', testid: 'rich-ai-image-sheet',
                run: async (prompt) => {
                  const res = await art.image(prompt);
                  if (!res.ok) return res;
                  if (!editor.isConnected) return { ok: true };
                  insertImage(r, res.value.url, res.value.alt || prompt.slice(0, 100));
                  say(res.value.note ?? '画像を入れました（まだ保存していません）。');
                  return { ok: true };
                } });
            } }, 'AI で画像'));
        }
        wrap.append(...some(h('div', { class: 'field-head' }, h('span', { class: 'field-label', id: labelId }, f.label, mark), c.el),
          tools, aiStatus, editor));
        break;
      }
      case 'group': {
        if (!values[f.key] || typeof values[f.key] !== 'object' || Array.isArray(values[f.key])) values[f.key] = {};
        const inner = buildFields(f.fields, asValues(values[f.key]), `${path}.`, ui);
        childSync = inner.sync;
        wrap.append(h('fieldset', { class: 'group-box' }, f.label ? h('legend', { text: f.label }) : null, inner.el));
        break;
      }
      case 'repeat': {
        const rep = f as FieldOf<'repeat'>;
        const box = h('div', { class: 'repeat', 'data-testid': 'repeat' });
        let inner: Built[] = [];
        // item_label が行の項目の key（larubot）なら、その値が見出し。ほかの文字（HP）なら、1 件の呼び名
        const headField = rep.itemLabel ? rep.fields.find((x) => x.key === rep.itemLabel) ?? null : null;
        const word = rep.itemLabel && !headField ? rep.itemLabel : null;
        // 見出しに出している、読むだけの項目（担当者の名前など）は、行の中にもう一度は出さない
        const rowFields = headField?.readonly ? rep.fields.filter((x) => x !== headField) : rep.fields;
        const paint = () => {
          // 作り直す前に、この中のだめな所の出し先を捨てる（番号がずれるため）
          for (const k of Array.from(ui.errorEls.keys())) if (k.startsWith(`${path}.`)) ui.errorEls.delete(k);
          const items = asItems(values[f.key]);
          values[f.key] = items;
          const canAdd = !f.readonly && (f.max === null || items.length < f.max);
          const canRemove = !f.readonly && items.length > f.min;
          // 並べ替え：1 件が 1 枚の並びで、足したり消したりできるとき（上から順に見るルール・順に送るメールなど、順番に意味があるもの）
          const canMove = !f.readonly && rep.sortable && !f.compact && items.length > 1 && (canAdd || canRemove);
          const head = (i: number) => rowHead(rep, asItems(values[f.key])[i] ?? {}, i, canAdd || canRemove);
          const titles: HTMLElement[] = [];
          // 見出しに使う項目を直したら、見出しも直す
          const innerUi: FormUi = { ...ui, changed: (p) => { ui.changed(p); titles.forEach((el, i) => { el.textContent = head(i); }); } };
          inner = items.map((it, i) => buildFields(rowFields, it, `${path}.${i}.`, innerUi));
          const removeButton = (i: number) => h('button', { type: 'button', class: 'link danger', 'data-testid': 'repeat-remove', 'aria-label': `${head(i)} を消す`,
            onClick: () => { const now = asItems(values[f.key]); now.splice(i, 1); values[f.key] = now; paint(); ui.changed(path); } }, '消す');
          const moveButton = (i: number, d: -1 | 1) => h('button', { type: 'button', class: 'link', 'data-testid': d < 0 ? 'repeat-up' : 'repeat-down', 'data-move': String(d),
            'aria-label': `${head(i)} を${d < 0 ? '上' : '下'}へ`, disabled: (d < 0 ? i === 0 : i === items.length - 1) || undefined,
            onClick: () => {
              const now = asItems(values[f.key]);
              const j = i + d;
              if (j < 0 || j >= now.length) return;
              [now[i], now[j]] = [now[j], now[i]];
              values[f.key] = now;
              paint(); ui.changed(path);
              // 動かした行を追いかける（同じ向きに、続けて押せるように。端に着いたら、逆の向きのボタンへ）
              const row = box.querySelectorAll<HTMLElement>(':scope > .repeat-item')[j];
              (row?.querySelector<HTMLElement>(`[data-move="${d}"]:not([disabled])`) ?? row?.querySelector<HTMLElement>('[data-move]:not([disabled])'))?.focus();
            } }, d < 0 ? '上へ' : '下へ');
          box.classList.toggle('compact', f.compact);
          box.replaceChildren(...some(
            // compact：1 件を 1 行に（項目を横に並べ、右の端に「消す」）。ふつうは、見出し（名前か番号・並べ替え・消す）の下に項目を縦に並べる
            ...items.map((_, i) => {
              if (f.compact) return h('div', { class: 'repeat-item compact', 'data-testid': 'repeat-item', role: 'group', 'aria-label': head(i) }, inner[i].el, canRemove ? removeButton(i) : null);
              const title = h('span', { class: 'repeat-title', 'data-testid': 'repeat-title', text: head(i) });
              titles.push(title);
              return h('div', { class: 'repeat-item', 'data-testid': 'repeat-item' },
                h('div', { class: 'repeat-head' }, title,
                  canMove || canRemove ? h('span', { class: 'repeat-tools' },
                    canMove ? h('span', { class: 'repeat-move' }, moveButton(i, -1), moveButton(i, 1)) : null,
                    canRemove ? removeButton(i) : null) : null),
                inner[i].el);
            }),
            items.length ? null : h('p', { class: 'hint', text: f.empty ?? 'まだありません。' }),
            canAdd ? h('button', { type: 'button', class: f.compact ? 'link repeat-add' : 'secondary', 'data-testid': 'repeat-add',
              onClick: () => { const now = asItems(values[f.key]); now.push(blankItem(rep)); values[f.key] = now; paint(); ui.changed(path); box.querySelector<HTMLElement>(':scope > .repeat-item:last-of-type input, :scope > .repeat-item:last-of-type textarea')?.focus(); } },
              `＋ ${f.addLabel ?? (word ? `${word}を足す` : '足す')}`) : null));
          for (const b of inner) b.sync();
        };
        paint();
        childSync = () => { for (const b of inner) b.sync(); };
        wrap.append(h('span', { class: 'field-label', id: labelId }, f.label, mark), box);
        break;
      }
      default:
        continue;
    }
    if (help) wrap.append(help);
    wrap.append(...tail, error);
    if (f.fine) fine.push({ label: f.label.replace(/（.*?）/g, ''), el: wrap }); else root.append(wrap);
    syncs.push(() => { wrap.hidden = !isShown(f, values); childSync?.(); });
  }
  if (fine.length) {
    const names = [...new Set(fine.map((x) => x.label).filter(Boolean))];
    const fold = h('details', { class: 'fold fine', 'data-testid': 'fine' }, h('summary', { text: `くわしい設定（${names.slice(0, 4).join('・')}${names.length > 4 ? ' など' : ''}）` }), ...fine.map((x) => x.el)) as HTMLDetailsElement;
    const key = fields.map((f) => f.key).join(',');
    if (openFine.has(key)) fold.open = true;
    fold.addEventListener('toggle', () => { if (fold.open) openFine.add(key); else openFine.delete(key); });
    root.append(fold);
    syncs.push(() => { fold.hidden = fine.every((x) => x.el.hidden); });
  }
  syncAll();
  return { el: root, sync: syncAll };
}

/**
 * 数の欄に、数字として読めないものが入っている所（「1,000」を貼り付けた、など）。
 * type=number の欄は、読めない中身を「空」として渡す。そのまま送ると、入れたつもりの数が消えるので、送る前に止めて、わけを出す
 */
export function badNumbers(root: ParentNode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('.field-number input'))) {
    const path = el.closest<HTMLElement>('.field')?.dataset.key;
    if (path && el.validity.badInput && !el.closest('[hidden]')) out[path] = '数字だけで入れてください（カンマは要りません）。';
  }
  return out;
}

/** だめな所を出す（errors：鍵 → 文）。出し先の無い鍵の文は、まとめて返す（まとまりの下に出す） */
export function showErrors(ui: FormUi, errors: Record<string, string>): { first: HTMLElement | null; rest: string[] } {
  for (const el of ui.errorEls.values()) { el.hidden = true; el.textContent = ''; }
  let first: HTMLElement | null = null;
  const rest: string[] = [];
  for (const [path, message] of Object.entries(errors)) {
    const el = ui.errorEls.get(path);
    // 出し先が無い・隠れている項目（show_if で出していない）の文は、まとまりの下へ回す（出し先そのものは、ふだん隠してあるので、親から見る）
    if (!el || !el.isConnected || el.parentElement?.closest('[hidden]')) { rest.push(message); continue; }
    el.textContent = message; el.hidden = false;
    el.closest('details')?.setAttribute('open', '');   // たたんだ「くわしい設定」の中なら、開いて見せる
    first = first ?? el;
  }
  return { first, rest };
}
export function clearError(ui: FormUi, path: string) {
  const el = ui.errorEls.get(path);
  if (el && !el.hidden) { el.hidden = true; el.textContent = ''; }
}
