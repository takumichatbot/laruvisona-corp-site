"use client";
/* 写真素材（Unsplash）・いまのホームページの写真から選ぶ（制作スタジオの写真の欄）。アプリの「ほかの選び方」と同じ口を使う。2026-12-22 */
/* 選ぶ前の写真は、よその場所の URL のまま小さく見せるだけなので、通常の img を使う。 */
/* eslint-disable @next/next/no-img-element */
import { useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import "./photo-picker.css";

type Photo = { id: string; url: string; thumb: string; alt: string; credit?: string; credit_url?: string | null; track?: string | null };
type Answer = { photos?: Photo[]; more?: boolean; words?: string[]; query?: string; home?: string; from?: string; url?: string; error?: string };
const OFFLINE = "通信できませんでした。もう一度お試しください。";
async function ask(path: string, body?: unknown): Promise<Answer> {
  try {
    const res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const data = (await res.json().catch(() => ({}))) as Answer;
    return res.ok ? data : { error: res.status === 401 ? "ログインすると使えます。" : data.error || "読み込めませんでした。時間をおいてお試しください。" };
  } catch { return { error: OFFLINE }; }
}

export function PhotoPicker({ mode, industry, disabled, onPick }: {
  mode: "stock" | "site";
  industry?: string;
  disabled: boolean;
  onPick: (url: string) => void;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [words, setWords] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(1);
  const [home, setHome] = useState("https://unsplash.com/");
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const asked = useRef(0);
  const stock = mode === "stock";

  async function load(q: string, next = 1) {
    const turn = ++asked.current;
    setBusy("list");
    setError("");
    const a = stock
      ? await ask(`/api/images/unsplash?q=${encodeURIComponent(q)}&page=${next}${industry ? `&industry=${encodeURIComponent(industry)}` : ""}`)
      : await ask("/api/images/from-site", { url: q });
    if (turn !== asked.current) return;
    setBusy("");
    if (a.error) { setError(a.error); if (next === 1) setPhotos([]); return; }
    const got = a.photos ?? [];
    setPhotos((old) => (next === 1 ? got : [...old, ...got.filter((p) => !old.some((o) => o.id === p.id))]));
    setMore(a.more === true);
    setPage(next);
    setQuery(a.query ?? q);
    if (a.words) setWords(a.words);
    if (a.home) setHome(a.home);
    if (a.from) setFrom(a.from);
    if (!got.length && next === 1) setError("見つかりませんでした。ほかの言葉でお試しください。");
  }
  async function pick(p: Photo) {
    if (stock) {
      onPick(p.url);
      if (p.track) void ask("/api/images/unsplash", { track: p.track });
      return;
    }
    setBusy(p.id);
    setError("");
    const a = await ask("/api/images/from-site", { photo: p.url, from });
    setBusy("");
    if (a.url) onPick(a.url); else setError(a.error || "この写真を取り込めませんでした。");
  }

  return (
    <details onToggle={(e) => { if (stock && e.currentTarget.open && !photos.length && !busy) void load(""); }}>
      <summary>{stock ? "写真素材から選ぶ" : "いまのホームページの写真を使う"}</summary>
      <form className="se-photo-ask" onSubmit={(e) => { e.preventDefault(); if (text.trim() || stock) void load(text.trim()); }}>
        <input type={stock ? "search" : "url"} inputMode={stock ? "search" : "url"} value={text} disabled={disabled} onChange={(e) => setText(e.target.value.slice(0, 2000))}
          aria-label={stock ? "写真素材をさがす" : "ホームページの URL"} placeholder={stock ? "例: 美容室 明るい" : "https://example.com"} />
        <button type="submit" disabled={disabled || !!busy || (!stock && !text.trim())}>{stock ? "さがす" : "写真を見る"}</button>
      </form>
      {stock && words.length ? (
        <div className="se-photo-words">
          {words.map((w) => <button key={w} type="button" disabled={disabled} aria-pressed={query === w} onClick={() => { setText(w); void load(w); }}>{w}</button>)}
        </div>
      ) : null}
      {error ? <p className="se-image-error" role="status">{error}</p> : null}
      {busy === "list" ? <p className="se-image-note" role="status"><LoaderCircle size={13} className="se-spin" /> 読み込んでいます…</p> : null}
      {photos.length ? (
        <ul className="se-photo-grid">
          {photos.map((p, i) => (
            <li key={p.id}>
              <button type="button" disabled={disabled || !!busy} onClick={() => void pick(p)} aria-label={`写真 ${i + 1} を使う${p.credit ? `（撮影：${p.credit}）` : p.alt ? `（${p.alt}）` : ""}`}>
                <img src={p.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { const li = e.currentTarget.closest("li"); if (li) li.hidden = true; }} />
                {busy === p.id ? <span className="se-photo-busy"><LoaderCircle size={18} className="se-spin" /></span> : null}
              </button>
              {p.credit ? (p.credit_url ? <a href={p.credit_url} target="_blank" rel="noopener noreferrer">{p.credit}</a> : <span>{p.credit}</span>) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {more && !busy ? <button type="button" className="se-photo-more" onClick={() => void load(query, page + 1)}>もっと見る</button> : null}
      <p className="se-image-note">
        {stock ? <>写真は <a href={home} target="_blank" rel="noopener noreferrer">Unsplash</a> のものです。サイトに無料で使えます。</> : "ご自分のホームページの写真だけを使ってください。選んだ写真は、こちらに取り込みます。"}
      </p>
    </details>
  );
}
