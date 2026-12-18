import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { changedBody, createLaruScreens, initialValues, isShown, parseMenu, parseScreen, type BlockOf, type ScreenRequest, type Values } from '../mobile/src/laru-screens.ts';
import type { HttpResult } from '../mobile/src/laru-auth-core.ts';

// larubot.tokyo の本物のコード（12/18 の本番の形・出荷 343〜345）が返した答え（30 回目の返事の例。2026-12-18）。
// CRM の 2 つ目（活動・カレンダー・メール受信箱・自動化・企業アクセス分析・CSV の記録）・チャットの 3 つ目（配信・商品ほか）・電話の振り返り
// 29 回目（CRM の芯・Search Console をつなぐ）は、決まりの分だけを下に書き写して確かめる
const CID = 'cmp_a';
const RAW = fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply30-20261218.json', import.meta.url), 'utf8').replaceAll('{cid}', CID);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const EX = JSON.parse(RAW) as { menu: Raw; screens: Record<string, Raw>; saves: Raw[]; errors: Raw[] };
const example = (list: Raw[], what: string) => { const e = list.find((x) => String(x.what).startsWith(what)); assert.ok(e, what); return e; };
const http = (r: Raw): HttpResult => ({ status: r.status, data: r.body ?? null });

test('メニュー：CRM は Web と同じ並びの 11 画面。電話に「振り返り」（AI マネージャー・答えられなかった質問・数字）', () => {
  const m = parseMenu(EX.menu);
  const bot = m?.services.find((s) => s.service === 'bot');
  assert.deepEqual(bot?.groups.find((g) => g.title === 'CRM')?.items.map((i) => i.screen), [
    'bot.crm.followups', 'bot.crm.contacts', 'bot.crm.deals', 'bot.crm.calendar', 'bot.crm.mailbox', 'bot.crm.visits',
    'bot.crm.automation', 'bot.crm.forms', 'bot.crm.visitors', 'bot.crm.exports', 'bot.crm.settings']);
  assert.deepEqual(bot?.groups.find((g) => g.title === '振り返り')?.items.map((i) => i.screen), ['bot.logs', 'bot.analytics', 'bot.push', 'bot.webhooks']);
  const call = m?.services.find((s) => s.service === 'call');
  assert.deepEqual(call?.groups.find((g) => g.title === '振り返り')?.items.map((i) => i.screen), ['call.manager', 'call.gaps', 'call.stats']);
});

test('18 の画面：まとまり・押すもの・入力の欄・行の行き先を 1 つも落とさずに読む', () => {
  for (const [name, raw] of Object.entries(EX.screens)) {
    const s = parseScreen(CID, raw);
    assert.ok(s, name);
    assert.deepEqual(s.blocks.map((b) => b.type), (raw.blocks as Raw[]).map((b) => b.type), `${name} のまとまり`);
    assert.deepEqual(s.actions.map((a) => a.label), ((raw.actions ?? []) as Raw[]).map((a) => a.label), `${name} の押すもの`);
    for (const rb of raw.blocks as Raw[]) {
      if (rb.type === 'form') {
        const b: BlockOf<'form'> | undefined = s.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === rb.id);
        assert.deepEqual(b?.fields.map((f) => `${f.key}:${f.type}`), (rb.fields as Raw[]).map((f) => `${f.key}:${f.type}`), `${name} の ${rb.id}`);
        if (rb.submit) assert.ok(b?.submit?.path.startsWith(`/api/v1/companies/${CID}/app/`), `${name} の保存の口`);
      }
      if (rb.type === 'list') {
        const b: BlockOf<'list'> | undefined = s.blocks.find((x): x is BlockOf<'list'> => x.type === 'list' && x.id === rb.id);
        assert.equal(b?.items.length, (rb.items as Raw[]).length, `${name} の ${rb.id} の行`);
        (rb.items as Raw[]).forEach((it, i) => {
          assert.deepEqual(b?.items[i].actions.map((a) => a.label), ((it.actions ?? []) as Raw[]).map((a) => a.label), `${name} の ${rb.id} の ${i} 行目の操作`);
          if (it.open) assert.ok(b?.items[i].open, `${name} の ${rb.id} の ${i} 行目の行き先`);
        });
        if (rb.add) assert.ok(b?.add, `${name} の ${rb.id} の「足す」`);
      }
    }
  }
});

test('配信：「配信する」は、入力（題・本文・送り先 2 つ）と、送る前の確かめの両方を持つ', () => {
  const s = parseScreen(CID, EX.screens['bot.push']);
  const note = s?.blocks.find((x): x is BlockOf<'note'> => x.type === 'note');
  const a = note?.action;
  assert.ok(a?.call);
  assert.deepEqual([a.call.method, a.call.path], ['POST', `/api/v1/companies/${CID}/app/bot/push`]);
  assert.deepEqual(a.input.map((f) => `${f.key}:${f.type}`), ['title:text', 'message:textarea', 'to_app:toggle', 'to_line:toggle']);
  assert.match(a.confirm?.text ?? '', /取り消せません/);
});

test('カレンダーをつなぐ：web と browser: "system" → アプリの外のブラウザ（SFSafariViewController）で開く行き先', () => {
  const s = parseScreen(CID, EX.screens['bot.crm.calendar']);
  const note = s?.blocks.find((x): x is BlockOf<'note'> => x.type === 'note');
  assert.deepEqual(note?.action?.open, { kind: 'web', path: `/in-app/calendar/connect?cid=${CID}` });
  const list = s?.blocks.find((x): x is BlockOf<'list'> => x.type === 'list');
  assert.deepEqual(list?.add?.open, { kind: 'screen', screen: 'bot.crm.event.new', params: {} });
  assert.deepEqual(list?.filters[0].options.map((o) => o.value), ['upcoming', 'past']);
});

test('予定を直す：始まりだけ変えたら、始まりだけを送る（larubot が長さをそのままにする）。終わりを消したら null を送る', () => {
  const s = parseScreen(CID, EX.screens['bot.crm.event?id=1']);
  const form = s?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form');
  assert.ok(form);
  const values: Values = initialValues(form.fields);
  assert.deepEqual(changedBody(form.fields, values), {}, '何も変えていなければ空');
  values.start = '2027-01-11T05:00:00.000Z';
  assert.deepEqual(changedBody(form.fields, values), { start: '2027-01-11T05:00:00.000Z' });
  values.end = null;
  assert.deepEqual(changedBody(form.fields, values), { start: '2027-01-11T05:00:00.000Z', end: null });
  values.title = '  現地調査（2 回目）  ';
  assert.equal(changedBody(form.fields, values).title, '現地調査（2 回目）', '文字は前後の空白を落とす');
});

test('保存の答え：予定を足す（back）・ルールを止める（screen）・入力の誤り（fields）・配信が早すぎる（429 の文をそのまま）', async () => {
  const run = async (ex: Raw) => {
    const req: ScreenRequest = async () => http(ex.response);
    return createLaruScreens(req).run(CID, { method: ex.request.method, path: ex.request.path }, ex.request.body ?? {});
  };
  const added = await run(example(EX.saves, '予定を足す'));
  assert.ok(added.ok && added.value.back === true && added.value.message === '予定を足しました。');
  const stopped = await run(example(EX.saves, 'ルールを止める'));
  assert.ok(stopped.ok && stopped.value.message === 'ルールを止めました。');
  const bad = await run(example(EX.errors, '入力がだめ: 予定の終わり'));
  assert.ok(!bad.ok);
  assert.deepEqual(bad.fields, { end: '終わりは、始まりより後にしてください。' });
  const soon = await run({ request: { method: 'POST', path: `/api/v1/companies/${CID}/app/bot/push` },
    response: { status: 429, body: { error: 'too_soon', error_description: '続けて配信するには、1 分あけてください。' } } });
  assert.ok(!soon.ok && soon.message === '続けて配信するには、1 分あけてください。');
});

test('しぼり込みの「すべて」（空の値）も送る：larubot の案件は、stage が無いと「最初の進行中の段」、空なら「すべて」（29 回目）', async () => {
  const paths: string[] = [];
  const req: ScreenRequest = async (_m, path) => { paths.push(path); return { status: 200, data: { screen: 'bot.crm.deals', title: '案件', blocks: [] } }; };
  const client = createLaruScreens(req);
  await client.screen(CID, 'bot.crm.deals', { stage: '' });
  await client.screen(CID, 'bot.crm.deals', { stage: null, q: undefined });
  assert.match(paths[0], /\/screens\/bot\.crm\.deals\?stage=$/);
  assert.match(paths[1], /\/screens\/bot\.crm\.deals$/);
});

// 29 回目の例（本物のコードの答え）から、決まりの分だけを書き写したもの
const DEALS29 = {
  screen: 'bot.crm.deals', title: '案件', sample: false,
  blocks: [
    { type: 'stats', items: [{ label: '案件', value: '2', hint: '件' }, { label: '成約', value: '0', hint: '件' }] },
    { type: 'list', id: 'deals',
      items: [{ id: '1', title: '外壁の塗り替え', sub: '見本 太郎 ・¥850,000 ・次 1/10', open: { screen: 'bot.crm.deal', params: { id: '1' } } }],
      counts: { all: 2, new: 1, contacted: 0, proposal: 1, negotiation: 0, won: 0, lost: 0 },
      filters: [{ key: 'stage', label: '段', value: 'new', options: [{ value: '', label: 'すべて' }, { value: 'new', label: '新規案件' }, { value: 'contacted', label: 'ヒアリング' },
        { value: 'proposal', label: '提案・見積' }, { value: 'negotiation', label: '商談・調整' }, { value: 'won', label: '成約' }, { value: 'lost', label: '失注' }] }],
      empty: 'この段の案件はありません。' }],
  actions: [],
};
const DEAL29_STAGE = {
  label: '段を変える', style: 'primary', method: 'POST', path: `/api/v1/companies/${CID}/app/bot/crm/deals/1/stage`,
  input: [
    { key: 'stage', type: 'select', label: '段', value: 'new', required: true, options: [{ value: 'new', label: '新規案件' }, { value: 'won', label: '成約' }, { value: 'lost', label: '失注' }] },
    { key: 'close_reason_won', type: 'select', label: '決まった理由', value: '', options: [{ value: '', label: '選んでください' }, { value: 'price', label: '価格' }], show_if: { key: 'stage', in: ['won'] } },
    { key: 'close_reason_lost', type: 'select', label: '決まらなかった理由', value: '', options: [{ value: '', label: '選んでください' }, { value: 'timing', label: '時期が来ていない' }], show_if: { key: 'stage', in: ['lost'] } },
    { key: 'close_note', type: 'text', label: 'ひとこと（任意）', value: '', max: 500, show_if: { key: 'stage', in: ['won', 'lost'] } },
  ],
};
const SEO_SETUP29_NOTE = {
  type: 'note', tone: 'info', title: 'Search Console',
  text: 'Search Console をつなぐと、検索のデータ（表示された回数・クリック・検索された言葉）を記事の改善に使います。',
  action: { label: 'Search Console をつなぐ', style: 'primary', open: { web: `/in-app/seo/gsc?cid=${CID}`, browser: 'system' } },
};

test('29 回目：案件の段のしぼり込み（「すべて」＝空の値・件数）・段を変える（選んだ段に合う項目だけを出す）・Search Console をつなぐ', () => {
  const deals = parseScreen(CID, DEALS29);
  const list = deals?.blocks.find((x): x is BlockOf<'list'> => x.type === 'list');
  assert.deepEqual([list?.filters[0].key, list?.filters[0].value, list?.filters[0].options[0].value], ['stage', 'new', '']);
  assert.equal(list?.counts.all, 2);

  const deal = parseScreen(CID, { screen: 'bot.crm.deal', title: '外壁の塗り替え', blocks: [{ type: 'text', text: '案件の情報です。' }], actions: [DEAL29_STAGE] });
  const a = deal?.actions[0];
  assert.ok(a?.call);
  const values: Values = initialValues(a.input);
  const shown = () => a.input.filter((f) => isShown(f, values)).map((f) => f.key);
  assert.deepEqual(shown(), ['stage']);
  values.stage = 'won';
  assert.deepEqual(shown(), ['stage', 'close_reason_won', 'close_note']);
  values.stage = 'lost';
  assert.deepEqual(shown(), ['stage', 'close_reason_lost', 'close_note']);

  const setup = parseScreen(CID, { screen: 'seo.setup', title: '公開先と検索データ', blocks: [SEO_SETUP29_NOTE], actions: [] });
  const note = setup?.blocks.find((x): x is BlockOf<'note'> => x.type === 'note');
  assert.deepEqual(note?.action?.open, { kind: 'web', path: `/in-app/seo/gsc?cid=${CID}` });
});
