'use client';
import { useEffect, useState } from 'react';
import { translateWord, type SiteWords as Words } from '@/lib/site-words-run';

/*
  訳したページ（?lang=）で、部品があとから出す言葉も、その言葉にする（言葉の表は lib/site-words.ts）。2026-12-27
  ・文の節の中身と、欄の見本・読み上げの名前などの属性だけを書き替える（要素の作りは変えない＝画面の動きには触らない）
  ・予約・ショップのページへのリンクに、言葉を引き継ぐ
  ・支払いから戻ってきたときなど、URL から言葉が落ちたら、同じタブで見ていた言葉に戻す
  ・言葉の行き来：訳したページのいちばん下に、ほかの言葉へのリンク。日本語のページでは、ブラウザの言葉が日本語でない人にだけ、
    その言葉のページがあることを上に小さく出す（日本語のお客さまの見た目は変わらない）
  words が無い（日本語のページ）ときは、何も書き替えない
*/
/** 言葉の名前（その言葉で書く） */
export const LANG_NAMES: Record<string, string> = { ja: '日本語', en: 'English', zh: '中文', ko: '한국어' };
const OFFER: Record<string, [string, string]> = { en: ['View this page in English', 'Close'], zh: ['查看中文页面', '关闭'], ko: ['한국어로 보기', '닫기'] };
/** ブラウザの言葉の順に見て、勧める言葉。日本語が先にあれば出さない。訳していない言葉の人には、英語があれば英語 */
export function offerLang(wants: readonly string[], langs: string[]): string | null {
  for (const w of wants) {
    const l = w.toLowerCase().split('-')[0];
    if (l === 'ja') return null;
    if (langs.includes(l)) return l;
  }
  return wants.length && langs.includes('en') ? 'en' : null;
}
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'aria-roledescription'] as const;
const KEY = 'lhp-lang';
const SKIP = /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/;
const CARRY = /\/(?:reserve|shop)(?=$|[?#])|\/api\/hp\/scheduling\/link\?/;
const session = { get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } }, set: (v: string | null) => { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch { /* 覚えられなくても、表示はできる */ } } };

export default function SiteWords({ words, langs, keep = false }: { words: Words | null; /** このサイトで訳してある言葉 */ langs: string[]; /** URL に言葉が無くても、見ていた言葉に戻すページ（予約） */ keep?: boolean }) {
  const [offer, setOffer] = useState<string | null>(null);
  useEffect(() => {
    if (words || session.get()) return;
    try { if (sessionStorage.getItem(`${KEY}-no`)) return; } catch { /* 毎回出しても、困らない */ }
    const id = window.setTimeout(() => setOffer(offerLang(navigator.languages ?? [navigator.language], langs)), 600);
    return () => window.clearTimeout(id);
  }, [words, langs]);
  useEffect(() => {
    if (!words) {
      const url = new URL(location.href), was = session.get();
      if (was && langs.includes(was) && !url.searchParams.has('lang') && (keep || url.searchParams.has('payment'))) { url.searchParams.set('lang', was); location.replace(url.href); }
      else if (!keep) session.set(null);   // 日本語のページを自分で開いた
      return;
    }
    session.set(words.lang);
    document.documentElement.lang = words.html;
    const textNode = (n: Text) => {
      const now = n.nodeValue ?? '', hit = n.parentElement && !SKIP.test(n.parentElement.tagName) ? translateWord(words, now) : null;
      if (hit === null) return;
      // 前後の空白は、訳の側に入れてあるときだけ、訳のものを使う（「60」「分」のように、並べて出すものがあるため）
      const next = (/^\s/.test(hit) ? '' : /^\s*/.exec(now)![0]) + hit + (/\s$/.test(hit) ? '' : /\s*$/.exec(now)![0]);
      if (next !== now) n.nodeValue = next;
    };
    const element = (e: Element) => {
      for (const a of ATTRS) { const v = e.getAttribute(a), hit = v ? translateWord(words, v, true) : null; if (hit !== null && hit !== v) e.setAttribute(a, hit); }
      if (e.tagName === 'A') {
        const href = e.getAttribute('href') ?? '';
        if (CARRY.test(href) && !/[?&]lang=/.test(href)) { const [path, hash] = href.split('#'); e.setAttribute('href', `${path}${path.includes('?') ? '&' : '?'}lang=${words.lang}${hash === undefined ? '' : `#${hash}`}`); }
      }
    };
    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) return textNode(root as Text);
      if (root.nodeType !== Node.ELEMENT_NODE || SKIP.test((root as Element).tagName)) return;
      element(root as Element);
      const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const n = w.currentNode; if (n.nodeType === Node.TEXT_NODE) textNode(n as Text); else element(n as Element); }
    };
    const title = translateWord(words, document.title); if (title) document.title = title;
    walk(document.body);
    const watch = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') textNode(m.target as Text);
        else element(m.target as Element);
      }
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, 'href'] });
    return () => watch.disconnect();
  }, [words, langs, keep]);

  if (words) {
    const link = { color: 'inherit', padding: '10px 8px', display: 'inline-block' };
    // # から後（予約の確認の鍵・ページの中の場所）は、言葉を替えても残す
    const keepHash = (e: { currentTarget: HTMLAnchorElement }, q: string) => { e.currentTarget.href = `${location.pathname}${q}${location.hash}`; };
    return (
      <nav aria-label="Language" data-lhp-langs="" style={{ textAlign: 'center', padding: '14px 16px calc(14px + var(--lhp-cookie-h, 0px))', fontSize: 14, lineHeight: 1.6, color: '#475569', background: '#fff' }}>
        <a href="?" hrefLang="ja" lang="ja" style={link} onClick={(e) => { session.set(null); keepHash(e, ''); }}>日本語</a>
        {langs.map((l) => (l === words.lang ? <span key={l} aria-current="true" style={{ ...link, fontWeight: 700 }}>{LANG_NAMES[l]}</span> : <a key={l} href={`?lang=${l}`} hrefLang={l} lang={l} style={link} onClick={(e) => keepHash(e, `?lang=${l}`)}>{LANG_NAMES[l]}</a>))}
      </nav>
    );
  }
  if (!offer) return null;
  return (
    <div role="region" aria-label="Language" lang={offer} data-lhp-lang-offer="" style={{ position: 'fixed', top: 'calc(12px + env(safe-area-inset-top))', left: '50%', transform: 'translateX(-50%)', zIndex: 9998, display: 'flex', alignItems: 'center', maxWidth: 'calc(100vw - 24px)', background: '#111827', color: '#fff', borderRadius: 999, boxShadow: '0 8px 24px rgba(0,0,0,.25)', fontSize: 14, whiteSpace: 'nowrap' }}>
      <a href={`?lang=${offer}`} hrefLang={offer} style={{ color: '#fff', padding: '12px 4px 12px 18px', fontWeight: 700, textDecoration: 'none' }}>{OFFER[offer][0]}</a>
      <button type="button" aria-label={OFFER[offer][1]} onClick={() => { setOffer(null); try { sessionStorage.setItem(`${KEY}-no`, '1'); } catch { /* この回だけ閉じる */ } }} style={{ minWidth: 44, minHeight: 44, border: 0, background: 'none', color: '#fff', fontSize: 20, lineHeight: 1, cursor: 'pointer' }}>×</button>
    </div>
  );
}
