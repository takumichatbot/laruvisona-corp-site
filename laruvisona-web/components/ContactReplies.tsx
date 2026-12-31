'use client';
import { useState } from 'react';
import { REPLY_STATUS, replyFailed, repliesOf } from '@/lib/contact-replies';
import { REPLY_LIMIT, replyTemplates, type ReplyTemplate } from '@/lib/reply-templates';

/**
 * 問い合わせへの返信（送る欄と、これまでに送った返信）。問い合わせの画面と、お客さまの画面で使う。2026-12-27
 * 送ると、お店の名前のメールがお客さまに届き、お客さまの返事は、ログイン中のメールアドレスに届く（app/api/crm/reply）。
 * 打ち込んだ文面は、送れなかったときも消さない。
 * 定型文は、サイトごとに 1 組（lib/reply-templates.ts）。アプリでも、ほかのスタッフでも、同じものを使う。
 */
export default function ContactReplies({ contact, site, onSent, onTemplates }: {
  contact: { id: string; name: string; email: string; extra_fields?: unknown };
  /** 定型文を出すとき：この問い合わせのサイト */
  site?: { id: string; settings_json?: unknown };
  onSent: (v: { extra_fields?: Record<string, unknown>; crm_status?: string }) => void;
  onTemplates?: (siteId: string, list: ReplyTemplate[]) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const replies = repliesOf(contact.extra_fields);
  const templates = site ? replyTemplates(site.settings_json) : [];
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setNote(null);
    try {
      const res = await fetch('/api/crm/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contactId: contact.id, message: text }) });
      const d = await res.json().catch(() => ({})) as { error?: string; extra_fields?: Record<string, unknown>; crm_status?: string };
      if (res.ok) { setText(''); setNote({ ok: true, text: '送りました' }); onSent(d); }
      else setNote({ ok: false, text: d.error || `送れませんでした（${res.status}）` });
    } catch {
      setNote({ ok: false, text: '送れませんでした。通信を確かめて、もう一度お試しください（文面は残してあります）' });
    } finally {
      setBusy(false);
    }
  };
  /** 定型文を足す・消す。保存できたときだけ、画面の札を入れ替える */
  const saveTemplate = async (change: { op: 'put'; label: string; body: string } | { op: 'drop'; label: string }, done: string) => {
    if (!site || saving) return false;
    setSaving(true); setNote(null);
    try {
      const res = await fetch(`/api/sites/${site.id}/replies`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
      const d = await res.json().catch(() => ({})) as { error?: string; templates?: ReplyTemplate[] };
      if (!res.ok || !d.templates) { setNote({ ok: false, text: d.error || '定型文を保存できませんでした。もう一度お試しください' }); return false; }
      onTemplates?.(site.id, d.templates); setNote({ ok: true, text: done });
      return true;
    } catch {
      setNote({ ok: false, text: '定型文を保存できませんでした。通信を確かめて、もう一度お試しください' });
      return false;
    } finally {
      setSaving(false);
    }
  };
  const keep = async () => { if (await saveTemplate({ op: 'put', label: name ?? '', body: text }, '定型文にしました')) setName(null); };
  const small = 'min-h-[36px] px-1 text-xs font-semibold text-sky-700 underline-offset-2 hover:underline disabled:opacity-40';
  return (
    <div className="space-y-3">
      {replies.length > 0 && (
        <ul className="space-y-2">
          {[...replies].reverse().map((r) => (
            <li key={r.at + r.id} className="rounded-lg bg-sky-50 px-3 py-2">
              <p className="text-[11px] text-gray-500">{new Date(r.at).toLocaleString('ja-JP')}{r.by && `・${r.by}`}
                {REPLY_STATUS[r.status] && <span className={replyFailed(r) ? 'font-semibold text-red-600' : ''}>・{REPLY_STATUS[r.status]}</span>}</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-800">{r.text}</p>
            </li>
          ))}
        </ul>
      )}
      {templates.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="定型文">
          {templates.map((t) => (editing ? (
            <button key={t.label} type="button" disabled={saving} onClick={() => void saveTemplate({ op: 'drop', label: t.label }, `「${t.label}」を消しました`)} aria-label={`定型文「${t.label}」を消す`}
              className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs text-red-700 hover:bg-red-100 disabled:opacity-40">{t.label}　×</button>
          ) : (
            <button key={t.label} type="button" title={t.body} onClick={() => setText((v) => (v.trim() ? `${v}\n${t.body}` : t.body))}
              className="rounded-full border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50">{t.label}</button>
          )))}
          {onTemplates && <button type="button" className={small} onClick={() => setEditing((v) => !v)}>{editing ? '終わる' : '定型文を消す'}</button>}
        </div>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={5000} aria-label="返信の文" placeholder={`${contact.name} 様への返信`}
        className="w-full resize-y rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 outline-none focus:border-sky-500" />
      {site && onTemplates && text.trim() && (name === null ? (
        <button type="button" className={small} onClick={() => { setName(''); setNote(null); }}>この文を定型文にする</button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={REPLY_LIMIT.label} autoFocus aria-label="定型文の名前" placeholder="名前（例：駐車場のご案内）"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void keep(); }}
            className="min-h-[40px] flex-1 rounded-lg border border-gray-200 px-3 text-sm text-gray-900 outline-none focus:border-sky-500" />
          <button type="button" disabled={saving} onClick={() => void keep()} className="min-h-[40px] rounded-lg border border-sky-600 px-3 text-xs font-bold text-sky-700 hover:bg-sky-50 disabled:opacity-40">{saving ? '保存しています…' : '保存する'}</button>
          <button type="button" className={small} onClick={() => setName(null)}>やめる</button>
        </div>
      ))}
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-600' : 'text-red-600'}`}>{note.text}</p>}
      <button type="button" onClick={send} disabled={busy || !text.trim()}
        className="w-full rounded-lg bg-sky-600 py-2.5 text-sm font-bold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40">
        {busy ? '送っています…' : `${contact.email} へ送る`}</button>
    </div>
  );
}
