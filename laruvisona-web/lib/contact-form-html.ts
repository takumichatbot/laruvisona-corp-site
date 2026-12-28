/*
  公開ページの問い合わせの欄（項目を自分で決めたとき）。2026-12-27
  項目を決めていない節は、いままでの欄（lib/html-export.ts の contact）のまま出す。
  ・お名前・メール・電話・いちばん上の長い文は、いままでと同じ所へ届く。ほかの項目は、見出しと中身の組で送る（/api/contact の items）
  ・直す所は、その項目の下に出す。送れなかったときは、送れなかったと出す（送れたことにしない）
  ・押したあとに出る言葉は、lib/site-words.ts に訳がある
*/
import { escapeHtml, jsonForScript, safeUrl } from './safe-markup';
import { CHOICE_TYPES, type ContactItem } from './contact-items';

const CSS = `<style>
.lhp-form-item[hidden],.lhp-form-err[hidden]{display:none}
.lhp-form fieldset.lhp-form-item{border:0;padding:0;margin:0;min-width:0}
.lhp-form-item legend{padding:0}
.lhp-form-opts{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(min(100%,190px),1fr));margin-bottom:18px}
.lhp-form .lhp-form-opt{display:flex;align-items:center;gap:10px;min-height:50px;padding:10px 14px;border:1px solid var(--lhp-d-line,#d1d5db);border-radius:var(--lhp-d-r,var(--lhp-r));background:#fff;color:#111;font-weight:400;cursor:pointer}
.lhp-form .lhp-form-opt input{width:20px;height:20px;min-height:0;margin:0;padding:0;flex:none;accent-color:var(--lhp-d-accent,#2563eb)}
.lhp-form .lhp-form-help{margin:-6px 0 12px;font-size:.8rem;line-height:1.7;color:var(--lhp-mute,#5b6472)}
.lhp-form .lhp-form-help a{color:inherit;text-decoration:underline;text-underline-offset:3px}
.lhp-form .lhp-form-err{margin:-6px 0 12px;font-size:.82rem;font-weight:700;color:var(--lhp-warn,#b91c1c)}
.lhp-form .lhp-form-memo{margin:0 0 14px;white-space:pre-line;font-size:.9rem;line-height:1.8}
.lhp-form [aria-invalid="true"]{border-color:#dc2626}
.lhp-form .lhp-form-note.lhp-form-error{color:var(--lhp-warn,#b91c1c);font-weight:700}
</style>`;

const INPUT: Record<string, string> = { name: 'text', email: 'email', tel: 'tel', text: 'text', date: 'date', datetime: 'datetime-local' };
const AUTO: Record<string, string> = { name: ' autocomplete="name"', email: ' autocomplete="email" inputmode="email"', tel: ' autocomplete="tel"' };

function control(x: ContactItem, uid: string): string {
  const id = `lhp-ctf-${uid}${escapeHtml(x.key)}`, e = escapeHtml, req = x.required ? ' required aria-required="true"' : '', hint = `${x.placeholder ? ` placeholder="${e(x.placeholder)}"` : ''} aria-describedby="${id}-e"`;
  const mark = x.required ? '<span class="lhp-req">必須</span>' : '<span class="lhp-opt">任意</span>';
  const attrs = `class="lhp-form-item" data-lhp-f data-t="${x.type}" data-k="${e(x.key)}" data-l="${e(x.label)}"${x.required ? ' data-r' : ''}${x.when ? ` data-wk="${e(x.when.key)}" data-wv="${e(x.when.value)}" hidden` : ''}`;
  const link = x.type === 'consent' && x.url ? `<p class="lhp-form-help"><a href="${e(safeUrl(x.url, '#'))}" target="_blank" rel="noopener noreferrer">内容を読む</a></p>` : '';
  const after = `${link}${x.help ? `<p class="lhp-form-help">${e(x.help)}</p>` : ''}<p class="lhp-form-err" id="${id}-e" role="alert" hidden></p>`;
  if (x.type === 'notice') return `<p class="lhp-form-memo">${e(x.label)}</p>`;
  if (x.type === 'radio' || x.type === 'checkbox' || x.type === 'consent') {
    const kind = x.type === 'radio' ? 'radio' : 'checkbox', values = x.type === 'consent' ? ['同意する'] : x.choices;
    return `<fieldset ${attrs}><legend class="lhp-form-label">${e(x.label)}${mark}</legend><div class="lhp-form-opts">${values.map((v) => `<label class="lhp-form-opt"><input type="${kind}" aria-describedby="${id}-e" name="${uid}${e(x.key)}" value="${e(v)}" /><span>${e(v)}</span></label>`).join('')}</div>${after}</fieldset>`;
  }
  const label = `<label class="lhp-form-label" for="${id}">${e(x.label)}${mark}</label>`;
  const field = x.type === 'textarea' ? `<textarea id="${id}" rows="5"${hint}${req}></textarea>`
    : CHOICE_TYPES.includes(x.type) ? `<select id="${id}"${hint}${req}><option value="">選んでください</option>${x.choices.map((v) => `<option value="${e(v)}">${e(v)}</option>`).join('')}</select>`
      : `<input id="${id}" type="${INPUT[x.type] ?? 'text'}"${hint}${AUTO[x.type] ?? ''}${req} />`;
  return `<div ${attrs}>${label}${field}${after}</div>`;
}

/** 送ったあとに出す文（出してよい形の HTML を、スクリプトの中に置ける形に）。改行は、そのまま改行で出す */
export const thanksJs = (thanks: string): string => jsonForScript(`<div class="lhp-form-success">${escapeHtml(thanks.trim() || THANKS).replace(/\r?\n/g, '<br>')}</div>`);
export const THANKS = '送信が完了しました。2営業日以内にご連絡いたします。';
/** 欄と、その仕掛けを結ぶ：すぐ前の節の中の欄（同じページに、問い合わせの欄が 2 つあっても、自分の欄だけを動かす） */
export const OWN_FORM_JS = `var me=document.currentScript,box=me&&me.previousElementSibling,f=(box&&box.querySelector('#lhp-form-contact'))||document.getElementById('lhp-form-contact');`;

/** 欄（form）と、その仕掛け。uid：節の番号（同じページのほかの欄と、名前が重ならないように）・mark：<form> に付ける印・thanks と redirect：送ったあと */
export function contactFormHtml(o: { items: ContactItem[]; uid: string; button: string; buttonStyle: string; mark: string; thanks: string; redirect: string }): string {
  const rows: string[] = [], list = o.items, uid = o.uid.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), id = uid ? `${uid}-` : '';
  for (let i = 0; i < list.length; i++) {
    const a = list[i], b = list[i + 1];
    // お名前とメールが続いているときは、広い画面で横に並べる（いままでの欄と同じ）
    if (b && !a.when && !b.when && [a.type, b.type].sort().join() === 'email,name') { rows.push(`<div class="lhp-form-row">${control(a, id)}${control(b, id)}</div>`); i++; } else rows.push(control(a, id));
  }
  const mail = list.some((x) => x.type === 'email');
  return `${CSS}
  <form class="lhp-form" id="lhp-form-contact"${o.mark} novalidate>
    ${list.some((x) => x.required) || mail ? `<p class="lhp-form-hint">${list.some((x) => x.required) ? '「必須」の欄はご入力をお願いします。' : ''}${mail ? 'ご返信は、いただいたメールアドレスへお送りします。' : ''}</p>` : ''}
    ${rows.join('\n    ')}
    <input type="text" name="_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" aria-hidden="true" />
    <button type="submit" id="lhp-btn-contact" style="${o.buttonStyle}">${o.button}</button>
    <p class="lhp-form-note" role="status"></p>
  </form>
</section>
<script>
(function(){
  ${OWN_FORM_JS}if(!f)return;
  var btn=f.querySelector('button[type="submit"]'),note=f.querySelector('.lhp-form-note'),word=btn.textContent;
  var tell=function(m){note.textContent=m||'';note.classList.toggle('lhp-form-error',!!m)};
  var all=[].slice.call(f.querySelectorAll('[data-lhp-f]')),kind=function(b){return b.getAttribute('data-t')};
  var val=function(b){
    if(/radio|checkbox|consent/.test(kind(b)))return [].map.call(b.querySelectorAll('input:checked'),function(i){return i.value}).join('、');
    var e=b.querySelector('input,select,textarea');return e?e.value.trim().replace(kind(b)==='datetime'?'T':'\\u0000',' '):'';
  };
  /* その選択のときだけ出す項目（data-wv：選ぶもの。いくつかのどれかなら、1 行に 1 つ） */
  var picked=function(b){return /radio|checkbox/.test(kind(b))?[].map.call(b.querySelectorAll('input:checked'),function(i){return i.value}):[val(b)]};
  var show=function(){all.forEach(function(b){var k=b.getAttribute('data-wk');if(!k)return;var s=all.filter(function(x){return x.getAttribute('data-k')===k})[0],w=b.getAttribute('data-wv').split('\\n');
    b.hidden=!s||s.hidden||!picked(s).some(function(v){return w.indexOf(v)>=0})})};
  var say=function(b,m){var p=b.querySelector('.lhp-form-err');p.textContent=m;p.hidden=!m;[].forEach.call(b.querySelectorAll('input,select,textarea'),function(i){if(m)i.setAttribute('aria-invalid','true');else i.removeAttribute('aria-invalid')})};
  var why=function(b){var v=val(b);
    if(!v)return !b.hasAttribute('data-r')?'':kind(b)==='consent'?'確かめて、印を付けてください。':/select|radio|checkbox/.test(kind(b))?'選んでください。':'入力してください。';
    return kind(b)==='email'&&!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(v)?'メールアドレスの形を確かめてください。':''};
  var again=function(e){var b=e.target.closest('[data-lhp-f]');if(b&&!b.querySelector('.lhp-form-err').hidden)say(b,why(b))};
  f.addEventListener('change',function(e){show();again(e)});f.addEventListener('input',again);show();
  /* 料金表のボタンで選んだものを、同じ名前の選択肢に入れておく（欄がほかのページにあっても。選んだものは lib/html-export.ts の MENU_PICK_JS が覚える） */
  var take=function(n){if(n&&all.some(function(b){return [].some.call(b.querySelectorAll('option,input[type=radio],input[type=checkbox]'),function(o){if(o.value!==n)return false;if(o.tagName==='OPTION')o.selected=true;else o.checked=true;return true})}))show()};
  try{take(sessionStorage.getItem('lhp-pick'));sessionStorage.removeItem('lhp-pick')}catch(e){}
  document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('[data-lhp-menu]'):null;if(t)take(t.getAttribute('data-lhp-menu'))});
  f.addEventListener('submit',async function(e){
    e.preventDefault();
    var hp=f.querySelector('[name="_hp"]');if(hp&&hp.value)return;
    var bad=all.filter(function(b){var m=b.hidden?'':why(b);say(b,m);return !!m});
    if(bad.length){tell('入力していない所か、直す所があります。');var i=bad[0].querySelector('input,select,textarea');if(i)i.focus();return}
    var out={name:'',email:'',phone:'',message:''},items=[],to={name:'name',email:'email',tel:'phone',textarea:'message'},used={};
    all.forEach(function(b){if(b.hidden)return;var v=val(b),k=to[kind(b)];if(k&&!used[k]){used[k]=1;out[k]=v}else if(v)items.push({label:b.getAttribute('data-l'),value:v})});
    if(!out.name&&!out.email&&!out.phone&&!out.message&&!items.length){tell('入力してください。');return}
    btn.textContent='送信中...';btn.disabled=true;tell('');
    var fail=function(m){btn.textContent=word;btn.disabled=false;tell(m||'送信に失敗しました。再度お試しください。')};
    try{
      var r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:window.__LHPSID||'',abVariant:(function(){try{return sessionStorage.getItem('laru_ab_'+(window.__LHPSID||'x'))}catch(e){return null}})(),name:out.name,email:out.email,phone:out.phone,message:out.message,items:items})});
      var d=await r.json();
      if(d.ok){f.innerHTML=${thanksJs(o.thanks)};${o.redirect ? `setTimeout(function(){window.location.href=${jsonForScript(o.redirect)};},1500);` : ''}}
      else fail(r.status===429?d.error:'');
    }catch(err){fail('')}
  });
})();
</script>`;
}
