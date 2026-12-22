/*
  HP：いまのホームページから取り込む（Web のビルダーの「URL 既存サイトからインポート」と同じ読み取り：/api/ai/scan-url）。2026-12-22
  URL を入れる → AI が、公開されている文から店の情報を読み取る → 画面で確かめて直す → サイトの 1 ページ目に入れる（lib/migration-apply.ts）。
  読み取っただけでは、サイトは変わらない。公開は、いつもどおり「公開」から
*/
import { randomUUID } from 'node:crypto';
import { applyImport, splitAddress, splitHours, type ImportFacts } from '@/lib/migration-apply';
import { hoursFromRows } from '@/lib/opening-hours';
import { siteStartUrl } from '@/lib/migration-fetch';
import { normalizeDesign } from '@/lib/site-design';
import type { Block as SiteBlock } from '@/types/laruHP';
import { canWrite, failFrom, type Env, type Module, type OpEnv } from '../registry';
import { AppFail, count, doPath, fieldError, vItems, vText, type Block, type Screen, type Values } from '../wire';
import { loadSite, sObj, sText } from './common';
import { docOf, saveDoc, saved } from './editor';

const MAX = { catchphrase: 160, description: 500, phone: 40, address: 240, serviceName: 100, serviceText: 300, price: 80, day: 20, hours: 100 } as const;
const MAX_SERVICES = 12;
const MAX_HOURS = 14;
const clean = (v: string | undefined) => (v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();

/** /api/ai/scan-url の断り（英語の名前）を、利用者の言葉にする */
const SCAN_ERROR: Record<string, string> = {
  'URL required': 'ホームページの URL を入れてください（例：https://example.com）。',
  blocked_url: '安全のため、この URL は読み込めません。',
  fetch_failed: 'ホームページを開けませんでした。URL を確かめてください。',
  no_content: '文章を読み取れませんでした（画像や動画だけのページは読めません）。',
  parse_failed: 'うまく読み取れませんでした。もう一度お試しください。',
  ai_failed: 'うまく読み取れませんでした。時間をおいて、もう一度お試しください。',
};

const urlForm = (site: string, url: string): Block => ({
  type: 'form', id: 'url', title: 'いまのホームページ', unsaved: 'まだ読み取っていません。',
  help: '公開されている文章から、店の紹介・電話番号・住所・営業時間・サービスを読み取ります。元のホームページは変わりません。ご自分のホームページだけを入れてください。',
  fields: [{ key: 'url', label: 'ホームページの URL', type: 'text', input: 'url', value: url, required: true, max: 2000, placeholder: 'https://example.com' }],
  submit: { label: '読み取る', method: 'POST', path: doPath('import.read', { site }), ai: true },
});

async function importScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  if (!canWrite(e.ctx)) return { screen: 'hp.import', title: 'ホームページから取り込む', sub: site.name, blocks: [{ type: 'note', tone: 'info', text: '取り込めるのは、会社の管理者とメンバーです。' }] };
  return { screen: 'hp.import', title: 'ホームページから取り込む', sub: site.name, blocks: [
    urlForm(site.id, siteStartUrl(e.params.url) ?? ''),
    { type: 'note', tone: 'info', text: `読み取った内容は、次の画面で確かめて、直してからサイトに入れられます。${(e.ver ?? 1) >= 3 ? '写真は、写真の欄の「ほかの選び方」から取り込めます。' : ''}` },
  ] };
}

const s = (v: unknown, max: number) => (typeof v === 'string' ? clean(v).slice(0, max) : '');

const ops: Module['ops'] = {
  'import.read': {
    method: 'POST',
    async run(e: OpEnv) {
      if (!canWrite(e.ctx)) throw new AppFail(403, 'この会社では、閲覧だけができます（直すのは管理者とメンバー）。');
      const url = clean(vText(e.values, 'url'));
      if (!url) throw fieldError('url', SCAN_ERROR['URL required']);
      const { site } = await loadSite(e);
      const r = await e.api('POST', '/api/ai/scan-url', { url });
      if (!r.ok) {
        const known = typeof r.data?.error === 'string' && Object.hasOwn(SCAN_ERROR, r.data.error) ? SCAN_ERROR[r.data.error] : null;
        if (known) throw fieldError('url', known);
        throw failFrom(r, 'うまく読み取れませんでした。時間をおいて、もう一度お試しください。');
      }
      const x = (r.data?.extracted ?? {}) as Record<string, unknown>;
      const sum = (r.data?.migration?.summary ?? {}) as { pageCount?: number; imageCount?: number };
      const services = (Array.isArray(x.services) ? x.services as Values[] : []).slice(0, MAX_SERVICES)
        .map((v, i) => ({ id: `s${i}`, name: s(v?.name, MAX.serviceName), description: s(v?.description, MAX.serviceText), price: s(v?.price, MAX.price) })).filter((v) => v.name);
      const hours = (Array.isArray(x.hours) ? x.hours : []).slice(0, MAX_HOURS).map((v) => s(v, 120)).filter(Boolean).map((v, i) => ({ id: `h${i}`, ...splitHours(v) }));
      const facts = { catchphrase: s(x.catchphrase, MAX.catchphrase), description: s(x.description, MAX.description), phone: s(x.phone, MAX.phone), address: s(x.address, MAX.address) };
      if (!Object.values(facts).some(Boolean) && !services.length && !hours.length) throw fieldError('url', '入れられる情報が見つかりませんでした。');
      return { message: '読み取りました。まだサイトには入れていません。', screen: { screen: 'hp.import', title: '読み取った内容', sub: site.name, blocks: [
        { type: 'note', tone: 'info', text: `${count(Number(sum.pageCount) || 1)} ページを読みました。まだサイトには入れていません。違う所を直してから、下のボタンを押してください。空にした項目は、いまのサイトのままになります。` },
        {
          type: 'form', id: 'facts', unsaved: 'まだサイトに入れていません。',
          fields: [
            { key: 'catchphrase', label: 'いちばん大きく出すことば', type: 'textarea', value: facts.catchphrase, max: MAX.catchphrase },
            { key: 'description', label: 'お店・会社の紹介', type: 'textarea', value: facts.description, max: MAX.description },
            { key: 'phone', label: '電話番号', type: 'text', input: 'tel', value: facts.phone, max: MAX.phone },
            { key: 'address', label: '住所', type: 'text', value: facts.address, max: MAX.address },
            { key: 'hours', label: '営業時間', type: 'repeat', value: hours, item_label: 'day', add_label: '営業時間を足す', max: MAX_HOURS, compact: true, fields: [
              { key: 'day', label: '曜日', type: 'text', max: MAX.day, placeholder: '月〜金' }, { key: 'hours', label: '時間', type: 'text', max: MAX.hours, placeholder: '10:00〜19:00' }] },
            { key: 'services', label: '商品・サービス', type: 'repeat', value: services, item_label: 'name', add_label: '商品・サービスを足す', max: MAX_SERVICES, fields: [
              { key: 'name', label: '名前', type: 'text', max: MAX.serviceName }, { key: 'description', label: '説明', type: 'textarea', max: MAX.serviceText }, { key: 'price', label: '料金', type: 'text', max: MAX.price }] },
          ],
          submit: { label: 'この内容をサイトに入れる', method: 'PUT', path: doPath('import.apply', { site: site.id }),
            confirm: { title: 'サイトに入れますか？', text: 'サイトの 1 ページ目の、同じ所の文章が置き換わります。公開中のサイトは、公開し直すまで変わりません。', ok: '入れる' } },
        },
      ] } };
    },
  },
  'import.apply': {
    method: 'PUT',
    async run(e: OpEnv) {
      if (!canWrite(e.ctx)) throw new AppFail(403, 'この会社では、閲覧だけができます（直すのは管理者とメンバー）。');
      const text = (v: Values, key: string, max: number, at: string = key) => {
        const t = clean(vText(v, key));
        if (t.length > max) throw fieldError(at, `${max} 字までです。`);
        return t;
      };
      const facts: ImportFacts = {
        catchphrase: text(e.values, 'catchphrase', MAX.catchphrase), description: text(e.values, 'description', MAX.description),
        phone: text(e.values, 'phone', MAX.phone), address: text(e.values, 'address', MAX.address),
        hours: (vItems(e.values, 'hours') ?? []).slice(0, MAX_HOURS).map((h, i) => ({ day: text(h, 'day', MAX.day, `hours.${i}.day`), hours: text(h, 'hours', MAX.hours, `hours.${i}.hours`) })).filter((h) => h.hours),
        services: (vItems(e.values, 'services') ?? []).slice(0, MAX_SERVICES).map((v, i) => ({ name: text(v, 'name', MAX.serviceName, `services.${i}.name`), description: text(v, 'description', MAX.serviceText, `services.${i}.description`), price: text(v, 'price', MAX.price, `services.${i}.price`) })).filter((v) => v.name),
      };
      if (!facts.catchphrase && !facts.description && !facts.phone && !facts.address && !facts.hours.length && !facts.services.length) throw new AppFail(400, '入れる内容がありません。');
      const { site, version } = await loadSite(e);
      const doc = docOf(site);
      const page = doc.pages[0];
      if (!page) throw new AppFail(404, 'ページが見つかりませんでした。');
      const design = (site.settings_json as Record<string, unknown> | null)?.design;
      const colors = design ? normalizeDesign(design) : null;
      const look = colors ? { surface: String(colors.surface), ink: String(colors.ink) } : undefined;
      const made = applyImport((Array.isArray(page.blocks) ? page.blocks : []) as SiteBlock[], facts, () => `b-${randomUUID()}`, look);
      if (made.blocks.length > 60) throw new AppFail(400, '1 ページの節は 60 個までです。');
      doc.pages[0] = { ...page, blocks: made.blocks };
      // 検索に出す店の情報（SEO設定）は、空の所だけを埋める
      const info = sObj(site.settings_json, 'businessInfo');
      const fill: Record<string, string | string[]> = {};
      if (!sText(info, 'phone') && facts.phone) fill.phone = facts.phone;
      if (!sText(info, 'address') && !sText(info, 'city') && facts.address) {
        const a = splitAddress(facts.address);
        Object.assign(fill, { address: a.address.slice(0, 160), ...(a.city ? { city: a.city.slice(0, 80) } : {}), ...(a.postalCode && !sText(info, 'postalCode') ? { postalCode: a.postalCode } : {}) });
      }
      if (!sText(info, 'description') && facts.description) fill.description = facts.description.slice(0, 160);
      if (!(Array.isArray(info.openingHours) && info.openingHours.length)) { const h = hoursFromRows(facts.hours); if (h) fill.openingHours = h; }
      await saveDoc(e, site, version, doc, Object.keys(fill).length ? { businessInfo: { ...info, ...fill } } : undefined);
      return { message: saved(site, `サイトに入れました（${made.changed.join('・')}）`), back: true };
    },
  },
};

export const importModule: Module = { screens: { 'hp.import': importScreen }, ops };
