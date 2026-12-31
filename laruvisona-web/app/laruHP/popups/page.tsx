'use client';
import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import { popupButtonUrl } from '@/lib/popup-contract';
import AppShell from '@/components/laruhp/AppShell';
import { PageWait } from '@/components/laruhp/PageWait';

interface PopupConfig {
  id: string;
  title: string;
  body: string;
  buttonText: string;
  buttonUrl: string;
  trigger: 'exit' | 'scroll' | 'timer';
  triggerValue: number; // scroll% or seconds
  bgColor: string;
  textColor: string;
  enabled: boolean;
  createdAt: string;
  maxShows?: number;    // 0 = unlimited
  hideForDays?: number; // 0 = no cooldown
}

interface Site {
  id: string;
  name: string;
  slug: string | null;
  settings_json: Record<string, unknown> | null;
}

const TRIGGER_LABELS: Record<string, string> = {
  timer: '開いてから、少したったとき',
  scroll: '読み進めたとき',
  exit: 'ページを離れようとしたとき（パソコンだけ）',
};
const TRIGGER_HELP: Record<string, string> = {
  timer: 'ページを開いて、決めた秒数がたつと出ます。',
  scroll: 'ページの、決めた所まで読み進めると出ます。',
  exit: 'マウスが画面の上の外へ動くと出ます。スマホでは出ません。',
};
const triggerText = (p: { trigger: string; triggerValue: number }) => p.trigger === 'timer' ? `開いてから ${p.triggerValue} 秒で出す` : p.trigger === 'scroll' ? `ページの ${p.triggerValue}% まで読んだら出す` : 'ページを離れようとしたら出す（パソコンだけ）';
/** ボタンの行き先の選び方（#contact や tel: を、手で書かなくてよいように） */
const linkKind = (url: string) => url === '#contact' || url === '#booking' ? url : /^tel:/i.test(url) ? 'tel' : 'url';

const DEFAULT_POPUP: Omit<PopupConfig, 'id' | 'createdAt' | 'enabled'> = {
  // 文は入れておかない（見本の文のまま、していない催しを知らせてしまわないように）
  title: '',
  body: '',
  buttonText: 'お問い合わせ',
  buttonUrl: '#contact',
  trigger: 'timer',
  triggerValue: 10,
  bgColor: '#0c1a3a',
  textColor: '#ffffff',
  maxShows: 0,
  hideForDays: 7,
};

export default function PopupsPage() {
  const supabase = createClient();
  const router = useRouter();

  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSite, setSelectedSite] = useState<Site | null>(null);
  const [popups, setPopups] = useState<PopupConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  // Form state
  const [form, setForm] = useState<Omit<PopupConfig, 'id' | 'createdAt' | 'enabled'>>(DEFAULT_POPUP);
  const [triggerInlineError, setTriggerInlineError] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  /*
    読み込みに失敗しても、必ず読み込み中を解く。

    以前は成功したときだけ setLoading(false) していた。通信が落ちると
    **画面は「読み込み中…」のまま永久に止まり、理由も再試行の導線も出ない。**
    店主にできるのは、閉じることだけ。
  */
  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { router.replace('/laruHP/auth/login'); return; }

        const res = await fetch('/api/sites');
        if (!res.ok) throw new Error(String(res.status));
        const d = await res.json();
        const s: Site[] = d.sites || [];
        setSites(s);
        if (s.length > 0) {
          setSelectedSite(s[0]);
          const existing = (s[0].settings_json?.popups as PopupConfig[]) || [];
          setPopups(existing);
        }
      } catch {
        setLoadError('読み込めませんでした。通信を確かめて、もう一度お試しください');
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 変えて保存する。アプリやほかの画面で変えた分を消さないように、いま保存されている一覧を読んでから変える */
  const savePopups = async (change: (now: PopupConfig[]) => PopupConfig[], done = '保存しました') => {
    if (!selectedSite) return false;
    setSaving(true);
    setMsg('');
    const settings = selectedSite.settings_json || {};
    let res: Response, newPopups: PopupConfig[];
    try {
      const cur = await fetch(`/api/sites/${selectedSite.id}`, { cache: 'no-store' });
      if (!cur.ok) throw new Error(String(cur.status));
      const now = ((await cur.json()).site?.settings_json as Record<string, unknown> | null)?.popups;
      newPopups = change(Array.isArray(now) ? now as PopupConfig[] : []);
      res = await fetch(`/api/sites/${selectedSite.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings_patch: { popups: newPopups } }),
      });
    } catch {
      setMsg('保存できませんでした。通信を確かめて、もう一度お試しください（入力した内容は残っています）');
      setSaving(false);
      return false;
    }
    if (res.ok) {
      setMsg(done);
      setPopups(newPopups);
      setSelectedSite(prev => prev ? { ...prev, settings_json: { ...settings, popups: newPopups } } : prev);
      setSites(prev => prev.map(site => site.id === selectedSite.id
        ? { ...site, settings_json: { ...(site.settings_json || {}), popups: newPopups } }
        : site));
      setTimeout(() => setMsg(''), 3000);
      setSaving(false);
      return true;
    } else {
      const d = await res.json().catch(() => ({})) as { error?: string };
      setMsg(d.error || '保存できませんでした。もう一度お試しください');
    }
    setSaving(false);
    return false;
  };

  const handleAdd = async () => {
    if (!form.title.trim()) { setMsg('見出しを入れてください'); return; }
    if (form.trigger === 'scroll' && (form.triggerValue < 1 || form.triggerValue > 100)) {
      setMsg('どこまで読んだら出すかは、1〜100 の数で入れてください');
      return;
    }
    if (form.trigger === 'timer' && (form.triggerValue < 1 || form.triggerValue > 120)) {
      setMsg('何秒後に出すかは、1〜120 の数で入れてください');
      return;
    }
    if ((form.maxShows ?? 0) < 0 || (form.maxShows ?? 0) > 1000) { setMsg('同じ人に出す回数は、0〜1000 で入れてください'); return; }
    if ((form.hideForDays ?? 0) < 0 || (form.hideForDays ?? 0) > 365) { setMsg('出さない日数は、0〜365 で入れてください'); return; }
    if (form.buttonUrl && popupButtonUrl(form.buttonUrl) === '#' && form.buttonUrl !== '#') {
      setMsg('開くページの URL は、https:// から入れてください'); return;
    }
    if (editingId) {
      if (await savePopups(now => now.map(p => (p.id === editingId ? { ...p, ...form } : p)), '保存しました。公開中のサイトには、1 分ほどで出ます')) { setForm(DEFAULT_POPUP); setEditingId(null); }
      return;
    }
    if (popups.length >= 20) { setMsg('ポップアップは 20 個までです。使わないものを消してから、作ってください'); return; }
    const newPopup: PopupConfig = {
      ...form,
      id: Date.now().toString(),
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    if (await savePopups(now => [...now, newPopup], '作りました。公開中のサイトには、1 分ほどで出ます')) setForm(DEFAULT_POPUP);
  };

  /** 作ったものを、上の欄に読み込んで直す */
  const startEdit = (p: PopupConfig) => {
    setEditingId(p.id); setMsg(''); setShowPreview(false);
    setForm({ title: p.title, body: p.body, buttonText: p.buttonText, buttonUrl: p.buttonUrl, trigger: p.trigger, triggerValue: p.triggerValue, bgColor: p.bgColor, textColor: p.textColor, maxShows: p.maxShows, hideForDays: p.hideForDays });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggle = async (id: string) => {
    const to = !popups.find(p => p.id === id)?.enabled;
    await savePopups(now => now.map(p => (p.id === id ? { ...p, enabled: to } : p)), to ? '出すようにしました' : '止めました');
  };

  const handleDelete = async (id: string) => {
    if (!confirm(`「${popups.find(p => p.id === id)?.title ?? 'このポップアップ'}」を消しますか？\n元に戻せません。`)) return;
    if (await savePopups(now => now.filter(p => p.id !== id), '消しました') && editingId === id) { setEditingId(null); setForm(DEFAULT_POPUP); }
  };

  const inputCls = 'w-full bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-sky-500 transition-colors';

  if (loading) return <PageWait title="ポップアップ" />;

  return (
    <AppShell title="ポップアップ" lead="サイトを見ている人に、お知らせの小さな窓を出します。">
      {loadError && (
        <div role="alert" className="mx-4 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-3">
          <span className="flex-1">{loadError}</span>
          <button onClick={() => location.reload()} className="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-bold hover:bg-red-100">
            もう一度読み込む
          </button>
        </div>
      )}
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">

        {/* Site picker */}
        {sites.length > 1 && (
          <select
            value={selectedSite?.id || ''}
            onChange={e => {
              const s = sites.find(x => x.id === e.target.value) ?? null;
              setSelectedSite(s);
              setPopups((s?.settings_json?.popups as PopupConfig[]) || []);
            }}
            className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-900 focus:outline-none focus:border-sky-500"
          >
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}

        {/* Create form */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-4 border-b border-gray-100">
            <div className="min-w-0 flex-[1_1_15rem]">
              <h2 className="font-bold text-sm text-gray-900">{editingId ? 'ポップアップを直す' : '新しく作る'}</h2>
              <p className="text-xs text-gray-500 mt-0.5">{editingId ? '保存すると、公開中のサイトにすぐ出ます。' : 'キャンペーン・相談会・お休みなどのお知らせに使えます。'}</p>
            </div>
            {editingId && <button type="button" onClick={() => { setEditingId(null); setForm(DEFAULT_POPUP); setMsg(''); }} className="whitespace-nowrap text-xs text-gray-700 border border-gray-300 px-3 py-1.5 rounded-lg font-semibold hover:bg-gray-50">直すのをやめる</button>}
            {!editingId && popups.length > 0 && (
              <button
                onClick={() => {
                  const last = popups[popups.length - 1];
                  setForm({
                    title: last.title, body: last.body, buttonText: last.buttonText, buttonUrl: last.buttonUrl,
                    trigger: last.trigger, triggerValue: last.triggerValue, bgColor: last.bgColor,
                    textColor: last.textColor, maxShows: last.maxShows, hideForDays: last.hideForDays,
                  });
                }}
                className="whitespace-nowrap text-xs text-sky-700 hover:text-sky-800 border border-sky-200 bg-sky-50 px-3 py-1.5 rounded-lg font-semibold transition-all"
                title="いちばん新しく作ったものの内容を、下の欄に入れます"
              >
                前の内容を写す
              </button>
            )}
            <button
              onClick={() => setShowPreview(v => !v)}
              className="whitespace-nowrap text-xs text-sky-700 hover:text-sky-800 border border-sky-200 px-3 py-1.5 rounded-lg transition-colors"
            >
              {showPreview ? '入力に戻る' : '見え方を確かめる'}
            </button>
          </div>

          {showPreview ? (
            <div className="relative rounded-xl overflow-hidden border border-gray-200" style={{ background: 'linear-gradient(to bottom, #e2e8f0, #d1d8e0)', minHeight: '200px' }}>
              <div className="absolute inset-0 flex items-center justify-center p-4">
                <div
                  className="w-full max-w-sm rounded-2xl p-6 shadow-2xl"
                  style={{ backgroundColor: form.bgColor, color: form.textColor }}
                >
                  <div className="font-bold text-lg mb-2">{form.title || '見出し'}</div>
                  <div className="text-sm opacity-90 mb-4">{form.body || '文章'}</div>
                  <button
                    className="w-full py-2.5 rounded-xl font-bold text-sm"
                    style={{ backgroundColor: form.textColor, color: form.bgColor }}
                  >
                    {form.buttonText || 'ボタン'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <label htmlFor="popup-trigger" className="text-xs font-semibold text-gray-600">いつ出すか</label>
                    <span
                      className="w-4 h-4 rounded-full bg-gray-200 text-gray-500 text-[11px] font-bold flex items-center justify-center cursor-help flex-shrink-0"
                      title={TRIGGER_HELP[form.trigger]}
                    >?</span>
                  </div>
                  <select
                    id="popup-trigger"
                    value={form.trigger}
                    onChange={e => setForm(f => ({ ...f, trigger: e.target.value as PopupConfig['trigger'] }))}
                    className={inputCls}
                  >
                    {Object.entries(TRIGGER_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>{l}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="popup-triggerValue" className="text-xs font-semibold text-gray-600 mb-1.5 block">
                    {form.trigger === 'timer' ? '開いてから何秒後に出すか' : form.trigger === 'scroll' ? 'どこまで読んだら出すか' : '決めることはありません'}
                  </label>
                  <div className="relative">
                    <input
                      id="popup-triggerValue"
                      type="number"
                      value={form.triggerValue}
                      onChange={e => {
                        const v = parseInt(e.target.value) || 0;
                        setForm(f => ({ ...f, triggerValue: v }));
                        if (form.trigger === 'scroll') {
                          setTriggerInlineError(v < 1 || v > 100 ? '1〜100 の整数で入れてください' : '');
                        } else if (form.trigger === 'timer') {
                          setTriggerInlineError(v < 1 || v > 120 ? '1〜120 の整数で入れてください' : '');
                        } else {
                          setTriggerInlineError('');
                        }
                      }}
                      min={form.trigger === 'exit' ? 0 : 1}
                      max={form.trigger === 'scroll' ? 100 : form.trigger === 'timer' ? 120 : undefined}
                      disabled={form.trigger === 'exit'}
                      className={inputCls + ' pr-10 disabled:opacity-40 disabled:cursor-not-allowed disabled:bg-gray-100' + (triggerInlineError ? ' border-red-400' : '')}
                    />
                    {form.trigger !== 'exit' && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500 font-semibold pointer-events-none">
                        {form.trigger === 'scroll' ? '%' : form.trigger === 'timer' ? '秒' : ''}
                      </span>
                    )}
                  </div>
                  {triggerInlineError && (
                    <p className="text-[11px] text-red-500 mt-1">{triggerInlineError}</p>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="popups-f1" className="text-xs font-semibold text-gray-600 mb-1.5 block">見出し</label>
                <input id="popups-f1" type="text" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} className={inputCls} placeholder="例：年末のご相談会" />
              </div>
              <div>
                <label htmlFor="popups-f2" className="text-xs font-semibold text-gray-600 mb-1.5 block">文章</label>
                <textarea id="popups-f2" value={form.body} onChange={e => setForm(f => ({ ...f, body: e.target.value }))} className={inputCls + ' h-20 resize-none'} placeholder="例：12月28日まで、住まいのご相談会をしています。お気軽にどうぞ。（500字まで）" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="popups-f3" className="text-xs font-semibold text-gray-600 mb-1.5 block">ボタンの文字</label>
                  <input id="popups-f3" type="text" value={form.buttonText} onChange={e => setForm(f => ({ ...f, buttonText: e.target.value }))} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="popup-link" className="text-xs font-semibold text-gray-600 mb-1.5 block">ボタンを押したら</label>
                  <select id="popup-link" value={linkKind(form.buttonUrl)} className={inputCls}
                    onChange={e => { const k = e.target.value; setForm(f => ({ ...f, buttonUrl: k === 'tel' ? 'tel:' : k === 'url' ? '' : k })); }}>
                    <option value="#contact">お問い合わせの欄へ動く</option>
                    <option value="#booking">予約の欄へ動く</option>
                    <option value="tel">電話をかける</option>
                    <option value="url">ほかのページを開く（URL）</option>
                  </select>
                  {linkKind(form.buttonUrl) === 'tel' && (
                    <input type="tel" aria-label="かける電話番号" value={form.buttonUrl.replace(/^tel:/i, '')} onChange={e => setForm(f => ({ ...f, buttonUrl: `tel:${e.target.value.replace(/[^\d+-]/g, '')}` }))} className={inputCls + ' mt-2'} placeholder="03-1234-5678" />
                  )}
                  {linkKind(form.buttonUrl) === 'url' && (
                    <input type="text" aria-label="開くページの URL" value={form.buttonUrl} onChange={e => setForm(f => ({ ...f, buttonUrl: e.target.value }))} className={inputCls + ' mt-2'} placeholder="https://" />
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="popups-f4" className="text-xs font-semibold text-gray-600 mb-1.5 block">同じ人に出す回数（0 は、何度でも）</label>
                  <input id="popups-f4"
                    type="number"
                    value={form.maxShows ?? 0}
                    onChange={e => setForm(f => ({ ...f, maxShows: parseInt(e.target.value) || 0 }))}
                    min="0"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="popups-f5" className="text-xs font-semibold text-gray-600 mb-1.5 block">一度出したあと、出さない日数</label>
                  <input id="popups-f5"
                    type="number"
                    value={form.hideForDays ?? 7}
                    onChange={e => setForm(f => ({ ...f, hideForDays: parseInt(e.target.value) || 0 }))}
                    min="0"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="popup-bgColor" className="text-xs font-semibold text-gray-600 mb-1.5 block">地の色</label>
                  <div className="flex gap-2 items-center">
                    <input id="popup-bgColor" type="color" value={form.bgColor} onChange={e => setForm(f => ({ ...f, bgColor: e.target.value }))} className="h-10 w-16 rounded-lg border border-gray-200 cursor-pointer" aria-label="背景色を選択" />
                    <span className="text-xs text-gray-500 font-mono">{form.bgColor}</span>
                  </div>
                </div>
                <div>
                  <label htmlFor="popup-textColor" className="text-xs font-semibold text-gray-600 mb-1.5 block">文字の色</label>
                  <div className="flex gap-2 items-center">
                    <input id="popup-textColor" type="color" value={form.textColor} onChange={e => setForm(f => ({ ...f, textColor: e.target.value }))} className="h-10 w-16 rounded-lg border border-gray-200 cursor-pointer" aria-label="テキスト色を選択" />
                    <span className="text-xs text-gray-500 font-mono">{form.textColor}</span>
                  </div>
                </div>
              </div>

              {msg && <p className={`text-xs font-semibold ${/(ました|出ます)$/.test(msg) ? 'text-green-700' : 'text-red-600'}`}>{msg}</p>}

              <button
                onClick={handleAdd}
                disabled={saving || !form.title}
                className="w-full bg-sky-700 hover:bg-sky-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-xl text-sm transition-colors"
              >
                {saving ? '保存しています…' : editingId ? '保存する' : 'ポップアップを作る'}
              </button>
            </div>
          )}
        </section>

        {/* List */}
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6">
          <h2 className="font-bold text-sm text-gray-900 mb-4">ポップアップ（{popups.length}）</h2>

          {popups.length === 0 ? (
            <div className="text-center py-8">
              <svg className="mx-auto mb-3 text-gray-300" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3v-3A2.5 2.5 0 0 1 4 12.5z"/></svg>
              <p className="text-sm text-gray-500">まだポップアップがありません</p>
            </div>
          ) : (
            <div className="space-y-3">
              {popups.map(popup => (
                <div key={popup.id} className={`border rounded-xl p-4 flex items-start gap-3 transition-colors ${popup.enabled ? 'border-gray-200' : 'border-gray-100 opacity-60'}`}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-semibold text-sm text-gray-900 truncate">{popup.title}</span>
                      <span className={`text-[11px] px-1.5 py-0.5 rounded-full font-bold flex-shrink-0 ${popup.enabled ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                        {popup.enabled ? '出しています' : '止めています'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 mb-1.5 truncate">{popup.body}</div>
                    <div className="flex items-center gap-3 text-[11px] text-gray-500">
                      <span>{triggerText(popup)}</span>
                      <span>→ {popup.buttonText}</span>
                    </div>
                  </div>
                  <div className="flex gap-1.5 flex-shrink-0">
                    <button type="button" onClick={() => startEdit(popup)} className="text-[11px] px-2 py-1 rounded-lg border border-sky-200 text-sky-700 font-bold hover:bg-sky-50">直す</button>
                    <button
                      onClick={() => handleToggle(popup.id)}
                      className={`text-[11px] px-2 py-1 rounded-lg border font-bold transition-all ${popup.enabled ? 'border-gray-200 text-gray-500 hover:border-amber-200 hover:text-amber-700' : 'border-green-200 text-green-700 hover:bg-green-50'}`}
                    >
                      {popup.enabled ? '止める' : '出す'}
                    </button>
                    <button
                      onClick={() => handleDelete(popup.id)}
                      aria-label={`「${popup.title}」を消す`}
                      className="text-gray-500 hover:text-red-500 transition-colors p-1"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Published behavior */}
        {selectedSite?.slug && (
          <section className="bg-indigo-50 border border-indigo-200 rounded-2xl p-5">
            <h3 className="font-bold text-sm text-indigo-900 mb-2">いつ出るか</h3>
            <p className="text-xs text-indigo-700 leading-relaxed">
              作ったとき・「出す」にしたときに、公開中のサイトにすぐ出ます。公開し直す必要はありません。同じ人には、1 回の訪問で 1 つだけ出ます。
            </p>
          </section>
        )}

      </div>
    
    </AppShell>
  );
}
