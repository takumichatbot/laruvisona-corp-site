/*
  偽物の larubot：LARUbot の Web フォームと、そこに届いた受付（2026-12-23）。手元の検証専用。

  ・画面の記述：bot.crm.forms（フォームの一覧）・bot.crm.form（1 つのフォーム。32 回目の例の画面に、受付の一覧を入れる）・
    bot.crm.form_receipt（受付 1 件）・bot.crm.deal（その受付でできた案件）
  ・一覧の口：GET /api/v1/companies/{cid}/chat/form_receipts（larubot の出荷 383・42 回目の 2 の形。list: true のときだけ出す。既定は 404＝口が無い larubot）
      items[]：id・at・form・name・preview・handled（true／false／null＝分からない）・unread（この人がまだ開いていない）・can_view（false なら name と preview は null）
      denied: true のときは 403（受付を見られない人）
  ・/__test/forms（POST）：{ on, list, empty, denied, add: { form, name, text, hidden（中身を見られない受付）, unknown（対応したかが分からない受付） }, reset }。
    on の既定は false（ほかの例の画面を、そのまま出す）
  ・どれも実在しない見本（名前・電話番号・本文）
*/
import fs from 'node:fs';
import { fixture } from './fixtures-dir.mjs';

const EXAMPLES = fixture('larubot-screens-examples-reply32-20261218.json');
const CID = 'cmp_test';

/** linked：お客さまのサイトにつないだフォーム（HP が付けた番号 ref から。fake-larubot-site-forms.mjs） */
export function createForms({ now = () => Date.now(), examplesPath = EXAMPLES, linked = () => null } = {}) {
  let formScreen = null;
  try { formScreen = JSON.stringify(JSON.parse(fs.readFileSync(examplesPath, 'utf8')).ship354[0].response.body.screen); } catch { formScreen = null; }
  const seed = () => ({
    flags: { on: false, list: false, empty: false, denied: false },
    seq: 3,
    calls: [],
    read: new Set(['F0002', 'F0001']),   // この人が開いた受付（bot.crm.form_receipt を開くと入る）
    forms: [{ id: '1', title: 'お問い合わせ' }, { id: '2', title: '見積もりのご依頼' }],
    receipts: [
      { id: 'F0003', form: '1', at: now() - 40 * 60_000, name: '見本 太郎', tel: '090-0000-0011', text: '外壁の塗り替えを考えています。現地を見てもらえますか。', handled: false },
      { id: 'F0002', form: '2', at: now() - 26 * 3600_000, name: '見本 花子', tel: '080-0000-0012', text: '見積もりをお願いします。30 坪の 2 階建てです。', handled: true },
      { id: 'F0001', form: '1', at: now() - 50 * 3600_000, name: '見本 次郎', tel: '070-0000-0013', text: '営業時間を教えてください。', handled: true },
    ],
  });
  let db = seed();
  const jst = (ms) => new Date(ms + 9 * 3600_000).toISOString();
  const short = (ms) => { const s = jst(ms); return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))} ${s.slice(11, 16)}`; };
  const today = (ms) => jst(ms).slice(0, 10) === jst(now()).slice(0, 10);
  const titleOf = (id) => db.forms.find((f) => f.id === id)?.title ?? 'フォーム';
  const forms = () => (db.flags.empty ? [] : db.forms);
  const rowsOf = (form) => db.receipts.filter((r) => r.form === form);

  const screens = {
    'bot.crm.forms': () => ({ screen: 'bot.crm.forms', title: 'Web フォーム', sample: false, sub: 'URL をホームページや SNS に貼ると、お問い合わせを受けられます。', actions: [],
      blocks: [{ type: 'list', id: 'forms', empty: 'フォームは、まだありません。', items: forms().map((f) => ({ id: f.id, title: f.title, sub: `受付 ${rowsOf(f.id).length} 件`, badge: { text: '公開中', tone: 'soft' }, open: { screen: 'bot.crm.form', params: { id: f.id } } })) }] }),
    'bot.crm.form': (q) => {
      const f = q.get('ref') ? linked(q.get('ref')) : forms().find((x) => x.id === q.get('id'));   // ref：larubot の「Web の返事 14」の 4 章
      if (!f || !formScreen) return null;
      const sc = JSON.parse(formScreen.replaceAll('{cid}', CID));
      sc.title = f.title;
      const list = sc.blocks.find((b) => b.type === 'list' && b.id === 'receipts');
      list.items = rowsOf(f.id).map((r) => ({ id: r.id, title: r.name, sub: `受付番号 ${r.id}`, meta: short(r.at), open: { screen: 'bot.crm.deal', params: { id: r.id } } }));
      return sc;
    },
    'bot.crm.form_receipt': (q) => {
      const r = db.receipts.find((x) => x.id === q.get('id'));
      if (!r || r.hidden) return null;
      db.read.add(r.id);   // 開いたら既読（読んだ、と別に送る口は無い）
      return { screen: 'bot.crm.form_receipt', title: 'フォームの受付', sample: false, sub: `受付番号 ${r.id}`,
        blocks: [{ type: 'kv', rows: [{ label: 'お名前', value: r.name }, { label: '電話番号', value: r.tel, kind: 'tel' }, { label: 'フォーム', value: titleOf(r.form) }, { label: '受けた日時', value: short(r.at) }] },
          { type: 'text', text: r.text }],
        actions: [{ label: r.handled ? '未対応に戻す' : '対応済みにする', style: 'primary', method: 'POST', path: `/api/v1/companies/${CID}/app/bot/crm/form_receipts/${r.id}/handled`, body: { handled: !r.handled } },
          { label: '案件を開く', style: 'secondary', open: { screen: 'bot.crm.deal', params: { id: r.id } } }] };
    },
    'bot.crm.deal': (q) => {
      const r = db.receipts.find((x) => x.id === q.get('id'));
      return r ? { screen: 'bot.crm.deal', title: `${titleOf(r.form)}（${r.name}）`, sample: false, blocks: [{ type: 'kv', rows: [{ label: 'お客様', value: r.name }, { label: '電話番号', value: r.tel, kind: 'tel' }] }, { type: 'text', text: r.text }], actions: [] } : null;
    },
  };

  return {
    setFlags(o) {
      if (o.reset) db = seed();
      for (const k of ['on', 'list', 'empty', 'denied']) if (typeof o[k] === 'boolean') db.flags[k] = o[k];
      if (o.add) { db.seq += 1; db.receipts.unshift({ id: `F${String(db.seq).padStart(4, '0')}`, form: o.add.form ?? '1', at: now(), name: o.add.name ?? '見本 三郎', tel: '090-0000-0099', text: o.add.text ?? '新しい問い合わせです。', handled: o.add.unknown ? null : false, hidden: o.add.hidden === true }); }
      return db.flags;
    },
    calls: () => db.calls,
    reset() { db = seed(); },
    handle(method, pathname, query, body, who) {
      if (!db.flags.on) return null;
      const m = /^\/api\/v1\/companies\/([^/]+)\/(.+)$/.exec(pathname);
      if (!m || decodeURIComponent(m[1]) !== CID || !who.permOf(CID)) return null;
      const rest = m[2];
      if (rest === 'chat/form_receipts' && method === 'GET') {
        db.calls.push(`${rest}?${query}`);
        if (!db.flags.list) return [404, { error: 'not_found' }];
        if (db.flags.denied) return [403, { error: 'forbidden', error_description: 'フォームの受付を見る権限がありません。' }];
        const all = db.flags.empty ? [] : db.receipts;
        // 未対応に数えるのは、handled が false のものだけ（分からない＝null は数えない）
        const rows = query.get('state') === 'open' ? all.filter((r) => r.handled === false) : all;
        const from = Number(query.get('before') ?? 0) || 0;
        const limit = Math.min(Number(query.get('limit') ?? 30) || 30, 2);   // 続きを確かめるため、1 回 2 件
        const items = rows.slice(from, from + limit);
        return [200, { cid: CID, sample: false, counts: { today: all.filter((r) => today(r.at)).length, open: all.filter((r) => r.handled === false).length },
          items: items.map((r) => ({ id: r.id, at: new Date(r.at).toISOString(), form: titleOf(r.form), name: r.hidden ? null : r.name, preview: r.hidden ? null : r.text,
            handled: r.handled, unread: !db.read.has(r.id), can_view: !r.hidden })), next: from + limit < rows.length ? String(from + limit) : null }];
      }
      const sm = /^app\/screens\/([a-z._]+)$/.exec(rest);
      if (sm && method === 'GET' && screens[sm[1]]) {
        db.calls.push(`${rest}?${query}`);
        const sc = screens[sm[1]](query);
        return sc ? [200, sc] : [404, { error: 'not_found', error_description: 'その画面はありません。' }];
      }
      const hm = /^app\/bot\/crm\/form_receipts\/([^/]+)\/handled$/.exec(rest);
      if (hm && method === 'POST') {
        const r = db.receipts.find((x) => x.id === hm[1]);
        if (!r) return [404, { error: 'not_found' }];
        r.handled = body.handled === true;
        return [200, { message: r.handled ? '対応済みにしました。' : '未対応に戻しました。', screen: screens['bot.crm.form_receipt'](new URLSearchParams({ id: r.id })) }];
      }
      return null;
    },
  };
}
