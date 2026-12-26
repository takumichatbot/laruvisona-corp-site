'use client';
import { useState } from 'react';
import { REPLY_STATUS, replyFailed, repliesOf } from '@/lib/contact-replies';

/**
 * 問い合わせへの返信（送る欄と、これまでに送った返信）。問い合わせの画面と、CRM の画面で使う。2026-12-27
 * 送ると、お店の名前のメールがお客さまに届き、お客さまの返事は、ログイン中のメールアドレスに届く（app/api/crm/reply）。
 * 打ち込んだ文面は、送れなかったときも消さない。
 */
export default function ContactReplies({ contact, templates = [], onSent }: {
  contact: { id: string; name: string; email: string; extra_fields?: unknown };
  templates?: Array<{ label: string; body: string }>;
  onSent: (v: { extra_fields?: Record<string, unknown>; crm_status?: string }) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const replies = repliesOf(contact.extra_fields);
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
        <div className="flex flex-wrap gap-1.5">
          {templates.map((t) => (
            <button key={t.label} type="button" onClick={() => setText((v) => (v.trim() ? `${v}\n${t.body}` : t.body))}
              className="rounded-full border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50">{t.label}</button>
          ))}
        </div>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={5000} aria-label="返信の文" placeholder={`${contact.name} 様への返信`}
        className="w-full resize-y rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 outline-none focus:border-sky-500" />
      {note && <p role={note.ok ? 'status' : 'alert'} className={`text-xs ${note.ok ? 'text-emerald-600' : 'text-red-600'}`}>{note.text}</p>}
      <button type="button" onClick={send} disabled={busy || !text.trim()}
        className="w-full rounded-lg bg-sky-600 py-2.5 text-sm font-bold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40">
        {busy ? '送っています…' : `${contact.email} へ送る`}</button>
    </div>
  );
}
