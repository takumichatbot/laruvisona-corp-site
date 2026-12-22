import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyDraft, blankItem, bodyOf, createLaruScreens, initialValues, isDirty, longLine, parseMenu, parseScreen, rowHead, validate, SCREENS_CLIENT,
  type Block, type BlockOf, type Field, type FieldOf, type ScreenRequest, type Values,
} from '../mobile/src/laru-screens.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';

// larubot.tokyo の本物のコードが返した「画面の記述」（23 回目の返事の例。2026-12-17）を、アプリが 1 つも落とさずに読めること。
// 例は fixtures/larubot-screens-examples-reply23-20261217.json（larubot から届いたものを、そのまま置いている。{cid} だけ会社の ID に替える）
const CID = 'cmp_a';
const RAW = fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply23-20261217.json', import.meta.url), 'utf8').replaceAll('{cid}', CID);
// 届いた JSON を、そのままたどって比べる（形を決めつけない）
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const EX = JSON.parse(RAW) as {
  menu: Raw; screens: Record<string, Raw>;
  saves: Array<{ what: string; request: { method: string; path: string; body: Raw }; response: { status: number; body: Raw } }>;
  errors: Array<{ what: string; request: { method: string; path: string; body?: Raw }; response: { status: number; body: Raw } }>;
};
const screenOf = (name: string) => { const s = parseScreen(CID, EX.screens[name]); assert.ok(s, `${name} を読める`); return s; };
const formOf = (name: string, id: string) => { const b = screenOf(name).blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === id); assert.ok(b, `${name} の ${id}`); return b; };
const fieldOf = <T extends Field['type']>(fields: Field[], key: string, type: T) => { const f = fields.find((x) => x.key === key); assert.ok(f && f.type === type, `${key}（${type}）`); return f as FieldOf<T>; };

/** 届いた項目（raw）と、読んだ項目（got）が、同じ並び・同じ中身か */
function sameFields(raw: Raw[], got: Field[], where: string) {
  assert.deepEqual(got.map((f) => f.key), raw.map((r) => r.key), `${where}：項目を 1 つも落とさない`);
  raw.forEach((r, i) => {
    const f = got[i] as Field & Raw;
    const at = `${where}.${r.key}`;
    assert.equal(f.type, r.type, at);
    assert.equal(f.label, r.label, at);
    assert.equal(f.help, r.help ?? null, `${at} の説明`);
    assert.equal(f.required, r.required === true, at);
    assert.equal(f.readonly, r.readonly === true, at);
    assert.deepEqual(f.showIf, r.show_if ? { key: r.show_if.key, in: r.show_if.in.map(String) } : null, `${at} の show_if`);
    if (r.options) assert.deepEqual(f.options.map((o: Raw) => [o.value, o.label, o.help]), r.options.map((o: Raw) => [String(o.value), o.label, o.help ?? null]), `${at} の選び先`);
    if (r.type === 'textarea') {
      assert.equal(f.lines, r.lines === true, at);
      assert.equal(f.maxLines, r.max_lines ?? null, at);
      assert.equal(f.max, r.max ?? null, at);
      assert.equal(f.placeholder, r.placeholder ?? null, at);
      assert.deepEqual(f.suggest, r.suggest ?? [], `${at} の足す候補`);
    }
    if (r.type === 'text') { assert.equal(f.max, r.max ?? null, at); assert.equal(f.input, r.input ?? 'text', at); assert.equal(f.placeholder, r.placeholder ?? null, at); }
    if (r.type === 'number') assert.deepEqual([f.min, f.max, f.step, f.unit], [r.min ?? null, r.max ?? null, r.step ?? null, r.unit ?? null], at);
    if (r.type === 'repeat') {
      sameFields(r.fields, f.fields, at);
      assert.equal(f.items.length, r.value.length, `${at} の件数`);
      assert.equal(f.itemLabel, r.item_label ?? null, at);
      assert.deepEqual([f.min, f.max], [r.min ?? 0, r.max ?? null], at);
    }
  });
}

test('メニュー：larubot の答えを、そのまま読める（まだ画面の無いサービスは、空のまま）', () => {
  const m = parseMenu(EX.menu);
  assert.ok(m);
  assert.equal(m.sampleCompany, false);
  assert.deepEqual(m.services.map((s) => [s.service, s.groups.length]), [['call', 1], ['bot', 0], ['seo', 0], ['account', 0]]);
  assert.deepEqual(m.services[0].groups[0].items.map((i) => [i.screen, i.title, i.sub]), EX.menu.services[0].groups[0].items.map((i: Raw) => [i.screen, i.title, i.sub]));
});

test('画面 6 つ：ブロック・項目・選び先・値を、1 つも落とさずに読む', () => {
  for (const [name, raw] of Object.entries(EX.screens)) {
    const s = parseScreen(CID, raw);
    assert.ok(s, `${name} を読める`);
    assert.equal(s.screen, raw.screen);
    assert.equal(s.title, raw.title);
    assert.equal(s.sub, raw.sub ?? null, `${name} の説明`);
    assert.equal(s.sample, false);
    assert.equal(s.actions.length, raw.actions.length, `${name} の押せるもの`);
    assert.deepEqual(s.blocks.map((b) => b.type), raw.blocks.map((b: Raw) => b.type), `${name}：ブロックを 1 つも落とさない`);
    raw.blocks.forEach((rb: Raw, i: number) => {
      const b = s.blocks[i] as Block & Raw;
      assert.equal(b.title, rb.title ?? null, `${name} の ${i} 番目の題`);
      if (rb.type === 'form') {
        assert.equal(b.id, rb.id);
        assert.equal(b.help, rb.help ?? null);
        assert.deepEqual(b.submit, { label: rb.submit.label, method: rb.submit.method, path: rb.submit.path, confirm: null });
        sameFields(rb.fields, b.fields, `${name}.${rb.id}`);
        // はじめの値：届いた値のまま（くり返しは別に見る）
        const v = initialValues(b.fields);
        for (const rf of rb.fields) if (rf.type !== 'repeat') assert.deepEqual(v[rf.key], rf.value, `${name}.${rb.id}.${rf.key} の値`);
      }
      if (rb.type === 'list') {
        assert.equal(b.items.length, rb.items.length);
        assert.deepEqual(b.items.map((r: Raw) => [r.id, r.title, r.sub, r.badge?.text, r.open?.screen, r.open?.params?.id]), rb.items.map((r: Raw) => [r.id, r.title, r.sub, r.badge.text, r.open.screen, r.open.params.id]));
        assert.deepEqual(b.counts, rb.counts);
        assert.deepEqual(b.filters, rb.filters.map((f: Raw) => ({ key: f.key, label: f.label, options: f.options, value: f.value })));
        assert.equal(b.search?.key, rb.search.key);
        assert.equal(b.search?.placeholder, rb.search.placeholder);
        assert.equal(b.empty, rb.empty);
        assert.equal(b.add?.label, rb.add.label);
        assert.deepEqual(b.add?.open, { kind: 'screen', screen: rb.add.open.screen, params: {} });
        assert.equal(b.add?.call, null, '足す：行き先を開くだけ');
      }
      if (rb.type === 'kv') assert.deepEqual(b.rows, rb.rows);
      if (rb.type === 'note') assert.deepEqual([b.tone, b.text], [rb.tone, rb.text]);
      if (rb.type === 'text') assert.equal(b.text, rb.text);
    });
  }
});

test('押せるもの：Q&A を消す（確かめ・DELETE・終わったら戻る）', () => {
  const a = screenOf('call.qa.item?id=3').actions[0];
  assert.equal(a.label, 'この Q&A を消す');
  assert.equal(a.style, 'danger');
  assert.ok(a.confirm?.text.startsWith('この Q&A を消すと'));
  assert.deepEqual(a.call, { method: 'DELETE', path: `/api/v1/companies/${CID}/app/call/qa/3`, body: {} });
  assert.equal(a.then, 'back');
});

test('くり返しの行の id：項目に無くても持ち続けて、変えずに送り返す（読むだけの項目は送らない）', () => {
  const f = formOf('call.routing', 'routing');
  const v = initialValues(f.fields);
  assert.equal(isDirty(f.fields, v), false);
  const body = bodyOf(f.fields, v);
  // 担当者：名前は読むだけなので送らない。id は、そのまま付ける
  assert.deepEqual(body.staff, [
    { id: '1', number: '', department: '修理', away: false },
    { id: '2', number: '', department: '受付', away: true },
  ]);
  // 部署・ルール：届いた行に id が無いので、付けない。出していない項目（show_if）は送らない
  assert.deepEqual(body.departments, [{ name: '修理', keywords: '水漏れ\n故障' }, { name: '受付', keywords: '予約' }]);
  assert.deepEqual(body.rules, [
    { kind: 'keyword', word: '至急', to: 'user:1', label: '至急は山田へ' },
    { kind: 'department', department: '修理', label: '' },
  ]);
  assert.equal(body.enabled, true);
  assert.equal(body.whisper, false);

  // 並べ替えても、id は行と一緒に動く
  const staff = v.staff as Values[];
  [staff[0], staff[1]] = [staff[1], staff[0]];
  assert.deepEqual((bodyOf(f.fields, v).staff as Values[]).map((r) => r.id), ['2', '1']);
  assert.equal(isDirty(f.fields, v), true);

  // アプリで足した行には、id を付けない
  const rules = fieldOf(f.fields, 'rules', 'repeat');
  const added = blankItem(rules);
  assert.equal('id' in added, false);
  (v.rules as Values[]).push({ ...added, kind: 'escalation', mark: 'complaint', to: 'dept:受付', label: '苦情は受付へ' });
  assert.deepEqual((bodyOf(f.fields, v).rules as Values[])[2], { kind: 'escalation', mark: 'complaint', to: 'dept:受付', label: '苦情は受付へ' }, 'larubot の例（ルールを 1 つ足す）と同じ形');

  // 数の id も、そのまま。id という名前の項目があるときは、ふつうの項目として扱う
  const withId = parseScreen(CID, { screen: 'x', title: 'x', blocks: [{ type: 'form', id: 'f', fields: [
    { key: 'a', type: 'repeat', label: 'a', fields: [{ key: 'n', type: 'text', label: 'n' }], value: [{ id: 12, n: 'x' }, { id: '', n: 'y' }, { id: { bad: 1 }, n: 'z' }] },
    { key: 'b', type: 'repeat', label: 'b', fields: [{ key: 'id', type: 'text', label: 'ID', readonly: true }, { key: 'n', type: 'text', label: 'n' }], value: [{ id: 'k1', n: 'x' }] },
  ] }] });
  const wf = withId?.blocks[0] as BlockOf<'form'>;
  assert.deepEqual(bodyOf(wf.fields, initialValues(wf.fields)), { a: [{ id: 12, n: 'x' }, { n: 'y' }, { n: 'z' }], b: [{ n: 'x' }] });
});

test('くり返しの行の見出し：item_label が項目の key なら、その値。足せる並びは番号つき。ほかの文字なら、1 件の呼び名', () => {
  const f = formOf('call.routing', 'routing');
  const v = initialValues(f.fields);
  const staff = fieldOf(f.fields, 'staff', 'repeat');
  const rules = fieldOf(f.fields, 'rules', 'repeat');
  const departments = fieldOf(f.fields, 'departments', 'repeat');
  // 担当者：決まった 2 行（足せない・消せない）→ 名前だけ
  assert.deepEqual((v.staff as Values[]).map((it, i) => rowHead(staff, it, i, false)), ['山田 太郎', '佐藤 花子']);
  // ルール：メモが見出し。メモの無い行は「2 件目」
  assert.deepEqual((v.rules as Values[]).map((it, i) => rowHead(rules, it, i, true)), ['1. 至急は山田へ', '2 件目']);
  assert.deepEqual((v.departments as Values[]).map((it, i) => rowHead(departments, it, i, true)), ['1. 修理', '2. 受付']);
  // 選ぶ項目が見出しのとき：選んだものの名前（「（なし）」のような空の値は、見出しにしない）
  const byKind = { ...rules, itemLabel: 'kind' };
  assert.equal(rowHead(byKind, (v.rules as Values[])[1], 1, true), '2. 部署の言葉に当てはまったら');
  const byDept = { ...rules, itemLabel: 'department' };
  assert.equal(rowHead(byDept, (v.rules as Values[])[0], 0, true), '1 件目');
  // HP の書き方（1 件の呼び名）
  assert.equal(rowHead({ ...rules, itemLabel: '時間帯' }, {}, 2, true), '時間帯 3');
  assert.equal(rowHead({ ...rules, itemLabel: null }, {}, 0, true), 'ルール（上から順に見ます） 1');
});

test('1 行に 1 つの欄（lines）：max は 1 行の長さの上限。全体が長くても、行が短ければ通る', () => {
  const esc = formOf('call.settings', 'escalation');
  const words = fieldOf(esc.fields, 'priority_words', 'textarea');
  assert.deepEqual([words.lines, words.maxLines, words.max], [true, 30, 20]);
  const v = initialValues(esc.fields);
  v.priority_words = Array.from({ length: 30 }, (_, i) => `重要な言葉その${i + 1}`).join('\n');     // 全部で 200 字を超えるが、1 行は 20 字より短い
  assert.deepEqual(validate(esc.fields, v), {});
  v.priority_words = `短い\n\n${'あ'.repeat(21)}\nもう 1 つ`;
  assert.deepEqual(validate(esc.fields, v), { priority_words: '2 行目が長すぎます（1 行 20 字まで）。' }, '空の行は数えない');
  v.priority_words = Array.from({ length: 31 }, (_, i) => `語${i}`).join('\n');
  assert.deepEqual(validate(esc.fields, v), { priority_words: '30 行までです。' });
  assert.equal(longLine(' あいう \nえ', 3), 0, '前後の空白は数えない');
  assert.equal(longLine('あいうえ', null), 0);

  // lines でない欄（挨拶）は、全体の長さ。larubot も同じ所で断る（例の「挨拶が長い」）
  const rec = formOf('call.settings', 'reception');
  const rv = initialValues(rec.fields);
  rv.greeting = 'あ'.repeat(121);
  assert.deepEqual(validate(rec.fields, rv), { greeting: '120 字までです。' });
  rv.greeting = '';
  rv.company_name = ' ';
  assert.deepEqual(validate(rec.fields, rv), { company_name: '入れてください。' });
});

test('送る値：受付設定（出していない項目は送らない。選んだ値は文字、切り替えは true／false、行は改行で区切った 1 つの文字）', () => {
  const svc = formOf('call.settings', 'service');
  const v = initialValues(svc.fields);
  assert.deepEqual(bodyOf(svc.fields, v), { on: false, hours: '24h' }, '営業時間の始まり・終わりは、「営業時間だけ」を選ぶまで出さない・送らない');
  v.hours = 'business';
  assert.deepEqual(bodyOf(svc.fields, v), { on: false, hours: 'business', open_hour: 9, close_hour: 18 });

  const days = formOf('call.settings', 'days');
  assert.deepEqual(bodyOf(days.fields, initialValues(days.fields)), { closed_weekdays: ['6'], holiday_closed: true, closed_dates: '2026-12-31\n2027-01-01' });

  const rec = formOf('call.settings', 'reception');
  const rv = initialValues(rec.fields);
  assert.equal(bodyOf(rec.fields, rv).caller_context_level, 'date_status', '切り替えが true のあいだは出す（show_if の in に true）');
  rv.caller_context = false;
  assert.equal('caller_context_level' in bodyOf(rec.fields, rv), false);
  assert.deepEqual(bodyOf(rec.fields, rv).notify_targets, ['1']);
});

test('保存していない入力を、出し直した画面の同じまとまりへ戻す（読むだけの項目・無くなった選び先は、新しい値のまま）', () => {
  const rec = formOf('call.settings', 'reception');
  const draft = initialValues(rec.fields);
  draft.greeting = 'お電話ありがとうございます。';
  draft.must_ask = 'お名前\n建物の種類';
  draft.ask_address = 'always';
  draft.notify_targets = ['2', '9'];            // 9 は、もう選べない相手
  draft.sales_filter = 'gone';                  // もう無い選び先
  draft.caller_context = false;
  const fresh = initialValues(rec.fields);
  assert.equal(isDirty(rec.fields, fresh), false);
  applyDraft(rec.fields, fresh, draft);
  assert.equal(fresh.greeting, 'お電話ありがとうございます。');
  assert.equal(fresh.must_ask, 'お名前\n建物の種類');
  assert.equal(fresh.ask_address, 'always');
  assert.deepEqual(fresh.notify_targets, ['2']);
  assert.equal(fresh.sales_filter, 'detect', '選べなくなった値は、新しい値のまま');
  assert.equal(fresh.caller_context, false);
  assert.equal(isDirty(rec.fields, fresh), true);

  // くり返し：行の id・並びごと戻す。読むだけの項目（名前）は、新しい値のまま
  const rt = formOf('call.routing', 'routing');
  const d2 = initialValues(rt.fields);
  (d2.staff as Values[])[0].number = '090-0000-0001';
  (d2.staff as Values[])[0].name = '書き換えた名前';
  (d2.rules as Values[]).pop();
  const f2 = initialValues(rt.fields);
  applyDraft(rt.fields, f2, d2);
  assert.deepEqual((bodyOf(rt.fields, f2).staff as Values[])[0], { id: '1', number: '090-0000-0001', department: '修理', away: false });
  assert.equal((f2.rules as Values[]).length, 1);
  // 送らなかった鍵（下書きに無い項目）は、新しい値のまま
  const f3 = initialValues(rt.fields);
  applyDraft(rt.fields, f3, { whisper: true });
  assert.equal(f3.whisper, true);
  assert.equal(f3.enabled, true);
});

test('保存・実行の答え 6 つ：知らせ・保存したあとの画面・一覧へ戻る印（back）', async () => {
  for (const s of EX.saves) {
    const calls: Array<{ method: string; path: string; json?: Raw }> = [];
    const request: ScreenRequest = async (method, path, json) => { calls.push({ method, path, json }); return { status: s.response.status, data: s.response.body } as HttpResult; };
    const r = await createLaruScreens(request).run(CID, { method: s.request.method as 'PUT', path: s.request.path }, s.request.method === 'DELETE' ? {} : s.request.body);
    assert.ok(r.ok, s.what);
    assert.deepEqual(calls[0], { method: s.request.method, path: s.request.path, json: s.request.method === 'DELETE' ? {} : s.request.body }, `${s.what}：送る形`);
    assert.equal(r.value.message, s.response.body.message, s.what);
    assert.equal(r.value.back, s.response.body.back === true, `${s.what}：戻る印`);
    assert.equal(r.value.open, null);
  }
  // 「Q&A を直す」は、保存したあとの画面が全部入っている：使い道が「電話だけ」に変わっている
  const edit = EX.saves.find((s) => s.what.startsWith('Q&A を直す'))!;
  const after = parseScreen(CID, edit.response.body.screen);
  assert.ok(after);
  assert.equal(fieldOf((after.blocks[0] as BlockOf<'form'>).fields, 'channel', 'radio').value, 'phone');
});

test('断る答え 5 つ：項目の下に出す文（fields）・無い Q&A・無い画面。くり返しの中の誤りは「rules.0.to」の形も読める', async () => {
  const answer = (e: { response: { status: number; body: Raw } }): ScreenRequest => async () => ({ status: e.response.status, data: e.response.body } as HttpResult);
  for (const e of EX.errors.filter((x) => x.request.method !== 'GET')) {
    const r = await createLaruScreens(answer(e)).run(CID, { method: e.request.method as 'PUT', path: e.request.path }, e.request.body ?? {});
    assert.equal(r.ok, false, e.what);
    if (r.ok) continue;
    assert.equal(r.message, e.response.body.error_description, e.what);
    assert.deepEqual(r.fields, e.response.body.fields, `${e.what}：項目ごとの文`);
  }
  const gone = EX.errors.find((x) => x.request.method === 'GET')!;
  const s = await createLaruScreens(answer(gone)).screen(CID, 'call.nothing');
  assert.equal(s.ok, false);
  if (!s.ok) assert.equal(s.message, 'その画面はありません。');

  // 行と項目まで指す形（番号は 0 から）：送る前の確かめと、同じ鍵
  const nested = await createLaruScreens(async () => ({ status: 400, data: { error: 'invalid_request', error_description: 'ルールを確かめてください。', fields: { 'rules.1.to': 'つなぐ相手を選んでください。', 'bad key!': 'x' } } }))
    .run(CID, { method: 'PUT', path: `/api/v1/companies/${CID}/app/call/routing` }, {});
  assert.equal(nested.ok, false);
  if (!nested.ok) assert.deepEqual(nested.fields, { 'rules.1.to': 'つなぐ相手を選んでください。' });
  const rt = formOf('call.routing', 'routing');
  const v = initialValues(rt.fields);
  (v.departments as Values[])[1].name = '';
  assert.deepEqual(validate(rt.fields, v), { 'departments.1.name': '入れてください。' }, 'アプリの確かめも、同じ鍵の形');
});

test('版の知らせ：larubot へも、HP と同じ書き方で送る', () => {
  assert.equal(SCREENS_CLIENT, 'app; screens=2');
  assert.match(fs.readFileSync(new URL('../mobile/src/laru-auth.ts', import.meta.url), 'utf8'), /headers\['X-LARU-Client'\] = SCREENS_CLIENT/);
  assert.match(fs.readFileSync(new URL('../mobile/src/api.ts', import.meta.url), 'utf8'), /headers\.set\('X-LARUHP-Client', HP_SCREENS_CLIENT\)/);
});
