/*
  写真素材（Unsplash）をさがす。Web のビルダー・制作スタジオと、アプリの写真の欄が使う（app/api/images/unsplash）。2026-12-22
  Unsplash の決まり（https://help.unsplash.com/en/articles/2511245 ・ https://help.unsplash.com/en/articles/2511258）：
  ・写真は、答えにある URL のまま使う（こちらの置き場所には写さない。URL の ixid も外さない）
  ・選んで使うときに、その写真の「ダウンロード」の口へ知らせる（stockUsed）
  ・出すときは、撮った人と Unsplash の名前を、それぞれのページへのリンク（utm つき）で出す
  ・鍵は、このサーバーの外へ出さない
  さがす言葉：Unsplash は英語の言葉で登録された写真がほとんど。よく使う日本語は、ここの表で英語にしてからさがす（AI には送らない）
*/
import { MORE_INDUSTRIES } from './industry-more';

const API = 'https://api.unsplash.com';
const UTM = 'utm_source=laru_hp&utm_medium=referral';
export const STOCK_HOME = `https://unsplash.com/?${UTM}`;
export const STOCK_PER_PAGE = 20;

export type StockPhoto = {
  id: string;
  /** サイトに入れる URL（幅 1080） */
  url: string;
  /** 一覧に出す小さな写真（幅 400） */
  thumb: string;
  alt: string;
  credit: string;
  credit_url: string | null;
  /** 選んだときに、そのまま返してもらう値（stockUsed） */
  track: string | null;
};
export type StockResult = { ok: true; photos: StockPhoto[]; more: boolean } | { ok: false; reason: 'off' | 'busy' | 'failed' };

/* ── さがす言葉：日本語 → 英語 ── */
const TABLE = `
店内=shop interior|内装=interior design|外観=building exterior|お店=shop|店舗=store|会社=office|オフィス=office|事務所=office|受付=reception desk|接客=customer service|従業員=employees|スタッフ=staff|笑顔=smile|人物=people|女性=woman|男性=man
子ども=children|子供=children|こども=children|赤ちゃん=baby|家族=family|お年寄り=senior people|高齢者=senior people|シニア=senior people|学生=students|手元=hands closeup|握手=handshake|会議=meeting|打ち合わせ=business meeting|相談=consultation|電話=phone|スマホ=smartphone|スマートフォン=smartphone|パソコン=laptop
机=desk|椅子=chair|本=books|書類=documents|契約=contract signing|ペン=pen|ノート=notebook|朝=morning|夜=night|夕方=sunset|夕焼け=sunset|光=light|明るい=bright|明るく=bright|落ち着いた=calm|落ち着く=calm|おしゃれ=stylish|シンプル=minimal|高級=luxury|和風=japanese style|北欧=scandinavian|ナチュラル=natural|木目=wood texture|木=wood|白い=white|白=white|黒い=black|黒=black|青い=blue|青=blue|緑=green|赤い=red|赤=red
春=spring|夏=summer|秋=autumn|冬=winter|桜=cherry blossom|紅葉=autumn leaves|雪=snow|花束=bouquet|花=flowers|植物=plants|葉=leaves|森=forest|海=sea|山=mountain|川=river|青空=blue sky|空=sky|雲=clouds|自然=nature|街並み=city street|町並み=city street|街=city|町=town|東京=tokyo|京都=kyoto|大阪=osaka|沖縄=okinawa|北海道=hokkaido|日本=japan|道路=road|駅=train station|公園=park|背景=background|模様=pattern|テクスチャ=texture
料理教室=cooking class|料理=food|食べ物=food|ごはん=rice bowl|ご飯=rice bowl|和食=japanese food|洋食=western food|中華=chinese food|イタリアン=italian food|フレンチ=french cuisine|ランチ=lunch|ディナー=dinner|朝食=breakfast|居酒屋=izakaya|カフェ=cafe|喫茶店=coffee shop|コーヒー=coffee|紅茶=tea|お茶=tea|ケーキ=cake|スイーツ=dessert|パン屋=bakery|ベーカリー=bakery|パン=bread|寿司=sushi|ラーメン=ramen|そば=soba noodles|蕎麦=soba noodles|うどん=udon|焼肉=grilled meat|焼き肉=grilled meat|焼き鳥=yakitori|肉=meat|魚=fish|野菜=vegetables|果物=fruits|ビール=beer|ワイン=wine|日本酒=sake|お酒=drinks|厨房=restaurant kitchen|キッチン=kitchen|シェフ=chef|レストラン=restaurant|飲食店=restaurant|食卓=dining table
美容室=hair salon|美容院=hair salon|ヘアサロン=hair salon|ヘアカット=haircut|ヘアカラー=hair color|髪=hair|カット=haircut|カラー=hair color|パーマ=curly hair|理容室=barbershop|床屋=barbershop|バーバー=barbershop|ネイル=nail art|まつげ=eyelashes|まつ毛=eyelashes|エステ=facial treatment|スキンケア=skincare|化粧品=cosmetics|コスメ=cosmetics|メイク=makeup|スパ=spa|マッサージ=massage|サロン=salon|鏡=mirror
整体=massage therapy|整骨院=physiotherapy|接骨院=physiotherapy|鍼灸=acupuncture|治療=treatment|施術=massage therapy|病院=hospital|クリニック=clinic|医院=clinic|診察=doctor consultation|医師=doctor|医者=doctor|看護師=nurse|歯科=dental clinic|歯医者=dental clinic|歯=teeth|薬局=pharmacy|薬=medicine|リハビリ=rehabilitation|ストレッチ=stretching|介護=elderly care|福祉=elderly care|健康=health|体=body
フィットネス=fitness|ジム=gym|ヨガ=yoga|ピラティス=pilates|筋トレ=workout|トレーニング=workout training|ダンス=dance|ランニング=running|スポーツ=sports|サッカー=soccer|野球=baseball|テニス=tennis|水泳=swimming|ゴルフ=golf
工事=construction|建設=construction|建築=architecture|職人=craftsman|大工=carpenter|住宅=house|家=house|新築=new house|リフォーム=home renovation|リノベーション=home renovation|外壁=house exterior|塗装=painting wall|屋根=roof|庭=garden|外構=garden landscaping|水道=plumbing|電気=electrician|図面=blueprint|設計=blueprint|工具=tools|道具=tools|現場=construction site|リビング=living room|寝室=bedroom|浴室=bathroom|お風呂=bathroom|トイレ=modern toilet|玄関=house entrance|窓=window|階段=stairs|部屋=room|マンション=apartment building|アパート=apartment building|ビル=building|建物=building|不動産=real estate|鍵=keys|土地=land
法律=law|弁護士=lawyer|税理士=accountant|会計=accounting|計算=calculator|裁判=court|お金=money|銀行=bank|保険=insurance|グラフ=charts|経営=business|ビジネス=business
教室=classroom|学校=school|塾=study tutoring|勉強=study|授業=lesson|先生=teacher|英会話=english lesson|英語=english lesson|ピアノ=piano|ギター=guitar|音楽=music|絵画=painting art|習字=calligraphy|書道=calligraphy|プログラミング=programming|保育園=kindergarten|幼稚園=kindergarten
商品=product|雑貨=lifestyle goods|洋服=clothes|服=clothes|アパレル=clothing store|靴=shoes|鞄=bag|バッグ=bag|アクセサリー=jewelry|花屋=flower shop|本屋=bookstore|家具=furniture|ギフト=gift|プレゼント=gift|贈り物=gift|包装=gift wrapping|買い物=shopping|レジ=cash register|棚=shelves
写真=photography|カメラ=camera|スタジオ=photo studio|撮影=photoshoot|デザイン=design|ペット=pets|犬=dog|猫=cat|トリミング=dog grooming|動物病院=veterinary|動物=animals|うさぎ=rabbit|鳥=bird
ホテル=hotel|旅館=ryokan|温泉=hot spring|客室=hotel room|ロビー=hotel lobby|旅行=travel|観光=sightseeing|畳=tatami|朝日=sunrise|結婚式=wedding|ウェディング=wedding|結婚=marriage|ドレス=wedding dress|ブーケ=bouquet|指輪=wedding ring|チャペル=chapel|披露宴=wedding reception|カップル=couple
自動車=car|車=car|整備=car repair|修理=repair|洗車=car wash|バイク=motorcycle|自転車=bicycle|トラック=truck|運送=delivery truck|配送=delivery|引越し=moving boxes|引っ越し=moving boxes|倉庫=warehouse|工場=factory|機械=machine|掃除=cleaning|清掃=cleaning|洗濯=laundry|農業=farm|農家=farm|畑=farm field|田んぼ=rice field|お米=rice|米=rice
焼き菓子=baked goods|アンティーク=antique|時計=watch|船=boat|観葉植物=houseplants|溶接=welding|港=harbor|会場=event venue|舞台=stage|マイク=microphone|ろうそく=candles|おもちゃ=toys|ボランティア=volunteers|お寺=japanese temple|寺院=japanese temple|神社=shinto shrine|鳥居=torii gate|陶芸=pottery|星空=starry sky|夜空=night sky|サーバー=server room|データ=data charts|研修=business training|セミナー=seminar|印刷=printing press|看板=shop sign|動画=video production|漁船=fishing boat|牧場=ranch|果樹園=orchard|窓=window|布=fabric|ミシン=sewing machine|車椅子=wheelchair|祭り=festival|チーム=team
`;
const WORDS = new Map<string, string>(TABLE.trim().split(/[\n|]+/).map((x) => x.split('=') as [string, string]));
const LONGEST = Math.max(...[...WORDS.keys()].map((k) => k.length));
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;
const KANJI = /[\u3400-\u9fff]/;

/** さがす言葉を英語にする。表に 1 つも無ければ、入れた言葉のまま */
export function englishQuery(raw: string): string {
  const q = raw.normalize('NFKC').toLowerCase().trim();
  if (!JAPANESE.test(q)) return q;
  const out: string[] = [];
  let known = false;
  for (let i = 0; i < q.length;) {
    const latin = /^[a-z0-9]+(?:['-][a-z0-9]+)*/.exec(q.slice(i));
    if (latin) { out.push(latin[0]); i += latin[0].length; continue; }
    let n = Math.min(LONGEST, q.length - i);
    for (; n > 0; n--) {
      const word = q.slice(i, i + n);
      if (!WORDS.has(word)) continue;
      // 漢字 1 字の言葉は、ほかの漢字とつながっていないときだけ（「木曜」を「木」、「日本酒」の残りを「酒」と読まない）
      if (n === 1 && KANJI.test(word) && (KANJI.test(q[i - 1] ?? '') || KANJI.test(q[i + 1] ?? ''))) continue;
      out.push(WORDS.get(word)!);
      known = true;
      break;
    }
    i += Math.max(1, n);
  }
  if (!known) return raw.trim();
  return [...new Set(out.join(' ').split(' '))].slice(0, 8).join(' ');
}

/* ── すぐ選べる言葉（業種ごと。先頭の言葉を、開いたときにさがす） ── */
const COMMON = ['店内', '接客', '手元', '自然', '街並み', '花'];
const BY_INDUSTRY: Record<string, string[]> = {
  beauty: ['美容室', 'ヘアカット', 'ネイル', 'スキンケア', '鏡', '花'],
  restaurant: ['料理', 'カフェ', 'コーヒー', 'パン', '居酒屋', 'レストラン'],
  clinic: ['マッサージ', 'ストレッチ', '受付', '健康', 'クリニック', '手元'],
  dental: ['歯科', '笑顔', '受付', 'クリニック', '家族', '歯'],
  legal: ['書類', '握手', '相談', 'オフィス', '机', '建物'],
  construction: ['工事', '職人', '住宅', 'リビング', '外壁', '図面'],
  education: ['教室', '勉強', '子ども', '本', '先生', 'ノート'],
  fitness: ['ジム', 'トレーニング', 'ヨガ', 'ランニング', 'ストレッチ', 'スタジオ'],
  retail: ['雑貨', '棚', '洋服', 'ギフト', '買い物', '店内'],
  photo: ['カメラ', '家族', '結婚式', '赤ちゃん', '撮影', '自然'],
  pet: ['犬', '猫', 'トリミング', '動物病院', '公園', '笑顔'],
  realestate: ['住宅', 'マンション', 'リビング', '鍵', '街並み', '玄関'],
  hotel: ['ホテル', '旅館', '温泉', '客室', '朝食', '自然'],
  wedding: ['結婚式', 'ブーケ', 'ドレス', '指輪', 'チャペル', 'カップル'],
  accounting: ['書類', '計算', 'グラフ', '相談', 'オフィス', '机'],
  ...Object.fromEntries(Object.entries(MORE_INDUSTRIES).map(([id, m]) => [id, [...m.stock]])),
};
export const stockWords = (industry: string | null | undefined): string[] => (industry && Object.hasOwn(BY_INDUSTRY, industry) ? BY_INDUSTRY[industry] : COMMON);

/* ── さがす ── */
type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const onHost = (v: unknown, host: RegExp): string | null => {
  if (typeof v !== 'string' || v.length > 2048) return null;
  try { const u = new URL(v); return u.protocol === 'https:' && host.test(u.hostname) ? u.toString() : null; } catch { return null; }
};
const IMAGE_HOST = /^(?:images|plus)\.unsplash\.com$/;

/** ダウンロードの口の URL（api.unsplash.com/photos/…/download）だけを通す。ほかの口・ほかの値は付けない */
export function trackUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 600) return null;
  try {
    const u = new URL(v);
    if (u.origin !== API || !/^\/photos\/[A-Za-z0-9_-]{4,40}\/download$/.test(u.pathname)) return null;
    const ixid = /[?&]ixid=([A-Za-z0-9%._~|=+/-]{1,500})(?:&|#|$)/.exec(v)?.[1];   // 値は、来たときの書き方のまま返す
    return `${API}${u.pathname}${ixid ? `?ixid=${ixid}` : ''}`;
  } catch { return null; }
}

function photoOf(raw: unknown, fallbackAlt: string): StockPhoto | null {
  const p = obj(raw), urls = obj(p.urls), user = obj(p.user), links = obj(p.links);
  const id = text(p.id, 60), url = onHost(urls.regular, IMAGE_HOST);
  if (!id || !url) return null;
  const profile = onHost(obj(user.links).html, /^(?:www\.)?unsplash\.com$/);
  return {
    id, url, thumb: onHost(urls.small, IMAGE_HOST) ?? onHost(urls.thumb, IMAGE_HOST) ?? url,
    alt: text(p.alt_description, 200) || fallbackAlt, credit: text(user.name, 80) || 'Unsplash',
    credit_url: profile ? `${profile.split('?')[0]}?${UTM}` : null, track: trackUrl(links.download_location),
  };
}

type Get = (url: string, init: RequestInit & { next?: { revalidate: number } }) => Promise<Response>;
export async function searchStock(o: { q: string; page: number }, key: string | undefined, get: Get = fetch as Get): Promise<StockResult> {
  if (!key) return { ok: false, reason: 'off' };
  const query = englishQuery(o.q);
  const ask = (lang: boolean) => {
    const p = new URLSearchParams({ query, per_page: String(STOCK_PER_PAGE), page: String(o.page), orientation: 'landscape', content_filter: 'high', ...(lang ? { lang: 'ja' } : {}) });
    // 同じ言葉は 1 時間とっておく（1 時間に聞ける回数に限りがある）
    return get(`${API}/search/photos?${p}`, { headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' }, signal: AbortSignal.timeout(15_000), next: { revalidate: 3600 } });
  };
  try {
    const japanese = JAPANESE.test(query);
    let r = await ask(japanese);
    if (!r.ok && japanese && r.status !== 403 && r.status !== 429) r = await ask(false);   // 言葉の指定が使えないとき
    if (!r.ok) return { ok: false, reason: r.status === 403 || r.status === 429 ? 'busy' : 'failed' };
    const d = obj(await r.json());
    const rows = Array.isArray(d.results) ? d.results : [];
    return { ok: true, photos: rows.map((x) => photoOf(x, o.q)).filter((x): x is StockPhoto => !!x), more: Number(d.total_pages) > o.page };
  } catch { return { ok: false, reason: 'failed' }; }
}

/** 選んで使ったことを、Unsplash へ知らせる（撮った人の数字になる）。だめでも、選んだ写真はそのまま使える */
export async function stockUsed(track: unknown, key: string | undefined, get: Get = fetch as Get): Promise<boolean> {
  const url = trackUrl(track);
  if (!url || !key) return false;
  try { return (await get(url, { headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' }, signal: AbortSignal.timeout(8_000) })).ok; }
  catch { return false; }
}
