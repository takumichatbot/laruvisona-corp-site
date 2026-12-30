'use client';
/**
 * 制作スタジオ：問い合わせの節の「届け方」。2026-12-27（larubot の「Web の返事 13」）
 *
 * ・「メールで受け取る（ふつうのフォーム）」が、はじめ。いまあるサイトも、選ばないかぎり変わらない
 * ・「LARUbot とつなぐ」を選んで保存すると、larubot にフォームができて、受付とお返事の画面を開ける
 * ・戻すときは、LARUbot で直した項目を写す
 * サイトに出るのは、公開し直したとき。決まりは lib/contact-items.ts、larubot とのやりとりは /api/sites/[id]/form
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Block } from '@/types/laruHP';
import { creditOff, formVia, linkContact, unlinkContact, type ItemRow } from '@/lib/contact-items';
import { formButton, VIA_HELP } from '@/lib/site-form';
import { MeetingAfter, type MeetingState } from './MeetingPick';

type Data = Record<string, unknown>;
export type ContactState = {
  available: boolean; paid: boolean; notify: string | null; linked: boolean | null; unavailable?: boolean;
  form: null | { active: boolean; editUrl: string; inboxUrl: string; receipts: { total: number; lastAt: string | null } | null; definition: Data; items: ItemRow[] | null; dropped: string[] };
  /** つなごうとして、できなかったときの文 */
  error?: string;
};
export type ContactForms = { states: Record<string, ContactState>; retry: () => void };

const call = async (url: string, init?: RequestInit): Promise<{ ok: boolean; data: Record<string, unknown> }> => {
  try {
    const r = await fetch(url, { cache: 'no-store', ...init });
    return { ok: r.ok, data: await r.json().catch(() => ({})) as Record<string, unknown> };
  } catch { return { ok: false, data: {} }; }
};

/** つないだ印（つなぐたびに替わる） */
const stamp = () => Date.now().toString(36);

/** 開いている節と、つないでいる節の様子。saves：保存した回数（保存したあとで、つなぐ・読み直す） */
export function useContactForms(siteId: string | null, blocks: Block[], selectedId: string | null, saves: number): ContactForms {
  const [states, setStates] = useState<Record<string, ContactState>>({});
  const [again, setAgain] = useState(0);
  const want = blocks.filter((b) => b.type === 'contact' && (b.id === selectedId || formVia(b.data) === 'larubot')).map((b) => b.id).join('\n');
  useEffect(() => {
    if (!siteId || !want) return;
    let alive = true;
    const url = `/api/sites/${encodeURIComponent(siteId)}/form`;
    void (async () => {
      for (const id of want.split('\n')) {
        let r = await call(`${url}?block=${encodeURIComponent(id)}`);
        let error: string | undefined;
        // 保存した中身では、つないであるのに、フォームがまだ無い：ここで用意する
        if (r.ok && r.data.linked === true && !r.data.form && !r.data.unavailable) {
          const made = await call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ block: id }) });
          if (made.ok) r = made; else error = typeof made.data.error === 'string' ? made.data.error : 'LARUbot とつなげませんでした。';
        }
        if (!alive) return;
        if (r.ok) setStates((prev) => ({ ...prev, [id]: { ...(r.data as unknown as ContactState), ...(error ? { error } : {}) } }));
      }
    })();
    return () => { alive = false; };
  }, [siteId, want, saves, again]);
  return { states, retry: useCallback(() => setAgain((n) => n + 1), []) };
}

/** 完成像に出す見本の中身（節の番号 → フォーム）。いまの項目は LARUbot のもの、ボタンの文字と名前は、いま編集しているもの */
export function useFormSamples(blocks: Block[], forms: ContactForms): Record<string, Data> {
  return useMemo(() => {
    const out: Record<string, Data> = {};
    for (const b of blocks) {
      const f = b.type === 'contact' && formVia(b.data) === 'larubot' ? forms.states[b.id]?.form : null;
      if (f) out[b.id] = { ...f.definition, button: formButton(b.data as Data), ...(creditOff(b.data) ? {} : { credit: { text: 'フォーム by LARU', url: 'https://larubot.tokyo/' } }) };
    }
    return out;
  }, [blocks, forms.states]);
}

const short = (iso: string | null) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; };
const box = 'rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12px] leading-relaxed text-slate-600';
const go = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-[12px] font-bold text-sky-700 hover:border-sky-500';

export default function ContactDelivery({ siteId, block, state, meetings, saved, published, address, onData, onAddress, onRetry, onNote }: {
  siteId: string | null; block: Block; state: ContactState | undefined;
  /** 続けて選んでもらう打ち合わせ（LARUbot の日程調整のリンク） */
  meetings: MeetingState;
  /** 保存していない変更が無いか・公開しているか */
  saved: boolean; published: boolean;
  /** この画面で入れてある届け先（空なら、サーバーが決めた届け先を出す） */
  address: string;
  onData: (next: Data) => void; onAddress: () => void; onRetry: () => void; onNote: (text: string) => void;
}) {
  const data = block.data as Data, via = formVia(data), form = state?.form ?? null;
  // つなげる会社か、まだ分からない（読み込み中・保存していないサイト）ときは、いまの届け方だけを出す
  const can = !!state?.available || via === 'larubot';
  const choose = (next: 'mail' | 'larubot') => {
    if (next === via) return;
    if (next === 'larubot') { onData(linkContact(data, stamp())); return; }
    onData(unlinkContact(data, form?.items ?? null));
    if (form?.dropped.length) onNote(`「${form.dropped.join('」「')}」は、ふつうのフォームには入れられないので、外しました。「取り消す」で戻せます。`);
    else if (state?.unavailable) onNote('LARUbot で直した項目は、いま読めなかったので、写していません。');
  };
  return (
    <fieldset className="mb-5" data-contact-delivery>
      <legend className="mb-1.5 text-[13px] font-bold text-slate-700">届け方</legend>
      <div className="space-y-2">
        {([['mail', 'メールで受け取る（ふつうのフォーム）', VIA_HELP.mail], ['larubot', 'LARUbot とつなぐ', VIA_HELP.larubot]] as const).filter(([v]) => v === 'mail' || can).map(([v, label, help]) => (
          <label key={v} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${via === v ? 'border-sky-500 bg-sky-50' : 'border-slate-200 bg-white'}`}>
            <input type="radio" name={`via-${block.id}`} value={v} checked={via === v} onChange={() => choose(v)} className="mt-0.5 h-4 w-4 accent-sky-600" />
            <span><span className="block text-[13px] font-bold text-slate-800">{label}</span><span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">{help}</span></span>
          </label>
        ))}
      </div>
      {via === 'mail' && (address || state) && (
        <div className={`${box} mt-2 flex items-center justify-between gap-2`}>
          <span className="min-w-0 break-all">届け先：<b className="text-slate-800">{address || state?.notify || 'まだありません'}</b></span>
          <button type="button" className="min-h-11 flex-shrink-0 px-1 text-[12px] font-bold text-sky-700 underline" onClick={onAddress}>変える</button>
        </div>
      )}
      {via === 'mail' && !siteId && <p className="mt-2 text-[11px] text-slate-500">サイトを保存すると、「LARUbot とつなぐ」も選べます。</p>}
      {via === 'mail' && !!data.multiStep && !Array.isArray(data.items) && <p className="mt-2 text-[11px] text-slate-500">いまは、3 つの手順に分けた欄です。「入れてもらう項目」を直すと、1 枚の欄になります。</p>}
      {via === 'larubot' && (
        <div className="mt-2 space-y-2">
          <label className={`flex items-center gap-2 text-[13px] ${state?.paid ? 'cursor-pointer text-slate-700' : 'text-slate-400'}`}>
            <input type="checkbox" checked={creditOff(data)} disabled={!state?.paid} className="h-4 w-4 accent-sky-600"
              onChange={(e) => { const { hideCredit, ...rest } = data; void hideCredit; onData(e.target.checked ? { ...rest, hideCredit: true } : rest); }} />
            <span>フォームの下の「フォーム by LARU」を消す{state?.paid ? '' : '（有料プランの方が選べます）'}</span>
          </label>
          <div className={box} data-link-state={form ? 'on' : 'off'}>
            {form && saved ? (<>
              <p className="m-0"><b className="text-slate-800">LARUbot とつながっています。</b>{form.active ? '受け付けています。' : published ? '公開し直すと、受け付けが始まります。' : 'サイトを公開すると、受け付けが始まります。'}
                {form.receipts && (form.active || form.receipts.total > 0) && <> 届いた数は {form.receipts.total} 件{form.receipts.lastAt ? `（最後は ${short(form.receipts.lastAt)}）` : ''}です。</>}</p>
              <div className="mt-2 grid gap-2">
                {form.inboxUrl && <a className={go} href={form.inboxUrl} target="_blank" rel="noopener noreferrer">フォームの受付を見る</a>}
                {form.editUrl && <a className={go} href={form.editUrl} target="_blank" rel="noopener noreferrer">項目・自動のお返事などを直す</a>}
              </div>
            </>) : !saved ? <p className="m-0">保存すると、つながります。</p>
              : state?.error || state?.unavailable ? (<>
                <p className="m-0">{state.error ?? 'LARUbot とのつながりを、いま確かめられません。'} それまでは、ふつうのフォームで受け付けて、メールで届きます。</p>
                <button type="button" className={`${go} mt-2`} onClick={onRetry}>もう一度つなぐ</button>
              </>) : <p className="m-0">LARUbot とつないでいます…</p>}
          </div>
          <MeetingAfter id={block.id} data={data} state={meetings} onData={onData} />
          <p className="m-0 text-[11px] leading-relaxed text-slate-500">{VIA_HELP.note}</p>
        </div>
      )}
    </fieldset>
  );
}
