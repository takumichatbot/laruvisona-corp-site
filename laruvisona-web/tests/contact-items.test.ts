import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contactFormHtml, thanksJs } from '../lib/contact-form-html';
import { contactItems, itemRow, type ItemRow } from '../lib/contact-items';
import { AGAIN_MS, customerItems, mailFailed, parseContactSubmission, putItem, sameSubmission } from '../lib/contact-contract';
import { exportToHTML } from '../lib/html-export';
import { isPlaceholderText } from '../lib/placeholder-text';
import { checkPublishReadiness } from '../lib/publish-readiness';
import { readinessTargets } from '../lib/readiness-targets';
import { pageWords } from '../lib/site-words';
import { collectTexts } from '../lib/translate-site';
import type { Page, SEOSettings, SiteSettings } from '../types/laruHP';

/*
  ふつうのフォーム（メールで受け取る）の、入れてもらう項目を自分で決める（2026-12-27。larubot の「Web の返事 13」）。
  決めていない節の HTML は、いままでと同じ。決めた節は、見出しのまま「問い合わせ」と知らせのメールに届く
*/
type Row = Record<string, unknown>;
const SITE = '3f4a1b2c-1111-4222-8333-444455556666';
const row = (o: Partial<ItemRow>): ItemRow => ({ label: 'x', type: 'text', required: false, choices: '', placeholder: '', url: '', ...o });
const ITEMS = [row({ label: 'お名前', type: 'name', required: true, key: 'name' }), row({ label: 'メール', type: 'email', required: true, key: 'email' }), row({ label: '希望のメニュー', type: 'radio', choices: 'カット\nカラー <b>', required: true }), row({ label: '好きな色', type: 'checkbox', choices: '赤\n青' }), row({ label: '来店の希望', type: 'datetime' }), row({ label: 'ご要望', type: 'textarea', placeholder: '例：短めに' }), row({ label: '個人情報の取り扱い', type: 'consent', required: true, url: '/privacy' }), row({ label: 'お急ぎの方は、お電話ください。', type: 'notice' })];
const page = (...data: Row[]): Page[] => [{ id: 'p1', name: 'トップ', path: '/', blocks: data.map((d, i) => ({ id: `c${i + 1}`, type: 'contact', data: { heading: 'お問い合わせ', subtext: '', buttonText: '送る', buttonColor: '#2563eb', bgColor: '#ffffff', ...d } })) }] as unknown as Page[];
const html = (...data: Row[]) => exportToHTML(page(...data), { title: '', description: '', keywords: '' } as unknown as SEOSettings, {} as SiteSettings, '見本の店', { name: '見本の店', siteId: SITE });

test('決めた項目を、見出し・必須の印・選ぶものつきで出す。お名前とメールは横に並べる。入れた文字は、そのまま文字として出す', () => {
  const out = html({ items: ITEMS });
  assert.match(out, /<div class="lhp-form-row"><div class="lhp-form-item"[^>]*data-t="name"[\s\S]*?data-t="email"[\s\S]*?<\/div><\/div>/);
  assert.match(out, /<fieldset class="lhp-form-item"[^>]*data-t="radio"[^>]*data-l="希望のメニュー" data-r><legend class="lhp-form-label">希望のメニュー<span class="lhp-req">必須<\/span><\/legend>/);
  assert.match(out, /value="カラー &lt;b&gt;" \/><span>カラー &lt;b&gt;<\/span>/); assert.doesNotMatch(out, /カラー <b>/);
  assert.match(out, /type="datetime-local"/); assert.match(out, /<a href="\/privacy" target="_blank" rel="noopener noreferrer">内容を読む<\/a>/); assert.match(out, /<p class="lhp-form-memo">お急ぎの方は、お電話ください。<\/p>/);
  assert.match(out, /placeholder="例：短めに"/); assert.match(out, /ご返信は、いただいたメールアドレスへお送りします。/);
  assert.doesNotMatch(html({ items: [row({ label: '電話番号', type: 'tel', required: true })] }), /メールアドレスへお送り/, 'メールの欄が無ければ、メールで返すと書かない');
  // 名前のない（無印の）フォーム
  assert.doesNotMatch(out.slice(out.indexOf('id="contact"'), out.indexOf('</form>')), /LARU/i);
});

test('同じページに欄が 2 つあっても、それぞれが自分の欄だけを動かす。スクリプトの形はこわれない', () => {
  const out = html({ items: ITEMS, thankYouMessage: "it's ok \\ 1 行目\n2 行目</script>" }, { thankYouMessage: "ありがとう\nございました" }, { items: [row({ label: '志望の動機', type: 'textarea' })] });
  const scripts = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  for (const s of scripts) assert.doesNotThrow(() => new Function(s), s.slice(0, 200));
  assert.equal(scripts.filter((s) => s.includes('document.currentScript')).length, 3); assert.match(out, /1 行目\\u003cbr>2 行目|1 行目\\u003cbr\\u003e2 行目/);
  const ids = [...out.matchAll(/ id="(lhp-ctf-[^"]+)"/g)].map((m) => m[1]); assert.equal(new Set(ids).size, ids.length, `欄の番号が重なっている: ${ids}`);
  assert.doesNotThrow(() => new Function(`var a=${thanksJs("'\"\\\n</script>")}`)); assert.match(thanksJs(''), /送信が完了しました/);
  assert.match(contactFormHtml({ items: contactItems({}), uid: 'b-1"><script>', button: '送る', buttonStyle: '', mark: '', thanks: '', redirect: '' }), /id="lhp-ctf-b-1script-name"/);
});

test('項目を決めていない節の HTML は、いままでどおり（足した項目・種別で出る項目も）', () => {
  const out = html({ typeOptions: ['見学'], conditionalFields: { 見学: ['date'] }, extraFields: ['company'] });
  assert.match(out, /name="company" data-lhp-label="会社名"/); assert.match(out, /name="cond_date" data-lhp-label="希望日時"/); assert.match(out, /id="lhp-inquiry-type"/); assert.doesNotMatch(out, /data-lhp-f/); assert.doesNotMatch(out, /lhp-form-opts\{/);
});

test('受け口：項目を決めた欄は、お名前・メールが無くてもよい。何も入っていない・長すぎる・形の違うものは断る', () => {
  const ok = parseContactSubmission({ siteId: SITE, items: [{ label: ' 希望の\nメニュー ', value: 'カット' }, { label: '空', value: ' ' }] });
  assert.deepEqual(ok.items, [{ label: '希望の メニュー', value: 'カット' }]); assert.deepEqual([ok.name, ok.email], ['', '']);
  assert.deepEqual(parseContactSubmission({ siteId: SITE, phone: '03-0000-0000', items: [] }).phone, '03-0000-0000');
  for (const bad of [{ items: [] }, { items: 'x' }, { items: Array(31).fill({ label: 'a', value: 'b' }) }, { items: [{ label: '', value: 'x' }] }, { items: [{ label: 'a', value: 'x'.repeat(2001) }] }, { email: 'こわれた', items: [{ label: 'a', value: 'b' }] }, { type: 'booking', items: [{ label: 'a', value: 'b' }] }]) assert.throws(() => parseContactSubmission({ siteId: SITE, ...bad }), JSON.stringify(bad).slice(0, 60));
  // いままでの欄は、お名前とメールが必須のまま
  assert.throws(() => parseContactSubmission({ siteId: SITE, message: 'x' })); assert.equal(parseContactSubmission({ siteId: SITE, name: 'a', email: 'A@example.com' }).items, null);
});

test('見出しのまま入れる。HP の控えの名前とは取り違えない。同じ見出しは番号を付ける。以前の形（会社名: …）も、見出しと中身に分けて読む', () => {
  const x: Row = {}; for (const [l, v] of [['会社名', 'A'], ['会社名', 'B'], ['replies', 'C'], ['__proto__', 'D'], ['', 'E']]) putItem(x, l, v);
  assert.deepEqual(x, { 会社名: 'A', '会社名（2）': 'B', '項目：replies': 'C', '項目：__proto__': 'D', '項目：その他': 'E' });
  assert.deepEqual(customerItems({ ...x, company: '会社名: 山田商店', cond_date: '希望日時: 2026-10-01T10:00', owner_email_status: 'accepted', replies: [], ab_variant: 'a', 空: '' }).map((i) => `${i.label}=${i.value}`), ['会社名=A', '会社名（2）=B', '項目：replies=C', '項目：__proto__=D', '項目：その他=E', '会社名=山田商店', '希望日時=2026-10-01T10:00']);
  assert.deepEqual(customerItems(null), []);
});

test('同じ内容の送り直しは、2 件にしない（送った結果の控えは見ない）。1 文字でも違えば、別の問い合わせ', () => {
  const now = { type: 'contact', name: '山田', email: 'a@example.com', phone: '', message: '相談です' }, saved = { ...now, phone: null, extra_fields: { 会社名: 'A', owner_email_status: 'accepted', notification_at: 'x', webhook_code: 200 } };
  assert.equal(sameSubmission(saved, now, { 会社名: 'A' }), true); assert.equal(sameSubmission(saved, now, { 会社名: 'B' }), false); assert.equal(sameSubmission(saved, now, {}), false); assert.equal(sameSubmission(saved, { ...now, message: '相談です。' }, { 会社名: 'A' }), false);
  assert.ok(AGAIN_MS <= 3 * 60_000, '届け先を直して、同じ文でもう一度ためすことがある'); assert.deepEqual([mailFailed({ owner_email_status: 'failed' }), mailFailed({ owner_email_status: 'accepted' }), mailFailed({}), mailFailed(null)], [true, false, false, false]);
  const src = readFileSync(new URL('../app/api/contact/route.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(!internal && \(email \|\| phone\)\)/, '名前も連絡先も無いアンケートの、同じ答えは、別の人のこともある');
  assert.ok(src.indexOf('sameSubmission(r') < src.indexOf("from('contacts').insert(")); assert.doesNotMatch(src.slice(src.indexOf('const autoReplyHtml'), src.indexOf('</html>`;')), /Powered|LARU/, 'お客さまへの返信に、LARU の名前を出さない');
});

test('公開の準備：項目が 1 つも無い欄は止める。連絡先の無い欄は知らせる。質問の文を「例文のまま」と言わない', () => {
  const ids = (data: Row, bad = true) => checkPublishReadiness({ name: '見本の店', pages: page(data), notifyEmail: 'mise@example.com' }).filter((i) => i.ok !== bad).map((i) => i.id);
  assert.ok(ids({ items: [] }).includes('contact-items')); assert.ok(ids({ items: [row({ label: '説明だけ', type: 'notice' })] }).includes('contact-items'));
  assert.ok(ids({ items: [row({ label: 'ご感想', type: 'textarea' })] }).includes('contact-reply')); for (const x of ['contact-items', 'contact-reply', 'placeholder']) assert.ok(!ids({ items: ITEMS }).includes(x), x);
  assert.ok(!ids({ items: [row({ label: 'お名前を入力してください', type: 'name', placeholder: 'ここに入力してください' }), row({ label: 'メール', type: 'email' })] }).includes('placeholder'));
  assert.ok(ids({ heading: '【例】お問い合わせ', items: ITEMS }).includes('placeholder')); assert.ok(!ids({}).includes('contact-items')); assert.ok(!ids({ via: 'larubot', items: [] }).includes('contact-items'), 'LARUbot とつないだ欄の項目は、LARUbot が持つ');
});

test('公開の準備・翻訳：はじめの項目の見本の文字を「例文が残っている」と言わない。選ぶものは 1 つずつ訳す', () => {
  const items = contactItems({}).map(itemRow); assert.ok(items.every((r) => !isPlaceholderText(r.placeholder) && !isPlaceholderText(r.label)));
  assert.deepEqual(readinessTargets(page({ items: ITEMS })).filter((t) => t.field === 'items'), []);
  const texts = collectTexts({ published_html: html({ items: ITEMS }), blocks_json: page({ items: ITEMS })[0].blocks });
  assert.ok(texts.includes('カット') && texts.includes('希望のメニュー')); assert.ok(!texts.some((t) => t.includes('カット\n')) && !texts.includes('radio'));
  // 押したあとに出る言葉に、訳がある
  const js = readFileSync(new URL('../lib/contact-form-html.ts', import.meta.url), 'utf8'), words = JSON.stringify(pageWords('<p>x</p>', { published_html: '', settings_json: {} } as never, 'en') ?? {});
  for (const t of ['入力してください。', '選んでください。', '確かめて、印を付けてください。', 'メールアドレスの形を確かめてください。', '入力していない所か、直す所があります。', '送信中...', '送信に失敗しました。再度お試しください。', '内容を読む']) { assert.ok(js.includes(t), t); assert.ok(words.includes(t) || readFileSync(new URL('../lib/site-words.ts', import.meta.url), 'utf8').includes(`['${t}'`), `訳が無い: ${t}`); }
});
