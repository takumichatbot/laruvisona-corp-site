/*
  「お客さま」の名簿（電話・チャット・ホームページで 1 つ。正本は larubot）への入口。2026-12-28
  larubot の「Web の返事 22」の 1 章の 3・5。前は HP にも、問い合わせごとのタグ・メモ・連絡する日と CRM の画面があって、同じ人のことが 2 か所に分かれていた。
  いまは、名簿を使える会社（有料プランのどれか）では、HP の問い合わせは「返す・済んだ印」だけ。その方のこと（段階・タグ・メモ・次に連絡する日）は、名簿で見る
  画面（ブラウザ）からも、サーバーからも読む。中身を読む・送るのは lib/hp-account/customers-sync.ts
*/
const WEB = 'https://larubot.tokyo';
/** Web：名簿の一覧と、その 1 人。クライアントの会社を開いているタブでは、larubot の画面でも同じ会社を開く（?laru_co=） */
export const rosterWeb = (client: string | null = null): string => `${WEB}/customers${client ? `?${new URLSearchParams({ laru_co: client })}` : ''}`;
export const rosterPersonWeb = (ref: string, client: string | null = null): string => `${WEB}/crm/contacts/by-ref?${new URLSearchParams({ ref, ...(client ? { laru_co: client } : {}) })}`;
/** アプリ：名簿の一覧と、その 1 人（larubot の画面の記述） */
export const rosterApp = () => ({ laru: { service: 'chat' as const, screen: 'bot.crm.contacts' } });
export const rosterPersonApp = (ref: string) => ({ laru: { service: 'chat' as const, screen: 'bot.crm.contact', params: { ref } } });

export const ROSTER_NAME = 'お客さま';
export const ROSTER_SAY = '電話・チャット・ホームページから来た方が、1 つの名簿にまとまっています。段階・タグ・メモ・次に連絡する日も、そこで付けられます。';
/** スタッフには、はじめは「自分が担当の方」だけが見える（管理者が、名簿のいちばん下で変えられる） */
export const ROSTER_STAFF = 'スタッフの方には、はじめは、自分が担当の方だけが見えます。管理者の方が、名簿のいちばん下の「だれに見せるか」で「全員」に変えられます。';

/** 名簿での、いまの様子（読めないときは null。名簿にいないときは here が false） */
export type RosterSeen = { here: boolean; stage: string; tags: string[]; /** 次に連絡する日（YYYY-MM-DD） */ follow: string };
/** 1月10日(土) の形。形がちがえば空 */
export const rosterDay = (day: string): string => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day), t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  return Number.isNaN(t) ? '' : `${+m![2]}月${+m![3]}日(${'日月火水木金土'[new Date(t).getUTCDay()]})`;
};
/** 画面に出す行（段階・タグ・連絡する日）。無いものは出さない */
export const rosterRows = (s: RosterSeen | null | undefined): Array<{ label: string; value: string }> => (!s?.here ? [] : [
  ...(s.stage ? [{ label: '段階', value: s.stage }] : []), ...(s.tags.length ? [{ label: 'タグ', value: s.tags.join('・') }] : []), ...(rosterDay(s.follow) ? [{ label: '次に連絡する日', value: rosterDay(s.follow) }] : []),
]);
