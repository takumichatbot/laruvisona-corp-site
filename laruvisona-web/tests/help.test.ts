import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { HELP_FOR_PATH, helpFor, HELP_SLUGS, helpUrl } from '../lib/help/live';
import { HELP_GROUPS, HELP_TOPICS, helpTopic, plainStep } from '../lib/help/topics';
import { hpRegistry } from '../lib/app-screens/hp';
import SHOTS from '../lib/help/shots.json' with { type: 'json' };

/**
 * 「使い方」（laruhp.com/help・アプリ・管理画面の「さがす」）。2026-12-31
 * いちばん困るのは、書いてあるボタンが、画面に無いこと。[[…]] の言葉を、画面のコードと突き合わせる。
 */
const ROOT = path.join(import.meta.dirname, '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : []; });
const files = [...walk(path.join(ROOT, 'app/laruHP')), ...walk(path.join(ROOT, 'components')), ...['studio-schema.ts', 'laruhp-nav.ts', 'payout-words.ts', 'laru-switch-text.ts', 'affiliate/auto.ts'].map((f) => path.join(ROOT, 'lib', f)).filter(existsSync), ...readdirSync(path.join(ROOT, 'lib')).filter((n) => /payout|payment/.test(n) && n.endsWith('.ts')).map((n) => path.join(ROOT, 'lib', n))]
  .filter((f) => !/laruHP\/(builder|help|admin|bridge|articles|faq)\//.test(f) && !/components\/(help|lp)\//.test(f));
const screens = files.map((f) => readFileSync(f, 'utf8')).join('\n');
const steps = HELP_TOPICS.flatMap((t) => t.tasks.flatMap((k) => [...k.steps.map((x) => x.text), ...(k.notes ?? []), k.lead ?? ''].map((text) => ({ at: `${t.slug}#${k.id}`, text }))).concat(t.phone ? [{ at: t.slug, text: t.phone }] : []));

test('書いてあるボタン・欄・メニューの名前が、本当に画面にある', () => {
  const missing = steps.flatMap(({ at, text }) => [...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]).filter((w) => !screens.includes(w)).map((w) => `${at}「${w}」`));
  assert.deepEqual(missing, []);
});

test('見出し・番号・行き先がそろっている', () => {
  assert.deepEqual(HELP_TOPICS.map((t) => t.slug), HELP_SLUGS, 'ページの名前（lib/help/live.ts）'); assert.deepEqual(HELP_GROUPS.map((g) => HELP_TOPICS.filter((t) => t.group === g.id).length), [4, 4, 4, 4], '一覧の行の終わりがそろう数'); assert.equal(new Set(HELP_SLUGS).size, HELP_SLUGS.length); assert.ok(HELP_GROUPS.every((g) => HELP_TOPICS.some((t) => t.group === g.id)));
  for (const t of HELP_TOPICS) {
    assert.match(t.slug, /^[a-z]+$/); assert.equal(new Set(t.tasks.map((k) => k.id)).size, t.tasks.length, t.slug); assert.ok(t.tasks.length >= 1 && t.title.length <= 20 && t.sub && t.words, t.slug);
    for (const k of t.tasks) {
      assert.ok(k.steps.length >= 1 && k.steps.every((x) => x.text.trim().endsWith('。')), `${t.slug}#${k.id}`);
      const open = k.open?.href; if (open?.startsWith('/')) assert.ok(existsSync(path.join(ROOT, 'app', open.split('?')[0], 'page.tsx')), open); else if (open) assert.match(open, /^https:\/\/(laruhp\.com|laruvisona\.jp)\//);
      if (k.app?.screen) assert.ok(hpRegistry.hasScreen(k.app.screen), `${t.slug}#${k.id}：アプリの画面 ${k.app.screen} が無い`);
    }
  }
});

test('画面ごとの「使い方」が、ある所を指している', () => {
  for (const [from, to] of Object.entries(HELP_FOR_PATH)) {
    const [slug, id] = to.split('#'), t = helpTopic(slug);
    assert.ok(t && (!id || t.tasks.some((k) => k.id === id)), `${from} → ${to}`); assert.equal(helpFor(from), helpUrl(to)); assert.ok(existsSync(path.join(ROOT, 'app', from, 'page.tsx')), from);
  }
});

test('写真は、書いてある分だけ、ちゃんとある（大きすぎない）', () => {
  const names = HELP_TOPICS.flatMap((t) => t.tasks.flatMap((k) => k.steps.flatMap((x) => (x.shot ? [`${t.slug}/${x.shot}`] : [])))), sizes = SHOTS as Record<string, number[]>, dir = path.join(ROOT, 'public/images/help');
  assert.deepEqual(Object.keys(sizes).sort(), [...names].sort(), '大きさの表（lib/help/shots.json）'); assert.ok(Object.values(sizes).every((x) => (x.length === 2 || x.length === 4) && x.every((n) => n > 300)));
  const want = names.flatMap((n) => [`${n}.webp`, ...(sizes[n].length === 4 ? [`${n}-s.webp`] : [])]);
  assert.equal(new Set(want).size, want.length, '同じ写真を 2 回使っている');
  for (const w of want) { const p = path.join(dir, w); assert.ok(existsSync(p), `写真が無い：${w}（tools/guide/shots.mjs）`); assert.ok(statSync(p).size < 160_000, `重い：${w}`); }
  const have = existsSync(dir) ? readdirSync(dir).flatMap((d) => readdirSync(path.join(dir, d)).map((n) => `${d}/${n}`)) : [];
  assert.deepEqual(have.filter((h) => !want.includes(h)), [], '使っていない写真');
});

test('しるしを外した文（アプリ・検索・構造化データ）', () => {
  assert.equal(plainStep('ホームで [[編集する]] を押します。'), 'ホームで 編集する を押します。');
  assert.equal(plainStep('ホームで [[編集する]] を押します。', true), 'ホームで「編集する」を押します。');
});
