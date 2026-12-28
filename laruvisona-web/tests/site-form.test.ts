import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { contactItems, formVia, fromLaruFields, hasOwnItems, itemRow, linkContact, sameItems, toLaruFields, unlinkContact, type ItemRow } from '../lib/contact-items';
import { THANKS } from '../lib/contact-form-html';
import { exportToHTML } from '../lib/html-export';
import { keepServerOwnedSettings } from '../lib/laru-entitlement';
import { formStrings, formTranslation, siteLanguages } from '../lib/site-form-words';
import { siteWords } from '../lib/site-words';
import { siteContentVersion } from '../lib/site-version';
import { LarubotApiError, createHpServerClient, parseForm } from '../lib/laru-auth/hp-server-client';
import { contactBlocksOf, formDefinition, formFields, formMarksOf, formTitle, laruFormsFor, laruFormsOn, linkedForms, linkedInbox, previewLaruForm, withLaruForm } from '../lib/site-form';
import { dropSiteForms, formState, linkedFormTexts, siteFormRef, stopCompanyForms, syncAllForms, syncSiteForms, syncSiteFormsAfterSave, type FormDeps } from '../lib/hp-account/site-form-sync';
import { fieldShown, fieldValue, BLOCK_DEFS } from '../lib/studio-schema';
import { LARU_ENV, memDb, withEnv } from './_mem-db';
import type { Block, Page, SEOSettings, SiteSettings } from '../types/laruHP';

/*
  問い合わせの欄の「届け方」（2026-12-27。larubot の「Web の返事 13」）：「メールで受け取る（ふつうのフォーム）」と「LARUbot とつなぐ」を、節ごとに選ぶ。
  いちばん大事なこと：選ばないかぎり何も変わらない・問い合わせを 1 件も失わない・お店が LARUbot の画面で直したものを上書きしない
*/
type Row = Record<string, unknown>;
const CID = 'cmp-1', SITE = '11111111-1111-4111-8111-111111111111', FORM = 'form-0001-aaaa';
const NOW = new Date('2026-12-27T09:00:00.000Z');
const env = { ...LARU_ENV, NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp' };
const seo = { title: '', description: '', keywords: '' } as unknown as SEOSettings;
const contact = (data: Row = {}, id = 'c1') => ({ id, type: 'contact', data: { heading: 'お問い合わせ', subtext: '', buttonText: '相談する', buttonColor: '#2563eb', bgColor: '#ffffff', ...data } });
const LINK = { via: 'larubot', viaAt: 'a1' };
const doc = (...blocks: Row[]) => ({ v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', blocks }] });
const html = (...blocks: Row[]) => exportToHTML(doc(...blocks).pages as unknown as Page[], seo, {} as SiteSettings, '見本の店', { name: '見本の店', siteId: SITE });
const REF = siteFormRef(SITE, 'c1');
const siteRow = (blocks: Row[], o: Row = {}): Row => ({ id: SITE, name: '見本の店', slug: 'mihon', custom_domain: null, user_id: null, company_public_id: CID, published: true, settings_json: { notifyEmail: 'mise@example.com' },
  blocks_json: doc(...blocks), published_html: html(...blocks), created_at: '2026-12-01', updated_at: 't1', ...o });
const settings = (db: ReturnType<typeof memDb>) => db.tables.sites[0].settings_json as Row;
const marks = (db: ReturnType<typeof memDb>) => formMarksOf(settings(db));

/** larubot の代わり（フォームを覚える） */
function bot(o: { fail?: LarubotApiError } = {}) {
  type F = { id: string; fields: Row[] | null; rev: number; active: boolean; body: Row; notify: string[] | null };
  const forms = new Map<string, F>(), calls: Array<{ op: string; cid: string; ref: string; body?: Row }> = []; let n = 0;
  const view = (ref: string, f: F) => ({ id: f.id, ref, active: f.active, editUrl: `https://larubot.tokyo/crm/webforms/open/${f.id}`, inboxUrl: 'https://larubot.tokyo/crm/webforms/inbox', fields: f.fields, fieldsRev: f.rev, notify: f.notify, credit: f.body.hide_credit !== true, receipts: { total: 2, lastAt: NOW.toISOString() },
    words: { title: (f.body.title as string) ?? null, button: (f.body.button as string) ?? null, message: ((f.body.after as Row | undefined)?.message as string) ?? null },
    after: { type: String((f.body.after as Row | undefined)?.type ?? ''), schedule: String((f.body.after as Row | undefined)?.schedule ?? '') } });
  const larubot = {
    putForm: async (cid: string, ref: string, body: Row) => {
      calls.push({ op: 'put', cid, ref, body });
      if (o.fail) throw o.fail;
      const key = `${cid}/${ref}`, was = forms.get(key);
      if (was?.fields && (body.fields || body.fields_rev !== undefined) && body.fields_rev !== was.rev) throw new LarubotApiError('fields_changed', 409);
      const f: F = was ?? { id: `form-000${++n}-aaaa`, fields: null, rev: 0, active: true, body: {}, notify: null };
      if (body.fields) { f.fields = body.fields as Row[]; f.rev++; }
      if (typeof body.active === 'boolean') f.active = body.active;
      if (body.notify) f.notify = (body.notify as { emails: string[] }).emails;
      f.body = { ...f.body, ...body }; forms.set(key, f);
      return { created: !was, form: view(ref, f) };
    },
    getForm: async (cid: string, ref: string) => { calls.push({ op: 'get', cid, ref }); if (o.fail) throw o.fail; const f = forms.get(`${cid}/${ref}`); return f ? view(ref, f) : null; },
    deleteForm: async (cid: string, ref: string) => { calls.push({ op: 'delete', cid, ref }); forms.delete(`${cid}/${ref}`); },
  };
  const pages: string[] = [], deps: FormDeps = { larubot, now: () => NOW, revalidate: (p) => { pages.push(p); } };
  return { forms, calls, pages, deps, puts: () => calls.filter((c) => c.op === 'put').map((c) => c.body!) };
}
const publish = (db: ReturnType<typeof memDb>, ...blocks: Row[]) => Object.assign(db.tables.sites[0], { blocks_json: doc(...blocks), published_html: html(...blocks), published: true });

/* ── 項目 ── */
test('入れてもらう項目：決めていなければ、いま出ている 4 つ（以前の編集画面で足した項目も）。決めてあれば、それだけ', () => {
  assert.deepEqual(contactItems({}).map((x) => [x.key, x.type, x.label, x.required]), [['name', 'name', 'お名前', true], ['email', 'email', 'メールアドレス', true], ['phone', 'tel', '電話番号', false], ['message', 'textarea', 'お問い合わせ内容', true]]);
  const old = contactItems({ typeOptions: ['見学', '見積もり'], conditionalFields: { 見積もり: ['budget', '面積'], 無い種別: ['company'] }, extraFields: ['company', 'date', 'prefer_contact', '知らない項目'] });
  assert.deepEqual(old.map((x) => x.label), ['お名前', 'メールアドレス', '電話番号', 'お問い合わせ種別', 'ご予算', '面積', '会社名・屋号', '希望日時', 'ご連絡方法', 'お問い合わせ内容']);
  assert.deepEqual(old.find((x) => x.label === '面積')!.when, { key: 'inquiry_type', value: '見積もり' });
  // 自分で決めた項目：見出しの無いもの・選ぶものの無い「選ぶ」・知らない種類は出さない。名前は重ならない
  const own = contactItems({ items: [{ label: '希望のメニュー', type: 'radio', choices: 'カット\nカラー\n\nカット' }, { label: '', type: 'text' }, { label: 'x', type: 'select', choices: '' }, { label: 'y', type: 'file' }, { label: '同意', type: 'consent', url: 'javascript:alert(1)', required: true }, { label: '説明', type: 'notice', required: true }, 'こわれた値'] });
  assert.deepEqual(own.map((x) => [x.label, x.choices.length, x.url, x.required]), [['希望のメニュー', 2, '', false], ['同意', 0, '', true], ['説明', 0, '', false]]);
  assert.equal(new Set(own.map((x) => x.key)).size, own.length); assert.equal(hasOwnItems({}), false); assert.deepEqual(contactItems({ items: [] }), []);
  // 種別で出る項目は、もとの「種別」を消したら、いつも出す（出てこない項目にしない）
  const rows = old.map(itemRow); assert.ok(contactItems({ items: rows }).find((x) => x.label === '面積')!.when);
  assert.equal(contactItems({ items: rows.filter((r) => r.label !== 'お問い合わせ種別') }).find((x) => x.label === '面積')!.when, undefined);
});

test('LARUbot の形に：お名前・メール・電話・会社名は、入れる先を付ける。日付と時刻は 1 つの項目。選んだときだけ出す項目は、その条件ごと渡す', () => {
  const items = contactItems({ items: [...contactItems({}).map(itemRow), { label: '来店の希望', type: 'datetime', required: true, key: 'visit' }, { label: '会社名', type: 'text', key: 'co' }, { label: '個人情報', type: 'consent', url: '/privacy', required: true, key: 'ok' }] });
  const base = 'https://laruvisona.jp/hp/mihon', f = toLaruFields(items, base);
  assert.deepEqual(f.map((x) => [x.key, x.type, x.to ?? '', !!x.required]), [['name', 'text', 'name', true], ['email', 'email', 'email', true], ['phone', 'tel', 'phone', false], ['message', 'textarea', '', true], ['visit', 'datetime', '', true], ['co', 'text', 'company', false], ['ok', 'consent', '', true]]);
  assert.equal(f.at(-1)!.url, 'https://laruvisona.jp/hp/mihon/privacy'); assert.ok(f.every((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x.key)));
  // もとに戻す：何も直していなければ、同じ項目
  const back = fromLaruFields(f, items, base); assert.ok(sameItems(back.items, items.map(itemRow))); assert.deepEqual(back.dropped, []);
  // LARUbot で直した：見出しを変えて、ファイルを付ける項目と、選ぶ項目を足した
  const edited = [...f.map((x) => (x.key === 'message' ? { ...x, label: 'ご相談' } : x)), { key: 'n1', type: 'file', label: '図面' }, { key: 'n2', type: 'checkbox', label: '興味のあるもの', options: ['A', 'B'] }];
  const got = fromLaruFields(edited, items, base); assert.deepEqual(got.dropped, ['図面']);
  assert.deepEqual(got.items.map((x) => x.label), ['お名前', 'メールアドレス', '電話番号', 'ご相談', '来店の希望', '会社名', '個人情報', '興味のあるもの']); assert.equal(got.items.at(-1)!.choices, 'A\nB'); assert.equal(sameItems(got.items, items.map(itemRow)), false);
  assert.deepEqual(fromLaruFields(null), { items: [], dropped: [] });
});

test('その選択のときだけ出す項目：もとになる項目が上にあれば、そのまま渡す。下にあるときは、いつも出して、ひとこと添える（必須にしない）。どちらも、元に戻せる', () => {
  const old = contactItems({ typeOptions: ['見学', '見積もり'], conditionalFields: { 見積もり: ['面積', 'date'] }, extraFields: ['company', 'date'] }), f = toLaruFields(old);
  const only = f.find((x) => x.label === '面積')!; assert.deepEqual(only.show_when, { key: 'inquiry_type', values: ['見積もり'] }); assert.equal(only.help, undefined);
  assert.ok(sameItems(fromLaruFields(f, old).items, old.map(itemRow)), '以前の編集画面の項目も');
  // いくつかのどれかを選んだとき・必須・ひとことの説明つき（LARUbot の画面で付けた条件）
  const made = fromLaruFields([{ key: 'plan', type: 'radio', label: 'プラン', options: ['A', 'B', 'C'] }, { key: 'n', type: 'text', label: '人数', required: true, help: '大人の人数', show_when: { key: 'plan', values: ['A', 'B'] } }]).items;
  assert.deepEqual(made[1].when, { key: 'plan', value: 'A\nB' }); const again = contactItems({ items: made }); assert.deepEqual(toLaruFields(again)[1], { key: 'n', type: 'text', label: '人数', required: true, help: '大人の人数', show_when: { key: 'plan', values: ['A', 'B'] } });
  // 選ぶものを 1 つ消した：残っている選ぶものだけで出す
  assert.deepEqual(toLaruFields(contactItems({ items: [{ ...made[0], choices: 'B\nC' }, made[1]] }))[1].show_when, { key: 'plan', values: ['B'] });
  const below = contactItems({ items: [made[1], made[0]] }), g = toLaruFields(below); assert.equal(g[0].show_when, undefined); assert.equal(g[0].required, undefined); assert.equal(g[0].help, '「A」か「B」を選んだ方だけ、お書きください。 大人の人数');
  assert.ok(sameItems(fromLaruFields(g, below).items, below.map(itemRow)));
  // HP の欄（メールで受け取る）でも、いくつかのどれかで出す
  assert.match(html(contact({ items: made })), /data-wk="plan" data-wv="A\nB"/);
});

test('つなぐ・戻す：戻しただけなら、つなぎ直しても LARUbot の項目を上書きしない。項目を直していたら、新しい印を付けて渡し直す', () => {
  const linked = linkContact({ heading: 'x' }, 's1'); assert.deepEqual([formVia(linked), linked.viaAt], ['larubot', 's1']); assert.equal(formVia({}), 'mail'); assert.equal(formVia({ via: 'mail' }), 'mail');
  const rows: ItemRow[] = [{ label: 'ご担当者', type: 'name', required: true, choices: '', placeholder: '', url: '' }];
  const mail = unlinkContact(linked, rows); assert.equal('via' in mail, false); assert.equal('viaAt' in mail, false); assert.deepEqual(mail.items, rows);
  assert.equal(linkContact(mail, 's2').viaAt, 's1', '直していない：前の印'); assert.equal('viaBack' in linkContact(mail, 's2'), false);
  assert.equal(linkContact({ ...mail, items: [...rows, { ...rows[0], label: '電話', type: 'tel' }] }, 's3').viaAt, 's3', '直した：新しい印');
  assert.equal('items' in unlinkContact(linked, null), false, 'LARUbot で直していなければ、HP の項目のまま');
});

/* ── 送ってもらったあとに、続けて打ち合わせの日時を選んでもらう（larubot の「Web の返事 21」） ── */
test('続けて選んでもらう打ち合わせ：公開したときに足す。お礼の文は LARUbot のものを残す。外す・替える・larubot に無いリンク', async () => {
  const MEET = { afterMeet: 'lnk_A1b2C3', afterMeetName: '30 分の打ち合わせ' }, sent = (b: ReturnType<typeof bot>) => b.puts().filter((x) => 'after' in x && !('fields' in x)).map((x) => x.after);
  const db = memDb({ sites: [siteRow([contact(LINK)])] }), b = bot(); await syncSiteForms(db, CID, SITE, 'site_published', b.deps); assert.deepEqual(sent(b), [], '選んでいなければ、何も足さない');
  // LARUbot の画面で、お礼の文を直してあった
  b.forms.get(`${CID}/${REF}`)!.body.after = { type: 'message', message: '直したお礼' };
  db.tables.sites[0].blocks_json = doc(contact({ ...LINK, ...MEET })); await syncSiteForms(db, CID, SITE, 'site_saved', b.deps); assert.deepEqual(sent(b), [], '保存しただけでは、出ている欄を変えない');
  publish(db, contact({ ...LINK, ...MEET })); assert.match(String(db.tables.sites[0].published_html), /data-lhp-laru="c1" data-lhp-after="lnk_A1b2C3" novalidate/); assert.equal((await syncSiteForms(db, CID, SITE, 'site_published', b.deps)).sent, 1);
  assert.deepEqual(sent(b), [{ type: 'message', message: '直したお礼', schedule: 'lnk_A1b2C3' }]); assert.equal(marks(db).c1.sent.meet, 'lnk_A1b2C3'); assert.match(withLaruForm(String(db.tables.sites[0].published_html), { c1: FORM }), /<laru-form data-lhp form-id="form-0001-aaaa"/, '印が付いていても、部品で包む');
  const n = b.calls.length; assert.equal((await syncSiteForms(db, CID, SITE, 'nightly', b.deps)).kind, 'same'); assert.equal(b.calls.length, n);
  db.tables.sites[0].name = '見本の店 本店'; await syncSiteForms(db, CID, SITE, 'site_renamed', b.deps); assert.equal(marks(db).c1.sent.meet, 'lnk_A1b2C3', 'ほかの所を直しても、覚えている');
  publish(db, contact(LINK)); await syncSiteForms(db, CID, SITE, 'site_published', b.deps); assert.deepEqual(sent(b).at(-1), { type: 'message', message: '直したお礼', schedule: null }); assert.equal('meet' in marks(db).c1.sent, false);
  // 別のページへ移る形にしてあった節：足すとお礼の文、外すと元どおり
  const to = { ...LINK, redirectUrl: 'https://example.com/thanks' }, db2 = memDb({ sites: [siteRow([contact({ ...to, ...MEET })])] }), b2 = bot(); await syncSiteForms(db2, CID, SITE, 'site_published', b2.deps);
  assert.deepEqual(b2.puts()[0].after, { type: 'redirect', url: 'https://example.com/thanks' }, '作るときは、いままでどおり'); assert.deepEqual(sent(b2), [{ type: 'message', message: THANKS, schedule: 'lnk_A1b2C3' }]);
  publish(db2, contact(to)); await syncSiteForms(db2, CID, SITE, 'site_published', b2.deps); assert.deepEqual(sent(b2).at(-1), { type: 'redirect', url: 'https://example.com/thanks' });
  // larubot にもう無いリンク：フォームは使えるまま。合わせ直しの失敗にもしない（次の公開・1 日 1 回で、また試す）
  const db3 = memDb({ sites: [siteRow([contact({ ...LINK, ...MEET })])] }), b3 = bot(), put = b3.deps.larubot!.putForm; b3.deps.larubot = { ...b3.deps.larubot!, putForm: async (c, r, body) => { if ('after' in body && !('fields' in body)) throw new LarubotApiError('invalid_schedule', 400); return put(c, r, body); } };
  const r = await syncSiteForms(db3, CID, SITE, 'site_published', b3.deps); assert.deepEqual([r.kind, r.made, r.code], ['done', 1, undefined]); assert.equal('meet' in marks(db3).c1.sent, false); assert.deepEqual(laruFormsFor(db3.tables.sites[0] as never, undefined), { c1: FORM });
});
test('larubot の答え：送ったあとの形と、続けて選んでもらう打ち合わせの番号を読む', () => {
  const f = (after?: unknown) => parseForm({ form: { id: 'form-0001-aaaa', after } }).form.after;
  assert.deepEqual(f({ type: 'message', message: 'x', schedule: 'lnk_A1b2C3' }), { type: 'message', schedule: 'lnk_A1b2C3' }); assert.deepEqual(f({ type: 'message', schedule: null }), { type: 'message', schedule: '' }); assert.deepEqual(f(), { type: '', schedule: '' });
});

/* ── 公開ページ ── */
test('公開ページ：つないだ欄だけを <laru-form> で包む。包むだけで、HP の欄と仕掛けは変えない。選んでいない欄・知らない番号は、そのまま', () => {
  const mail = html(contact()), out0 = withLaruForm(mail, { c1: FORM });
  assert.equal(out0, mail, 'メールで受け取る欄には、何もしない'); assert.doesNotMatch(mail, /data-lhp-laru/);
  const page = html(contact(LINK), contact({ ...LINK, hideCredit: true, items: [{ label: '応募の動機', type: 'textarea', required: true }], buttonText: '応募 & 送信' }, 'c2'), contact({}, 'c3'));
  assert.deepEqual([...linkedForms(page)], [['c1', { button: '相談する', hide: false, meet: '' }], ['c2', { button: '応募 & 送信', hide: true, meet: '' }]]);
  const out = withLaruForm(page, { c1: FORM, c2: 'form-0002-bbbb' });
  assert.deepEqual([...out.matchAll(/<laru-form data-lhp form-id="([^"]+)" heading="off" columns="2"><form class="lhp-form" id="lhp-form-contact" data-lhp-laru="([^"]+)"/g)].map((m) => [m[1], m[2]]), [[FORM, 'c1'], ['form-0002-bbbb', 'c2']]);
  assert.equal(out.split('static/form.js').length, 2, '部品の読み込みは 1 回'); assert.ok(out.indexOf('static/form.js') < out.lastIndexOf('</body>'));
  assert.match(out, /<noscript><p[^>]*><a href="https:\/\/larubot\.tokyo\/f\/form-0001-aaaa">/);
  // 包みをほどけば、もとの HTML に戻る（HP の欄を 1 文字も変えていない）
  const back = out.replace(/<style>laru-form\[data-lhp\][^<]*<\/style>/, '').replace(/<laru-form [^>]*>/g, '').replace(/<\/laru-form><noscript>[\s\S]*?<\/noscript>/g, '').replace(/<script>\n\(function\(\)\{\n {2}var S=window\.__LHPSID[\s\S]*?static\/form\.js"[^>]*><\/script>\n/, '');
  assert.equal(back, page);
  // 訳したページ：その言葉で出す。知らない言葉は、付けない
  const en = withLaruForm(page, { c1: FORM }, 'en'); assert.match(en, /<laru-form data-lhp form-id="form-0001-aaaa" heading="off" columns="2" lang="en">/); assert.match(en, /<a href="https:\/\/larubot\.tokyo\/f\/form-0001-aaaa\?lang=en">Open the contact form<\/a>/);
  assert.equal(withLaruForm(page, { c1: FORM }, '"><b>'), withLaruForm(page, { c1: FORM })); for (const x of out.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(x[1]));
  assert.equal(withLaruForm(page, {}), page); assert.equal(withLaruForm(page, { c1: '"><script>' }), page, '番号の形でないものは入れない'); assert.equal(withLaruForm(page, { toString: FORM } as never), page);
  // 手順に分けた欄は、つなぐと 1 枚の欄になる（LARUbot が止まったときに出す、もとの欄）
  assert.match(html(contact({ multiStep: true })), /lhp-mform/); assert.deepEqual([...linkedForms(html(contact({ multiStep: true, ...LINK }))).keys()], ['c1']);
});

test('編集の画面の見本：いまの項目を渡して出す。読み込めなければ、HP の欄が見える。中の文字で、仕掛けが壊れない', () => {
  const page = html(contact(LINK)), out = previewLaruForm(page, { c1: { fields: [{ key: 'name', type: 'text', label: '</script><b>' }], button: '送る' } });
  assert.match(out, /<div data-lhp-laru-preview="c1"><form /); assert.match(out, /onload="lhpFormShow\(\)"/); assert.doesNotMatch(out, /label":"<\/script>/);
  assert.equal(previewLaruForm(page, {}), page); assert.equal(previewLaruForm(html(contact()), { c1: {} }), html(contact()));
});

test('使うのは：つなげる会社・印の会社が合う・受け付けている、の 3 つがそろったときだけ。LARUHP_LARU_FORMS=off で、全部 HP の欄に戻る', () => {
  const m = { id: FORM, cid: CID, active: true, inbox: 'https://larubot.tokyo/crm/webforms/inbox' }, s = { company_public_id: CID, settings_json: { laruForms: { c1: m, c2: { ...m, active: false }, c3: { ...m, cid: 'other' }, c4: { id: 'x y', cid: CID, active: true } } } };
  assert.deepEqual(laruFormsFor(s, undefined), { c1: FORM }); assert.deepEqual(laruFormsFor(s, 'off'), {}); assert.deepEqual(laruFormsFor({ ...s, company_public_id: null }, undefined), {});
  // 訳したページ：その言葉の訳を渡してあるフォームだけ（まだなら、訳した HP の欄）
  const t = { ...s, settings_json: { laruForms: { c1: { ...m, tr: { en: 'x', fr: 'y', ko: 1 } } } } }; assert.deepEqual(['en', 'zh', 'fr', 'ko'].map((l) => laruFormsFor(t, undefined, l)), [{ c1: FORM }, {}, {}, {}]); assert.deepEqual(laruFormsFor(s, undefined, 'en'), {});
  assert.deepEqual([laruFormsOn(CID, undefined), laruFormsOn(CID, ''), laruFormsOn(CID, 'off'), laruFormsOn(null, undefined)], [true, true, false, false]);
  assert.deepEqual(linkedInbox(s.settings_json), { url: 'https://larubot.tokyo/crm/webforms/inbox' }); assert.equal(linkedInbox({ laruForms: { c1: { ...m, active: false } } }), null); assert.equal(linkedInbox(null), null);
});

test('印は、サーバーだけが書く。保存で書き替えられない・中身の版に入らない（開いている編集の画面を断らない）', () => {
  const MARK = { laruForms: { c1: { id: FORM, cid: CID, active: true } } };
  assert.deepEqual(keepServerOwnedSettings(MARK, { name: 'x', laruForms: { c1: { id: 'evil-form', cid: 'other', active: true } } }), { name: 'x', ...MARK });
  assert.equal('laruForms' in keepServerOwnedSettings({}, { laruForms: MARK.laruForms }), false);
  assert.equal(siteContentVersion({ name: 'a', settings_json: { x: 1 } }), siteContentVersion({ name: 'a', settings_json: { x: 1, ...MARK } }));
  assert.ok(siteFormRef(SITE, `b-${SITE}-${'x'.repeat(300)}`).length <= 80); assert.match(REF, /^[A-Za-z0-9._:-]{1,80}$/); assert.notEqual(REF, siteFormRef(SITE, 'c2'));
});

/* ── larubot とのやりとり ── */
test('渡すもの：HP がいま送っているものと同じ中身（自動のお返事・届け先・送ったあとの文）。題は、LARUbot の一覧で分かるように、見出しとサイトの名前', () => {
  const q = { data: { heading: '採用のご応募', buttonColor: '#2563eb', thankYouMessage: 'ありがとうございました。' } as Row, fields: formFields({}, ''), siteName: '見本の店', url: 'https://mihon.example', notify: 'mise@example.com', hide: true, active: false };
  const d = formDefinition(q) as Row;
  assert.deepEqual([d.title, d.active, d.button, d.hide_credit], ['採用のご応募（見本の店）', false, '送信する', true]);
  assert.deepEqual(d.notify, { on: true, emails: ['mise@example.com'] }); assert.deepEqual(d.after, { type: 'message', message: 'ありがとうございました。' }); assert.deepEqual(d.theme, { accent: '#2563eb' }); assert.deepEqual(d.site, { name: '見本の店', url: 'https://mihon.example' });
  assert.match(String((d.reply as Row).subject), /^【受付完了】お問い合わせを承りました — 見本の店$/); assert.match(String((d.reply as Row).body), /^\{name\} 様\n/);
  assert.deepEqual((formDefinition({ ...q, data: { redirectUrl: 'https://mihon.example/thanks' } }) as Row).after, { type: 'redirect', url: 'https://mihon.example/thanks' });
  const odd = formDefinition({ ...q, data: { redirectUrl: '/thanks', buttonColor: 'var(--lhp-d-accent)' }, notify: null }) as Row;   // サイトの中のページへは送れないので、文を出す。色は #rrggbb だけ
  assert.equal((odd.after as Row).type, 'message'); assert.equal('theme' in odd, false); assert.deepEqual(odd.notify, { on: true, emails: [] });
  assert.ok([...formTitle('あ'.repeat(300), { heading: 'い'.repeat(300) })].length <= 100);
});

test('選んでいないサイトでは、larubot を呼ばない・印も書かない', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact()])] }), b = bot();
  assert.equal((await syncSiteForms(db, CID, SITE, 'site_published', b.deps)).kind, 'none'); await syncSiteFormsAfterSave(db, CID, SITE, doc(contact()), b.deps); assert.deepEqual(await syncAllForms(db, b.deps), {});
  assert.equal(b.calls.length, 0); assert.deepEqual(settings(db), { notifyEmail: 'mise@example.com' });
}));

test('つなぐを選んで保存した：フォームを作る（受け付けは、公開してから）。公開したら始まる。2 回目からは、替わった分だけ', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact()], { blocks_json: doc(contact(LINK)) })] }), b = bot();
  await syncSiteFormsAfterSave(db, CID, SITE, doc(contact(LINK)), b.deps);
  assert.deepEqual([b.calls.length, b.calls[0].ref, b.puts()[0].active], [1, REF, false]);
  assert.deepEqual(Object.keys(b.puts()[0]).sort(), ['active', 'after', 'button', 'description', 'fields', 'notify', 'reply', 'site', 'template', 'theme', 'title']);
  assert.deepEqual([marks(db).c1.id, marks(db).c1.active, marks(db).c1.link, marks(db).c1.sent.url], [FORM, false, 'a1', 'https://laruvisona.jp/hp/mihon']); assert.equal(settings(db).notifyEmail, 'mise@example.com');
  assert.deepEqual(laruFormsFor(db.tables.sites[0] as never, undefined), {}, '公開するまでは、HP の欄のまま');
  publish(db, contact(LINK)); assert.equal((await syncSiteForms(db, CID, SITE, 'site_published', b.deps)).sent, 1); assert.deepEqual(b.puts()[1], { active: true }); assert.deepEqual(laruFormsFor(db.tables.sites[0] as never, undefined), { c1: FORM });
  const n = b.calls.length; assert.equal((await syncSiteForms(db, CID, SITE, 'nightly', b.deps)).kind, 'same'); assert.equal(b.calls.length, n, '替わったものが無ければ、larubot を呼ばない');
  // ボタンの文字・サイトの名前・名前を消すかを替えて、公開し直した。項目・自動のお返事は送らない
  db.tables.sites[0].name = '見本の店 本店'; publish(db, contact({ ...LINK, buttonText: '予約の相談', hideCredit: true })); await syncSiteForms(db, CID, SITE, 'site_published', b.deps);
  assert.deepEqual(b.puts()[2], { title: 'お問い合わせ（見本の店 本店）', button: '予約の相談', site: { name: '見本の店 本店', url: 'https://laruvisona.jp/hp/mihon' }, hide_credit: true });
  assert.ok(b.pages.length >= 3 && b.pages.every((p) => p === '/hp/mihon'));
}));

test('保存しただけの直しでは、公開中の欄を動かさない（ボタンの文字・名前を消すか・節を消した）。公開し直したら合わせる', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact(LINK)])] }), b = bot(); await syncSiteForms(db, CID, SITE, 'site_published', b.deps); const n = b.calls.length;
  db.tables.sites[0].blocks_json = doc(contact({ ...LINK, buttonText: '別の文字', hideCredit: true })); await syncSiteForms(db, CID, SITE, 'site_saved', b.deps); assert.equal(b.calls.length, n);
  db.tables.sites[0].blocks_json = doc(); assert.equal((await syncSiteForms(db, CID, SITE, 'site_saved', b.deps)).kind, 'same'); assert.equal(b.calls.length, n);
  publish(db); assert.equal((await syncSiteForms(db, CID, SITE, 'site_published', b.deps)).dropped, 1); assert.equal(b.calls.at(-1)!.op, 'delete'); assert.equal('laruForms' in settings(db), false, '節を消して公開し直した：フォームも片付ける');
  // 中身を読めないだけのときは、消さない
  const odd = memDb({ sites: [siteRow([contact(LINK)])] }), o = bot(); await syncSiteForms(odd, CID, SITE, 'x', o.deps); Object.assign(odd.tables.sites[0], { blocks_json: null, published_html: null }); await syncSiteForms(odd, CID, SITE, 'x', o.deps); assert.equal(o.calls.some((c) => c.op === 'delete'), false);
}));

test('「メールで受け取る」に戻して公開し直した：受け付けを止めて、フォームは残す。直してから、もう一度つないだら、HP の項目を渡し直す', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact(LINK)])] }), b = bot(); await syncSiteForms(db, CID, SITE, 'site_published', b.deps);
  // お店が、LARUbot の画面で項目を直した
  const f = b.forms.get(`${CID}/${REF}`)!; f.fields = [...f.fields!, { key: 'n1', type: 'checkbox', label: '興味のあるもの', options: ['A', 'B'] }, { key: 'n2', type: 'file', label: '図面' }]; f.rev++;
  const st = await formState(db.tables.sites[0] as never, CID, 'c1', b.deps); assert.equal(st.linked, true); assert.deepEqual(st.form!.dropped, ['図面']); assert.equal(st.form!.items!.at(-1)!.label, '興味のあるもの'); assert.equal(st.form!.receipts!.total, 2); assert.match(st.form!.inboxUrl, /inbox$/);
  const mail = contact(unlinkContact({ ...LINK }, st.form!.items)); publish(db, mail);
  assert.equal((await syncSiteForms(db, CID, SITE, 'site_published', b.deps)).stopped, 1); assert.deepEqual(b.puts().at(-1), { active: false }); assert.equal(marks(db).c1.active, false);
  const n = b.calls.length; await syncSiteForms(db, CID, SITE, 'nightly', b.deps); assert.equal(b.calls.length, n);
  // 戻しただけで、直していない → つなぎ直しても、LARUbot の項目（図面も）はそのまま
  publish(db, contact(linkContact(mail.data, 'zz'))); await syncSiteForms(db, CID, SITE, 'site_published', b.deps); assert.deepEqual(b.puts().at(-1), { active: true }); assert.equal(b.forms.get(`${CID}/${REF}`)!.fields!.length, 6);
  // 項目を直してから、つなぎ直した → 渡し直す（版も付ける）
  publish(db, mail); await syncSiteForms(db, CID, SITE, 'x', b.deps); const edited = { ...mail.data, items: [{ label: 'お名前', type: 'name', required: true, choices: '', placeholder: '', url: '', key: 'name' }] };
  publish(db, contact(linkContact(edited, 'b2'))); await syncSiteForms(db, CID, SITE, 'x', b.deps); assert.deepEqual((b.puts().at(-1)!.fields as Row[]).map((x) => x.label), ['お名前']); assert.equal(marks(db).c1.link, 'b2');
}));

test('節ごとに別のフォーム。公開をやめた・契約が終わったら止め、サイトを消したら片付ける', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact(LINK), contact({ ...LINK, heading: '採用のご応募' }, 'c2'), contact({}, 'c3')])] }), b = bot();
  assert.equal((await syncSiteForms(db, CID, SITE, 'site_published', b.deps)).made, 2); assert.deepEqual(b.puts().map((x) => x.title), ['お問い合わせ（見本の店）', '採用のご応募（見本の店）']); assert.deepEqual(Object.keys(marks(db)), ['c1', 'c2']);
  Object.assign(db.tables.sites[0], { published: false, published_html: null }); await stopCompanyForms(db, CID, [{ id: SITE, settings_json: settings(db) }], 'plan', b.deps);
  assert.deepEqual(b.puts().slice(2), [{ active: false }, { active: false }]); assert.ok(Object.values(marks(db)).every((m) => !m.active));
  await dropSiteForms(settings(db), SITE, b.deps); assert.deepEqual(b.calls.slice(-2).map((c) => c.op), ['delete', 'delete']); const n = b.calls.length; await dropSiteForms({}, SITE, b.deps); assert.equal(b.calls.length, n);
}));

test('larubot が答えない・断ったとき：公開は止めず、印も書かない（HP の欄のまま）。1 日 1 回の合わせ直しで作る', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact(LINK)])] }), down = bot({ fail: new LarubotApiError('temporarily_unavailable', 503) });
  const r = await syncSiteForms(db, CID, SITE, 'site_published', down.deps); assert.deepEqual([r.kind, r.code], ['failed', 'temporarily_unavailable']); assert.deepEqual(marks(db), {});
  const b = bot(); assert.deepEqual(await syncAllForms(db, b.deps), { done: 1 }); assert.ok(marks(db).c1.active); assert.deepEqual(await syncAllForms(db, b.deps), { same: 1 });
  assert.equal((await syncSiteForms(memDb({ sites: [siteRow([contact(LINK)])] }), CID, SITE, 'x', { ...b.deps, flag: 'off' })).kind, 'none'); assert.equal((await syncSiteForms(db, 'other', SITE, 'x', b.deps)).kind, 'none', 'ほかの会社のサイトには触らない');
}));

test('作ったあとで印を書けなかった：直した項目には触らず、続きから。larubot の側で消えていたら、全部を渡し直す', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact(LINK)])] }), b = bot(); await syncSiteForms(db, CID, SITE, 'x', b.deps); const f = b.forms.get(`${CID}/${REF}`)!; f.fields = [{ key: 'z', type: 'text', label: '直した' }]; f.rev++;
  settings(db).laruForms = undefined; await syncSiteForms(db, CID, SITE, 'x', b.deps); assert.deepEqual(Object.keys(b.puts().at(-1)!).sort(), ['active', 'button', 'hide_credit', 'site', 'title']); assert.equal(f.fields[0].label, '直した'); assert.equal(marks(db).c1.id, FORM);
  b.forms.clear(); db.tables.sites[0].name = '新しい名前'; await syncSiteForms(db, CID, SITE, 'x', b.deps); assert.ok(Array.isArray(b.puts().at(-1)!.fields)); assert.equal(marks(db).c1.id, 'form-0002-aaaa'); assert.equal(marks(db).c1.active, true);
}));

test('届け先を替えたら、お知らせ先も：LARUbot で足した人は残す。サイトを別の会社へ移したら、直した項目ごと作り直す', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact(LINK)])] }), b = bot(); await syncSiteForms(db, CID, SITE, 'x', b.deps); b.forms.get(`${CID}/${REF}`)!.notify = ['mise@example.com', 'tenchou@example.com'];
  settings(db).notifyEmail = 'new@example.com'; await syncSiteFormsAfterSave(db, CID, SITE, undefined, b.deps); assert.deepEqual(b.puts().at(-1), { notify: { on: true, emails: ['new@example.com', 'tenchou@example.com'] } });
  const edited = [{ key: 'name', type: 'text', label: 'ご担当者', required: true, to: 'name' }, { key: 'x1', type: 'file', label: '図面' }]; b.forms.get(`${CID}/${REF}`)!.fields = edited;
  db.tables.sites[0].company_public_id = 'cl_1'; assert.deepEqual(laruFormsFor(db.tables.sites[0] as never, undefined), {}, '作り直すまで、HP の欄'); b.calls.length = 0;
  await syncSiteForms(db, 'cl_1', SITE, 'site_moved', b.deps); assert.deepEqual(b.calls.map((c) => [c.op, c.cid]), [['get', CID], ['put', 'cl_1'], ['delete', CID]]); assert.deepEqual(b.puts()[0].fields, edited); assert.equal(marks(db).c1.cid, 'cl_1');
}));

/* ── 訳したページ ── */
const TR = { translations: { en: { v: 2, map: { お問い合わせ: 'Contact us', 見本の店: 'Sample Shop', お問い合わせ内容: 'Your message', 相談する: 'Ask us', 希望のメニュー: 'Menu', カット: 'Haircut' } }, fr: { map: { x: 'y' } } } };
test('フォームの訳：部品の決まった言葉は、いつもの訳。お店の文は「多言語翻訳」の訳。長すぎる訳は短くする。どちらにも無い文は、渡さない', () => {
  const fields = [...toLaruFields(contactItems({ items: [...contactItems({}).map(itemRow), { label: '希望のメニュー', type: 'radio', choices: 'カット\nカラー', key: 'menu' }] })), { key: 'z', type: 'text', label: '向こうで足した項目' }];
  const words = { title: 'お問い合わせ（見本の店）', button: '相談する', message: '送信が完了しました。2営業日以内にご連絡いたします。' }, langs = siteLanguages(TR); assert.deepEqual(Object.keys(langs), ['en']);
  const t = formTranslation(fields, words, langs.en!) as { title: string; button: string; message: string; fields: Record<string, Row> };
  assert.deepEqual([t.title, t.button], ['Contact us (Sample Shop)', 'Ask us']); assert.match(t.message, /^Your message has been sent/);
  assert.deepEqual(t.fields.name, { label: 'Name', placeholder: 'Jane Smith' }); assert.deepEqual(t.fields.message, { label: 'Your message', placeholder: 'How can we help you?' }); assert.deepEqual(t.fields.menu, { label: 'Menu', options: { カット: 'Haircut' } }); assert.equal('z' in t.fields, false);
  // AI に訳してもらう文には、部品の決まった言葉を入れない
  assert.deepEqual(formStrings(fields, words), ['お問い合わせ内容', '希望のメニュー', 'カット', 'カラー', '向こうで足した項目', 'お問い合わせ', '見本の店', '相談する']);
  const long = formTranslation([{ key: 'a', type: 'text', label: '長い見出し' }], { title: 'x', button: '相談する', message: '' }, siteWords('en', { 長い見出し: 'L'.repeat(140), 相談する: 'Request a free consultation with our team' }))! as { button: string; fields: Record<string, Row> };
  assert.equal(String(long.fields.a.label).length, 100); assert.equal(long.button, 'Send'); assert.equal(formTranslation([{ key: 'a', label: '訳の無い文' }], { title: '', button: '', message: '' }, siteWords('en', null)), null); assert.deepEqual(siteLanguages(null), {});
});

test('訳したサイト：受け付けているフォームに、訳を渡す。替わったときだけ・項目を直されたら渡し直す・訳を消したら消す。渡せるまでは、訳した HP の欄を出す', () => withEnv(env, async () => {
  const db = memDb({ sites: [siteRow([contact()], { blocks_json: doc(contact(LINK)), settings_json: { notifyEmail: 'mise@example.com', ...TR } })] }), b = bot(), en = () => laruFormsFor(db.tables.sites[0] as never, undefined, 'en'), last = () => b.puts().at(-1)! as { translations: Record<string, Row | null>; fields_rev?: number };
  await syncSiteForms(db, CID, SITE, 'site_saved', b.deps); assert.equal(b.puts().length, 1, '公開するまでは、渡さない'); assert.deepEqual(en(), {});
  publish(db, contact(LINK)); await syncSiteForms(db, CID, SITE, 'site_published', b.deps);
  assert.deepEqual(Object.keys(last()).sort(), ['fields_rev', 'translations']); assert.deepEqual([Object.keys(last().translations), last().fields_rev], [['en'], 1]); assert.equal(last().translations.en!.button, 'Ask us'); assert.deepEqual(en(), { c1: FORM });
  const n = b.puts().length; assert.equal((await syncSiteForms(db, CID, SITE, 'nightly', b.deps)).kind, 'same'); assert.equal(b.puts().length, n);
  // お店が LARUbot の画面で項目を足した：版が替わるので、渡し直す。足した項目は「多言語翻訳」の訳す文に入る
  const f = b.forms.get(`${CID}/${REF}`)!; f.fields = [...f.fields!, { key: 'n1', type: 'text', label: '応募の動機' }]; f.rev++;
  assert.deepEqual((await linkedFormTexts(db.tables.sites[0] as never, CID, b.deps)).filter((x) => x === '応募の動機'), ['応募の動機']);
  await syncSiteForms(db, CID, SITE, 'nightly', b.deps); assert.equal(last().fields_rev, 2); assert.equal('n1' in (last().translations.en!.fields as Row), false);
  (settings(db).translations as typeof TR.translations).en.map = { ...TR.translations.en.map, 応募の動機: 'Why you want to join' } as never; await syncSiteForms(db, CID, SITE, 'translated', b.deps); assert.deepEqual((last().translations.en!.fields as Row).n1, { label: 'Why you want to join' });
  // つなぎ直し・別の言葉・訳を消した
  settings(db).translations = { ko: { map: { 相談する: '상담하기' } } }; await syncSiteForms(db, CID, SITE, 'translated', b.deps); assert.deepEqual([last().translations.en, last().translations.ko!.button], [null, '상담하기']); assert.deepEqual([en(), laruFormsFor(db.tables.sites[0] as never, undefined, 'ko')], [{}, { c1: FORM }]);
  settings(db).translations = null; await syncSiteForms(db, CID, SITE, 'x', b.deps); assert.deepEqual(last().translations, { ko: null }); assert.equal('tr' in marks(db).c1, false); const m = b.calls.length; await syncSiteForms(db, CID, SITE, 'x', b.deps); assert.equal(b.calls.length, m, '訳の無いサイトでは、larubot を呼ばない');
  // larubot が断った：印を付けない＝訳した HP の欄のまま。日本語のページは、そのまま出す
  const odd = memDb({ sites: [siteRow([contact(LINK)], { settings_json: TR })] }), o = bot(); const put = o.deps.larubot!.putForm; o.deps.larubot!.putForm = async (c, r, x) => { if ((x as Row).translations) throw new LarubotApiError('invalid_request', 400); return put(c, r, x); };
  const r = await syncSiteForms(odd, CID, SITE, 'x', o.deps); assert.deepEqual([r.kind, r.made, r.code], ['failed', 1, 'invalid_request']); assert.deepEqual([laruFormsFor(odd.tables.sites[0] as never), laruFormsFor(odd.tables.sites[0] as never, undefined, 'en')], [{ c1: FORM }, {}]);
  assert.deepEqual(await linkedFormTexts(odd.tables.sites[0] as never, CID, { larubot: bot({ fail: new LarubotApiError('server_error', 500) }).deps.larubot }), []); assert.deepEqual(await linkedFormTexts({ id: SITE }, CID, o.deps), []);
}));

test('larubot の口：札は hp.forms.write・道は companies/{cid}/forms/{ref}。答えの URL・届いた数・名前を出しているかも読む', async () => {
  const seen: Array<{ url: string; method: string }> = [], scopes: string[] = [];
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const answer = { cid: CID, created: true, form: { id: FORM, ref: REF, active: true, fields: [], fields_rev: 3, edit_url: 'https://larubot.tokyo/crm/webforms/open/x', inbox_url: 'https://larubot.tokyo/crm/webforms/inbox', credit: { on: true, can_hide: true }, receipts: { total: 3, last_at: '2026-12-27T08:00:00Z' }, title: 'お問い合わせ', button: '送る', after: { type: 'redirect', url: 'https://x.example/' } } };
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => {
    if (url.endsWith('/oauth/token')) { scopes.push(new URLSearchParams(String(init.body)).get('scope') ?? ''); return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); }
    seen.push({ url, method: String(init.method) });
    return init.method === 'DELETE' ? new Response(null, { status: 204 }) : init.method === 'GET' ? Response.json({ error: 'not_found' }, { status: 404 }) : Response.json(answer, { status: 201 });
  }) as unknown as typeof fetch });
  const r = await client.putForm(CID, REF, { active: true });
  assert.deepEqual([r.created, r.form.id, r.form.fieldsRev, r.form.inboxUrl, r.form.credit, r.form.receipts], [true, FORM, 3, 'https://larubot.tokyo/crm/webforms/inbox', true, { total: 3, lastAt: '2026-12-27T08:00:00Z' }]);
  assert.deepEqual(r.form.words, { title: 'お問い合わせ', button: '送る', message: null });
  await client.deleteForm(CID, REF); assert.equal(await client.getForm(CID, REF), null);
  assert.deepEqual(scopes, ['hp.forms.write']); const at = `https://larubot.tokyo/api/hp/v1/companies/${CID}/forms/${encodeURIComponent(REF)}`; assert.deepEqual(seen, [{ method: 'PUT', url: at }, { method: 'DELETE', url: at }, { method: 'GET', url: at }].map(({ method, url }) => ({ url, method })));
  const odd = parseForm({ form: { id: FORM, edit_url: 'javascript:alert(1)', receipts: 'x' } }).form; assert.deepEqual([odd.editUrl, odd.inboxUrl, odd.receipts, odd.credit, odd.notify], ['', '', null, null, null]); assert.throws(() => parseForm({}));
});

/* ── 編集の画面の表・つなぎ込み ── */
test('編集の画面：届け方で、出す項目が替わる。はじめは「メールで受け取る」と、いま出ている 4 つの項目', () => {
  const b = contact() as unknown as Block, shown = (d: Row) => BLOCK_DEFS.contact.fields.filter((f) => fieldShown(f, d)).map((f) => f.key);
  assert.deepEqual(shown({}), ['via', 'heading', 'subtext', 'items', 'buttonText', 'thankYouMessage', 'bgColor', 'buttonColor']); assert.deepEqual(shown(LINK), ['via', 'hideCredit', 'afterMeet', 'heading', 'subtext', 'buttonText', 'bgColor', 'buttonColor']);
  const items = BLOCK_DEFS.contact.fields.find((f) => f.key === 'items')!; assert.equal((fieldValue(b, items) as ItemRow[]).length, 4); assert.equal(fieldValue(b, BLOCK_DEFS.contact.fields[0]), 'mail');
  const sub = (t: string) => items.item!.filter((f) => fieldShown(f, { type: t })).map((f) => f.key);
  assert.deepEqual(sub('select'), ['label', 'type', 'required', 'choices']); assert.deepEqual(sub('text'), ['label', 'type', 'required', 'placeholder']); assert.deepEqual(sub('consent'), ['label', 'type', 'required', 'url']); assert.deepEqual(sub('notice'), ['label', 'type']);
  assert.deepEqual([...contactBlocksOf(doc(contact(), contact({}, 'c2'))).keys()], ['c1', 'c2']); assert.deepEqual([...contactBlocksOf([contact()]).keys()], ['c1']); assert.equal(contactBlocksOf(null).size, 0);
});

test('つなぎ込み：公開・非公開・URL の変更・保存・サイトを消す・会社の間で移す・契約の終わり・翻訳・1 日 1 回で、合わせ直す', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(src('app/api/sites/[id]/publish/route.ts').match(/syncSiteFormsLater\(/g)!.length, 2);
  const site = src('app/api/sites/[id]/route.ts'); for (const x of [/syncSiteFormsLater\([^)]*\), scopeCid\(ctx\.scope\), id, 'slug_changed'\)/, /syncSiteFormsAfterSave\(/, /dropSiteForms\(/]) assert.match(site, x);
  assert.equal(site.match(/withForms\(/g)!.length, 3, '保存の 3 つの道の、どれでも');
  assert.match(src('lib/hp-account/client-companies.ts'), /syncSiteFormsLater\(/); assert.match(src('lib/hp-account/company-sites.ts'), /stopCompanyForms\(/); assert.match(src('app/api/cron/company-sites/route.ts'), /syncAllForms\(/);
  assert.match(src('app/hp/[slug]/page.tsx'), /const formLang = translation \? langParam : null;\n[^\n]*withLaruForm\(served \? served\.html : wholeHtml, laruFormsFor\([^\n]*, undefined, formLang\), formLang\);/);
  const tr = src('app/api/ai/translate/route.ts'); assert.match(tr, /syncSiteFormsLater\([^\n]*siteId, 'translated'\)/); assert.equal(tr.match(/collectTexts\(site, await extraTexts\(/g)!.length, 2, '訳すときも、残りを数えるときも、フォームの文を入れる');
});
