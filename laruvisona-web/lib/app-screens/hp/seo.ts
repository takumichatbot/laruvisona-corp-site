/*
  HP：SEO設定（Web の /laruHP/seo と同じ仕事）。2026-12-17
  ビジネス基本情報（業種・店舗名・説明文・OGP 画像・電話・価格帯）・住所・営業時間・SNS のリンク → 構造化データ（JSON-LD）として公開ページに入る。
  「検索結果に出す」の切り替えも、ここ（Web と同じ。ここにしか無い設定）。
  読み書きは、今ある API（PATCH /api/sites/[id] の settings_patch）をそのまま使う。言葉は Web の画面と同じ。保存した内容は、次の公開で反映される。
*/
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, fieldError, toScreen, vGroup, vItems, vText, type Block, type Screen } from '../wire';
import { loadSite, sBool, sObj, sText, type SiteRow } from './common';
import { widePhoto } from './photo-source';

export const SCHEMA_TYPES = [
  { value: 'LocalBusiness', label: '一般（ローカルビジネス）' },
  { value: 'Restaurant', label: '飲食店・カフェ' },
  { value: 'HealthAndBeautyBusiness', label: '美容室・エステ・サロン' },
  { value: 'MedicalBusiness', label: 'クリニック・医院' },
  { value: 'Dentist', label: '歯科・デンタルクリニック' },
  { value: 'LegalService', label: '士業・法律・会計' },
  { value: 'RealEstateAgent', label: '不動産' },
  { value: 'EducationalOrganization', label: 'スクール・教育' },
  { value: 'FitnessCenter', label: 'フィットネス・ジム' },
  { value: 'HairSalon', label: '美容室（ヘアサロン）' },
  { value: 'SpaOrBeautyBusiness', label: 'スパ・マッサージ' },
  { value: 'AutoRepair', label: '車・整備・修理' },
  { value: 'Hotel', label: 'ホテル・旅館' },
  { value: 'LodgingBusiness', label: '宿泊施設' },
  { value: 'PetStore', label: 'ペットサロン・ショップ' },
  { value: 'Store', label: '小売店・ショップ' },
  { value: 'ClothingStore', label: 'アパレル・衣料品' },
  { value: 'HomeAndConstructionBusiness', label: '建設・工務店・リフォーム' },
  { value: 'WeddingVenue', label: 'ウェディング' },
  { value: 'PhotographyBusiness', label: 'フォトスタジオ' },
];
const PRICE_RANGES = ['¥', '¥¥', '¥¥¥', '¥¥¥¥'];
const HOURS = /^(Mo|Tu|We|Th|Fr|Sa|Su)(-(Mo|Tu|We|Th|Fr|Sa|Su))?(,(Mo|Tu|We|Th|Fr|Sa|Su)(-(Mo|Tu|We|Th|Fr|Sa|Su))?)* ([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-4]):[0-5]\d$/;

type Info = {
  type: string; name: string; description: string; address: string; city: string; postalCode: string; phone: string; priceRange: string;
  openingHours: string[]; latitude: string; longitude: string; sameAs: string[]; ogImage: string;
};
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : []);
function infoOf(site: SiteRow): Info {
  const b = sObj(site.settings_json, 'businessInfo');
  return {
    type: sText(b, 'type') || 'LocalBusiness', name: sText(b, 'name'), description: sText(b, 'description'),
    address: sText(b, 'address'), city: sText(b, 'city'), postalCode: sText(b, 'postalCode'), phone: sText(b, 'phone'),
    priceRange: sText(b, 'priceRange') || '¥¥', openingHours: list(b.openingHours), latitude: sText(b, 'latitude'), longitude: sText(b, 'longitude'),
    sameAs: list(b.sameAs), ogImage: sText(b, 'ogImage'),
  };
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
    blocks.push({ type: 'note', tone: 'warn', text: 'SEO設定を変更しました。Googleへの反映には再公開が必要です。',
      ...(admin ? { action: { label: '再公開する', style: 'primary' as const, method: 'POST' as const, path: doPath('seo.republish', { site: site.id, version }) } } : {}) });
  }
  blocks.push({ type: 'text', title: 'JSON-LD 構造化データとは',
    text: 'Googleが認識する「ビジネス情報」をコードとして埋め込む技術です。店名・住所・電話番号・営業時間などを設定することで、Google検索の「ナレッジパネル」「マップ」「リッチリザルト」に情報が表示されやすくなります。' });
  const checks = [
    { title: '店舗名', done: !!(info.name || site.name) },
    { title: '説明文', done: info.description.length >= 50, text: info.description.length >= 50 ? undefined : '50 文字以上あると、検索結果に出やすくなります。' },
    { title: '電話番号', done: !!info.phone },
    { title: '住所', done: !!(info.address || info.city) },
    { title: '営業時間', done: info.openingHours.length > 0 },
  ];
  const filled = checks.filter((c) => c.done).length;
  blocks.push({ type: 'steps', marks: 'check', title: filled === checks.length ? `${filled}項目すべて設定済み` : `${filled} / ${checks.length} 項目設定済み`, items: checks });
  const ro = !write;
  blocks.push({
    type: 'form', id: 'business', title: 'ビジネス基本情報',
    fields: [
      { key: 'type', label: '業種・Schema.org タイプ', type: 'select', value: SCHEMA_TYPES.some((t) => t.value === info.type) ? info.type : 'LocalBusiness', options: SCHEMA_TYPES, readonly: ro },
      { key: 'name', label: '店舗・事業所名', type: 'text', value: info.name, max: 120, placeholder: site.name || '例：鈴木カフェ', readonly: ro, help: '空のときは、サイト名を使います。' },
      { key: 'description', label: '説明文（検索結果に表示）', type: 'textarea', value: info.description, required: true, max: 160, readonly: ro, placeholder: '地域密着の○○サービスを提供しています...',
        help: '80 文字から 160 文字まで。150〜160 文字が、検索結果にいちばんよく収まります。' },
      { key: 'ogImage', label: 'OGP画像（SNSシェア時のサムネイル）', type: 'image', file_id: info.ogImage || null, url: /^https:\/\//.test(info.ogImage) ? info.ogImage : null, accept: 'image/*', max_mb: 10, readonly: ro, ...(ro ? {} : widePhoto(site.industry)) },
      { key: 'phone', label: '電話番号', type: 'text', input: 'tel', value: info.phone, max: 40, placeholder: '03-1234-5678', readonly: ro },
      { key: 'priceRange', label: '価格帯', type: 'radio', value: PRICE_RANGES.includes(info.priceRange) ? info.priceRange : '¥¥', options: PRICE_RANGES.map((p) => ({ value: p, label: p })), readonly: ro },
      { key: 'place', label: '住所・所在地', type: 'group', readonly: ro, fields: [
        { key: 'postalCode', label: '郵便番号', type: 'text', value: info.postalCode, max: 12, placeholder: '123-4567', readonly: ro },
        { key: 'city', label: '市区町村', type: 'text', value: info.city, max: 80, placeholder: '東京都渋谷区', readonly: ro },
        { key: 'address', label: '番地・建物名', type: 'text', value: info.address, max: 160, placeholder: '神南1-2-3 ○○ビル 4F', readonly: ro },
        { key: 'latitude', label: '緯度（任意）', type: 'text', value: info.latitude, max: 20, placeholder: '35.6581', readonly: ro },
        { key: 'longitude', label: '経度（任意）', type: 'text', value: info.longitude, max: 20, placeholder: '139.7016', readonly: ro,
          help: '緯度・経度は Google マップで店舗を長押し→「この場所について」からコピーできます' },
      ] },
      { key: 'openingHours', label: '営業時間', type: 'repeat', readonly: ro, item_label: '営業時間', add_label: '営業時間を足す', max: 14, compact: true,
        help: 'Schema.org 形式: Mo/Tu/We/Th/Fr/Sa/Su  HH:MM-HH:MM（例：Mo-Fr 09:00-18:00＝月〜金 9時〜18時）',
        value: info.openingHours.map((h) => ({ hours: h })),
        fields: [{ key: 'hours', label: '曜日と時間', type: 'text', max: 60, placeholder: 'Mo-Fr 09:00-18:00', readonly: ro }] },
      { key: 'sameAs', label: 'SNS・外部リンク（sameAs）', type: 'repeat', readonly: ro, item_label: 'リンク', add_label: 'リンクを足す', max: 8, compact: true,
        help: 'Googleがビジネスを同定するために使います。Instagram、X、Facebook、食べログなどのURLを入力してください。',
        value: info.sameAs.map((u) => ({ url: u })),
        fields: [{ key: 'url', label: 'URL', type: 'text', input: 'url', max: 300, placeholder: 'https://www.instagram.com/yourshop', readonly: ro }] },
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

const NUM = /^-?\d{1,3}(\.\d{1,10})?$/;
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
      if (description !== undefined) {
        if (!description.trim()) throw fieldError('description', '説明文を入れてください。');
        text('description', description, 160);
      }
      if ('ogImage' in v) {
        const img = v.ogImage;
        if (img === null || img === '') info.ogImage = '';
        else if (typeof img === 'string' && /^https?:\/\//.test(img) && img.length <= 2048) info.ogImage = img;
        else throw fieldError('ogImage', '画像を確かめてください。');
      }
      text('phone', vText(v, 'phone'), 40);
      const price = vText(v, 'priceRange');
      if (price !== undefined) { if (!PRICE_RANGES.includes(price)) throw fieldError('priceRange', '価格帯を選んでください。'); info.priceRange = price; }
      const place = vGroup(v, 'place');
      if (place) {
        text('postalCode', vText(place, 'postalCode'), 12, 'place.postalCode');
        text('city', vText(place, 'city'), 80, 'place.city');
        text('address', vText(place, 'address'), 160, 'place.address');
        for (const k of ['latitude', 'longitude'] as const) {
          const n = vText(place, k);
          if (n === undefined) continue;
          if (n.trim() && !NUM.test(n.trim())) throw fieldError(`place.${k}`, '数字で入れてください（例：35.6581）。');
          info[k] = n.trim();
        }
      }
      const hours = vItems(v, 'openingHours');
      if (hours) {
        const out: string[] = [];
        hours.forEach((h, i) => {
          const s = (vText(h, 'hours') ?? '').trim().replace(/\s+/g, ' ');
          if (!s) return;
          if (!HOURS.test(s)) throw fieldError(`openingHours.${i}.hours`, 'Mo-Fr 09:00-18:00 の形で入れてください。');
          out.push(s);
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
      // businessInfo は、ひとまとまりで置き換わる（今ある値に、送られた項目を重ねたものを送る。画面に無い項目も消さない）
      const businessInfo = { ...sObj(site.settings_json, 'businessInfo'), ...info };
      need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: { businessInfo } }), '保存に失敗しました');
      return { message: 'SEO情報を保存しました。次の公開時に反映されます。', screen: await seoScreen(e, { saved: true }) };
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
      return { message: '再公開しました。', screen: await seoScreen(e, { message: '再公開しました。Google への反映には、数日かかることがあります。' }) };
    },
  },
};

export const seoModule: Module = { screens: { 'hp.seo': (e) => seoScreen(e) }, ops };
