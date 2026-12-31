import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { WAKE_JS } from '../lib/page-wake.ts';

/** 公開のページのまね：眠っている script と、窓の知らせ・時計だけ */
function page(scripts: Record<string, string>[], readyState = 'interactive') {
  const listeners: Record<string, ((e: unknown) => void)[]> = {}, timers: { at: number; fn: () => void }[] = [], woke: Record<string, string>[] = [];
  let now = 0;
  const node = (attrs: Record<string, string>, text: string) => ({ attrs, textContent: text, parentNode: null as unknown, get attributes() { return Object.entries(attrs).map(([name, value]) => ({ name, value })); }, getAttribute: (n: string) => attrs[n] ?? null, setAttribute: (n: string, v: string) => { attrs[n] = v; } });
  const asleep = scripts.map(({ text = '', ...attrs }) => node({ ...attrs, type: 'text/lhp-inert' }, text));
  for (const s of asleep) s.parentNode = { replaceChild: (next: { attrs: Record<string, string>; text?: string }, old: unknown) => { woke.push({ ...next.attrs, ...(next.text ? { text: next.text } : {}) }); asleep.splice(asleep.indexOf(old as never), 1); } };
  const on = (n: string, fn: (e: unknown) => void) => { (listeners[n] ??= []).push(fn); };
  const document = { readyState, addEventListener: on, createElement: () => node({}, ''), querySelectorAll: (q: string) => { assert.equal(q, '.laru-published script[type="text/lhp-inert"]'); return [...asleep]; } };
  vm.runInNewContext(WAKE_JS, { document, window: { addEventListener: on }, setTimeout: (fn: () => void, ms: number) => timers.push({ at: now + ms, fn }), String });
  return { woke, asleep, fire: (n: string, e: unknown = {}) => { for (const f of listeners[n] ?? []) f(e); }, wait: (ms: number) => { now += ms; for (const t of timers.splice(0).filter((x) => (x.at <= now ? true : (timers.push(x), false)))) t.fn(); } };
}
const CHUNK = { filename: 'https://laruhp.com/_next/static/chunks/a.js' };

test('読める端末：React が先に起こしたあとは、何もしない', () => {
  const p = page([{ text: 'a()' }]);
  p.asleep.length = 0; p.fire('load'); p.wait(5000);
  assert.deepEqual(p.woke, []);
});

test('React のファイルを読めなかった知らせ（書き方・読み込み）で、すぐに 1 回だけ起こす。順番・行き先・元の種類は、そのまま', () => {
  for (const e of [CHUNK, { target: { src: CHUNK.filename } }]) {
    const p = page([{ text: 'a()' }, { src: '/x.js', defer: '' }, { text: '{"@type":"x"}', 'data-lhp-orig-type': 'application/ld+json' }]);
    p.fire('error', e); p.wait(299); assert.equal(p.woke.length, 0); p.wait(1);
    assert.deepEqual(p.woke, [{ text: 'a()' }, { src: '/x.js', defer: '' }, { type: 'application/ld+json', text: '{"@type":"x"}' }]);
    p.fire('error', e); p.fire('load'); p.wait(9000); assert.equal(p.woke.length, 3);
  }
});

test('ページの途中で知らせが来たら、本文がそろってから起こす', () => {
  const p = page([{ text: 'a()' }], 'loading');
  p.fire('error', CHUNK); p.wait(1000); assert.equal(p.woke.length, 0);
  p.fire('DOMContentLoaded'); p.wait(300); assert.equal(p.woke.length, 1);
});

test('知らせが来なくても、読み込みが済んで 2.5 秒たって眠ったままなら起こす。ほかの不具合の知らせでは、急がない', () => {
  const p = page([{ text: 'a()' }]);
  p.fire('error', { filename: 'https://larubot.tokyo/static/embed.js' }); p.fire('error', { target: { src: 'https://example.jp/photo.jpg' } }); p.fire('error', {});
  p.wait(1000); assert.equal(p.woke.length, 0);
  p.fire('load'); p.wait(2499); assert.equal(p.woke.length, 0); p.wait(1); assert.equal(p.woke.length, 1);
  const done = page([{ text: 'a()' }], 'complete'); done.wait(2500); assert.equal(done.woke.length, 1, 'もう読み終わっているとき');
});

test('古い端末でも読める書き方だけで書いてある・HTML の中に置ける', () => {
  assert.doesNotMatch(WAKE_JS, /=>|\b(?:let|const|class|async)\b|`|\?\.|\?\?|\.\.\.|\(\?</);
  assert.doesNotMatch(WAKE_JS, /<\/|<!--/);
});
