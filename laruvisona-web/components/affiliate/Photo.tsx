'use client';
/* 写真を 1 枚えらぶ：端末から・AI で作る・写真素材から。上げる先は、制作スタジオと同じ（/api/images/upload・/api/ai/image）。2026-12-28 */
/* 選んだ写真を、そのままの URL で確かめるので、通常の img を使う */
/* eslint-disable @next/next/no-img-element */
import { useRef, useState } from 'react';
import { PhotoPicker } from '@/components/studio/PhotoPicker';
import { photoFor } from '@/lib/photo-sizes';
import { Err, s, send } from './kit';
import p from './photo.module.css';

export function Photo({ value, onChange, label = '写真', help, tall }: { value: string; onChange: (url: string) => void; label?: string; help?: string; tall?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [wish, setWish] = useState(''), [link, setLink] = useState('');
  async function upload(file: File) {
    setError('');
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type)) { setError('JPEG・PNG・WebP の写真を選んでください（iPhone の HEIC は、写真アプリで JPEG にできます）。'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('写真は 10MB までです。'); return; }
    setBusy('写真を入れています');
    try {
      const data = new FormData(); data.append('file', file);
      const res = await fetch('/api/images/upload', { method: 'POST', body: data }), r = await res.json().catch(() => ({})) as { url?: string; error?: string };
      if (res.ok && r.url && /^https?:\/\//.test(r.url)) onChange(r.url); else setError(r.error || '写真を入れられませんでした。');
    } catch { setError('通信できませんでした。もう一度お試しください。'); }
    setBusy('');
  }
  async function make() {
    if (!wish.trim()) { setError('どんな写真がほしいかを、1 行で書いてください。'); return; }
    setError(''); setBusy('写真を作っています（10〜30 秒）');
    const r = await send<{ url?: string }>('/api/ai/image', { prompt: wish.trim() });
    if (r.ok && r.data.url) onChange(r.data.url); else setError(r.ok ? '写真を受け取れませんでした。' : r.error);
    setBusy('');
  }
  return (
    <div className={p.photo}>
      <span className={s.lab}>{label}</span>
      <button type="button" className={`${p.pick}${tall ? ` ${p.tall}` : ''}`} disabled={!!busy} onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void upload(f); }}>
        {value ? <img src={photoFor(value, 640)} alt="選んだ写真" /> : <span className={p.none} aria-hidden="true">＋</span>}
        <b>{busy ? <><span className={s.busy} aria-hidden="true" /> {busy}</> : value ? '写真を替える' : '写真を選ぶ'}</b>
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" aria-label={`${label}のファイル`} className={s.sr} tabIndex={-1} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
      {help && <p className={s.help}>{help}</p>}
      <Err text={error} />
      <div className={p.more}>
        {value && <button type="button" className={`${s.b3} ${s.bad}`} onClick={() => onChange('')}>写真を外す</button>}
        <details>
          <summary>AI で作る</summary>
          <div className={p.wish}><input className={s.in} value={wish} maxLength={200} aria-label="どんな写真がほしいか" placeholder="例：木の机の上の、白い湯のみ" onChange={(e) => setWish(e.target.value)} /><button type="button" className={s.b2} disabled={!!busy} onClick={() => void make()}>作る</button></div>
          <p className={s.help}>雰囲気の写真に使ってください。すすめる商品そのものは、自分で撮った写真がいちばん伝わります（AI の写真を、実物のように見せることはできません）。</p>
        </details>
        <PhotoPicker mode="stock" disabled={!!busy} onPick={onChange} />
        <PhotoPicker mode="site" disabled={!!busy} onPick={onChange} />
        <details>
          <summary>画像の URL を使う</summary>
          <div className={p.wish}><input className={s.in} type="url" inputMode="url" value={link} aria-label="画像の URL" placeholder="https://…" onChange={(e) => setLink(e.target.value)} /><button type="button" className={s.b2} disabled={!/^https:\/\/[^\s"'<>]+$/.test(link.trim())} onClick={() => { onChange(link.trim()); setLink(''); }}>使う</button></div>
          <p className={s.help}>自分の写真か、使ってよいと分かっている写真だけにしてください。</p>
        </details>
      </div>
    </div>
  );
}
