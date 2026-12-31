import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { csvDecode, csvRows, csvText } from '../lib/csv';
import { MAIL_ADD_MAX, MAIL_SEGMENTS, addText, readPeople } from '../lib/mail-list';
import { newsletterSubscriberInSegment } from '../lib/newsletter-contract';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('表の書き出し：文字が化けない・数式として動かない・電話番号とカンマはそのまま', () => {
  const t = csvText([['お名前', '電話'], ['=HYPERLINK("http://x")', '+81 90-1234-5678'], ['山田, "太郎"\n様', -3], [null, undefined]]);
  assert.equal(t, '﻿"お名前","電話"\r\n"\'=HYPERLINK(""http://x"")","+81 90-1234-5678"\r\n"山田, ""太郎"" 様","-3"\r\n"",""');
  assert.deepEqual(csvRows(t.slice(1)).slice(0, 3), [['お名前', '電話'], ["'=HYPERLINK(\"http://x\")", '+81 90-1234-5678'], ['山田, "太郎" 様', '-3']]);
});

test('表の読み込み：Excel の Shift_JIS・タブ区切り・引用符の中の改行', () => {
  assert.equal(csvDecode(new Uint8Array([0x8e, 0x52, 0x93, 0x63]).buffer), '山田');
  assert.equal(csvDecode(new TextEncoder().encode('﻿山田').buffer as ArrayBuffer), '山田');
  assert.deepEqual(csvRows('a\tb\n"c\nd"\te,f\n\n'), [['a', 'b'], ['c\nd', 'e,f']]);
});

test('登録者の読み取り：表・貼り付け・メールの列の場所・見出し・くり返しと、読めない行', () => {
  assert.deepEqual(readPeople('taro@example.com, 山田 太郎\nHANAKO@example.com\n\ntaro@example.com,別の名前\nただの文'), { rows: [{ email: 'taro@example.com', name: '山田 太郎' }, { email: 'hanako@example.com', name: '' }], bad: 1 });
  assert.deepEqual(readPeople('会社名,氏名,メール,登録日\n○○工務店,森 由紀,mori@example.com,2026/12/01').rows, [{ email: 'mori@example.com', name: '森 由紀' }]);
  assert.deepEqual(readPeople('メールアドレス,お名前,登録日\n"mori@example.com","森 由紀","2026/12/1"').rows, [{ email: 'mori@example.com', name: '森 由紀' }], 'この画面から保存した表を、そのまま戻せる');
  assert.deepEqual(readPeople('mori@example.com,2026-12-01').rows, [{ email: 'mori@example.com', name: '' }], '日付を、お名前にしない');
  assert.deepEqual(readPeople('森 由紀 <mori@example.com>\n伊藤　直樹　ito@example.com').rows, [{ email: 'mori@example.com', name: '森 由紀' }, { email: 'ito@example.com', name: '伊藤 直樹' }]);
  assert.deepEqual(readPeople(''), { rows: [], bad: 0 });
});

test('送る相手の分け方は、送る API と同じ', () => {
  const now = Date.parse('2026-12-31T00:00:00Z');
  for (const s of MAIL_SEGMENTS) for (const d of [0, 1, 29, 30, 30.5, 31, 89, 90, 91, 400]) {
    assert.equal(s.in(d * 86_400_000), newsletterSubscriberInSegment(new Date(now - d * 86_400_000).toISOString(), s.value, now), `${s.value} ${d} 日`);
  }
});

test('足した結果の文：止めた方を、戻さなかったことも伝える', () => {
  assert.equal(addText({ added: 12, already: 0, stopped: 0 }), '12 人を足しました。');
  assert.equal(addText({ added: 0, already: 2, stopped: 1 }, 3), '新しく足した方は、いません。もう登録されている方が 2 人いました。前に配信を止めた方 1 人は、止めたままです（ご本人がサイトから登録し直すと、また届きます）。メールアドレスを読めなかった行が 3 行ありました。');
});

test('お店が足す口：書ける人だけ・止めた方を戻さない・サイトの登録の口（1 時間に 5 回）を通らない', () => {
  const api = read('app/api/newsletter/[siteId]/subscribers/route.ts'), post = api.slice(api.indexOf('export async function POST'), api.indexOf('export async function DELETE'));
  assert.match(post, /siteWriteRefusal\(ctx\.scope\) \?\? companyChangedRefusal/);
  assert.match(post, /const fresh = emails\.filter\(\(x\) => !known\.has\(x\)\)/, '前からある方（止めた方も）は、書き換えない');
  assert.match(post, /ignoreDuplicates: true/);
  assert.doesNotMatch(post, /mailChoiceSoon/, 'ご本人が選んだことにしない');
  assert.equal(MAIL_ADD_MAX, 500);
  for (const p of ['app/laruHP/newsletter/page.tsx', 'lib/app-screens/hp/customers.ts']) assert.doesNotMatch(read(p), /'\/api\/newsletter\/subscribe'/, p);
  assert.match(read('lib/app-screens/hp/customers.ts'), /'POST', `\/api\/newsletter\/\$\{site\.id\}\/subscribers`, \{ rows \}/);
});
