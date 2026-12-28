/*
  予約のメールの文（お客さまあて・お店あて・前日と 2 時間前のお知らせ）。2026-12-27 に作り直し
  前は、お客さまにもお店にも同じ文が「LARU HP」の名前で届き、お客さまの連絡先も、予約を見る・変えるためのリンクも、お店の電話番号も無かった。
  ・お客さまあて：お店の名前で。確認・日時の変更・キャンセルのボタンと、お店の連絡先
  ・お店あて：お客さまの電話番号とメールアドレス。管理画面のその日を開くボタン。そのまま返信すると、お客さまに届く
*/
import { singleLine } from '../contact-contract';
import { buildMail, contactLine, shopFacts, shopFoot, type Mail, type ShopFacts, type ShopRow } from '../mail-layout';
import { appOrigin } from '../public-site-url';
import { clock, dateLabel, jstDay, viaText } from './config';
import { bookingPublicUrl } from './setup';
import { bookingMailKey } from './mail-key';
import { pageWords } from '../site-words';
import { LATER } from './seats';

export type { ShopRow } from '../mail-layout';
export type BookingAction = 'created' | 'reschedule' | 'party' | 'cancel' | 'refund';
export type BookingFacts = { id: string; name: string; email: string; phone?: string | null; service_id?: string | null; service_name: string; staff_name: string; starts_at: string; ends_at?: string | null; price?: number | string | null; /** 人数（人数を聞くメニューだけ） */ party?: number | null; /** どこから入ったか（AI の電話・AI のチャット） */ via?: string | null; payment_status?: string | null; /** 予約のときに伺ったこと */ answers?: Array<{ label?: unknown; value?: unknown }> | null; /** 期限を過ぎてからの取り消し */ late?: boolean | null };
/** お店の名前・連絡先と、予約のページ・何時間前まで変えられるか */
export type Shop = ShopFacts & { reserve: string; cancelHours: number; /** 期限を過ぎた取り消しの決まり（お店が決めた文） */ cancelNote?: string; /** サイトを訳してある言葉 */ langs?: string[]; /** 料金を「お代は当日」と出すメニュー */ later?: string[] };
export const shopOf = (site: ShopRow, config?: { cancelHours?: unknown; afterCancel?: unknown; cancelNote?: unknown; services?: unknown } | null): Shop => ({
  ...shopFacts(site), reserve: bookingPublicUrl(site), cancelHours: Number.isInteger(config?.cancelHours) ? Number(config!.cancelHours) : 24,
  later: (Array.isArray(config?.services) ? config.services as Array<{ id?: unknown; later?: unknown }> : []).flatMap((x) => (x?.later === true && typeof x.id === 'string' ? [x.id] : [])),
  cancelNote: lateRule(config), langs: pageWords(site.settings_json, null).langs,
});
/** 期限を過ぎた取り消しの決まりを、お客さまへ伝える文（決めていなければ ''） */
export function lateRule(c?: { afterCancel?: unknown; cancelNote?: unknown } | null): string {
  const rule = c?.afterCancel === 'fee' ? '期限を過ぎた取り消しには、料金がかかります。' : c?.afterCancel === 'no' ? '期限を過ぎた取り消しは、お受けしていません。' : '';
  return `${rule}${typeof c?.cancelNote === 'string' ? c.cancelNote.trim() : ''}`;
}
/** 予約 1 件の確認・変更のページ（メールに入れる。鍵が作れないときは ''） */
export function bookingLink(shop: Pick<Shop, 'reserve'>, id: string): string {
  const key = bookingMailKey(id);
  return key ? `${shop.reserve}#${new URLSearchParams({ booking: id, key })}` : '';
}

/** 訳してあるサイト：予約の確認・変更のページを、その言葉で開くリンク（メールは日本語なので、外国のお客さまが迷わないように） */
const LANG_LINK: Record<string, string> = { en: 'View, change or cancel this booking in English', zh: '用中文查看、更改或取消预约', ko: '한국어로 예약 확인·변경·취소' };
const langLinks = (shop: Shop, link: string) => (link ? (shop.langs ?? []).flatMap((lang) => (LANG_LINK[lang] ? [{ label: LANG_LINK[lang], url: link.replace(/(?=#|$)/, `?lang=${lang}`), lang }] : [])) : []);

const time = (iso: string) => clock((Math.floor(Date.parse(iso) / 60000) + 540) % 1440);
const when = (b: BookingFacts) => `${dateLabel(b.starts_at)}${b.ends_at ? `〜${time(b.ends_at)}` : ''}`;
const price = (b: BookingFacts, shop: Pick<Shop, 'later'>) => {
  const n = Number(b.price);
  if (!Number.isFinite(n) || b.price === null || b.price === undefined) return '';
  return n === 0 ? (b.service_id && shop.later?.includes(b.service_id) ? LATER : '無料') : `${n.toLocaleString('ja-JP')}円（${b.payment_status === 'paid' ? 'お支払い済み' : b.payment_status === 'refunded' ? '返金済み' : 'お支払いは来店のとき'}）`;
};

const people = (b: BookingFacts): string => (Number(b.party) > 0 ? `${b.party} 名` : '');

const changeNotes = (s: Shop) => [
  s.cancelHours > 0 ? `日時の変更とキャンセルは、開始の${s.cancelHours}時間前まで、上のページからできます。それより後は、${contactLine(s)}。` : `日時の変更とキャンセルは、開始の時刻まで、上のページからできます。`,
  ...(s.cancelNote ? [s.cancelNote] : []),
  '上のページは、開いた方が予約を変えられます。ほかの方には送らないでください。',
];

const CUSTOMER: Record<BookingAction, { tag: string; lead: string }> = {
  created: { tag: 'ご予約の確定', lead: 'ご予約をいただき、ありがとうございます。下の内容で、ご予約が決まりました。' },
  reschedule: { tag: 'ご予約の日時変更', lead: 'ご予約の日時が、下の内容に変わりました。' },
  party: { tag: 'ご予約の人数の変更', lead: 'ご予約の人数が、下の内容に変わりました。' },
  cancel: { tag: 'ご予約のキャンセル', lead: '下のご予約を、キャンセルしました。' },
  refund: { tag: 'ご予約のキャンセルと返金', lead: '下のご予約をキャンセルし、お支払い済みの料金を返金しました。口座やカードに戻るまで、数日かかることがあります。' },
};
export function customerBookingMail(b: BookingFacts, action: BookingAction, shop: Shop): Mail {
  const c = CUSTOMER[action], gone = action === 'cancel' || action === 'refund';
  const link = gone ? '' : bookingLink(shop, b.id);
  return buildMail(`【${c.tag}】${shop.name} ${dateLabel(b.starts_at)}`, {
    head: shop.name, lead: [`${singleLine(b.name)} 様`, c.lead],
    rows: [['日時', when(b)], ['人数', people(b)], ['メニュー', b.service_name], ['担当', b.staff_name], ['料金', price(b, shop)], 
      // ご自分で書いた答えだけ（AI の電話・チャットが聞き取った文は、お客さまには出さない）
      ...(gone || viaText(b.via) ? [] : answerRows(b)), ['予約番号', b.id]],
    ...(link ? { button: { label: '予約を確かめる・変える', url: link }, after: changeNotes(shop), links: langLinks(shop, link) }
      : gone ? { button: { label: 'もう一度予約する', url: shop.reserve } } : { after: [`日時の変更とキャンセルは、${contactLine(shop)}。`, ...(shop.cancelNote ? [shop.cancelNote] : [])] }),
    foot: shopFoot(shop),
  });
}

/** 予約のときに伺ったこと（会社名・ご用件など） */
export const answerRows = (b: Pick<BookingFacts, 'answers'>): Array<[string, string]> => (Array.isArray(b.answers) ? b.answers : []).flatMap((x) => (typeof x?.label === 'string' && typeof x?.value === 'string' && x.value ? [[singleLine(x.label), singleLine(x.value)] as [string, string]] : [])).slice(0, 10);
const OWNER: Record<BookingAction, { tag: string; lead: string }> = {
  created: { tag: '新しい予約', lead: '新しい予約が入りました。' },
  reschedule: { tag: '予約の日時変更', lead: '予約の日時が変わりました。' },
  party: { tag: '予約の人数の変更', lead: '予約の人数が変わりました。' },
  cancel: { tag: '予約のキャンセル', lead: '予約がキャンセルされました。この時間は、また予約を受け付けられます。' },
  refund: { tag: '予約のキャンセルと返金', lead: '予約がキャンセルされ、返金が済みました。この時間は、また予約を受け付けられます。' },
};
export function ownerBookingMail(b: BookingFacts, action: BookingAction, shop: Shop): Mail {
  const c = OWNER[action];
  return buildMail(`【${c.tag}】${dateLabel(b.starts_at)} ${b.name} 様（${shop.name}）`, {
    head: `${shop.name}の予約`, lead: [action === 'created' && viaText(b.via) ? `${viaText(b.via)}で、新しい予約が入りました。` : c.lead],
    rows: [['お名前', `${singleLine(b.name)} 様`], ['電話番号', b.phone ?? ''], ['メールアドレス', b.email], ['日時', when(b)], ['人数', people(b)], ['メニュー', b.service_name], ['担当', b.staff_name], ['料金', price(b, shop)], ...answerRows(b), ['受けた所', viaText(b.via)], ...(b.late ? [['取り消しの時期', `期限（開始の ${shop.cancelHours} 時間前）を過ぎてからです。${shop.cancelNote ?? ''}`] as [string, string]] : []), ['予約番号', b.id]],
    button: { label: '予約を開く', url: `${appOrigin()}/laruHP/booking/schedule?${new URLSearchParams({ siteId: shop.id, date: jstDay(new Date(b.starts_at)), id: b.id })}` },
    ...(b.email ? { after: ['このメールにそのまま返信すると、お客さまに届きます。'] } : {}),
    foot: ['LARU HP の予約から、自動でお送りしています。'],
  });
}

/** 前日（24h）と 2 時間前（2h）のお知らせ */
export function reminderBookingMail(b: BookingFacts, kind: '24h' | '2h', shop: Shop, now = new Date()): Mail {
  // 「明日」は、本当に次の日のときだけ（予約が近い日に入ると、24 時間前のお知らせが当日に出ることがある）
  const today = jstDay(now) === jstDay(new Date(b.starts_at));
  const timing = kind === '2h' ? 'まもなく' : today ? '本日' : '明日';
  const link = bookingLink(shop, b.id);
  const open = Date.parse(b.starts_at) - now.getTime() > shop.cancelHours * 3_600_000;
  return buildMail(`【${timing}のご予約】${shop.name}`, {
    head: shop.name, lead: [`${singleLine(b.name)} 様`, kind === '2h' ? 'まもなく、ご予約の時間です。お気をつけてお越しください。' : `${timing}のご予約のお知らせです。お待ちしております。`],
    rows: [['日時', when(b)], ['人数', people(b)], ['メニュー', b.service_name], ['担当', b.staff_name], ['予約番号', b.id]],
    ...(link ? { button: { label: '予約を確かめる', url: link }, links: langLinks(shop, link) } : {}),
    after: open && link ? changeNotes(shop) : [`日時の変更とキャンセルは、${contactLine(shop)}。`, ...(shop.cancelNote ? [shop.cancelNote] : [])],
    foot: shopFoot(shop),
  });
}
