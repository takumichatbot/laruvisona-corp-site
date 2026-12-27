import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LARU_MESSAGE_MAX, larubotFormUrl, messageForForm } from '../lib/larubot-form.ts';
import { DATA, KINDS, LINKS, SIZES, inquiryText, startAnswers } from '../lib/dev-estimate.ts';

/*
  larubot のフォームに、初めの文を入れる引数（laru_message）。2026-12-23（larubot 側の「Web の返事 02」の 1）
  見積もりの試算の「この内容で相談する（無料）」で、選んだ内容を「お問い合わせ内容」に入れた形でフォームを開く。
*/
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const len = (s: string) => Array.from(s).length;

test('フォームの URL：文があれば laru_message に入れる。改行は残す（%0A）。文が無ければ、今までどおりの URL', () => {
  assert.equal(larubotFormUrl('abc123'), 'https://larubot.tokyo/f/abc123');
  assert.equal(larubotFormUrl('abc123', '   '), 'https://larubot.tokyo/f/abc123');
  const url = larubotFormUrl('abc123', '【試算の内容】\nホームページ制作・8 ページ\n目安：¥300,000〜（税別）');
  assert.ok(url.startsWith('https://larubot.tokyo/f/abc123?laru_message='));
  assert.equal(new URL(url).searchParams.get('laru_message'), '【試算の内容】\nホームページ制作・8 ページ\n目安：¥300,000〜（税別）');
  assert.match(url, /%0A/);
  assert.doesNotMatch(url, /[\s<>"']/, 'URL に、そのままの空白や記号を残さない');
  // 記号は、文字のまま届く（& や # で、引数が切れない）
  assert.equal(new URL(larubotFormUrl('abc123', 'A & B #1 = 100%')).searchParams.get('laru_message'), 'A & B #1 = 100%');
});

test('渡す文：制御文字を外す・500 字まで・長いときは行の切れ目で切る', () => {
  assert.equal(messageForForm('一行目\r\n二行目\u0000\u0007\u001b[31m'), '一行目\n二行目[31m');
  assert.equal(LARU_MESSAGE_MAX, 500);
  const lines = Array.from({ length: 30 }, (_, i) => `行${String(i + 1).padStart(2, '0')}：${'あ'.repeat(20)}`);
  const cut = messageForForm(lines.join('\n'));
  assert.ok(len(cut) <= 500, String(len(cut)));
  assert.ok(lines.join('\n').startsWith(cut) && cut.endsWith('あ'.repeat(20)), '行の途中で切らない');
  assert.equal(cut.split('\n').length, 20, '24 字 × 20 行 ＋ 改行 19 ＝ 499 字（21 行目を足すと 500 字を超える）');
  // 1 行だけで長いとき：そのまま 500 字。絵文字などの 2 つ組の文字を、半分にしない
  assert.equal(len(messageForForm('あ'.repeat(600))), 500);
  const emoji = messageForForm('🏠'.repeat(600));
  assert.equal(len(emoji), 500);
  assert.doesNotThrow(() => encodeURIComponent(emoji));
});

test('試算の文は、どの選び方でも 500 字に収まる（フォームで後ろが切れない）。連絡先は入らない', () => {
  let n = 0; let longest = 0;
  for (const k of KINDS) {
    const size = SIZES[k.key];
    for (const s of size ? [size.start, size.max] : [1]) for (const links of [0, 1, 2] as const) for (const data of [0, 1, 2] as const) for (const care of [false, true]) {
      const text = inquiryText({ ...startAnswers(k.key), size: s, links, data, care });
      if (!text) continue;
      n += 1; longest = Math.max(longest, len(text));
      assert.ok(len(text) <= LARU_MESSAGE_MAX, `${k.key}：${len(text)} 字`);
      assert.equal(messageForForm(text), text, '切らずに、そのまま渡る');
      assert.doesNotMatch(text, /@|電話|メール|お名前/, '連絡先の欄は、試算に無い');
    }
  }
  assert.ok(n >= 60 && longest > 40, `${n} 通り・最長 ${longest} 字`);
  assert.equal(LINKS.length, 3); assert.equal(DATA.length, 3);
});

test('画面：フォームは、試算の知らせを受けて、初めの文を入れた形で出し直す。試算の箱は、フォームに入れたことを伝え、写す・メールの道も残す', () => {
  const form = read('components/LarubotContactForm.tsx');
  assert.match(form, /<LaruForm formId=\{FORM_ID\} message=\{message\}/);
  assert.match(form, /window\.addEventListener\(ESTIMATE_EVENT, on\)/);
  assert.doesNotMatch(form, /postMessage/, 'あとからフォームの中身を書き換える道は、使わない');
  const carry = read('components/company/EstimateCarry.tsx');
  assert.match(carry, /下のフォームの「お問い合わせ内容」に、この内容を入れました。/);
  assert.match(carry, /選び直した内容で、フォームを開き直しました。入力していた文字があれば、もう一度お願いします。/);
  assert.match(carry, /この内容を写す/); assert.match(carry, /メールで送る/);
  assert.doesNotMatch(carry, /fetch\(|localStorage|sessionStorage/, 'ここからは、どこへも送らない・残さない');
});

test('ページの中に出すフォーム（larubot の「Web の返事 12」）：枠（iframe）は使わない。読み込めないときの道・場所取り・計測に中身を渡さないこと', () => {
  const part = read('components/LaruForm.tsx');
  assert.match(part, /<laru-form key=\{text\} form-id=\{formId\}/, '文が替わったら作り直す（部品は message の書き替えを見ていない）');
  assert.match(part, /onError=\{\(\) => setState\('failed'\)\}/);
  assert.match(part, /フォームを別のページで開く/);
  assert.match(part, /if \(d\?\.preview\) return;/, '見本は数えない');
  assert.match(part, /track\('generate_lead', \{ form_id: d\?\.form_id \?\? formId \}\)/, '計測に渡すのは、フォームの番号だけ');
  assert.match(part, /minHeight: state === 'open' \? 560 : undefined/, '読み込むまでの間も、下の部分が動かない');
  for (const file of ['components/LaruForm.tsx', 'components/LarubotContactForm.tsx', 'app/laruHP/contact/page.tsx', 'app/contact/page.tsx', 'app/services/page.tsx']) {
    assert.doesNotMatch(read(file), /<iframe|iframeResizer/, file);
  }
});
