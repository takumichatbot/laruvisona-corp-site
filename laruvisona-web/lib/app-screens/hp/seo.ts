/*
  HP：SEO設定（Web の /laruHP/seo と同じ仕事）。2026-12-17
  お店の情報（業種・名前・紹介文・電話・住所・営業時間・写真・SNS のリンク・価格帯）→ 構造化データ（JSON-LD）として公開ページに入る。
  「検索結果に出す」の切り替えも、ここ（Web と同じ。ここにしか無い設定）。
  読み書きは、今ある API（PATCH /api/sites/[id] の settings_patch）をそのまま使う。保存した内容は、次の公開で反映される。
  営業時間は、曜日と時刻で選ぶ（保存する形は lib/opening-hours.ts）。サイトに書いてある電話番号・住所・営業時間は、1 回押すだけで入れられる（2026-12-23）
*/
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, fieldError, toScreen, vGroup, vItems, vText, type Block, type Screen } from '../wire';
import { loadSite, sBool, sObj, sText, type SiteRow } from './common';
import { docOf } from './editor';
import { widePhoto } from './photo-source';
import { SCHEMA_TYPES, schemaTypeOf } from '@/lib/industry-schema';
import { splitAddress } from '@/lib/migration-apply';
import { DAY_CODES, DAY_JA, formatHours, hoursLine, parseHours } from '@/lib/opening-hours';
import { ownFacts, type OwnFacts } from '@/lib/site-own-facts';

/** 価格帯。選んでいないときは、何も伝えない（前は、選ばなくても「¥¥」を入れていた） */
const PRICE_RANGES = [
  { value: 'none', label: '出さない' }, { value: '¥', label: '¥（手ごろ）' }, { value: '¥¥', label: '¥¥（ふつう）' }, { value: '¥¥¥', label: '¥¥¥（高め）' }, { value: '¥¥¥¥', label: '¥¥¥¥（高級）' },
];
const DAYS = DAY_CODES.map((d) => ({ value: d, label: DAY_JA[d] }));

type Info = {
  type: string; name: string; description: string; address: string; city: string; postalCode: string; phone: string; priceRange: string;
  openingHours: string[]; latitude: string; longitude: string; sameAs: string[]; ogImage: string; icon: string;
};
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : []);
function infoOf(site: SiteRow): Info {
  const b = sObj(site.settings_json, 'businessInfo');
  return {
    type: schemaTypeOf(b.type, site.industry), name: sText(b, 'name'), description: sText(b, 'description'),
    address: sText(b, 'address'), city: sText(b, 'city'), postalCode: sText(b, 'postalCode'), phone: sText(b, 'phone'),
    priceRange: sText(b, 'priceRange'), openingHours: list(b.openingHours), latitude: sText(b, 'latitude'), longitude: sText(b, 'longitude'),
    sameAs: list(b.sameAs), ogImage: sText(b, 'ogImage'), icon: sText(b, 'icon'),
  };
}

/** 郵便番号：数字のキーボード（「-」が無い）・全角・「〒」付きで入れても、123-4567 の形にそろえる。7 けたの数字でないものは、入れたまま */
export function postalText(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const t = v.normalize('NFKC').replace(/^〒\s*/, '').trim();
  const m = /^(\d{3})[-ー−‐–\s]?(\d{4})$/.exec(t);
  return m ? `${m[1]}-${m[2]}` : t;
}

/** サイトの中に書いてある電話番号・住所・営業時間のうち、まだ入っていない所だけ */
function fillOf(info: Info, own: OwnFacts): { add: Partial<Info>; lines: string[] } {
  const add: Partial<Info> = {}; const lines: string[] = [];
  if (!info.phone && own.phone) { add.phone = own.phone.slice(0, 40); lines.push(`電話番号：${own.phone}`); }
  if (!info.address && !info.city && own.place) {
    const a = splitAddress(own.place);
    Object.assign(add, { address: a.address.slice(0, 160), city: a.city.slice(0, 80), ...(a.postalCode && !info.postalCode ? { postalCode: a.postalCode } : {}) });
    lines.push(`住所：${own.place}`);
  }
  if (!info.openingHours.length && own.hours.length) { add.openingHours = own.hours; lines.push(`営業時間：${own.hours.map(hoursLine).join('、')}`); }
  return { add, lines };
}

async function seoScreen(e: Env, o: { saved?: boolean; message?: string } = {}): Promise<Screen> {
  const { site, version } = await loadSite(e);
  const write = canWrite(e.ctx);
  const admin = isAdmin(e.ctx);
  const info = infoOf(site);
  const noIndex = sBool(site.settings_json, 'noIndex');
  const blocks: Block[] = [];
  if (o.message) blocks.push({ type: 'note', tone: 'ok', text: o.message });
  if (o.saved && site.published) {
    blocks.push({ type: 'note', tone: 'warn', text: '保存しました。公開し直すと、Google に伝わります。',
      ...(admin ? { action: { label: '公開し直す', style: 'primary' as const, method: 'POST' as const, path: doPath('seo.republish', { site: site.id, version }) } } : {}) });
  }
  blocks.push({ type: 'text', title: 'Google に、お店の情報を伝えます',
    text: '名前・住所・電話番号・営業時間を入れて公開すると、Google が読み取れる形でページに入ります。検索の結果に、お店の情報が正しく出やすくなります。' });
  const checks = [
    { title: 'お店の名前', done: !!(info.name || site.name) },
    { title: '紹介文', done: info.description.length >= 50, text: info.description.length >= 50 ? undefined : '50 文字以上あると、何のお店かが伝わりやすくなります。' },
    { title: '電話番号', done: !!info.phone },
    { title: '住所', done: !!(info.address || info.city) },
    { title: '営業時間', done: info.openingHours.length > 0 },
  ];
  const filled = checks.filter((c) => c.done).length;
  blocks.push({ type: 'steps', marks: 'check', title: filled === checks.length ? `${filled}項目すべて入っています` : `${checks.length} 項目のうち ${filled} 項目が入っています`, items: checks });
  const own = write ? fillOf(info, ownFacts(docOf(site).pages)) : { lines: [] };
  if (own.lines.length) {
    blocks.push({ type: 'note', tone: 'info', title: 'サイトに書いてある内容を使えます', text: own.lines.join('\n'),
      action: { label: '空いている所に入れる', method: 'POST', path: doPath('seo.fill', { site: site.id }) } });
  }
  const ro = !write;
  // 手で書かれていて、曜日と時刻に分けられない営業時間（Web の以前の画面で入れたもの）
  const odd = info.openingHours.filter((h) => !parseHours(h));
  blocks.push({
    type: 'form', id: 'business', title: 'お店の情報',
    fields: [
      { key: 'type', label: '業種', type: 'select', value: info.type, options: SCHEMA_TYPES, readonly: ro },
      { key: 'name', label: 'お店・会社の名前', type: 'text', value: info.name, max: 120, placeholder: site.name || '例：鈴木カフェ', readonly: ro, help: '空のときは、サイト名を使います。' },
      { key: 'description', label: '紹介文', type: 'textarea', value: info.description, max: 160, readonly: ro, placeholder: '例：国立駅から歩いて 3 分の、予約制のヘアサロンです。',
        help: '80〜120 文字くらいが、検索の結果に収まりやすい長さです。空のときは、サイトの文章から自動で作ります。' },
      { key: 'phone', label: '電話番号', type: 'text', input: 'tel', value: info.phone, max: 40, placeholder: '03-1234-5678', readonly: ro },
      { key: 'place', label: '住所', type: 'group', readonly: ro, fields: [
        { key: 'postalCode', label: '郵便番号', type: 'text', input: 'tel', value: info.postalCode, max: 12, placeholder: '123-4567', readonly: ro },
        { key: 'city', label: '都道府県・市区町村', type: 'text', value: info.city, max: 80, placeholder: '東京都渋谷区', readonly: ro },
        { key: 'address', label: '番地・建物の名前', type: 'text', value: info.address, max: 160, placeholder: '神南1-2-3 ○○ビル 4F', readonly: ro },
      ] },
      { key: 'openingHours', label: '営業時間', type: 'repeat', readonly: ro, item_label: '営業時間', add_label: '営業時間を足す', max: 14,
        help: `曜日ごとに時間が違うときは、分けて足します。昼に閉めるお店は、午前と午後を分けて足します。${odd.length ? `\nいま入っている「${odd.join('」「')}」は、曜日と時刻に分けられませんでした。下で入れ直してください（保存すると、置き換わります）。` : ''}`,
        value: info.openingHours.flatMap((h) => { const p = parseHours(h); return p ? [{ days: p.days, opens: p.opens, closes: p.closes }] : []; }),
        fields: [
          { key: 'days', label: '曜日', type: 'multi', options: DAYS, readonly: ro },
          { key: 'opens', label: '開く時刻', type: 'time', readonly: ro },
          { key: 'closes', label: '閉まる時刻', type: 'time', readonly: ro, help: '夜中の 0 時を過ぎるときは、そのまま「2:00」のように入れます。' },
        ] },
      { key: 'ogImage', label: 'リンクを送ったときに出る写真', type: 'image', file_id: info.ogImage || null, url: /^https:\/\//.test(info.ogImage) ? info.ogImage : null, accept: 'image/*', max_mb: 10, readonly: ro,
        help: 'LINE・X・Facebook などでサイトの URL を送ったときに出ます。空のときは、店名の入った画像を自動で作ります。', ...(ro ? {} : widePhoto(site.industry)) },
      { key: 'icon', label: 'サイトのアイコン', type: 'image', file_id: info.icon || null, url: /^https:\/\//.test(info.icon) ? info.icon : null, accept: 'image/*', max_mb: 10, readonly: ro,
        help: 'ブラウザのタブや、検索の結果に出る小さな絵です。正方形に切って使います。空のときは、店名の最初の文字で自動で作ります。' },
      { key: 'sameAs', label: 'SNS などのリンク', type: 'repeat', readonly: ro, item_label: 'リンク', add_label: 'リンクを足す', max: 8, compact: true,
        help: 'Instagram・X・Facebook・食べログなどの、お店のページです。同じお店だと、Google が見分けるのに使います。',
        value: info.sameAs.map((u) => ({ url: u })),
        fields: [{ key: 'url', label: 'URL', type: 'text', input: 'url', max: 300, placeholder: 'https://www.instagram.com/yourshop', readonly: ro }] },
      { key: 'priceRange', label: '価格帯', type: 'radio', value: PRICE_RANGES.some((p) => p.value === info.priceRange) ? info.priceRange : 'none', options: PRICE_RANGES, readonly: ro, fine: true },
      { key: 'geo', label: '地図の位置', type: 'group', readonly: ro, fine: true, fields: [
        { key: 'latitude', label: '緯度', type: 'text', value: info.latitude, max: 20, placeholder: '35.658100', readonly: ro },
        { key: 'longitude', label: '経度', type: 'text', value: info.longitude, max: 20, placeholder: '139.701600', readonly: ro,
          help: '空のままで大丈夫です。Google マップでお店を長押しすると出る、2 つの数字です。' },
      ] },
    ],
    ...(write ? { submit: { label: '保存する', method: 'PATCH' as const, path: doPath('seo.update', { site: site.id }) } } : {}),
  });
  blocks.push({
    type: 'note', tone: noIndex ? 'warn' : 'info', title: '検索結果に出す',
    text: [noIndex ? 'いま、このサイトは検索結果に出ない設定です。公開していても、GoogleやYahoo!から見つけてもらえません。' : 'Google・Yahoo!などの検索結果に出します。ふつうはこのままで結構です。',
      noIndex && site.published ? 'このサイトは公開中ですが、検索には出ません。集客のために使うなら「検索に出す」を押してください。' : ''].filter(Boolean).join('\n'),
    ...(write ? { action: { label: noIndex ? '検索に出す' : '検索に出さない', style: noIndex ? 'primary' as const : 'secondary' as const, method: 'POST' as const,
      path: doPath('seo.indexable', { site: site.id, to: noIndex ? 'on' : 'off' }),
      ...(noIndex ? {} : { confirm: { title: '検索に出さない設定にしますか？', text: 'Google・Yahoo!などの検索結果から、見つけてもらえなくなります。', ok: '検索に出さない' } }) } } : {}),
  });
  blocks.push({ type: 'buttons', items: [{ label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) }] });
  return { screen: 'hp.seo', title: 'SEO設定', sub: site.name, blocks };
}
/** businessInfo は、ひとまとまりで置き換わる（今ある値に、変えた項目を重ねたものを送る。画面に無い項目も消さない） */
const saveInfo = async (e: OpEnv, site: SiteRow, info: Partial<Info>): Promise<void> => {
  need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: { businessInfo: { ...sObj(site.settings_json, 'businessInfo'), ...info } } }), '保存に失敗しました');
};

const NUM = /^-?\d{1,3}(\.\d{1,10})?$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ops: Module['ops'] = {
  'seo.update': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const { site } = await loadSite(e);
      const info = infoOf(site);
      const v = e.values;
      const text = (key: keyof Info, value: string | undefined, max: number, field: string = key) => {
        if (value === undefined) return;
        const t = value.trim();
        if (t.length > max) throw fieldError(field, `${max} 字までです。`);
        (info[key] as string) = t;
      };
      const type = vText(v, 'type');
      if (type !== undefined) { if (!SCHEMA_TYPES.some((t) => t.value === type)) throw fieldError('type', '業種を選んでください。'); info.type = type; }
      text('name', vText(v, 'name'), 120);
      const description = vText(v, 'description');
      text('description', description, 160);
      for (const key of ['ogImage', 'icon'] as const) {
        if (!(key in v)) continue;
        const img = v[key];
        if (img === null || img === '') info[key] = '';
        else if (typeof img === 'string' && /^https?:\/\//.test(img) && img.length <= 2048) info[key] = img;
        else throw fieldError(key, '画像を確かめてください。');
      }
      text('phone', vText(v, 'phone'), 40);
      const price = vText(v, 'priceRange');
      if (price !== undefined) { if (!PRICE_RANGES.some((p) => p.value === price)) throw fieldError('priceRange', '価格帯を選んでください。'); info.priceRange = price === 'none' ? '' : price; }
      const place = vGroup(v, 'place');
      if (place) {
        text('postalCode', postalText(vText(place, 'postalCode')), 12, 'place.postalCode');
        text('city', vText(place, 'city'), 80, 'place.city');
        text('address', vText(place, 'address'), 160, 'place.address');
      }
      const geo = vGroup(v, 'geo');
      if (geo) for (const k of ['latitude', 'longitude'] as const) {
        const n = vText(geo, k)?.normalize('NFKC').trim();
        if (n === undefined) continue;
        if (n && !NUM.test(n)) throw fieldError(`geo.${k}`, '数字で入れてください（例：35.6581）。');
        info[k] = n;
      }
      const hours = vItems(v, 'openingHours');
      if (hours) {
        const out: string[] = [];
        hours.forEach((h, i) => {
          const at = (key: string) => `openingHours.${i}.${key}`;
          const days = DAY_CODES.filter((d) => Array.isArray(h.days) && h.days.includes(d));
          const opens = vText(h, 'opens') ?? '', closes = vText(h, 'closes') ?? '';
          if (!days.length && !opens && !closes) return;   // 足しただけで、何も入れていない行
          if (!days.length) throw fieldError(at('days'), '曜日を選んでください。');
          if (!TIME.test(opens)) throw fieldError(at('opens'), '開く時刻を入れてください。');
          if (!TIME.test(closes)) throw fieldError(at('closes'), '閉まる時刻を入れてください。');
          if (opens === closes) throw fieldError(at('closes'), '開く時刻と違う時刻を入れてください（24 時間なら 0:00〜23:59）。');
          out.push(formatHours({ days, opens, closes }));
        });
        info.openingHours = out;
      }
      const links = vItems(v, 'sameAs');
      if (links) {
        const out: string[] = [];
        links.forEach((l, i) => {
          const s = (vText(l, 'url') ?? '').trim();
          if (!s) return;
          if (!/^https?:\/\/[^\s]+$/i.test(s) || s.length > 300) throw fieldError(`sameAs.${i}.url`, 'https:// から始まる URL を入れてください。');
          out.push(s);
        });
        info.sameAs = out;
      }
      await saveInfo(e, site, info);
      return { message: '保存しました。', screen: await seoScreen(e, { saved: true }) };
    },
  },
  'seo.fill': {
    method: 'POST',
    async run(e: OpEnv) {
      const { site } = await loadSite(e);
      const { add, lines } = fillOf(infoOf(site), ownFacts(docOf(site).pages));
      if (!lines.length) return { message: '入れられる情報は、もうありません。', screen: await seoScreen(e) };
      await saveInfo(e, site, add);
      return { message: 'サイトに書いてある内容を入れました。', screen: await seoScreen(e, { saved: true }) };
    },
  },
  'seo.indexable': {
    method: 'POST',
    async run(e: OpEnv) {
      const { site } = await loadSite(e);
      const on = e.params.to === 'on';
      if (e.params.to !== 'on' && e.params.to !== 'off') throw fieldError('to', '設定を確かめてください。');
      need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: { noIndex: !on } }), '保存に失敗しました');
      return { message: on ? '検索に出す設定にしました。公開すると反映されます。' : '検索に出さない設定にしました。', screen: await seoScreen(e, { saved: true }) };
    },
  },
  'seo.republish': {
    method: 'POST',
    async run(e: OpEnv) {
      const { site, version } = await loadSite(e);
      need(await e.api('POST', `/api/sites/${site.id}/publish`, version ? { expected_version: version } : {}), 'サイトを公開できませんでした');
      return { message: '公開し直しました。', screen: await seoScreen(e, { message: '公開し直しました。検索の結果に出るまで、数日かかることがあります。' }) };
    },
  },
};

export const seoModule: Module = { screens: { 'hp.seo': (e) => seoScreen(e) }, ops };
