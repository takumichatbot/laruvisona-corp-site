import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bodyOf, initialValues, isShown, parseAction, parseBlock, parseField, parseRef, parseScreen, setFileOrigins, validate, type BlockOf, type Values } from '../mobile/src/laru-screens.ts';
import { parseConversationDetail } from '../mobile/src/laru-data.ts';

// larubot.tokyo の本物のコードが返した答え（33 回目＝出荷 357〜363 の例。2026-12-18）と、34 回目（出荷 364）の会話の 2 つの印
// 予約の設定の残り・番号ごとの役割・お知らせ先・外部連携・CSV・重複・送信ドメイン・AIO・約束の台帳・メールの監査・追加の項目・
// 電話の設定の残り・SEO の成果と点検と改善の記録・記事の道具。新しい部品は無い（今までの部品だけで出る）
const CID = 'cmp_a';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const R33 = JSON.parse(fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply33-20261218.json', import.meta.url), 'utf8').replaceAll('{cid}', CID).replaceAll('{conv_id}', 'c_1')) as Raw;
setFileOrigins(['https://larubot.tokyo']);

function screensIn(v: unknown, where: string, out: Array<{ where: string; raw: Raw }> = []): Array<{ where: string; raw: Raw }> {
  if (Array.isArray(v)) { v.forEach((x, i) => screensIn(x, `${where}[${i}]`, out)); return out; }
  if (!v || typeof v !== 'object') return out;
  const o = v as Raw;
  if (typeof o.screen === 'string' && Array.isArray(o.blocks)) out.push({ where: `${where}（${o.screen}）`, raw: o });
  for (const [k, x] of Object.entries(o)) screensIn(x, `${where}.${k}`, out);
  return out;
}
const screenOf = (name: string): Raw => {
  const hit = screensIn(R33, 'r33').find((x) => x.raw.screen === name);
  assert.ok(hit, name);
  return hit.raw;
};
const acts = (list: unknown) => (Array.isArray(list) ? list : []) as Raw[];

test('33 回目の画面（99 個）：まとまり・押すもの・入力の欄・行と kv の行き先を、1 つも落とさずに読む', () => {
  const all = screensIn(R33, 'r33');
  assert.ok(all.length >= 95, `画面 ${all.length} 個`);
  for (const { where, raw } of all) {
    const s = parseScreen(CID, raw);
    assert.ok(s, where);
    assert.deepEqual(s.blocks.map((b) => b.type), (raw.blocks as Raw[]).map((b) => b.type), `${where} のまとまり`);
    assert.deepEqual(s.actions.map((a) => a.label), acts(raw.actions).map((a) => a.label), `${where} の押すもの`);
    for (const a of acts(raw.actions)) {
      for (const f of acts(a.input)) assert.ok(parseField(f), `${where} の「${a.label}」の ${f.key}:${f.type}`);
      if (a.open) assert.ok(parseRef(a.open, CID), `${where} の「${a.label}」の行き先`);
    }
    for (const rb of raw.blocks as Raw[]) {
      assert.ok(parseBlock(CID, rb), `${where} の ${rb.type}`);
      if (rb.type === 'form') for (const f of acts(rb.fields)) assert.ok(parseField(f), `${where} の ${rb.id} の ${f.key}:${f.type}`);
      for (const a of [...acts(rb.actions), ...(rb.action ? [rb.action] : []), ...(rb.add ? [rb.add] : [])]) assert.ok(parseAction(CID, a), `${where} の ${rb.type} の「${a.label}」`);
      for (const it of acts(rb.items)) {
        for (const a of acts(it.actions)) assert.ok(parseAction(CID, a), `${where} の行の「${a.label}」`);
        if (it.open) assert.ok(parseRef(it.open, CID), `${where} の行 ${it.title} の行き先`);
      }
      for (const r of acts(rb.rows)) if (r.open) assert.ok(parseRef(r.open, CID), `${where} の ${rb.type} の行き先`);
    }
  }
});

test('行き先：受付と記事はアプリの画面（native）、カレンダーと Gmail をつなぐのはブラウザ（/in-app/…・1 回だけの URL）', () => {
  assert.deepEqual(parseRef({ native: 'call.reception', id: '142' }, CID), { kind: 'native', target: 'call.reception', id: '142' });
  assert.deepEqual(parseRef({ native: 'seo.article', id: '9' }, CID), { kind: 'native', target: 'seo.article', id: '9' });
  assert.deepEqual(parseRef({ web: `/in-app/gmail/connect?cid=${CID}`, browser: 'system' }, CID), { kind: 'web', path: `/in-app/gmail/connect?cid=${CID}` });
  assert.deepEqual(parseRef({ screen: 'seo.article.tools', params: { id: '9' } }, CID), { kind: 'screen', screen: 'seo.article.tools', params: { id: '9' } });
});

test('お知らせ先を足す：種類ごとの secret は、その種類のときだけ出て、入れたものだけ送る。確かめの印は「全文」のときだけ', () => {
  const s = parseScreen(CID, screenOf('account.notify_channels'));
  const form = s?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === 'add');
  assert.ok(form);
  const v: Values = { ...initialValues(form.fields), kind: 'slack', url_slack: 'https://hooks.slack.com/services/T0/B0/x', name: '営業の部屋', events: ['reception'] };
  const shown = (key: string) => isShown(form.fields.find((f) => f.key === key)!, v);
  assert.equal(shown('url_slack'), true);
  assert.equal(shown('url_teams'), false);
  assert.equal(shown('token'), false);
  const body = bodyOf(form.fields, v);
  assert.equal(body.url_slack, 'https://hooks.slack.com/services/T0/B0/x');
  for (const k of ['url_teams', 'url_lineworks', 'url_webhook', 'token']) assert.ok(!(k in body), `${k} は送らない`);
  assert.equal(shown('full_ok'), v.detail === 'full');
});

test('追加の項目（cf_…）：選ぶ・日付・はい／いいえが、そのまま読める', () => {
  const s = parseScreen(CID, screenOf('bot.crm.contact'));
  const custom = s?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === 'custom');
  assert.ok(custom);
  assert.deepEqual(custom.fields.map((f) => f.type), ['select', 'date', 'toggle']);
  assert.ok(custom.fields.every((f) => f.key.startsWith('cf_')));
});

test('改善を記録する：選べるのが 1 つだけの「課題」は、その値のまま送る（readonly にしない）', () => {
  const raw = screensIn(R33, 'r33').map((x) => x.raw).flatMap((sc) => acts(sc.blocks).flatMap((b) => acts(b.items).flatMap((it) => acts(it.actions))))
    .find((a) => acts(a.input).some((f) => f.key === 'issue_type'));
  assert.ok(raw, '「改善を記録する」の例');
  const a = parseAction(CID, raw);
  assert.ok(a);
  const v = initialValues(a.input);
  assert.equal(v.issue_type, 'ctr');
  assert.equal(bodyOf(a.input, { ...v, after: '外壁塗装の費用相場｜30坪の目安' }).issue_type, 'ctr');
  assert.deepEqual(validate(a.input, { ...v, after: '' }).after !== undefined, true, '変更後の文は必須');
});

test('34 回目：会話の 2 つの印。can_operate が操作のボタン、can_send_image が画像のボタンを決める（印が無い間は今までの決まり）', () => {
  const base = { id: 'c_1', at: '2026-12-18T14:44:47Z', channel: 'web', messages: [{ who: 'visitor', text: '見積もりをお願いできますか', at: '2026-12-18T14:44:47Z' }], status: 'waiting', status_label: '未担当', can_reply: true };
  const on = parseConversationDetail({ ...base, can_operate: true, can_send_image: true });
  assert.equal(on?.ops, true);
  assert.equal(on?.canSendImage, true);
  // LARU OS が動いていない会社：status が来ていても、操作は出さない
  const off = parseConversationDetail({ ...base, can_operate: false, can_reply: false, can_send_image: false });
  assert.equal(off?.ops, false);
  assert.equal(off?.canSendImage, false);
  // LINE の会話：操作はできるが、画像は送れない
  const line = parseConversationDetail({ ...base, channel: 'line', can_operate: true, can_send_image: false });
  assert.equal(line?.ops, true);
  assert.equal(line?.canSendImage, false);
  // 審査用の会社の見本の会話も、印のとおり（操作できる）
  const sample = parseConversationDetail({ ...base, id: 'sample-c1', sample: true, can_operate: true, can_send_image: true });
  assert.equal(sample?.ops, true);
  assert.equal(sample?.sample, true);
  // 印が無い（出荷 364 の前）：status が来た会話は操作でき、画像は web の会話だけ
  assert.equal(parseConversationDetail(base)?.ops, true);
  assert.equal(parseConversationDetail({ ...base, channel: 'line' })?.canSendImage, false);
  assert.equal(parseConversationDetail({ ...base, status: undefined })?.ops, false);
});
