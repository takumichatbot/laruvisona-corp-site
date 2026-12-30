'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarClock, Clock3, Inbox, Mail, Sparkles } from 'lucide-react';
import AppShell from '@/components/laruhp/AppShell';
import ContactReplies from '@/components/ContactReplies';
import RosterCard from '@/components/RosterCard';
import { customerItems, followAt, followDay, followOver } from '@/lib/contact-contract';
import { linkedInbox } from '@/lib/site-form';

type CrmStatus = 'new' | 'in_progress' | 'done' | 'lost';

interface Contact {
  id: string;
  site_id: string;
  type: 'contact' | 'booking';
  name: string;
  email: string;
  phone: string | null;
  message: string | null;
  read: boolean;
  created_at: string;
  crm_status?: CrmStatus | null;
  crm_tags?: string[] | null;
  crm_note?: string | null;
  crm_followup_at?: string | null;
  extra_fields?: Record<string, string> | null;
  /** 「お客さま」の名簿での番号。付いている問い合わせでは、タグ・メモ・連絡する日を名簿で見る（ここには出さない。lib/roster.ts） */
  roster?: string;
}
/** 連絡する日を過ぎている（名簿に移した分は、名簿が知らせる） */
const late = (c: Contact) => !c.roster && followOver(c);

interface Site { id: string; name: string; settings_json?: unknown }

const STATUS_CONFIG: Record<CrmStatus, { label: string; color: string; bg: string }> = {
  new:         { label: '新規',   color: 'text-blue-600',   bg: 'bg-blue-50 border-blue-200' },
  in_progress: { label: '対応中', color: 'text-amber-600',  bg: 'bg-amber-50 border-amber-200' },
  done:        { label: '完了',   color: 'text-green-600',  bg: 'bg-green-50 border-green-200' },
  lost:        { label: '失注',   color: 'text-gray-400',   bg: 'bg-gray-50 border-gray-200' },
};

const PRESET_TAGS = ['見込み客', '既存顧客', 'VIP', '要フォロー', 'クレーム', '提携候補'];

const DEFAULT_REPLY_TEMPLATES = [
  { id: '1', label: '初回返信', body: 'お問い合わせいただきありがとうございます。内容を確認しご連絡いたします。' },
  { id: '2', label: '予約確定', body: 'ご予約いただきありがとうございます。日時を確定しました。ご不明な点はお気軽にご連絡ください。' },
  { id: '3', label: 'フォロー', body: '先日はお問い合わせいただきありがとうございました。その後いかがでしょうか？' },
];
const REPLY_TEMPLATES_KEY = 'laruHP_contacts_reply_templates';

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'たった今';
  if (mins < 60) return `${mins}分前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}日前`;
  return new Date(dateStr).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' });
}


/* 配信まわりのキーを、届いたかどうかが分かる言葉にする。
   以前は owner_email_status / not_configured のまま画面に並んでいて、
   「通知が出ていない」ことに気づけなかった。 */
const EXTRA_LABEL: Record<string, string> = {
  owner_email_status: 'お店への通知メール',
  customer_email_status: 'お客さまへの自動返信',
  line_status: 'LINE通知',
  notification_at: '通知を試みた時刻',
};
const EXTRA_VALUE: Record<string, string> = {
  // 2026-09-17: 「送信しました」としか出していなかった。
  // 実際には店主あての通知が2回とも届いていないのに、画面は成功に見えていた。
  // **出せるのは「受け付けられた」までで、届いたかは別。** 言葉を分ける。
  accepted: '送信を受け付けました（到着は未確認）',
  delivered: '届きました',
  bounced: '届きませんでした（宛先から戻ってきました）',
  complained: '迷惑メール扱いにされました',
  sent: '送信しました',
  success: '送信を受け付けました（到着は未確認）',
  failed: '送信できませんでした',
  not_configured: '未設定のため送信していません',
  skipped: '送信対象外',
};

/** 追加の項目の値。時刻は、読める形にする（ISO の文字のまま出ていた） */
const extraText = (key: string, value: unknown): string => {
  const v = String(value);
  if (key.endsWith('_at') && !Number.isNaN(Date.parse(v))) return new Date(v).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return EXTRA_VALUE[v] ?? v;
};

function deliveryWarning(extra: Record<string, string> | null | undefined): string {
  if (!extra) return '';
  const keys = ['owner_email_status', 'customer_email_status'];
  // 戻ってきた・迷惑メール扱い は、送れなかったより強く出す。
  if (keys.some(k => extra[k] === 'bounced' || extra[k] === 'complained')) {
    return 'この問い合わせの通知メールが、宛先まで届きませんでした。この画面には残っているので、ここから返信してください。通知先のメールアドレスをご確認ください。';
  }
  const bad = keys.filter(k => extra[k] === 'not_configured' || extra[k] === 'failed');
  if (!bad.length) return '';
  const notConfigured = bad.some(k => extra[k] === 'not_configured');
  return notConfigured
    ? 'この問い合わせの通知メールは送られていません（メール配信が未設定です）。この画面には残っているので、ここから返信してください。設定は運営までご連絡ください。'
    : 'この問い合わせの通知メールを送れませんでした。この画面には残っているので、ここから返信してください。';
}

/** 画面に出す追加の項目（控え番号・CRM の値・送った返信の控えは、ここには出さない） */
const HIDDEN_EXTRA = new Set(['owner_email_id', 'customer_email_id', 'crm_status', 'crm_note', 'followup_at', 'last_replied_at', 'replies', 'ab_variant']);
const shownExtra = (extra: Record<string, unknown> | null | undefined) =>
  Object.entries(extra ?? {}).filter(([k, v]) => !k.startsWith('webhook') && !HIDDEN_EXTRA.has(k) && v !== null && v !== '' && typeof v !== 'object');

export default function ContactsPage() {
  const searchParams = useSearchParams();
  const listRef = useRef<HTMLDivElement>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [roster, setRoster] = useState(false);
  const [sites, setSites] = useState<Site[]>([]);
  const [siteFilter, setSiteFilter] = useState(() => searchParams.get('site') ?? '');
  const [typeFilter, setTypeFilter] = useState(() => searchParams.get('type') ?? '');
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') ?? '');
  const [searchQ, setSearchQ] = useState(() => searchParams.get('q') ?? '');
  const [showOverdueOnly, setShowOverdueOnly] = useState(() => searchParams.get('overdue') === '1');
  const [wantedId] = useState(() => searchParams.get('id'));
  const [showSiteBreakdown, setShowSiteBreakdown] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(true);

  // Edit state
  const [editStatus, setEditStatus] = useState<CrmStatus>('new');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editNote, setEditNote] = useState('');
  const [editFollowup, setEditFollowup] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [actionError, setActionError] = useState('');
  const [newContactToast, setNewContactToast] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiSummarizing, setAiSummarizing] = useState(false);
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);
  const [newNoteEntry, setNewNoteEntry] = useState('');
  const [replyTemplates, setReplyTemplates] = useState(() => {
    if (typeof window === 'undefined') return DEFAULT_REPLY_TEMPLATES;
    try { return JSON.parse(localStorage.getItem(REPLY_TEMPLATES_KEY) || 'null') || DEFAULT_REPLY_TEMPLATES; } catch { return DEFAULT_REPLY_TEMPLATES; }
  });

  const router = useRouter();
  const supabase = createClient();

  useEffect(() => {
    const params = new URLSearchParams();
    if (siteFilter) params.set('site', siteFilter);
    if (typeFilter) params.set('type', typeFilter);
    if (statusFilter) params.set('status', statusFilter);
    if (searchQ) params.set('q', searchQ);
    if (showOverdueOnly) params.set('overdue', '1');
    const qs = params.toString();
    router.replace(qs ? `?${qs}` : '?', { scroll: false });
  }, [siteFilter, typeFilter, statusFilter, searchQ, showOverdueOnly, router]);

  const openDetail = useCallback(async (c: Contact) => {
    setSelected(c);
    setAiSummary(null);
    setEditStatus((c.crm_status as CrmStatus) || 'new');
    setEditTags(c.crm_tags || []);
    setEditNote(c.crm_note || '');
    setEditFollowup(followDay(c.crm_followup_at));
    setSaveMsg('');
    setSaveFailed(false);
    if (!c.read) {
      const res = await fetch('/api/contacts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, read: true }) });
      if (res.ok) setContacts(prev => prev.map(x => x.id === c.id ? { ...x, read: true } : x));
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.push('/laruHP/auth/login'); return; }
        const [cRes, sRes] = await Promise.all([fetch('/api/contacts'), fetch('/api/sites')]);
        if (!cRes.ok || !sRes.ok) throw Error();
        const { contacts: c, roster: open } = await cRes.json();
        const { sites: s } = await sRes.json();
        setContacts(c || []);
        setRoster(open === true);
        setSites(s || []);
        // 知らせから来たとき（&id=）は、その 1 件を開いておく
        const one = ((c || []) as Contact[]).find(x => x.id === wantedId);
        if (one) void openDetail(one);
      } catch {
        setActionError('問い合わせを読み込めませんでした。時間をおいて再読み込みしてください');
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Supabase Realtime: 新着問い合わせをリアルタイム反映
  useEffect(() => {
    if (sites.length === 0) return;
    const siteIds = new Set(sites.map(s => s.id));
    const channel = supabase
      .channel('contacts-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'contacts' }, (payload) => {
        const c = payload.new as Contact;
        if (!siteIds.has(c.site_id) || c.extra_fields?.appointment_id) return;
        setContacts(prev => [c, ...prev]);
        setNewContactToast(`${c.name}さんから${c.type === 'booking' ? '予約' : '問い合わせ'}が届きました`);
        setTimeout(() => setNewContactToast(null), 5000);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sites]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const idx = parseInt(e.key) - 1;
      if (idx < 0 || idx >= Math.min(3, replyTemplates.length)) return;
      e.preventDefault();
      const t = replyTemplates[idx];
      if (t) setNewNoteEntry(n => n ? n + '\n' + t.body : t.body);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [replyTemplates, setNewNoteEntry]);

  const saveCrm = async () => {
    if (!selected) return;
    setSaving(true);
    setSaveMsg('');
    setSaveFailed(false);
    const followup = followAt(editFollowup, selected.crm_followup_at);
    try {
      const res = await fetch('/api/contacts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selected.id,
          crm_status: editStatus,
          crm_tags: editTags,
          crm_note: editNote,
          crm_followup_at: followup,
        }),
      });
      if (!res.ok) throw Error();
      const updated = { ...selected, crm_status: editStatus, crm_tags: editTags, crm_note: editNote, crm_followup_at: followup };
      setContacts(prev => prev.map(c => c.id === selected.id ? updated : c));
      setSelected(updated);
      setSaveMsg('保存しました');
    } catch {
      setSaveFailed(true);
      setSaveMsg('保存できませんでした。入力内容は残っています');
    } finally {
      setSaving(false);
    }
    setTimeout(() => setSaveMsg(''), 2000);
  };

  /** 名簿を使う会社：済んだ印だけなので、押したらすぐ保存する */
  const saveStatus = async (to: CrmStatus) => {
    if (!selected || saving) return;
    const id = selected.id;
    setSaving(true); setSaveMsg(''); setSaveFailed(false);
    const res = await fetch('/api/contacts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, crm_status: to }) }).catch(() => null);
    setSaving(false);
    if (!res?.ok) { setSaveFailed(true); setSaveMsg('保存できませんでした。もう一度お試しください'); return; }
    setContacts(prev => prev.map(c => c.id === id ? { ...c, crm_status: to } : c));
    setSelected(c => (c && c.id === id ? { ...c, crm_status: to } : c));
    setEditStatus(to); setSaveMsg('保存しました');
    setTimeout(() => setSaveMsg(''), 2000);
  };

  const deleteContact = async (id: string) => {
    if (!confirm(contacts.find(c => c.id === id)?.roster ? 'この問い合わせを削除しますか？\nお客さまの名簿からも、この 1 件が消えます。' : 'この問い合わせを削除しますか？')) return;
    setActionError('');
    const res = await fetch(`/api/contacts?id=${id}`, { method: 'DELETE' });
    if (!res.ok) { setActionError('削除できませんでした。問い合わせは残っています'); return; }
    setContacts(prev => prev.filter(c => c.id !== id));
    if (selected?.id === id) setSelected(null);
  };

  const toggleTag = (tag: string) => {
    setEditTags(prev => prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]);
  };

  const handleAiSummarize = async (message: string) => {
    setAiSummarizing(true);
    setAiSummary(null);
    try {
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: message }),
      });
      if (res.ok) {
        const d = await res.json() as { summary?: string };
        setAiSummary(d.summary || null);
      }
    } catch { /* ignore */ }
    setAiSummarizing(false);
  };

  const handleBulkStatus = async (newStatus: CrmStatus) => {
    const ids = [...checkedIds];
    setActionError('');
    const results = await Promise.all(ids.map(id => fetch('/api/contacts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, crm_status: newStatus }),
    })));
    const saved = new Set(ids.filter((_, index) => results[index]?.ok));
    setContacts(prev => prev.map(c => saved.has(c.id) ? { ...c, crm_status: newStatus } : c));
    if (saved.size !== ids.length) setActionError(`${ids.length - saved.size}件を更新できませんでした。選択を残しています`);
    setCheckedIds(new Set(ids.filter(id => !saved.has(id))));
  };

  const [showBulkTagPicker, setShowBulkTagPicker] = useState(false);
  const handleBulkAddTag = async (tag: string) => {
    const ids = [...checkedIds];
    setActionError('');
    const results = await Promise.all(ids.map(id => {
      const contact = contacts.find(c => c.id === id);
      const currentTags = contact?.crm_tags || [];
      if (currentTags.includes(tag)) return Promise.resolve(null);
      return fetch('/api/contacts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, crm_tags: [...currentTags, tag] }),
      });
    }));
    const saved = new Set(ids.filter((_, index) => results[index] === null || results[index]?.ok));
    setContacts(prev => prev.map(c => saved.has(c.id) ? { ...c, crm_tags: [...(c.crm_tags || []).filter(t => t !== tag), tag] } : c));
    if (saved.size !== ids.length) setActionError(`${ids.length - saved.size}件へタグを保存できませんでした`);
    setShowBulkTagPicker(false);
    setCheckedIds(new Set(ids.filter(id => !saved.has(id))));
  };

  const [lastExportedAt] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('laruHP_contacts_last_export') : null
  );
  const [exportDone, setExportDone] = useState(false);

  const exportCsv = () => {
    // 項目を自分で決めた欄の、そのほかの項目（会社名・ご希望のメニューなど）は、うしろに列を足す
    const labels = [...new Set(filtered.flatMap(c => customerItems(c.extra_fields).map(x => x.label)))].slice(0, 60);
    // タグとメモ：名簿に移した分は、名簿が正しいので出さない。HP に残っている分があるときだけ、列を付ける
    const own = filtered.some(c => !c.roster && ((c.crm_tags || []).length || c.crm_note));
    const rows = [
      ['日時', '種別', 'サイト', '名前', 'メール', '電話', '内容', 'ステータス', ...(own || !roster ? ['タグ', 'メモ'] : []), ...labels],
      ...filtered.map(c => [
        new Date(c.created_at).toLocaleString('ja-JP'),
        c.type === 'booking' ? '予約' : '問い合わせ',
        siteName(c.site_id),
        c.name, c.email, c.phone || '',
        (c.message || '').replace(/\n/g, ' '),
        c.crm_status ? STATUS_CONFIG[c.crm_status as CrmStatus]?.label ?? c.crm_status : '新規',
        ...(own || !roster ? [c.roster ? '' : (c.crm_tags || []).join('|'), c.roster ? '' : (c.crm_note || '').replace(/\n/g, ' ')] : []),
        ...labels.map(l => customerItems(c.extra_fields).filter(x => x.label === l).map(x => x.value).join(' / ').replace(/\n/g, ' ')),
      ]),
    ];
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `contacts_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    const now = new Date().toISOString();
    localStorage.setItem('laruHP_contacts_last_export', now);
    setExportDone(true);
    setTimeout(() => setExportDone(false), 2000);
  };

  const exportOverdue = lastExportedAt
    ? (Date.now() - new Date(lastExportedAt).getTime()) > 30 * 86400000
    : contacts.length > 0;

  const siteName = (id: string) => sites.find(s => s.id === id)?.name || '—';

  const [tagFilter, setTagFilter] = useState('');

  const filtered = contacts.filter(c =>
    (!siteFilter || c.site_id === siteFilter) &&
    (!typeFilter || c.type === typeFilter) &&
    (!statusFilter || (c.crm_status || 'new') === statusFilter) &&
    (!showOverdueOnly || late(c)) &&
    (!tagFilter || (!c.roster && (c.crm_tags || []).includes(tagFilter))) &&
    (!searchQ || [c.name, c.email, c.message, c.phone, ...customerItems(c.extra_fields).map(x => x.value)].some(v => v?.toLowerCase().includes(searchQ.toLowerCase())))
  );

  // 問い合わせの欄を LARUbot とつないでいるサイト（届いた分は、LARUbot の「フォームの受付」に入る）
  const linkedSites = sites.filter(s => (!siteFilter || s.id === siteFilter) && linkedInbox(s.settings_json));

  const unreadCount = contacts.filter(c => !c.read).length;
  const byStatus = (s: CrmStatus) => contacts.filter(c => (c.crm_status || 'new') === s).length;
  // 「失注」は、問い合わせではなく、その方の段階。名簿を使う会社では、前に付けた分があるときだけ出す
  const states = (keep: boolean) => (Object.entries(STATUS_CONFIG) as [CrmStatus, typeof STATUS_CONFIG[CrmStatus]][]).filter(([key]) => key !== 'lost' || !roster || keep);

  const inputCls = 'w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 placeholder-gray-400 outline-none focus:border-blue-500 transition-colors';
  /** 返信：この画面から送る。送った返信は、ここに残る */
  const replyBox = selected && (
      <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
        <h3 className="text-xs font-bold text-gray-500">メールで返信する</h3>
        <ContactReplies key={selected.id} contact={selected} templates={replyTemplates}
          onSent={(d) => {
            const next = { ...(d.extra_fields ? { extra_fields: d.extra_fields as Record<string, string> } : {}), ...(d.crm_status ? { crm_status: d.crm_status as CrmStatus } : {}), read: true };
            setContacts(prev => prev.map(c => (c.id === selected.id ? { ...c, ...next } : c)));
            setSelected(c => (c && c.id === selected.id ? { ...c, ...next } : c));
            if (d.crm_status) setEditStatus(d.crm_status as CrmStatus);
          }} />
      </div>
  );

  return (
    <AppShell
      title="問い合わせ管理"
      lead="届いた連絡を、ここで読んで返します。"
      unreadContacts={unreadCount}
      fill
      actions={<>{unreadCount > 0 && (
          <button
            onClick={() => {
              const el = listRef.current?.querySelector('[data-unread="true"]') as HTMLElement | null;
              if (!el) return;
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
              const id = el.getAttribute('data-contact-id');
              if (id) { setFlashId(id); setTimeout(() => setFlashId(null), 1200); }
            }}
            className="bg-sky-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 hover:bg-sky-500 transition-colors"
          >{unreadCount}未読</button>
        )}
        
        <div className="relative flex-shrink-0">
          <button onClick={exportCsv} disabled={filtered.length === 0}
            className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1 ${exportDone ? 'bg-green-50 border-green-200 text-green-600' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
            {exportDone ? '出力完了' : filtered.length < contacts.length ? `絞込み結果CSV (${filtered.length}件)` : 'CSV出力'}
          </button>
          {exportOverdue && !exportDone && (
            <>
              <span className="absolute -top-1 -right-1 w-2 h-2 bg-amber-400 rounded-full" />
              <p className="text-[9px] text-amber-600 mt-1 text-right whitespace-nowrap">30日以上未出力</p>
            </>
          )}
        </div></>}
    >
      {/* Realtime new contact toast */}
      {newContactToast && (
        <div className="fixed top-4 right-4 z-[100] flex items-center gap-3 bg-white border border-blue-200 text-gray-900 text-sm font-medium px-4 py-3 rounded-xl shadow-2xl shadow-blue-100 animate-slideIn ring-1 ring-blue-200">
          <span className="relative flex-shrink-0">
            <span className="absolute inset-0 rounded-full bg-blue-400 animate-ping opacity-40" />
            <span className="relative w-7 h-7 rounded-full bg-sky-50 border border-blue-200 flex items-center justify-center text-blue-600"><Inbox size={15} aria-hidden="true" /></span>
          </span>
          <div>
            <p className="text-[10px] text-blue-600 font-semibold uppercase tracking-wide mb-0.5">新着問い合わせ</p>
            <p className="text-sm text-gray-900">{newContactToast}</p>
          </div>
          <button onClick={() => setNewContactToast(null)} className="ml-2 text-gray-400 hover:text-gray-700 text-base leading-none flex-shrink-0">×</button>
        </div>
      )}
      {/* Header */}
      

      {/* KPI row */}
      <div className="flex gap-3 px-4 sm:px-6 py-3 border-b border-gray-200 bg-white overflow-x-auto flex-shrink-0">
        {states(byStatus('lost') > 0).map(([key, cfg]) => (
          <button key={key} onClick={() => setStatusFilter(statusFilter === key ? '' : key)}
            aria-pressed={statusFilter === key}
            aria-label={`${cfg.label}でフィルター: ${byStatus(key)}件`}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold flex-shrink-0 transition-all ${statusFilter === key ? cfg.bg + ' ' + cfg.color : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'}`}>
            <span>{cfg.label}</span>
            <span className={`font-bold ${cfg.color}`}>{byStatus(key)}</span>
          </button>
        ))}
        <div className="flex-1" />
        <span className="text-gray-400 text-xs self-center flex-shrink-0">計{contacts.length}件</span>
      </div>

      {actionError && (
        <div role="alert" className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 sm:px-6 py-2 text-xs font-semibold text-red-700">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="min-h-[36px] px-2 text-red-700 underline underline-offset-2">閉じる</button>
        </div>
      )}

      {linkedSites.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-sky-200 bg-sky-50 px-4 sm:px-6 py-2 text-xs text-sky-900" data-linked-forms>
          <span>{linkedSites.map(s => `「${s.name}」`).slice(0, 3).join('')}{linkedSites.length > 3 ? `ほか ${linkedSites.length - 3} つ` : ''}のお問い合わせの欄は、LARUbot とつながっています。届いた分は、LARUbot の「フォームの受付」に入ります。</span>
          {linkedInbox(linkedSites[0].settings_json)?.url && <a href={linkedInbox(linkedSites[0].settings_json)!.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[36px] items-center font-bold text-sky-700 underline underline-offset-2">フォームの受付を見る</a>}
        </div>
      )}

      {/* Insights bar */}
      {contacts.length > 0 && (() => {
        const closed = byStatus('done') + byStatus('lost');
        const closeRate = !roster && closed > 0 ? Math.round((byStatus('done') / closed) * 100) : null;
        const thisWeek = contacts.filter(c => Date.now() - new Date(c.created_at).getTime() < 7 * 86400000).length;
        const overdue = contacts.filter(late).length;
        return (
          <>
            <div className="flex gap-4 px-4 sm:px-6 py-2 border-b border-gray-200 bg-white overflow-x-auto flex-shrink-0">
              {closeRate !== null && (
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="text-[10px] text-gray-500">成約率</span>
                  <span className={`text-xs font-bold ${closeRate >= 50 ? 'text-green-600' : closeRate >= 30 ? 'text-amber-600' : 'text-gray-500'}`}>{closeRate}%</span>
                </div>
              )}
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <span className="text-[10px] text-gray-500">今週</span>
                <span className="text-xs font-bold text-sky-600">+{thisWeek}</span>
              </div>
              {overdue > 0 && (
                <button
                  onClick={() => setShowOverdueOnly(v => !v)}
                  className={`flex items-center gap-1.5 flex-shrink-0 px-2 py-0.5 rounded border transition-all ${showOverdueOnly ? 'bg-red-50 border-red-200 text-red-600' : 'border-transparent text-red-600 hover:bg-red-50'}`}
                >
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold"><Clock3 size={12} aria-hidden="true" />フォロー期限超過 {overdue}件</span>
                </button>
              )}
              {sites.length > 1 && (
                <button
                  onClick={() => setShowSiteBreakdown(v => !v)}
                  className={`ml-auto flex items-center gap-1 flex-shrink-0 text-[10px] px-2 py-0.5 rounded border transition-all ${showSiteBreakdown ? 'bg-sky-50 border-sky-200 text-sky-600' : 'border-gray-200 text-gray-500 hover:text-gray-700'}`}
                >
                  サイト別を見る {showSiteBreakdown ? '▲' : '▼'}
                </button>
              )}
            </div>
            {showSiteBreakdown && sites.length > 1 && (
              <div className="flex gap-3 px-4 sm:px-6 py-2 border-b border-gray-200 overflow-x-auto flex-shrink-0 bg-gray-50">
                {sites.map(site => {
                  const siteContacts = contacts.filter(c => c.site_id === site.id);
                  const siteNew = siteContacts.filter(c => (c.crm_status || 'new') === 'new').length;
                  return (
                    <button
                      key={site.id}
                      onClick={() => setSiteFilter(siteFilter === site.id ? '' : site.id)}
                      className={`flex items-center gap-2 flex-shrink-0 px-2.5 py-1 rounded-lg border text-[10px] transition-all ${siteFilter === site.id ? 'bg-sky-50 border-sky-200 text-sky-600' : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'}`}
                    >
                      <span className="font-semibold truncate max-w-[80px]">{site.name}</span>
                      <span className="text-gray-400">{siteContacts.length}件</span>
                      {siteNew > 0 && <span className="text-sky-600 font-bold">新{siteNew}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        );
      })()}

      <div className="flex flex-1 min-h-0">
        {/* Sidebar */}
        <div className={`${selected ? 'hidden sm:flex' : 'flex'} flex-col sm:w-80 w-full border-r border-gray-200 bg-white flex-shrink-0`}>
          {/* Search + filters */}
          <div className="p-3 border-b border-gray-200 space-y-2">
            <input
              type="text"
              placeholder="名前・メール・内容で検索..."
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') listRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); }}
              className="w-full bg-white border border-gray-200 rounded px-2.5 py-1.5 text-[11px] text-gray-700 placeholder-gray-400 outline-none focus:border-blue-500"
            />
            <div className="flex gap-2">
              <select value={siteFilter} onChange={e => setSiteFilter(e.target.value)}
                className="flex-1 bg-white border border-gray-200 rounded px-2 py-1.5 text-[11px] text-gray-700 outline-none">
                <option value="">全サイト</option>
                {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}
                className="flex-1 bg-white border border-gray-200 rounded px-2 py-1.5 text-[11px] text-gray-700 outline-none">
                <option value="">全種類</option>
                <option value="contact">問い合わせ</option>
                <option value="booking">予約</option>
              </select>
            </div>
          </div>

          {/* Tag summary chips */}
          {(() => {
            const tagCounts = PRESET_TAGS.map(tag => ({
              tag,
              count: contacts.filter(c => !c.roster && (c.crm_tags || []).includes(tag)).length,
            })).filter(({ count }) => count > 0);
            if (tagCounts.length === 0) return null;
            return (
              <div className="border-b border-gray-200 px-3 py-2 flex flex-wrap gap-1">
                {tagCounts.map(({ tag, count }) => (
                  <button
                    key={tag}
                    onClick={() => setTagFilter(tagFilter === tag ? '' : tag)}
                    className={`text-[10px] px-2 py-0.5 rounded-full border transition-all ${tagFilter === tag ? 'bg-purple-50 border-purple-200 text-purple-600' : 'bg-gray-50 border-gray-200 text-gray-500 hover:border-purple-200 hover:text-purple-700'}`}
                  >
                    {tag} <span className="opacity-60">{count}</span>
                  </button>
                ))}
              </div>
            );
          })()}

          {/* Bulk action toolbar */}
          {checkedIds.size > 0 && (
            <div className="flex items-center gap-2 px-4 py-2 bg-sky-50 border-b border-sky-200 flex-shrink-0 flex-wrap relative">
              <span className="text-xs text-sky-700 font-semibold">{checkedIds.size}件選択中</span>
              <button onClick={() => handleBulkStatus('done')} className="text-[10px] bg-green-50 border border-green-200 text-green-600 px-2 py-1 rounded font-bold hover:bg-green-100 transition-all">対応済みに</button>
              <button onClick={() => handleBulkStatus('in_progress')} className="text-[10px] bg-amber-50 border border-amber-200 text-amber-600 px-2 py-1 rounded font-bold hover:bg-amber-100 transition-all">対応中に</button>
              {!roster && <div className="relative">
                <button onClick={() => setShowBulkTagPicker(v => !v)} className="text-[10px] bg-purple-50 border border-purple-200 text-purple-600 px-2 py-1 rounded font-bold hover:bg-purple-100 transition-all">+ タグ付与</button>
                {showBulkTagPicker && (
                  <div className="absolute top-full left-0 mt-1 z-10 bg-white border border-gray-200 rounded-xl p-2 shadow-xl flex flex-wrap gap-1 w-48">
                    {PRESET_TAGS.map(tag => (
                      <button key={tag} onClick={() => handleBulkAddTag(tag)} className="text-[10px] bg-purple-50 border border-purple-200 text-purple-600 px-2 py-0.5 rounded-full hover:bg-purple-100 transition-all">{tag}</button>
                    ))}
                  </div>
                )}
              </div>}
              <button
                onClick={() => {
                  const emails = [...checkedIds].map(id => contacts.find(c => c.id === id)?.email).filter(Boolean);
                  if (emails.length === 0) return;
                  const subject = encodeURIComponent('【ご連絡】');
                  window.location.href = `mailto:?bcc=${emails.join(',')}&subject=${subject}`;
                }}
                className="text-[10px] bg-sky-50 border border-sky-200 text-sky-600 px-2 py-1 rounded font-bold hover:bg-sky-100 transition-all"
                title="メールアプリが開き、選択中のアドレスがBCCに入ります"
              >一括メール</button>
              <button onClick={() => setCheckedIds(new Set())} className="text-[10px] text-gray-400 hover:text-gray-700 ml-auto transition-colors">選択解除</button>
            </div>
          )}

          {/* Select-all header */}
          {!loading && filtered.length > 0 && (
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-200 bg-gray-50">
              <label htmlFor="contacts-select-all" className="flex items-center gap-2 px-2 cursor-pointer min-h-[44px]">
                <input
                  id="contacts-select-all"
                  type="checkbox"
                  checked={filtered.length > 0 && filtered.every(c => checkedIds.has(c.id))}
                  ref={el => { if (el) el.indeterminate = checkedIds.size > 0 && !filtered.every(c => checkedIds.has(c.id)); }}
                  onChange={e => setCheckedIds(e.target.checked ? new Set(filtered.map(c => c.id)) : new Set())}
                  className="w-4 h-4 rounded accent-sky-500 cursor-pointer flex-shrink-0"
                  aria-label="全件選択"
                />
                <span className="text-[10px] text-gray-500">全選択</span>
              </label>
              {(searchQ || siteFilter || typeFilter || statusFilter || showOverdueOnly) && (
                <span className="text-[10px] text-gray-400 ml-auto">
                  <span className="text-gray-700 font-semibold">{filtered.length}</span>件 / {contacts.length}件中
                </span>
              )}
            </div>
          )}

          {/* List */}
          <div ref={listRef} className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="p-6 text-center text-gray-400 text-sm">読み込み中...</div>
            ) : filtered.length === 0 ? (
              <div className="p-6 text-center">
                <Inbox size={30} aria-hidden="true" className="mx-auto mb-2 text-gray-600" />
                <div className="text-gray-500 text-sm">{searchQ || statusFilter ? '該当なし' : 'まだ問い合わせがありません'}</div>
                {!searchQ && !statusFilter && !siteFilter && !typeFilter && (
                  <div className="mt-3 space-y-1">
                    <p className="text-xs text-gray-400">HPにお問い合わせフォームを設置しましょう</p>
                    <Link href="/laruHP/studio" className="text-xs text-sky-600 hover:text-sky-700 underline underline-offset-2">
                      ビルダーでフォームを追加 →
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              filtered.map(c => {
                const status = (c.crm_status as CrmStatus) || 'new';
                const cfg = STATUS_CONFIG[status];
                return (
                  <div key={c.id} data-unread={!c.read ? 'true' : undefined} data-contact-id={c.id} className={`flex items-stretch border-b border-gray-100 transition-colors duration-300 ${flashId === c.id ? 'bg-yellow-50' : selected?.id === c.id ? 'bg-sky-50' : 'hover:bg-gray-50'}`}>
                    <div className="flex items-center px-2 flex-shrink-0" onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={checkedIds.has(c.id)}
                        onChange={e => setCheckedIds(prev => { const s = new Set(prev); if (e.target.checked) s.add(c.id); else s.delete(c.id); return s; })}
                        className="w-3.5 h-3.5 rounded accent-sky-500 cursor-pointer" />
                    </div>
                    <button onClick={() => openDetail(c)} className="flex-1 text-left px-3 py-3 min-w-0">
                    <div className="flex items-start gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0 ${!c.read ? 'bg-blue-400 ring-2 ring-blue-400/30' : 'bg-transparent'}`} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${cfg.bg} ${cfg.color}`}>{cfg.label}</span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${c.type === 'booking' ? 'bg-purple-50 text-purple-600' : 'bg-blue-50 text-blue-600'}`}>
                            {c.type === 'booking' ? '予約' : '問い合わせ'}
                          </span>
                          <span className="text-[10px] text-gray-400">{timeAgo(c.created_at)}</span>
                        </div>
                        <div className={`text-sm truncate ${c.read ? 'text-gray-500' : 'text-gray-900 font-semibold'}`}>{c.name}</div>
                        <div className="text-[11px] text-gray-400 truncate">{siteName(c.site_id)}</div>
                        {!c.roster && (c.crm_tags || []).length > 0 && (
                          <div className="flex gap-1 mt-1 flex-wrap">
                            {(c.crm_tags || []).slice(0, 2).map(t => (
                              <span key={t} className="text-[9px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">{t}</span>
                            ))}
                          </div>
                        )}
                        {!c.roster && c.crm_followup_at && (
                          <div className={`text-[9px] mt-1 ${late(c) ? 'text-red-600' : 'text-amber-600'}`}>
                            <CalendarClock size={11} aria-hidden="true" /> フォロー: {new Date(c.crm_followup_at).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })}
                          </div>
                        )}
                      </div>
                    </div>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Detail panel */}
        <div className={`${!selected ? 'hidden sm:flex' : 'flex'} flex-1 overflow-y-auto`}>
          {selected ? (
            <div className="p-4 sm:p-6 max-w-2xl w-full space-y-6">
              <button onClick={() => setSelected(null)} className="sm:hidden flex items-center gap-1.5 text-xs font-semibold text-gray-600 bg-gray-50 border border-gray-200 hover:bg-gray-100 transition-all px-3 py-1.5 rounded-lg">
                ← 一覧に戻る
              </button>

              {/* Contact info */}
              <div>
                <div className="flex items-center gap-2 mb-4 flex-wrap">
                  <span className={`text-xs font-bold px-2 py-1 rounded border ${STATUS_CONFIG[(selected.crm_status as CrmStatus) || 'new'].bg} ${STATUS_CONFIG[(selected.crm_status as CrmStatus) || 'new'].color}`}>
                    {STATUS_CONFIG[(selected.crm_status as CrmStatus) || 'new'].label}
                  </span>
                  <span className={`text-xs font-bold px-2 py-1 rounded ${selected.type === 'booking' ? 'bg-purple-50 text-purple-600' : 'bg-blue-50 text-blue-600'}`}>
                    {selected.type === 'booking' ? '予約リクエスト' : 'お問い合わせ'}
                  </span>
                  <span className="text-gray-400 text-xs">{new Date(selected.created_at).toLocaleString('ja-JP')}</span>
                </div>

                <table className="w-full text-sm mb-4">
                  <tbody>
                    {[
                      ['サイト', siteName(selected.site_id)],
                      ['お名前', selected.name],
                      ['メール', selected.email],
                      ['電話番号', selected.phone || '—'],
                    ].map(([label, value]) => (
                      <tr key={label} className="border-b border-gray-100">
                        <td className="py-2.5 pr-4 text-gray-500 w-24 font-medium text-xs">{label}</td>
                        <td className="py-2.5 text-gray-900 text-sm">{value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {selected.message && (
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">
                    {selected.message}
                    {selected.message.length > 100 && (
                      <div className="mt-3 pt-3 border-t border-gray-200">
                        {aiSummary ? (
                          <div>
                            <p className="flex items-center gap-1 text-[10px] text-sky-600 font-semibold mb-1"><Sparkles size={11} aria-hidden="true" /> AI要約</p>
                            <p className="text-xs text-gray-600">{aiSummary}</p>
                          </div>
                        ) : (
                          <button
                            onClick={() => handleAiSummarize(selected.message!)}
                            disabled={aiSummarizing}
                            className="text-[10px] text-sky-600 hover:text-sky-700 font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {aiSummarizing ? (
                              <><svg className="animate-spin" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>要約中...</>
                            ) : <span className="inline-flex items-center gap-1"><Sparkles size={11} aria-hidden="true" />AIで要約</span>}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 通知の結果。英語のキーのまま出していたので、何が起きたのか伝わっていなかった。 */}
                {deliveryWarning(selected.extra_fields) && (
                  <div role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                    {deliveryWarning(selected.extra_fields)}
                  </div>
                )}

                {/* Extra fields (from booking etc.) */}
                {shownExtra(selected.extra_fields).length > 0 && (
                  <div className="mt-3 bg-gray-50 rounded-lg p-3 text-xs space-y-1.5">
                    {shownExtra(selected.extra_fields).map(([k, v]) => (
                      <div key={k} className="flex gap-2">
                        <span className="text-gray-500 w-24 flex-shrink-0">{EXTRA_LABEL[k] || k}</span>
                        <span className="text-gray-700">{extraText(k, v)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selected.roster && replyBox}
              {selected.roster ? (
                <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-5">
                  <section aria-label="この問い合わせ">
                    <h3 className="text-xs font-bold text-gray-500 mb-2">この問い合わせ</h3>
                    <div className="flex gap-2 flex-wrap items-center">
                      {states(selected.crm_status === 'lost').map(([key, cfg]) => (
                        <button key={key} onClick={() => void saveStatus(key)} disabled={saving} aria-pressed={(selected.crm_status || 'new') === key}
                          className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition-all disabled:cursor-wait ${(selected.crm_status || 'new') === key ? cfg.bg + ' ' + cfg.color : 'bg-transparent border-gray-200 text-gray-500 hover:border-gray-300'}`}>
                          {cfg.label}
                        </button>
                      ))}
                      {saveMsg && <span role={saveFailed ? 'alert' : 'status'} className={`${saveFailed ? 'text-red-600' : 'text-green-600'} text-xs`}>{saveMsg}</span>}
                    </div>
                  </section>
                  <RosterCard key={selected.id} id={selected.id} personRef={selected.roster} />
                </div>
              ) : (
              <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
                <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider">対応の記録</h3>

                {/* Status */}
                <div>
                  <label className="text-xs text-gray-500 mb-2 block">ステータス</label>
                  <div className="flex gap-2 flex-wrap">
                    {(Object.entries(STATUS_CONFIG) as [CrmStatus, typeof STATUS_CONFIG[CrmStatus]][]).map(([key, cfg]) => (
                      <button key={key} onClick={() => setEditStatus(key)}
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition-all ${editStatus === key ? cfg.bg + ' ' + cfg.color : 'bg-transparent border-gray-200 text-gray-400 hover:border-gray-300'}`}>
                        {cfg.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tags */}
                <div>
                  <label className="text-xs text-gray-500 mb-2 block">タグ</label>
                  <div className="flex gap-2 flex-wrap">
                    {PRESET_TAGS.map(tag => (
                      <button key={tag} onClick={() => toggleTag(tag)}
                        className={`text-xs px-2.5 py-1 rounded-full border transition-all ${editTags.includes(tag) ? 'bg-blue-50 border-blue-200 text-blue-600' : 'bg-transparent border-gray-200 text-gray-500 hover:border-gray-300 hover:text-gray-700'}`}>
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Follow-up date */}
                <div>
                  <label className="text-xs text-gray-500 mb-2 block">フォローアップ日</label>
                  <input type="date" value={editFollowup} onChange={e => setEditFollowup(e.target.value)}
                    className={inputCls + ' text-xs'} />
                  <div className="flex items-center gap-2 mt-1.5">
                    <div className="flex items-center gap-1 bg-gray-50 border border-gray-200 rounded-lg p-1">
                      <span className="text-[9px] text-gray-500 font-semibold px-1">クイック</span>
                      {[3, 7, 14].map(d => {
                        const date = new Date(); date.setDate(date.getDate() + d);
                        const val = date.toISOString().split('T')[0];
                        return (
                          <button key={d} onClick={() => setEditFollowup(val)}
                            className="text-[10px] font-bold text-sky-600 bg-sky-50 hover:bg-sky-50 px-2 py-0.5 rounded-md transition-all">
                            +{d}日
                          </button>
                        );
                      })}
                    </div>
                    {editFollowup && (
                      <button onClick={() => setEditFollowup('')}
                        className="text-[10px] font-semibold text-gray-500 border border-gray-200 bg-white hover:bg-gray-50 px-2 py-0.5 rounded transition-all">
                        クリア
                      </button>
                    )}
                  </div>
                </div>

                {/* Note timeline */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs text-gray-500">対応履歴</label>
                    <div className="relative">
                      <button
                        onClick={() => setShowTemplateDropdown(v => !v)}
                        className="text-[10px] text-sky-600 border border-sky-200 bg-sky-50 hover:bg-sky-50 px-2 py-1 rounded-lg transition-all font-semibold"
                      >
                        テンプレートから挿入
                      </button>
                      {showTemplateDropdown && (
                        <div className="absolute right-0 top-7 z-30 w-64 bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden">
                          {replyTemplates.map((t: { id: string; label: string; body: string }, idx: number) => (
                            <button
                              key={t.id}
                              onClick={() => { setNewNoteEntry(n => n ? n + '\n' + t.body : t.body); setShowTemplateDropdown(false); }}
                              className="w-full text-left px-3 py-2.5 hover:bg-gray-50 transition-colors border-b border-gray-100 last:border-0 flex items-start justify-between gap-2"
                            >
                              <div className="flex-1 min-w-0">
                                <div className="text-xs font-semibold text-gray-900">{t.label}</div>
                                <div className="text-[10px] text-gray-500 mt-0.5 line-clamp-2">{t.body}</div>
                              </div>
                              {idx < 3 && (
                                <kbd className="text-[9px] text-gray-400 bg-gray-100 border border-gray-200 px-1 py-0.5 rounded font-mono flex-shrink-0 mt-0.5">
                                  ⌘{idx + 1}
                                </kbd>
                              )}
                            </button>
                          ))}
                          <button
                            onClick={() => {
                              const label = prompt('テンプレート名');
                              const body = prompt('テンプレート本文');
                              if (!label || !body) return;
                              const updated = [...replyTemplates, { id: Date.now().toString(), label, body }];
                              setReplyTemplates(updated);
                              localStorage.setItem(REPLY_TEMPLATES_KEY, JSON.stringify(updated));
                              setShowTemplateDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-[10px] text-sky-600 hover:bg-sky-50 transition-colors font-semibold"
                          >
                            ＋ テンプレートを追加
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  {/* Timeline bubbles */}
                  {editNote && (
                    <div className="mb-3 space-y-2 max-h-40 overflow-y-auto">
                      {editNote.split('\n---\n').filter(Boolean).map((entry, i) => {
                        const tsMatch = entry.match(/^\[([^\]]+)\]\s*/);
                        const ts = tsMatch ? tsMatch[1] : null;
                        const text = tsMatch ? entry.slice(tsMatch[0].length) : entry;
                        return (
                          <div key={i} className={`border rounded-xl px-3 py-2 ${i === 0 ? 'bg-sky-50 border-sky-200' : 'bg-gray-50 border-gray-200'}`}>
                            <div className="flex items-center gap-1.5 mb-1">
                              {i === 0 && <span className="text-[8px] font-bold text-sky-600 bg-sky-100 px-1.5 py-0.5 rounded-full">最新</span>}
                              {ts && <p className="text-[9px] text-gray-400">{ts}</p>}
                            </div>
                            <p className="text-xs text-gray-700 whitespace-pre-wrap">{text}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {/* New entry */}
                  <div className="flex gap-2">
                    <textarea
                      value={newNoteEntry}
                      onChange={e => setNewNoteEntry(e.target.value)}
                      rows={2}
                      placeholder="新しい対応内容を追加..."
                      className={inputCls + ' resize-none flex-1'}
                    />
                    <button
                      onClick={() => {
                        if (!newNoteEntry.trim()) return;
                        const ts = new Date().toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                        const entry = `[${ts}] ${newNoteEntry.trim()}`;
                        setEditNote(prev => prev ? entry + '\n---\n' + prev : entry);
                        setNewNoteEntry('');
                      }}
                      className="flex-shrink-0 text-xs bg-sky-600 hover:bg-sky-500 text-white font-bold px-3 rounded-xl transition-colors"
                    >
                      追加
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button onClick={saveCrm} disabled={saving}
                    className="bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                    {saving ? '保存中...' : '保存'}
                  </button>
                  {saveMsg && <span role={saveFailed ? 'alert' : 'status'} className={`${saveFailed ? 'text-red-600' : 'text-green-600'} text-xs`}>{saveMsg}</span>}
                </div>
              </div>
              )}

              {!selected.roster && replyBox}

              {/* Actions */}
              <div className="flex items-center gap-3">
                <a
                  href={`mailto:${selected.email}?subject=${encodeURIComponent(`Re: ${selected.name}様の${selected.type === 'booking' ? 'ご予約' : 'お問い合わせ'}について`)}&body=${encodeURIComponent(`${selected.name} 様\n\n${replyTemplates[0]?.body || 'お問い合わせいただきありがとうございます。'}\n\n---\n元のメッセージ:\n${selected.message || ''}`)}`}
                  className="flex-1 flex items-center justify-center gap-2 border border-gray-200 text-gray-600 hover:bg-gray-50 text-sm font-semibold px-4 py-2.5 rounded-lg transition-colors"
                  title="メールソフトで返信（この画面には残りません）">
                  <Mail size={15} aria-hidden="true" />メールソフトで返信
                </a>
                <button
                  onClick={() => navigator.clipboard.writeText(selected.email)}
                  className="px-3 py-2.5 text-gray-500 hover:text-gray-700 border border-gray-200 hover:border-gray-300 rounded-lg transition-colors text-xs"
                  title="メールアドレスをコピー"
                >
                  アドレスをコピー
                </button>
                <button onClick={() => deleteContact(selected.id)}
                  className="px-3 py-2.5 text-gray-400 hover:text-red-700 border border-gray-200 hover:border-red-200 rounded-lg transition-colors text-sm">
                  削除
                </button>
              </div>
            </div>
          ) : (
            <div className="hidden sm:flex items-center justify-center h-full text-gray-400 text-sm">
              左のリストから問い合わせを選択してください
            </div>
          )}
        </div>
      </div>
    
    </AppShell>
  );
}
