/*
  手元の検証専用の操作口（2026-12-01）。--mode debug-local で VITE_DEVDRIVER を渡したビルドにだけ入る。
  release には入らない：main.ts が import.meta.env.MODE で分岐し（ビルド時に定数になり、この部品ごと消える）、
  scripts/check-release.mjs が release の dist にこの部品の文字列が無いことを確かめる。

  Mac の 127.0.0.1:5559（Android エミュレーターからは 10.0.2.2:5559）で動く tools/isolated/native/native-check.mjs から、
  決めた操作だけを受け取り、この画面の DOM と端末の保存領域に対して行う。任意のコードは動かさない（eval しない）。
  ログインの情報（トークン）そのものは返さない（有る・無いだけ）。
*/
import { Preferences } from '@capacitor/preferences';
import { Capacitor } from '@capacitor/core';
import { secureStore } from './store';
import { SESSION_KEY } from './auth';
import { LARU_SESSION_KEY } from './laru-auth-core';
import { androidTextScale, isAndroid, openNotificationSettings, thisDevice } from './device';
import { readKeep } from './keep';

type Cmd = { id: string; op: string; sel?: string; n?: number; value?: string; key?: string; name?: string; ms?: number; path?: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
function must(sel: string) { const el = q(sel); if (!el) throw new Error(`no element: ${sel}`); return el; }

async function waitFor(pred: () => boolean, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (pred()) return true; await sleep(100); }
  throw new Error(`timeout: ${what}`);
}

/** React 等の画面でなくても値の変更として扱われるよう、値を入れて input／change を出す */
function fill(el: HTMLElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** main.ts から渡す、読み取り専用の口（操作口のためだけ。release には入らない） */
type Hooks = { entryTrace?: () => string[] };
let hooks: Hooks = {};

async function run(c: Cmd): Promise<unknown> {
  const sel = c.sel ?? '';
  switch (c.op) {
    case 'ping': return { platform: Capacitor.getPlatform(), href: location.href, title: q('h1')?.textContent ?? '' };
    case 'fill': fill(must(sel), c.value ?? ''); return true;
    case 'click': {
      const el = c.n ? (document.querySelectorAll(sel)[c.n] as HTMLElement | undefined) : must(sel);   // n：何番目か（0 から。書かなければ最初の 1 つ）
      if (!el) throw new Error(`no element: ${sel}[${c.n}]`);
      el.click(); return true;
    }
    case 'text': return q(sel)?.textContent ?? null;
    case 'value': return (q(sel) as HTMLInputElement | null)?.value ?? null;
    case 'attr': return q(sel)?.getAttribute(c.name ?? '') ?? null;
    case 'attrAt': return document.querySelectorAll(sel)[c.n ?? 0]?.getAttribute(c.name ?? '') ?? null;
    case 'attrIncludes': return (q(sel)?.getAttribute(c.name ?? '') ?? '').includes(c.value ?? '');
    case 'count': return document.querySelectorAll(sel).length;
    case 'disabled': return (q(sel) as HTMLButtonElement | null)?.disabled ?? null;
    case 'wait': return waitFor(() => !!q(sel), c.ms ?? 15000, sel);
    case 'waitGone': return waitFor(() => !q(sel), c.ms ?? 15000, `gone ${sel}`);
    case 'waitText': return waitFor(() => (q(sel)?.textContent ?? '').includes(c.value ?? ''), c.ms ?? 15000, `${sel} ~ ${c.value}`);
    case 'rect': {
      const r = must(sel).getBoundingClientRect();
      const vv = window.visualViewport;
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, innerHeight: innerHeight, innerWidth: innerWidth, vvHeight: vv?.height ?? null, vvTop: vv?.offsetTop ?? null, dpr: devicePixelRatio };
    }
    case 'safeArea': {
      const bar = q('header.bar') ?? q('.login-body');   // ログインの画面は見出しの帯が無い（2026-12-14）。本文の枠の上の余白を測る
      const cs = bar ? getComputedStyle(bar) : null;
      // OS が返す安全領域（ステータスバー・ノッチ・Dynamic Island の高さ）を測る
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
      document.body.append(probe);
      const ps = getComputedStyle(probe);
      const inset = { top: parseFloat(ps.paddingTop) || 0, bottom: parseFloat(ps.paddingBottom) || 0 };
      probe.remove();
      return { headerPaddingTop: cs?.paddingTop ?? null, headerTop: bar?.getBoundingClientRect().top ?? null, inset, innerWidth, innerHeight };
    }
    case 'active': { const a = document.activeElement as HTMLElement | null; return a ? { tag: a.tagName, field: a.getAttribute('data-field'), id: a.id } : null; }
    case 'scrollTo': must(sel).scrollIntoView({ block: 'center' }); return true;
    case 'blur': (document.activeElement as HTMLElement | null)?.blur(); return true;
    case 'scrollY': window.scrollTo(0, c.n ?? 0); return true;
    case 'scrollEnd': window.scrollTo(0, document.documentElement.scrollHeight); return true;
    case 'escape': document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;
    // 画面を全部回る確かめ（tools/isolated/native/laru-screens-walk.mjs）用：今の画面の様子をまとめて返す
    case 'look': {
      const all = (s2: string) => Array.from(document.querySelectorAll<HTMLElement>(s2));
      const text = q('main')?.innerText ?? '';
      return {
        h1: q('h1')?.textContent ?? '', loading: all('main .note').some((n) => n.textContent === '読み込んでいます…'),
        sheet: !!q('.sheet'), preview: !!q('[data-testid="preview-overlay"]'), back: !!q('[data-testid="nav-back"]'),
        menu: all('[data-testid="menu-item"]').map((x) => x.getAttribute('data-screen')), rows: all('main [data-testid="screen-row"]').filter((x) => x.tagName === 'BUTTON').length,
        buttons: all('main button').length, labels: all('main button').map((x) => (x.textContent ?? '').slice(0, 40)), tabs: all('[data-testid="screen-tabs"] button').length, chars: text.length, y: Math.round(window.scrollY), wide: document.documentElement.scrollWidth > innerWidth, height: document.documentElement.scrollHeight, view: innerHeight,
        bad: (text.match(/[^\n]*(読み込めません|読み取れません|つながりません|表示できません|エラー)[^\n]*/g) ?? []).slice(0, 3).map((x) => x.slice(0, 100)),
      };
    }
    case 'hidden': return q(sel)?.hidden ?? null;
    case 'nav': location.href = c.path ?? './'; return true;
    case 'reload': setTimeout(() => location.reload(), 50); return true;
    // 端末の保存領域：名前だけ・有無だけを返す（中身のトークンは返さない）
    case 'prefs.keys': return (await Preferences.keys()).keys;
    // 通知を「受け取る」にした端末のつもりにする（OS の許可の窓は、ここからは押せないため）。書けるのは、この印だけ
    case 'prefs.pushOptIn': await Preferences.set({ key: `laruhp.app.push.optin:${c.value ?? ''}`, value: '1' }); return true;
    case 'prefs.draftText': {
      // 控えに残った本文（検証用。下書きの中身は秘密ではない）
      const raw = (await Preferences.get({ key: c.key ?? '' })).value;
      if (!raw || !(c.key ?? '').startsWith('laruhp.app.draft:')) return null;
      const d = JSON.parse(raw) as { blocks_json?: { pages?: Array<{ blocks?: Array<{ data?: { text?: string } }> }> } };
      return d.blocks_json?.pages?.[0]?.blocks?.[1]?.data?.text ?? null;
    }
    case 'session.inSecureStore': return !!(await secureStore.getItem(SESSION_KEY));
    case 'laruSession.inSecureStore': return !!(await secureStore.getItem(LARU_SESSION_KEY));
    // 端末の部品（Android の plugins/laru-keep・LaruDevicePlugin など）を、本物の端末で確かめる口（tools/isolated/native/laru-android-check.mjs）。
    // 返すのは、種類・倍率・保存しているメールアドレスだけ（パスワードは返さない・読まない）
    case 'device.info': return { android: isAndroid(), thisDevice: thisDevice(), textScale: isAndroid() ? await androidTextScale() : null, textK: document.documentElement.style.getPropertyValue('--text-k') || null, large: document.documentElement.dataset.text ?? null };
    case 'device.notificationSettings': await openNotificationSettings(); return true;
    case 'keep.state': return readKeep();
    // 通知から開いた行き先の門（entry-gate.ts）で、何がどの順に起きたか（行き先は種類だけ）
    case 'entry.trace': return hooks.entryTrace?.() ?? [];
    default: throw new Error(`unknown op: ${c.op}`);
  }
}

export function startDevDriver(base: string, h: Hooks = {}) {
  hooks = h;
  const session = Math.random().toString(36).slice(2, 10);
  const loop = async () => {
    for (;;) {
      let cmd: Cmd | null = null;
      try {
        const r = await fetch(`${base}/next?session=${session}&platform=${Capacitor.getPlatform()}`, { cache: 'no-store' });
        if (r.status !== 200) { await sleep(r.status === 204 ? 0 : 1000); continue; }
        cmd = await r.json() as Cmd;
      } catch { await sleep(1000); continue; }
      let res: { ok: boolean; value?: unknown; error?: string };
      try { res = { ok: true, value: await run(cmd) }; } catch (e) { res = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      await fetch(`${base}/result`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cmd.id, session, ...res }) }).catch(() => undefined);
    }
  };
  void loop();
}
