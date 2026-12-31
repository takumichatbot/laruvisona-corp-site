'use client';
/*
  押された所を、公開しているページの写しの上に重ねる（/laruHP/heatmap）。2026-12-31
  写しは /api/sites/[id]/page-view。スクリプトの動かない枠で開くので、ここで見ても、訪問の数は増えない。
  枠の中をスクロールすると、色も一緒に動く。右の一覧を押すと、その場所まで動く
*/
import { useCallback, useEffect, useRef, useState } from 'react';
import { heatParts, readPage, type HeatPart, type HeatPoint } from '@/lib/heat-parts';

export type Device = 'mobile' | 'desktop';
/** 枠の大きさ：よくある画面と同じにする（最初の画面の高さが、見た人と同じになるように） */
const SIZE: Record<Device, { w: number; h: number; spot: number }> = { mobile: { w: 390, h: 844, spot: 26 }, desktop: { w: 1280, h: 800, spot: 38 } };

/** 0〜255 の濃さ → 色（青 → 緑 → 黄 → 赤。薄い所は、下のページが透けて見える） */
let palette: Uint8ClampedArray | null = null;
function colors(): Uint8ClampedArray {
  if (palette) return palette;
  const c = document.createElement('canvas'); c.width = 256; c.height = 1;
  const x = c.getContext('2d')!, g = x.createLinearGradient(0, 0, 256, 0);
  for (const [at, color] of [[0, 'rgba(56,189,248,0)'], [0.12, 'rgba(56,189,248,.45)'], [0.4, 'rgba(34,197,94,.58)'], [0.65, 'rgba(250,204,21,.68)'], [0.85, 'rgba(249,115,22,.74)'], [1, 'rgba(220,38,38,.8)']] as const) g.addColorStop(at, color);
  x.fillStyle = g; x.fillRect(0, 0, 256, 1);
  return (palette = x.getImageData(0, 0, 256, 1).data);
}

export default function PageHeat({ html, device, points }: { html: string | null; device: Device; points: HeatPoint[] }) {
  const size = SIZE[device], box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [wide, setWide] = useState(0), [page, setPage] = useState<{ width: number; height: number } | null>(null), [parts, setParts] = useState<HeatPart[]>([]), [at, setAt] = useState<string | null>(null);
  const scale = wide ? Math.min(1, wide / size.w) : 0;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => setWide(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);

  /** 写しが出せないページは、上から下までを、枠の中に縮めて出す */
  const whole = html === null;
  const draw = useCallback(() => {
    const el = canvas.current;
    if (!el || (!whole && !page)) return;
    const top = whole ? 0 : frame.current?.contentWindow?.scrollY ?? 0, height = whole ? size.h : page!.height, width = whole ? size.w : page!.width;
    // 半分の細かさで描いて、広げる（スクロールしても重くならない）
    const w = Math.round(size.w / 2), h = Math.round(size.h / 2), r = size.spot / 2;
    el.width = w; el.height = h;
    const x = el.getContext('2d')!, cells = new Map<string, { x: number; y: number; n: number }>();
    let most = 1;
    for (const p of points) {
      const px = Math.round((p.x / 100) * width / 12), py = Math.round((p.y / 100) * height / 12), k = `${px},${py}`, c = cells.get(k);
      if (c) { c.n++; most = Math.max(most, c.n); } else cells.set(k, { x: (px * 12) / 2, y: (py * 12) / 2, n: 1 });
    }
    for (const c of cells.values()) {
      const y = c.y - top / 2;
      if (y < -r || y > h + r) continue;
      const g = x.createRadialGradient(c.x, y, 0, c.x, y, r);
      g.addColorStop(0, `rgba(0,0,0,${0.22 + 0.78 * (c.n / most) ** 0.7})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(c.x - r, y - r, r * 2, r * 2);
    }
    const img = x.getImageData(0, 0, w, h), d = img.data, col = colors();
    for (let i = 3; i < d.length; i += 4) { const a = d[i]; if (a) { d[i - 3] = col[a * 4]; d[i - 2] = col[a * 4 + 1]; d[i - 1] = col[a * 4 + 2]; d[i] = col[a * 4 + 3]; } }
    x.putImageData(img, 0, 0);
    const on = parts.find((p) => p.key === at);
    if (on) { x.strokeStyle = '#0369a1'; x.lineWidth = 2; x.strokeRect(on.box.x / 2 - 2, (on.box.y - top) / 2 - 2, on.box.w / 2 + 4, on.box.h / 2 + 4); }
  }, [at, page, parts, points, size, whole]);
  useEffect(() => { const t = requestAnimationFrame(draw); return () => cancelAnimationFrame(t); }, [draw]);
  // 枠の中のスクロールに合わせて、色を動かす
  useEffect(() => {
    const win = frame.current?.contentWindow;
    if (!win || !page) return;
    let t = 0;
    const move = () => { cancelAnimationFrame(t); t = requestAnimationFrame(draw); };
    win.addEventListener('scroll', move, { passive: true });
    return () => { cancelAnimationFrame(t); win.removeEventListener('scroll', move); };
  }, [draw, page]);

  const loaded = () => {
    const doc = frame.current?.contentDocument, win = frame.current?.contentWindow;
    if (!doc?.body || !win || !doc.body.childElementCount) return;
    const p = readPage(doc, win);
    setPage({ width: p.width, height: p.height }); setParts(heatParts(points, p)); setAt(null);
  };
  const show = (p: HeatPart) => { setAt(p.key); frame.current?.contentWindow?.scrollTo({ top: Math.max(0, p.box.y - size.h / 3), behavior: 'auto' }); };
  const most = parts[0]?.count ?? 1, list = parts.slice(0, 10);
  return (
    <div className={`grid items-start gap-5 ${device === 'mobile' ? 'md:grid-cols-[minmax(0,350px)_minmax(0,1fr)]' : ''}`}>
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-gray-100 px-4 py-3">
          <h2 className="text-sm font-bold text-gray-900">押された所</h2>
          <div className="flex items-center gap-2 text-xs text-gray-600"><span>少ない</span><span aria-hidden="true" className="h-2.5 w-20 rounded-full" style={{ background: 'linear-gradient(to right,#7dd3fc,#4ade80,#fde047,#fb923c,#dc2626)' }} /><span>多い</span></div>
        </div>
        <div ref={box} className="relative overflow-hidden bg-gray-50" style={{ height: size.h * (scale || (wide ? 1 : 0.8)) }}>
          <div className="absolute left-1/2 top-0 origin-top" style={{ width: size.w, height: size.h, transform: `translateX(-50%) scale(${scale || 1})`, visibility: scale ? 'visible' : 'hidden' }}>
            {html !== null && <iframe ref={frame} title="公開しているページ" srcDoc={html} sandbox="allow-same-origin" onLoad={loaded} style={{ width: size.w, height: size.h, border: 0, background: '#fff' }} />}
            {whole && <div className="absolute inset-0 bg-white" />}
            <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ width: size.w, height: size.h }} />
          </div>
        </div>
        <p className="border-t border-gray-100 px-4 py-3 text-xs leading-relaxed text-gray-600">{whole ? '記事・ショップなどのページは、写しを出せないので、押された位置だけを出します（ページの上から下までを、この枠に縮めています）。' : '枠の中は、上下に動かせます。ここで見ても、訪問の数は増えません。'}</p>
      </section>
      {!whole && (
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" data-testid="heat-parts">
          <h2 className="text-sm font-bold text-gray-900">よく押された順</h2>
          {!points.length ? <p className="mt-3 text-sm leading-relaxed text-gray-600">この 30 日は、{device === 'mobile' ? 'スマートフォン' : 'パソコン'}で押された記録がありません。</p>
            : !list.length ? <p className="mt-3 text-sm text-gray-600">数えています…</p> : (
              <ol className="mt-3 space-y-1">
                {list.map((p, i) => (
                  <li key={p.key}>
                    <button type="button" onClick={() => show(p)} aria-pressed={at === p.key} className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${at === p.key ? 'bg-sky-50' : 'hover:bg-gray-50'}`}>
                      <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 text-sm font-semibold text-gray-900"><span className="mr-2 text-xs font-bold text-gray-500">{i + 1}</span>{p.label}</span><b className="whitespace-nowrap text-sm text-gray-900">{p.count.toLocaleString()} 回</b></span>
                      <span className="mt-0.5 block text-xs text-gray-600">{p.where}</span>
                      <span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-full bg-gray-100"><span className={`block h-1.5 rounded-full ${p.link ? 'bg-sky-500' : 'bg-gray-400'}`} style={{ width: `${(p.count / most) * 100}%` }} /></span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          {list.some((p) => !p.link) && <p className="mt-3 rounded-xl bg-gray-50 px-4 py-3 text-xs leading-relaxed text-gray-700">「押せない所」が多く押されているときは、そこにボタンやリンクがあると思われています。制作スタジオで、近くにボタンを置いてみてください。</p>}
        </section>
      )}
    </div>
  );
}
