// 独自ドメインの正規化・所有確認・状態判定の回帰テスト。
//
// ここで固定したいのは、Codexの指摘で挙がった穴がふさがっていること:
//   - CNAMEの部分一致で別のRenderサービスが「確認済み」になっていた
//   - 共有Aレコードへの一致だけを所有の証明にしていた
//   - 所有確認・DNS接続・SSL準備完了をひとつの verified に潰していた
//
// 外部サービスへは接続しない。

import assert from 'node:assert/strict';
import test from 'node:test';

const {
  normalizeDomain, wwwSibling, isReservedHost,
  challengeRecordName, challengeRecordValue, generateVerificationToken,
  checkOwnership, cnameMatchesTarget, checkPointsHere, deriveStatus,
  dnsInstructions, isServable, statusLabel, looksLikeApex, DNS_SUPPORT_NOTES,
  forwardTargetFor, DOMAIN_STATUSES,
} = await import('../lib/domain.ts');

// ── 正規化 ──

test('スキーム・パス・ポート・大文字・末尾ドットを落として1つのホストにする', () => {
  for (const input of [
    'https://Example.com/path?a=1',
    '  example.com.  ',
    'http://example.com:8443',
    'EXAMPLE.COM',
  ]) {
    const r = normalizeDomain(input);
    assert.equal(r.ok, true, `失敗: ${input}`);
    if (r.ok) assert.equal(r.value.host, 'example.com', `不一致: ${input}`);
  }
});

test('IDNはpunycodeに変換して保存する', () => {
  const r = normalizeDomain('日本語.jp');
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.match(r.value.host, /^xn--/);
    assert.equal(r.value.display, '日本語.jp');
  }
});

test('ホスト名として不正なものを弾く', () => {
  const bad = [
    '', '   ', 'example', 'exa mple.com', '-example.com', 'example-.com',
    'example..com', 'example.c', '192.168.0.1', '127.0.0.1', '[::1]',
    'a'.repeat(64) + '.com',
    'exam_ple.com',
  ];
  for (const b of bad) {
    const r = normalizeDomain(b);
    assert.equal(r.ok, false, `通ってしまった: ${JSON.stringify(b)}`);
  }
});

test('文字列以外は弾く', () => {
  for (const v of [null, undefined, 123, {}, []]) {
    assert.equal(normalizeDomain(v).ok, false);
  }
});

test('wwwの有無を相互に導ける', () => {
  assert.equal(wwwSibling('example.com'), 'www.example.com');
  assert.equal(wwwSibling('www.example.com'), 'example.com');
  assert.equal(wwwSibling('www.co.jp'), 'co.jp');
});

// ── 予約ホスト ──

test('自社の配信基盤・管理ドメインは顧客ドメインとして受け付けない', () => {
  const main = 'https://laruvisona.jp';
  for (const h of [
    'laruvisona.jp', 'www.laruvisona.jp', 'shop.laruvisona.jp',
    'foo.onrender.com', 'onrender.com', 'larubot.tokyo', 'x.larubot.tokyo',
    'something.local', 'app.internal',
  ]) {
    assert.equal(isReservedHost(h, main), true, `予約されていない: ${h}`);
  }
  assert.equal(isReservedHost('example.com', main), false);
  assert.equal(isReservedHost('salon-example.jp', main), false);
});

// ── 所有確認 ──

test('所有確認はテナント固有のトークン一致でのみ成立する', () => {
  const token = 'abc123';
  const name = challengeRecordName('example.com');
  assert.equal(name, '_laruhp-challenge.example.com');

  assert.equal(checkOwnership([challengeRecordValue(token)], token), true);
  // 引用符付きで返ってくるDNSサーバもある
  assert.equal(checkOwnership([`"${challengeRecordValue(token)}"`], token), true);
  // 他人のトークン
  assert.equal(checkOwnership([challengeRecordValue('other')], token), false);
  // プレフィックスだけ合っていてもだめ
  assert.equal(checkOwnership(['laruhp-site-verification='], token), false);
  // 部分一致で通さない
  assert.equal(checkOwnership([`x${challengeRecordValue(token)}`], token), false);
  assert.equal(checkOwnership([`${challengeRecordValue(token)}extra`], token), false);
  // SPFなど無関係なTXTが混ざっていても誤判定しない
  assert.equal(checkOwnership(['v=spf1 include:_spf.google.com ~all'], token), false);
  assert.equal(checkOwnership([], token), false);
  assert.equal(checkOwnership([challengeRecordValue('')], ''), false);
});

test('トークンは推測できない長さで、毎回異なる', () => {
  const a = generateVerificationToken();
  const b = generateVerificationToken();
  assert.notEqual(a, b);
  assert.match(a, /^[0-9a-f]{32}$/);
});

// ── 向き先 ──

test('CNAMEは部分一致ではなく完全一致で判定する', () => {
  const target = 'laruvisona-corp-site.onrender.com';
  assert.equal(cnameMatchesTarget([target], target), true);
  assert.equal(cnameMatchesTarget([`${target}.`], target), true);      // 末尾ドット
  assert.equal(cnameMatchesTarget([target.toUpperCase()], target), true);

  // ここが以前の穴。includes() だと全部通っていた。
  assert.equal(cnameMatchesTarget(['someone-else.onrender.com'], target), false);
  assert.equal(cnameMatchesTarget(['evil-laruvisona-corp-site.onrender.com'], target), false);
  assert.equal(cnameMatchesTarget([`${target}.attacker.example`], target), false);
  assert.equal(cnameMatchesTarget([], target), false);
  // 期待値が未設定なら通さない
  assert.equal(cnameMatchesTarget([target], ''), false);
});

test('CNAMEが見えなくてもAレコードで向き先を判断できる', () => {
  const opts = { expectedTarget: 'svc.onrender.com', expectedApexIps: ['216.24.57.1'] };
  const viaA = checkPointsHere({ txt: [], cname: [], a: ['216.24.57.1'] }, opts);
  assert.equal(viaA.pointsHere, true);
  assert.equal(viaA.how, 'a');

  const viaCname = checkPointsHere({ txt: [], cname: ['svc.onrender.com'], a: [] }, opts);
  assert.equal(viaCname.how, 'cname');

  const none = checkPointsHere({ txt: [], cname: ['other.example'], a: ['1.2.3.4'] }, opts);
  assert.equal(none.pointsHere, false);
  assert.equal(none.how, null);
});

// ── 状態 ──

test('所有確認・到達・Render確認を別々の事実として状態にする', () => {
  const base = { ownership: true, dnsPointsHere: true, probe: 'reached' as const, renderCheck: 'verified' as const };
  assert.equal(deriveStatus({ ...base, ownership: false }), 'pending_ownership');
  assert.equal(deriveStatus({ ...base, probe: 'not_reached', dnsPointsHere: false }), 'pending_dns');
  assert.equal(deriveStatus({ ...base, probe: 'not_reached', dnsPointsHere: true }), 'ssl_pending');
  assert.equal(deriveStatus(base), 'connected');
});

test('「確認していない」を「確認して問題なし」に変換しない', () => {
  const base = { ownership: true, dnsPointsHere: true, probe: 'reached' as const };
  assert.equal(deriveStatus({ ...base, renderCheck: 'unavailable' }), 'ssl_pending');
  assert.equal(deriveStatus({ ...base, renderCheck: 'unverified' }), 'ssl_pending');
  assert.equal(deriveStatus({ ...base, renderCheck: 'not_configured' }), 'connected');
});

test('到達確認ができない運用では、接続済みにしない', () => {
  const base = { ownership: true, probe: 'unavailable' as const };
  // 署名鍵が無いと、TLSでつながるかも、こちらのサービスが応答しているかも
  // 確かめられない。Renderのverificationは「DNSの確認が済んだ」であって
  // 公開できる状態とは別なので、これだけでは通さない。
  assert.equal(deriveStatus({ ...base, dnsPointsHere: true, renderCheck: 'verified' }), 'ssl_pending');
  assert.equal(deriveStatus({ ...base, dnsPointsHere: true, renderCheck: 'unavailable' }), 'ssl_pending');
  assert.equal(deriveStatus({ ...base, dnsPointsHere: false, renderCheck: 'verified' }), 'ssl_pending');
  assert.equal(deriveStatus({ ...base, dnsPointsHere: true, renderCheck: 'not_configured' }), 'ssl_pending');
});

test('このサービスへ到達できなければ、Renderがverifiedでも接続済みにしない', () => {
  assert.equal(
    deriveStatus({ ownership: true, dnsPointsHere: true, probe: 'not_reached', renderCheck: 'verified' }),
    'ssl_pending',
  );
});

test('配信してよい状態は connected と legacy だけ', () => {
  assert.equal(isServable('connected'), true);
  assert.equal(isServable('legacy'), true);
  for (const s of ['pending_ownership', 'pending_dns', 'ssl_pending', 'failed', 'release_pending'] as const) {
    assert.equal(isServable(s), false, `配信されてしまう: ${s}`);
  }
});

test('すべての状態に「次にやること」がある', () => {
  // 状態を増やしたら文言も必ず増える（一覧から回すので取りこぼさない）
  for (const s of DOMAIN_STATUSES) {
    const l = statusLabel(s);
    assert.ok(l.label.length > 0, s);
    assert.ok(l.next.length > 0, s);
  }
});

test('別名（alias）は配信先にならない', () => {
  // 転送元であって、主な公開URLの候補ではない
  assert.equal(isServable('alias'), false);
});

// ── 転送元の表示 ──

test('主な公開URL自身は転送元にならない', () => {
  assert.equal(forwardTargetFor({ host: 'a.example', status: 'connected' }, 'a.example'), null);
  assert.equal(forwardTargetFor({ host: 'a.example', status: 'legacy' }, 'a.example'), null);
});

test('主な公開URL以外の確認済みホストは、主な公開URLへの転送元として表示する', () => {
  assert.equal(forwardTargetFor({ host: 'www.a.example', status: 'connected' }, 'a.example'), 'a.example');
  assert.equal(forwardTargetFor({ host: 'old.example', status: 'legacy' }, 'a.example'), 'a.example');
});

test('別名は観測した転送先を表示し、無ければ主な公開URLを表示する', () => {
  assert.equal(
    forwardTargetFor({ host: 'www.a.example', status: 'alias', redirects_to: 'a.example' }, 'a.example'),
    'a.example');
  assert.equal(
    forwardTargetFor({ host: 'www.a.example', status: 'alias', redirects_to: null }, 'a.example'),
    'a.example');
});

test('準備中・失敗のホストは転送元として表示しない', () => {
  for (const s of ['pending_ownership', 'pending_dns', 'ssl_pending', 'failed', 'release_pending'] as const) {
    assert.equal(forwardTargetFor({ host: 'www.a.example', status: s }, 'a.example'), null, s);
  }
});

test('主な公開URLが未設定なら転送先も出さない', () => {
  assert.equal(forwardTargetFor({ host: 'www.a.example', status: 'connected' }, null), null);
});

// ── 画面に出すDNS手順 ──

test('DNS手順に、種類・名前・値がそろっている', () => {
  const rows = dnsInstructions('example.com', 'tok', { expectedTarget: 'svc.onrender.com', expectedApexIp: '216.24.57.1' });
  for (const r of rows) {
    assert.ok(r.type && r.name && r.value, JSON.stringify(r));
  }
  const txt = rows.find(r => r.type === 'TXT');
  assert.ok(txt, 'TXTの手順が無い');
  assert.equal(txt.name, '_laruhp-challenge.example.com');
  // 既存のメール設定を壊さない案内が必要
  assert.match(txt.note || '', /消さず|残して/);
});

test('配信先はAとCNAMEの両方を出し、可能性が高いほうを勧める', () => {
  const opts = { expectedTarget: 'svc.onrender.com', expectedApexIp: '216.24.57.1' };

  const apex = dnsInstructions('example.com', 't', opts).filter(r => r.purpose === 'サイトの場所');
  assert.equal(apex.length, 2, 'どちらか一方しか出していない');
  assert.equal(apex.find(r => r.recommended)?.type, 'A');

  const sub = dnsInstructions('www.example.com', 't', opts).filter(r => r.purpose === 'サイトの場所');
  const rec = sub.find(r => r.recommended);
  assert.equal(rec?.type, 'CNAME');
  assert.equal(rec?.value, 'svc.onrender.com');
});

test('co.jp などをサブドメインと誤認しない', () => {
  // ラベル数だけで判定すると example.co.jp にCNAMEを案内してしまう
  assert.equal(looksLikeApex('example.co.jp'), true);
  assert.equal(looksLikeApex('example.com'), true);
  assert.equal(looksLikeApex('www.example.co.jp'), false);
  assert.equal(looksLikeApex('shop.example.com'), false);
  assert.equal(looksLikeApex('example.co.uk'), true);

  const opts = { expectedTarget: 'svc.onrender.com', expectedApexIp: '216.24.57.1' };
  const rows = dnsInstructions('example.co.jp', 't', opts).filter(r => r.purpose === 'サイトの場所');
  assert.equal(rows.find(r => r.recommended)?.type, 'A');
});

test('対応範囲の説明にメール設定とCloudflareプロキシが含まれる', () => {
  const joined = DNS_SUPPORT_NOTES.join('\n');
  assert.match(joined, /MX/);
  assert.match(joined, /Cloudflare/);
});
