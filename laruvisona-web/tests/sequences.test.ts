// 自動で送るメール：予約表の予約で始まる・来店の次の日に始まる・取り消しと「止める」で止まる・次の予約が入ったら止まる。2026-12-28
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memDb, type MemRow } from './_mem-db.ts';
import { checkClaims, enroll, enrollContact, enrollVisits, followBooking, sequenceMail, stopFor, stopUrl, verifyStop, type Claim } from '../lib/sequences.ts';
import { toStored, type SequenceTrigger } from '../lib/sequence-contract.ts';

process.env.NEWSLETTER_UNSUBSCRIBE_SECRET = 'n'.repeat(48);
const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', A = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${n}`;
const at = (jst: string) => new Date(`${jst}+09:00`).toISOString();
const seq = (id: string, trigger: SequenceTrigger, o: MemRow = {}): MemRow => ({ id, site_id: S1, ...toStored(trigger, [{ delay: 0, subject: '1', body: 'b' }, { delay: 1080, subject: '2', body: 'b' }]), active: true, deleted_at: null, created_at: `2026-12-0${id.slice(-1)}`, ...o });
const appt = (n: number, o: MemRow = {}): MemRow => ({ id: A(n), site_id: S1, status: 'confirmed', service_id: 'cut', service_name: 'カット', staff_name: '志野', name: `客${n}`, email: `c${n}@example.com`, phone: '090', starts_at: at('2026-12-27T10:00:00'), ends_at: at('2026-12-27T11:00:00'), ...o });
const base = (o: Record<string, MemRow[]> = {}) => memDb({ hp_sequences: [], hp_sequence_enrollments: [], hp_sequence_deliveries: [], contacts: [], hp_appointments: [], newsletter_subscribers: [], sites: [{ id: S1, name: '結い庵', slug: 'yuian', custom_domain: null, settings_json: { businessInfo: { phone: '042-555-1234', address: '国立市東1-1-1' } } }], ...o });
const who = (db: ReturnType<typeof memDb>) => db.tables.hp_sequence_enrollments.map((x) => [x.sequence_id, x.contact_id]);

test('予約表に予約が入ったら始まる。お客さまの行は、予約と同じ番号で 1 つだけ・既読・完了。動いていないものがあるだけのときは、何も作らない', async () => {
  const a = appt(1) as never;
  const off = base({ hp_sequences: [seq('s1', 'booking', { active: false }), seq('s2', 'visit'), seq('s3', 'contact_form')] });
  await followBooking(off, S1, 'created', a); assert.deepEqual([off.tables.contacts.length, who(off)], [0, []], '「来店の次の日」は、予約が入ったときには始めない');
  const db = base({ hp_sequences: [seq('s1', 'visit'), seq('s2', 'booking'), seq('s3', 'booking')] });
  await followBooking(db, S1, 'created', a); await followBooking(db, S1, 'created', a);
  assert.deepEqual(who(db), [['s2', A(1)]], '先に作った方だけ・2 回呼ばれても 1 回');
  assert.deepEqual(db.tables.contacts.map((c) => [c.id, c.type, c.read, c.crm_status, c.message, (c.extra_fields as MemRow).appointment_id]), [[A(1), 'booking', true, 'done', '12月27日(日) 10:00・カット（志野）', A(1)]]);
  await followBooking(db, S1, 'entered', appt(2, { email: '' }) as never); assert.equal(who(db).length, 1, 'メールアドレスの無い、電話の予約');
  db.tables.hp_sequence_enrollments[0].state = 'queued'; await followBooking(db, S1, 'cancel', a); assert.equal(db.tables.hp_sequence_enrollments[0].state, 'cancelled', '取り消したら止まる');
});

test('問い合わせで始めるのは、そのきっかけのものだけ。「来店の次の日」を、日時の希望で始めない', async () => {
  const db = base({ hp_sequences: [seq('s1', 'visit'), seq('s2', 'contact_form')] });
  await enrollContact(db, S1, 'c1', 'booking'); assert.deepEqual(who(db), []);
  await enrollContact(db, S1, 'c1', 'contact_form'); assert.deepEqual(who(db), [['s2', 'c1']]);
  assert.equal(await enroll(db, S1, 'c1', 's2'), 'already'); assert.equal(await enroll(memDb({}, { fail: () => true }), S1, 'c1', 's2'), 'error');
});

test('来店の次の日：朝 10 時から。きのう終わった予約だけ・取り消し・受け付けない時間・メールの無い方には送らない。お礼は 30 日に 1 回まで（次のご案内は、新しい来店から数える）', async () => {
  const db = base({
    hp_sequences: [seq('s1', 'visit'), seq('s2', 'visit'), seq('s3', 'booking'), seq('s4', 'visit', { site_id: S2, active: false })],
    hp_appointments: [
      appt(1), appt(2, { ends_at: at('2026-12-27T00:00:00') }), appt(3, { ends_at: at('2026-12-28T00:00:00') }), appt(4, { ends_at: at('2026-12-26T23:59:00') }), appt(5, { status: 'canceled' }), appt(6, { service_id: 'laru-block' }), appt(7, { email: '' }),
      appt(8, { email: 'C1@example.com', ends_at: at('2026-12-27T15:00:00') }), appt(9), { ...appt(1), id: 'other', site_id: S2 },
    ],
    hp_sequence_deliveries: [{ step_index: 0, sent_at: '2026-12-10T00:00:00Z', hp_sequence_enrollments: { site_id: S1, sequence_id: 's1', contacts: { email: 'c9@example.com' } } }, { step_index: 0, sent_at: '2026-11-01T00:00:00Z', hp_sequence_enrollments: { site_id: S1, sequence_id: 's1', contacts: { email: 'c2@example.com' } } }],
  });
  assert.equal(await enrollVisits(db, new Date(at('2026-12-28T09:59:00'))), 0, '10 時より前'); assert.equal(db.tables.contacts.length, 0);
  assert.equal(await enrollVisits(db, new Date(at('2026-12-28T10:00:00'))), 2);
  const plan = db.tables.hp_sequence_enrollments.map((x) => [x.contact_id, x.step_index ?? 0, x.next_send_at]), day45 = new Date(Date.parse(at('2026-12-28T10:00:00')) + 45 * 86_400_000).toISOString(), ten = at('2026-12-28T10:00:00');
  assert.deepEqual(plan, [[A(2), 0, ten], [A(1), 0, ten], [A(9), 1, day45], [A(8), 1, day45]], 'お礼は 1 人 1 回（同じ日に 2 回来た方・30 日以内に送った方は、45 日後のご案内だけ）');
  assert.ok(db.tables.hp_sequence_enrollments.every((x) => x.sequence_id === 's1' && x.site_id === S1));
  assert.equal(await enrollVisits(db, new Date(at('2026-12-28T10:15:00'))), 0, '15 分ごとに呼ばれても、増えない'); assert.equal(db.tables.hp_sequence_enrollments.length, 4);
  const short = base({ hp_sequences: [seq('s1', 'visit', { steps: toStored('visit', [{ delay: 0, subject: '1', body: 'b' }]).steps })], hp_appointments: [appt(9)], hp_sequence_deliveries: [{ step_index: 0, sent_at: '2026-12-10T00:00:00Z', hp_sequence_enrollments: { site_id: S1, sequence_id: 's1', contacts: { email: 'c9@example.com' } } }] });
  assert.equal(await enrollVisits(short, new Date(ten)), 0); assert.deepEqual([short.tables.contacts.length, who(short)], [0, []], '1 通だけの形では、30 日以内の方には何も作らない');
});

test('送る前：止めた方・取り消された予約・次の予約が入った方（来店のあとのご案内だけ）には送らない', async () => {
  const claim = (id: string, email: string, step: number, trigger: SequenceTrigger = 'visit'): Claim => ({ enrollment_id: id, claim_token: 't', step_index: step, email, contact_name: '客', site_name: '結い庵', sequence_steps: toStored(trigger, [{ delay: 0, subject: '1', body: 'b' }, { delay: 1, subject: '2', body: 'b' }]).steps });
  const db = base({
    hp_sequence_enrollments: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'].map((id, i) => ({ id, site_id: S1, contact_id: i < 5 ? A(i + 1) : 'form' })),
    hp_appointments: [appt(1), appt(2, { status: 'canceled' }), appt(3), appt(4), appt(5), appt(6, { email: 'c3@example.com', starts_at: at('2027-01-20T10:00:00') }), appt(7, { email: 'c4@example.com', starts_at: at('2027-01-20T10:00:00') }), appt(8, { email: 'c5@example.com', starts_at: at('2026-11-20T10:00:00') })],
    newsletter_subscribers: [{ site_id: S1, email: 'c1@example.com', unsubscribed_at: '2026-12-01' }, { site_id: S1, email: 'form@example.com', unsubscribed_at: null }],
  });
  const r = (await checkClaims(db, [claim('e1', 'C1@example.com', 0), claim('e2', 'c2@example.com', 1, 'booking'), claim('e3', 'c3@example.com', 1), claim('e4', 'c4@example.com', 0), claim('e5', 'c5@example.com', 1), claim('e6', 'form@example.com', 1, 'contact_form')]))!;
  assert.deepEqual([...r.stop].sort(), ['e1', 'e2', 'e3'], 'e4：1 通め（お礼）は送る・e5：前の予約しか無い・e6：止めていない');
  assert.equal(r.shops.get('e4')?.name, '結い庵');
  assert.equal(await checkClaims(memDb(db.tables, { fail: (t) => t === 'newsletter_subscribers' }), [claim('e4', 'c4@example.com', 0)]), null, '確かめられないときは、送らない');
});

test('「このお知らせを止める」：お客さまのメールアドレスは URL に出ない。そのお店からの自動のメールを、もう送らない', async () => {
  const id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', url = new URL(stopUrl('https://laruvisona.jp', id));
  assert.equal(url.pathname, '/api/sequences/stop'); assert.ok(verifyStop(url.searchParams.get('e'), url.searchParams.get('k'))); assert.equal(verifyStop(id, 'x'), false); assert.equal(verifyStop(A(1), url.searchParams.get('k')), false); assert.equal(verifyStop("e' or 1", 'x'), false);
  const db = base({ contacts: [{ id: 'c1', site_id: S1, email: 'Hana_1@example.com' }, { id: 'c2', site_id: S1, email: 'hana_1@example.com' }, { id: 'c3', site_id: S2, email: 'hana_1@example.com' }], hp_sequence_enrollments: [{ id, site_id: S1, contact_id: 'c1', state: 'queued' }, { id: 'x2', site_id: S1, contact_id: 'c2', state: 'queued' }, { id: 'x3', site_id: S2, contact_id: 'c3', state: 'queued' }, { id: 'x4', site_id: S1, contact_id: 'c2', state: 'completed' }] });
  assert.equal(await stopFor(db, id), true);
  assert.deepEqual(db.tables.newsletter_subscribers.map((x) => [x.site_id, x.email, !!x.unsubscribed_at]), [[S1, 'hana_1@example.com', true]]);
  assert.deepEqual(db.tables.hp_sequence_enrollments.map((x) => x.state), ['cancelled', 'cancelled', 'queued', 'completed'], 'よそのお店の分は、そのまま');
  assert.equal(await stopFor(db, A(9)), false);
});

test('届くメール：お店の名前・電話・住所・止めるリンク。お店の人が書いた文は、そのまま実行されない。https の URL は押せる', () => {
  const site = base().tables.sites[0] as never;
  const m = sequenceMail(site, { delay: 0, subject: '{{name}}様へ\nBcc: x@example.com', body: '{{name}}様\n<script>x</script>\nhttps://yuian.example/reserve。' }, '<b>花</b>', 'https://laruvisona.jp/api/sequences/stop?e=1&k=2');
  assert.equal(m.subject, '<b>花</b>様へ Bcc: x@example.com');
  for (const re of [/結い庵/, /042-555-1234/, /国立市東1-1-1/, /&lt;b&gt;花&lt;\/b&gt;様<br>&lt;script&gt;/, /<a href="https:\/\/yuian\.example\/reserve"[^>]*>https:\/\/yuian\.example\/reserve<\/a>。/, /stop\?e=1&amp;k=2"[^>]*>このお知らせを止める/]) assert.match(m.html, re);
  // 口コミ・予約のページの URL だけの行は、何が開くか分かるボタン。文字だけのメールでは、URL のまま
  const b = sequenceMail(site, { delay: 0, subject: 'x', body: '感想をお聞かせください。\nhttps://search.google.com/local/writereview?placeid=ChIJ_a&x="1\nhttps://laruvisona.jp/hp/yuian/reserve\nhttps://yuian.example/menu' }, '花', '');
  assert.match(b.html, /<br><a href="https:\/\/search\.google\.com\/local\/writereview\?placeid=ChIJ_a&amp;x=&quot;1"[^>]*>Google で感想を書く<\/a><br><a href="https:\/\/laruvisona\.jp\/hp\/yuian\/reserve"[^>]*>空いている時間を見る<\/a><br><a [^>]*>https:\/\/yuian\.example\/menu<\/a>/);
  assert.match(b.text, /writereview\?placeid=ChIJ_a&x="1\nhttps:\/\/laruvisona\.jp\/hp\/yuian\/reserve/);
  assert.doesNotMatch(m.html, /<script>x|<b>花|<table/); assert.match(m.text, /このお知らせを止める：https:\/\/laruvisona\.jp/); assert.match(m.text, /<b>花<\/b>様\n<script>/);
});
