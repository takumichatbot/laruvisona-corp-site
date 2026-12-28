/*
  お客さまのサイトの問い合わせの欄を、LARUbot の Web フォームとつなぐ：印・フォームの形・公開ページへの出し方。2026-12-27
  larubot の「Web の返事 13」：問い合わせの節ごとに、「メールで受け取る（ふつうのフォーム・はじめはこちら）」と「LARUbot とつなぐ」から選ぶ。

  ・つないだ節は、公開した HTML の <form> に印（data-lhp-laru＝節の番号）が付く。配信のときに、その欄を <laru-form> で包む（withLaruForm）。
    印の無い欄（ふつうのフォーム）には、何もしない。いまあるサイトも、選ばないかぎり変わらない
  ・つないだあとの項目・自動のお返事・知らせ先は、LARUbot の画面で直す。HP は、つなぐときに、いまの欄と同じ形を渡す
  ・部品を読み込めない・larubot が止まっているときは、包みをほどいて、HP の欄をそのまま使う（受け口は /api/contact。問い合わせの入口を無くさない）
  ・訳したページ（?lang=en など）：その言葉の訳を larubot に渡してあるフォームだけ、<laru-form lang> で出す（lib/site-form-words.ts）。まだなら、訳した HP の欄を出す
  ・色と角の丸みは、HP の欄から引き継ぐ（サイトのデザインを替えても合う）
  ・全部を止めたいとき：LARUHP_LARU_FORMS=off（つないだ欄も、HP の欄に戻る）
  サーバーとのやりとり（作る・合わせる・止める）は lib/hp-account/site-form-sync.ts
*/
import { contactItems, formVia, meetAfter, toLaruFields, type LaruField } from './contact-items';
import { THANKS } from './contact-form-html';
import { escapeHtml, jsonForScript } from './safe-markup';
import { LARU_FORM_SCRIPT, larubotFormUrl } from './larubot-form';
import { isWordLang } from './site-words-run';

type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const cut = (v: string, max: number): string => Array.from(v).slice(0, max).join('');

/* ── 印（settings_json.laruForms：節の番号 → フォーム。サーバーだけが書く） ── */
export const FORM_KEY = 'laruForms';
export type FormMark = {
  /** 部品に渡す番号 */
  id: string;
  /** どの会社のフォームか。サイトを別の会社へ移したら、合わなくなる＝作り直すまで、HP の欄を出す */
  cid: string;
  /** larubot で受け付けているか（公開しているあいだだけ true） */
  active: boolean;
  /** 項目・自動のお返事などを直す画面と、届いたお問い合わせの一覧（LARUbot の Web） */
  edit: string; inbox: string;
  /** larubot へ最後に送った値。替わった分だけを送り、向こうで直したものを上書きしない（notify：HP の「届け先」・meet：続けて選んでもらう打ち合わせ） */
  sent: { title: string; button: string; name: string; url: string; notify: string; hide: boolean; meet?: string };
  /** 項目を渡したときの、つないだ印（節の viaAt。lib/contact-items.ts の linkContact）。替わっていたら、HP の項目を渡し直す */
  link: string;
  /** larubot へ渡した訳（言葉 → 渡した中身のしるし）。ここにある言葉のページだけ、部品で出す */
  tr?: Record<string, string>;
  at: string;
};
const FORM_ID = /^[A-Za-z0-9_-]{8,64}$/;
const link = (v: unknown) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : '');
export function formMarksOf(settings: unknown): Record<string, FormMark> {
  const out: Record<string, FormMark> = {};
  for (const [block, v] of Object.entries(objOf(objOf(settings)[FORM_KEY]))) {
    const m = objOf(v), s = objOf(m.sent);
    if (typeof m.id !== 'string' || !FORM_ID.test(m.id) || typeof m.cid !== 'string' || !m.cid) continue;
    out[block] = {
      id: m.id, cid: m.cid, active: m.active === true, edit: link(m.edit), inbox: link(m.inbox),
      sent: { title: str(s.title, 100), button: str(s.button, 30), name: str(s.name, 200), url: str(s.url, 500), notify: str(s.notify, 254), hide: s.hide === true, ...(meetAfter({ afterMeet: s.meet }) ? { meet: meetAfter({ afterMeet: s.meet }) } : {}) },
      link: str(m.link, 40), at: str(m.at, 40),
      ...(Object.keys(objOf(m.tr)).length ? { tr: Object.fromEntries(Object.entries(objOf(m.tr)).filter(([l, v]) => isWordLang(l) && typeof v === 'string').map(([l, v]) => [l, str(v, 40)])) } : {}),
    };
  }
  return out;
}

/** いま受け付けているフォームの、受付の画面（LARUbot の Web）。つないで公開している欄が無ければ null（「問い合わせ」の画面の案内に使う） */
export function linkedInbox(settings: unknown): { url: string } | null {
  const on = Object.values(formMarksOf(settings)).filter((m) => m.active);
  return on.length ? { url: on.find((m) => m.inbox)?.inbox ?? '' } : null;
}

/** つなげるか：LARU アカウントの会社のサイト。LARUHP_LARU_FORMS=off のときは、全部止める */
export const laruFormsOn = (cid: string | null | undefined, flag = process.env.LARUHP_LARU_FORMS): boolean => !!cid && flag !== 'off';

/* ── 問い合わせの節 ── */
type Block = { id?: unknown; type?: unknown; data?: unknown };
/** 保存した中身（ページごと・以前の 1 枚の形）の、問い合わせの節（番号 → 中身） */
export function contactBlocksOf(blocksJson: unknown): Map<string, Obj> {
  const pages = Array.isArray(blocksJson) ? [{ blocks: blocksJson }] : Array.isArray(objOf(blocksJson).pages) ? objOf(blocksJson).pages as Array<{ blocks?: unknown }> : [];
  const out = new Map<string, Obj>();
  for (const p of pages) for (const b of (Array.isArray(p?.blocks) ? p.blocks : []) as Block[]) {
    if (b?.type === 'contact' && typeof b.id === 'string' && b.id && !out.has(b.id)) out.set(b.id, objOf(b.data));
  }
  return out;
}

/** 書き出した HTML の、つないだ欄（lib/html-export.ts の contact と lib/contact-form-html.ts。どちらも同じ始まり方） */
const LINKED = /<form class="lhp-form" id="lhp-form-contact" data-lhp-laru="([^"]*)"( data-lhp-credit="off")?(?: data-lhp-after="([A-Za-z0-9_-]{4,64})")? novalidate>([\s\S]*?)<\/form>/g;
const plain = (t: string) => t.replace(/&(amp|lt|gt|quot|#39);/g, (x, k: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k] ?? x));
export type LinkedForm = { button: string; hide: boolean; meet: string };
/** 公開しているページで、つないでいる節（番号 → 公開しているボタンの文字・名前を消すか・続けて選んでもらう打ち合わせ） */
export function linkedForms(html: unknown): Map<string, LinkedForm> {
  const out = new Map<string, LinkedForm>();
  if (typeof html === 'string') for (const m of html.matchAll(LINKED)) {
    const button = plain(/<button type="submit" id="lhp-btn-contact"[^>]*>([^<]*)<\/button>/.exec(m[4])?.[1] ?? '').trim();
    out.set(m[1], { button: cut(button, 30) || '送信する', hide: !!m[2], meet: m[3] ?? '' });
  }
  return out;
}

/* ── フォームの形（つなぐときに渡す） ── */
/** フォームの題（LARUbot の一覧で、どのサイトの、どの欄か分かるように。サイトには出さない） */
export function formTitle(siteName: string, data: Obj): string {
  const heading = cut(str(data.heading, 200).replace(/\s+/g, ' '), 40) || 'お問い合わせ';
  return `${heading}（${cut(siteName.trim() || 'ホームページ', 57)}）`;
}
export const formButton = (data: Obj): string => cut(str(data.buttonText, 60) || '送信する', 30);
export const formFields = (data: Obj, url: string): LaruField[] => toLaruFields(contactItems(data), url).slice(0, 30);

/** 送ってもらったあと：HP の節で決めてあるとおり（別のページへ移る・お礼の文） */
export function afterSend(data: Obj): Obj {
  const to = str(data.redirectUrl, 500);
  return /^https:\/\//i.test(to) ? { type: 'redirect', url: to } : { type: 'message', message: str(data.thankYouMessage, 1000) || THANKS };
}
/** つなぐときに渡す全部（PUT …/forms/{ref}）。お知らせ先・自動のお返事は、HP がいま送っているものと同じ中身 */
export function formDefinition(q: { data: Obj; fields: LaruField[] | Obj[]; siteName: string; url: string; notify: string | null; hide: boolean; active: boolean }): Obj {
  const name = q.siteName.trim() || 'ホームページ', accent = str(q.data.buttonColor, 40);
  return {
    template: 'contact', title: formTitle(name, q.data), description: '', button: formButton(q.data), fields: q.fields,
    ...(/^#[0-9a-f]{6}$/i.test(accent) ? { theme: { accent } } : {}),
    after: afterSend(q.data),
    notify: { on: true, emails: q.notify ? [q.notify] : [] },
    reply: {
      on: true, sender_name: cut(name, 80), subject: cut(`【受付完了】お問い合わせを承りました — ${name}`, 120),
      body: `{name} 様\n\nお問い合わせありがとうございます。\n内容を確認のうえ、担当者よりご連絡いたします。\n\n${name}\n\n※このメールは自動送信です。`,
    },
    site: { name, url: q.url }, active: q.active, ...(q.hide ? { hide_credit: true } : {}),
  };
}

/* ── 公開ページへの出し方 ── */
const CSS = 'laru-form[data-lhp]{display:block;max-width:560px;margin:40px auto 0;text-align:left}laru-form[data-lhp]>form{margin:0;max-width:none;visibility:hidden}';
/** スクリプトの動かない端末に出す、フォームのページへのリンク */
const OPEN_FORM: Record<string, string> = { '': 'お問い合わせフォームを開く', en: 'Open the contact form', zh: '打开咨询表单', ko: '문의 양식 열기' };
/** HP の欄に戻すまでの時間（部品が動かない・フォームを読み込めない） */
const BACK_MS = 8000;
/** 色と角の丸みは、HP の欄から引き継ぐ（el：<laru-form>・f：HP の欄） */
const LOOK = `var look=function(el,f){try{var b=getComputedStyle(f.querySelector('button[type="submit"]')),i=getComputedStyle(f.querySelector('input:not([type=radio]):not([type=checkbox]):not([name=_hp]),textarea,select')||b);
      el.style.setProperty('--laru-accent',b.backgroundColor);el.style.setProperty('--laru-on-accent',b.color);if(i.borderTopLeftRadius)el.style.setProperty('--laru-radius',i.borderTopLeftRadius);}catch(e){}};`;
const RUN = `<script>
(function(){
  var S=window.__LHPSID||'x',backs=[];
  ${LOOK}
  /* 部品のファイルそのものを読み込めなかったとき（下の script の onerror） */
  window.lhpFormBack=function(){backs.forEach(function(b){b()})};
  [].forEach.call(document.querySelectorAll('laru-form[data-lhp]'),function(el){
    var f=el.querySelector('form'),end=false;if(!f)return;
    look(el,f);
    /* A/B テスト：どちらの案から送られたか */
    var tag=function(){try{var v=sessionStorage.getItem('laru_ab_'+S);if(v==='a'||v==='b')el.setAttribute('tag','ab:'+v)}catch(e){}};
    tag();el.addEventListener('focusin',tag);
    /* 読み込めないときは、HP の欄をそのまま使う（問い合わせの入口を無くさない）。お店が LARUbot の画面で止めたとき（stopped・closed）は、部品の案内のまま */
    var back=function(){if(end||!el.parentNode)return;end=true;el.parentNode.insertBefore(f,el);el.parentNode.removeChild(el)};
    backs.push(back);
    el.addEventListener('laru-form:ready',function(){end=true});
    el.addEventListener('laru-form:failed',function(e){if(end)return;if(e.detail&&e.detail.reason&&e.detail.reason!=='network'){end=true;return}e.preventDefault();back()});
    el.addEventListener('laru-form:accepted',function(e){end=true;
      if(e.detail&&e.detail.preview)return;
      /* サイトの数字（問い合わせ）にも入れる（lib/site-numbers.ts） */
      if(window.lhpAct)lhpAct('form');
      if(typeof gtag==='function')gtag('event','form_submit',{event_category:'contact',event_label:'contact'})});
    setTimeout(function(){var r=el.shadowRoot;
      if(!r)return back();
      if(r.querySelector('form,.done'))return;
      /* 出来事が何も来ないまま（読み込み中のまま・やり直しのボタン）なら、HP の欄に戻す */
      if(r.querySelector('button')||/読み込んで/.test(r.textContent||''))back();
    },${BACK_MS});
  });
})();
</script>
<script src="${LARU_FORM_SCRIPT}" async onerror="window.lhpFormBack&&lhpFormBack()"></script>`;
const atEnd = (html: string, add: string): string => {
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end < 0 ? `${html}\n${add}` : `${html.slice(0, end)}${add}\n${html.slice(end)}`;
};

/** 公開した HTML の、つないだ欄を、LARUbot の Web フォームで包む。forms：節の番号 → 部品に渡す番号（ここに無い欄は、HP の欄のまま）・lang：訳したページの言葉 */
export function withLaruForm(html: string, forms: Record<string, string>, lang?: string | null): string {
  if (!Object.keys(forms).length) return html;
  let any = false;
  const l = isWordLang(lang) ? lang : '';
  const out = html.replace(LINKED, (form, block: string) => {
    const id = Object.hasOwn(forms, plain(block)) ? forms[plain(block)] : '';
    if (!FORM_ID.test(id)) return form;
    const css = any ? '' : `<style>${CSS}</style>`;
    any = true;
    return `${css}<laru-form data-lhp form-id="${escapeHtml(id)}" heading="off" columns="2"${l ? ` lang="${l}"` : ''}>${form}</laru-form>`
      + `<noscript><p style="text-align:center"><a href="${escapeHtml(larubotFormUrl(id))}${l ? `?lang=${l}` : ''}">${OPEN_FORM[l] ?? OPEN_FORM['']}</a></p></noscript>`;
  });
  // ほかの仕掛け（サイトの番号・A/B テスト・HP の欄の送信）が済んだあとに動かす＝いちばん最後に置く
  return any ? atEnd(out, RUN) : html;
}
/** 編集の画面の見本：つないだ欄を、いまの中身（LARUbot で直した項目・いま編集している文字）で出す。送られない。部品を読み込めないときは、HP の欄が見える */
export function previewLaruForm(html: string, forms: Record<string, Obj>): string {
  const used: Record<string, Obj> = {};
  const out = html.replace(LINKED, (form, block: string) => {
    const id = plain(block);
    if (!Object.hasOwn(forms, id)) return form;
    used[id] = forms[id];
    return `<div data-lhp-laru-preview="${escapeHtml(id)}">${form}</div>`;
  });
  if (!Object.keys(used).length) return html;
  return atEnd(out, `<style>${CSS.replaceAll('laru-form[data-lhp]>form', 'laru-form[data-lhp]>none')}</style>
<script>
(function(){
  var D=${jsonForScript(used)};
  ${LOOK}
  window.lhpFormShow=function(){[].forEach.call(document.querySelectorAll('[data-lhp-laru-preview]'),function(w){
    var f=w.querySelector('form'),d=D[w.getAttribute('data-lhp-laru-preview')];if(!f||!d)return;
    var el=document.createElement('laru-form');el.setAttribute('data-lhp','');el.setAttribute('heading','off');el.setAttribute('columns','2');
    look(el,f);el.definition=d;w.appendChild(el);f.style.display='none';
  })};
})();
</script>
<script src="${LARU_FORM_SCRIPT}" async onload="lhpFormShow()"></script>`);
}
/** 公開ページで使うフォーム（節の番号 → 部品に渡す番号）：会社・受け付けているかを見て決める。lang：訳したページの言葉（その訳を渡してあるものだけ） */
export function laruFormsFor(site: { company_public_id?: string | null; settings_json?: unknown }, flag = process.env.LARUHP_LARU_FORMS, lang?: string | null): Record<string, string> {
  const cid = site.company_public_id ?? null;
  if (!laruFormsOn(cid, flag)) return {};
  return Object.fromEntries(Object.entries(formMarksOf(site.settings_json)).filter(([, m]) => m.active && m.cid === cid && (!lang || !!m.tr?.[lang])).map(([block, m]) => [block, m.id]));
}

/** 編集の画面に出す説明（Web とアプリで同じ文） */
export const VIA_HELP = {
  mail: 'お問い合わせは、「問い合わせの届け先」のメールに届きます。「問い合わせ」の画面にも残ります。',
  larubot: '届いたお問い合わせを一覧で管理でき、送った方へのお返事の文も決められます。ファイルも付けてもらえます。',
  /** つないだときに、HP の側で動かなくなるもの */
  note: 'つないでいるあいだ、届いた分は LARU アプリと LARUbot の「フォームの受付」に入ります。HP の「問い合わせ」と A/B テストの成果には入りません。LINE・Webhook への知らせと、「問い合わせが届いたとき」の自動メールも動きません。',
} as const;
export const linkedVia = (data: unknown): boolean => formVia(data) === 'larubot';
