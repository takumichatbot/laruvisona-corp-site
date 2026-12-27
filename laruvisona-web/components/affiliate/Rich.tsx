'use client';
/*
  文を書く欄 1 つ（段落・見出し・箇条書き）。太字やリンクは、印ではなく、見えるまま書ける。2026-12-28
  ・中身は React に描かせない（1 文字ごとに描き直すと、日本語の変換と、文字の位置がこわれる）。外から替わったときだけ、作り直す
  ・改行・はじめの所での削除・貼り付けは、呼んだ側（PostEditor）が決める
*/
import { useEffect, useLayoutEffect, useRef } from 'react';
import { drawText, readDom, selected } from '@/lib/post-dom';
import { printInline } from '@/lib/post-inline';
import type { TextBlock } from '@/lib/post-blocks';

export type Range = { from: number; to: number };
export function Rich({ b, cls, hold, label, onText, onEnter, onBack, onKey, onPaste, onFocus, setRef }: {
  b: TextBlock; cls: string; hold: string; label: string;
  onText: (text: string) => void; onEnter: (r: Range, soft: boolean) => void; onBack: () => boolean; onKey: (ev: React.KeyboardEvent<HTMLElement>, r: Range | null) => void;
  onPaste: (ev: React.ClipboardEvent<HTMLElement>, r: Range) => void; onFocus: () => void; setRef: (el: HTMLElement | null) => void;
}) {
  const ref = useRef<HTMLElement | null>(null), shown = useRef(''), shift = useRef(false), list = b.k === 'ul' || b.k === 'ol', Tag = (list ? b.k : 'div') as 'div', now = useRef({ onEnter, onBack, b });
  useEffect(() => { now.current = { onEnter, onBack, b }; });
  useLayoutEffect(() => {
    const el = ref.current, key = `${b.k}\n${b.text}`;
    if (!el || shown.current === key) return;
    el.innerHTML = drawText(b.text, list); shown.current = key;
  }, [b.k, b.text, list]);
  // 見えるままの文字だけを受け取る形（飾りは、こちらで付ける）。使えないブラウザでは、ふつうの形で受けて、読むときにそろえる
  useLayoutEffect(() => { const el = ref.current; if (!el) return; try { el.contentEditable = 'plaintext-only'; } catch { el.contentEditable = 'true'; } if (el.contentEditable === 'inherit') el.contentEditable = 'true'; }, [Tag]);
  // 改行：変換を決めるための Enter では動かないように、「改行を入れる」という知らせのほうで受ける
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = (ev: InputEvent) => {
      if (ev.inputType === 'insertParagraph' || ev.inputType === 'insertLineBreak') { if (ev.isComposing) return; const r = selected(el); ev.preventDefault(); if (r) now.current.onEnter(r, shift.current); return; }
      if (ev.inputType === 'deleteContentBackward' && !ev.isComposing) { const r = selected(el); if (r && r.from === 0 && r.to === 0 && now.current.onBack()) ev.preventDefault(); return; }
      if (/^format/.test(ev.inputType)) ev.preventDefault();
    };
    el.addEventListener('beforeinput', before);
    return () => el.removeEventListener('beforeinput', before);
  }, [Tag]);
  const read = () => {
    const el = ref.current!, text = printInline(readDom(el).runs);
    if (!text && el.childNodes.length) { el.innerHTML = drawText('', list); if (list) { const s = window.getSelection(), li = el.firstChild; if (li) { const r = document.createRange(); r.setStart(li, 0); s?.removeAllRanges(); s?.addRange(r); } } }
    shown.current = `${b.k}\n${text}`;
    onText(text);
  };
  return <Tag ref={(el: HTMLElement | null) => { ref.current = el; setRef(el); }} className={`${cls}${b.text ? '' : ' is-empty'}`} role="textbox" aria-multiline="true" aria-label={label} data-hold={hold} spellCheck suppressContentEditableWarning
    onInput={read} onFocus={onFocus} onPaste={(ev: React.ClipboardEvent<HTMLElement>) => onPaste(ev, selected(ref.current!) ?? { from: 0, to: 0 })}
    onKeyDown={(ev: React.KeyboardEvent<HTMLElement>) => { shift.current = ev.shiftKey; if (ev.nativeEvent.isComposing || ev.keyCode === 229) return; const r = selected(ref.current!); if (ev.key === 'Backspace' && r && r.from === 0 && r.to === 0 && onBack()) { ev.preventDefault(); return; } onKey(ev, r); }}
    onDrop={(ev: React.DragEvent) => ev.preventDefault()} />;
}
