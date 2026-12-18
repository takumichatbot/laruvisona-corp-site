import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLaruScreens, parseMenu, parseScreen, type BlockOf, type Field, type ScreenRequest } from '../mobile/src/laru-screens.ts';
import { createLaruData, parseConversationDetail, type LaruRequest } from '../mobile/src/laru-data.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';

// larubot.tokyo の本物のコード（12/17 夜の本番の形）が返した答え（26・27 回目の返事の例）。
// 26 回目：電話の第 1 段の残り（次にすること・予約表・交代とお知らせ・導入・設定の一覧・声・予約の設定・案内メニュー・AI の役割）
// 27 回目：チャットの画面（設定 7・振り返り 2）・会話の操作（G-2：受け持つ・担当を変える・メモ・完了と再開・AI に戻す・定型文）・画像を預かる口
const CID = 'cmp_a';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const load = (name: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').replaceAll('{cid}', CID)) as Raw;
const R26 = load('larubot-screens-examples-reply26-20261217.json');
const R27 = load('larubot-screens-examples-reply27-20261217.json');
const example = (list: Raw[], what: string) => { const e = list.find((x) => String(x.what).startsWith(what)); assert.ok(e, what); return e; };
const http = (r: Raw): HttpResult => ({ status: r.status, data: r.body ?? null });
// tel・url・email の型は、文字の欄（入力の種類つき）として読む
const sig = (fields: Raw[] | Field[]) => (fields ?? []).map((f: Raw) => `${f.key}:${['tel', 'url', 'email'].includes(f.type) ? 'text' : f.type}`);

function allParsed(screens: Record<string, Raw>) {
  for (const [name, raw] of Object.entries(screens)) {
    const s = parseScreen(CID, raw);
    assert.ok(s, name);
    assert.deepEqual(s.blocks.map((b) => b.type), (raw.blocks as Raw[]).map((b) => b.type), `${name} のまとまり`);
    assert.deepEqual(s.actions.map((a) => a.label), ((raw.actions ?? []) as Raw[]).map((a) => a.label), `${name} の押すもの`);
    (raw.actions ?? []).forEach((ra: Raw, i: number) => {
      assert.deepEqual(sig(s.actions[i].input), sig(ra.input ?? []), `${name} の ${ra.label} の入力`);
      if (ra.then) assert.equal(s.actions[i].then, ra.then, `${name} の ${ra.label} の then`);
    });
    for (const rb of raw.blocks as Raw[]) {
      if (rb.type === 'form') {
        const b: BlockOf<'form'> | undefined = s.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === rb.id);
        assert.deepEqual(sig(b?.fields ?? []), sig(rb.fields), `${name} の ${rb.id}`);
        if (rb.submit) assert.ok(b?.submit?.path.startsWith(`/api/v1/companies/${CID}/app/`), `${name} の保存の口`);
      }
      if (rb.type === 'list') {
        const b: BlockOf<'list'> | undefined = s.blocks.find((x): x is BlockOf<'list'> => x.type === 'list' && x.id === rb.id);
        assert.equal(b?.items.length, (rb.items as Raw[]).length, `${name} の ${rb.id} の行`);
        (rb.items as Raw[]).forEach((it, i) => { if (it.open) assert.ok(b?.items[i].open, `${name} の ${rb.id} の ${i} 行目の行き先`); });
      }
    }
  }
}

test('26 回目：電話のメニュー（毎日の仕事 3・設定 9）と 12 画面を、1 つも落とさずに読む', () => {
  const m = parseMenu(R26.menu);
  assert.deepEqual(m?.services.find((x) => x.service === 'call')?.groups.map((g) => [g.title, g.items.map((i) => i.screen)]), [
    ['毎日の仕事', ['call.actions', 'call.bookings', 'call.shift']],
    ['設定', ['call.onboarding', 'call.setup', 'call.settings', 'call.qa', 'call.voice', 'call.booking_settings', 'call.routing', 'call.guides', 'call.roles']]]);
  allParsed(R26.screens);
});

test('26 回目：予約を入れるのお電話番号（type: tel）と、案内の URL（type: url）を、入力の種類つきの文字の欄で読む', () => {
  const book = parseScreen(CID, R26.screens['call.bookings?date=2026-12-19']);
  const phone = book?.actions[0].input.find((f) => f.key === 'phone');
  assert.ok(phone && phone.type === 'text' && phone.input === 'tel');
  const guide = parseScreen(CID, R26.screens['call.guides.item?id=g_ab12cd']);
  const url = guide?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form')?.fields.find((f) => f.key === 'url');
  assert.ok(url && url.type === 'text' && url.input === 'url');
});

test('26 回目：予約表（calendar）の選んでいる日・範囲・今日・前後の月を読む。prev も next も無い古い形は nav: null', () => {
  const s = parseScreen(CID, R26.screens['call.bookings?date=2026-12-19']);
  const cal = s?.blocks.find((x): x is BlockOf<'calendar'> => x.type === 'calendar');
  assert.deepEqual([cal?.month, cal?.value, cal?.min, cal?.max, cal?.today], ['2026-12', '2026-12-19', '2026-09-21', '2027-06-20', '2026-12-17']);
  assert.deepEqual(cal?.nav, { prev: '2026-11', next: '2027-01' });
  assert.deepEqual(cal?.open, { kind: 'screen', screen: 'call.bookings', params: {} });
  const old = parseScreen(CID, { title: 'x', blocks: [{ type: 'calendar', month: '2026-12', days: [] }] });
  assert.equal(old?.blocks[0].type === 'calendar' ? old.blocks[0].nav : 'x', null);
  const end = parseScreen(CID, { title: 'x', blocks: [{ type: 'calendar', month: '2027-06', prev: '2027-05', days: [] }] });
  assert.deepEqual(end?.blocks[0].type === 'calendar' ? end.blocks[0].nav : null, { prev: '2027-05', next: null }, '次の月が無い＝進めない');
});

test('26 回目：保存と誤りの答え（予約を入れる・埋まっている時間・導入を ON にできない）', async () => {
  const run = async (ex: Raw) => {
    const req: ScreenRequest = async () => http(ex.response);
    return createLaruScreens(req).run(CID, { method: ex.request.method, path: ex.request.path }, ex.request.body ?? {});
  };
  for (const ex of R26.saves) assert.ok((await run(ex)).ok, ex.what);
  const full = await run(example(R26.errors, '入力がだめ: 予約（埋まっている時間）'));
  assert.ok(!full.ok && full.fields?.time, '埋まっている時間は time の下に');
  const start = await run(example(R26.errors, '導入: ON にできない'));
  assert.ok(!start.ok && !!start.message, '残っている準備の文を出す');
});

test('27 回目：チャットのメニュー（設定 7・振り返り 2）と 13 画面を、1 つも落とさずに読む', () => {
  const m = parseMenu({ services: [R27.menu_bot] });
  assert.deepEqual(m?.services[0].groups.map((g) => [g.title, g.items.length]), [['設定', 7], ['振り返り', 2]]);
  allParsed(R27.screens);
});

test('27 回目：資料の URL（type: url）・ボットの顔の画像（image）・消すと前の画面へ（then: back）・会話ログの行は会話を開く', () => {
  const doc = parseScreen(CID, R27.screens['bot.docs.item?id=1']);
  const fileUrl = doc?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form')?.fields.find((f) => f.key === 'file_url');
  assert.ok(fileUrl && fileUrl.type === 'text' && fileUrl.input === 'url' && fileUrl.required, '資料の URL を落とさない（落とすと足せない）');
  assert.equal(doc?.actions[0].then, 'back');
  const settings = parseScreen(CID, R27.screens['bot.settings']);
  const img = settings?.blocks.flatMap((b) => (b.type === 'form' ? b.fields : [])).find((f) => f.key === 'chat_button_image');
  assert.ok(img && img.type === 'image' && img.maxMb === 2 && img.accept?.includes('image/png'));
  const logs = parseScreen(CID, R27.screens['bot.logs']);
  const row = logs?.blocks.find((x): x is BlockOf<'list'> => x.type === 'list')?.items[0];
  assert.deepEqual(row?.open, { kind: 'native', target: 'chat.conversation', id: 'c_d2ViLWVmYzBmNg' });
});

// G-2：会話の操作（すべて /api/v1/companies/{cid}/chat/conversations/{id}/ のあと。答えは操作したあとの会話の中身）
const fake = (r: HttpResult) => {
  const calls: Array<[string, string, unknown]> = [];
  const req: LaruRequest = async (method, path, json) => { calls.push([method, path, json]); return r; };
  return { calls, data: createLaruData(req) };
};
const g2 = (what: string) => example(R27.g2, what);
const CONV = `/api/v1/companies/${CID}/chat/conversations/c_d2ViLWVmYzBmNg`;

test('会話の中身：状態（status・status_label）・担当（assignee・me）・担当にできる人（members）・社内メモ（memos）を読む', () => {
  const d = parseConversationDetail(g2('会話の中身').response.body);
  assert.deepEqual([d?.ops, d?.status, d?.statusLabel, d?.assignee], [true, 'waiting', '未担当', null]);
  assert.deepEqual(d?.members.map((m) => m.name), ['山田 太郎', '佐藤 花子']);
  const mine = parseConversationDetail(g2('引き継ぎ（自分が受け持つ）').response.body);
  assert.deepEqual(mine?.assignee, { id: '1', name: '山田 太郎', me: true });
  const memo = parseConversationDetail(g2('社内メモ').response.body);
  assert.deepEqual(memo?.memos.map((m) => [m.text, m.by]), [['折り返しは夕方希望', '山田 太郎']]);
  // 状態の届かない古い形は、操作のボタンを出さない（ops: false）
  const old = parseConversationDetail({ id: 'c1', messages: [], can_reply: true });
  assert.deepEqual([old?.ops, old?.status, old?.assignee, old?.members, old?.memos], [false, null, null, [], []]);
  assert.equal(parseConversationDetail({ ...g2('会話の中身').response.body, status: 'closed' })?.ops, false, '知らない状態は読まない');
});

test('会話の操作：受け持つ・担当を変える・メモ・完了・再開・AI に戻すの口と本文', async () => {
  const cases: Array<[string, (d: ReturnType<typeof createLaruData>) => Promise<unknown>, string, unknown]> = [
    ['引き継ぎ（自分が受け持つ）', (d) => d.claim(CID, 'c_d2ViLWVmYzBmNg'), 'claim', {}],
    ['担当の変更', (d) => d.reassign(CID, 'c_d2ViLWVmYzBmNg', '2'), 'claim', { user_id: '2', reassign: true }],
    ['社内メモ', (d) => d.memo(CID, 'c_d2ViLWVmYzBmNg', '折り返しは夕方希望'), 'memo', { text: '折り返しは夕方希望' }],
    ['完了', (d) => d.resolve(CID, 'c_d2ViLWVmYzBmNg'), 'resolve', {}],
    ['再開', (d) => d.resolve(CID, 'c_d2ViLWVmYzBmNg', true), 'resolve', { reopen: true }],
    ['AI に戻す', (d) => d.release(CID, 'c_d2ViLWVmYzBmNg'), 'release', {}],
  ];
  for (const [what, op, path, body] of cases) {
    const ex = g2(what);
    const { calls, data } = fake(http(ex.response));
    const r = await op(data) as { ok: boolean; value?: { status: string | null } };
    assert.deepEqual(calls, [['POST', `${CONV}/${path}`, body]], what);
    assert.deepEqual(ex.request, { method: 'POST', path: `${CONV}/${path}`, body }, `${what}：例の頼み方と同じ`);
    assert.ok(r.ok && r.value?.status === ex.response.body.status, what);
  }
});

test('会話の操作：ほかの人が先に受け持った（409）は conflict。見本の会話・LARU OS の無い会社（403）は denied', async () => {
  const taken = await fake(http(g2('引き継ぎ: ほかの人が担当中').response)).data.claim(CID, 'c_d2ViLWVmYzBmNg');
  assert.ok(!taken.ok && taken.conflict && /別の担当者が先に受け持ちました/.test(taken.message));
  const denied = await fake({ status: 403, data: { error: 'forbidden', error_description: '見本の会話は操作できません。' } }).data.release(CID, 'sample-1');
  assert.ok(!denied.ok && denied.reason === 'denied' && denied.message === '見本の会話は操作できません。');
});

test('定型文の一覧：GET chat/canned。使えないプランの会社（403）は denied', async () => {
  const ex = g2('定型文の一覧');
  const { calls, data } = fake(http(ex.response));
  const r = await data.canned(CID);
  assert.deepEqual(calls, [['GET', `/api/v1/companies/${CID}/chat/canned`, undefined]]);
  assert.ok(r.ok);
  assert.deepEqual(r.value.items.map((c) => c.title), ['お礼', '営業時間']);
  const no = await fake({ status: 403, data: { error: 'forbidden', error_description: 'いまのプランでは使えません。' } }).data.canned(CID);
  assert.ok(!no.ok && no.reason === 'denied');
});

test('27 回目：保存と誤りの答え（定型文を足す＝back・画像の札が切れた・名前が空・URL の形・メンバーは 403）', async () => {
  const run = async (ex: Raw) => {
    const req: ScreenRequest = async () => http(ex.response);
    return createLaruScreens(req).run(CID, { method: ex.request.method, path: ex.request.path }, ex.request.body ?? {});
  };
  const added = await run(example(R27.saves, '定型文を足す'));
  assert.ok(added.ok && added.value.back === true);
  const expired = await run(example(R27.errors, '入力がだめ: ボットの顔の画像'));
  assert.ok(!expired.ok && /選び直して/.test(expired.fields?.chat_button_image ?? ''));
  const url = await run(example(R27.errors, '入力がだめ: 資料'));
  assert.ok(!url.ok && !!url.fields?.file_url);
  const member = await run(example(R27.errors, '権限: メンバー'));
  assert.ok(!member.ok && member.message === 'この設定を変えられるのは、会社の管理者の方だけです。');
});
