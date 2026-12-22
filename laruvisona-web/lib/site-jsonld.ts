import { jsonForScript } from '@/lib/safe-markup';
import { schemaTypeOf } from '@/lib/industry-schema';
import { parseHours, type DayCode } from '@/lib/opening-hours';

export interface BusinessInfo {
  type?: string;
  name?: string;
  description?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  phone?: string;
  priceRange?: string;
  openingHours?: string[];
  latitude?: string;
  longitude?: string;
  sameAs?: string[];
}

/*
  店舗の構造化データ。**ここが唯一の出どころ。**

  以前は公開HTML（lib/html-export.ts）にも同じものが焼き込まれていて、
  検索側には**食い違う店舗情報が2件**見えていた。向こうは
    ・住所も電話もいつも空（公開時に渡していなかった）
    ・URLが必ず laruvisona.jp/hp/<slug>（独自ドメインでもこちらを名乗る）
  という状態だった。構造化データは見た目に出ず、検索結果に出るまで
  数週間かかるので、誰も気づかない。

  こちらに寄せた。保存されている値をそのつど読むので、住所を直したら
  次の表示から反映される（焼き込みだと公開し直すまで古いまま）。
  業種→型の対応（15業種）も、向こうから持ってきた。
*/
const DAY_NAME: Record<DayCode, string> = { Mo: 'Monday', Tu: 'Tuesday', We: 'Wednesday', Th: 'Thursday', Fr: 'Friday', Sa: 'Saturday', Su: 'Sunday' };
/** 「東京都渋谷区」を、都道府県と市区町村に分ける */
const REGION = /^(東京都|北海道|(?:京都|大阪)府|[^\d\s]{2,3}?県)\s*(.*)$/;
/** 国内の番号を、国番号つきにする（Google の決まり：国番号と市外局番を入れる）。読めない形は、そのまま */
export function intlPhone(text: string): string {
  const t = text.normalize('NFKC').replace(/[()\s]/g, '-').replace(/[‐－ー–—]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return /^0\d[\d-]{7,12}$/.test(t) && t.replace(/\D/g, '').length >= 10 ? `+81-${t.slice(1)}` : text.trim();
}

/*
  Google が営業時間として読むのは openingHoursSpecification（https://developers.google.com/search/docs/appearance/structured-data/local-business）。
  2026-12-23まで、文字の openingHours だけを出していた。曜日と時刻に分けられない書き方が 1 つでもあるときだけ、以前のまま文字で出す。
*/
export function buildJsonLd(siteName: string, baseUrl: string, seo: { description?: string }, bi: BusinessInfo, industry?: string | null): string {
  const url = baseUrl;
  const schemaType = schemaTypeOf(bi.type, industry);
  const name = bi.name || siteName;

  const obj: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': schemaType,
    name,
    url,
  };

  if (bi.description || seo.description) obj.description = bi.description || seo.description;
  if (bi.phone) obj.telephone = intlPhone(bi.phone);
  if (bi.priceRange) obj.priceRange = bi.priceRange;

  if (bi.address || bi.city || bi.postalCode) {
    const area = REGION.exec(bi.city ?? '');
    obj.address = {
      '@type': 'PostalAddress',
      ...(bi.address ? { streetAddress: bi.address } : {}),
      ...(area ? { addressRegion: area[1], ...(area[2] ? { addressLocality: area[2] } : {}) } : bi.city ? { addressLocality: bi.city } : {}),
      ...(bi.postalCode ? { postalCode: bi.postalCode } : {}),
      addressCountry: 'JP',
    };
  }

  if (bi.latitude && bi.longitude) {
    obj.geo = {
      '@type': 'GeoCoordinates',
      latitude: bi.latitude,
      longitude: bi.longitude,
    };
  }

  const lines = (bi.openingHours ?? []).filter((x) => typeof x === 'string' && x.trim());
  if (lines.length) {
    const hours = lines.map(parseHours);
    if (hours.every((h) => h !== null)) obj.openingHoursSpecification = hours.map((h) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: h.days.map((d) => DAY_NAME[d]), opens: h.opens, closes: h.closes }));
    else obj.openingHours = lines;
  }

  if (bi.sameAs?.length) {
    obj.sameAs = bi.sameAs.filter(Boolean);
  }

  return jsonForScript(obj);
}
