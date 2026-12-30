/*
  偽物の larubot：日程調整のリンクの一覧と、サイトに置く部品（2026-12-28）。手元の検証専用。
  形は larubot の「Web の返事 15」の 5 章：
    GET /api/hp/v1/companies/{cid}/schedules     リンクの一覧（1 本も無ければ items が空）
    GET /static/schedule.js                      <laru-schedule link-id>（<laru-form> と同じ名前・同じ動き）
    GET /meet/{会社}/{リンク}                     日程調整のページ（部品が動かないときの行き先）
    GET /api/v1/companies/{cid}/meetings?from=&to=  入っている打ち合わせ（利用者の札で。管理者は全員の分・ほかの方は自分の分。「Web の返事 22」の 8 章）
  試験の口（本物には無い）：POST /__test/schedules { reset }・{ meet: { cid, items: [{ id, title, start, end, guest, member, where, url, by_ai }] } }・{ cid, items, max, can_add }・{ down }（一覧だけ 503）・{ scriptDown }（部品のファイルだけ 503）・{ mode: 'ok'|'network'|'stopped'|'silent' }（部品の動き）
*/
export function sampleLinks(cid = 'mihon') {
  return [
    { id: 'lnk_Mihon30min', name: '30 分の打ち合わせ', minutes: 30, place: 'meet', member: { id: 12, name: '山田 太郎' }, active: true, url: `https://larubot.tokyo/meet/${cid}/30min` },
    { id: 'lnk_Mihon60min', name: 'じっくり相談', minutes: 60, place: 'visit', member: { id: 13, name: '見本 花子' }, active: true, url: `https://larubot.tokyo/meet/${cid}/60min` },
    { id: 'lnk_MihonTomete', name: '電話で 15 分', minutes: 15, place: 'phone', member: { id: 12, name: '山田 太郎' }, active: false, url: `https://larubot.tokyo/meet/${cid}/15min` },
  ];
}
/** 本物と同じ決まりの、小さな代わり：影の木・heading・lang・preview・definition・ready・failed・accepted。空いている時間は決め打ち */
const stub = (mode) => `(function(){
  if(customElements.get('laru-schedule'))return;var MODE=${JSON.stringify(mode)};
  var W={'':['日時をお選びください','この時間で予約する','予約を受け付けました'],en:['Choose a date and time','Book this time','Your booking is confirmed'],zh:['请选择日期和时间','预约这个时间','预约已受理'],ko:['날짜와 시간을 선택해 주세요','이 시간으로 예약하기','예약이 접수되었습니다']};
  customElements.define('laru-schedule',class extends HTMLElement{
    set definition(d){this._d=d;if(this.isConnected)this.draw()}
    connectedCallback(){if(this._d||!this.hasAttribute('preview'))this.draw()}
    draw(){var h=this,r=this.shadowRoot||this.attachShadow({mode:'open'}),d=this._d,w=W[this.getAttribute('lang')||'']||W[''];r.textContent='';
      var tell=function(n,x){return h.dispatchEvent(new CustomEvent('laru-schedule:'+n,{bubbles:true,composed:true,cancelable:n==='failed',detail:x}))};
      if(!d&&MODE==='silent')return;
      if(!d&&MODE!=='ok'){setTimeout(function(){if(!tell('failed',{link_id:h.getAttribute('link-id'),reason:MODE}))return;r.textContent='';var p=document.createElement('p');p.className='off';p.textContent=MODE==='stopped'?'いまは受付を止めています。':'読み込めませんでした。';r.appendChild(p)},50);return}
      var s=document.createElement('style');s.textContent=':host{display:block}.b{border:1px solid var(--laru-line,#e2e8f0);border-radius:var(--laru-radius,10px);padding:20px}button{font:inherit;padding:10px 14px;margin:0 8px 8px 0;border:1px solid #cbd5e1;border-radius:var(--laru-radius,8px);background:#fff;cursor:pointer}button.go{background:var(--laru-accent,#0f172a);color:var(--laru-on-accent,#fff);border:0}';
      var b=document.createElement('div');b.className='b';var t=document.createElement('p');t.className='t';t.textContent=(d?d.title+'（'+d.minutes+' 分）':w[0]);b.appendChild(t);var pick='';
      ['10:00','10:30','13:00'].forEach(function(x){var n=document.createElement('button');n.type='button';n.textContent=x;n.onclick=function(){pick=x};b.appendChild(n)});
      var g=document.createElement('p'),go=document.createElement('button');go.className='go';go.type='button';go.textContent=w[1];go.onclick=function(){if(d){tell('accepted',{preview:true});return}if(!pick)return;b.textContent=w[2];b.className='b done';tell('accepted',{link_id:h.getAttribute('link-id'),receipt_id:'rcp_1',start:'2027-01-06T'+pick+':00+09:00'})};g.appendChild(go);b.appendChild(g);
      r.appendChild(s);r.appendChild(b);tell('ready',{link_id:h.getAttribute('link-id')});
    }});
})();`;

export function createSchedules({ exists = () => true } = {}) {
  const seed = () => ({ by: new Map(), meets: new Map(), asked: 0, down: false, scriptDown: false, mode: 'ok', calls: [] });
  let db = seed();
  return {
    reset: () => { db = seed(); },
    has: (cid, id) => !!db.by.get(cid)?.items.some((x) => x.id === id),
    state: () => ({ asked: db.asked, calls: db.calls, down: db.down, mode: db.mode, cids: [...db.by.keys()] }),
    test(b) {
      if (b.reset) db = seed();
      for (const k of ['down', 'scriptDown', 'mode']) if (k in b) db[k] = b[k];
      if (b.meet) db.meets.set(b.meet.cid, b.meet.items);
      if (b.cid) db.by.set(b.cid, { items: b.items ?? sampleLinks(), max: b.max ?? 1, can_add: b.can_add === true });
      return { ok: true };
    },
    server(cid) {
      db.calls.push({ cid });
      if (db.down) return [503, { error: 'temporarily_unavailable', error_description: '偽物の文' }];
      if (!exists(cid)) return [404, { error: 'not_found', error_description: '偽物の文' }];
      return [200, db.by.get(cid) ?? { items: [], max: 1, can_add: true }];
    },
    /** 利用者の札で読む、入っている打ち合わせ（to の日も含む。日本の日付）。uid：その人の番号（管理者でなければ、自分の分だけ） */
    meetings(cid, q, perm, uid) {
      db.asked++;
      if (db.down) return [503, { error: 'temporarily_unavailable', error_description: '偽物の文' }];
      const from = q.get('from') ?? '', to = q.get('to') ?? '', day = (v) => new Date(Date.parse(v) + 9 * 3_600_000).toISOString().slice(0, 10);
      if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to) || from > to) return [400, { error: 'invalid_request', error_description: '期間の形' }];
      const items = (db.meets.get(cid) ?? []).filter((x) => day(x.start) >= from && day(x.start) <= to && (perm === 'admin' || x.member?.id === uid));
      return [200, { cid, from, to, items: items.map((x) => ({ over: Date.parse(x.end) < Date.now(), url: '', by_ai: false, ...x, open: { screen: 'bot.meeting', params: { id: x.id } } })) }];
    },
    /** 公開の部品とページ。当たらなければ null */
    public(pathname) {
      const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
      if (pathname === '/static/schedule.js') return db.scriptDown ? { status: 503, headers, text: '' } : { status: 200, headers: { ...headers, 'content-type': 'text/javascript; charset=utf-8' }, text: stub(db.mode) };
      if (/^\/meet\/[\w-]+\/[\w-]+$/.test(pathname)) return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, text: '<!doctype html><title>日程調整（偽物）</title><p>日時を選ぶページ（偽物）</p>' };
      return null;
    },
  };
}
