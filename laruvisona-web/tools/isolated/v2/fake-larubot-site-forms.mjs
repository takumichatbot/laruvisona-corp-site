/*
  偽物の larubot：お客さまのサイトの問い合わせの欄につなぐ Web フォーム（2026-12-27）。手元の検証専用。
  形は larubot の「Web の返事 13」と「14」：
    GET・PUT・DELETE /api/hp/v1/companies/{cid}/forms[/{ref}]           hp.forms.write（無ければ 201 で作る・あれば 200 で、送った項目だけ替える。届いた分の中身は返さない＝数と時刻だけ）
    GET /f/{id}/embed.json・POST /f/{id}/submit・GET /static/form.js     公開の部品（だれでも）
  受け付けると、HP の受け口（/api/laru/events）へ form の知らせを送る。

  ・項目を直した（版が進んだ）フォームに、版（fields_rev）を付けずに項目を送ると 409 fields_changed。訳だけを送るときも、版を付けると同じ
  ・訳（translations）：言葉ごとにまるごと入れ替え。null で消す。もとの日本語が変わった所の訳は出さず、missing に戻す
    訳を入れた言葉だけ、GET /f/{id}/embed.json?lang=en が訳した文を返す（値はもとの日本語のまま。見せる文は options_text）
  ・その選択のときだけ出す項目（show_when）：もとになる項目が、上にある「選ぶ」項目でなければ 400
  ・送ったあとに続けて選んでもらう打ち合わせ（after.schedule）：その会社の日程調整のリンクでなければ 400。null で外す（「Web の返事 21」）
  ・試験の口（本物には無い）：POST /__test/site-forms
      { reset }・{ down }（HP の口だけ 503）・{ embedDown }（部品の読み込みだけ 503）・{ scriptDown }（部品のファイルだけ 503）・{ noTranslations }（訳を断る）・
      { edit: { cid, ref, fields } }（お店の人が LARUbot の画面で項目を直した）・{ stop: { cid, ref } }・{ start: { cid, ref } }・{ forget: { cid, ref } }（向こうで消えた）・{ silent }（知らせを送らない）
    GET /__test/site-forms … いまのフォーム・受付・呼ばれた口・送った知らせの答え
  ・部品のファイル：環境変数 LARU_FORM_JS に本物の写しのパスを書くと、それを出す。無ければ、同じ決まりで動く小さな代わり
*/
import crypto from 'node:crypto';
import fs from 'node:fs';

const TYPES = ['text', 'textarea', 'email', 'tel', 'date', 'datetime', 'select', 'radio', 'checkbox', 'consent', 'file', 'notice'];
const TO = ['name', 'email', 'phone', 'company', 'department', 'position', 'postal_code', 'address', 'fax', 'website'];
const CREDIT = { text: 'フォーム by LARU', url: 'https://larubot.tokyo/features/web-form?from=form' };

const CHOICES = ['select', 'radio', 'checkbox'], LANGS = ['en', 'zh', 'ko'];
/** 訳の長さの上限（日本語の文と同じ） */
const TR_MAX = { title: 100, description: 2000, button: 30, message: 1000, label: 100, placeholder: 100, help: 300, option: 100 };

/** 本物（static/form.js）と同じ決まりの、小さな代わり：影の木・message・heading・preview・lang・laru-form:ready・failed・accepted */
const STUB_JS = `(function(){
  var BASE=new URL(document.currentScript.src).origin;
  var el=function(t,c,x){var n=document.createElement(t);if(c)n.className=c;if(x!=null)n.textContent=x;return n};
  if(customElements.get('laru-form'))return;
  customElements.define('laru-form',class extends HTMLElement{
    connectedCallback(){var host=this,root=this.shadowRoot||this.attachShadow({mode:'open'}),id=this.getAttribute('form-id'),lang=this.getAttribute('lang')||'';root.textContent='';
      var tell=function(n,d){return host.dispatchEvent(new CustomEvent('laru-form:'+n,{bubbles:true,composed:true,cancelable:n==='failed',detail:d}))};
      var wait=el('div','w','フォームを読み込んでいます…');root.appendChild(wait);
      fetch(BASE+'/f/'+id+'/embed.json'+(lang?'?lang='+lang:''),{credentials:'omit'}).then(function(r){return r.json().then(function(d){if(r.status===404){wait.textContent=d.message;if(!tell('failed',{form_id:id,reason:d.code}))wait.remove();return}if(!r.ok)throw 0;draw(d);tell('ready',{form_id:id})})}).catch(function(){if(!tell('failed',{form_id:id,reason:'network'})){wait.remove();return}wait.textContent='フォームを読み込めませんでした。';wait.appendChild(el('button','g','もう一度読み込む'))});
      function draw(d){var f=el('div','f'),form=el('form');form.noValidate=true;
        d.fields.forEach(function(x){var row=el('label','row',x.label),n=el(x.type==='textarea'?'textarea':x.type==='select'?'select':'input');n.name=x.key;if(x.type==='select')[''].concat(x.options||[]).forEach(function(o,i){var p=el('option','',(i&&(x.options_text||[])[i-1])||o||'選んでください');p.value=o;n.appendChild(p)});else if(x.type!=='textarea')n.type=x.type==='text'?'text':x.type==='datetime'?'datetime-local':x.type;if(x.placeholder)n.placeholder=x.placeholder;row.appendChild(n);form.appendChild(row)});
        var b=el('button','b',d.button||'送信する');b.type='submit';b.style.background=getComputedStyle(host).getPropertyValue('--laru-accent')||d.theme&&d.theme.accent||'';form.appendChild(b);
        form.addEventListener('submit',function(e){e.preventDefault();var fd=new FormData(form);fd.append('laru_page',location.origin+location.pathname);fd.append('laru_page_title',document.title);fd.append('laru_tag',host.getAttribute('tag')||'');
          fetch(BASE+'/f/'+id+'/submit',{method:'POST',body:fd,credentials:'omit'}).then(function(r){return r.json()}).then(function(r){if(!r.ok)return;form.replaceWith(el('div','done',r.message));host.dispatchEvent(new CustomEvent('laru-form:accepted',{bubbles:true,composed:true,detail:{form_id:id,receipt_id:r.receipt_id,accepted_at:r.accepted_at,preview:host.hasAttribute('preview')}}))})});
        f.appendChild(form);if(d.credit){var c=el('p','c'),a=el('a','',d.credit.text);a.href=d.credit.url;c.appendChild(a);f.appendChild(c)}wait.replaceWith(f)}
    }});
})();`;

export function createSiteForms({ now = Date.now, exists = () => true, notify = async () => null, hasLink = () => true } = {}) {
  const seed = () => ({ forms: new Map(), receipts: [], seq: 0, calls: [], events: [], down: false, embedDown: false, scriptDown: false, silent: false, noTranslations: false });
  let db = seed();
  const key = (cid, ref) => `${cid}|${ref}`;
  const byId = (id) => [...db.forms.values()].find((f) => f.id === id) ?? null;
  const fail = (status, error, more = {}) => [status, { error, error_description: `${error}（偽物の文）`, ...more }];
  /** 訳す所：道 → いまの日本語（選ぶものは「options.もとの文」） */
  const places = (f) => new Map([['title', f.def.title], ['description', f.def.description], ['button', f.def.button], ['message', f.def.after?.message],
    ...f.def.fields.flatMap((x) => [...['label', 'placeholder', 'help'].map((k) => [`fields.${x.key}.${k}`, x[k]]), ...(x.options ?? []).map((o) => [`fields.${x.key}.options.${o}`, o])])].filter(([, v]) => v));
  /** いま出せる訳（もとの日本語が、訳したときのままの所だけ） */
  const said = (f, lang) => { const t = f.tr?.[lang] ?? {}, now = places(f); return Object.fromEntries(Object.entries(t).filter(([k, v]) => now.get(k) === v.from).map(([k, v]) => [k, v.to])); };
  const trOf = (f) => Object.fromEntries(Object.keys(f.tr ?? {}).map((l) => { const ok = said(f, l); return [l, { ...ok, missing: [...places(f).keys()].filter((k) => !(k in ok)) }]; }));
  const shape = (f) => ({ id: f.id, ref: f.ref, active: f.active, title: f.def.title, button: f.def.button, after: f.def.after, notify: f.def.notify, translations: trOf(f), fields: f.def.fields, fields_rev: String(f.rev), embed: { tag: `<laru-form form-id="${f.id}"></laru-form>`, script: '<script src="https://larubot.tokyo/static/form.js" async></script>' },
    url: `https://larubot.tokyo/f/${f.id}`, edit_url: `https://larubot.tokyo/crm/webforms/open/${f.id}`, inbox_url: 'https://larubot.tokyo/crm/webforms/inbox', credit: { on: f.def.hide_credit !== true, can_hide: true },
    receipts: { total: db.receipts.filter((r) => r.form === f.id).length, last_at: db.receipts.findLast((r) => r.form === f.id)?.at ?? null } });
  /** 送った項目の形（larubot の決まり。違えば、どこが違うかを fields で返す） */
  function problems(b) {
    const bad = {};
    for (const [k, max] of [['title', 100], ['description', 2000], ['button', 30]]) if (b[k] !== undefined && (typeof b[k] !== 'string' || [...b[k]].length > max)) bad[k] = '長すぎます';
    if (b.fields !== undefined) {
      if (!Array.isArray(b.fields) || !b.fields.length || b.fields.length > 30) bad.fields = '1〜30 個';
      else b.fields.forEach((f, i) => {
        if (!f || typeof f.key !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(f.key)) bad[`fields.${i}.key`] = '名前の形';
        if (!TYPES.includes(f?.type)) bad[`fields.${i}.type`] = '知らない種類';
        if (typeof f?.label !== 'string' || !f.label) bad[`fields.${i}.label`] = '見出しがありません';
        if (['select', 'radio', 'checkbox'].includes(f?.type) && (!Array.isArray(f.options) || !f.options.length || f.options.length > 30)) bad[`fields.${i}.options`] = '選ぶもの';
        if (f?.to !== undefined && !TO.includes(f.to)) bad[`fields.${i}.to`] = '入れる先';
        if (f?.when && (!b.fields.some((x) => x.key === f.when.key) || !Array.isArray(f.when.values))) bad[`fields.${i}.when`] = '必須になる条件';
        const from = f?.show_when ? b.fields.slice(0, i).find((x) => x?.key === f.show_when.key) : null;
        if (f?.show_when && (!from || !CHOICES.includes(from.type) || !Array.isArray(f.show_when.values) || !f.show_when.values.length || f.show_when.values.some((v) => !(from.options ?? []).includes(v)))) bad[`fields.${i}.show_when`] = 'もとになる項目は、上に置いてください';
      });
      if (!bad.fields && new Set(b.fields.map((f) => f?.key)).size !== b.fields.length) bad.fields = '名前が重なっています';
    }
    if (b.notify !== undefined && (!Array.isArray(b.notify?.emails) || b.notify.emails.length > 5)) bad['notify.emails'] = '5 つまで';
    if (b.after !== undefined && !(b.after?.type === 'message' ? typeof b.after.message === 'string' : b.after?.type === 'redirect' && /^https:/.test(b.after.url ?? ''))) bad.after = '送ったあと';
    if (b.theme?.accent !== undefined && !/^#[0-9a-f]{6}$/i.test(b.theme.accent)) bad['theme.accent'] = '色';
    if (b.hide_credit !== undefined && typeof b.hide_credit !== 'boolean') bad.hide_credit = 'true か false';
    if (b.site !== undefined && (typeof b.site?.name !== 'string' || !/^https?:/.test(b.site?.url ?? ''))) bad.site = 'サイト';
    if (b.translations !== undefined) for (const [l, t] of Object.entries(b.translations ?? {})) {
      if (!LANGS.includes(l)) bad[`translations.${l}`] = '知らない言葉';
      if (t === null || bad[`translations.${l}`]) continue;
      const long = (v, max) => v !== undefined && (typeof v !== 'string' || [...v].length > max);
      for (const k of ['title', 'description', 'button', 'message']) if (long(t[k], TR_MAX[k])) bad[`translations.${l}.${k}`] = '長すぎます';
      for (const [key, x] of Object.entries(t.fields ?? {})) { for (const k of ['label', 'placeholder', 'help']) if (long(x[k], TR_MAX[k])) bad[`translations.${l}.fields.${key}.${k}`] = '長すぎます'; for (const v of Object.values(x.options ?? {})) if (long(v, TR_MAX.option)) bad[`translations.${l}.fields.${key}.options`] = '長すぎます'; }
    }
    return Object.keys(bad).length ? bad : null;
  }
  /** 訳をしまう（もとの日本語と組にする） */
  function keep(f, translations) {
    const now = places(f);
    for (const [l, t] of Object.entries(translations ?? {})) {
      if (t === null) { delete f.tr?.[l]; continue; }
      const flat = [...['title', 'description', 'button', 'message'].map((k) => [k, t[k]]), ...Object.entries(t.fields ?? {}).flatMap(([key, x]) => [...['label', 'placeholder', 'help'].map((k) => [`fields.${key}.${k}`, x[k]]), ...Object.entries(x.options ?? {}).map(([o, v]) => [`fields.${key}.options.${o}`, v])])];
      f.tr = { ...f.tr, [l]: Object.fromEntries(flat.filter(([k, v]) => v && now.has(k)).map(([k, v]) => [k, { from: now.get(k), to: v }])) };
    }
  }
  function server(method, cid, ref, body) {
    db.calls.push({ method, cid, ref, body: method === 'PUT' ? body : undefined });
    if (db.down) return fail(503, 'temporarily_unavailable');
    if (!exists(cid)) return fail(404, 'not_found');
    if (!ref) return method === 'GET' ? [200, { cid, forms: [...db.forms.values()].filter((f) => f.cid === cid).map(shape) }] : fail(405, 'method_not_allowed');
    if (!/^[A-Za-z0-9._:-]{1,80}$/.test(ref)) return fail(400, 'invalid_request', { fields: { ref: '名前の形' } });
    const f = db.forms.get(key(cid, ref)) ?? null;
    if (method === 'GET') return f ? [200, { cid, created: false, form: shape(f) }] : fail(404, 'not_found');
    if (method === 'DELETE') { if (!f) return fail(404, 'not_found'); db.forms.delete(key(cid, ref)); return [200, { cid, deleted: true }]; }
    if (method !== 'PUT') return fail(405, 'method_not_allowed');
    const bad = problems(body);
    if (bad) return fail(400, 'invalid_request', { fields: bad });
    if (body.after?.schedule && !hasLink(cid, body.after.schedule)) return fail(400, 'invalid_request', { fields: { 'after.schedule': '見つかりません' } });
    const { fields_rev: rev, active, template: _t, translations, ...def } = body;
    if (translations && db.noTranslations) return fail(400, 'invalid_request', { fields: { translations: '受け取れません' } });
    if (f && (def.fields ? f.rev > 1 : rev !== undefined) && String(rev ?? '') !== String(f.rev)) return fail(409, 'fields_changed', { fields_now: f.def.fields, fields_rev: String(f.rev) });
    const next = f ?? { id: crypto.randomUUID(), cid, ref, active: true, rev: 1, def: { title: 'お問い合わせ', description: '', button: '送信する', fields: [{ key: 'name', type: 'text', label: '氏名', required: true, to: 'name' }, { key: 'email', type: 'email', label: 'メールアドレス', required: true, to: 'email' }, { key: 'message', type: 'textarea', label: '内容', required: true }], after: { type: 'message', message: '受け付けました。' }, theme: { accent: '#4f46e5' } } };
    if (f && def.fields) next.rev += 1;
    Object.assign(next.def, def);
    if (typeof active === 'boolean') next.active = active;
    keep(next, translations);
    db.forms.set(key(cid, ref), next);
    return [f ? 200 : 201, { cid, created: !f, form: shape(next) }];
  }

  /** 部品が送る形（multipart）。名前だけの添付ファイルは files に */
  async function submit(f, rawBody, type) {
    const fd = await new Response(rawBody, { headers: { 'content-type': type } }).formData();
    if (fd.get('url_website_hp')) return [200, { ok: true, message: '受け付けました。', receipt_id: null, accepted_at: null }];
    // 選んだときだけ出す項目：出ていないものは、必須にしない・受け取らない
    const out = (x) => { const w = x.show_when, from = w && f.def.fields.find((y) => y.key === w.key); return !w || (!!from && out(from) && fd.getAll(w.key).some((v) => w.values.includes(String(v)))); };
    const missing = f.def.fields.filter((x) => x.required && out(x) && !String(fd.get(x.key) ?? '').trim());
    if (missing.length) return [422, { code: 'invalid', message: '入力していない項目があります。', errors: missing.map((x) => ({ key: x.key, message: '入力してください。' })) }];
    const files = [], fields = [];
    for (const x of f.def.fields.filter(out)) {
      const v = fd.getAll(x.key);
      if (x.type === 'file') { for (const file of v) if (typeof file === 'object' && file.name) files.push({ key: x.key, label: x.label, name: file.name, size: file.size }); continue; }
      const value = v.map(String).filter((s) => s.trim());
      if (x.type === 'datetime' && value.length) { const d = new Date(`${value[0]}:00Z`); value[0] = `${value[0].slice(0, 10)}（${'日月火水木金土'[d.getUTCDay()]}）${value[0].slice(11, 16)}`; }
      if (value.length) fields.push({ key: x.key, label: x.label, type: x.type, to: x.to ?? null, value: x.type === 'checkbox' ? value : value[0] });
    }
    const r = { id: `R${String(++db.seq).padStart(5, '0')}`, form: f.id, at: new Date(now()).toISOString(), fields, files, page: { url: String(fd.get('laru_page') ?? ''), title: String(fd.get('laru_page_title') ?? '') }, tag: String(fd.get('laru_tag') ?? '') || null, handled: false };
    db.receipts.push(r);
    if (!db.silent) void notify({ cid: f.cid, id: r.id }).then((status) => db.events.push({ id: r.id, status }), (e) => db.events.push({ id: r.id, status: String(e?.message ?? e) }));
    const lang = String(fd.get('laru_lang') ?? '');
    return [200, { ok: true, message: (LANGS.includes(lang) ? said(f, lang).message : null) ?? f.def.after?.message ?? '受け付けました。', redirect: f.def.after?.type === 'redirect' ? f.def.after.url : undefined, receipt_id: r.id, accepted_at: r.at }];
  }

  const CORS = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
  const open = (status, body) => ({ status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' }, text: JSON.stringify(body) });
  return {
    reset() { db = seed(); },
    server,
    test(o) {
      if (o.reset) db = seed();
      for (const k of ['down', 'embedDown', 'scriptDown', 'silent', 'noTranslations']) if (typeof o[k] === 'boolean') db[k] = o[k];
      const at = (x) => db.forms.get(key(x.cid, x.ref));
      if (o.edit) { const f = at(o.edit); if (!f) return null; f.def.fields = o.edit.fields; f.rev += 1; }
      if (o.stop) { const f = at(o.stop); if (!f) return null; f.active = false; }
      if (o.start) { const f = at(o.start); if (!f) return null; f.active = true; }
      if (o.forget) db.forms.delete(key(o.forget.cid, o.forget.ref));
      return { ok: true };
    },
    state: () => ({ forms: [...db.forms.values()], receipts: db.receipts, calls: db.calls, events: db.events }),
    async public(req, url, rawBody) {
      if (req.method === 'GET' && url.pathname === '/static/form.js') {
        if (db.scriptDown) return { status: 503, headers: CORS, text: '' };
        const real = process.env.LARU_FORM_JS;
        return { status: 200, headers: { ...CORS, 'content-type': 'text/javascript; charset=utf-8' }, text: real && fs.existsSync(real) ? fs.readFileSync(real, 'utf8') : STUB_JS };
      }
      const m = /^\/f\/([^/]+)(?:\/(embed\.json|submit))?$/.exec(url.pathname);
      if (!m) return null;
      const f = byId(m[1]);
      if (m[2] === 'embed.json' && db.embedDown) return open(503, { error: 'unavailable' });
      if (!f || !f.active) return open(404, { code: 'stopped', message: 'このフォームは、いま受け付けていません。' });
      const lang = LANGS.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : '', t = lang ? said(f, lang) : {};
      const field = ({ to: _to, ...x }) => ({ ...x, ...Object.fromEntries(['label', 'placeholder', 'help'].filter((k) => t[`fields.${x.key}.${k}`]).map((k) => [k, t[`fields.${x.key}.${k}`]])), ...(lang && x.options ? { options_text: x.options.map((o) => t[`fields.${x.key}.options.${o}`] ?? o) } : {}) });
      if (m[2] === 'embed.json') return open(200, { id: f.id, title: t.title ?? f.def.title, description: t.description ?? f.def.description, button: t.button ?? f.def.button, theme: f.def.theme ?? {}, credit: f.def.hide_credit === true ? null : CREDIT, fields: f.def.fields.map(field) });
      if (m[2] === 'submit' && req.method === 'POST') { const [status, body] = await submit(f, rawBody, req.headers['content-type'] ?? ''); return open(status, body); }
      return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, text: `<!doctype html><title>${f.def.title}</title><p>${f.def.title}（偽物の larubot のフォーム）</p>` };
    },
  };
}
