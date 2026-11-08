/*
  LARU HP 管理アプリ（試作・同梱画面）。2026-11-08
  ・この画面だけがネイティブ機能（写真の選択・通知・保存領域）を使う。サーバーの画面・プレビュー・外部ページは
    この画面の中では開かず、アプリ内ブラウザ（@capacitor/browser。この画面の権限を持たない）で開く。
  ・保存・公開・画像の変換・権利の判定は、既存の API（laruvisona.jp）をそのまま使う。ここでは作り直さない。
  ・編集できる項目の決まりと、写真を替えたときの扱いは、Web の制作画面と同じもの（lib/studio-schema.ts・lib/studio-image.ts）を読む。
  ・利用者が入れた文字は、HTML として差し込まない（textContent だけ）。
*/
import './style.css';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { BLOCK_DEFS, blockLabel } from '@/lib/studio-schema';
import { editStudioBlock } from '@/lib/studio-image';
import { exportToHTML } from '@/lib/html-export';
import { pagesFromBlocksJson } from '@/lib/site-export';
import type { Block, Page as SitePage, SEOSettings, SiteSettings } from '@/types/laruHP';
import { supabase, currentSession } from './auth';
import { api, ApiError } from './api';
import { routeFromUrl, type AppRoute } from './routes';
import { readDraft, writeDraft, clearDraft, decide, type AppDraft } from './drafts';
import { CONFIG } from './config';

type Page = { id: string; name: string; path: string; blocks: Block[]; seo?: unknown };
type SiteState = {
  id: string; name: string; published: boolean; pages: Page[];
  version: string | null;              // サーバーに保存されている中身の版
  dirty: boolean; saving: boolean; failed: string; conflict: boolean;
  held: AppDraft | null;               // 自動では戻さなかった控え
  restored: boolean;
  meta: { seo: SEOSettings; settings: SiteSettings; industry?: string; slug?: string };   // プレビューの書き出しに使う（編集はしない）
};

const app = document.getElementById('app')!;
let account: { id: string; email: string } | null = null;
let pending: AppRoute | null = null;   // ログイン前に通知から開いた行き先（ログイン後に戻す）
let site: SiteState | null = null;
let uploading = false;
let lastPhoto: { blob: Blob; name: string; blockId: string; key: string; pageIdx: number } | null = null;

/* ── 小さな DOM の道具（利用者の文字は textContent でだけ入れる） ── */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Array<Node | string | null | false>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'text') el.textContent = String(v);
    else el.setAttribute(k, String(v));
  }
  for (const kid of kids) if (kid !== null && kid !== false) el.append(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  return el;
}
function screen(title: string, ...body: Array<Node | null | false>) {
  app.replaceChildren(...[
    h('header', { class: 'bar' },
      h('h1', { text: title }),
      account ? h('button', { class: 'ghost', type: 'button', onClick: logout, 'data-testid': 'logout' }, 'ログアウト') : null),
    h('main', { class: 'body' }, ...body),
    CONFIG.envLabel ? h('p', { class: 'env', text: `接続先：${CONFIG.envLabel}` }) : null,
  ].filter((n): n is HTMLElement => n !== null));
}
const note = (text: string, kind: 'info' | 'warn' | 'error' = 'info', testid?: string) =>
  h('p', { class: `note ${kind}`, role: kind === 'error' ? 'alert' : 'status', text, 'data-testid': testid });

/* ── ログイン ── */
function loginScreen(message = '') {
  const email = h('input', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true, id: 'email', 'aria-label': 'メールアドレス' });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true, id: 'password', 'aria-label': 'パスワード' });
  const error = h('p', { class: 'note error', role: 'alert', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary' }, 'ログイン');
  const form = h('form', {
    onSubmit: async (e: Event) => {
      e.preventDefault();
      submit.setAttribute('disabled', ''); error.hidden = true;
      const { error: err } = await supabase.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      submit.removeAttribute('disabled');
      if (err) { error.textContent = 'メールアドレスまたはパスワードが正しくありません'; error.hidden = false; return; }
      await afterLogin();
    },
  },
  h('label', { for: 'email', text: 'メールアドレス' }), email,
  h('label', { for: 'password', text: 'パスワード' }), password,
  error, submit);
  screen('LARU HP',
    message ? note(message, 'warn', 'login-message') : null,
    h('p', { class: 'lead', text: 'LARU HP をご利用中のアカウントでログインしてください。' }),
    form,
    // パスワードを忘れた・Google で登録した人：再設定のメールを、アプリの中から既存の API で頼む。
    // Web のページを開かない（Web のログイン画面から新規登録・料金の画面へ進めてしまうため）。ここで新しい登録や購入はさせない
    h('button', { type: 'button', class: 'link', 'data-testid': 'reset-open', onClick: () => resetScreen(email.value) }, 'パスワードを忘れた・パスワードを設定していない'),
  );
}

function resetScreen(prefill = '') {
  const email = h('input', { id: 'reset-email', type: 'email', autocomplete: 'username', inputmode: 'email', required: true, value: prefill });
  const status = h('p', { class: 'note info', 'data-testid': 'reset-status', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary' }, '再設定のメールを送る');
  const form = h('form', {
    onSubmit: async (ev: Event) => {
      ev.preventDefault();
      submit.setAttribute('disabled', '');
      try {
        // ログイン前なのでトークンは付けない
        const res = await fetch(`${CONFIG.apiBase}/api/auth/request-password-reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.value.trim() }), cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        // 登録の有無は答えない（既存の API と同じ）
        status.textContent = 'このメールアドレスで登録があれば、再設定のメールを送りました。メールのリンクから新しいパスワードを決めて、この画面に戻ってログインしてください。';
      } catch { status.textContent = '送れませんでした。時間をおいてもう一度お試しください。'; }
      status.hidden = false;
      submit.removeAttribute('disabled');
    },
  }, h('label', { for: 'reset-email', text: 'メールアドレス' }), email, submit);
  screen('パスワードの再設定',
    h('p', { class: 'lead', text: 'Google で登録した方も、ここでパスワードを決めると、アプリにメールアドレスとパスワードでログインできます。' }),
    form, status,
    h('button', { type: 'button', class: 'secondary', onClick: () => loginScreen() }, 'ログインに戻る'));
}

async function afterLogin() {
  const s = await currentSession();
  if (!s) return loginScreen();
  account = { id: s.user.id, email: s.user.email ?? '' };
  const go = pending; pending = null;
  if (go && go.kind === 'contacts') return contactsScreen(go.siteId);
  if (go && go.kind === 'site') return openSite(go.siteId);
  return sitesScreen();
}

async function logout() {
  // 通知の登録を外す（ストアアプリの端末トークンは、本実装で API を足す。試作では未接続）
  site = null; lastPhoto = null;
  await supabase.auth.signOut().catch(() => undefined);
  account = null;
  loginScreen('ログアウトしました。');
}

/* ── サイト一覧 ── */
async function sitesScreen() {
  screen('サイト', note('読み込んでいます…'));
  try {
    const { sites } = await api('/api/sites') as { sites: Array<{ id: string; name: string; published: boolean }> };
    screen('サイト',
      h('ul', { class: 'list', 'data-testid': 'sites' }, ...sites.map((s) =>
        h('li', {}, h('button', { type: 'button', class: 'row', onClick: () => openSite(s.id), 'data-site': s.id },
          h('span', { class: 'name', text: s.name }), h('span', { class: 'meta', text: s.published ? '公開中' : '未公開' }))))),
      sites.length ? null : note('サイトがありません。サイトの作成は、Web 版の LARU HP から行えます。'),
      h('button', { type: 'button', class: 'secondary', onClick: accountScreen }, 'アカウントと契約'),
    );
  } catch (e) { handleError(e, sitesScreen); }
}

/* ── サイト（写真・文章・保存・プレビュー・公開） ── */
async function openSite(id: string) {
  screen('サイト', note('読み込んでいます…'));
  try {
    const body = await api(`/api/sites/${encodeURIComponent(id)}`) as { site: Record<string, unknown>; content_version?: string };
    const raw = body.site.blocks_json as { v?: number; pages?: Page[] } | Block[];
    const pages: Page[] = !Array.isArray(raw) && raw?.v === 2 && Array.isArray(raw.pages) ? raw.pages
      : [{ id: 'page-main', name: 'トップページ', path: '/', blocks: Array.isArray(raw) ? raw : [] }];
    site = { id, name: String(body.site.name || ''), published: !!body.site.published, pages, version: body.content_version ?? null,
      dirty: false, saving: false, failed: '', conflict: false, held: null, restored: false,
      meta: { seo: (body.site.seo_json || {}) as SEOSettings, settings: (body.site.settings_json || {}) as SiteSettings,
        industry: (body.site.industry as string) || undefined, slug: (body.site.slug as string) || undefined } };
    const kept = account ? await readDraft(account.id, id) : null;
    if (kept) {
      const d = decide(kept, site.version);
      if (d === 'restore') { site.pages = (kept.blocks_json as { pages: Page[] }).pages; site.dirty = true; site.restored = true; }
      else if (d === 'hold') site.held = kept;
    }
    renderSite();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return screen('サイト', note('このサイトは表示できません（このアカウントのサイトではないか、削除されています）。', 'error', 'site-denied'), backButton());
    handleError(e, () => openSite(id));
  }
}

function backButton() { return h('button', { type: 'button', class: 'secondary', onClick: sitesScreen }, 'サイト一覧へ'); }

async function keepDraft() {
  if (!site || !account) return;
  await writeDraft({ account: account.id, siteId: site.id, blocks_json: { v: 2, pages: site.pages }, baseVersion: site.version, at: Date.now() });
}

function markEdited() { if (!site) return; site.dirty = true; site.failed = ''; void keepDraft(); renderStatusOnly(); }

function renderStatusOnly() {
  const el = document.querySelector('[data-testid="save-status"]');
  if (el && site) el.textContent = statusText();
  document.querySelector('[data-testid="publish"]')?.toggleAttribute('disabled', !site || site.dirty || site.saving || !!site.failed);
}
function statusText() {
  if (!site) return '';
  if (site.saving) return '保存しています…';
  if (site.failed) return `保存できていません：${site.failed}`;
  if (site.dirty) return '保存していない変更があります（この端末に控えています）';
  return '保存済み';
}

function renderSite() {
  if (!site) return;
  const s = site;
  const page = s.pages[0];
  const fields: Node[] = [];
  for (const block of page.blocks) {
    const def = BLOCK_DEFS[block.type as string];
    if (!def) continue;
    const editable = def.fields.filter((f) => f.type === 'text' || f.type === 'multiline' || f.type === 'image');
    if (!editable.length) continue;
    const box = h('section', { class: 'block', 'data-block': block.id }, h('h2', { text: blockLabel(block) }));
    for (const f of editable) {
      const value = String(block.data?.[f.key] ?? '');
      if (f.type === 'image') {
        box.append(h('div', { class: 'photo' },
          value ? h('img', { src: value, alt: '', loading: 'lazy' }) : h('span', { class: 'empty', text: '写真なし' }),
          h('button', { type: 'button', class: 'secondary', disabled: uploading || undefined, 'data-photo': `${block.id}:${f.key}`,
            onClick: () => pickPhoto(block.id, f.key) }, `${f.label}を替える`)));
      } else {
        const input = f.type === 'multiline'
          ? h('textarea', { rows: 3, 'data-field': `${block.id}:${f.key}`, 'aria-label': f.label })
          : h('input', { type: 'text', 'data-field': `${block.id}:${f.key}`, 'aria-label': f.label });
        (input as HTMLInputElement).value = value;
        input.addEventListener('input', () => {
          const i = page.blocks.findIndex((b) => b.id === block.id);
          page.blocks[i] = editStudioBlock(page.blocks[i], f.key, (input as HTMLInputElement).value);
          markEdited();
        });
        box.append(h('label', { text: f.label }), input);
      }
    }
    fields.push(box);
  }
  screen(s.name,
    s.conflict ? h('div', { class: 'note warn', role: 'alert', 'data-testid': 'conflict' },
      '別の画面や端末で、このサイトが更新されています。この画面の変更は消していません（上書きもしていません）。',
      h('button', { type: 'button', class: 'secondary', onClick: () => reloadKeepingDraft() }, '最新の内容を読み込む')) : null,
    s.held ? h('div', { class: 'note info', 'data-testid': 'held-draft' },
      'この端末に、保存していない変更が残っています。そのあとに別の画面・端末で保存されたため、自動では戻していません。',
      h('button', { type: 'button', class: 'secondary', onClick: () => {
        s.pages = (s.held!.blocks_json as { pages: Page[] }).pages; s.held = null; s.restored = true; s.dirty = true;
        // 最新の内容の上に、この端末の変更を選んで開いた。控えの元の版を最新に付け替える（次の保存は、最新に対する変更として扱う）
        void keepDraft(); renderSite();
      } }, 'この端末の変更を開く')) : null,
    s.restored ? note('前回保存できていなかった編集を、この端末から戻しました。まだ保存していません。', 'info', 'restored') : null,
    h('p', { class: 'status', 'data-testid': 'save-status', text: statusText() }),
    lastPhoto && !uploading ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'photo-retry', onClick: () => uploadPhoto() }, '写真をもう一度送る') : null,
    ...fields,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'primary', 'data-testid': 'save', onClick: save, disabled: s.saving || undefined }, '保存'),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'preview', onClick: preview }, 'プレビュー'),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'publish', onClick: publish, disabled: (s.dirty || s.saving || !!s.failed) || undefined }, s.published ? 'この内容で公開し直す' : '公開する'),
      h('button', { type: 'button', class: 'link', onClick: () => contactsScreen(s.id) }, '受付一覧'),
      // 細かいデザインの編集は Web 版で。リンクは出さない（Web の制作画面には契約・料金の画面への導線があるため。初版の方針）
    ),
    h('p', { class: 'note info', 'data-testid': 'publish-note', hidden: true }),
    h('p', { class: 'hint', text: '色や配置などの細かい調整は、パソコン等の Web 版の LARU HP で行えます。' }),
    backButton(),
  );
}

async function reloadKeepingDraft() {
  if (!site) return;
  await keepDraft();       // この画面の変更は控えに残す。読み込んだあと、自動では戻さない（版が違うため）
  await openSite(site.id);
}

async function save() {
  if (!site || site.saving) return;
  const s = site;
  s.saving = true; s.failed = ''; renderStatusOnly();
  try {
    const sent = JSON.stringify({ blocks_json: { v: 2, pages: s.pages }, ...(s.version ? { expected_version: s.version } : {}) });
    const body = await api(`/api/sites/${encodeURIComponent(s.id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: sent });
    s.version = (body.content_version as string) ?? s.version;
    s.dirty = false; s.conflict = false; s.restored = false;
    if (account) await clearDraft(account.id, s.id);
  } catch (e) {
    // 食い違い・通信断・期限切れのどれでも、画面の編集と端末の控えは残す。自動で送り直さない
    if (e instanceof ApiError && e.status === 409) s.conflict = true;
    if (e instanceof ApiError && e.status === 401) { await keepDraft(); return loginScreen('ログインの期限が切れました。もう一度ログインしてください（保存していない変更は、この端末に控えてあります）。'); }
    s.failed = e instanceof Error ? e.message : '保存できませんでした';
    await keepDraft();
  } finally {
    s.saving = false;
    if (site === s) renderSite();
  }
}

async function preview() {
  if (!site) return;
  /*
    いま画面にある内容を、公開と同じ書き出し（lib/html-export.ts）で作って、この画面の上に重ねて見せる。
    ・既存の共有プレビュー（/hp/preview/{token}）は「公開済みの HTML」しか出さないため、公開前の確認には使えない（2026-11-08 に確認）。
    ・iframe は sandbox=""（スクリプトを動かさない・出どころを持たない）。利用者が入れた文字や埋め込みが、
      この画面のネイティブ機能（写真・通知・保存領域）に届かないようにする。リンクも開かない（sandbox で遷移を止める）。
    ・スクリプトで動く部分（タブの切り替え等）は動かない。見た目の確認用で、動きは公開後に Web で確かめる。
  */
  const s = site;
  let html: string;
  try {
    const pages = pagesFromBlocksJson({ v: 2, pages: s.pages as unknown as SitePage[] }, s.meta.seo);
    html = exportToHTML(pages, s.meta.seo, s.meta.settings, s.name || '店名', { name: s.name, industry: s.meta.industry, siteId: s.id, slug: s.meta.slug });
  } catch { return flash('プレビューを作れませんでした。編集内容はそのまま残っています。'); }
  const frame = h('iframe', { sandbox: '', referrerpolicy: 'no-referrer', title: 'プレビュー', 'data-testid': 'preview-frame' });
  frame.srcdoc = html;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'preview', role: 'dialog', 'aria-modal': 'true', 'data-testid': 'preview-overlay' },
    h('div', { class: 'preview-bar' },
      h('span', { text: s.dirty ? 'プレビュー（保存していない変更を含みます）' : 'プレビュー（保存済みの内容）' }),
      h('button', { type: 'button', class: 'ghost', 'data-testid': 'preview-close', onClick: close }, '閉じる')),
    frame);
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  previewClose = close;
}
let previewClose: (() => void) | null = null;

async function publish() {
  if (!site || site.dirty || site.saving) return;
  const s = site;
  const btn = document.querySelector('[data-testid="publish"]');
  btn?.setAttribute('disabled', '');
  try {
    const body = await api(`/api/sites/${encodeURIComponent(s.id)}/publish`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s.version ? { expected_version: s.version } : {}),
    });
    s.published = true;
    if (typeof body.content_version === 'string') s.version = body.content_version;
    flash('公開しました。');
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) { s.conflict = true; renderSite(); return flash(e.message); }
    if (e instanceof ApiError && e.status === 403 && e.body.error === 'subscription_required') {
      // 購入・料金への導線は出さない（初版の方針）。理由と、契約の確認先だけ
      return flash('公開にはご契約が必要です。契約の内容は「アカウントと契約」で確認できます。');
    }
    flash(e instanceof Error ? e.message : '公開できませんでした');
  } finally { btn?.removeAttribute('disabled'); }
}

function flash(text: string) {
  const el = document.querySelector<HTMLElement>('[data-testid="publish-note"]');
  if (el) { el.textContent = text; el.hidden = false; }
}

/* ── 写真：OS の選択画面（写真ライブラリ全体の許可は求めない）→ 既存の /api/images/upload ── */
async function pickPhoto(blockId: string, key: string) {
  if (!site || uploading) return;          // 連打で二重に送らない
  let picked;
  try {
    picked = await Camera.getPhoto({ source: CameraSource.Photos, resultType: CameraResultType.Uri, quality: 85, width: 2000, correctOrientation: true });
  } catch {
    return;                                // 選ぶのをやめた：何もしないで編集に戻る
  }
  if (!picked.webPath) return;
  let blob: Blob;
  try { blob = await (await fetch(picked.webPath)).blob(); } catch { return flash('写真を読み込めませんでした（iCloud 等から取得できない写真の場合は、端末に保存してから選んでください）。'); }
  const ext = /png/.test(blob.type) ? 'png' : /webp/.test(blob.type) ? 'webp' : 'jpg';
  lastPhoto = { blob, name: `photo.${ext}`, blockId, key, pageIdx: 0 };
  await uploadPhoto();
}

async function uploadPhoto() {
  if (!site || !lastPhoto || uploading) return;
  const p = lastPhoto;
  if (p.blob.size > 10 * 1024 * 1024) { lastPhoto = null; return flash('写真が大きすぎます（10MB まで）。'); }
  uploading = true; renderSite();
  try {
    const form = new FormData();
    form.append('file', p.blob, p.name);
    const { url } = await api('/api/images/upload', { method: 'POST', body: form }) as { url: string };
    const page = site.pages[p.pageIdx];
    const i = page.blocks.findIndex((b) => b.id === p.blockId);
    if (i >= 0) page.blocks[i] = editStudioBlock(page.blocks[i], p.key, url);
    lastPhoto = null;                      // 送れたら、もう一度送るボタンは消す
    markEdited();
  } catch (e) {
    // 送れなかった：選んだ写真は持ったまま「もう一度送る」を出す（自動では送り直さない）
    flash(e instanceof Error ? e.message : '写真を送れませんでした');
  } finally {
    uploading = false;
    renderSite();
  }
}

/* ── 受付一覧（通知から開く先） ── */
async function contactsScreen(siteId: string) {
  screen('受付一覧', note('読み込んでいます…'));
  try {
    await api(`/api/sites/${encodeURIComponent(siteId)}`);   // このアカウントのサイトか（違えば 404）
    const { contacts } = await api(`/api/contacts?siteId=${encodeURIComponent(siteId)}`) as { contacts: Array<{ id: string; name?: string; created_at?: string; read?: boolean }> };
    screen('受付一覧',
      h('ul', { class: 'list', 'data-testid': 'contacts' }, ...contacts.map((c) => h('li', {},
        h('span', { class: 'name', text: c.name || '（お名前なし）' }), h('span', { class: 'meta', text: (c.created_at || '').slice(0, 16).replace('T', ' ') })))),
      contacts.length ? null : note('受付はまだありません。'),
      backButton());
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return screen('受付一覧', note('このサイトの受付は表示できません（このアカウントのサイトではありません）。', 'error', 'contacts-denied'), backButton());
    handleError(e, () => contactsScreen(siteId));
  }
}

/* ── アカウントと契約（購入・アップグレード・外部の申込への導線は置かない） ── */
/*
  アカウントと契約（2026-11-08・試作。消す操作はつないでいない）
  ・契約の状態と「いまできないことの理由」を出す。購入・プラン変更・料金の画面への導線は出さない（Web のページも開かない）。
  ・アカウント削除はアプリの中から始められるようにする（Apple 5.1.1(v)・Google Play のアカウント削除の要件）。
    契約中（カード払いの契約が終わっていない）なら、削除の前に解約が要ることと、その手順・問い合わせ先を出す。
  ・本番では、最後のボタンが DELETE /api/account/delete（既存。Bearer で呼べることは隔離環境で確認済み）を呼ぶ。
    試作では呼ばない（data-testid="delete-final" は押せない）。
*/
const STATUS_LABEL: Record<string, string> = { active: 'ご契約中', trialing: 'お試し中', past_due: 'お支払いの確認待ち', unpaid: 'お支払いの確認待ち', canceled: '解約済み', inactive: 'ご契約なし', incomplete: '手続き中', incomplete_expired: 'ご契約なし' };
const ymd = (iso: string | null | undefined) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`; };

async function accountScreen() {
  screen('アカウントと契約', note('読み込んでいます…'));
  let st: Record<string, unknown>;
  try { st = await api('/api/account/status'); } catch (e) { return handleError(e, accountScreen); }
  const status = (st.subscription_status as string | null) ?? null;
  const del = (st.deletion || {}) as { blocked?: boolean; reason?: string | null };
  const cancelableFrom = ymd(st.cancelable_from as string | null);
  const rows = h('dl', { class: 'kv', 'data-testid': 'contract' },
    h('dt', { text: 'ログイン中' }), h('dd', { text: String(st.email ?? account?.email ?? '') }),
    h('dt', { text: '契約' }), h('dd', { 'data-testid': 'contract-status', text: status ? (STATUS_LABEL[status] ?? status) : 'ご契約なし' }),
    st.contract_ends_at ? h('dt', { text: '今の期間の終わり' }) : null, st.contract_ends_at ? h('dd', { text: ymd(st.contract_ends_at as string) }) : null);
  const why = !status || ['canceled', 'inactive', 'incomplete_expired'].includes(status)
    ? note('ご契約がないため、公開と写真のアップロードはできません。アプリからは契約の申し込みや変更はできません。', 'info', 'why-unavailable')
    : status === 'past_due' || status === 'unpaid'
      ? note('お支払いが確認できていないため、公開できないことがあります。お支払い方法の変更は、Web 版のダッシュボードの「サブスクリプション管理」で行えます。', 'warn', 'why-unavailable')
      : null;
  screen('アカウントと契約',
    rows, why,
    h('h2', { text: '解約' }),
    cancelableFrom
      ? note(`最低利用期間中のため、${cancelableFrom}から解約できます（利用規約）。それまでの間も、アカウントの削除の手順はこの下で確認できます。`, 'info', 'cancel-info')
      : note('解約は、Web 版のダッシュボードの「サブスクリプション管理」、またはメール（info@laruvisona.jp）で承ります（利用規約）。アプリの中では料金や契約の変更はできません。', 'info', 'cancel-info'),
    supportButton('解約について問い合わせる'),
    h('h2', { text: 'アカウントの削除' }),
    h('button', { type: 'button', class: 'secondary danger', 'data-testid': 'delete-start', onClick: () => deleteScreen(del) }, 'アカウントの削除へ進む'),
    backButton());
}

/** 問い合わせ（メールを作るだけ。送信は利用者の操作。料金の画面ではない） */
function supportButton(label: string) {
  return h('button', { type: 'button', class: 'link', 'data-testid': 'support', onClick: () => { location.href = 'mailto:info@laruvisona.jp?subject=' + encodeURIComponent('LARU HP アプリからのお問い合わせ'); } }, label);
}

function deleteScreen(del: { blocked?: boolean; reason?: string | null }) {
  const blocked = !!del.blocked;
  const confirm = h('input', { id: 'delete-confirm', type: 'text', autocomplete: 'off', placeholder: '「削除する」と入力', disabled: blocked || undefined });
  const final = h('button', { type: 'button', class: 'primary danger', 'data-testid': 'delete-final', disabled: true }, 'アカウントを削除する（試作：押せません）');
  screen('アカウントの削除',
    h('p', { class: 'lead', text: '削除すると、次のものが消えます。元に戻せません。' }),
    h('ul', { 'data-testid': 'delete-scope' },
      h('li', { text: 'ログイン（このアカウント）とプロフィール' }),
      h('li', { text: 'すべてのサイト（公開中のページも見られなくなります）と、編集中の内容' }),
      h('li', { text: 'アップロードした写真' }),
      h('li', { text: 'この端末に残っている控え（未保存の変更）と通知の登録' })),
    // 残すものの範囲と期間は、法務・税理士の確認が要る（未確定。報告書の未決事項）
    h('p', { class: 'lead', text: '次のものは、会計のために残ります（削除の対象外）。' }),
    h('ul', { 'data-testid': 'delete-retained' },
      h('li', { text: 'お支払いの記録（請求・領収の記録）。決済代行会社（Stripe）と当社の会計の記録に残ります' })),
    blocked
      ? note(del.reason === 'minimum_term'
        ? '今は契約中（最低利用期間中）のため、このままでは削除できません。削除の前に解約が必要です。期間中に削除をご希望の場合は、お問い合わせください。'
        : '今は契約中のため、このままでは削除できません。先に解約を済ませてから、もう一度この画面で削除してください。', 'warn', 'delete-blocked')
      : note('「削除する」と入力すると、削除のボタンが押せるようになります。', 'info', 'delete-ready'),
    blocked ? supportButton('削除・解約について問い合わせる') : null,
    h('label', { for: 'delete-confirm', text: '確認' }), confirm, final,
    h('p', { class: 'hint', text: '試作のため、削除は行いません（本番では、ここで削除し、完了をお知らせします）。' }),
    h('button', { type: 'button', class: 'secondary', onClick: accountScreen }, '戻る'));
}

function handleError(e: unknown, retry: () => void) {
  if (e instanceof ApiError && e.status === 401) return loginScreen('ログインの期限が切れました。もう一度ログインしてください。');
  screen('LARU HP', note(e instanceof Error ? e.message : '読み込めませんでした', 'error', 'load-error'),
    h('button', { type: 'button', class: 'primary', onClick: retry }, 'もう一度読み込む'), account ? backButton() : null);
}

/* ── 起動・通知・戻る操作 ── */
async function start() {
  // 通知・リンクから開かれた場合の行き先（許可した形だけ）
  const initial = new URLSearchParams(location.search).get('open');
  if (initial) pending = routeFromUrl(initial);
  App.addListener('appUrlOpen', ({ url }) => { const r = routeFromUrl(url); if (r.kind !== 'home') { pending = r; void afterLogin(); } });
  App.addListener('backButton', () => { if (previewClose && document.querySelector('[data-testid="preview-overlay"]')) { previewClose(); previewClose = null; return; } if (site) { site = null; void sitesScreen(); } else void App.minimizeApp(); });
  if (Capacitor.isNativePlatform()) {
    // 通知の登録は、利用者が「通知を受け取る」を選んだときだけ（本実装）。試作では受け取りの処理だけ置く
    const { PushNotifications } = await import('@capacitor/push-notifications');
    PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
      const r = routeFromUrl((a.notification.data as Record<string, unknown>)?.url);
      pending = r; void afterLogin();
    });
  }
  await Preferences.migrate().catch(() => undefined);
  const s = await currentSession();
  if (!s) return loginScreen();
  await afterLogin();
}
supabase.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' && account) { account = null; loginScreen('ログインの期限が切れました。もう一度ログインしてください。'); } });
void start();
