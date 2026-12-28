/*
  アフィリエイト：広告の会社（ASP）の一覧。2026-12-28
  リンクがどの会社のものかを、住所（ホスト）で見分ける。計測の画像も、同じ会社の住所のものだけを出す（貼られた HTML を、そのまま公開ページに出さない）。

  押す所の文字を変えてよいかは、会社ごとに違う（2026-12-28 に確かめた）
  ・A8.net：広告リンクの文字は変えられない（属性を足すのはよい）。商品リンク（a8ejpredirect が付いたもの）は、好きな文字にできる
    https://a8pr.jp/2019/09/02/… ・https://www.a8.net/campus/affiliate-beginner/program-kind.html
  ・アクセストレード・バリューコマース：もらった文字のまま（商品のページを自分で決めるリンクは別）
  ・楽天：HTML の形でもらったものは、文字も絵もそのまま使う（外側に足すのはよい）。URL だけのものは、文字を自分で決める
  ・もしも・afb・Amazon・JANet：文字を変えてよい
    https://design-sample.motchinblog.com/asp-kiyaku/
*/
export type AspId = 'rakuten' | 'a8' | 'moshimo' | 'amazon' | 'afb' | 'valuecommerce' | 'accesstrade' | 'janet' | 'linkshare' | 'felmat' | 'rentracks' | 'laru' | 'other';

export type Asp = {
  id: AspId; name: string;
  /** 押したときに開く住所 */
  link: RegExp;
  /** 計測の画像・広告の絵の住所 */
  image: RegExp;
  /** 行き先のお店のページが入っている、URL の値の名前（リンク切れの確かめに使う。広告のリンクそのものは開かない） */
  dest: string[];
  /** もらった文字のまま使う決まりか */
  keepText: (u: URL, html: boolean) => boolean;
  /** 登録する所の一覧に出すとき */
  join?: { url: string; sub: string; more?: boolean };
  /** 売れた数と報酬を見る所 */
  report?: string;
};
const never = () => false;
const has = (u: URL, key: string) => !!u.searchParams.get(key);

export const ASPS: Asp[] = [
  { id: 'rakuten', name: '楽天アフィリエイト', link: /^(?:hb\.afl\.rakuten\.co\.jp|(?:a\.)?r10\.to)$/, image: /^(?:hbb\.afl\.rakuten\.co\.jp|static\.affiliate\.rakuten\.co\.jp)$/, dest: ['pc', 'm'],
    keepText: (_u, html) => html, join: { url: 'https://affiliate.rakuten.co.jp/', sub: '楽天の ID があれば、審査なしで始められる' }, report: 'https://affiliate.rakuten.co.jp/' },
  { id: 'a8', name: 'A8.net', link: /^r?px\.a8\.net$/, image: /^www\d{0,3}\.a8\.net$/, dest: ['a8ejpredirect'],
    keepText: (u) => !has(u, 'a8ejpredirect'), join: { url: 'https://www.a8.net/', sub: '登録の審査なし。商品ごとに申し込む' }, report: 'https://www.a8.net/' },
  { id: 'moshimo', name: 'もしもアフィリエイト', link: /^af\.moshimo\.com$/, image: /^(?:i|image)\.moshimo\.com$/, dest: ['url'],
    keepText: never, join: { url: 'https://af.moshimo.com/', sub: '報酬の振込の手数料が 0 円' }, report: 'https://af.moshimo.com/' },
  { id: 'amazon', name: 'Amazon アソシエイト', link: /^(?:(?:www\.)?amazon\.co\.jp|amzn\.to)$/, image: /^$/, dest: [],
    keepText: never, join: { url: 'https://affiliate.amazon.co.jp/', sub: '180 日のうちに 3 つ売れると続けられる' }, report: 'https://affiliate.amazon.co.jp/' },
  { id: 'afb', name: 'afb', link: /^(?:t\.afi-b\.com|track\.affiliate-b\.com)$/, image: /^(?:t\.afi-b\.com|track\.affiliate-b\.com|www\.afi-b\.com|www\.affiliate-b\.com)$/, dest: ['url'],
    keepText: never, join: { url: 'https://www.afi-b.com/', sub: '登録の審査がある', more: true }, report: 'https://www.afi-b.com/' },
  { id: 'valuecommerce', name: 'バリューコマース', link: /^(?:ck\.jp\.ap|dalc|ck\.jp)\.valuecommerce\.com$/, image: /^(?:ad\.jp\.ap|ad\.jp|dalc)\.valuecommerce\.com$/, dest: ['vc_url'],
    keepText: (u) => !has(u, 'vc_url'), join: { url: 'https://www.valuecommerce.ne.jp/', sub: '登録の審査がある。Yahoo! ショッピングの商品も扱える', more: true }, report: 'https://www.valuecommerce.ne.jp/' },
  { id: 'accesstrade', name: 'アクセストレード', link: /^h\.accesstrade\.net$/, image: /^h\.accesstrade\.net$/, dest: ['url'],
    keepText: (u) => !has(u, 'url'), join: { url: 'https://www.accesstrade.ne.jp/', sub: '登録の審査がある', more: true }, report: 'https://www.accesstrade.ne.jp/' },
  { id: 'janet', name: 'JANet', link: /^click\.j-a-net\.jp$/, image: /^(?:text|image|banner)\.j-a-net\.jp$/, dest: ['url'], keepText: never },
  { id: 'linkshare', name: '楽天アドバタイジング', link: /^click\.linksynergy\.com$/, image: /^ad\.linksynergy\.com$/, dest: ['murl', 'RD_PARM1'], keepText: (u) => !has(u, 'murl') && !has(u, 'RD_PARM1') },
  { id: 'felmat', name: 'felmat', link: /^t\.felmat\.net$/, image: /^t\.felmat\.net$/, dest: [], keepText: (_u, html) => html },
  { id: 'rentracks', name: 'レントラックス', link: /^www\.rentracks\.(?:jp|co\.jp)$/, image: /^www\.rentracks\.(?:jp|co\.jp)$/, dest: [], keepText: (_u, html) => html },
  { id: 'laru', name: 'LARU の紹介', link: /^(?:www\.)?laruhp\.com$/, image: /^$/, dest: [], keepText: never },
];
const OTHER: Asp = { id: 'other', name: 'そのほかの広告', link: /^$/, image: /^$/, dest: [], keepText: (_u, html) => html };

export const aspById = (id: unknown): Asp => ASPS.find((a) => a.id === id) ?? OTHER;
export const isAspId = (v: unknown): v is AspId => typeof v === 'string' && (v === 'other' || ASPS.some((a) => a.id === v));

/** https の URL だけを読む。// で始まるもの（広告のコードに多い）は https にそろえる */
export function httpsUrl(raw: unknown, max = 4000): URL | null {
  const s = typeof raw === 'string' ? raw.trim().replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://') : '';
  if (!s || s.length > max || /[\s"'<>\\]/.test(s)) return null;
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname) ? u : null; } catch { return null; }
}
/** その URL は、どの広告の会社のリンクか。広告のリンクでなければ null（LARU の紹介は /r/ だけ） */
export function aspOfUrl(raw: string | URL): Asp | null {
  const u = raw instanceof URL ? raw : httpsUrl(raw);
  if (!u) return null;
  const a = ASPS.find((x) => x.link.test(u.hostname.toLowerCase()));
  if (!a) return null;
  if (a.id === 'laru') return /^\/r\/[A-Za-z0-9_-]{3,40}\/?$/.test(u.pathname) ? a : null;
  if (a.id === 'amazon') return u.hostname === 'amzn.to' || has(u, 'tag') ? a : null;
  if (a.id === 'accesstrade') return u.pathname.startsWith('/sp/cc') ? a : null;
  if (a.id === 'afb') return /^\/visit\.php/.test(u.pathname) ? a : null;
  return a;
}
/** 記事や節の中の、ふつうのリンクが広告のものか（「PR」を出す・rel を付けるために見る） */
export const isAdUrl = (raw: unknown): boolean => typeof raw === 'string' && !!aspOfUrl(raw.replace(/&amp;/g, '&'));

/** 行き先のお店のページ（分かるときだけ）。広告の会社の住所が重なっていれば（A8 の楽天など）、奥まで読む */
export function destOf(u: URL, depth = 0): string {
  const a = ASPS.find((x) => x.link.test(u.hostname.toLowerCase()));
  if (!a) return depth ? u.toString() : '';
  if (a.id === 'amazon') {
    const asin = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN)\/([A-Z0-9]{10})(?:[/?]|$)/.exec(`${u.pathname}/`)?.[1];
    return asin ? `https://www.amazon.co.jp/dp/${asin}` : '';
  }
  if (depth > 2) return '';
  for (const key of a.dest) {
    const v = u.searchParams.get(key);
    const next = v ? httpsUrl(v) ?? httpsUrl(safeDecode(v)) : null;
    if (next) return destOf(next, depth + 1);
  }
  return '';
}
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** 押す所の文字（自分で決めてよいときの、はじめの言葉） */
export function goLabel(asp: AspId, dest = ''): string {
  const host = httpsUrl(dest)?.hostname ?? '';
  if (asp === 'amazon' || /(^|\.)amazon\.co\.jp$/.test(host)) return 'Amazon で見る';
  if (asp === 'rakuten' || /(^|\.)rakuten\.co\.jp$/.test(host)) return '楽天で見る';
  if (/(^|\.)yahoo\.co\.jp$/.test(host)) return 'Yahoo! で見る';
  if (asp === 'laru') return 'LARU を見てみる';
  return 'お店で見る';
}
