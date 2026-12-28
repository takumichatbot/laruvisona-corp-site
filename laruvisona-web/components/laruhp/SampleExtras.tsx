'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SAMPLE_AD_EVENT, SAMPLE_SENT_EVENT } from '@/lib/samples/stub';
import './sample-extras.css';

/*
  業種別の見本のサイトに付く 4 つ。2026-12-28
  ・札：LARU HP の見本で、実在のお店ではないこと（いつも出す。× で小さくするだけで、消えない）
  ・チャットの見本：決まった質問に、決まった答えを返す。AI が答えているように見せない（いちばん下に、そう書く）
  ・送ったあとの断り：フォームを押しても、どこにも送っていないこと（lib/samples/stub.ts）
  ・広告のリンクを押したあとの断り：見本なので、お店のページは開かないこと
*/
type Talk = { q: string; a: string; href?: string; toText?: string; keys: string[] };
type Look = { accent: string; onAccent: string; bg: string; ink: string; line: string };
type Line = { me: boolean; text: string; href?: string; toText?: string };

const T = {
  ja: { tag: 'LARU HP の見本', note: '実在のお店ではありません', all: '見本の一覧', open: '質問する', title: 'お問い合わせ', close: '閉じる', ph: '質問を書く', send: '送る', sent: '見本なので、実際には送られていません。', ad: '見本なので、お店のページは開きません。', foot: '見本のチャットです。決まった質問にだけお答えします。', other: 'これは見本なので、上の質問にだけお答えしています。\n実際のサイトでは、書いた言葉のまま AI がお答えし、分からないことはお店の人につなぎます。', small: '見本の説明を出す' },
  en: { tag: 'LARU HP sample site', note: 'Not a real business', all: 'All samples', open: 'Ask us', title: 'Questions', close: 'Close', ph: 'Type a question', send: 'Send', sent: 'This is a sample. Nothing was actually sent.', ad: 'This is a sample, so the shop page does not open.', foot: 'Sample chat. It only answers preset questions.', other: 'This is a sample, so it only answers the questions above.\nOn a real site, AI replies to whatever you write and passes you to a person when needed.', small: 'About this sample' },
  zh: { tag: 'LARU HP 样本网站', note: '并非真实店铺', all: '所有样本', open: '咨询', title: '咨询', close: '关闭', ph: '输入问题', send: '发送', sent: '这是样本，实际上并未发送。', ad: '这是样本，不会打开店铺页面。', foot: '样本聊天，仅回答预设的问题。', other: '这是样本，只能回答以上问题。\n在实际网站上，AI 会直接回答您的提问，遇到无法解答的问题会转接给店员。', small: '关于此样本' },
  ko: { tag: 'LARU HP 견본', note: '실제 매장이 아닙니다', all: '견본 목록', open: '문의하기', title: '문의', close: '닫기', ph: '질문을 입력하세요', send: '보내기', sent: '견본이라 실제로 전송되지는 않았습니다.', ad: '견본이라 매장 페이지는 열리지 않습니다.', foot: '견본 채팅입니다. 정해진 질문에만 답합니다.', other: '견본이라 위의 질문에만 답하고 있습니다.\n실제 사이트에서는 AI가 쓰신 내용에 바로 답하고, 모르는 것은 직원에게 연결합니다.', small: '견본 안내 보기' },
} as const;

const never = () => () => {};
/** 自分で書いた言葉に近い、決まった質問 */
export function pickTalk(talks: Talk[], text: string): Talk | null {
  const t = text.toLowerCase().trim();
  if (!t) return null;
  return talks.find((x) => x.q.toLowerCase() === t) ?? talks.map((x) => ({ x, n: x.keys.filter((k) => t.includes(k.toLowerCase())).length })).filter((r) => r.n).sort((a, b) => b.n - a.n)[0]?.x ?? null;
}

export default function SampleExtras({ name, note, lang, chat, look, make }: { name: string; /** この見本と同じ形で作りはじめる所（制作スタジオ）。無い見本もある */ make?: string | null; /** 札の断り（書かなければ「実在のお店ではありません」） */ note?: string; lang: 'en' | 'zh' | 'ko' | null; chat: { hello: string; talks: Talk[] } | null; look: Look }) {
  const t = T[lang ?? 'ja'];
  const [open, setOpen] = useState(false), [lines, setLines] = useState<Line[]>([]), [busy, setBusy] = useState(false), [text, setText] = useState('');
  const [toast, setToast] = useState(''), [small, setSmall] = useState(false);
  // 一覧のページ（/demo）の額の中に出ているときは、札を出さない（一覧のほうに書いてある）
  const alone = useSyncExternalStore(never, () => window.top === window.self, () => false);
  const log = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null), timer = useRef(0);

  useEffect(() => {
    let id = 0;
    const show = (text: string) => { setToast(text); window.clearTimeout(id); id = window.setTimeout(() => setToast(''), 7000); };
    const sent = () => show(t.sent), ad = () => show(t.ad);
    window.addEventListener(SAMPLE_SENT_EVENT, sent); window.addEventListener(SAMPLE_AD_EVENT, ad);
    return () => { window.removeEventListener(SAMPLE_SENT_EVENT, sent); window.removeEventListener(SAMPLE_AD_EVENT, ad); window.clearTimeout(id); };
  }, [t]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { const el = log.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }, [lines, busy]);
  const close = useCallback(() => { setOpen(false); window.setTimeout(() => opener.current?.focus(), 0); }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, close]);

  const ask = (q: string) => {
    if (!chat || busy || !q.trim()) return;
    const hit = pickTalk(chat.talks, q);
    setText(''); setBusy(true);
    setLines((l) => [...l, { me: true, text: q.trim() }]);
    timer.current = window.setTimeout(() => {
      setLines((l) => [...l, hit ? { me: false, text: hit.a, href: hit.href, toText: hit.toText } : { me: false, text: t.other }]);
      setBusy(false);
    }, 750);
  };
  const asked = new Set(lines.filter((l) => l.me).map((l) => l.text));
  const rest = (chat?.talks ?? []).filter((x) => !asked.has(x.q));
  const vars = { '--sx-accent': look.accent, '--sx-on': look.onAccent, '--sx-bg': look.bg, '--sx-ink': look.ink, '--sx-line': look.line } as React.CSSProperties;

  return (
    <div className="sx" style={vars} lang={lang ?? 'ja'}>
      {alone && <aside className={`sx-tag${small ? ' sx-tag-small' : ''}`} aria-label={t.tag}>
        {small ? <button type="button" onClick={() => setSmall(false)} aria-label={t.small}>{t.tag}</button> : <>
          <p><b>{t.tag}</b><span>{(!lang && note) || t.note}</span></p>
          <a href="https://laruhp.com/demo" className={make && !lang ? 'sx-all' : undefined}>{t.all}</a>
          {make && !lang && <a href={make} className="sx-make">この形で作る</a>}
          <button type="button" className="sx-x" onClick={() => setSmall(true)} aria-label={t.close}>×</button>
        </>}
      </aside>}
      {toast && <p className="sx-toast" role="status">{toast}</p>}
      {chat && !open && (
        <button ref={opener} type="button" className="sx-open" onClick={() => { setOpen(true); window.setTimeout(() => input.current?.focus({ preventScroll: true }), 50); }}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11H10l-4 4v-4H4z" /></svg>
          <span>{t.open}</span>
        </button>
      )}
      {chat && open && (
        <section className="sx-chat" role="dialog" aria-label={`${name} ${t.title}`}>
          <header><b>{name}</b><button type="button" className="sx-x" onClick={close} aria-label={t.close}>×</button></header>
          <div ref={log} className="sx-log" role="log" aria-live="polite">
            <p className="sx-line">{chat.hello}</p>
            {lines.map((l, i) => (
              <p key={i} className={`sx-line${l.me ? ' sx-me' : ''}`}>{l.text}{l.href && <a href={l.href}>{l.toText}</a>}</p>
            ))}
            {busy && <p className="sx-line sx-busy" aria-hidden="true"><i /><i /><i /></p>}
            {!busy && rest.length > 0 && <div className="sx-asks">{rest.map((x) => <button key={x.q} type="button" onClick={() => ask(x.q)}>{x.q}</button>)}</div>}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.ph} aria-label={t.ph} maxLength={200} />
            <button type="submit" disabled={busy || !text.trim()}>{t.send}</button>
          </form>
          <p className="sx-foot">{t.foot}</p>
        </section>
      )}
    </div>
  );
}
