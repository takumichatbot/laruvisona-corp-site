'use client';
/*
  管理画面のホーム：ご契約（何が付いていて、どこで変える・解約するか）。2026-12-31
  何を契約しているかは lib/laru-entitlement.ts が正。電話（LARU CALL）は、HP の側では契約が分からないので「利用中／未契約」とは書かない。
  申し込んだ所ごとに、変える・解約する場所が違う：カード＝この画面から・アプリ＝申し込んだスマートフォンのストア・請求書＝メール
*/
import Link from 'next/link';
import { Check, Minus } from 'lucide-react';
import ContractBox from '@/components/home/ContractBox';
import SetCall from '@/components/sets/SetCall';
import { shown } from '@/lib/consumption-tax';
import { HP_SEO_ARTICLES_PER_MONTH, hpProduct } from '@/lib/laru-entitlement';
import { SUITE_LINKS } from '@/lib/laruhp-facts';
import { getSiteLimit } from '@/lib/plan-limits';
import { SETS, SETS_LIVE } from '@/lib/set-plans';
import './home.css';

export type BilledBy = 'card' | 'app' | 'invoice' | null;
type Has = { has: boolean; title: string; text: React.ReactNode };
type Props = {
  who: string; state: { label: string; on: boolean };
  /** 契約の中身（使えない契約のときは null） */
  product: { name: string; bot: string | null; seo: boolean } | null;
  plan: string | null;
  setName: string | null; admin: boolean; status: string; billedBy: BilledBy;
  /** いまの請求の期間の終わり（＝次の更新日。請求書の契約では、使える日の終わり） */
  endsAt: string | null;
  /** 最低のご契約期間の途中なら、解約できる日 */
  cancelFrom: string | null;
  portal: { busy: boolean; error: string; notice: { url: string; text: string } | null; open: () => void };
  start: { busy: boolean; go: () => void };
  upgrade: { busy: string | null; error: string; go: (plan: string) => void };
};

const day = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));
const Row = ({ has, title, text }: Has) => <li data-has={has ? 1 : 0}>{has ? <Check aria-hidden="true" /> : <Minus aria-hidden="true" />}<span><b>{title}</b><span className="sr-only">{has ? '（含まれます）' : '（含まれません）'}</span><small>{text}</small></span></li>;

export default function PlanCard({ who, state, product, plan, setName, admin, status, billedBy, endsAt, cancelFrom, portal, start, upgrade }: Props) {
  // due：契約はあるが、お支払いが通っていない（新しく申し込む案内は出さない。二重の契約になる）
  const card = billedBy === 'card' || billedBy === null, limit = getSiteLimit(plan), due = !product && !admin && status === 'past_due';
  /** 付いていないもの：足せるプランへ（カードの契約だけ。アプリ・請求書の契約は、ここからは変えられない） */
  const add = (to: string, label: string) => (status === 'active' && card && !setName && !admin
    ? <button type="button" disabled={upgrade.busy === to} onClick={() => upgrade.go(to)}>{upgrade.busy === to ? '変えています…' : label}</button>
    : <Link href="/laruHP/plans">プランを見る</Link>);
  return (
    <section className="hm hm-card hm-pad hm-o6" aria-labelledby="hm-plan" data-testid="home-plan">
      <div>
        <div className="hm-head"><h3 id="hm-plan">ご契約</h3></div>
        <div className="hm-plan-name"><b>{admin ? '運営アカウント（確認用）' : setName ?? product?.name ?? (due ? hpProduct(plan)?.name ?? 'LARU HP' : 'まだ契約していません')}</b><span className="hm-state" data-on={state.on ? 1 : 0}>{state.label}</span></div>
        {product && setName ? (
          <>
            <ul className="hm-has">
              <Row has title="ホームページ（LARU HP）" text={`サイト ${limit} つまで。公開・独自ドメイン・予約・ショップも使えます`} />
              <Row has title="電話（LARU CALL）・AI チャット（LARUbot）・記事（LARU SEO）" text={<><a href="https://larubot.tokyo/dashboard" target="_blank" rel="noopener noreferrer">電話・チャット・記事の画面を開く</a></>} />
            </ul>
            <div style={{ fontSize: 13, marginTop: 8 }}><SetCall /></div>
          </>
        ) : product ? (
          <ul className="hm-has">
            <Row has title="ホームページ" text={`${limit < 999 ? `サイト ${limit} つまで` : 'サイトの数に上限はありません'}。公開・独自ドメイン・予約・ショップも使えます`} />
            {product.bot ? <Row has title={`AI チャット（${product.bot}）`} text="公開中のサイトに、自動で出ます。相談の続きのお知らせ（LARU OS）も、LARUbot の画面で使えます" />
              : <Row has={false} title="AI チャット（LARUbot）" text={<>サイトに来た人の質問に、AI が 24 時間答えます。{add('hp-bot', 'チャットの付いたプランに変える')}</>} />}
            {product.seo ? <Row has title="AI が書く記事（LARU SEO）" text={`月 ${HP_SEO_ARTICLES_PER_MONTH} 本まで。公開中のサイトの「コラム」に、自動で出ます`} />
              : <Row has={false} title="AI が書く記事（LARU SEO）" text={<>検索から見つけてもらうための記事を、AI が書いて載せます。{add('hp-bot-seo', '記事も付いたプランに変える')}</>} />}
            <Row has={false} title="電話の AI 受付（LARU CALL）" text={<>LARU HP のプランには入っていません。{SETS_LIVE && !admin ? <a href="https://laruvisona.jp/sets" target="_blank" rel="noopener noreferrer">電話も入った法人向けセット（月 {shown(SETS[0].monthly, true).toLocaleString('ja-JP')}円から）</a> : <a href={SUITE_LINKS.call} target="_blank" rel="noopener noreferrer">LARU CALL を見る</a>}</>} />
          </ul>
        ) : due ? (
          <p className="hm-warn" role="status">お支払いの確認ができていません。{card ? '登録のカードで、料金をお支払いいただけませんでした。カードを替えると、元のとおり使えます。' : billedBy === 'app' ? 'お申し込みに使ったスマートフォンのストアで、お支払い方法を確かめてください。' : ''}直るまでのあいだ、公開中のサイトが止まることがあります。</p>
        ) : (
          <p className="hm-empty">サイトを作る・直す・プレビューするのは、無料です。公開するときに、プランを選びます。月払いは、はじめの月が無料です。</p>
        )}

        <div className="hm-plan-go">
          {product && !admin && card && <Link className="hm-btn" href={setName ? '/laruHP/set' : '/laruHP/plans'}>{setName ? 'セットを変える' : 'プランを変える'}</Link>}
          {(status === 'active' || status === 'past_due') && card && (
            <button type="button" className={`hm-btn${status === 'past_due' ? ' is-main' : ''}`} disabled={portal.busy} onClick={portal.open}>{portal.busy ? '開いています…' : status === 'past_due' ? 'お支払いのカードを替える' : 'お支払い・解約'}</button>
          )}
          {!product && status !== 'past_due' && <button type="button" className="hm-btn is-main" disabled={start.busy} onClick={start.go}>{start.busy ? 'お支払いのページへ移っています…' : '初月無料で始める'}</button>}
          {!product && !due && <Link className="hm-btn" href="/laruHP/plans">プランを比べる</Link>}
        </div>
        {upgrade.error && <p className="hm-err" role="alert" style={{ marginTop: 10 }}>{upgrade.error}</p>}
        {portal.error && <p className="hm-err" role="alert" style={{ marginTop: 10 }}>{portal.error}</p>}
        {portal.notice && <div className="hm-warn" role="status"><p>{portal.notice.text}</p><p style={{ marginTop: 6 }}><a href={portal.notice.url}>お支払い方法を変える画面へ進む</a></p></div>}
        {billedBy === 'app' && <p className="hm-note">アプリ（App Store・Google Play）でお申し込みのご契約です。プランの変更・解約は、お申し込みに使ったスマートフォンのアプリ「LARU」の「プラン」からできます。</p>}
        {billedBy === 'invoice' && <p className="hm-note">請求書（銀行振込）でのご契約です。変更・解約は、<a href="mailto:info@laruvisona.jp">info@laruvisona.jp</a> へお知らせください。</p>}
        {billedBy === 'card' && !admin && (product || status === 'past_due') ? <ContractBox endsAt={endsAt} cancelFrom={cancelFrom} />
          : product && !admin && endsAt && <p className="hm-note">{billedBy === 'invoice' ? `${day(endsAt)}まで使えます。` : `次の更新日：${day(endsAt)}。`}{cancelFrom && `最低のご契約期間は ${day(cancelFrom)}までで、そのあとは、いつでも解約できます。`}</p>}
        <p className="hm-note">ログイン中：{who}</p>
      </div>
    </section>
  );
}

/** エージェンシーのクライアントの会社：契約は、エージェンシーの会社のもの。契約・お支払いの案内は出さない */
export const ClientPlanCard = ({ usable }: { usable: boolean }) => (
  <section className="hm hm-card hm-pad hm-o6" data-testid="client-plan-card">
    <div><div className="hm-head"><h3>ご契約</h3></div><p>{usable ? 'この会社は、エージェンシー（代理店）のご契約で使えます。AI チャットと LARU SEO の記事も含まれます。' : 'エージェンシー（代理店）のご契約が、いまは使えない状態です。サイトの内容は残っています。代理店の方にご確認ください。'}</p></div>
  </section>
);
