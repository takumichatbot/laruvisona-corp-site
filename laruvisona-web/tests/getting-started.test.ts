import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bareSource } from './helpers/bare-source';
import { AFTER_CONTACTS, AFTER_VIEWS, stepsAfterPublish, stepsToPublish } from '../lib/site-home';

/**
 * 「はじめてガイド」に、押せない項目が並んでいた（2026-09）。
 *
 * 1番目の「サイトを作成」は、**どの状態でも押せなかった。**
 * 「サイトを公開」と「独自ドメインを設定」は、いま見ているそのページを指していた。押しても何も起きない。
 * 登録した6人のうち5人がサイトを1つも作らずに消えている。その人たちが見ていた画面の、いちばん上の案内がこれだった。
 *
 * 2026-12-31：手順は lib/site-home.ts の 1 か所になった（アプリの「HP」のホームと同じ中身）。
 * 出すのは components/home/SiteHomeView.tsx、行き先を決めるのは、その中の StepGo。
 */

const read = (p: string) => bareSource(fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const home = () => read('app/laruHP/dashboard/DashboardClient.tsx');
const go = () => { const s = read('components/home/SiteHomeView.tsx'); return s.slice(s.indexOf('function StepGo'), s.indexOf('function Numbers')); };

const block = (type: string, data: Record<string, unknown>) => ({ id: type, type, data });
const draft = { name: '喫茶 余白', published: false, blocks_json: { v: 2, pages: [{ id: 'p', name: 'ホーム', slug: '', blocks: [block('hero', { heading: '【例】ゆっくりできる喫茶店', bgImage: '' })] }] } };

test('まだサイトが無い人には、押せる「作りはじめる」を出す', () => {
  const s = home(), at = s.indexOf('最初のサイトを作りましょう');
  assert.ok(at > 0, 'サイトが無いときの案内が無い');
  assert.match(s.slice(at, at + 3200), /href="\/laruHP\/studio"[\s\S]{0,400}4つの質問から作りはじめる/, 'サイトが無いときに行き先が無い');
});

test('終わっていない手順には、必ず押す所がある（自分自身を指さない）', () => {
  const s = go(), ids = [...stepsToPublish(draft), ...stepsAfterPublish({ ...draft, published: true, view_count: 0 }, 0, { registered: false }),
    ...stepsAfterPublish({ ...draft, published: true, view_count: 0, settings_json: { noIndex: true } }, 0, { registered: false })].filter((x) => !x.done).map((x) => x.id);
  assert.deepEqual([...new Set(ids)].sort(), ['google', 'index', 'photo', 'publish', 'tell', 'try', 'words']);
  for (const id of new Set(ids)) assert.match(s, new RegExp(`if \\(step\\.id === '${id}'\\) return <`), `${id}: 押す所が無い`);
  assert.doesNotMatch(s, /\/laruHP\/dashboard/, 'いま見ている画面を指している');
});

test('例文と見本の写真が残っているあいだは「済み」にしない。直すと、済みになる', () => {
  const byId = (site: Parameters<typeof stepsToPublish>[0]) => Object.fromEntries(stepsToPublish(site).map((x) => [x.id, x.done]));
  assert.deepEqual(byId(draft), { draft: true, words: false, photo: false, publish: false });
  const mine = { ...draft, blocks_json: { v: 2, pages: [{ id: 'p', name: 'ホーム', slug: '', blocks: [block('hero', { heading: 'ゆっくりできる喫茶店', subheading: '駅から 3 分', btnText: '', bgImage: 'https://img.example.com/mise.jpg' })] }] } };
  assert.deepEqual(byId(mine), { draft: true, words: true, photo: true, publish: false });
});

test('済んだ手順には、ボタンを出さない', () => {
  // 済んだ項目までボタンにすると、何が残っているのか分からなくなる。
  assert.match(go(), /if \(step\.done\) return null;/);
});

test('公開したばかりのあいだだけ、次にすることを出す', () => {
  const live = { ...draft, published: true };
  assert.equal(stepsAfterPublish({ ...live, view_count: 0 }, 0, { registered: false }).length, 3);
  assert.deepEqual(stepsAfterPublish({ ...live, view_count: AFTER_VIEWS }, 0, { registered: false }), []);
  assert.deepEqual(stepsAfterPublish({ ...live, view_count: 0 }, AFTER_CONTACTS, { registered: false }), []);
  assert.deepEqual(stepsAfterPublish({ ...draft, view_count: 0 }, 0, { registered: false }), [], '公開していないサイトには出さない');
});
