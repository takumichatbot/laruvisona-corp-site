/*
  「打ち合わせの予約」の節：LARUbot の日程調整を、サイトに置く。2026-12-28（larubot の「Web の返事 15」の 5 章）

  ・空いている時間・予約・変更・取り消し・お知らせは、全部 LARUbot の日程調整のもの。HP は、どのリンクを出すかを選んで置くだけ（同じ物を 2 つ作らない）
  ・お店の予約（メニュー・担当・席）は、HP の「予約」の節。ここは、人と人の打ち合わせ
  ・公開した HTML には、箱（data-lhp-meet＝リンクの番号）を入れておき、配信のときに部品（<laru-schedule>）に替える（withMeetings）
  ・見本の時間を出すのは、編集の画面のプレビューだけ。サイトを見る人に、うその空き時間を見せない
  ・larubot の日程調整は 12/28 に三段目まで本番に出たので、足せる節の一覧に出している（MEETINGS_LIVE）
*/
import { escapeHtml, jsonForScript } from './safe-markup';
import { isWordLang } from './site-words-run';

/** 足せる節の一覧に出すか。2026-12-28 の夜から出している（larubot「Web の返事 21」） */
export const MEETINGS_LIVE: boolean = true;
export const meetingsLive = (): boolean => MEETINGS_LIVE;

/** 「日程調整」の画面：LARU アプリの中（larubot の画面）と、Web。どちらも、ログインしていなければ、ログインのあとに開く（larubot「Web の返事 21」の 1 章） */
export const MEETING_APP_SCREEN = 'bot.meetings';
export const MEETING_WEB = 'https://larubot.tokyo/meetings';

/** 部品のファイル。1 ページに 1 回でよい */
export const MEETING_SCRIPT = 'https://larubot.tokyo/static/schedule.js';
const ORIGIN = 'https://larubot.tokyo';

type Data = Record<string, unknown>;
const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ID = /^[A-Za-z0-9_-]{4,64}$/;
/** 日程調整のページの URL（larubot.tokyo/meet/<会社>/<リンク>）だけを受ける */
const PAGE_URL = /^https:\/\/larubot\.tokyo\/meet\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}$/;

/* ── リンクの一覧（GET /api/hp/v1/companies/{cid}/schedules） ── */
export type MeetingLink = { id: string; name: string; minutes: number | null; place: string; member: string; active: boolean; url: string };
export type MeetingLinks = { items: MeetingLink[]; max: number | null; canAdd: boolean };
const PLACES: Record<string, string> = { meet: 'Google Meet', phone: '電話', visit: '来てもらう' };
const obj = (v: unknown): Data => (v && typeof v === 'object' && !Array.isArray(v) ? v as Data : {});

export function parseMeetings(r: Data, origin = ORIGIN): MeetingLinks {
  const items = (Array.isArray(r.items) ? r.items : []).map(obj).flatMap((x): MeetingLink[] => {
    const id = text(x.id, 64), url = text(x.url, 300);
    if (!ID.test(id)) return [];
    return [{ id, name: text(x.name, 80) || '打ち合わせ', minutes: typeof x.minutes === 'number' && x.minutes > 0 && x.minutes <= 1440 ? Math.round(x.minutes) : null,
      place: text(x.place, 20), member: text(obj(x.member).name, 60), active: x.active !== false, url: url.startsWith(`${origin}/meet/`) ? url : '' }];
  });
  return { items, max: typeof r.max === 'number' && r.max >= 0 ? r.max : null, canAdd: r.can_add === true };
}
/** 選ぶときの名前：だれの・どこで会う・何分かが分かるように */
export function meetingLabel(l: MeetingLink): string {
  const more = [l.minutes && !l.name.includes(String(l.minutes)) ? `${l.minutes} 分` : '', l.member, PLACES[l.place] ?? ''].filter(Boolean).join('・');
  return `${l.name}${more ? `（${more}）` : ''}${l.active ? '' : '：いまは受付を止めています'}`;
}
/** 選んだリンクで、節に入れておく物（id は変わらない。url・名前・分は、部品が動かないときの行き先と、編集の画面の見本に使う） */
export const meetingPatch = (l: MeetingLink | undefined): Data => (l
  ? { link: l.id, linkUrl: l.url, linkName: l.name, minutes: l.minutes ?? '', place: l.place }
  : { link: '', linkUrl: '', linkName: '', minutes: '', place: '' });
export const meetingId = (d: Data | null | undefined): string => { const id = text(obj(d).link, 64); return ID.test(id) ? id : ''; };

/** HP の口（GET /api/hp/meetings）の答え。down：larubot が答えない・off：使えない形（larubot の一段目の前など） */
export type MeetingAnswer = MeetingLinks & { state: 'ok' | 'down' | 'off' };

/** 編集の画面に出す文（Web とアプリで同じ） */
export const MEETING_WORDS = {
  none: '日程調整のリンクが、まだありません。「日程調整」（LARU アプリでは「チャット」のメニューの中）で 1 本作ると、ここで選べます。',
  down: 'いま、日程調整のリンクを読めませんでした。少し待ってから、もう一度開いてください。選んであるリンクは、そのままです。',
  gone: '選んであったリンクが、LARUbot に見つかりません。もう一度選んで、公開し直してください。',
  stopped: 'このリンクは、LARUbot で受付を止めています。もう一度受け付けるには、LARUbot の「日程調整」で始めてください。',
} as const;
/** 選ぶもの。いま選んである分は、読めなくても・見つからなくても残す（保存しただけで、選び直しにならないように） */
export function meetingChoices(items: MeetingLink[], d: Data): Array<{ value: string; label: string }> {
  const id = meetingId(d), out = items.map((l) => ({ value: l.id, label: meetingLabel(l) }));
  return id && !items.some((l) => l.id === id) ? [...out, { value: id, label: `${text(d.linkName, 80) || '選んであるリンク'}（いま選んでいます）` }] : out;
}
/** 節の画面に添えるひとこと。無ければ null */
export function meetingNote(a: MeetingAnswer | null, d: Data): { tone: 'info' | 'warn'; text: string } | null {
  if (!a || a.state !== 'ok') return { tone: 'warn', text: MEETING_WORDS.down };
  const id = meetingId(d), on = a.items.find((l) => l.id === id);
  if (id && !on) return { tone: 'warn', text: MEETING_WORDS.gone };
  if (!a.items.length) return { tone: 'info', text: MEETING_WORDS.none };
  return on && !on.active ? { tone: 'warn', text: MEETING_WORDS.stopped } : null;
}

/* ── 問い合わせの欄（LARUbot とつないだ形）で、送ってもらったあとに続けて選んでもらう（larubot の「Web の返事 21」） ── */
export const AFTER_WORDS = {
  label: '送ってもらったあと',
  hint: 'お問い合わせのあとに、そのまま打ち合わせの日時まで選んでもらえます。日時の空きは、LARUbot の「日程調整」のものです',
  thanks: 'お礼の文だけを出す',
  none: '「日程調整」（LARU アプリでは「チャット」のメニューの中）で 1 本作ると、お問い合わせのあとに、そのまま打ち合わせの日時まで選んでもらえます。',
} as const;
/** 節に入れてある、続けて選んでもらう打ち合わせ（meetingChoices・meetingNote と同じ読み方をするための形） */
export const afterData = (d: Data | null | undefined): Data => ({ link: obj(d).afterMeet, linkName: obj(d).afterMeetName });
export const afterChoices = (items: MeetingLink[], d: Data): Array<{ value: string; label: string }> => [
  { value: '', label: AFTER_WORDS.thanks }, ...meetingChoices(items, afterData(d)).map((o) => ({ value: o.value, label: `続けて、日時を選んでもらう：${o.label}` })),
];
/** 選んだものを、節に入れる（外すと、どちらも消える） */
export function withAfter(d: Data, l: { id: string; name: string } | null): Data {
  const { afterMeet, afterMeetName, ...rest } = d; void afterMeet; void afterMeetName;
  return l ? { ...rest, afterMeet: l.id, afterMeetName: l.name } : rest;
}
export function afterNote(a: MeetingAnswer | null, d: Data): { tone: 'info' | 'warn'; text: string } | null {
  const x = afterData(d), note = meetingNote(a, x);
  // 選んでいない方には、読めない・止めてあるの話はしない。まだ 1 本も無いときだけ、作ると何ができるかを書く
  if (!meetingId(x)) return a?.state === 'ok' && !a.items.length ? { tone: 'info', text: AFTER_WORDS.none } : null;
  return note;
}

/* ── 公開ページ ── */
const chunk = /<div class="lhp-meet" data-lhp-meet="([A-Za-z0-9_-]{4,64})" data-url="([^"]*)" data-name="[^"]*" data-minutes="\d*"><\/div>\s*<script data-lhp-meet-sample>[\s\S]*?<\/script>/g;
/** 編集の画面のプレビューに出す見本（公開したページでは、配信のときに外す。外れなくても、公開したページでは動かない） */
const SAMPLE = `<script data-lhp-meet-sample>(function(){
  if(window.__LHPSID&&location.protocol!=='about:')return;
  [].forEach.call(document.querySelectorAll('[data-lhp-meet]'),function(b){
    if(b.firstChild)return;
    var d=new Date(),w=['日','月','火','水','木','金','土'],days=[];
    while(days.length<5){d.setDate(d.getDate()+1);if(d.getDay()%6)days.push((d.getMonth()+1)+'/'+d.getDate()+'（'+w[d.getDay()]+'）')}
    var m=b.getAttribute('data-minutes'),chip=function(t,on){return '<span style="display:inline-block;padding:10px 14px;border:1px solid var(--lhp-line,#e2e8f0);border-radius:var(--lhp-btn-r,8px);font-size:.9rem;margin:0 8px 8px 0'+(on?';background:var(--lhp-accent,#0f172a);color:var(--lhp-on-accent,#fff);border-color:transparent':'')+'">'+t+'</span>'};
    b.innerHTML='<div style="max-width:560px;margin:0 auto;text-align:left" aria-hidden="true"><p style="font-weight:700;margin:0 0 12px" data-n></p><div>'+days.map(function(t,i){return chip(t,!i)}).join('')+'</div><div style="margin-top:8px">'+['10:00','10:30','13:00','14:30','16:00'].map(function(t){return chip(t)}).join('')+'</div></div><p style="text-align:center;font-size:.8rem;opacity:.75;margin:12px 0 0">見本です。公開したページでは、空いている日時が出て、そのまま予約できます。</p>';
    b.querySelector('[data-n]').textContent=(b.getAttribute('data-name')||'打ち合わせ')+(m&&(b.getAttribute('data-name')||'').indexOf(m)<0?'（'+m+' 分）':'');
  });
})();</script>`;

/** 節の中身（見出し・説明のあと）。リンクを選んでいなければ空（節ごと出さない） */
export function meetingBox(d: Data): string {
  const id = meetingId(d); if (!id) return '';
  const url = text(d.linkUrl, 300), minutes = String(d.minutes ?? '').replace(/\D/g, '').slice(0, 4);
  return `<div class="lhp-meet" data-lhp-meet="${id}" data-url="${PAGE_URL.test(url) ? url : ''}" data-name="${escapeHtml(text(d.linkName, 80))}" data-minutes="${minutes}"></div>
  ${SAMPLE}`;
}

const OPEN: Record<string, string> = { '': '日時を選ぶページを開く', en: 'Choose a date and time', zh: '选择日期和时间', ko: '날짜와 시간 선택하기' };
/** 部品が出ないときに、日程調整のページへのボタンに替えるまでの時間 */
const BACK_MS = 8000;
const CSS = 'laru-schedule[data-lhp]{display:block;max-width:720px;min-height:320px;margin:32px auto 0;text-align:left}.lhp-meet-open{margin:32px 0 0;text-align:center}.lhp-meet-open a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 28px;border-radius:var(--lhp-btn-r,999px);background:var(--lhp-accent,#0f172a);color:var(--lhp-on-accent,#fff);font-weight:700;text-decoration:none}laru-schedule[data-lhp]>.lhp-meet-open{visibility:hidden}';
/** 色はサイトのボタンから、角の丸みと線の色はサイトのカードから引き継ぐ（el：<laru-schedule>・a：ページを開くボタン・at：置く所） */
const LOOK = `var look=function(el,a,at){try{var c=getComputedStyle(a),d=getComputedStyle(at),set=function(n,v){v=(v||'').trim();if(v)el.style.setProperty(n,v)};
    set('--laru-accent',c.backgroundColor);set('--laru-on-accent',c.color);set('--laru-radius',d.getPropertyValue('--lhp-r'));set('--laru-line',d.getPropertyValue('--lhp-d-line'))}catch(e){}};`;
const RUN = `<script>
(function(){
  var backs=[];
  ${LOOK}
  window.lhpMeetBack=function(){backs.forEach(function(b){b()})};
  [].forEach.call(document.querySelectorAll('laru-schedule[data-lhp]'),function(el){
    var p=el.querySelector('.lhp-meet-open'),end=false;if(!p)return;
    look(el,p.querySelector('a'),el);
    /* 部品を読み込めないときは、日程調整のページを開くボタンにする（予約の入口を無くさない）。止めてあるとき（stopped）は、部品の案内のまま */
    var back=function(){if(end||!el.parentNode)return;end=true;el.parentNode.insertBefore(p,el);el.parentNode.removeChild(el)};
    backs.push(back);
    el.addEventListener('laru-schedule:ready',function(){end=true;el.style.minHeight='0'});
    el.addEventListener('laru-schedule:failed',function(e){if(end)return;if(e.detail&&e.detail.reason&&e.detail.reason!=='network'){end=true;return}e.preventDefault();back()});
    el.addEventListener('laru-schedule:accepted',function(e){end=true;
      if(e.detail&&e.detail.preview)return;
      if(window.lhpAct)lhpAct('meet');
      if(typeof gtag==='function')gtag('event','form_submit',{event_category:'contact',event_label:'meeting'})});
    setTimeout(function(){if(!el.shadowRoot||!el.shadowRoot.childNodes.length)back()},${BACK_MS});
  });
})();
</script>
<script src="${MEETING_SCRIPT}" async onerror="window.lhpMeetBack&&lhpMeetBack()"></script>`;
const atEnd = (html: string, add: string): string => {
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end < 0 ? `${html}\n${add}` : `${html.slice(0, end)}${add}\n${html.slice(end)}`;
};

/** 公開した HTML の箱を、LARUbot の日程調整の部品に替える。lang：訳したページの言葉 */
export function withMeetings(html: string, lang?: string | null): string {
  if (!html.includes('data-lhp-meet=')) return html;
  const l = isWordLang(lang) ? lang : '';
  let any = false;
  const out = html.replace(chunk, (_all, id: string, url: string) => {
    const css = any ? '' : `<style>${CSS}</style>`;
    any = true;
    const href = PAGE_URL.test(url) ? `${url}${l ? `?lang=${l}` : ''}` : '';
    const open = href ? `<p class="lhp-meet-open"><a href="${href}" rel="noopener">${OPEN[l] ?? OPEN['']}</a></p>` : '';
    return `${css}<laru-schedule data-lhp link-id="${id}" heading="off"${l ? ` lang="${l}"` : ''}>${open}</laru-schedule>${open ? `<noscript>${open}</noscript>` : ''}`;
  });
  return any ? atEnd(out, RUN) : html;
}

/** 編集の画面のプレビュー：見本の時間を、部品の見た目で出す（押しても予約にならない）。部品を読み込めないときは、箱の見本が見える */
export function previewMeetings(html: string): string {
  if (!html.includes('data-lhp-meet=')) return html;
  return atEnd(html, `<style>${CSS}</style><script>
(function(){
  ${LOOK}
  var W=${jsonForScript(OPEN[''])};
  window.lhpMeetShow=function(){if(!window.customElements||!customElements.get('laru-schedule'))return;
    [].forEach.call(document.querySelectorAll('[data-lhp-meet]'),function(b){
      var a=document.createElement('a'),t=document.createElement('p'),el=document.createElement('laru-schedule');t.className='lhp-meet-open';a.textContent=W;t.appendChild(a);b.parentNode.insertBefore(t,b);
      el.setAttribute('data-lhp','');el.setAttribute('heading','off');el.setAttribute('preview','');look(el,a,b);t.remove();
      el.definition={title:b.getAttribute('data-name')||'打ち合わせ',description:'',minutes:Number(b.getAttribute('data-minutes'))||30,place:'meet'};
      b.innerHTML='';b.appendChild(el);
    });};
})();
</script>
<script src="${MEETING_SCRIPT}" async onload="lhpMeetShow()"></script>`);
}
