/*
  HP：お店のことを書くと、AI が例文の所をまとめて文章にする（lib/draft-fill.ts・/api/ai/draft-fill）。2026-12-23
  6 つの欄に、分かる所だけ書く → AI が、書いた内容だけを使って、場所ごとの文にする → 画面で読んで直す → サイトに入れる。
  作っただけでは、サイトは変わらない。書けなかった所は例文のまま残り、「使わない所を外す」でまとめて外せる
*/
import { randomUUID } from 'node:crypto';
import { hoursFromRows } from '@/lib/opening-hours';
import { splitAddress } from '@/lib/migration-apply';
import { normalizeBusinessFacts } from '@/lib/business-facts';
import { INDUSTRY_CHOICES } from '@/lib/studio-schema';
import { normalizeDesign } from '@/lib/site-design';
import {
  FILL_KEYS, FILL_LABEL, FILL_MAX, applyFill, clearExamples, fillExample, fillPlan, planIsEmpty, readAnswers,
  type FillAnswers, type FillInput, type FillPlan, type FillQa, type FillResult, type FillRow,
} from '@/lib/draft-fill';
import { canWrite, failFrom, type Env, type Module, type OpEnv } from '../registry';
import { AppFail, doPath, fieldError, toScreen, vItems, vText, type Block, type Field, type Screen, type Values } from '../wire';
import { loadSite, sObj, sText, type SiteRow } from './common';
import { CONFLICT, docOf, saveDoc, saved } from './editor';

const TITLE = 'AI で文章をまとめて作る';
const industryLabel = (v: unknown) => INDUSTRY_CHOICES.find((x) => x.value === v)?.label ?? '';
const readonlyFail = () => new AppFail(403, 'この会社では、閲覧だけができます（直すのは管理者とメンバー）。');

/** 前に書いた・もう分かっていることを、欄の初めに入れておく */
function known(site: SiteRow): FillAnswers {
  const f = normalizeBusinessFacts((site.settings_json as Record<string, unknown> | null)?.businessFacts);
  const info = sObj(site.settings_json, 'businessInfo');
  const place = `${sText(info, 'city')}${sText(info, 'address')}`;
  return { ...(f.servicesSummary ? { services: f.servicesSummary } : {}), ...(f.contactPreference ? { flow: f.contactPreference } : {}), ...(place ? { place } : {}) };
}
const answersForm = (site: SiteRow, answers: FillAnswers, again: boolean): Block => ({
  type: 'form', id: 'answers', ...(again ? { title: '書き足して、もう一度作る' } : {}), unsaved: 'まだ文章を作っていません。',
  help: '分かる所だけで大丈夫です。キーボードのマイクを押すと、話して入れられます。書いた内容だけを使い、書いていない料金・資格・実績などは足しません。できるまで 30 秒ほどかかります。',
  fields: FILL_KEYS.map((k) => ({ key: k, label: FILL_LABEL[k], type: 'textarea' as const, value: answers[k] ?? '', max: FILL_MAX[k], placeholder: fillExample(k, site.industry) })),
  submit: { label: again ? 'もう一度作る' : '文章を作ってもらう', method: 'POST', path: doPath('fill.make', { site: site.id }), ai: true },
});

/** 例文が残っていないとき */
const nothingLeft = (site: SiteRow): Screen => ({
  screen: 'hp.fill', title: TITLE, sub: site.name, blocks: [
    { type: 'note', tone: 'ok', text: '例文のままの所はありません。文章は「編集する」から、いつでも直せます。' },
    { type: 'buttons', items: [{ label: '編集する', style: 'primary', open: { native: 'hp.editor', id: site.id } }, { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) }] },
  ],
});

async function fillScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  if (!canWrite(e.ctx)) return { screen: 'hp.fill', title: TITLE, sub: site.name, blocks: [{ type: 'note', tone: 'info', text: '文章を作れるのは、会社の管理者とメンバーです。' }] };
  const plan = fillPlan(docOf(site).pages, site.name);
  if (planIsEmpty(plan)) return nothingLeft(site);
  return { screen: 'hp.fill', title: TITLE, sub: site.name, blocks: [
    { type: 'note', tone: 'info', title: '例文のままの所', text: `${plan.sections.join('・')}\n下の欄にお店のことを書くと、AI がこの場所の文章にします。見て、直してから入れられます。` },
    answersForm(site, known(site), false),
  ] };
}

/* ── できた文を、読んで直す画面 ── */
const long = (max: number) => max >= 400;
const listFields = (type: 'services' | 'price-table' | 'faq'): Field[] => (type === 'faq'
  ? [{ key: 'q', label: '質問', type: 'text', max: 120, required: true }, { key: 'a', label: '答え', type: 'textarea', max: 500 }]
  : [{ key: 'name', label: '名前', type: 'text', max: 80, required: true }, { key: 'description', label: '説明', type: 'textarea', max: 400 }, { key: 'price', label: '料金', type: 'text', max: 80, placeholder: '例：5,500円' }]);

function resultScreen(site: SiteRow, version: string | null, plan: FillPlan, r: FillResult, answers: FillAnswers): Screen {
  const fields: Field[] = [];
  if (plan.hero && r.catches.length) {
    fields.push({ key: 'catch', label: 'いちばん大きく出すことば', type: 'radio', value: r.catches[0], options: [...r.catches.map((c) => ({ value: c, label: c })), { value: '', label: `いまのまま${plan.hero.heading ? `（${plan.hero.heading}）` : ''}` }],
      help: plan.hero.heading ? '選ぶと、店名はその下の文に入ります。' : undefined });
  }
  // 節ごとに、まとめて出す（画面の上から順に）
  const left: string[] = [];
  plan.sections.forEach((name, i) => {
    const inner: Field[] = [];
    let miss = false;
    for (const t of plan.texts.filter((x) => x.section === name)) {
      const v = r.texts[t.id];
      if (!v) { miss = true; continue; }
      inner.push(long(t.max) ? { key: t.id, label: t.label, type: 'textarea', value: v, max: t.max } : { key: t.id, label: t.label, type: 'text', value: v, max: t.max });
    }
    for (const l of plan.lists.filter((x) => x.section === name)) {
      const rows = r.lists[l.id];
      if (!rows?.length) { miss = true; continue; }
      inner.push({ key: l.id, label: l.type === 'faq' ? '質問と答え' : '項目', type: 'repeat', fields: listFields(l.type), value: rows.map((x, k) => ({ id: `r${k}`, ...x })), item_label: l.type === 'faq' ? 'q' : 'name', add_label: l.type === 'faq' ? '質問を足す' : '項目を足す', max: 20 });
    }
    if (plan.hours?.section === name) {
      if (r.hours) {
        inner.push({ key: 'rows', label: '曜日と時間', type: 'repeat', compact: true, value: r.hours.rows.map((x, k) => ({ id: `h${k}`, ...x })), item_label: 'day', add_label: '行を足す', max: 14,
          fields: [{ key: 'day', label: '曜日', type: 'text', max: 20, placeholder: '月〜金' }, { key: 'hours', label: '時間', type: 'text', max: 60, placeholder: '10:00〜19:00' }], help: '休みの日は、時間に「休み」と入れます。' });
        inner.push({ key: 'note', label: '注意書き', type: 'textarea', value: r.hours.note, max: 200 });
      } else miss = true;
    }
    if (inner.length) fields.push({ key: `s${i}`, label: name, type: 'group', fields: inner });
    if (miss) left.push(name);
  });
  if (r.address || r.phone) {
    fields.push({ key: 'contact', label: '住所・電話', type: 'group', fields: [
      ...(r.address ? [{ key: 'address', label: '住所', type: 'text' as const, value: r.address, max: 200, help: '地図と、アクセスの所に入ります。' }] : []),
      ...(r.phone ? [{ key: 'phone', label: '電話番号', type: 'text' as const, input: 'tel' as const, value: r.phone, max: 40, help: '電話をかけるボタンができます。' }] : []),
    ] });
  }
  const blocks: Block[] = [
    { type: 'note', tone: 'info', text: `まだサイトには入れていません。読んで、違う所を直してから、「この内容をサイトに入れる」を押してください。${r.dropped ? `書かれていない内容が混ざった文は、外しました（${r.dropped} か所）。` : ''}` },
    {
      type: 'form', id: 'fill', unsaved: 'まだサイトに入れていません。', fields,
      submit: { label: 'この内容をサイトに入れる', method: 'PUT', path: doPath('fill.apply', { site: site.id, v: version }) },
    },
  ];
  if (left.length || r.missing.length) {
    blocks.push({ type: 'note', tone: 'info', title: 'まだ例文のままの所', text: [left.length ? left.join('・') : '', r.missing.length ? `次のことを書き足すと、文章にできます：${r.missing.join('・')}` : ''].filter(Boolean).join('\n') });
  }
  blocks.push(answersForm(site, answers, true));
  return { screen: 'hp.fill', title: 'できた文章', sub: site.name, blocks };
}

/* ── 画面から届いた値を読む ── */
const clean = (v: string | undefined) => (v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
const groupOf = (values: Values, key: string): Values => { const g = values[key]; return g && typeof g === 'object' && !Array.isArray(g) ? g as Values : {}; };
function inputFrom(plan: FillPlan, values: Values): FillInput {
  const take = (v: Values, key: string, max: number, at: string) => { const t = clean(vText(v, key)); if (t.length > max) throw fieldError(at, `${max} 字までです。`); return t; };
  const texts: Record<string, string> = {}; const lists: Record<string, FillRow[] | FillQa[]> = {};
  let hours: FillInput['hours'] = null;
  plan.sections.forEach((name, i) => {
    const g = groupOf(values, `s${i}`);
    for (const t of plan.texts) if (t.section === name && Object.hasOwn(g, t.id)) texts[t.id] = take(g, t.id, t.max, `s${i}.${t.id}`);
    for (const l of plan.lists) {
      if (l.section !== name || !Object.hasOwn(g, l.id)) continue;
      const rows = (vItems(g, l.id) ?? []).slice(0, 20);
      const at = (k: number, key: string) => `s${i}.${l.id}.${k}.${key}`;
      lists[l.id] = l.type === 'faq'
        ? rows.map((r, k) => ({ q: take(r, 'q', 120, at(k, 'q')), a: take(r, 'a', 500, at(k, 'a')) })).filter((r) => r.q)
        : rows.map((r, k) => ({ name: take(r, 'name', 80, at(k, 'name')), description: take(r, 'description', 400, at(k, 'description')), price: take(r, 'price', 80, at(k, 'price')) })).filter((r) => r.name);
    }
    if (plan.hours?.section === name && Object.hasOwn(g, 'rows')) {
      hours = { rows: (vItems(g, 'rows') ?? []).slice(0, 14).map((r, k) => ({ day: take(r, 'day', 20, `s${i}.rows.${k}.day`), hours: take(r, 'hours', 60, `s${i}.rows.${k}.hours`) })).filter((r) => r.day && r.hours), note: take(g, 'note', 200, `s${i}.note`) };
    }
  });
  const contact = groupOf(values, 'contact');
  return { heading: take(values, 'catch', 60, 'catch'), texts, lists, hours, address: take(contact, 'address', 200, 'contact.address'), phone: take(contact, 'phone', 40, 'contact.phone') };
}

/** 検索に出す店の情報（SEO設定）は、空の所だけを埋める（いまのホームページから取り込むときと同じ） */
export function businessInfoFill(info: Record<string, unknown>, facts: { phone?: string; address?: string; description?: string; hours?: Array<{ day: string; hours: string }> }): Record<string, string | string[]> {
  const fill: Record<string, string | string[]> = {};
  if (!sText(info, 'phone') && facts.phone) fill.phone = facts.phone;
  if (!sText(info, 'address') && !sText(info, 'city') && facts.address) {
    const a = splitAddress(facts.address);
    Object.assign(fill, { address: a.address.slice(0, 160), ...(a.city ? { city: a.city.slice(0, 80) } : {}), ...(a.postalCode && !sText(info, 'postalCode') ? { postalCode: a.postalCode } : {}) });
  }
  if (!sText(info, 'description') && facts.description) fill.description = facts.description.slice(0, 160);
  if (!(Array.isArray(info.openingHours) && info.openingHours.length) && facts.hours?.length) { const h = hoursFromRows(facts.hours); if (h) fill.openingHours = h; }
  return fill;
}

const ops: Module['ops'] = {
  'fill.make': {
    method: 'POST',
    async run(e: OpEnv) {
      if (!canWrite(e.ctx)) throw readonlyFail();
      const read = readAnswers(e.values);
      if (!read.ok) throw fieldError(read.key, `${FILL_MAX[read.key]} 字までです。`);
      if (!Object.keys(read.answers).length) throw fieldError('services', 'お店のことを、1 つ以上の欄に書いてください。');
      const { site, version } = await loadSite(e);
      const pages = docOf(site).pages;
      const plan = fillPlan(pages, site.name);
      if (planIsEmpty(plan)) return { screen: nothingLeft(site) };
      const settings = (site.settings_json ?? {}) as Record<string, unknown>;
      const r = await e.api('POST', '/api/ai/draft-fill', { pages, name: site.name, industry: industryLabel(site.industry), facts: settings.businessFacts ?? {}, info: settings.businessInfo ?? {}, answers: read.answers });
      if (!r.ok) {
        const more = Array.isArray(r.data?.missing) ? r.data.missing.filter((x: unknown): x is string => typeof x === 'string').slice(0, 5) : [];
        if (r.status === 422 && more.length) throw new AppFail(400, `${r.data.error}（あると書けること：${more.join('・')}）`);
        throw failFrom(r, '文章を作れませんでした。書いた内容はそのままです。時間をおいて、もう一度お試しください。');
      }
      return { message: '文章ができました。まだサイトには入れていません。', screen: resultScreen(site, version, plan, r.data.result as FillResult, read.answers) };
    },
  },
  'fill.apply': {
    method: 'PUT',
    async run(e: OpEnv) {
      if (!canWrite(e.ctx)) throw readonlyFail();
      const { site, version } = await loadSite(e);
      if (e.params.v && version && e.params.v !== version) throw new AppFail(409, CONFLICT, { code: 'version_conflict' });
      const doc = docOf(site);
      const plan = fillPlan(doc.pages, site.name);
      const input = inputFrom(plan, e.values);
      const settings = (site.settings_json ?? {}) as Record<string, unknown>;
      const colors = settings.design ? normalizeDesign(settings.design) : null;
      const made = applyFill(doc.pages, plan, input, { name: site.name, newId: () => `b-${randomUUID()}`, look: colors ? { surface: String(colors.surface), ink: String(colors.ink) } : undefined });
      if (!made.changed.length) throw new AppFail(400, '入れる内容がありません。');
      const info = sObj(site.settings_json, 'businessInfo');
      const fill = businessInfoFill(info, { phone: input.phone, address: input.address, hours: input.hours?.rows });
      await saveDoc(e, site, version, { ...doc, pages: made.pages }, Object.keys(fill).length ? { businessInfo: { ...info, ...fill } } : undefined);
      return { message: saved(site, `サイトに入れました（${made.changed.slice(0, 4).join('・')}${made.changed.length > 4 ? ' ほか' : ''}）`), back: true };
    },
  },
  'fill.clear': {
    method: 'POST',
    async run(e: OpEnv) {
      if (!canWrite(e.ctx)) throw readonlyFail();
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const r = clearExamples(doc.pages);
      if (!r.removed.length && !r.touched.length) return { message: '例文のままの所はありませんでした。' };
      if (r.pages.every((p) => !(p.blocks ?? []).length)) throw new AppFail(400, 'すべての節が例文のままなので、外せません。先に、文章を書いてください。');
      await saveDoc(e, site, version, { ...doc, pages: r.pages });
      return { message: saved(site, `例文の所を外しました（${[...r.removed, ...r.touched].slice(0, 5).join('・')}）`) };
    },
  },
};

export const fillModule: Module = { screens: { 'hp.fill': fillScreen }, ops };
