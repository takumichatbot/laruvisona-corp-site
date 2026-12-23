/*
  受託開発の見積もりの試算（/services の「お手伝いできること」の下）。2026-12-23（larubot.tokyo 側の「Web のお願い 01」の 1）

  決まり：
  ・金額は、このページに書いてある料金（lib/dev-prices.ts）だけから出す。どの料金から出したかを、結果に書く
  ・連絡先は聞かない。選んだ内容は、どこにも送らない（この計算は、読み手のブラウザの中だけで動く）
  ・小さく始める道（原因調査のみ・まずは 1 画面・月額の自社サービス）を、金額より先に見せる
  ・連携する外部サービスとデータの移行は、金額に足さない。「金額が上がる要素」として並べる（正式なお見積もりで項目ごとに出す）
  ・保守・運用は、一度の費用に足さず、月額の行として別に出す
  ・大きさで金額を足す決まり（★）は、オーナーの OK が出るまで入れない（SIZE_ADDS_ON）。入れるまでは、大きさを結果の行に書くだけ
*/
import { DEV_PRICES as P, yen } from './dev-prices';

export type Kind = 'audit' | 'repair' | 'homepage' | 'system' | 'webservice' | 'care' | 'unsure';
export type Level = 0 | 1 | 2;

export interface Answers {
  kind: Kind | null;
  /** 大きさ（ページ・画面・か所の数）。種類ごとの単位は SIZES */
  size: number;
  /** 連携する外部サービス：0 なし・1 1〜2 つ・2 3 つ以上 */
  links: Level;
  /** データの移行：0 なし・1 少し・2 たくさん */
  data: Level;
  /** 保守・運用を付ける */
  care: boolean;
}

/**
 * ★ 大きさで金額を足す決まり（larubot 側の提案）。オーナーの OK が出たら SIZE_ADDS_ON を true にする。
 * 修理：1 か所ごと／ホームページ：6 ページ目から 1 ページごと／業務の仕組み：3 画面目から 1 画面ごと／Webサービス：7 画面目から 1 画面ごと
 */
export const SIZE_ADDS_ON: boolean = false;
export const SIZE_ADDS = {
  repairPerPlace: 50_000,
  homepagePerPage: 60_000,
  systemPerScreen: 250_000, systemIncluded: 2,
  webservicePerScreen: 250_000, webserviceIncluded: 6,
} as const;

/** 1 つ目の質問（何をしたいか）。言葉は、ページの「対応できること」と同じ言い方 */
export const KINDS: { key: Kind; ask: string; title: string }[] = [
  { key: 'audit', ask: '社内で作ったAIツール・システムを、点検してほしい', title: P.audit.title },
  { key: 'repair', ask: '動かない・届かない・崩れる所を、直してほしい', title: P.repair.title },
  { key: 'homepage', ask: 'ホームページを作りたい・作り直したい', title: P.homepage.title },
  { key: 'system', ask: '紙やエクセルで回している業務を、仕組みにしたい', title: P.system.title },
  { key: 'webservice', ask: '新しいWebサービスを作りたい', title: P.webservice.title },
  { key: 'care', ask: '公開したあとの保守・運用を頼みたい', title: P.care.title },
  { key: 'unsure', ask: 'まだ決まっていない', title: '' },
];

/** 2 つ目の質問（大きさ）。included：ページに書いてある金額に入っている分 */
export const SIZES: Record<Kind, { label: string; unit: string; start: number; max: number; included: number } | null> = {
  audit: { label: '点検する対象（ツール・システム）の数', unit: 'つ', start: 1, max: 10, included: 1 },
  repair: { label: '直したい所の数', unit: 'か所', start: 1, max: 10, included: 1 },
  homepage: { label: 'ページの数', unit: 'ページ', start: P.homepage.pages, max: 40, included: P.homepage.pages },
  system: { label: '画面の数', unit: '画面', start: 1, max: 20, included: 1 },
  webservice: { label: '画面の数', unit: '画面', start: 1, max: 30, included: 1 },
  care: { label: '見てほしい対象（サイト・システム）の数', unit: 'つ', start: 1, max: 10, included: 1 },
  unsure: null,
};

export const LINKS = ['なし', '1〜2 つ', '3 つ以上'] as const;
export const DATA = ['なし', '少し', 'たくさん'] as const;

/** 作る仕事（連携とデータの移行を聞く） */
export const isBuild = (kind: Kind | null): boolean => kind === 'homepage' || kind === 'system' || kind === 'webservice';
/** 保守・運用を付けるかを聞く仕事。納品物（作るもの）には標準で付ける。修理は、付けたいときだけ */
export const asksCare = (kind: Kind | null): boolean => isBuild(kind) || kind === 'repair';
export const careDefault = (kind: Kind | null): boolean => isBuild(kind);

/** 種類を選んだときの、ほかの答えの初めの値 */
export function startAnswers(kind: Kind): Answers {
  return { kind, size: SIZES[kind]?.start ?? 1, links: 0, data: 0, care: careDefault(kind) };
}

export interface Estimate {
  /** 頼む仕事の名前（まだ決まっていないときは空） */
  title: string;
  /** 選んだ内容（1 行ずつ） */
  chosen: string[];
  /** 金額より先に見せる、小さく始める道 */
  first: { text: string; href?: string; label?: string } | null;
  /** 一度の費用の目安（税別）。月額だけ・まだ決まっていないときは null */
  amount: number | null;
  /** 金額の出どころ（このページの料金のどれか） */
  basis: string[];
  /** 保守・運用（月額・税別）。付けないときは null */
  monthly: number | null;
  /** 金額が上がる要素 */
  factors: string[];
  /** 期間など、ページに書いてあること */
  notes: string[];
}

const clampSize = (kind: Kind, size: number): number => {
  const s = SIZES[kind];
  if (!s) return 1;
  const n = Number.isFinite(size) ? Math.trunc(size) : s.start;
  return Math.min(s.max, Math.max(1, n));
};

/** 「¥300,000〜（税別・目安）」 */
export const from = (amount: number): string => `${yen(amount)}〜（税別・目安）`;
export const perMonth = (amount: number): string => `月額 ${yen(amount)}〜（税別・目安）`;

/** adds：大きさで金額を足すか（★）。決めていないあいだは false（SIZE_ADDS_ON）。試験からだけ、true を渡して確かめる */
export function estimate(a: Answers, adds: boolean = SIZE_ADDS_ON): Estimate | null {
  const kind = a.kind;
  if (!kind) return null;
  const size = clampSize(kind, a.size);
  const s = SIZES[kind];
  const title = KINDS.find((k) => k.key === kind)?.title ?? '';
  const chosen: string[] = [`ご相談：${title || 'まだ決まっていない'}`];
  if (s) chosen.push(`${s.label}：${size} ${s.unit}`);
  if (isBuild(kind)) chosen.push(`連携する外部サービス：${LINKS[a.links]}`, `データの移行：${DATA[a.data]}`);
  const withCare = asksCare(kind) && a.care;
  if (asksCare(kind)) chosen.push(`保守・運用：${withCare ? '付ける' : '付けない'}`);

  const factors: string[] = [];
  const over = (text: string) => { if (s && size > s.included) factors.push(text); };
  let first: Estimate['first'] = null;
  let amount: number | null = null;
  let monthly: number | null = withCare ? P.care.monthly : null;
  const basis: string[] = [];
  const notes: string[] = [];

  if (kind === 'audit') {
    amount = P.audit.from;
    basis.push(`${P.audit.title} ${yen(P.audit.from)}〜`);
    notes.push('期間は 1〜2 週間が目安です。危ない箇所と直し方を、報告書でお渡しします。', '直す作業は、報告のあとに別でお見積もりします。');
    over(`点検する対象の数（${size} つ）`);
  } else if (kind === 'repair') {
    first = { text: `まず原因だけを調べることもできます。原因調査のみは ${yen(P.repair.investigate)}（税別）で、修理に進む場合は調査費を差し引きます。` };
    amount = adds ? SIZE_ADDS.repairPerPlace * size : P.repair.from;
    basis.push(adds && size > 1 ? `${P.repair.title} ${yen(SIZE_ADDS.repairPerPlace)}〜 × ${size} か所` : `${P.repair.title} ${yen(P.repair.from)}〜`);
    if (!adds) over(`直す所の数（${size} か所）`);
  } else if (kind === 'homepage') {
    first = { text: '自分で更新していく形でよければ、月額の自社サービス LARU HP で足りることがあります。', href: 'https://laruhp.com/', label: 'LARU HP（laruhp.com）を見る' };
    const extra = Math.max(0, size - P.homepage.pages);
    amount = P.homepage.from + (adds ? SIZE_ADDS.homepagePerPage * extra : 0);
    basis.push(`${P.homepage.title} ${yen(P.homepage.from)}〜（${P.homepage.pages}ページ程度／公開作業まで）`);
    if (adds && extra) basis.push(`${P.homepage.pages + 1} ページ目から 1 ページ ${yen(SIZE_ADDS.homepagePerPage)} × ${extra} ページ`);
    else over(`ページの数が ${P.homepage.pages} ページを超える分（いまの選び方：${size} ページ）`);
    notes.push('既存サイトの改修は、内容によりこの金額より小さく収まることもあります。');
  } else if (kind === 'system') {
    if (size > 1) first = { text: 'まずは 1 画面・2 週間から始めて、動くものを見てから広げられます。' };
    const extra = Math.max(0, size - SIZE_ADDS.systemIncluded);
    amount = P.system.from + (adds ? SIZE_ADDS.systemPerScreen * extra : 0);
    basis.push(`${P.system.title} ${yen(P.system.from)}〜（まずは1画面・2週間から）`);
    if (size <= 1) notes.push('期間は 2 週間からが目安です。動くものを見てから広げられます。');
    if (adds && extra) basis.push(`${SIZE_ADDS.systemIncluded + 1} 画面目から 1 画面 ${yen(SIZE_ADDS.systemPerScreen)} × ${extra} 画面`);
    else if (!adds) over(`画面の数（${size} 画面）`);
  } else if (kind === 'webservice') {
    if (size <= 1) {
      amount = P.webservice.firstScreen;
      basis.push(`${P.webservice.title}：まずは1画面・2週間 ${yen(P.webservice.firstScreen)}〜`);
      notes.push(`サービス全体を作るときの目安は ${yen(P.webservice.from)}〜（税別）です。動くものを見てから広げられます。`);
    } else {
      first = { text: `まずは 1 画面・2 週間 ${yen(P.webservice.firstScreen)}〜（税別）から始めて、動くものを見てから広げることもできます。` };
      const extra = Math.max(0, size - SIZE_ADDS.webserviceIncluded);
      amount = P.webservice.from + (adds ? SIZE_ADDS.webservicePerScreen * extra : 0);
      basis.push(`${P.webservice.title} ${yen(P.webservice.from)}〜`);
      if (adds && extra) basis.push(`${SIZE_ADDS.webserviceIncluded + 1} 画面目から 1 画面 ${yen(SIZE_ADDS.webservicePerScreen)} × ${extra} 画面`);
      else if (!adds) factors.push(`画面の数（${size} 画面）`);
    }
    notes.push('既存サイトへの決済追加のみなら、サービス全体の目安より小さく収まることもあります。');
  } else if (kind === 'care') {
    monthly = P.care.monthly;
    basis.push(`${P.care.title} 月額 ${yen(P.care.monthly)}〜`);
    notes.push('公開後の更新・障害が起きたときの対応・バックアップの確認をお受けします。小さな相談は、この中で対応します。');
    over(`見てほしい対象の数（${size} つ）`);
  } else {
    first = { text: 'AIチャットボット・AI電話受付・月額のホームページ・SEO記事は、作り込まずに使える月額の自社サービスがあります。', href: '#monthly', label: '月額の自社サービスで済むご相談を見る' };
    notes.push('何を頼めばよいかが決まっていなくても、ご相談いただけます。内容を伺って、合う進め方と金額をお出しします。', `いちばん小さいご依頼は、原因調査のみ ${yen(P.repair.investigate)}（税別）です。`);
  }

  if (isBuild(kind)) {
    if (a.links) factors.push(`連携する外部サービス（${LINKS[a.links]}）`);
    if (a.data) factors.push(`データの移行（${DATA[a.data]}）`);
  }
  return { title, chosen, first, amount, basis, monthly, factors, notes };
}

/** 結果のいちばん下に、いつも出す文（larubot 側の「Web のお願い 01」の 1 の文のまま） */
export const ESTIMATE_NOTE = '金額は目安です（税別）。内容を伺ったうえで、正式なお見積もりを項目ごとにお出しします。相談とお見積もりまでは、費用をいただきません。';
export const ESTIMATE_BUTTON = 'この内容で相談する（無料）';
/** 相談のボタンを押したことを、同じページの問い合わせ欄（components/company/EstimateCarry.tsx）へ知らせる合図の名前。ページの外へは出ない */
export const ESTIMATE_EVENT = 'laru:estimate';

/** 相談のボタンで、問い合わせの本文へ持っていく文。選んだ内容と目安だけ（読み手のことは何も入らない） */
export function inquiryText(a: Answers): string {
  const e = estimate(a);
  if (!e) return '';
  const lines = ['【試算の内容】laruvisona.jp/services', ...e.chosen.map((c) => (c.startsWith('保守・運用：付ける') && e.monthly ? `${c}（月額 ${yen(e.monthly)}〜）` : c))];
  if (e.amount !== null) lines.push(`目安：${yen(e.amount)}〜（税別）`);
  else if (e.monthly !== null && a.kind === 'care') lines.push(`目安：月額 ${yen(e.monthly)}〜（税別）`);
  if (e.factors.length) lines.push(`金額が上がる要素：${e.factors.join('・')}`);
  return lines.join('\n');
}
