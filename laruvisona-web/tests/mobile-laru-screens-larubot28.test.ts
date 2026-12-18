import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLaruScreens, parseMenu, parseScreen, type BlockOf, type ScreenRequest } from '../mobile/src/laru-screens.ts';
import { createLaruData, parseArticleDetail, type LaruRequest } from '../mobile/src/laru-data.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';

// larubot.tokyo の本物のコード（12/18 の本番の形）が返した答え（28 回目の返事の例。2026-12-18）。
// SEO の 6 画面・会社の 3 画面・記事を直す／消す口（can_edit・can_delete）・審査用の会社・知らせ（E）
const CID = 'cmp_a';
const RAW = fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply28-20261218.json', import.meta.url), 'utf8').replaceAll('{cid}', CID);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const EX = JSON.parse(RAW) as { screens: Record<string, Raw>; saves: Raw[]; errors: Raw[]; articles: Raw[]; sample: Raw[]; activity: Raw[]; menu_seo: Raw; menu_account_owner: Raw; menu_account_operator: Raw };
const example = (list: Raw[], what: string) => { const e = list.find((x) => String(x.what).startsWith(what)); assert.ok(e, what); return e; };

test('メニュー：SEO は 3 つのまとまりに 6 画面、会社はオーナーに 3 画面・オペレーターに 2 画面（チームは出さない）', () => {
  const seo = parseMenu({ services: [EX.menu_seo] });
  assert.deepEqual(seo?.services[0].groups.map((g) => [g.title, g.items.map((i) => i.screen)]), [
    ['毎日の仕事', ['seo.home', 'seo.create']], ['分析', ['seo.keywords', 'seo.rank']], ['設定', ['seo.autopilot', 'seo.setup']]]);
  const owner = parseMenu({ services: [EX.menu_account_owner] });
  assert.deepEqual(owner?.services[0].groups[0].items.map((i) => i.screen), ['account.profile', 'account.team', 'account.security']);
  const op = parseMenu({ services: [EX.menu_account_operator] });
  assert.deepEqual(op?.services.map((s) => s.service), ['account']);
  assert.deepEqual(op?.services[0].groups[0].items.map((i) => i.screen), ['account.profile', 'account.security']);
});

test('9 つの画面：まとまり・押すもの・入力の欄を 1 つも落とさずに読む', () => {
  for (const [name, raw] of Object.entries(EX.screens)) {
    const s = parseScreen(CID, raw);
    assert.ok(s, name);
    assert.deepEqual(s.blocks.map((b) => b.type), (raw.blocks as Raw[]).map((b) => b.type), `${name} のまとまり`);
    assert.deepEqual(s.actions.map((a) => a.label), ((raw.actions ?? []) as Raw[]).map((a) => a.label), `${name} の押すもの`);
    for (const rb of raw.blocks as Raw[]) {
      if (rb.type === 'form') {
        const b: BlockOf<'form'> | undefined = s.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === rb.id);
        assert.deepEqual(b?.fields.map((f) => `${f.key}:${f.type}`), (rb.fields as Raw[]).map((f) => `${f.key}:${f.type}`), `${name} の ${rb.id}`);
        assert.ok(b?.submit?.path.startsWith(`/api/v1/companies/${CID}/app/`), `${name} の保存の口`);
      }
      if (rb.type === 'list') {
        const b: BlockOf<'list'> | undefined = s.blocks.find((x): x is BlockOf<'list'> => x.type === 'list' && x.id === rb.id);
        assert.equal(b?.items.length, (rb.items as Raw[]).length, `${name} の ${rb.id} の行`);
        (rb.items as Raw[]).forEach((it, i) => assert.deepEqual(b?.items[i].actions.map((a) => a.label), ((it.actions ?? []) as Raw[]).map((a) => a.label), `${name} の ${rb.id} の ${i} 行目の操作`));
      }
    }
  }
});

test('キーワード：行の操作（書き終えたにする・消す）は app の下の口。消すは確かめてから DELETE', () => {
  const s = parseScreen(CID, EX.screens['seo.keywords']);
  const list = s?.blocks.find((x): x is BlockOf<'list'> => x.type === 'list');
  const [toggle, del] = list!.items[0].actions;
  assert.equal(toggle.call?.method, 'POST');
  assert.match(toggle.call!.path, new RegExp(`^/api/v1/companies/${CID}/app/seo/keywords/[^/]+/toggle$`));
  assert.equal(del.call?.method, 'DELETE');
  assert.ok(del.confirm?.text);
});

test('チーム：役割を変える（役割を選ぶ欄つき・PATCH）・チームから外す（確かめ・DELETE）・招待中の行（もう一度送る・取り消す）', () => {
  const s = parseScreen(CID, EX.screens['account.team']);
  const [members, invites] = s!.blocks.filter((x): x is BlockOf<'list'> => x.type === 'list');
  const sato = members.items.find((r) => r.id === '2')!;
  const [role, remove] = sato.actions;
  assert.equal(role.call?.method, 'PATCH');
  assert.deepEqual(role.input.map((f) => `${f.key}:${f.type}`), ['role:select']);
  const opts = role.input[0].type === 'select' ? role.input[0].options.map((o) => o.value) : [];
  assert.ok(!opts.includes('owner') && !opts.includes('admin'), 'オーナー・管理者は選べない');
  assert.equal(remove.call?.method, 'DELETE');
  assert.ok(remove.confirm);
  assert.deepEqual(invites.items[0].actions.map((a) => [a.label, a.call?.method]), [['もう一度送る', 'POST'], ['取り消す', 'DELETE']]);
  // 本人の行（オーナー）には操作が無い
  assert.deepEqual(members.items.find((r) => r.id !== '2')?.actions, []);
});

// 例の答え（{status, body}）を、通信の答え（{status, data}）にする
const http = (r: Raw): HttpResult => ({ status: r.status, data: r.body ?? null });
const fake = (r: HttpResult) => {
  const calls: Array<[string, string, unknown]> = [];
  const req: LaruRequest = async (method, path, json) => { calls.push([method, path, json]); return r; };
  return { calls, data: createLaruData(req) };
};

test('記事の中身：can_edit・can_delete を読む（直す・消すボタンを出す印）', () => {
  const d = parseArticleDetail(example(EX.articles, '記事の中身').response.body);
  assert.deepEqual([d?.canPublish, d?.canEdit, d?.canDelete, d?.sample], [true, true, true, false]);
  assert.equal(parseArticleDetail({ ...example(EX.articles, '記事の中身').response.body, can_edit: undefined, can_delete: 'yes' })?.canEdit, false, 'true だけを信じる');
});

test('記事を直す：PUT で、直す項目だけを送る。答えは直したあとの中身', async () => {
  const ex = example(EX.articles, '記事を直す');
  const { calls, data } = fake(http(ex.response));
  const r = await data.updateArticle(CID, '2', { title: ex.request.body.title, body_html: ex.request.body.body_html, keyword: undefined });
  assert.deepEqual(calls, [['PUT', `/api/v1/companies/${CID}/seo/articles/2`, ex.request.body]]);
  assert.ok(r.ok && r.value.title === '給湯器の交換の流れと日数');
});

test('記事を直す：入力がだめ（400）は、項目ごとの文（fields）を渡す', async () => {
  const ex = example(EX.articles, '入力がだめ: 直す');
  const { data } = fake(http(ex.response));
  const r = await data.updateArticle(CID, '2', ex.request.body);
  assert.ok(!r.ok);
  assert.equal(r.message, 'タイトルを入れてください。');
  assert.deepEqual(r.fields, { title: 'タイトルを入れてください。', keyword: '対策キーワードを入れてください。' });
});

test('記事を消す：DELETE。答えの deleted が true のときだけ消えた扱い', async () => {
  const ex = example(EX.articles, '記事を消す');
  const { calls, data } = fake(http(ex.response));
  const r = await data.deleteArticle(CID, '2');
  assert.deepEqual(calls, [['DELETE', `/api/v1/companies/${CID}/seo/articles/2`, undefined]]);
  assert.ok(r.ok && r.value.deleted);
  const odd = await fake({ status: 200, data: { cid: CID, id: '2' } }).data.deleteArticle(CID, '2');
  assert.ok(!odd.ok, 'deleted の無い答えは、消えたとみなさない');
});

test('保存の答え：記事をつくる（open なし）・審査用の会社（見本の下書きを開く）・入力の誤り（fields）', async () => {
  const run = async (ex: Raw) => {
    const req: ScreenRequest = async () => http(ex.response);
    const client = createLaruScreens(req);
    return client.run(CID, { method: ex.request.method, path: ex.request.path }, ex.request.body ?? {});
  };
  const made = await run(example(EX.saves, '記事をつくる'));
  assert.ok(made.ok && made.value.open === null && /数分かかります/.test(made.value.message ?? ''));
  const sample = await run(example(EX.sample, '審査用の会社で記事をつくる'));
  assert.ok(sample.ok);
  assert.deepEqual(sample.value.open, { kind: 'native', target: 'seo.article', id: 'sample-m1' });
  const bad = await run(example(EX.errors, '入力がだめ: 目標の文字数'));
  assert.ok(!bad.ok);
  assert.deepEqual(bad.fields, { word_count: '目標の文字数は、800〜20,000 字で入れてください。' });
  const forbidden = await run(example(EX.errors, '権限: オーナーでない人は招待できない'));
  assert.ok(!forbidden.ok && forbidden.message === 'この操作は、オーナーだけが行えます。');
});
