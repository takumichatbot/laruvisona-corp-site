'use client';
/**
 * 制作画面（スタジオ）。
 *
 * これまでの編集画面は、機能の一覧が先に来て、はじめての人がどこから触れば
 * よいか分からなかった。ここでは順番を「きく → えらぶ → ととのえる → 出す」に
 * 変え、真ん中に大きな実物のプレビューを置く。
 *
 * 大事にしていること:
 *  - プレビューは公開用のHTMLそのもの。編集画面だけの描き方を持たない。
 *    （持つと、編集画面で整えたのに公開したら崩れる、が起きる）
 *  - 色・書体・余白・角の丸みは、CSSを書かずに設定で決まる。
 *  - 保存できなかったときに「保存済み」と出さない。
 *  - 既存のサイトをそのまま開ける。従来の編集画面にもいつでも戻れる。
 */
import { createContext, useState, useContext, useEffect, useCallback, useMemo, useRef, useSyncExternalStore, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { readDesignChoice, saveDesignChoice, clearDesignChoice } from '@/lib/design-handoff';
import Link from 'next/link';
import { exportToHTML } from '@/lib/html-export';
import { affOnly, NO_PICKS, picked, withPicks } from '@/lib/affiliate/picks';
import { previewNews, type NewsRow } from '@/lib/news-list';
import { hasSchedule, installSchedule } from '@/lib/scheduling/setup';
import { useBookingState } from '@/components/studio/useBookingState';
import QuickBarPanel from '@/components/studio/QuickBarPanel';
import { readBar, type QuickBar } from '@/lib/quick-bar';
import { arrivalDecision, canRecoverStudioDraft, draftRestoreDecision } from '@/lib/studio-draft';
import { makeStarterSite, exampleFor } from '@/lib/studio-start';
import { StudioIntake, StudioMood } from '@/components/studio/StudioStart';
import {
  DESIGN_PRESETS, DEFAULT_DESIGN, normalizeDesign, SITE_FONTS, type SiteDesign,
} from '@/lib/site-design';
import {
  BLOCK_DEFS, BLOCK_GUIDES, INDUSTRY_CHOICES, blockLabel, defaultBlockData, fieldShown, fieldValue, isPhotoList, optionsOf,
  type FieldDef, type IntakeAnswers,
} from '@/lib/studio-schema';
import { cleanTrade, industryName, OTHER_INDUSTRY, tradeOf } from '@/lib/industries';
import ContactDelivery, { useContactForms, useFormSamples } from '@/components/studio/ContactDelivery';
import { linkedVia, previewLaruForm } from '@/lib/site-form';
import { meetingsLive, previewMeetings } from '@/lib/meetings';
import MeetingPick, { useMeetings } from '@/components/studio/MeetingPick';
import FaqSource, { useSiteFaq } from '@/components/studio/FaqSource';
import { PriceDayBar, PriceDayHint, usePriceDay } from '@/components/studio/PriceDay';
import { PRICE_BLOCKS } from '@/lib/price-day';
import { faqFromLaru, previewFaq } from '@/lib/site-faq';
import { createClient as createBrowserSupabase } from '@/lib/supabase/client';
import { readProfile } from '@/lib/hp-account/web-data';
import { hasServiceAccess } from '@/lib/subscription-access';
import { cleanIncomingText } from '@/lib/safe-markup';
import { checkPublishReadiness, blockingItems, openFirst, placeholderPlaces, placesText, readyLabel, type ReadyItem } from '@/lib/publish-readiness';
import { clearExamples } from '@/lib/draft-fill';
import DraftFill from '@/components/studio/DraftFill';
import { resolveTarget, targetPath, type FixTarget } from '@/lib/readiness-targets';
import { guideFor } from '@/lib/field-guides';
import { publishCompletion } from '@/lib/publish-result';
import { canonicalBase } from '@/lib/public-site-url';
import { withPreviewBridge } from '@/lib/preview-frame';
import { ImageField, FocalField, ImageUploadContext } from '@/components/studio/ImageField';
import { editStudioBlock } from '@/lib/studio-image';
import { STUDIO_PALETTES } from '@/lib/studio-palettes';
import { CompareStudio, type ComparisonSection } from '@/components/studio/CompareStudio';
import { studioChanges } from '@/lib/studio-comparison';
import { useStudioHistory } from '@/components/studio/useStudioHistory';
import { listTextEditKey } from '@/lib/studio-history';
import BlockList, { BlockIcon } from '@/components/studio/BlockList';
import { hasPartner, isB } from '@/lib/ab-test';
import { Plus, Film, ChevronUp, ChevronDown, Check, CircleHelp } from 'lucide-react';
import { HELP_LIVE, helpUrl } from '@/lib/help/live';
import { useLaruNamed } from '@/lib/shell-brand';
import SectionCraft from '@/components/studio/SectionCraft';
import DirectionEditor from '@/components/studio/DirectionEditor';
import DesignAssistant from '@/components/studio/DesignAssistant';
import LinkPick, { LINK_KEYS, LinkPlace } from '@/components/studio/LinkPick';
import PageList from '@/components/studio/PageList';
import { showPage } from '@/lib/page-switch';
import { SAMPLE_OF_INDUSTRY } from '@/lib/samples/paths';
import { BusinessFactsPanel, FactSuggest } from '@/components/studio/BusinessFacts';
import { applyDesignPlan, type DesignChangePlan } from '@/lib/design-change';
import { normalizeBusinessFacts, factsFromIntake, hasFacts, factsForSection, type BusinessFacts } from '@/lib/business-facts';
import { planStyleDirection } from '@/lib/style-direction-plan';
import { colorRolesOf, ROLE_LABEL, type RoleKey } from '@/lib/theme-roles';
import SectionAssistant from '@/components/studio/SectionAssistant';
import {aiFields, applySectionProposal, type SectionProposal} from '@/lib/studio-ai';
import {readComposition,clearComposition,buildComposition} from '@/lib/studio-composition';
import { trackSiteCreate, trackPublishAttempt, trackPublish, trackPurchaseComplete } from '@/lib/funnel';
import './studio-editor.css';
import type { Block, Page, SEOSettings } from '@/types/laruHP';

/* ─────────────────────────────────────────────────────────────────────── */

const EMPTY_SEO: SEOSettings = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };

interface StudioSettings {
  colorScheme: string;
  designStyle: string;
  fontFamily: string;
  accentColor: string;
  heroLayout: 'center' | 'left' | 'split';
  headerStyle: 'transparent' | 'solid' | 'colored';
  animLevel: 'none' | 'subtle' | 'full';
  larubot: boolean;
  laruseo: boolean;
  notifyEmail: string;
  /* アクセス解析（GA4）の測定ID。旧エディタにしか入力欄が無く、
     制作スタジオから公開した人は設定する場所に辿り着けなかった。 */
  gaTrackingId: string;
  customCss: string;
  /* 「サイト全体の設定」。null は未設定。
     以前からある作品には、この設定そのものが無い。無いものに既定値を入れて
     保存すると、色・余白・角丸・写真の比率が新しく指定され、見え方が変わる。
     利用者が使いはじめると決めたときだけ入る。 */
  design: SiteDesign | null;
  designPreset: string;
  globalFooter?: Record<string, unknown>;
  /* 見た目の案（構成から、選び直す）を採用したときだけ入る。'' は未採用 */
  styleDirection?: string;
  motionProfile?: string;
  /* 会社の情報（本人が書いた事実の控え。lib/business-facts.ts）。保存はするが、公開HTMLへは渡さない
     （toExportSettings に入れない）。undefined は以前のサイト＝鍵ごと送らない */
  businessFacts?: BusinessFacts;
  /* スマホの下に出すボタン（lib/quick-bar.ts）。undefined は、まだ触っていないサイト＝鍵ごと送らない */
  quickBar?: QuickBar;
}

interface StudioSite {
  name: string;
  pages: Page[];
  settings: StudioSettings;
}

type SaveState =
  | { kind: 'clean'; at: Date | null }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'failed'; message: string };


/** 見た目の設定を、公開HTMLが受け取る形にそろえる */
function toExportSettings(s: StudioSettings) {
  return {
    colorScheme: s.colorScheme,
    style: 'clean',
    designStyle: s.designStyle,
    fontFamily: s.fontFamily,
    accentColor: s.design?.accent || s.accentColor,
    heroLayout: s.heroLayout,
    headerStyle: s.headerStyle,
    animLevel: s.animLevel,
    larubot: s.larubot,
    laruseo: s.laruseo,
    notifyEmail: s.notifyEmail,
    gaTrackingId: s.gaTrackingId,
    customCss: s.customCss,
    /* 未設定なら、鍵ごと送らない。settings_json_patch は差分の合成なので、
       送らなければ保存されている状態（未設定）のまま残る。 */
    ...(s.design ? { design: s.design as unknown as Record<string, unknown> } : {}),
    designPreset: s.designPreset,
    globalFooter: s.globalFooter,
    ...(s.quickBar ? { quickBar: s.quickBar } : {}),
    /* 取り消しで案を外したときも保存で外れるよう、未採用は空文字で送る
       （settings_json_patch は差分の合成なので、送らない鍵は前の値が残る） */
    styleDirection: s.styleDirection || '',
    motionProfile: s.motionProfile || '',
  };
}

/**
 * 保存で送る設定。LARUbot・LARU SEO の入切は、この画面に無いので送らない
 * （契約したときにサーバーが入れた値・アプリで変えた値を、開いたままの画面が古い値へ戻さないように。2026-12-22）
 */
function toSavedSettings(s: StudioSettings) {
  const { larubot: _bot, laruseo: _seo, ...rest } = toExportSettings(s);
  void _bot; void _seo;
  return rest;
}

/* ── プレビュー ─────────────────────────────────────────────────────────
   公開用のHTMLを iframe に流し込む。

   以前は srcdoc をそのまま使っていた。srcdoc は親と同じ生成元なので、
   中で動いたスクリプトが親（＝ログイン済みの編集画面）の window に手が届く。
   公開HTMLの中身は、人が打った文字だけとは限らない（AI生成・取り込み・連携先の
   応答が同じ欄に入る）。中で何かが動いたとしても、編集画面には届かない形にする。

   そのため sandbox="allow-scripts" だけを付ける。allow-same-origin は付けない。
   こうすると iframe は生成元を持たない別の箱になり、
     ・中から親の DOM・Cookie・localStorage へ触れない
     ・親からも中の document へ触れない
   代わりに、節を選ぶ／位置を戻すといったやり取りは postMessage で行う。
   受け取る側は必ず送信元（window オブジェクトそのもの）を確認する。 */

function Preview({ html, device, pageId, selectedId, selectedField, onSelect, onPage }: {
  html: string;
  /** 見ているページ（替わったら、上から見せる） */
  pageId: string;
  /** 完成像のメニューを押した */
  onPage: (id: string) => void;
  device: 'pc' | 'sp';
  selectedId: string | null;
  selectedField: string;
  onSelect: (id: string, kind?: string) => void;
}) {
  const srcDoc = useMemo(() => withPreviewBridge(html), [html]);
  /* 直すたびに枠を作り直すので、新しい絵が出るまでの間、真ん中が白くなっていた（1 文字ごとにちらつく）。
     前の枠を上に残し、下で用意した新しい枠が「描けた」と知らせてきたら、前の枠を外す。2026-12-28 */
  const [shown, setShown] = useState('');
  const docs = shown && shown !== srcDoc ? [srcDoc, shown] : [srcDoc];
  const newest = useRef(srcDoc);
  useEffect(() => { newest.current = srcDoc; }, [srcDoc]);
  /** その枠を見せる（用意しているあいだに、もっと新しい枠になっていたら、そちらを待つ） */
  const reveal = useCallback((doc: string) => { if (newest.current === doc) setShown(doc); }, []);
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const scrollRef = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({width:0,height:0});
  const selectedRef = useRef(selectedId);
  const selectedFieldRef=useRef(selectedField);
  useEffect(()=>{selectedFieldRef.current=selectedField},[selectedField]);
  useEffect(()=>{selectedRef.current=selectedId},[selectedId]);
  useEffect(() => { const el=box.current; if(!el)return; const ro=new ResizeObserver(([e])=>setSize({width:e.contentRect.width,height:e.contentRect.height}));ro.observe(el);return()=>ro.disconnect(); }, []);
  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  const onPageRef = useRef(onPage);
  useEffect(() => { onPageRef.current = onPage; }, [onPage]);
  useEffect(() => { scrollRef.current = 0; }, [pageId]);

  /**
   * 枠の中を描き直させる。
   *
   * 中の文書には触れない（生成元を持たない箱にしてある）ので、
   * 外から大きさをほんのわずか動かす。0.5px は目に見えない。
   */
  const repaint = useCallback(() => {
    for (const el of frames.current.values()) requestAnimationFrame(() => {
      const h = el.getBoundingClientRect().height;
      if (!h) return;
      el.style.height = `${parseFloat(el.style.height || '0') + 0.5}px`;
    });
  }, []);

  const post = useCallback((msg: Record<string, unknown>) => {
    for (const el of frames.current.values()) el.contentWindow?.postMessage({ source: 'lhp-studio', ...msg }, '*');
  }, []);

  /* 受け取るのは、この iframe の window から来たものだけ。
     生成元は「無し」になるので、origin ではなく送信元そのもので確かめる。 */
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const from = [...frames.current].find(([, el]) => e.source === el.contentWindow)?.[0];
      if (from === undefined) return;
      const d = e.data as { source?: string; type?: string; id?: string; kind?: string; y?: number } | null;
      if (!d || d.source !== 'lhp-studio-preview') return;
      if (d.type === 'ready') {
        // 中の文書が生きた瞬間。ここで枠の大きさをわずかに動かして描き直させる。
        // 作った直後に動かしても、そのときはまだ中が空なので効かない。
        // **「読み込みが終わった」を教えてくれるのは、この便りだけ。**
        repaint();
        if(selectedRef.current)post({type:'select',id:selectedRef.current,focus:selectedFieldRef.current==='bgImage'?'image':'text',align:'start'});
        else post({type:'scrollTo',y:scrollRef.current});
        // 入れ替えるのは、写真まで描けてから（下の onLoad）。写真が遅いときは、待ちすぎない
        window.setTimeout(() => reveal(from), 900);
        return;
      }
      if (d.type === 'scroll') { scrollRef.current = Number(d.y) || 0; return; }
      if (d.type === 'select') { onSelectRef.current(String(d.id || ''),String(d.kind||'')); return; }
      if (d.type === 'page') onPageRef.current(String(d.id || ''));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [post, repaint, reveal]);

  useEffect(() => { post({ type: 'select', id: selectedId || '', focus:selectedField==='bgImage'?'image':'text',align:'start' }); }, [selectedId, selectedField, size.height, post]);

  const frameWidth=device==='sp'?390:1100;
  const scale=Math.min(1,size.width/frameWidth)||1;
  const frameHeight=Math.max(200,size.height/scale);

  /*
   * 2026-09-17: **できあがりが出ない／途中で切れる**を直した。
   *
   * 本番で開くと、真ん中のプレビューが白いままか、上の200pxだけ描かれて
   * 残りが切れていた。枠の大きさも位置も正しく、中のHTMLも正しい。
   * 枠の高さを1px動かすと、その場で全部出た。
   *
   * 起きていたこと。
   *   1. 入れ物の大きさは ResizeObserver で**あとから**分かる。最初は 0。
   *   2. だから枠は 1100×200 で作られ、その大きさで一度描かれる。
   *   3. 大きさが分かって 1100×620 に変わる。
   *   4. **中の文書が描き直されない。** 200pxぶんの古い絵が残る。
   *
   * ここは「完成像を見ながら作る」と言って売っている画面そのもので、
   * 出ないと、作りかけの人はそこで手を止める。
   *
   * 直し方は2つ。
   *   ・大きさが分かるまで枠を作らない（＝作った直後に大きさが変わらない）
   *   ・それでも大きさが変わったとき（窓の幅、パソコン⇔スマホ、
   *     パネルの開閉）は、1px動かして描き直させる
   */
  const measured = size.width > 0 && size.height > 0;
  // 大きさが変わったとき（窓の幅、パソコン⇔スマホ、パネルの開閉）も描き直させる。
  // 作った直後は中がまだ空なので、そちらは上の ready の便りで行う。
  useEffect(() => { repaint(); }, [frameHeight, frameWidth, repaint]);

  // srcDoc の再ナビゲーションは親の「戻る」履歴を増やす。新しい隔離フレームの
  // 初期文書として置き換え、選択・スクロールは上の ready 往復で戻す。
  return <div ref={box} className="se-frame-box">{measured && docs.map((doc) => (
    <iframe key={doc} ref={(el) => { const m = frames.current; if (el) m.set(doc, el); return () => { m.delete(doc); }; }} title="できあがりの見え方" sandbox="allow-scripts" srcDoc={doc}
      onLoad={() => { window.setTimeout(() => reveal(doc), 90); }}
      style={{width:frameWidth,height:frameHeight,transform:`scale(${scale})`,transformOrigin:'top left',left:Math.max(0,(size.width-frameWidth*scale)/2)}}/>
  ))}</div>;

}

/* ── 入力の部品 ───────────────────────────────────────────────────────── */

/** group：押すものが 2 つ以上ある所。label で包むと、見出しや説明の字を押しただけで、最初のボタンが押されてしまう */
function Row({ label, hint, group = false, children }: { label: string; hint?: string; group?: boolean; children: React.ReactNode }) {
  const Box = group ? 'div' : 'label';
  return (
    <Box className="block mb-4" {...(group ? { role: 'group', 'aria-label': label } : {})}>
      <span className="block text-[13px] font-bold text-slate-700 mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-500 mt-1 leading-relaxed">{hint}</span>}
    </Box>
  );
}

const inputCls = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-sky-400/60';

/** 「公開の準備」から開いた欄。その欄の近くに、書き方の案内を出す */
const JumpContext = createContext<{ path: string; guide: string; assist: (() => void) | null }>({ path: '', guide: '', assist: null });
function JumpGuide({ path }: { path: string }) {
  const jump = useContext(JumpContext);
  if (!jump.path || jump.path !== path || (!jump.guide && !jump.assist)) return null;
  return (
    <div className="se-jump-guide" data-jump-guide>
      <b>書き方</b>{jump.guide}
      {/* 本人の情報から、この欄の文案を作る（既存の「AIに相談」） */}
      {jump.assist && <div><button type="button" className="se-jump-assist" data-jump-assist onClick={jump.assist}>使う情報を書いて、AIに文案を頼む</button></div>}
    </div>
  );
}

function Field({ def, value, onChange, path = def.key }: {
  def: FieldDef;
  value: unknown;
  onChange: (next: unknown) => void;
  /** 編集欄の位置（data-field-path）。繰り返し項目の中では "items.2.title" のようになる */
  path?: string;
}) {
  const uploadState=useContext(ImageUploadContext);
  if (def.type === 'toggle') {
    return (
      <div className="mb-4">
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} className="w-4 h-4 accent-sky-600" />
          <span className="text-[13px] font-bold text-slate-700">{def.label}</span>
        </label>
        {/* 切り替えにも、使いどころの説明を出す（スライドの「画面の幅いっぱいに出す」など） */}
        {def.hint && <p className="text-[11px] text-slate-500 mt-1">{def.hint}</p>}
      </div>
    );
  }
  if (def.type === 'list') {
    const arr = Array.isArray(value) ? value : [];
    if (def.ofStrings) {
      return (
        <fieldset className="mb-4">
          <legend className="text-[13px] font-bold text-slate-700 mb-1.5">{def.label}</legend>
          <div className="space-y-2">
            {arr.map((v, i) => (
              <div key={i} className="flex gap-2 flex-wrap" data-field-path={`${path}.${i}`}>
                {isPhotoList(def) ? <div className="min-w-0 flex-1"><ImageField label={`写真 ${i+1}`} value={v} onChange={url=>onChange(arr.map((x,j)=>j===i?url:x))}/></div> : <input className={inputCls} aria-label={`${def.label} ${i+1}`} value={String(v ?? '')}
                  onChange={e => onChange(arr.map((x, j) => j === i ? e.target.value : x))} />}
                <button type="button" disabled={uploadState.pending} className="px-2 text-slate-500 hover:text-red-600"
                  onClick={() => onChange(arr.filter((_, j) => j !== i))}>削除</button>
                <div className="basis-full"><JumpGuide path={`${path}.${i}`} /></div>
              </div>
            ))}
            <button type="button" disabled={uploadState.pending} className="text-[12px] font-bold text-sky-700 hover:underline"
              onClick={() => onChange([...arr, ''])}>＋ 追加する</button>
          </div>
          {def.hint && <p className="text-[11px] text-slate-500 mt-1">{def.hint}</p>}
        </fieldset>
      );
    }
    return (
      <div className="mb-5">
        <div className="text-[13px] font-bold text-slate-700 mb-2">{def.label}</div>
        <div className="space-y-3">
          {arr.map((item, i) => (
            <div key={i} className="border border-slate-200 rounded-lg p-3 bg-slate-50">
              <div className="flex justify-between items-center mb-2">
                <span className="text-[11px] font-bold text-slate-500">{i + 1}件目</span>
                <div className="flex gap-2 text-[11px]">
                  {i > 0 && <button type="button" disabled={uploadState.pending} className="text-slate-500 hover:text-slate-900"
                    onClick={() => { const a = [...arr]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; onChange(a); }}>上へ</button>}
                  {i < arr.length - 1 && <button type="button" disabled={uploadState.pending} className="text-slate-500 hover:text-slate-900"
                    onClick={() => { const a = [...arr]; [a[i + 1], a[i]] = [a[i], a[i + 1]]; onChange(a); }}>下へ</button>}
                  <button type="button" disabled={uploadState.pending} className="text-red-600 hover:underline"
                    onClick={() => onChange(arr.filter((_, j) => j !== i))}>削除</button>
                </div>
              </div>
              {(def.item || []).filter(sub => fieldShown(sub, item as Record<string, unknown>)).map(sub => (
                <div key={sub.key} data-field-path={`${path}.${i}.${sub.key}`}>
                  <Field def={sub} path={`${path}.${i}.${sub.key}`}
                    value={(item as Record<string, unknown>)?.[sub.key]}
                    onChange={next => onChange(arr.map((x, j) => j === i ? { ...(x as object), [sub.key]: next } : x))} />
                  <JumpGuide path={`${path}.${i}.${sub.key}`} />
                </div>
              ))}
            </div>
          ))}
          <button type="button" disabled={uploadState.pending} className="text-[12px] font-bold text-sky-700 hover:underline"
            onClick={() => onChange([...arr, { ...(def.itemDefault || {}) }])}>＋ 追加する</button>
        </div>
        {def.hint && <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{def.hint}</p>}
      </div>
    );
  }
  if (def.type === 'color') {
    return (
      <Row label={def.label} hint={def.hint}>
        <div className="flex gap-2 items-center">
          <input type="color" value={String(value || '#ffffff')} onChange={e => onChange(e.target.value)}
            className="w-9 h-9 rounded border border-slate-300 bg-transparent cursor-pointer" />
          <input className={inputCls} value={String(value ?? '')} placeholder="#ffffff"
            onChange={e => onChange(e.target.value)} />
        </div>
      </Row>
    );
  }
  if (def.key === 'bgImagePosition' || def.key === 'bgImagePositionSp') return <FocalField label={def.label} value={value} onChange={onChange}/>;
  if (def.type === 'select') {
    const options = optionsOf(def, value);
    return (
      <Row label={def.label} hint={options.find(o => o.value === String(value ?? ''))?.help ?? def.hint}>
        <select className={inputCls} value={String(value ?? '')} onChange={e => onChange(e.target.value)}>
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Row>
    );
  }
  if (def.type === 'pick') return <PickField def={def} value={value} onChange={onChange} />;
  if (def.type === 'number') {
    return (
      <Row label={def.label} hint={def.hint}>
        <input type="number" className={inputCls} value={String(value ?? '')} min={def.min} max={def.max}
          onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
      </Row>
    );
  }
  if (def.type === 'multiline') {
    return (
      <Row label={def.label} hint={def.hint}>
        <textarea className={`${inputCls} min-h-[92px] leading-relaxed`} value={String(value ?? '')}
          placeholder={def.placeholder}
          onChange={e => onChange(cleanIncomingText(e.target.value))} />
      </Row>
    );
  }
  if (def.type === 'image') return <ImageField label={def.label} value={value} onChange={onChange}/>;
  if (LINK_KEYS.has(def.key)) return <LinkPick label={def.label} hint={def.hint} value={value} onChange={onChange} optional={path.includes('.')} inputClass={inputCls} />;

  return (
    <Row label={def.label} hint={def.hint}>
      <input className={inputCls} value={String(value ?? '')} placeholder={def.placeholder}
        onChange={e => onChange(cleanIncomingText(e.target.value, 400))} />
    </Row>
  );
}

/** アフィリエイトの商品・比べる表から選ぶ（選べるものは withPicks が入れる。lib/affiliate/picks.ts） */
function PickField({ def, value, onChange }: { def: FieldDef; value: unknown; onChange: (v: unknown) => void }) {
  const options = def.options ?? [], on = picked(value, options);
  if (!options.length) return <Row label={def.label}><p className="text-[12px] text-slate-600 leading-relaxed">{NO_PICKS}</p></Row>;
  const select = (current: string, put: (v: string) => void, none: string) => (
    <select className={inputCls} value={current} aria-label={def.label} onChange={e => put(e.target.value)}>
      <option value="">{none}</option>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  if (!def.many) return <Row label={def.label} hint={def.hint}>{select(on[0] ?? '', onChange, '選んでください')}</Row>;
  const swap = (i: number, j: number) => { const a = [...on]; [a[i], a[j]] = [a[j], a[i]]; onChange(a); };
  return (
    <fieldset className="mb-5">
      <legend className="text-[13px] font-bold text-slate-700 mb-2">{def.label}</legend>
      <ol className="space-y-2 mb-2">
        {on.map((id, i) => (
          <li key={id} className="flex items-center justify-between gap-2 border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 text-[13px]">
            <span className="min-w-0 truncate">{options.find(o => o.value === id)?.label}</span>
            <span className="flex gap-2 shrink-0 text-[11px]">
              {i > 0 && <button type="button" className="text-slate-500 hover:text-slate-900" onClick={() => swap(i, i - 1)}>上へ</button>}
              {i < on.length - 1 && <button type="button" className="text-slate-500 hover:text-slate-900" onClick={() => swap(i, i + 1)}>下へ</button>}
              <button type="button" className="text-red-600 hover:underline" onClick={() => onChange(on.filter(x => x !== id))}>外す</button>
            </span>
          </li>
        ))}
      </ol>
      {on.length < 12 && select('', v => { if (v && !on.includes(v)) onChange([...on, v]); }, '＋ 商品を足す')}
      {def.hint && <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{def.hint}</p>}
    </fieldset>
  );
}

/* ── 本体 ─────────────────────────────────────────────────────────────── */

/* 保存できていない内容の控え。
 *
 * ログインが切れた・契約が要ると言われた・回線が切れた――そのどれでも、
 * 打った内容が消えないようにする。前の版は次の3つで失敗していた:
 *   ・保存済みサイト（siteId あり）では控えを消していた。いちばん失いたくない
 *     「保存に失敗した既存サイトの編集」がまさに消えていた
 *   ・戻り先に siteId が無く、入り直すと4つの質問からやり直しになっていた
 *   ・保存に成功したときに、その保存に含まれていない**あとの編集**まで捨てていた
 *
 * 置き場は localStorage。別のタブで入り直す人がいるので、タブ内だけの
 * sessionStorage では足りない。代わりに次を守る:
 *   ・鍵にサイトIDを入れ、中に「どのアカウントのものか」を書く
 *   ・別のアカウントで開いたら使わない（他人の下書きを見せない）
 *   ・1日で捨てる
 *   ・保存できたら消す（ただし保存中に足した編集が残っているときは消さない）
 */
const DRAFT_PREFIX = 'laruhp.studio.draft:';

interface StudioDraft {
  /** どのアカウントのものか。分からないときは null（その場合は誰でも使える＝未ログインで作りかけたもの） */
  account: string | null;
  /** どのサイトのものか。まだ保存していないものは null */
  siteId: string | null;
  intake: IntakeAnswers;
  site: StudioSite;
  step: 'intake' | 'mood' | 'edit';
  at: number;
  /** 控えの元にした、サーバーの中身の版（lib/site-version.ts）。以前の控えには無い */
  baseVersion?: string | null;
}

const draftKey = (siteId: string | null) => `${DRAFT_PREFIX}${siteId || 'new'}`;

function readDraft(siteId: string | null, account: string | null): StudioDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(draftKey(siteId));
    if (!raw) return null;
    const d = JSON.parse(raw) as StudioDraft;
    if (!canRecoverStudioDraft(d, siteId, account)) return null;
    return d;
  } catch { return null; }
}

/** 控えを書く。書けたかどうかを返す（書けていないのに「残した」と言わないため） */
function writeDraft(d: StudioDraft): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(draftKey(d.siteId), JSON.stringify(d));
    return true;
  } catch { return false; }
}

function clearDraft(siteId: string | null): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(draftKey(siteId)); } catch { /* 消せなくても困らない */ }
}

/** まだ何も入っていない、新しいサイト */
const emptySite = (): StudioSite => ({
  name: '', pages: [], settings: {
    colorScheme: 'professional-blue', designStyle: 'modern', fontFamily: 'noto',
    accentColor: '#2563eb', heroLayout: 'center', headerStyle: 'solid', animLevel: 'subtle',
    /*
      売っている機能を、既定で切らない。

      ここが false のまま新規作成のPOSTに乗るので、DBの既定値
      （supabase/schema.sql の "larubot":true,"laruseo":true）が上書きされる。
      公開HTMLの判定は `settings.laruseo && blogId` なので、
      識別子が正しく入っていても**ブログの設置タグが1つも出ない。**

      しかも未連携のお知らせ（ダッシュボード）は laruseo が真のときだけ出る。
      **まさにこの状態では、警告すら出ない。**

      プランには「毎週AIがSEO記事を自動公開」と書いて売っている。
      既定は入り、使わない人が切る。逆にしてはいけない。
    */
    larubot: true, laruseo: true, notifyEmail: '', gaTrackingId: '', customCss: '',
    design: { ...DEFAULT_DESIGN }, designPreset: '',
  },
});

/** 見本の一覧から来たとき、その業種の見本だけを使う（業種を選び直したら、いつもの始め方） */
const sampleFor = (slug: string | null, industry: string): string | null => (slug && SAMPLE_OF_INDUSTRY[industry] === slug ? slug : null);
const industryOfSample = (slug: string | null) => Object.keys(SAMPLE_OF_INDUSTRY).find((k) => SAMPLE_OF_INDUSTRY[k] === slug) ?? null;
/** URL で選んで来た業種（案内のページ・見本の一覧から） */
const industryAsked = (params: { get(name: string): string | null }, sample: string | null) => INDUSTRY_CHOICES.find((c) => c.value === params.get('industry'))?.value ?? industryOfSample(sample);

const studioMobile = () => window.matchMedia('(max-width:900px)').matches;
const studioServerMobile = () => false;
const subscribeStudioMobile = (notify:()=>void) => {const mq=window.matchMedia('(max-width:900px)');mq.addEventListener('change',notify);return()=>mq.removeEventListener('change',notify)};
function StudioInner() {
  const params = useSearchParams();
  const named = useLaruNamed();
  const siteIdParam = params.get('siteId');
  const creationParam = params.get('creation');
  /** 見本の一覧（laruhp.com/demo）で「この形で作りはじめる」を押した見本。新しいサイトのときだけ使う */
  const sampleParam = !siteIdParam && /^[a-z0-9-]{1,40}$/.test(params.get('sample') ?? '') ? params.get('sample') : null;
  /** 案内のページや見本の一覧から来たところか（読み直したときは、URL に step が付いている） */
  const [arrival] = useState(() => ({ fresh: !siteIdParam && !params.get('step'), industry: siteIdParam ? null : industryAsked(params, sampleParam), sample: sampleParam }));
  // 下書きは初期描画では読まず、利用者の照合が済んだ後にだけ復元する。

  /* 案内ページなどで見せ方を選んでから来た場合、その選択を引き継ぐ。
     引き継ぐのは見せ方の名前だけ。既にあるサイトを開いたときは読まない
     （別のサイト・別のアカウントの設定が混ざらないようにするため）。 */
  const designParam = params.get('mood') || params.get('design') || '';
  const [handoff, setHandoff] = useState('');
  useEffect(() => {
    if (siteIdParam) return;
    const fromUrl = DESIGN_PRESETS.some(p => p.id === designParam) ? designParam : '';
    // ログインを挟むとURLの印は消える。端末に置き直してから読む
    if (fromUrl) saveDesignChoice(fromUrl);
    const kept = readDesignChoice();
    setHandoff(DESIGN_PRESETS.some(p => p.id === kept) ? kept : '');
  }, [siteIdParam, designParam]);

  const [siteId, setSiteId] = useState<string | null>(siteIdParam);
  // この画面で作成した直後の URL 更新では読み込み直さない。
  // 保存中の追加編集と履歴を保ち、実際の再読み込み時には通常の所有者 API を通す。
  const createdHere = useRef<string | null>(null);
  const [step, restoreStep] = useState<'intake' | 'mood' | 'edit'>(
    siteIdParam ? 'edit' : 'intake',
  );
  const setStep = useCallback((next: 'intake' | 'mood' | 'edit') => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('step') !== next) {
      url.searchParams.set('step', next);
      window.history.pushState(null, '', url);
    }
    restoreStep(next);
  }, []);
  const [loading, setLoading] = useState(!!siteIdParam);
  const [loadError, setLoadError] = useState('');

  const [intake, setIntake] = useState<IntakeAnswers>(() => {
    /* 保存済みのサイトを開くときは、業種は読み込んだ値で決める（それまでは不明）。
       以前は既定の「美容」が入り、読み直すたびに業種が美容へ戻っていた */
    const industry = siteIdParam ? '' : industryAsked(params, sampleParam) ?? 'beauty';
    return {industry, name: '', area: '', audience: '', goal: exampleFor(industry).goal, description: ''};
  });

  const { site, setSite, resetSite: resetHistory, undo, redo, canUndo, canRedo, breakGroup } = useStudioHistory<StudioSite>(emptySite);

  const [comparisonBase,setComparisonBase]=useState<StudioSite|null>(null);
  const [comparison,setComparison]=useState<{beforeHtml:string;currentHtml:string;sections:ComparisonSection[];changes:string[]}|null>(null);
  const resetSite=useCallback((value:StudioSite)=>{resetHistory(value);setComparisonBase(null);setComparison(null);},[resetHistory]);

  const stepContent = useRef({ hasPages: false, hasName: false });
  useEffect(() => { stepContent.current = { hasPages: site.pages.length > 0, hasName: !!intake.name.trim() }; }, [site.pages.length, intake.name]);
  useEffect(() => {
    const onBack = () => {
      const requested = new URL(window.location.href).searchParams.get('step');
      const next = requested === 'edit' && stepContent.current.hasPages ? 'edit'
        : requested === 'mood' && stepContent.current.hasName ? 'mood'
        : siteIdParam && stepContent.current.hasPages ? 'edit' : 'intake';
      restoreStep(next);
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [siteIdParam]);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('step') !== step) {
      url.searchParams.set('step', step);
      window.history.replaceState(null, '', url);
    }
  }, [step]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deviceChoice, setDevice] = useState<'pc' | 'sp' | null>(null);
  const mobile=useSyncExternalStore(subscribeStudioMobile,studioMobile,studioServerMobile);
  const device=deviceChoice??(mobile?'sp':'pc');
  const [panel, setPanel] = useState<'block' | 'design' | 'ready'>('block');
  const [mobileTool,setMobileTool]=useState<'preview'|'blocks'|'settings'>('preview');
  const [widePreview,setWidePreview]=useState(false);
  const [historyNote,setHistoryNote]=useState('');
  const [fieldFocus,setFieldFocus]=useState('');
  const [craftTab,setCraftTab]=useState<'content'|'appearance'|'assistant'>('content');
  const [sheetExpanded,setSheetExpanded]=useState(false);
  const [creationNote,setCreationNote]=useState('');
  const [focusRequest,setFocusRequest]=useState(0);
  const [uploads,setUploads]=useState(0);
  const undoEdit=useCallback(()=>{if(uploads||!canUndo)return;undo();setHistoryNote('変更を取り消しました。保存すると反映されます。');},[uploads,canUndo,undo]);
  const redoEdit=useCallback(()=>{if(uploads||!canRedo)return;redo();setHistoryNote('変更をやり直しました。保存すると反映されます。');},[uploads,canRedo,redo]);
  useEffect(()=>{
    if(step!=='edit'||loading||loadError||comparison)return;
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){setWidePreview(false);return;}
      const target=e.target as HTMLElement;
      if(target.closest('input,textarea,select,[contenteditable]')||!(e.metaKey||e.ctrlKey)||e.altKey)return;
      if(e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)redoEdit();else undoEdit();}
      else if(e.key.toLowerCase()==='y'){e.preventDefault();redoEdit();}
    };
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[step,loading,loadError,comparison,undoEdit,redoEdit]);
  const reportUpload=useCallback((active:boolean)=>setUploads(n=>Math.max(0,n+(active?1:-1))),[]);
  const settingsPane=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(!fieldFocus)settingsPane.current?.scrollTo({top:0});},[selectedId,craftTab,fieldFocus]);
  useEffect(()=>{if(!fieldFocus)return; const frame=requestAnimationFrame(()=>{const el=settingsPane.current?.querySelector<HTMLElement>(`[data-field-key="${fieldFocus}"]`);if(el)settingsPane.current?.scrollTo({top:el.offsetTop-80,behavior:'instant'});});return()=>cancelAnimationFrame(frame)},[fieldFocus,focusRequest]);
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'clean', at: null });
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  /*
    公開したあと、**その住所を画面に出す。**

    これまでは公開を押すと「公開しました」という5文字が出るだけで、
    **URLがどこにも出なかった。** 作り終えて、いちばん見たいものが出ない。

    公開APIは前から `slug` を返している（app/api/sites/[id]/publish）。
    一覧画面はそれを使っているのに、ここは捨てていた。
    名刺やSNSに載せるのはこの住所なので、押したその場に出す。
  */
  const [publicUrl, setPublicUrl] = useState('');
  const publicSiteRef = useRef<{ slug: string | null; custom_domain: string | null }>({ slug: null, custom_domain: null });
  const [savedSincePublish, setSavedSincePublish] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  /*
    公開に契約が要るのは、そのとおり。止める場所としても正しい
    （app/api/sites/[id]/publish/route.ts）。問題はその出し方だった。

    APIは { error: 'subscription_required', message: '…' } を返すのに、
    ここは error のほうを拾って画面に出していた。つまり、サイトを作り終えて
    公開を押した人に**「subscription_required」という生の文字**が出ていた。

    そこはお金を払う直前の一瞬で、この製品でいちばん高い1行。
    しかも、ここからプランへ行く導線が無かった。
    編集画面（builder）と一覧（dashboard）にはプラン選択が出る作りがあるのに、
    **いちばん新しい制作画面にだけ無かった。**
  */
  const [planNeeded, setPlanNeeded] = useState(false);
  /** ログイン中の利用者。控えの持ち主の照合と、通知先の案内に使う */
  const [account, setAccount] = useState<{ id: string; email: string | null } | null>(null);
  /** 利用者が誰か（または分からないこと）が決まったか。控えを戻す前に必ず待つ */
  const [accountResolved, setAccountResolved] = useState(false);
  /** 控えをこの端末に書けているか。書けていないのに「残した」と言わない */
  const [draftKept, setDraftKept] = useState(false);
  const draftKeptRef = useRef(false);
  useEffect(() => { draftKeptRef.current = draftKept; }, [draftKept]);
  /** 読み込み後に、保存できていなかった編集を戻したとき */
  const [restoredDraft, setRestoredDraft] = useState(false);
  /** 作りかけを開いたけれど、別の業種・見本を選んで来ている。「新しく作る」のボタンを出す */
  const [startNew, setStartNew] = useState(false);

  /* 保存できない理由のうち、利用者の側で手当てが要るもの。
     端末への保存結果は draftKept を見て案内する。
       login … ログインが切れている（401）
       plan  … 契約が無い / 件数の上限（403）*/
  const [blocked, setBlocked] = useState<null | { kind: 'login' | 'plan'; message: string }>(null);

  const siteRef = useRef(site);
  useEffect(() => { siteRef.current = site; }, [site]);
  /* 押した瞬間の状態で判断したいので、控えを持つ。
     useCallback の中の saveState は、作られた時点の値のまま古くなる。 */
  const saveStateRef = useRef<SaveState>({ kind: 'clean', at: null });
  /** 保存できた回数（問い合わせの「届け方」が、保存のあとで larubot とつなぐために見る） */
  const [saves, setSaves] = useState(0);
  useEffect(() => { saveStateRef.current = saveState; }, [saveState]);
  const publishingRef = useRef(false);
  const editSeq = useRef(0);
  /** サーバが最後に保存した時刻。これより後の控えだけを戻す */
  const serverSavedAt = useRef(0);
  /** サーバーに保存されている中身の版（lib/site-version.ts）。保存・公開のときに送り、食い違えば書かせない */
  const serverVersion = useRef<string | null>(null);
  /** 別の画面・端末の保存と食い違って、保存（公開）できなかった */
  const [conflict, setConflict] = useState(false);
  /** 自動では戻さなかった控え（控えを作ったあとに、別の画面・端末で保存されている） */
  const [heldDraft, setHeldDraft] = useState<StudioDraft | null>(null);
  /** 保存されている業種（読み込んだ値）。控えや既定値で上書きしない */
  const serverIndustry = useRef('');
  const serverTrade = useRef('');   // 保存してある「自分で書いた業種」
  /** 保存されている「検索に出さない」設定（SEO設定画面で変える）。未保存のサイトは null */
  const [savedNoIndex, setSavedNoIndex] = useState<boolean | null>(null);
  const [businessInfo, setBusinessInfo] = useState<unknown>(null);
  const [affiliate, setAffiliate] = useState<Record<string, unknown>>({});
  /** この画面で足した、検索に出す店の情報（次の保存でいっしょに送る） */
  const infoPatch = useRef<Record<string, unknown> | null>(null);
  const [filling, setFilling] = useState(false);
  const [assistTool, setAssistTool] = useState<'words' | 'reference' | 'director' | undefined>(undefined);
  const serverHadContent = useRef(false);
  /** 控えを戻す処理を1回だけにする */
  const restoreDone = useRef(false);
  // 読み込みで入れ替えた分は「編集」ではない。
  // ここを時間差（setTimeout）で打ち消すと、順番によって未保存のまま残る。
  const hydrating = useRef(true);
  /** 最後に見た中身。同じ中身でもう一度呼ばれただけ（開発のときの二重の呼び出し）を「編集」と数えない */
  const seenSite = useRef<StudioSite | null>(null);

  useEffect(() => {
    if (seenSite.current === site) return;
    seenSite.current = site;
    if (hydrating.current) { hydrating.current = false; return; }
    editSeq.current += 1;
    setSaveState(prev => (prev.kind === 'saving' ? prev : { kind: 'dirty' }));
  }, [site]);

  /* ログイン中の利用者を1度だけ調べる。
     控えの持ち主の照合（別アカウントの下書きを見せない）と、
     通知先の案内（専用の届け先が空のとき、どこへ届くか）に使う。
     取れなくても画面は動く。 */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        /* この端末に残っている手形（cookie）から読む。
           控えの持ち主を見分けるのが目的なので、サーバへ問い合わせる必要はない。
           手形が無効でも「誰の控えか」の照合はできる。 */
        const sb = createBrowserSupabase();
        const { data: sess } = await sb.auth.getSession();
        let u = sess?.session?.user ?? null;
        if (!u) {
          const { data } = await sb.auth.getUser();
          u = data?.user ?? null;
        }
        if (!alive) return;
        setAccount(u ? { id: u.id, email: u.email ?? null } : null);
      } catch { /* 分からないままにする */ } finally {
        if (alive) setAccountResolved(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  /* 保存できないまま残っていた編集を戻す。
     利用者が誰か決まってから、1回だけ行う。
       ・別のアカウントの控えは使わない（消す）
       ・サーバの保存より前の控えは使わない
       ・中身が空の控えで、保存済みの中身を上書きしない
     戻したものは「未保存」のままにする（勝手に保存はしない）。 */
  useEffect(() => {
    if (!accountResolved || loading || loadError || restoreDone.current) return;
    restoreDone.current = true;
    const kept = readDraft(siteIdParam, account?.id ?? null);
    if (!kept) {
      // 別アカウントのものが残っていれば、ここで消す
      try {
        const foreign = JSON.parse(localStorage.getItem(draftKey(siteIdParam)) || 'null');
        if (foreign?.account && account && foreign.account !== account.id) clearDraft(siteIdParam);
      } catch { /* 壊れた控えは使わない */ }
      const choice=!siteIdParam?readComposition(creationParam):null;
      if(choice){const built=buildComposition(choice);resetSite(built.site);setIntake(built.intake);setSelectedId(built.site.pages[0]?.blocks[0]?.id??null);restoreStep('edit');hydrating.current=false;clearComposition();setCreationNote('案内ページでつくった内容を引き継ぎました。写真と情報を確かめて、続きを仕上げましょう。');}
      return;
    }
    if (!siteIdParam) {
      const way = arrivalDecision(kept, arrival);
      if (way === 'follow') {
        // 前は、質問に答えただけ。答えは残して、いま選んだ業種（見本）で始める
        const industry = arrival.industry ?? kept.intake.industry;
        setIntake({ ...kept.intake, industry, goal: industry === kept.intake.industry ? kept.intake.goal : exampleFor(industry).goal });
        return;
      }
      resetSite(kept.site); setIntake(kept.intake); restoreStep(kept.step);
      if (way === 'ask') setStartNew(true);
      if(creationParam){setCreationNote('前回の下書きを優先しました。案内ページの見本で上書きしていません。');clearComposition();}
      setRestoredDraft(true); hydrating.current = false; return;
    }
    if (kept.siteId !== siteIdParam) return;
    const decision = draftRestoreDecision(kept, serverVersion.current, serverSavedAt.current);
    if (decision === 'skip') return;
    if (decision === 'hold') { setHeldDraft(kept); return; }
    const keptHasContent = kept.site?.pages?.some(pg => (pg.blocks ?? []).length > 0);
    if (!keptHasContent && serverHadContent.current) return;
    resetSite(kept.site);
    // 業種は控えではなく保存済みの値（以前の控えには、既定の「美容」が入っていることがある）
    setIntake({ ...kept.intake, industry: serverIndustry.current });
    setRestoredDraft(true);
    hydrating.current = false;                      // これは「未保存の編集」として扱う
  }, [accountResolved, loading, loadError, account, siteIdParam, creationParam, resetSite, arrival]);

  /* 保存できていない内容を、この端末に控える。
     保存済みのサイトでも控える（保存に失敗した編集こそ失いたくない）。
     保存できたときだけ、下の save() が消す。

     控えるのは「保存できていない状態のとき」だけ。
     読み込みの途中や、保存済みでそのままのときに書くと、
     まだ中身が入っていない画面の姿を控えてしまい、次に開いたときに
     それを戻して**保存済みの中身を空で上書きする**。 */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (loading || loadError || !accountResolved || !restoreDone.current) return;
    if (saveState.kind === 'clean' && !(!siteId && intake.name.trim())) return;
    if (step === 'intake' && site.pages.length === 0 && !intake.name.trim()) return;
    const kept = writeDraft({
      account: account?.id ?? null, siteId, intake, site, step, at: Date.now(), baseVersion: serverVersion.current,
    });
    setDraftKept(kept);
  }, [siteId, site, intake, step, account, accountResolved, saveState.kind, loading, loadError]);

  /* 保存できていないまま閉じようとしたら、ブラウザに確認させる。
     未保存（dirty）だけでなく、保存中（saving）と保存失敗（failed）も止める。
     失敗したまま閉じるのが、いちばん失いやすい。 */
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const k = saveStateRef.current.kind;
      if (k !== 'dirty' && k !== 'saving' && k !== 'failed') return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  /* ── 読み込み ── */
  useEffect(() => {
    if (!siteIdParam) return;
    if (createdHere.current === siteIdParam) {
      createdHere.current = null;
      return;
    }
    let alive = true;
    (async () => {
      try {
        // 保存されている内容をそのまま見たい。ブラウザの控えを使わせない
        const res = await fetch(`/api/sites/${siteIdParam}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(res.status === 401 ? 'ログインが必要です' : `サイトを開けませんでした (${res.status})`);
        const loaded = await res.json();
        const s = loaded.site;
        if (!alive || !s) return;
        serverVersion.current = typeof loaded.content_version === 'string' ? loaded.content_version : null;
        const raw = s.blocks_json;
        const pages: Page[] = raw?.v === 2 && Array.isArray(raw.pages) && raw.pages.length
          /* トップページの検索設定が無い以前のサイト（v2 でも page.seo が無いもの）は、サイトの検索設定を使う。
             公開・書き出しも同じく seo_json を使う。空のまま保存すると seo_json を空で上書きしてしまう */
          ? raw.pages.map((pg: Page, i: number) => (i === 0 && !pg.seo ? { ...pg, seo: { ...EMPTY_SEO, ...(s.seo_json || {}) } } : pg))
          : [{ id: 'page-main', name: 'トップページ', path: '/', blocks: Array.isArray(raw) ? raw : [], seo: { ...EMPTY_SEO, ...(s.seo_json || {}) } }];
        const st = (s.settings_json || {}) as Record<string, unknown>;
        resetSite({
          name: s.name || '',
          pages,
          settings: {
            colorScheme: (st.colorScheme as string) || 'professional-blue',
            designStyle: (st.designStyle as string) || 'modern',
            fontFamily: (st.fontFamily as string) || 'noto',
            accentColor: (st.accentColor as string) || '#2563eb',
            heroLayout: (st.heroLayout as StudioSettings['heroLayout']) || 'center',
            headerStyle: (st.headerStyle as StudioSettings['headerStyle']) || 'solid',
            animLevel: (st.animLevel as StudioSettings['animLevel']) || 'subtle',
            larubot: !!st.larubot, laruseo: !!st.laruseo,
            notifyEmail: (st.notifyEmail as string) || '',
            gaTrackingId: (st.gaTrackingId as string) || '',
            customCss: (st.customCss as string) || '',
            // 無いものは無いまま持つ。既定値を入れて保存すると見え方が変わる
            design: st.design ? normalizeDesign(st.design) : null,
            designPreset: (st.designPreset as string) || '',
            globalFooter: st.globalFooter as Record<string, unknown> | undefined,
            styleDirection: (st.styleDirection as string) || '',
            motionProfile: (st.motionProfile as string) || '',
            ...(st.businessFacts ? { businessFacts: normalizeBusinessFacts(st.businessFacts) } : {}),
            ...(st.quickBar ? { quickBar: readBar(st) } : {}),
          },
        });
        // 電話・住所・営業時間は「検索・SEO」が出どころ。制作画面では見るだけ（保存し直さない）
        setBusinessInfo(st.businessInfo ?? null);
        // アフィリエイトの商品（この画面では直さない・保存でも送らない。節で選ぶのと、プレビューに使う）
        setAffiliate(affOnly(st));
        /* 業種は保存されている値だけを使う。無い・知らない値の以前のサイトは不明のまま
           （見た目や店名から推測して書き込まない。案内は共通のものになる） */
        const knownIndustry = INDUSTRY_CHOICES.some(c => c.value === s.industry) ? String(s.industry) : '';
        serverIndustry.current = knownIndustry; serverTrade.current = knownIndustry === OTHER_INDUSTRY ? tradeOf(st) : '';
        setSavedNoIndex(st.noIndex === true);
        setIntake(prev => ({ ...prev, industry: knownIndustry, trade: serverTrade.current }));
        setPublishedAt(s.published ? (s.updated_at as string) : null);
        publicSiteRef.current = {
          slug: (s.slug as string | null) ?? null,
          custom_domain: (s.custom_domain as string | null) ?? null,
        };
        // 独自ドメインがあればそちらが正規。無ければ /hp/<slug>。
        setPublicUrl(s.published ? canonicalBase(publicSiteRef.current) : '');
        // ?block=：その節を開いた形で始める（A/B テストの画面の「B 案を直す」など）
        const asked = new URL(window.location.href).searchParams.get('block'), there = asked ? pages.find(pg => (pg.blocks ?? []).some(b => b.id === asked)) : undefined;
        if (there) { setPageId(there.id); setSelectedId(asked); setPanel('block'); setMobileTool('settings'); }
        else setSelectedId(pages[0]?.blocks?.[0]?.id ?? null);
        hydrating.current = true;   // この差し替えは編集ではない

        /* 控えを戻すのは、利用者が誰か分かってから（下の useEffect）。
           誰のものか確かめる前に画面へ出すと、別のアカウントの下書きを
           見せてしまう。ここでは、サーバがいつ保存したかだけ控える。 */
        serverSavedAt.current = Date.parse(String(s.updated_at ?? '')) || 0;
        serverHadContent.current = pages.some(pg => (pg.blocks ?? []).length > 0);
        /* 中身がまだ何も無いサイト（一覧から「新しいサイト」で作った直後）は、
           空の編集画面ではなく4つの質問から始める。答えたあとは、この
           サイトにそのまま書き込む（新しいサイトは作らない）。 */
        if (!pages.some(pg => (pg.blocks ?? []).length > 0)) {
          setIntake(prev => ({ ...prev, name: s.name && s.name !== '新しいサイト' ? s.name : prev.name }));
          restoreStep('intake');
        }
      } catch (e) {
        if (alive) setLoadError(e instanceof Error ? e.message : '読み込みに失敗しました');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [siteIdParam, resetSite]);

  /* ── いま直しているページ ── 消えたページ・選んでいないときは、最初のページ */
  const [pageId, setPageId] = useState('');
  const pageIndex = Math.max(0, site.pages.findIndex(p => p.id === pageId));
  const page = site.pages[pageIndex];
  const blocks = useMemo(() => page?.blocks ?? [], [page]);
  const openPage = useCallback((id: string, pages?: Page[]) => {
    const next = (pages ?? siteRef.current.pages).find(p => p.id === id);
    if (!next) return;
    breakGroup();
    setPageId(id); setSelectedId(next.blocks?.[0]?.id ?? null);
    setCraftTab('content'); setFieldFocus(''); setFromReady(false);
  }, [breakGroup]);

  const updateBlocks = useCallback((next: Block[]) => {
    setSite(prev => ({ ...prev, pages: prev.pages.map((p, i) => i === pageIndex ? { ...p, blocks: next } : p) }));
  }, [setSite, pageIndex]);

  const updateBlockData = useCallback((id: string, key: string, value: unknown) => {
    // 繰り返し項目の中の文字を続けて打ったときも、見出しと同じく1回の取り消しにまとめる（1文字ずつ・変換ごとに分けない）
    const current = (siteRef.current.pages[pageIndex]?.blocks.find(b => b.id === id)?.data as Record<string, unknown> | undefined)?.[key];
    const listKey = listTextEditKey(current, value);
    setSite(prev => ({
      ...prev,
      pages: prev.pages.map((p, i) => i === pageIndex
        ? { ...p, blocks: p.blocks.map(b => b.id === id ? editStudioBlock(b, key, value) : b) }
        : p),
    }), typeof value==='string'||typeof value==='number'?`${id}:${key}`:listKey?`${id}:${key}:${listKey}`:undefined);
  }, [setSite, pageIndex]);

  const setDesign = useCallback((patch: Partial<SiteDesign>) => {
    setSite(prev => prev.settings.design
      ? { ...prev, settings: { ...prev.settings, design: { ...prev.settings.design, ...patch } } }
      : prev, `design:${Object.keys(patch).join(',')}`);   // 使いはじめる前は、触っても何も入れない
  }, [setSite]);

  /** 「サイト全体の設定」を使いはじめる。ここで初めて design が入る */
  const adoptDesign = useCallback((base: SiteDesign, presetId = '') => {
    setSite(prev => ({
      ...prev,
      settings: { ...prev.settings, design: { ...base }, accentColor: base.accent, designPreset: presetId },
    }));
  }, [setSite]);

  /* ── 問い合わせの「届け方」（components/studio/ContactDelivery.tsx） ── */
  const contactForms = useContactForms(siteId, blocks, selectedId, saves);
  const formSamples = useFormSamples(blocks, contactForms);
  /* ── 打ち合わせの予約：LARUbot の日程調整のリンク（components/studio/MeetingPick.tsx） ── */
  const meetings = useMeetings(blocks.some(b => b.id === selectedId && (b.type === 'meeting' || (b.type === 'contact' && linkedVia(b.data)))));

  /* ── よくある質問：LARUbot の Q&A から出す節があるとき、いま出ている質問を読む（components/studio/FaqSource.tsx） ── */
  const faq = useSiteFaq(siteId, blocks.some(faqFromLaru)), faqItems = faq.answer?.items;
  /* ── LARUbot で決めた「料金を変える日」（components/studio/PriceDay.tsx） ── */
  const price = usePriceDay(loading ? null : siteId, `${saves}|${publishedAt}`);

  /* ── 記事の一覧の節：公開中の記事を、公開したときと同じ形で見せる（lib/news-list.ts） ── */
  const listsNews = blocks.some((b) => b.type === 'news'), [news, setNews] = useState<{ id: string; rows: NewsRow[] }>({ id: '', rows: [] });
  useEffect(() => {
    if (!listsNews || !siteId || news.id === siteId) return;
    let alive = true;
    void fetch(`/api/sites/${siteId}/posts?for=preview`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { posts: [] })).catch(() => ({ posts: [] })).then((d: { posts?: NewsRow[] }) => { if (alive) setNews({ id: siteId, rows: d.posts ?? [] }); });
    return () => { alive = false; };
  }, [listsNews, siteId, news.id]);

  /* ── プレビューのHTML ── */
  const [previewHtml, setPreviewHtml] = useState('');
  /** A 案と B 案があるページ：いま直している方だけを出す */
  const abShow = blocks.some(b => b.id === selectedId && isB(b)) ? 'b' : 'a';
  useEffect(() => {
    if (!page) { setPreviewHtml(''); return; }
    const t = setTimeout(() => {
      try {
        // LARUbot とつないだ問い合わせの欄は、つないだあとの見た目で出す（lib/site-form.ts）
        setPreviewHtml(showPage(previewFaq(previewNews(previewMeetings(previewLaruForm(exportToHTML(
          site.pages,
          site.pages[0]?.seo || EMPTY_SEO,
          /* 検索エンジンへの指示（noindex）は SEO設定画面で変える値。制作画面では編集しないので
             保存（settings_json_patch）には入れず、完成像の書き出しにだけ渡して公開と同じにする */
          { ...toExportSettings(site.settings), ...affiliate, ...(site.settings.quickBar?.on && businessInfo ? { businessInfo } : {}), noIndex: savedNoIndex === true, abPreview: abShow } as never,
          site.name || '店名',
          { name: site.name, industry: intake.industry, siteId: siteId || 'studio-preview', slug: '' },
        ), formSamples)), news.rows), faqItems ?? []), page.id));
      } catch (e) {
        setPreviewHtml(`<p style="font-family:sans-serif;padding:24px">プレビューを作れませんでした: ${String(e)}</p>`);
      }
    }, 140);
    return () => clearTimeout(t);
  }, [site, page, intake.industry, siteId, savedNoIndex, formSamples, affiliate, businessInfo, news.rows, faqItems, abShow]);

  const keepComparison=()=>{
    if(uploads||!accountResolved)return;
    setComparisonBase(structuredClone(site));
    breakGroup();
    setHistoryNote('比較用の案を残しました。別の色や写真を試して、見比べられます。');
  };
  const openComparison=()=>{
    if(!comparisonBase||uploads)return;
    // Generate both views from exact snapshots now, not the debounced editor preview.
    const render=(value:StudioSite)=>showPage(exportToHTML(value.pages,value.pages[0]?.seo||EMPTY_SEO,{...toExportSettings(value.settings),...affiliate} as never,value.name||'店名',{name:value.name,industry:intake.industry,siteId:siteId||'studio-preview',slug:''}),page?.id);
    try {
      const old=comparisonBase.pages.find(p=>p.id===page?.id)?.blocks||comparisonBase.pages[0]?.blocks||[],now=page?.blocks||[];
      const sections=[...new Map([...old,...now].map(b=>[b.id,b])).values()].map(b=>({id:b.id,label:blockLabel(b),before:old.some(x=>x.id===b.id),current:now.some(x=>x.id===b.id)}));
      setComparison({beforeHtml:render(comparisonBase),currentHtml:render(site),sections,changes:studioChanges(comparisonBase,site)});
    } catch {setHistoryNote('比較の表示を作れませんでした。編集内容はそのまま残っています。');}
  };

  /* ── 保存 ── */
  /*
    支払いから戻ってきた直後。

    契約が画面に反映されるのは Stripe の webhook が届いてからで、
    戻ってきたその瞬間はまだ古いことがある。そこで「公開する」を押すと
    もう一度「プランが必要です」と出る。**払った直後にそれを見るのが、
    いちばん悪い。** 済むまで少し見に行って、済んだらそう伝える。

    これまでの編集画面（builder）には同じ作りがあった。
    新しく登録した人が通るこちらに無かった。
  */
  useEffect(() => {
    if (params.get('payment') !== 'success') return;
    trackPurchaseComplete();
    let alive = true;
    let tries = 0;
    setPublishNote('お支払いを確認しています…');
    const check = async () => {
      if (!alive) return;
      tries += 1;
      const supabase = createBrowserSupabase();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !alive) return;
      const data = await readProfile().catch(() => null);
      if (!alive) return;
      if (data && hasServiceAccess(data.subscription_status)) {
        setPlanNeeded(false);
        setPublishNote('ご契約ありがとうございます。「公開する」を押すと公開できます。');
        return;
      }
      if (tries >= 10) {
        setPublishNote('お支払いは受け付けました。反映まで少しかかることがあります。');
        return;
      }
      setTimeout(check, 2000);
    };
    check();
    return () => { alive = false; };
    // 初回の値だけ見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = useCallback(async () => {
    breakGroup();
    const s = siteRef.current;
    const seq = editSeq.current;
    /* 新規のときの控えは 'new' の鍵で置いてある。保存できたら、
       新しいサイトIDの鍵とあわせて、そちらも消す。 */
    const wasNew = !siteId;
    setSaveState({ kind: 'saving' });
    const payload = {
      name: s.name || '無題のサイト',
      blocks_json: { v: 2, pages: s.pages },
      seo_json: s.pages[0]?.seo || EMPTY_SEO,
      /* 会社の情報は保存だけ（公開HTMLの書き出し toExportSettings には入れない）。以前のサイトは鍵ごと送らない */
      settings_json_patch: {
        ...toSavedSettings(s.settings),
        ...(s.settings.businessFacts !== undefined ? { businessFacts: normalizeBusinessFacts(s.settings.businessFacts) } : {}),
        ...(infoPatch.current ? { businessInfo: infoPatch.current } : {}),
        // 一覧に無い仕事を、自分で書いたとき（選び直したら消す）
        ...(intake.industry && cleanTrade(intake.trade) !== serverTrade.current ? { trade: intake.industry === OTHER_INDUSTRY ? cleanTrade(intake.trade) : '' } : {}),
      },
      // 本人が選んだ業種が保存済みと違うときだけ送る（不明・未選択のときは送らない）
      ...(siteId && INDUSTRY_CHOICES.some(c => c.value === intake.industry) && intake.industry !== serverIndustry.current
        ? { industry: intake.industry } : {}),
    };
    try {
      let id = siteId;
      if (id) {
        // 読んだ版を送る。別の画面・端末で保存されていれば 409 で書かれない（この画面の編集はそのまま残す。自動で送り直さない）
        const res = await fetch(`/api/sites/${id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(serverVersion.current ? { ...payload, expected_version: serverVersion.current } : payload),
        });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          if (res.status === 409 && b.code === 'version_conflict') setConflict(true);
          if (res.status === 401) setBlocked({ kind: 'login', message: '' });
          throw new Error(res.status === 401
            ? 'ログインが切れています。下の案内で下書きの保存状態を確認してください'
            : (b.error as string) || `保存できませんでした (${res.status})`);
        }
        const saved = await res.json().catch(() => ({}));
        if (typeof saved.content_version === 'string') serverVersion.current = saved.content_version;
        infoPatch.current = null;
      } else {
        const { settings_json_patch, ...rest } = payload;
        const res = await fetch('/api/sites', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...rest, settings_json: settings_json_patch, industry: intake.industry }),
        });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          if (res.status === 401) setBlocked({ kind: 'login', message: '' });
          if (res.status === 403 && (b.code === 'no_plan' || b.code === 'site_limit')) {
            setBlocked({ kind: 'plan', message: (b.error as string) || '' });
          }
          throw new Error(res.status === 401
            ? 'ログインするとサイトを保存できます。下の案内で下書きの保存状態を確認してください'
            : (b.error as string) || `保存できませんでした (${res.status})`);
        }
        const createdBody = await res.json();
        const created = createdBody.site;
        infoPatch.current = null;
        if (typeof createdBody.content_version === 'string') serverVersion.current = createdBody.content_version;
        id = created?.id ?? null;
        if (!id) throw new Error('保存先を確認できませんでした。サイト一覧を確認してください');
        createdHere.current = id;
        trackSiteCreate(id, intake.industry || undefined);
        setSiteId(id);
        const url = new URL(window.location.href);
        url.searchParams.set('siteId', id);
        url.searchParams.set('step', 'edit');
        window.history.replaceState(null, '', url);
      }
      setBlocked(null);
      setConflict(false);
      setSaves(n => n + 1);
      // 保存できた業種を、保存済みの値として覚える（新規作成は作成時に送った業種）
      if (INDUSTRY_CHOICES.some(c => c.value === intake.industry)) { serverIndustry.current = intake.industry; serverTrade.current = intake.industry === OTHER_INDUSTRY ? cleanTrade(intake.trade) : ''; }
      setSavedSincePublish(true);
      setRestoredDraft(false);
      /* 送っているあいだに続きを編集していたら、保存済みにはしない。
         控えも消さない（この保存に入っていない編集が、そこにしか無いため）。
         消すのは「送った内容がそのまま最新」のときだけ。 */
      if (editSeq.current === seq) {
        clearDraft(id);
        if (wasNew) clearDraft(null);
        setSaveState({ kind: 'clean', at: new Date() });
      } else {
        setSaveState({ kind: 'dirty' });
      }
    } catch (e) {
      setSaveState({ kind: 'failed', message: e instanceof Error ? e.message : '保存できませんでした' });
    }
  }, [siteId, intake.industry, intake.trade, breakGroup]);

  // 保存されている内容を、サーバから取り直す。
  // 別の画面や別の端末で直したあと、こちらの画面を最新にそろえるため。
  // 画面内の遷移ではなく、読み込みからやり直す必要がある。
  const reload = useCallback((afterConflict = false) => {
    if (!siteId) return;
    const st = saveStateRef.current;
    if (st.kind === 'saving') { alert('保存しています。終わってから読み直してください'); return; }
    // 食い違いのあと：この画面の編集は端末に控えてある。読み込んだあと、自動では戻さず「控えを開く」で選べる
    if (afterConflict && draftKeptRef.current) {
      if (!confirm('最新の内容を読み込みます。この画面の変更はこの端末に控えてあり、読み込んだあとに開き直せます。')) return;
      window.location.reload();
      return;
    }
    // 失敗したときも、直した内容は画面にしか無い。読み直せば消える。
    if (st.kind === 'dirty' && !confirm('保存していない変更があります。読み直すと消えます。よろしいですか')) return;
    if (st.kind === 'failed' && !confirm('保存できていない変更があります。読み直すと消えます。よろしいですか')) return;
    window.location.reload();
  }, [siteId]);

  /* 公開は「保存されている内容」を出す処理。
     画面の内容がまだ保存されていないと、見ているものと違うものが出る。
     だから、保存が済んでいるときだけ押せるようにする。 */
  const publish = useCallback(async () => {
    if (!siteId) return;
    if (publishingRef.current) return;              // 二重押し
    const st = saveStateRef.current;
    if (st.kind === 'saving') { setPublishNote('保存しています。終わってから公開してください'); return; }
    if (st.kind === 'dirty') { setPublishNote('先に保存してください。公開されるのは、保存された内容です'); return; }
    if (st.kind === 'failed') { setPublishNote('保存できていません。保存し直してから公開してください'); return; }

    publishingRef.current = true;
    const seq = editSeq.current;
    setPublishing(true);
    setPublishNote('');
    setPlanNeeded(false);
    try {
      // 確かめた版を送る。そのあとに別の画面・端末で保存されていれば、公開しない（409）
      const res = await fetch(`/api/sites/${siteId}/publish`, serverVersion.current
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expected_version: serverVersion.current }) }
        : { method: 'POST' });
      const b = await res.json().catch(() => ({}));
      if (res.status === 409 && b.error === 'version_conflict') setConflict(true);
      if (res.ok && typeof b.content_version === 'string') serverVersion.current = b.content_version;
      if (b.error === 'subscription_required') {
        trackPublishAttempt('plan_required');
        setPlanNeeded(true);
        setPublishNote('公開にはプランが必要です。作ったサイトはこのまま残ります。');
        publishingRef.current = false;
        setPublishing(false);
        return;
      }
      // message（人に見せる文）が先。error は機械向けの合図なので画面に出さない。
      if (!res.ok) throw new Error((b.message as string) || (b.error as string) || `公開できませんでした (${res.status})`);
      trackPublishAttempt('published');
      trackPublish();
      setPublishedAt(new Date().toISOString());
      setTimeout(() => setSaves(n => n + 1), 2500);   // LARUbot のフォームは、公開したあとで受け付けが始まる。少し待って、様子を読み直す
      publicSiteRef.current = {
        ...publicSiteRef.current,
        slug: typeof b.slug === 'string' && b.slug ? b.slug : publicSiteRef.current.slug,
      };
      setPublicUrl(canonicalBase(publicSiteRef.current));
      // 公開しているあいだに続きを直していたら、「いまの内容が出ている」とは書かない
      setSavedSincePublish(editSeq.current !== seq);
      setPublishNote(publishCompletion(b).message);
    } catch (e) {
      trackPublishAttempt('error');
      setPublishNote(e instanceof Error ? e.message : '公開できませんでした');
    }
    publishingRef.current = false;
    setPublishing(false);
  }, [siteId]);

  /* ── ヒアリングから、はじめの形を作る ── */
  /** 作りかけを開かずに、選んで来た業種・見本で最初から（店名などの答えは残す） */
  const beginAnew = () => {
    if (!confirm(`作りかけの「${site.name || 'サイト'}」は、まだ保存していないので消えます。\n残すときは「キャンセル」を押して、先に「保存」を押してください。`)) return;
    const industry = arrival.industry ?? intake.industry;
    clearDraft(null);
    hydrating.current = true;   // 空に戻すのは「編集」ではない
    resetSite(emptySite());
    setIntake({ ...intake, industry, goal: industry === intake.industry ? intake.goal : exampleFor(industry).goal });
    setSaveState({ kind: 'clean', at: null });
    setStartNew(false); setRestoredDraft(false); setCreationNote(''); setHistoryNote(''); setPageId(''); setSelectedId(null);
    setStep('intake');
  };
  const buildFromIntake = useCallback(async (presetId: string) => {
    // 置き換える中身があるときだけ確かめる（一覧の「新しいサイト」は空のページを1枚持っている）
    if (site.pages.some(pg => (pg.blocks ?? []).length > 0) && !confirm('入力したお店の情報と選んだ見せ方から作り直します。編集した内容を置き換えてもよろしいですか？')) return;
    // 使ったら持ち越さない
    clearDesignChoice();
    // 見本と同じ形（lib/samples/start.ts）。見本の中身は大きいので、選んだときだけ読む
    const made = ((presetId.startsWith('sample:') && (await import('@/lib/samples/start')).makeFromSample(presetId.slice(7), intake)) || makeStarterSite(intake, presetId)) as StudioSite;
    // 最初の質問で本人が打った答え（地域・来てほしい人・ひとこと）だけを、会社の情報として控える
    const facts = factsFromIntake(intake);
    resetSite(hasFacts(facts) ? { ...made, settings: { ...made.settings, businessFacts: facts } } : made);
    setPageId('');
    setSelectedId(made.pages[0].blocks[0]?.id ?? null);
    setStep('edit');
  }, [intake, resetSite, setStep, site.pages]);

  /* ── 公開準備の確認 ──
     判定は lib/publish-readiness.ts に寄せてある。編集画面（ビルダー）と
     同じ関数を呼ぶので、どちらで開いても「準備できている」の意味が変わらない。 */
  const scheduled = useMemo(() => hasSchedule(site.pages), [site.pages]);
  const booking = useBookingState(siteId, scheduled);
  const readiness = useMemo<ReadyItem[]>(() => checkPublishReadiness({
    name: site.name,
    pages: site.pages,
    notifyEmail: site.settings.notifyEmail,
    /* 専用の届け先が空のとき、実APIはこのアカウントのメールへ送る。
       分かっている画面なので、どこへ届くかまで出す。 */
    ownerEmail: account?.email ?? undefined,
    booking,
  }), [site.name, site.pages, site.settings.notifyEmail, account?.email, booking]);

  /* ── 例文の所を、まとめて文章にする・外す（lib/draft-fill.ts。アプリと同じ） ── */
  const examples = useMemo(() => placeholderPlaces(site.pages), [site.pages]);
  const closeFill = useCallback(() => setFilling(false), []);
  /** 完成像の、スマホの下のボタンを押したとき：その設定（サイト全体）を開く */
  const openBar = () => { setSheetExpanded(false); setWidePreview(false); setPanel('design'); setMobileTool('settings'); window.setTimeout(() => document.querySelector('[data-quick-bar]')?.scrollIntoView({ block: 'center' }), 80); };
  /* 新しいサイトの、本人が入れた電話番号（lib/quick-bar.ts の firstSettings）：店の情報として、最初の保存でいっしょに送る。下書きから戻ったときも同じ */
  useEffect(() => {
    const own = (site.settings as { businessInfo?: unknown }).businessInfo;
    if (siteId || businessInfo || !own || typeof own !== 'object') return;
    infoPatch.current = own as Record<string, unknown>; setBusinessInfo(own);
  }, [site.settings, siteId, businessInfo]);
  const applyDraft = useCallback((next: { pages: Page[]; info: Record<string, string | string[]>; changed: string[] }) => {
    breakGroup();   // 「取り消す」1 回で、入れる前に戻れるように
    setSite(prev => ({ ...prev, pages: next.pages }));
    if (Object.keys(next.info).length) {
      const merged = { ...((businessInfo && typeof businessInfo === 'object' ? businessInfo : {}) as Record<string, unknown>), ...next.info };
      infoPatch.current = merged; setBusinessInfo(merged);
    }
    setFilling(false);
    setHistoryNote(`文章を入れました（${next.changed.slice(0, 4).join('・')}${next.changed.length > 4 ? ' ほか' : ''}）。保存すると残ります。`);
  }, [businessInfo, setSite, breakGroup]);
  const dropExamples = useCallback(() => {
    if (!confirm(`例文のままの所を、サイトから外します。\n外す所：${site.pages.length > 1 ? '\n' : ''}${placesText(examples, 20, site.pages.map(pg => pg.name))}\n\n「取り消す」で戻せます。`)) return;
    const r = clearExamples(site.pages);
    breakGroup();
    setSite(prev => ({ ...prev, pages: r.pages }));
    const here = r.pages[pageIndex];
    if (!here?.blocks.some(b => b.id === selectedId)) setSelectedId(here?.blocks[0]?.id ?? null);
    setHistoryNote(`例文の所を外しました（${[...r.removed, ...r.touched].slice(0, 4).join('・')}）。「取り消す」で戻せます。`);
  }, [examples, site.pages, setSite, selectedId, breakGroup, pageIndex]);

  /* ── 公開の準備 → 直す欄へ ──
     指摘を押すと、その節を選び、「内容」の欄を開いて、その項目まで進める。
     開くだけではデータも取り消しの履歴も変えない。開く直前に、指摘した場所がまだ同じ値かを照合し、
     直っている・消えている・並べ替えで決められないときは開かない（古い指摘で別の欄を開かない）。 */
  const [jump, setJump] = useState<{ blockId: string; path: string; guide: string; seq: number } | null>(null);
  const [fromReady, setFromReady] = useState(false);
  const [jumpNote, setJumpNote] = useState('');
  const remainingTargets = useMemo(() => readiness.filter(i => !i.ok).reduce((n, i) => n + (i.targets?.length ?? 0), 0), [readiness]);
  const openTarget = useCallback((t: FixTarget) => {
    const r = resolveTarget(site.pages, t);
    if (!r || !r.editable) {
      setJumpNote(r ? 'この項目は、これまでの編集画面で直せます。' : 'この指摘は直っているか、場所が変わりました。いまの内容で数え直した一覧から選んでください。');
      return;
    }
    setJumpNote('');
    const block = site.pages[r.pageIndex]?.blocks.find(b => b.id === r.blockId);
    setPageId(r.pageId);
    setSelectedId(r.blockId);
    setPanel('block');
    setCraftTab('content');
    setMobileTool('settings');
    setSheetExpanded(true);   // スマホ：同じ編集シートを広げて、欄と案内が見えるようにする（重ねて開かない）
    setFieldFocus(r.field);
    setFromReady(true);
    setJump({ blockId: r.blockId, path: targetPath(r), guide: guideFor(intake.industry, block?.type ?? '', r.field, r.sub), seq: Date.now() });
  }, [site.pages, intake.industry]);
  // 別の節を選んだら、開いた欄の印と案内は外す（戻ってきたときに勝手に動かさない）
  useEffect(() => { if (jump && selectedId !== jump.blockId) setJump(null); }, [selectedId, jump]);
  // 開いた欄まで進め、入力欄に移る（1回だけ。入力中に何度も動かさない）
  useEffect(() => {
    if (!jump || panel !== 'block' || selectedId !== jump.blockId) return;
    const frame = requestAnimationFrame(() => {
      const pane = settingsPane.current;
      const el = pane?.querySelector<HTMLElement>(`[data-field-path="${jump.path}"]`);
      if (!pane || !el) return;
      pane.querySelectorAll('[data-jump-active]').forEach(x => x.removeAttribute('data-jump-active'));
      el.setAttribute('data-jump-active', '');
      // 欄が編集欄より高い（スマホの下の編集シートなど）ときは、欄の頭を見せる
      el.scrollIntoView({ block: el.offsetHeight > pane.clientHeight * 0.7 ? 'start' : 'center' });
      const input = el.querySelector<HTMLElement>('textarea, input:not([type=color]):not([type=checkbox]), button');
      input?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump?.seq, panel, selectedId]);

  /* ── 画面 ── */

  if (loading) {
    return <div className="min-h-screen grid place-items-center text-slate-500">開いています…</div>;
  }
  if (loadError) {
    return (
      <div className="min-h-screen grid place-items-center p-6">
        <div className="max-w-md text-center">
          <p className="text-slate-800 font-bold mb-2">{loadError}</p>
          <Link href="/laruHP/dashboard" className="text-sky-700 underline text-sm">サイト一覧へ戻る</Link>
        </div>
      </div>
    );
  }

  if (step === 'intake') return <>{creationNote&&<p className="sc-creation-note" role="status">{creationNote}</p>}<StudioIntake intake={intake} setIntake={setIntake} onNext={() => setStep('mood')} sample={sampleFor(sampleParam, intake.industry)} /></>;
  if (step === 'mood') return <>{creationNote&&<p className="sc-creation-note" role="status">{creationNote}</p>}<StudioMood intake={intake} onBack={() => setStep('intake')} onPick={(id) => void buildFromIntake(id)} fromLp={handoff} fromSample={sampleFor(sampleParam, intake.industry)} /></>;

  /* 見た目の変更計画（言葉で直す・参考画像から・公開前の見直し）の採用。1回の setSite＝1回の取り消し。
     計画を作ったあとに同じ欄が変わっていたら当てない（古い案で新しい状態を上書きしない） */
  const adoptDesignPlan=(plan:DesignChangePlan):boolean=>{
    if(uploads)return false;
    const current=siteRef.current;const r=applyDesignPlan(current,plan);
    if(!r){setHistoryNote('案を作ったあとに設定が変わりました。何も変えていません。今の状態から作り直してください。');return false;}
    breakGroup();
    setSite({...current,pages:r.pages,settings:r.settings});
    breakGroup();
    setHistoryNote('見た目の変更を採用しました。文章と写真は残っています。「取り消す」で採用前に戻せます。');return true;
  };
  const openFromDirector=(blockId:string,field?:string)=>{
    const there=site.pages.find(p=>p.blocks.some(b=>b.id===blockId));
    if(!there)return;
    setPageId(there.id);setSelectedId(blockId);setPanel('block');setCraftTab('content');setMobileTool('settings');setSheetExpanded(true);
    setFieldFocus(field||'');setFromReady(false);
    if(field)setJump({blockId,path:field,guide:'',seq:Date.now()});
  };
  const adoptProposal=(proposal:SectionProposal,keys:string[]):boolean=>{
    const current=siteRef.current;const block=current.pages[pageIndex]?.blocks.find(b=>b.id===proposal.id);
    const changed=block?applySectionProposal(block,proposal,keys):null;
    if(!changed){setHistoryNote('提案後に文章が変わりました。新しい内容から提案を作り直してください。');return false;}
    setSite({...current,pages:current.pages.map((p,i)=>i===pageIndex?{...p,blocks:p.blocks.map(b=>b.id===changed.id?changed:b)}:p)});
    setHistoryNote('選んだ文章だけを採用しました。「取り消す」で戻せます。');return true;
  };
  const selected = blocks.find(b => b.id === selectedId) || null;
  const def = selected ? BLOCK_DEFS[selected.type] : null;
  const helpShown = named && HELP_LIVE;

  return (
    <ImageUploadContext.Provider value={{pending:uploads>0,report:reportUpload,industry:intake.industry,saved:!!siteId}}><div className="se-editor h-screen flex flex-col bg-slate-100 text-slate-900" data-mobile-tool={mobileTool} data-wide-preview={widePreview} data-sheet-expanded={sheetExpanded} onBlurCapture={breakGroup}>
      {/* 上の帯 */}
      <header className="se-editor-header flex items-center gap-3 px-4 h-14 bg-white border-b border-slate-200 flex-shrink-0">
        <h1 className="sr-only">制作スタジオ</h1>
        {/* 未保存のまま離れると、その場では消えたように見える。予約管理へのリンクと同じように止める。 */}
        <Link href="/laruHP/dashboard" className="text-sm font-bold text-slate-500 hover:text-slate-900"
          onClick={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに一覧へ戻りますか？')) e.preventDefault(); }}>← 一覧</Link>
        <input
          className="font-bold text-slate-900 border border-transparent hover:border-slate-300 focus:border-sky-400 rounded px-2 py-1 text-sm w-56 focus:outline-none"
          value={site.name} placeholder="店名"
          onChange={e => setSite(prev => ({ ...prev, name: cleanIncomingText(e.target.value, 120) }), 'site-name')}
        />
        <div className="se-devices flex bg-slate-100 rounded-lg p-0.5 ml-2">
          {(['pc', 'sp'] as const).map(k => (
            <button key={k} onClick={() => setDevice(k)}
              className={`px-3 py-1 rounded-md text-xs font-bold ${device === k ? 'bg-white shadow text-slate-900' : 'text-slate-600'}`}>
              {k === 'pc' ? 'パソコン' : 'スマホ'}
            </button>
          ))}
        </div>

        <div className="se-header-actions ml-auto flex items-center gap-3">
          <SaveBadge state={saveState} />
          {helpShown && <a className="se-help" href={helpUrl('edit')} target="_blank" rel="noopener" title="この画面の使い方を、別のタブで開きます"><CircleHelp size={16} aria-hidden="true" /><span>使い方</span></a>}
          <button onClick={() => reload()} disabled={!siteId || saveState.kind === 'saving'}
            className="text-xs font-bold text-slate-500 hover:text-slate-900 disabled:opacity-30">読み直す</button>
          <button onClick={save} disabled={saveState.kind === 'saving'}
            className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-bold disabled:opacity-50">
            {saveState.kind === 'saving' ? '保存中…' : '保存'}
          </button>
          <button onClick={() => {setPanel('ready');setMobileTool('settings');}}
            className="px-4 py-1.5 rounded-lg bg-sky-700 text-white text-sm font-bold">公開の準備</button>
        </div>
      </header>

      {creationNote&&<p className="sc-creation-note" role="status">{creationNote}</p>}
      {conflict && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1" role="alert" data-testid="studio-conflict">
          <span className="text-[13px] font-bold text-amber-900">別の画面や端末で、このサイトが更新されています。</span>
          <span className="text-[11px] text-amber-800">この画面の変更は消していません（上書きもしていません）。最新の内容を読み込んで確かめてください。</span>
          <button type="button" onClick={() => reload(true)} className="min-h-[36px] px-3 rounded-lg bg-amber-600 text-white text-xs font-bold">最新の内容を読み込む</button>
        </div>
      )}
      {heldDraft && !restoredDraft && (
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="studio-held-draft">
          <span className="text-[13px] font-bold text-slate-900">この端末に、保存していない変更が残っています。</span>
          <span className="text-[11px] text-slate-700">そのあとに別の画面・端末で保存されたため、自動では戻していません。開くと、いま表示している最新の内容と置き換わります（保存するまで反映されません）。</span>
          <button type="button" onClick={() => {
            const kept = heldDraft;
            setHeldDraft(null);
            resetSite(kept.site);
            setIntake({ ...kept.intake, industry: serverIndustry.current });
            setRestoredDraft(true);
            hydrating.current = false;
          }} className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold">この端末の変更を開く</button>
        </div>
      )}
      {restoredDraft && !blocked && (
        <div className="bg-sky-50 border-b border-sky-200 px-4 py-2 flex flex-wrap items-center gap-x-3">
          <span className="text-[13px] font-bold text-sky-900">
            前回、保存できていなかった編集をこの端末から戻しました。
          </span>
          <span className="text-[11px] text-sky-800">まだ保存していません。内容を確かめて「保存」を押してください。</span>
          {startNew && <button type="button" onClick={beginAnew} data-start-new className="min-h-[36px] px-3 rounded-lg border border-sky-300 bg-white text-xs font-bold text-sky-900">
            {arrival.sample ? 'えらんだ見本の形で、新しく作る' : `「${INDUSTRY_CHOICES.find((c) => c.value === arrival.industry)?.label}」で、新しく作る`}
          </button>}
        </div>
      )}

      {blocked && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[13px] font-bold text-amber-900">
            {/* 契約なしでも保存できるようになったので、ここへ落ちるのは
                サイト数の上限に当たったときだけ。既定の文も、そう書く。 */}
            {blocked.kind === 'login' ? '保存するにはログインが必要です。' : (blocked.message || 'これ以上サイトを増やせません。')}
            {draftKept
              ? ' 打った内容は、この端末に残してあります。'
              : ' この端末に控えを残せませんでした。この画面を閉じると消えます。'}
          </span>
          <a
            href={blocked.kind === 'login'
              ? `/laruHP/auth/login?redirectTo=${encodeURIComponent(
                  siteId ? `/laruHP/studio?siteId=${siteId}` : '/laruHP/studio')}`
              : '/laruHP/plans'}
            className="text-[13px] font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-md px-3 py-1">
            {blocked.kind === 'login' ? 'ログインして戻る' : '料金を見る'}
          </a>
          <span className="text-[11px] text-amber-800">
            {draftKept
              ? '戻ってきたら、もう一度「保存」を押してください。同じサイトの続きから直せます。'
              : 'この画面を開いたまま、別のタブで手当てしてから、もう一度「保存」を押してください。'}
          </span>
        </div>
      )}

      <div className="se-session-bar">
        <div className="se-history-controls" role="region" aria-label="編集の履歴">
          <button type="button" onClick={undoEdit} disabled={!canUndo||uploads>0} title="取り消す（⌘ / Ctrl Z）"><span aria-hidden="true">↶</span>取り消す</button>
          <button type="button" onClick={redoEdit} disabled={!canRedo||uploads>0} title="やり直す（⌘ / Ctrl Shift Z）"><span aria-hidden="true">↷</span>やり直す</button>
        </div>
        <span className="se-history-note" role="status">{historyNote||'自由に試して、ひとつ前に戻せます'}</span>
        <button className="se-compare-toggle" type="button" disabled={uploads>0||!accountResolved} onClick={comparisonBase?openComparison:keepComparison}>{comparisonBase?'案を見比べる':'いまの案を残す'}<span aria-hidden="true">◫</span></button>
        <button className="se-wide-toggle" type="button" aria-pressed={widePreview} onClick={()=>setWidePreview(v=>!v)}>{widePreview?'編集に戻る':'大きく見る'}<span aria-hidden="true">{widePreview?'↙':'↗'}</span></button>
      </div>
      {/* スマホ：例文の案内は、完成像の上に出す（一覧・入力の欄を開いているあいだは、しまって場所を空ける） */}
      {examples.length > 0 && !filling && (
        <div className="df-strip" data-examples-strip><span>例文のままの所が、あと {examples.length} か所あります</span><button type="button" onClick={() => setFilling(true)}>AI でまとめて作る</button></div>
      )}
      {siteId && <PriceDayBar siteId={siteId} state={price} onSay={setHistoryNote} onReady={() => { setPanel('ready'); setMobileTool('settings'); }}
        onPlace={(places) => {
          const at = places.find((x) => siteRef.current.pages.find((p) => p.id === x.page)?.blocks.some((b) => b.id === x.block));
          if (!at) return false;
          openPage(at.page); setSelectedId(at.block); setPanel('block'); setMobileTool('settings');
          return true;
        }}
        leave={(e) => { if (saveState.kind !== 'clean') { e.preventDefault(); setHistoryNote('変更を保存してから予約管理へ移ってください。'); } }} />}
      {siteId && params.get('booking') === 'schedule' && <div className="se-booking-setup" role="region" aria-label="予約の欄の用意">
        <div><strong>空いている時間から選ぶ予約を、サイトに。</strong><p>{scheduled ? 'サイトに、予約の欄があります。保存して公開すると、反映されます。' : site.pages.some(p => (p.blocks ?? []).some(b => b.type === 'booking')) ? 'いまの予約の欄を、空いている時間から選ぶ形に替えます。取り消しで戻せます。' : '予約の欄を足します。保存して公開するまで、サイトには出ません。'}</p></div>
        <button type="button" disabled={uploads > 0 || scheduled} onClick={() => {
          // 予約の節が、いま開いているページに無いこともある（「ご予約」のページなど）。替えた節のあるページを開く
          const next = installSchedule(siteRef.current.pages, `b-${crypto.randomUUID()}`);
          if (!next.at) return;
          breakGroup(); setSite(prev => ({ ...prev, pages: next.pages })); breakGroup();
          openPage(next.pages[next.at.page].id, next.pages); setSelectedId(next.at.block);
          setPanel('block'); setMobileTool('settings');
          setHistoryNote('予約の欄を用意しました。保存して公開すると、反映されます。');
        }}>{scheduled ? '用意できています' : '予約の欄を用意する'}</button>
        <Link href={`/laruHP/booking/schedule?siteId=${encodeURIComponent(siteId)}`} onClick={e => { if (saveState.kind !== 'clean') { e.preventDefault(); setHistoryNote('変更を保存してから予約管理へ戻ってください。'); } }}>予約管理へ戻る</Link>
      </div>}
      <div className="se-workspace flex-1 flex min-h-0">
        {/* 左: 節の一覧 */}
        <aside aria-label="ページと節" className="se-blocks w-60 bg-white border-r border-slate-200 overflow-y-auto flex-shrink-0">
          <PageList pages={site.pages} currentId={page?.id ?? ''} base={publicUrl} published={!!publishedAt} onOpen={openPage} onNote={setHistoryNote}
            onChange={(next, open) => { breakGroup(); setSite(prev => ({ ...prev, pages: next })); breakGroup(); if (open) openPage(open, next); }} />
          <div className="se-block-heading"><span>{site.pages.length > 1 ? `「${page?.name || '（名前なし）'}」の中身` : 'ページの中身'}</span><span>{blocks.length}節</span></div><p className="se-block-hint">節を選んで編集。右のメニューで並べ替え。</p>
          <BlockList blocks={blocks} selectedId={selectedId} onChange={updateBlocks} onSelect={id=>{setCraftTab('content');setSelectedId(id);setPanel('block');setMobileTool('settings');}} />
          <AddBlock onAdd={type => {
            const id = `b-${Math.random().toString(36).slice(2, 9)}`;
            updateBlocks([...blocks, { id, type: type as Block['type'], data: defaultBlockData(type) }]);
            setSelectedId(id);
            setPanel('block');
            setMobileTool('settings');
          }} />
        </aside>

        {/* 中央: できあがりの見え方 */}
        <main className="se-canvas flex-1 min-w-0 p-4 overflow-hidden"><div className="se-canvas-hint"><span><i/>完成像を見ながら編集</span><span>写真・文字を押すと編集できます</span></div>
          <Preview html={previewHtml} device={device} pageId={page?.id ?? ''} onPage={openPage} selectedId={selectedId} selectedField={fieldFocus} onSelect={(id,kind) => {if(kind==='bar'){openBar();return;}setCraftTab('content');setSheetExpanded(false);setWidePreview(false);const b=blocks.find(x=>x.id===id);if(!b)return;setSelectedId(id);setPanel('block');setMobileTool('settings');const fields=BLOCK_DEFS[b.type]?.fields||[];const f=fields.find(f=>kind==='image'?f.type==='image':kind==='button'?f.key==='ctaText':f.type==='multiline'||f.type==='text');setFieldFocus(f?.key||'');setFocusRequest(n=>n+1);}} />
        </main>

        {/* 右: 設定 */}
        <aside className="se-settings w-[340px] bg-white border-l border-slate-200 flex flex-col flex-shrink-0">
          <div className="sc-sheet-handle"><button type="button" onClick={()=>setSheetExpanded(v=>!v)} aria-label={sheetExpanded?"編集欄を小さくする":"編集欄を広げる"}>{sheetExpanded?<ChevronDown size={17}/>:<ChevronUp size={17}/>}<span>{panel==='block'&&selected?blockLabel(selected)+(isB(selected)?'（B 案）':''):panel==='design'?'サイト全体':'編集'}</span></button><button type="button" onClick={()=>setMobileTool('preview')}><Check size={16}/>完了</button></div>
          <div className="se-settings-tabs flex border-b border-slate-200 flex-shrink-0">
            {([['block', '選んだ場所'], ['design', 'サイト全体'], ['ready', '公開の準備']] as const).map(([k, label]) => (
              <button key={k} onClick={() => { setPanel(k); setAssistTool(undefined); }}
                className={`flex-1 py-2.5 text-[12px] font-bold ${panel === k ? 'text-sky-700 border-b-2 border-sky-700' : 'text-slate-600'}`}>
                {label}
              </button>
            ))}
          </div>
          <LinkPlace.Provider value={{ pages: site.pages, pageId: page?.id ?? '', phone: typeof (businessInfo as { phone?: unknown } | null)?.phone === 'string' ? (businessInfo as { phone: string }).phone : '' }}>
          <JumpContext.Provider value={{
            path: panel === 'block' && jump?.blockId === selectedId ? jump.path : '',
            guide: jump?.guide ?? '',
            assist: selected && jump?.blockId === selected.id && Object.hasOwn(aiFields(selected), jump.path) ? () => setCraftTab('assistant') : null,
          }}>
          <div ref={settingsPane} className="se-settings-body flex-1 overflow-y-auto p-4">
            {panel === 'block' && !fromReady && examples.length > 0 && (
              <div className="df-banner" data-examples>
                <b>例文のままの所が、あと {examples.length} か所あります</b>
                {/* ページがいくつもあると、場所の並びだけで画面の半分になる。たたんでおく */}
                {site.pages.length > 1 ? <details><summary>どこにあるかを見る</summary><span>{placesText(examples, 40, site.pages.map(pg => pg.name))}</span></details> : <span>{placesText(examples, 20)}</span>}
                <button type="button" data-open-fill onClick={() => setFilling(true)}>AI で文章をまとめて作る</button>
              </div>
            )}
            {panel === 'block' && (
              selected && def ? (
                <>
                  {fromReady && (
                    <button type="button" className="se-back-to-ready" data-back-to-ready onClick={() => { setPanel('ready'); setFromReady(false); setJump(null); }}>
                      ← 公開の準備に戻る（残り {remainingTargets} か所）
                    </button>
                  )}
                  <div className="mb-4">
                    <div className="text-sm font-bold text-slate-900">{def.label}{isB(selected) && '（B 案）'}</div>
                    <div className="text-[11px] text-slate-500 leading-relaxed mt-0.5">{def.purpose}</div>
                    {isB(selected) && (
                      <div className="mt-3 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2.5 text-[12px] leading-relaxed text-purple-900" data-ab-note>
                        <b>この節は B 案です。</b>{hasPartner(blocks, selected)
                          ? '公開し直すと、訪問者の半分に、A 案の代わりに出ます。'
                          : '同じ種類の A 案が、このページにありません。このまま公開すると、全員にこの節が出ます。'}
                        {siteId && <Link href={`/laruHP/ab-test?site=${siteId}`} className="ml-1 font-bold underline underline-offset-2">A/Bテストの結果を見る</Link>}
                      </div>
                    )}
                  </div>
                  <div className="sc-tabs" role="group" aria-label="選んだ節の編集方法">{([['content','内容'],['appearance','見せ方'],['assistant','AIに相談']] as const).map(([value,label])=><button type="button" key={value} aria-pressed={craftTab===value} onClick={()=>{setCraftTab(value);setFieldFocus('')}}>{label}</button>)}</div>
                  {craftTab==='appearance'&&<SectionCraft block={selected} globalMotion={site.settings.animLevel} globalLayout={site.settings.heroLayout} ink={site.settings.design?.ink||'#263248'} onChange={(key,value)=>updateBlockData(selected.id,key,value)}/>}
                  {craftTab==='assistant'&&<SectionAssistant key={`${selected.id}:${jump?.blockId===selected.id?jump.path:""}`} block={selected} siteId={siteId} focusPath={jump?.blockId===selected.id?jump.path:''} onApply={adoptProposal} savedFacts={factsForSection(normalizeBusinessFacts(site.settings.businessFacts),selected,site.name)}/>}
                  {selected.type === 'booking' && <div className="se-booking-note"><p>{selected.data.mode !== 'schedule' ? '空いている時間から選んで、その場で決まる形にもできます。「予約の受け方」で替えます。' : booking === 'on' ? '予約を受け付けています。営業時間・担当者・メニューは、予約管理で直せます。' : 'サイトには、「空き時間を見て予約する」のボタンが出ます。予約管理で、営業時間・担当者・メニューを決めて、受け付けを始めてください。'}</p>{siteId ? <Link href={`/laruHP/booking/schedule?siteId=${encodeURIComponent(siteId)}`} onClick={e => { if (saveState.kind !== 'clean') { e.preventDefault(); setHistoryNote('変更を保存してから予約管理へ戻ってください。'); } }}>このサイトの予約設定を開く</Link> : <p>一度サイトを保存すると、予約管理を開けます。</p>}</div>}
                  {craftTab==='content' && PRICE_BLOCKS.has(selected.type) && price.use && !price.note && <PriceDayHint />}
                  {craftTab==='content' && BLOCK_GUIDES[selected.type] && <div className="se-booking-note"><p>{BLOCK_GUIDES[selected.type].text}</p><Link href={BLOCK_GUIDES[selected.type].web} onClick={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに移動しますか？')) e.preventDefault(); }}>{BLOCK_GUIDES[selected.type].label}</Link></div>}
                  {craftTab==='content' && selected.type === 'contact' && <ContactDelivery key={selected.id} siteId={siteId} block={selected} state={contactForms.states[selected.id]} meetings={meetings}
                    saved={saveState.kind === 'clean'} published={!!publishedAt} address={site.settings.notifyEmail}
                    onData={next => updateBlocks(blocks.map(b => b.id === selected.id ? { ...b, data: next as Block['data'] } : b))}
                    onAddress={() => setPanel('design')} onRetry={contactForms.retry} onNote={setHistoryNote} />}
                  {craftTab==='content' && selected.type === 'meeting' && <MeetingPick block={selected} state={meetings}
                    label={def.fields.find(f => f.key === 'link')?.label ?? ''} hint={def.fields.find(f => f.key === 'link')?.hint}
                    onData={next => updateBlocks(blocks.map(b => b.id === selected.id ? { ...b, data: next as Block['data'] } : b))} />}
                  {craftTab==='content'&&def.fields.filter(f => fieldShown(f, selected.data as Record<string, unknown>) && !(selected.type === 'contact' && ['via', 'hideCredit', 'afterMeet'].includes(f.key)) && !(selected.type === 'meeting' && f.key === 'link')).filter(f => selected.type !== 'booking' || selected.data.mode !== 'schedule' || !['serviceTypes','timeSlots','buttonText','subtext','stickyCta','stickyCtaText'].includes(f.key)).map(f => (
                    <div key={`${selected.id}:${f.key}`} data-field-key={f.key} data-field-path={f.key} className={fieldFocus===f.key?'se-focused-field':''}>{f.key==='heroVideo'&&<div className="se-motion-heading"><Film size={18}/><div><strong>写真に、空気の動きを。</strong><p>背景動画を重ねられます。写真は代替表示として残ります。</p></div></div>}<Field def={withPicks(f, affiliate)}
                      value={fieldValue(selected, f)}
                      onChange={v => updateBlockData(selected.id, f.key, v)} />{f.key === 'source' && faqFromLaru(selected) && <FaqSource state={faq} />}<JumpGuide path={f.key} />{(f.type==='text'||f.type==='multiline')&&<FactSuggest block={selected} field={f.key} value={(selected.data as Record<string, unknown>)[f.key]} facts={site.settings.businessFacts} onApply={text=>{breakGroup();updateBlockData(selected.id,f.key,text);breakGroup();setHistoryNote('会社の情報をこの欄に入れました。「取り消す」で戻せます。');}}/>}{f.type==='color'&&colorRolesOf(selected.data)[f.key as RoleKey]&&<p className="text-[11px] text-slate-500 -mt-3 mb-4 leading-relaxed">いまはテーマの{ROLE_LABEL[colorRolesOf(selected.data)[f.key as RoleKey]!]}に合わせています。配色を変えると追従します。ここで色を選ぶと、この部品だけ個別の色になります。</p>}</div>
                  ))}
                </>
              ) : selected ? (
                <p className="text-sm text-slate-500 leading-relaxed">
                  この節（{selected.type}）は、いまの画面からは細かい設定を出していません。
                  <Link href={`/laruHP/builder?siteId=${siteId ?? ''}`} className="text-sky-700 underline ml-1"
                    onClick={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに移動しますか？')) e.preventDefault(); }}>これまでの編集画面</Link>
                  で直せます。
                </p>
              ) : (
                <p className="text-sm text-slate-500">左の一覧か、真ん中のプレビューを押すと、その場所の設定が出ます。</p>
              )
            )}

            {panel === 'design' && (<>
              <DesignAssistant
                site={site}
                toExport={toExportSettings as never}
                name={site.name}
                seo={page?.seo||EMPTY_SEO}
                selectedId={selectedId}
                readiness={readiness}
                businessPhone={typeof (businessInfo as {phone?:unknown}|null)?.phone==='string'?(businessInfo as {phone:string}).phone:undefined}
                disabled={uploads>0}
                onAdopt={adoptDesignPlan}
                onOpen={openFromDirector}
                onReady={()=>setPanel('ready')}
                initialTool={assistTool}
              />
              <DirectionEditor site={site} toExport={toExportSettings as never} name={site.name} seo={page?.seo||EMPTY_SEO} disabled={uploads>0} onApply={(id,opts)=>{if(uploads)return;setSite(prev=>{const plan=planStyleDirection(prev,id,opts);return {...prev,pages:plan.pages,settings:plan.settings};});setHistoryNote('選んだ案を採用しました。文章と写真は残っています。「取り消す」で採用前に戻せます。');}}/>
              <QuickBarPanel
                bar={site.settings.quickBar}
                businessInfo={businessInfo}
                pages={site.pages}
                disabled={uploads > 0}
                onChange={next => { if (next.on && !site.settings.quickBar?.on) setDevice('sp'); setSite(prev => ({ ...prev, settings: { ...prev.settings, quickBar: next } }), 'quick-bar'); }}
                onInfo={patch => {
                  // 店の情報（「検索・SEO」と同じもの）。保存のときに、ほかの項目に重ねて送る
                  const merged = { ...((businessInfo && typeof businessInfo === 'object' ? businessInfo : {}) as Record<string, unknown>), ...patch };
                  infoPatch.current = merged; setBusinessInfo(merged); setSite(prev => ({ ...prev, settings: { ...prev.settings } }), 'quick-bar-info');
                }}
              />
              <DesignPanel
                site={site}
                setSite={setSite}
                setDesign={setDesign}
                adoptDesign={adoptDesign}
                seo={page?.seo || EMPTY_SEO}
                pageName={site.pages.length > 1 ? page?.name || '' : ''}
                onSeo={next => setSite(prev => ({ ...prev, pages: prev.pages.map((p, i) => i === pageIndex ? { ...p, seo: next } : p) }))}
              />
              <BusinessFactsPanel
                facts={site.settings.businessFacts}
                onChange={next => setSite(prev => ({ ...prev, settings: { ...prev.settings, businessFacts: next } }), 'business-facts')}
                businessInfo={businessInfo}
                siteId={siteId}
                name={site.name}
                onLeave={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに移動しますか？')) e.preventDefault(); }}
              />
            </>)}

            {panel === 'ready' && (
              <Ready
                items={readiness}
                siteId={siteId}
                published={!!publishedAt}
                savedSincePublish={savedSincePublish}
                saveState={saveState}
                publishing={publishing}
                note={publishNote}
                planNeeded={planNeeded}
                publicUrl={publicUrl}
                noIndex={savedNoIndex}
                onOpenTarget={openTarget}
                jumpNote={jumpNote}
                onPublish={publish}
                onDirector={() => { setAssistTool('director'); setPanel('design'); }}
                onFill={() => setFilling(true)}
                onDropExamples={dropExamples}
              />
            )}
          </div>
          </JumpContext.Provider>
          </LinkPlace.Provider>
        </aside>
      </div>
      {filling && (
        <DraftFill
          site={{ name: site.name, industry: intake.industry, industryLabel: industryName(intake.industry, intake.trade), pages: site.pages, facts: site.settings.businessFacts,
            look: site.settings.design ? { surface: String(site.settings.design.surface), ink: String(site.settings.design.ink) } : undefined }}
          businessInfo={businessInfo} onApply={applyDraft} onClose={closeFill} />
      )}
      <nav className="se-mobile-tools" aria-label="編集の操作">
        <button type="button" aria-pressed={mobileTool==='preview'} onClick={()=>setMobileTool('preview')}>完成像</button>
        <button type="button" aria-pressed={mobileTool==='blocks'} onClick={()=>setMobileTool('blocks')}>ページの中身</button>
        <button type="button" aria-pressed={mobileTool==='settings'&&panel==='block'} onClick={()=>{setPanel('block');setMobileTool('settings')}}>選んだ場所</button>
        <button type="button" aria-pressed={mobileTool==='settings'&&panel==='design'} onClick={()=>{setPanel('design');setAssistTool(undefined);setMobileTool('settings')}}>色・書体</button>
      </nav>
      {comparison&&comparisonBase&&<CompareStudio {...comparison} device={device} onClose={()=>setComparison(null)} onRestore={()=>{if(uploads)return;setSite(structuredClone(comparisonBase));setComparison(null);setSelectedId(comparisonBase.pages[0]?.blocks[0]?.id??null);setHistoryNote('残した案に戻しました。取り消しで、直前の編集にも戻れます。');}} onReplace={()=>{keepComparison();setComparison(null);}}/>}
    </div></ImageUploadContext.Provider>
  );
}

/* ── 上の帯の保存表示 ── */
function SaveBadge({ state }: { state: SaveState }) {
  if (state.kind === 'saving') return <span className="text-xs font-bold text-slate-500">保存しています…</span>;
  if (state.kind === 'dirty') return <span className="text-xs font-bold text-amber-600">未保存の変更があります</span>;
  if (state.kind === 'failed') {
    return <span className="text-xs font-bold text-red-600 max-w-[300px] truncate" title={state.message}>保存できませんでした: {state.message}</span>;
  }
  return <span className="text-xs font-bold text-emerald-700">{state.at ? `${state.at.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })} に保存` : '保存済み'}</span>;
}

/* ── 節を足す ── */
function AddBlock({ onAdd }: { onAdd: (type: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="p-3">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="se-add-block"><Plus size={17}/>節を足す</button>
      {open && (
        <div className="mt-2 space-y-1">
          {Object.entries(BLOCK_DEFS).filter(([type]) => type !== 'meeting' || meetingsLive()).map(([type, d]) => (
            <button key={type} onClick={() => { onAdd(type); setOpen(false); }}
              className="se-add-option">
              <span className="se-add-option-title"><BlockIcon type={type}/>{d.label}</span>
              <span className="block text-[11px] text-slate-500 leading-snug">{d.purpose}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 色・文字・余白・形。「サイト全体の設定」を使っている作品にだけ出す */
function DesignFields({ d, setDesign }: { d: SiteDesign; setDesign: (patch: Partial<SiteDesign>) => void }) {
  const swatch = (key: keyof SiteDesign, label: string, hint?: string) => (
    <Row key={key} label={label} hint={hint}>
      <div className="flex gap-2 items-center">
        <input type="color" value={String(d[key])} onChange={e => setDesign({ [key]: e.target.value } as Partial<SiteDesign>)}
          className="w-9 h-9 rounded border border-slate-300 bg-transparent cursor-pointer" />
        <input className={inputCls} value={String(d[key])}
          onChange={e => setDesign({ [key]: e.target.value } as Partial<SiteDesign>)} />
      </div>
    </Row>
  );
  const slider = (key: keyof SiteDesign, label: string, min: number, max: number, stepv: number, unit = '') => (
    <Row key={key} label={`${label}（${d[key]}${unit}）`}>
      <input type="range" min={min} max={max} step={stepv} value={Number(d[key])}
        onChange={e => setDesign({ [key]: Number(e.target.value) } as Partial<SiteDesign>)}
        className="w-full accent-sky-600" />
    </Row>
  );

  return (
    <>
      <div className="text-[11px] font-bold text-slate-500 mt-5 mb-2">色</div>
      {swatch('ink', '文字の色')}
      {swatch('bg', '地の色')}
      {swatch('accent', '差し色', 'ボタンや強調に使います')}
      {swatch('surface', '薄い面の色', 'カードや帯の地色')}
      {swatch('line', '罫線の色')}

      <div className="text-[11px] font-bold text-slate-500 mt-5 mb-2">文字と余白</div>
      {slider('bodyScale', '本文の大きさ', 0.85, 1.25, 0.01)}
      {slider('bodyLeading', '行の高さ', 1.5, 2.3, 0.05)}
      {slider('bodyTracking', '本文の字間', 0, 0.12, 0.005, 'em')}
      {slider('headingScale', '見出しの大きさ', 0.8, 1.4, 0.05)}
      {slider('headingTracking', '見出しの字間', 0, 0.2, 0.01, 'em')}
      {slider('headingWeight', '見出しの太さ', 200, 900, 100)}
      {slider('readWidth', '一行の長さ', 24, 46, 1, '字')}
      <Row label="節と節のあいだ">
        <select className={inputCls} value={d.space}
          onChange={e => setDesign({ space: e.target.value as SiteDesign['space'] })}>
          <option value="tight">つめる</option>
          <option value="normal">ふつう</option>
          <option value="roomy">ひろめ</option>
          <option value="airy">とてもひろい</option>
        </select>
      </Row>

      <div className="text-[11px] font-bold text-slate-500 mt-5 mb-2">形</div>
      {slider('radius', '角の丸み', 0, 32, 1, 'px')}
      <Row label="ボタンの形">
        <select className={inputCls} value={d.buttonShape}
          onChange={e => setDesign({ buttonShape: e.target.value as SiteDesign['buttonShape'] })}>
          <option value="square">角のまま</option>
          <option value="soft">すこし丸い</option>
          <option value="pill">まるい</option>
        </select>
      </Row>
      <Row label="見出しの飾り線">
        <select className={inputCls} value={d.titleRule}
          onChange={e => setDesign({ titleRule: e.target.value as SiteDesign['titleRule'] })}>
          <option value="none">なし</option>
          <option value="short">短い線</option>
          <option value="underline">下線</option>
        </select>
      </Row>
      <Row label="写真の比率" hint="並べた写真の切り取り方">
        <select className={inputCls} value={d.photoRatio}
          onChange={e => setDesign({ photoRatio: e.target.value as SiteDesign['photoRatio'] })}>
          <option value="1:1">正方形</option>
          <option value="4:5">たて長（4:5）</option>
          <option value="3:4">たて長（3:4）</option>
          <option value="4:3">よこ長（4:3）</option>
          <option value="16:9">よこ長（16:9）</option>
        </select>
      </Row>

    </>
  );
}

/* ── サイト全体の設定 ── */
function DesignPanel({ site, setSite, setDesign, adoptDesign, seo, onSeo, pageName }: {
  /** いま直しているページの名前（ページが 1 つのときは ''） */
  pageName: string;
  site: StudioSite;
  setSite: React.Dispatch<React.SetStateAction<StudioSite>>;
  setDesign: (patch: Partial<SiteDesign>) => void;
  adoptDesign: (base: SiteDesign, presetId?: string) => void;
  seo: SEOSettings;
  onSeo: (next: SEOSettings) => void;
}) {
  const d = site.settings.design;
  return (
    <>
      <div className="mb-4">
        <div className="text-sm font-bold text-slate-900">サイト全体</div>
        <div className="text-[11px] text-slate-500 leading-relaxed mt-0.5">
          ここで決めた色や余白が、すべての節に効きます。CSSを書く必要はありません。
        </div>
      </div>

      {!d && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <div className="text-[12px] font-bold text-amber-900 mb-1">この作品は、まだ「サイト全体」の設定を使っていません</div>
          <div className="text-[11px] text-amber-900/80 leading-relaxed mb-2">
            いまの見え方は、これまでの指定のままです。使いはじめると、色・余白・角の丸み・
            写真の切り取り方が下の設定で置き換わります。見え方が変わるので、
            変えたくなければ、このままで大丈夫です。
          </div>
          <div className="se-design-presets">
            {DESIGN_PRESETS.map(p => (
              <button key={p.id} type="button"
                onClick={() => adoptDesign(p.design, p.id)}
                className="text-left px-2 py-1.5 rounded-lg border border-amber-300 bg-white text-[12px] font-bold text-amber-900 hover:border-amber-500">
                {p.name}ではじめる
              </button>
            ))}
          </div>
        </div>
      )}

      {d && (
        <Row group label="雰囲気を選び直す" hint="いまの文章と写真はそのまま、見た目だけ入れ替わります">
          <div className="se-design-presets">
            {DESIGN_PRESETS.map(p => (
              <button key={p.id} type="button"
                onClick={() => setSite(prev => ({
                  ...prev,
                  settings: { ...prev.settings, design: { ...p.design }, designStyle: p.designStyle, fontFamily: p.fontFamily, accentColor: p.design.accent, designPreset: p.id },
                }))}
                aria-pressed={site.settings.designPreset === p.id}
                className="se-design-preset">
                <span className="se-preset-art" aria-hidden="true" style={{background:p.design.bg,color:p.design.ink}}><span style={{fontFamily:p.fontFamily==='mincho'?'serif':'sans-serif'}}>あ</span><i style={{background:p.design.accent,borderRadius:p.design.radius}}/><em style={{background:p.design.ink}}/></span>
                <span>{p.name}<b aria-hidden="true">{site.settings.designPreset===p.id?'✓':'↗'}</b></span>
              </button>
            ))}
          </div>
        </Row>
      )}

      {d && <Row group label="色の組み合わせ" hint="写真・文章・書体はそのまま。色だけ試せます。">
        <div className="se-palettes">{STUDIO_PALETTES.map(p=><button type="button" key={p.name} aria-label={p.name} aria-pressed={d.bg===p.bg&&d.ink===p.ink&&d.accent===p.accent&&d.surface===p.surface&&d.line===p.line&&d.onAccent===p.onAccent} onClick={()=>setSite(prev=>({...prev,settings:{...prev.settings,accentColor:p.accent,design:prev.settings.design?{...prev.settings.design,bg:p.bg,ink:p.ink,surface:p.surface,accent:p.accent,line:p.line,onAccent:p.onAccent}:null}}))}>
          <span aria-hidden="true">{[p.bg,p.surface,p.accent,p.ink].map(color=><i key={color} style={{background:color}}/>)}</span><b>{p.name}</b>
        </button>)}</div>
      </Row>}

      <Row label="書体">
        <select className={inputCls} value={site.settings.fontFamily}
          onChange={e => setSite(prev => ({ ...prev, settings: { ...prev.settings, fontFamily: e.target.value } }))}>
          {SITE_FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      </Row>

      {d && <DesignFields d={d} setDesign={setDesign} />}

      <div className="text-[11px] font-bold text-slate-500 mt-5 mb-2">写真の見せ方</div>
      <Row label="最初の画面の組み方">
        <select className={inputCls} value={site.settings.heroLayout}
          onChange={e => setSite(prev => ({ ...prev, settings: { ...prev.settings, heroLayout: e.target.value as StudioSettings['heroLayout'] } }))}>
          <option value="center">中央に文字</option>
          <option value="left">左に文字</option>
          <option value="split">左に文字・右に写真</option>
        </select>
      </Row>
      <Row label="動き" hint="読みづらいと感じたら「なし」にしてください">
        <select className={inputCls} value={site.settings.animLevel}
          onChange={e => setSite(prev => ({ ...prev, settings: { ...prev.settings, animLevel: e.target.value as StudioSettings['animLevel'] } }))}>
          <option value="none">なし</option>
          <option value="subtle">ひかえめ</option>
          <option value="full">しっかり</option>
        </select>
      </Row>

      <div className="text-[11px] font-bold text-slate-500 mt-5 mb-2">検索・連絡</div>
      {pageName && <Row label={`検索結果に出る題（「${pageName}」のページ）`} hint="空のままなら、ページの名前と店名が出ます">
        <input className={inputCls} value={seo.title} onChange={e => onSeo({ ...seo, title: cleanIncomingText(e.target.value, 70) })} />
      </Row>}
      <Row label={pageName ? `検索結果に出る説明文（「${pageName}」のページ）` : '検索結果に出る説明文'} hint="110文字くらいまで。何の店で、どこにあるかを書きます">
        <textarea className={`${inputCls} min-h-[72px]`} value={seo.description}
          onChange={e => onSeo({ ...seo, description: cleanIncomingText(e.target.value, 200) })} />
      </Row>
      <Row label="問い合わせの届け先（メール）">
        <input className={inputCls} type="email" value={site.settings.notifyEmail}
          onChange={e => setSite(prev => ({ ...prev, settings: { ...prev.settings, notifyEmail: e.target.value.trim() } }))} />
      </Row>
      <Row label="アクセス解析の測定ID（任意）" hint="Google アナリティクスの G- から始まるID。入れると公開したページの閲覧数が測れます">
        <input className={inputCls} type="text" placeholder="G-XXXXXXXXXX" value={site.settings.gaTrackingId}
          onChange={e => setSite(prev => ({ ...prev, settings: { ...prev.settings, gaTrackingId: e.target.value.trim().slice(0, 32) } }))} />
      </Row>
    </>
  );
}

/* ── 公開の準備 ── */
function Ready({ items, siteId, published, savedSincePublish, saveState, publishing, note, planNeeded, publicUrl, noIndex, onOpenTarget, jumpNote, onPublish, onDirector, onFill, onDropExamples }: {
  /** 例文の所を、AI にまとめて文章にしてもらう・使わない所をまとめて外す */
  onFill: () => void;
  onDropExamples: () => void;
  /** 見た目の見直し（公開前の見直し）を開く。判定は同じ一覧を使う */
  onDirector?: () => void;
  items: ReadyItem[];
  siteId: string | null;
  published: boolean;
  savedSincePublish: boolean;
  saveState: SaveState;
  publishing: boolean;
  note: string;
  planNeeded: boolean;
  publicUrl: string;
  /** 保存されている「検索に出さない」設定。未保存のサイトは null（既定は検索に出す） */
  noIndex: boolean | null;
  onOpenTarget: (t: FixTarget) => void;
  /** 指摘を開けなかったときの説明（古い指摘・この画面に無い項目） */
  jumpNote: string;
  onPublish: () => void;
}) {
  const [copied, setCopied] = useState(false);
  /* 「直さないと困ること」と「直したほうが良いこと」を分ける。
     数の割合（4/7）は、重さの違う項目を同じ1として数えてしまうので出さない。 */
  const blocking = blockingItems(items);
  const must = openFirst(items.filter(i => i.level === 'must'));
  const better = openFirst(items.filter(i => i.level === 'better'));
  const row = (i: ReadyItem) => (
    <li key={i.id} className="flex gap-2">
      <span className={`mt-0.5 ${i.ok ? 'text-emerald-600' : i.level === 'must' ? 'text-rose-500' : 'text-amber-500'}`}>
        {i.ok ? '✓' : '!'}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-slate-800">{readyLabel(i)}</div>
        <div className="text-[11px] text-slate-500 leading-relaxed">{i.detail}{i.id === 'description' && !i.ok ? '「サイト全体」で入れられます。' : ''}</div>
        {i.id === 'placeholder' && !i.ok && (
          <div className="df-fix"><button type="button" data-ready-fill onClick={onFill}>AI で文章をまとめて作る</button><button type="button" data-ready-drop onClick={onDropExamples}>使わない所を外す</button></div>
        )}
        {i.id === 'booking' && !i.ok && (siteId
          ? <div className="df-fix"><Link data-ready-booking href={`/laruHP/booking/schedule?siteId=${encodeURIComponent(siteId)}`} onClick={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに移動しますか？')) e.preventDefault(); }}>予約管理を開く</Link></div>
          : <span className="se-fix-problem">一度サイトを保存すると、予約管理を開けます</span>)}
        {!i.ok && !!i.targets?.length && (
          /* 直す場所：節 → 項目 → 問題 → 操作。押すと、その欄を開く */
          <ul className="se-fix-list" aria-label={`${i.label}：直す場所 ${i.targets.length} か所`}>
            {i.targets.map(t => (
              <li key={t.id} data-target-id={t.id}>
                <span className="se-fix-where"><b>{t.section}</b> → {t.fieldLabel}</span>
                <span className="se-fix-problem">{t.problem}</span>
                {t.editable ? (
                  <button type="button" onClick={() => onOpenTarget(t)}>{t.action}</button>
                ) : siteId ? (
                  <Link href={`/laruHP/builder?siteId=${siteId}`}
                    onClick={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに移動しますか？')) e.preventDefault(); }}>
                    これまでの編集画面で直す
                  </Link>
                ) : <span className="se-fix-problem">一度保存すると、これまでの編集画面で直せます</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
  return (
    <>
      <div className="mb-4">
        <div className="text-sm font-bold text-slate-900">公開の準備</div>
        <div className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
          {blocking.length === 0
            ? '公開して困ることは見つかりませんでした。'
            : `このまま公開すると困ることが ${blocking.length} 件あります。`}
        </div>
      </div>
      {jumpNote && <p className="se-jump-note" role="status" data-jump-note>{jumpNote}</p>}

      <div className="text-[11px] font-bold text-slate-500 mb-1.5">直さないと、来た人に影響が出ること</div>
      <ul className="space-y-2 mb-4">{must.map(row)}</ul>

      <div className="text-[11px] font-bold text-slate-500 mb-1.5">直したほうが良いこと</div>
      <ul className="space-y-2 mb-5">{better.map(row)}</ul>
      {onDirector && (
        <button type="button" className="se-to-director" data-open-director onClick={onDirector}>
          見た目も見直す（文字の読みやすさ・はみ出し・動きなど）
        </button>
      )}

      {/* 公開したときの検索結果への掲載。制作画面の完成像も同じ設定で描く（この画面自体は検索に出ない） */}
      <div className="mb-4 rounded-lg border border-slate-200 p-3" data-ready-search>
        <div className="text-[11px] font-bold text-slate-500">検索結果への掲載（公開したとき）</div>
        <div className="text-[12px] text-slate-800 mt-0.5">
          {noIndex ? '検索結果に出さない設定です' : '検索結果に出す設定です'}
        </div>
        {siteId && (
          <Link href={`/laruHP/seo?siteId=${siteId}`} className="text-[11px] text-sky-700 underline">
            SEO設定で変える
          </Link>
        )}
      </div>

      <div className="border-t border-slate-200 pt-4">
        <div className="text-[12px] text-slate-600 mb-2 leading-relaxed">
          {!siteId && '最初に一度「保存」を押すと、公開できるようになります。'}
          {siteId && !published && 'まだ公開していません。'}
          {siteId && published && savedSincePublish && '公開したあとに直した内容があります。もう一度公開すると、その内容が出ます。'}
          {siteId && published && !savedSincePublish && '公開しています。いまの内容が出ています。'}
        </div>
        {published && publicUrl && (
          /* ここが、作った人がいちばん見たいもの。名刺・SNS・張り紙に載せる住所。 */
          <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-bold text-slate-500 mb-1">このサイトの住所</div>
            <a href={publicUrl} target="_blank" rel="noopener noreferrer"
              className="block text-[12px] text-sky-700 underline break-all leading-relaxed">
              {publicUrl}
            </a>
            <div className="flex gap-2 mt-2">
              <button type="button"
                onClick={async () => {
                  /* 端末や設定によっては使えない。使えなかったことを黙らない
                     （「押したのに何も起きない」がいちばん困る）。 */
                  try {
                    await navigator.clipboard.writeText(publicUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch {
                    window.prompt('この住所をコピーしてください', publicUrl);
                  }
                }}
                className="flex-1 py-1.5 rounded-md border border-slate-300 bg-white text-[12px] font-bold text-slate-700">
                {copied ? 'コピーしました' : '住所をコピー'}
              </button>
              <a href={publicUrl} target="_blank" rel="noopener noreferrer"
                className="flex-1 text-center py-1.5 rounded-md border border-slate-300 bg-white text-[12px] font-bold text-slate-700">
                開いて確かめる
              </a>
            </div>
          </div>
        )}
        {saveState.kind === 'dirty' && (
          <div className="text-[12px] font-bold text-amber-700 mb-2">先に「保存」を押してください。公開されるのは、保存された内容です。</div>
        )}
        {saveState.kind === 'saving' && (
          <div className="text-[12px] font-bold text-slate-600 mb-2">保存しています。終わると公開できます。</div>
        )}
        {saveState.kind === 'failed' && (
          <div className="text-[12px] font-bold text-rose-700 mb-2">保存できていません。保存し直してから公開してください。</div>
        )}
        {blocking.length > 0 && (
          <div className="text-[12px] font-bold text-rose-700 mb-2 leading-relaxed">
            公開はできますが、上の赤い印の {blocking.length} 件は先に直すことをおすすめします。
          </div>
        )}
        <button onClick={onPublish} disabled={!siteId || publishing || saveState.kind !== 'clean'}
          className="w-full py-2.5 rounded-lg bg-sky-700 text-white text-sm font-bold disabled:opacity-40">
          {publishing ? '公開しています…' : published ? 'この内容で公開し直す' : '公開する'}
        </button>
        {note && <div className="text-[12px] mt-2 text-slate-700">{note}</div>}
        {planNeeded && (
          /* ここで行き止まりにしない。次に押すものを、その場に置く。 */
          <Link
            href={`/laruHP/plans${siteId ? `?siteId=${siteId}&returnTo=studio` : ''}`}
            className="block w-full text-center mt-2 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-bold"
          >
            プランを選んで公開する
          </Link>
        )}
        {siteId && (
          <Link href={`/laruHP/builder?siteId=${siteId}`}
            className="hidden md:block text-center text-[12px] text-slate-600 hover:text-slate-900 mt-3 underline"
            onClick={e => { if (saveState.kind !== 'clean' && !confirm('保存していない変更があります。保存せずに移動しますか？')) e.preventDefault(); }}>
            これまでの編集画面を開く
          </Link>
        )}
      </div>
    </>
  );
}

export default function StudioPage() {
  return (
    <Suspense fallback={<div className="min-h-screen grid place-items-center text-slate-500">開いています…</div>}>
      <StudioInner />
    </Suspense>
  );
}
