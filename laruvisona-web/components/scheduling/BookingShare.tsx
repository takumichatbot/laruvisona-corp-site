"use client";
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Download, ExternalLink } from 'lucide-react';
import s from './scheduling.module.css';

export default function BookingShare({ siteId, url, published, only, canOpen, solo, enabled, version, dirty, onSettings, onRefresh, onPage }: {
  siteId: string; url: string; published: boolean; enabled: boolean;
  /** ホームページは公開せずに、予約のページだけを出しているか・その切り替えを出すか */
  only: boolean; canOpen: boolean;
  /** 予約のほかに何も作っていないサイト（「予約だけ使う」で始めた）：予約のページを出すほうを、先に案内する */
  solo: boolean;
  version: number; dirty: boolean; onSettings: () => void; onRefresh: () => void;
  onPage: (open: boolean) => Promise<string | null>;
}) {
  const ready = (published || only) && enabled && version > 0 && !dirty;
  const first = canOpen && !published && (solo || only);
  const [moving, setMoving] = useState(false);
  /** 押した所のすぐ下に出す答え（スマホでは、下の URL の欄まで離れているため） */
  const [told, setTold] = useState<{ ok: boolean; text: string } | null>(null);
  const page = async (open: boolean) => { setMoving(true); setTold(null); const no = await onPage(open); setTold(no ? { ok: false, text: no } : { ok: true, text: open ? '予約のページを出しました。URL と QR コードから開けます。' : '予約のページを閉じました。' }); setMoving(false); };
  const [qr, setQr] = useState<{url: string; data: string} | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    if (ready) void import('qrcode').then(m => m.toDataURL(url, { width: 640, margin: 4, errorCorrectionLevel: 'M' }))
      .then(data => { if (active) setQr({url, data}); })
      .catch(() => { if (active) setNotice('QRコードを作れませんでした。URLをコピーしてご利用ください。'); });
    return () => { active = false; };
  }, [ready, url]);
  const soloStep = canOpen && !published && <li key="solo"><span>{only ? <Check size={18}/> : first ? '3' : '＋'}</span><div><strong>{first ? '予約のページだけを出す（ホームページは公開しません）' : 'ホームページより先に、予約のページだけを出す'}</strong>
          <p>{only ? '予約のページを出しています。ホームページは、だれにも見えていません。' : 'ホームページが無くても、お客さまに予約してもらえます。URL と QR コードを、LINE・Instagram・Google マップ・お店の案内に載せてください。AI の電話とチャットからの予約も入ります。'}</p>
          {only ? <button className={`${s.secondary} ${s.danger}`} disabled={moving} onClick={() => { if (confirm('予約のページを閉じますか？ お客さまは、新しい予約を入れられなくなります。もう入っている予約は、そのままです。')) void page(false); }}>予約のページを閉じる</button>
            : <button className={first ? s.button : s.secondary} disabled={moving || dirty || !enabled || version === 0} onClick={() => void page(true)}>{moving ? '出しています…' : '予約のページを出す'}</button>}
          {!only && (dirty || !enabled || version === 0) && <p className={s.small}>先に、1 と 2 を済ませてください。</p>}
          {told && <p role="status" className={`${s.notice} ${told.ok ? '' : s.error}`}>{told.text}{!told.ok && /プラン/.test(told.text) && <><br /><Link className={s.link} href="/laruHP/plans">プランを見る</Link></>}</p>}</div></li>;
  const homeStep = <li key="home"><span>{first ? '＋' : '3'}</span><div><strong>{first ? 'ホームページも作るとき：予約ボタンを置いて、公開' : '予約ボタンを置いて、サイトを公開'}</strong><p>制作画面で予約の欄を用意して、保存 → 公開してください。公開済みのサイトでも、公開し直すと出ます。</p>
          <Link className={first ? s.secondary : s.button} aria-disabled={dirty} onClick={e => { if (dirty) { e.preventDefault(); setNotice('先に受付の設定を保存してください。'); } }} href={`/laruHP/studio?siteId=${encodeURIComponent(siteId)}&booking=schedule`}>制作画面で予約の欄を用意する</Link>
          <p>{published ? 'サイトは公開済みです。予約ボタンの反映は公開ページで確認してください。' : 'サイトはまだ非公開です。'}</p></div></li>;
  return <div className={s.grid}>
    <section className={s.card}>
      <p className={s.eyebrow}>設定の次は、サイトへ</p>
      <h2>予約を受け付ける準備</h2>
      <ul className={s.launchList}>
        <li><span>{version > 0 && !dirty ? <Check size={18}/> : '1'}</span><div><strong>受付の設定を保存</strong><p>{dirty ? '編集した設定がまだ保存されていません。' : version > 0 ? '保存済みです。' : '営業時間・担当者・メニューを設定してください。'}</p><button className={s.secondary} onClick={onSettings}>設定を確認する</button></div></li>
        <li><span>{enabled && !dirty ? <Check size={18}/> : '2'}</span><div><strong>オンライン受付を開始</strong><p>{enabled && !dirty ? '予約を受け付ける設定になっています。' : '受付ルールで「オンライン予約を受け付ける」を選び、保存してください。'}</p></div></li>
        {first ? [soloStep, homeStep] : [homeStep, soloStep]}
      </ul>
      <button className={s.secondary} onClick={onRefresh}>公開・受付状態を更新</button>
    </section>
    <aside className={`${s.card} ${s.summary}`}>
      <h2>URL・QRでご案内</h2>
      {!ready ? <p className={s.notice}>{first ? '予約のページを出すと、' : 'サイトの公開と受け付けの開始が済むと、'}ここに予約ページの URL と QR コードが出ます。{dirty && '先に未保存の設定を保存してください。'}</p> : <>
        <label className={s.field}>お客様向けの予約URL<input readOnly value={url} onFocus={e => e.currentTarget.select()}/></label>
        <button className={`${s.button} ${s.wide}`} onClick={async () => {
          try { await navigator.clipboard.writeText(url); setNotice('予約URLをコピーしました'); }
          catch { setNotice('コピーできませんでした。URL欄を選択してコピーしてください。'); }
        }}><Copy size={16}/> URLをコピー</button>
        <a className={`${s.secondary} ${s.wide}`} href={url} target="_blank" rel="noreferrer" style={{marginTop: 12}}><ExternalLink size={16}/>予約ページを確認</a>
        {qr?.url === url && <div className={s.qr}>
          {/* Local PNG, never an external QR service. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.data} width={240} height={240} alt="お客様向け予約ページのQRコード"/>
          <a className={s.secondary} href={qr.data} download="laruhp-booking-qr.png"><Download size={16}/>QR画像を保存</a>
        </div>}
        <p className={s.small}>お店の案内や SNS に使えます。配る前に、一度スマホで読み取って、お店の予約ページが開くかを確かめてください。独自ドメインを変えたときは、QR コードも作り直してください。</p>
      </>}
      {notice && <p role="status" className={s.notice}>{notice}</p>}
    </aside>
  </div>;
}
