"use client";
/*
  業種を選ぶ（制作スタジオの 1 つめの質問）。2026-12-30
  はじめは、使う人の多い 8 つ。「もっと見る」で、まとまりごとに全部。さがす欄は、名前・言い換え・読みで探す（lib/industries.ts。アプリと同じ）。
  一覧に無い仕事は、書いた言葉のまま作れる（other＋trade）。ブログを探している人には、専用の始め方を出す
*/
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Search, X } from "lucide-react";
import { ALL_INDUSTRIES, cleanTrade, groupedIndustries, industryOf, isBlogWord, OTHER_INDUSTRY, searchIndustries, topIndustries, type Industry } from "@/lib/industries";
import { BLOG_START } from "@/components/affiliate/Entry";

export function IndustryPick({ value, trade = "", onPick }: { value: string; trade?: string; onPick: (industry: string, trade: string) => void }) {
  const [q, setQ] = useState(""), [open, setOpen] = useState(false), id = useId();
  const word = cleanTrade(q), found = useMemo(() => searchIndustries(q), [q]), blog = isBlogWord(q);
  const own = value === OTHER_INDUSTRY && trade ? trade : "";
  // 長い一覧・さがした結果から選んだら、たたむ（次の欄がすぐ下に来る）。選んだ物を見える所へ出し、キーボードの位置もそこへ
  const root = useRef<HTMLFieldSetElement>(null), [folded, setFolded] = useState(0);
  const pick = (industry: string, text = "") => { onPick(industry, text); if (q || open) setFolded((n) => n + 1); setQ(""); setOpen(false); };
  useEffect(() => {
    if (!folded || !root.current) return;
    if (root.current.getBoundingClientRect().top < 0) root.current.scrollIntoView({ block: "start" });
    root.current.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, [folded]);
  const pill = (x: Industry) => (
    <button type="button" key={x.value} aria-pressed={value === x.value && !own} onClick={() => pick(x.value)}>{x.label}</button>
  );
  const mine = own ? <button type="button" aria-pressed="true" onClick={() => pick(OTHER_INDUSTRY, own)}>{own}</button> : null;
  const top = topIndustries(), now = industryOf(value);
  return (
    <fieldset className="ls-industry" ref={root}>
      <legend>どんなお仕事ですか</legend>
      <div className="ls-find">
        <Search size={15} aria-hidden="true" />
        <input
          type="search" value={q} maxLength={40} enterKeyHint="search" autoComplete="off"
          aria-label="業種をさがす" aria-describedby={`${id}-n`} placeholder="例：カフェ、エンジニア"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();   // ここで Enter を押しても、次の画面へは進めない（いちばん近い業種を選ぶ）
            if (found[0]) pick(found[0].value); else if (word && !blog) pick(OTHER_INDUSTRY, word);
          }}
        />
        {q && <button type="button" className="ls-find-clear" aria-label="さがす言葉を消す" onClick={() => setQ("")}><X size={14} /></button>}
      </div>
      <p id={`${id}-n`} className="sr-only" role="status">{word ? (found.length ? `${found.length} 件見つかりました` : "見つかりませんでした。書いた言葉のままで作れます") : ""}</p>
      {word ? (
        <>
          {blog && (
            <Link className="ls-blog ls-blog-hit" href={BLOG_START}>
              <span><strong>ブログ・アフィリエイトのサイトを作る</strong><small>お店や会社でなくても作れます。</small></span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
          <div className="ls-industry-pills">
            {found.map(pill)}
            {!blog && !found.some((x) => x.label === word) && <button type="button" className="ls-own" onClick={() => pick(OTHER_INDUSTRY, word)}>「{word}」で作る</button>}
          </div>
        </>
      ) : open ? (
        <div className="ls-groups">
          {mine && <div className="ls-industry-pills">{mine}</div>}
          {groupedIndustries().map((g) => (
            <div key={g.id} role="group" aria-label={g.label}>
              <p>{g.label}</p>
              <div className="ls-industry-pills">{g.items.map(pill)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="ls-industry-pills">
          {mine}
          {now && !own && !top.includes(now) && pill(now)}
          {top.map(pill)}
        </div>
      )}
      {!word && (
        <button type="button" className="ls-all" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "よく使う業種だけにする" : `もっと見る（全部で ${ALL_INDUSTRIES.length}）`}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      {!blog && (
        <Link className="ls-blog-line" href={BLOG_START}>
          お店や会社ではない方は<span>ブログ・アフィリエイトのサイト</span>
        </Link>
      )}
    </fieldset>
  );
}
