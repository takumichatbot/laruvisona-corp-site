/*
  HP の画面の記述：スマホの下に出すボタン（電話・LINE・地図・お問い合わせ・予約 から 3 つまで）。2026-12-28
  Web の制作スタジオの「サイト全体」にあるものと同じ（lib/quick-bar.ts・components/studio/QuickBarPanel.tsx）。
  電話番号と住所は、店の情報（settings_json.businessInfo。「検索・SEO」の画面と同じもの）に入れる
*/
import type { Page } from '@/types/laruHP';
import { BAR_KINDS, BAR_LABEL, BAR_MAX, barFacts, barItems, barLinks, barMissing, firstBar, lineUrl, readBar, type BarKind } from '@/lib/quick-bar';
import { pagesFromBlocksJson } from '@/lib/site-export';
import { canWrite, need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, fieldError, toScreen, vText, type Block, type Screen } from '../wire';
import { loadSite, sObj, type SiteRow } from './common';
import { saved } from './editor';

const pagesOf = (site: SiteRow): Page[] => pagesFromBlocksJson(site.blocks_json as never, (site.seo_json ?? undefined) as never) as unknown as Page[];
const NEED: Record<BarKind, string> = {
  tel: '電話番号を入れると出ます', line: 'LINE の「友だち追加」の URL か ID を入れると出ます', map: '住所を入れると出ます',
  contact: 'サイトに「お問い合わせ」の節を足すと出ます', booking: 'サイトに「予約」の節を足すと出ます',
};
/** 「ページとデザイン」の一覧に出す 1 行 */
export function barRow(site: SiteRow) {
  const on = readBar(site.settings_json).on ? barLinks(site.settings_json, pagesOf(site)) : [];
  return { id: 'bar', title: 'スマホの下に出すボタン', sub: on.length ? `出しています：${on.map((x) => x.label).join('・')}` : '電話・LINE・予約などへ、どこからでもすぐ進めるボタン', open: toScreen('hp.edit.bar', { site: site.id }) };
}

async function barScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const ro = !canWrite(e.ctx), pages = pagesOf(site), bar = readBar(site.settings_json), facts = barFacts(site.settings_json, pages), info = sObj(site.settings_json, 'businessInfo');
  const items = bar.items.length ? bar.items : firstBar(pages, facts.phone).items, missing = bar.on ? barMissing(site.settings_json, pages) : [];
  const blocks: Block[] = [
    { type: 'text', text: 'スマホで見ているお客さまが、どのページの、どこを読んでいても、1 回押すだけで電話や予約へ進めます。フォームを入れている間は、じゃまにならないように隠れます。パソコンでは出ません。' },
    ...(missing.length ? [{ type: 'note' as const, tone: 'warn' as const, title: 'まだ出ていないボタンがあります', text: missing.map((k) => `・${BAR_LABEL[k]}：${NEED[k]}`).join('\n') }] : []),
    { type: 'form', id: 'bar', fields: [
      { key: 'on', label: 'ボタンを出す', type: 'toggle', value: bar.on, readonly: ro },
      { key: 'items', label: `出すボタン（${BAR_MAX} つまで）`, type: 'multi', readonly: ro, value: items, options: BAR_KINDS.map((k) => ({ value: k, label: BAR_LABEL[k] })) },
      { key: 'phone', label: '電話番号', type: 'text', input: 'tel', max: 20, readonly: ro, value: facts.phone, placeholder: '例：03-1234-5678', help: '「電話する」に使います。検索に出す店の情報にも入ります' },
      { key: 'line', label: 'LINE の友だち追加', type: 'text', max: 300, readonly: ro, value: bar.line, placeholder: '例：https://lin.ee/… または @abc1234', help: 'LINE 公式アカウントの「友だち追加」の URL か、@ から始まる ID' },
      { key: 'address', label: '住所', type: 'text', max: 160, readonly: ro, value: typeof info.address === 'string' && info.address ? info.address : facts.place, placeholder: '例：東京都国立市東1-1-1', help: '「地図」に使います。検索に出す店の情報にも入ります' },
    ], ...(ro ? {} : { submit: { label: '保存', method: 'PUT' as const, path: doPath('edit.bar.save', { site: site.id }) } }) },
  ];
  return { screen: 'hp.edit.bar', title: 'スマホの下に出すボタン', sub: site.name, blocks };
}

export const quickBarModule: Module = {
  screens: { 'hp.edit.bar': barScreen },
  ops: {
    'edit.bar.save': {
      method: 'PUT',
      async run(e: OpEnv) {
        const { site } = await loadSite(e);
        const picked = Array.isArray(e.values.items) ? e.values.items.map(String).filter((k): k is BarKind => (BAR_KINDS as readonly string[]).includes(k)) : [];
        const on = e.values.on === true, phone = (vText(e.values, 'phone') ?? '').trim(), line = (vText(e.values, 'line') ?? '').trim(), address = (vText(e.values, 'address') ?? '').trim();
        if (on && !picked.length) throw fieldError('items', 'ボタンを、1 つ以上選んでください。');
        if (picked.length > BAR_MAX) throw fieldError('items', `${BAR_MAX} つまで選べます。`);
        const digits = phone.normalize('NFKC').replace(/\D/g, '');
        if (phone && (digits.length < 9 || digits.length > 15)) throw fieldError('phone', '電話番号を確かめてください。');
        if (on && picked.includes('tel') && !phone) throw fieldError('phone', '「電話する」に使う番号を入れてください。');
        if (line && !lineUrl(line)) throw fieldError('line', 'LINE の「友だち追加」の URL（https://lin.ee/…）か、@ から始まる ID を入れてください。');
        if (on && picked.includes('line') && !line) throw fieldError('line', '友だち追加の URL か ID を入れてください。');
        if (on && picked.includes('map') && !address) throw fieldError('address', '「地図」に使う住所を入れてください。');
        const info = sObj(site.settings_json, 'businessInfo'), next = { ...info, ...(phone ? { phone } : {}), ...(address ? { address } : {}) };
        const patch = { quickBar: { on, items: barItems(picked), line }, ...(JSON.stringify(next) !== JSON.stringify(info) ? { businessInfo: next } : {}) };
        need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: patch }), '保存に失敗しました。時間をおいて、もう一度お試しください。');
        const wait = barMissing({ ...(site.settings_json ?? {}), ...patch }, pagesOf(site)).filter((k) => k === 'booking' || k === 'contact');
        return { message: `${saved(site)}${on && wait.length ? `「${wait.map((k) => BAR_LABEL[k]).join('」「')}」は、サイトにその節を足すと出ます。` : ''}`, screen: await barScreen(e) };
      },
    },
  },
};
