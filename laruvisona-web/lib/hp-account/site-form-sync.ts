/*
  サイトの問い合わせの欄につなぐ LARUbot の Web フォームを、作る・合わせる・止める（LARU アカウントの形だけ）。2026-12-27
  larubot の「Web の返事 13」の口（GET・PUT・DELETE /api/hp/v1/companies/{cid}/forms/{ref}）。形と、公開ページへの出し方は lib/site-form.ts

  ・節ごとに 1 つ（会社案内の問い合わせと、採用の応募を、別のフォームにできる）
  ・つなぐを選んで保存したあと（LARUbot の画面をすぐ開けるように）・公開したあと・名前や URL や届け先が変わったあと・1 日 1 回：答えを返したあとで合わせる。
    larubot が答えなくても、公開・保存は止めない（そのあいだは HP の欄が出る。次の合わせ直しで替わる）
  ・受け付けるのは、つないだ欄を公開しているあいだだけ（active）。公開をやめた・「メールで受け取る」にして公開し直した・契約が終わったら、止める
  ・渡すのは、つないだときに全部。あとは、HP の側で替わった分（題・ボタンの文字・サイトの名前と URL・名前を消すか・届け先）だけ。
    項目・自動のお返事は、つなぎ直したときのほかは送らない（LARUbot の画面で直したものを、上書きしない）
  ・「送ってもらったあとに、打ち合わせの日時を選んでもらう」（節の afterMeet）：お礼の文は LARUbot のものを残して、日程調整のリンクだけを足す・外す
  ・訳したページ（英語など）にも出せるように、このサイトの「多言語翻訳」の訳を渡す（translations。lib/site-form-words.ts）
  ・節を消した・サイトを消した：DELETE（届いた分は LARUbot に残る）。別の会社へ移した：直した項目ごと、移した先で作り直して、前の会社の分を消す
*/
import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { creditOff, formVia, fromLaruFields, itemRow, contactItems, meetAfter, sameItems, type ItemRow } from '@/lib/contact-items';
import { LarubotApiError, hpServerClientFromEnv, type HpServerClient, type RemoteForm } from '@/lib/laru-auth/hp-server-client';
import { canonicalBase } from '@/lib/public-site-url';
import { FORM_KEY, afterSend, contactBlocksOf, formButton, formDefinition, formFields, formMarksOf, formTitle, laruFormsOn, linkedForms, type FormMark, type LinkedForm } from '@/lib/site-form';
import { formStrings, formTranslation, siteLanguages, type FormWords } from '@/lib/site-form-words';
import { siteNotifyEmail } from '@/lib/site-notify';
import type { WordLang } from '@/lib/site-words-run';
import { patchSettings, type TargetSite } from './article-target';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Obj = Record<string, unknown>;
type Larubot = Pick<HpServerClient, 'putForm' | 'getForm' | 'deleteForm'>;
export type FormDeps = { larubot?: Larubot | null; now?: () => Date; revalidate?: (path: string) => void; flag?: string };
/** none：つないでいる節が無い（つなげない会社）・same：替わったものが無い・done：larubot に送った・failed：larubot が答えない（断った）節がある */
export type FormSync = { kind: 'none' | 'same' | 'done' | 'failed'; made: number; sent: number; stopped: number; dropped: number; code?: string };
type Row = TargetSite & { name: string; user_id: string | null; company_public_id: string | null; blocks_json: unknown; published_html: string | null };

const COLUMNS = 'id, name, slug, custom_domain, published, settings_json, created_at, updated_at, user_id, company_public_id, blocks_json, published_html';
const NOTHING: FormSync = { kind: 'none', made: 0, sent: 0, stopped: 0, dropped: 0 };
const plain = (e: unknown) => (e instanceof LarubotApiError ? `${e.status} ${e.code}` : e instanceof Error ? e.message : String(e)).slice(0, 160);
const codeOf = (e: unknown) => (e instanceof LarubotApiError ? e.code : 'network');
const clientOf = (d: FormDeps): Larubot | null => (d.larubot === undefined ? hpServerClientFromEnv() : d.larubot);
/** larubot へ渡す、このフォームの名前（こちらで決める番号・80 字まで）。1 つの節に 1 つ */
export const siteFormRef = (siteId: string, blockId: string): string => `site:${siteId}:${createHash('sha256').update(blockId).digest('hex').slice(0, 12)}`;
const sign = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
/** フォームに出る、題・ボタン・送ったあとの文。larubot が返さないときは、最後に渡したもの（送ったあとの文は、向こうで直してあるかもしれないので、空のまま） */
const wordsOf = (f: RemoteForm, mark: FormMark): FormWords => ({ title: f.words.title ?? mark.sent.title, button: f.words.button ?? mark.sent.button, message: f.words.message ?? '' });

/** お知らせ先：LARUbot の画面で足した人は残して、HP の前の届け先だけを、新しいものに入れ替える。いまのお知らせ先が読めないときは、新しい届け先だけ（届かないままにしない） */
async function newAddresses(larubot: Larubot, cid: string, ref: string, before: string, now: string): Promise<string[]> {
  const cur = (await larubot.getForm(cid, ref).catch(() => null))?.notify ?? null;
  if (!cur?.length) return [now];
  const next = before && cur.includes(before) ? cur.map((x) => (x === before ? now : x)) : cur.includes(now) ? cur : [...cur.slice(0, 4), now];
  return [...new Set(next)];
}

/** このサイトの、つないでいる節のフォームを、いまのサイトの様子に合わせる。何度呼んでもよい */
export async function syncSiteForms(db: Db, cid: string | null | undefined, siteId: string, event: string, d: FormDeps = {}): Promise<FormSync> {
  if (!laruFormsOn(cid, d.flag)) return NOTHING;
  const larubot = clientOf(d);
  if (!larubot) return NOTHING;
  const read = await db.from('sites').select(COLUMNS).eq('id', siteId).eq('company_public_id', cid).maybeSingle();
  if (read.error || !read.data) return NOTHING;
  const site = read.data as Row, company = cid as string, at = (d.now?.() ?? new Date()).toISOString();
  const marks = formMarksOf(site.settings_json), draft = contactBlocksOf(site.blocks_json);
  // 公開しているもの（保存しただけで、まだ公開していない直しでは、出ている欄を動かさない）
  const page = site.published ? linkedForms(site.published_html) : new Map<string, LinkedForm>();
  const ids = new Set([...page.keys(), ...[...draft].filter(([, data]) => formVia(data) === 'larubot').map(([id]) => id), ...Object.keys(marks)]);
  if (!ids.size) return NOTHING;

  const url = canonicalBase(site), notify = (await siteNotifyEmail(db, site).catch(() => null)) ?? '';
  const next = { ...marks }, did: FormSync = { ...NOTHING, kind: 'same' }, moved: Array<{ cid: string; ref: string }> = [];

  const one = async (id: string): Promise<void> => {
    const data = draft.get(id), on = page.get(id), linked = !!data && formVia(data) === 'larubot';
    const mark = marks[id] as FormMark | undefined, mine = mark?.cid === company ? mark : null, ref = siteFormRef(site.id, id);
    if (!on && !linked) {
      if (!mark) return;
      if (!data) {
        // 節を消した（公開しているページにも、もう無い）。中身を読めないだけのときは、消さない
        if (!site.blocks_json) return;
        await larubot.deleteForm(mark.cid, ref);
        delete next[id]; did.dropped++;
        return;
      }
      // 「メールで受け取る」にして、公開し直した：受け付けを止める（フォームは残す。もう一度つないだときに、続きから使える）
      if (!mark.active) return;
      await larubot.putForm(mark.cid, ref, { active: false });
      next[id] = { ...mark, active: false, at }; did.stopped++;
      return;
    }
    const body = data ?? {}, active = !!on, link = typeof body.viaAt === 'string' ? body.viaAt.slice(0, 40) : '';
    const now = { title: data ? formTitle(site.name, body) : mark?.sent.title || formTitle(site.name, body), button: on?.button ?? formButton(body), name: site.name, url, notify, hide: on ? on.hide : creditOff(body) };
    /** 作る（larubot の側で消えていたときも）。いまの欄と同じ形を、全部渡す。rev：いま向こうにある項目の版（項目を送り直すとき） */
    const make = async (rev?: string | number | null): Promise<void> => {
      // 別の会社から移ってきたサイト：前の会社のフォームで直した項目を、そのまま持ってくる
      const old = mark && !mine ? await larubot.getForm(mark.cid, ref).catch(() => null) : null;
      const fields = old?.fields?.length ? old.fields : formFields(body, url);
      const all = { ...formDefinition({ data: body, fields, siteName: site.name, url, notify, hide: now.hide, active }), title: now.title, button: now.button };
      let r: Awaited<ReturnType<Larubot['putForm']>>;
      try { r = await larubot.putForm(company, ref, { ...all, ...(rev !== undefined && rev !== null ? { fields_rev: rev } : {}) }); }
      catch (e) {
        // もうあって、項目が直してある（作ったあとで印を書けなかった、など）：直したものはそのままにして、ほかだけを合わせる
        if (!(e instanceof LarubotApiError && e.code === 'fields_changed')) throw e;
        r = await larubot.putForm(company, ref, { title: now.title, button: now.button, site: { name: now.name, url }, hide_credit: now.hide, active });
      }
      next[id] = { id: r.form.id, cid: company, active, edit: r.form.editUrl, inbox: r.form.inboxUrl, sent: now, link, at };
      did.made++;
      if (old && mark) moved.push({ cid: mark.cid, ref });
    };
    if (!mine) return make();
    const changed: Obj = {
      ...(mine.sent.title !== now.title ? { title: now.title } : {}),
      ...(mine.sent.button !== now.button ? { button: now.button } : {}),
      ...(mine.sent.name !== now.name || mine.sent.url !== now.url ? { site: { name: now.name, url: now.url } } : {}),
      ...(mine.sent.hide !== now.hide ? { hide_credit: now.hide } : {}),
      ...(mine.active !== active ? { active } : {}),
      ...(now.notify && mine.sent.notify !== now.notify ? { notify: { on: true, emails: await newAddresses(larubot, company, ref, mine.sent.notify, now.notify) } } : {}),
    };
    // 「メールで受け取る」に戻して項目を直してから、もう一度つないだ：HP の項目を渡し直す
    const again = linked && !!link && link !== mine.link;
    if (again) {
      const cur = await larubot.getForm(company, ref);
      Object.assign(changed, { fields: formFields(body, url), ...(cur?.fieldsRev !== null && cur?.fieldsRev !== undefined ? { fields_rev: cur.fieldsRev } : {}) });
    }
    if (!Object.keys(changed).length) return;
    const r = await larubot.putForm(company, ref, changed);
    // larubot の側で消えていた（替わった分だけで、新しく出来てしまった）：全部を渡し直す
    if (r.created || r.form.id !== mine.id) return make(r.form.fieldsRev);
    next[id] = { ...mine, active, edit: r.form.editUrl || mine.edit, inbox: r.form.inboxUrl || mine.inbox, sent: { ...now, ...(mine.sent.meet ? { meet: mine.sent.meet } : {}) }, ...(again ? { link } : {}), at };
    did.sent++;
  };

  /** 続けて選んでもらう打ち合わせを、足す・外す。リンクが larubot に無いとき（消した・別の会社のもの）は、フォームはそのまま使えるので、合わせ直しの失敗にはしない（編集の画面で知らせる） */
  const meet = async (id: string): Promise<void> => {
    const mark = next[id] as FormMark | undefined, data = draft.get(id), on = page.get(id);
    if (!mark || mark.cid !== company || (!on && formVia(data) !== 'larubot')) return;
    const want = on ? on.meet : meetAfter(data), { meet: had = '', ...sent } = mark.sent;
    if (want === had) return;
    const ref = siteFormRef(site.id, id), cur = await larubot.getForm(company, ref);
    if (!cur) return;
    // LARUbot の画面で、別のページへ移る形に替えてあるときは、外すだけなら何も送らない
    if (want || cur.after.type !== 'redirect') {
      const own = afterSend(data ?? {}), message = cur.words.message || (own.type === 'message' ? own.message : afterSend({}).message);
      try { await larubot.putForm(company, ref, { after: !want && own.type === 'redirect' ? own : { type: 'message', message, schedule: want || null } }); }
      catch (e) {
        if (!(e instanceof LarubotApiError && [400, 404, 409, 422].includes(e.status))) throw e;
        console.warn('[site-form] 続けて選んでもらう打ち合わせを入れられません', site.id, event, plain(e));
        return;
      }
    }
    next[id] = { ...mark, sent: { ...sent, ...(want ? { meet: want } : {}) }, at }; did.sent++;
  };

  /** 訳を渡す（受け付けているフォームだけ）。言葉が増えた・訳や項目が替わった・訳を消したときだけ送る */
  const langs = siteLanguages(site.settings_json);
  const speak = async (id: string): Promise<void> => {
    const { tr: had = {}, ...mark } = next[id] ?? {} as FormMark;
    const all = [...new Set([...Object.keys(langs), ...Object.keys(had)])] as WordLang[];
    if (!mark.active || mark.cid !== company || !all.length) return;
    const ref = siteFormRef(site.id, id), cur = await larubot.getForm(company, ref);
    if (!cur) return;
    // しるしには、項目の版も入れる：向こうで項目を直すと、直した所の訳が外れるので、版が替わったら渡し直す
    const want = new Map(all.map((l) => [l, langs[l] ? formTranslation(cur.fields, wordsOf(cur, mark), langs[l]) : null]));
    const signs = (rev: unknown) => Object.fromEntries([...want].flatMap(([l, t]) => (t ? [[l, sign([t, rev])]] : [])));
    const now = signs(cur.fieldsRev), send = Object.fromEntries([...want].filter(([l]) => now[l] !== had[l]));
    if (!Object.keys(send).length) return;
    // fields_rev：読んでから渡すまでに項目が直されていたら、断ってもらう（ちがう項目の訳を出さない。次の合わせ直しで渡す）
    const r = await larubot.putForm(company, ref, { translations: send, ...(cur.fieldsRev !== null ? { fields_rev: cur.fieldsRev } : {}) });
    const tr = signs(r.form.fieldsRev ?? cur.fieldsRev);
    next[id] = { ...mark, ...(Object.keys(tr).length ? { tr } : {}), at }; did.sent++;
  };

  for (const id of ids) {
    try { await one(id); await meet(id); await speak(id); } catch (e) { did.code = codeOf(e); console.error('[site-form] フォームを合わせられません', site.id, event, plain(e)); }
  }
  if (did.made + did.sent + did.stopped + did.dropped) {
    const kept = await patchSettings(db, site, { [FORM_KEY]: Object.keys(next).length ? next : null });
    if (kept) {
      try { if (site.slug) (d.revalidate ?? ((p: string) => revalidatePath(p, 'layout')))(`/hp/${site.slug}`); } catch { /* 作り置きは、次の公開・時間切れで替わる */ }
      for (const m of moved) await larubot.deleteForm(m.cid, m.ref).catch((e: unknown) => console.error('[site-form] 前の会社のフォームを片付けられません', site.id, plain(e)));
      did.kind = 'done';
      console.info('[site-form] フォームを合わせました', site.id, event, JSON.stringify({ made: did.made, sent: did.sent, stopped: did.stopped, dropped: did.dropped }));
    } else { did.code = 'mark'; console.error('[site-form] フォームの印を書けません', site.id, event); }
  }
  return did.code ? { ...did, kind: 'failed' } : did;
}

/** 答えを返したあとで合わせる（公開・保存を待たせない）。要求の外から呼ばれたときは、その場で動かす */
export async function syncSiteFormsLater(db: Db, cid: string | null | undefined, siteId: string, event: string, d: FormDeps = {}): Promise<void> {
  if (!laruFormsOn(cid, d.flag)) return;
  const run = async () => { try { await syncSiteForms(db, cid, siteId, event, d); } catch (e) { console.error('[site-form] 合わせられません', siteId, event, plain(e)); } };
  try { after(run); } catch { await run(); }
}
/** 保存したあと：つないでいる節があるサイトだけ、合わせる。blocks：保存した中身（中身を保存していなければ undefined） */
export async function syncSiteFormsAfterSave(db: Db, cid: string | null | undefined, siteId: string, blocks: unknown, d: FormDeps = {}): Promise<void> {
  if (!laruFormsOn(cid, d.flag)) return;
  const run = async () => {
    try {
      if (![...contactBlocksOf(blocks).values()].some((x) => formVia(x) === 'larubot')) {
        const { data } = await db.from('sites').select('settings_json').eq('id', siteId).eq('company_public_id', cid).maybeSingle();
        if (!Object.keys(formMarksOf(data?.settings_json)).length) return;
      }
      await syncSiteForms(db, cid, siteId, 'site_saved', d);
    } catch (e) { console.error('[site-form] 合わせられません', siteId, 'site_saved', plain(e)); }
  };
  try { after(run); } catch { await run(); }
}

/** サイトを消したあとに、フォームを片付ける。larubot が答えなくても、消すのは止めない（残ったフォームには、どこからも届かない）。旗を外したあとでも片付ける */
export async function dropSiteForms(settings: unknown, siteId: string, d: FormDeps = {}): Promise<void> {
  const marks = Object.entries(formMarksOf(settings)), larubot = marks.length ? clientOf(d) : null;
  if (!larubot) return;
  for (const [block, m] of marks) {
    try { await larubot.deleteForm(m.cid, siteFormRef(siteId, block)); } catch (e) { console.error('[site-form] フォームを片付けられません', siteId, plain(e)); }
  }
}
/** 契約が終わって、会社のサイトを非公開にしたあと：受け付けを止める */
export async function stopCompanyForms(db: Db, cid: string, sites: Array<{ id: string; settings_json: unknown }>, event: string, d: FormDeps = {}): Promise<void> {
  for (const s of sites) if (Object.values(formMarksOf(s.settings_json)).some((m) => m.active)) await syncSiteForms(db, cid, s.id, event, d);
}

/** 「多言語翻訳」で一緒に訳す、つないでいるフォームの文（LARUbot の画面で足した項目も）。larubot が答えないときは、空 */
export async function linkedFormTexts(site: { id: string; settings_json?: unknown }, cid: string | null | undefined, d: FormDeps = {}): Promise<string[]> {
  if (!laruFormsOn(cid, d.flag)) return [];
  const marks = Object.entries(formMarksOf(site.settings_json)).filter(([, m]) => m.active && m.cid === cid), larubot = marks.length ? clientOf(d) : null;
  if (!larubot) return [];
  const got = await Promise.all(marks.map(async ([id, m]) => {
    const f = await larubot.getForm(cid as string, siteFormRef(site.id, id)).catch(() => null);
    return f ? formStrings(f.fields, wordsOf(f, m)) : [];
  }));
  return [...new Set(got.flat())];
}

/** 1 日 1 回：フォームの印のあるサイトと、つないだ欄を公開しているサイトを合わせ直す（larubot が答えなかった分を拾う）。読めなければ null */
export async function syncAllForms(db: Db, d: FormDeps = {}): Promise<Record<string, number> | null> {
  const cols = 'id, company_public_id';
  const [marked, live] = await Promise.all([
    db.from('sites').select(cols).not(`settings_json->${FORM_KEY}`, 'is', null).limit(5000),
    db.from('sites').select(cols).eq('published', true).like('published_html', '%data-lhp-laru=%').limit(5000),
  ]);
  if (marked.error || live.error) return null;
  const rows = new Map([...marked.data, ...live.data].map((r: { id: string; company_public_id: string | null }) => [r.id, r]));
  const counts: Record<string, number> = {};
  for (const r of rows.values()) {
    const got = await syncSiteForms(db, r.company_public_id, r.id, 'nightly', d);
    counts[got.kind] = (counts[got.kind] ?? 0) + 1;
  }
  return counts;
}

/* ── 編集の画面（/api/sites/[id]/form） ── */
export type FormState = {
  /** 保存してある中身で、つないでいるか */
  linked: boolean;
  /** larubot に、フォームがあるか。active：受け付けているか（公開しているあいだだけ） */
  form: null | { active: boolean; editUrl: string; inboxUrl: string; receipts: RemoteForm['receipts']; definition: Obj;
    /** LARUbot で直した項目（HP の項目と同じなら null）と、HP の欄には入れられないもの（ファイルを付ける項目）の見出し */
    items: ItemRow[] | null; dropped: string[] };
};
/** この節の、いまのつながり。larubot が答えないときは、例外（LarubotApiError） */
export async function formState(site: { id: string; slug?: string | null; custom_domain?: string | null; settings_json?: unknown; blocks_json?: unknown }, cid: string, blockId: string, d: FormDeps = {}): Promise<FormState> {
  const data = contactBlocksOf(site.blocks_json).get(blockId), linked = !!data && formVia(data) === 'larubot';
  const mark = formMarksOf(site.settings_json)[blockId], larubot = clientOf(d);
  if (!mark || mark.cid !== cid || !larubot || !laruFormsOn(cid, d.flag)) return { linked, form: null };
  const f = await larubot.getForm(cid, siteFormRef(site.id, blockId));
  if (!f) return { linked, form: null };
  const base = canonicalBase(site as Parameters<typeof canonicalBase>[0]), mine = contactItems(data ?? {});
  const back = fromLaruFields(f.fields, mine, base), same = !f.fields || sameItems(back.items, mine.map(itemRow));
  return { linked, form: {
    active: f.active, editUrl: f.editUrl || mark.edit, inboxUrl: f.inboxUrl || mark.inbox, receipts: f.receipts, definition: { fields: f.fields ?? formFields(data ?? {}, base) },
    items: same ? null : back.items, dropped: back.dropped,
  } };
}
