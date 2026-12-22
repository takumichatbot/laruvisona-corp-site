// 独自ドメインの正規化・所有確認・接続状態の判定。
//
// ここは「外部に一切つながらない純粋な判定」だけを置く。
// DNSを引く・RenderのAPIを叩く・DBを更新するのは呼び出し側の責務にして、
// 判定ロジックだけを単体テストできるようにしている。
//
// 背景（このファイルが必要になった理由）:
//   - 以前の判定は CNAME の部分一致（records.some(r => r.includes('onrender.com'))）
//     だった。別のRenderサービスや、末尾がたまたま一致するだけのホスト名でも
//     「確認済み」になってしまう。
//   - 共有のAレコード（Renderの全顧客共通IP）に一致することは、
//     そのドメインを我々のアカウントに紐づけてよい証明にならない。
//     「そのドメインのDNSを操作できる人物である」ことを、テナント固有の
//     TXTレコードで別に確認する必要がある。
//   - 「所有確認」「配信先の向き先」「TLSの準備完了」は別の事実なので、
//     ひとつの verified フラグに潰さない。

import { randomBytes } from 'node:crypto';

// ── 状態 ──────────────────────────────────────────────
//
// pending_ownership : TXTレコードによる所有確認待ち
// pending_dns       : 所有は確認できたが、まだ配信先がこちらを向いていない
// ssl_pending       : 向き先も揃ったが、証明書の発行／HTTPS応答がまだ
// connected         : HTTPSで実際に配信できている
// failed            : 直近の確認で回復不能な失敗（理由は last_error）
// legacy            : この仕組みを入れる前から接続されていた既存ドメイン。
//                     既存顧客を止めないため配信は続けるが、UIでは再確認を促す。
// release_pending   : 利用者が解除を指示したが、Render側の解除がまだ終わっていない。
//                     行を消してしまうと再試行できなくなるので、外部IDごと残す。
export type DomainStatus =
  | 'pending_ownership'
  | 'pending_dns'
  | 'ssl_pending'
  | 'connected'
  | 'failed'
  | 'legacy'
  | 'release_pending'
  | 'alias';

export const DOMAIN_STATUSES: DomainStatus[] = [
  'pending_ownership', 'pending_dns', 'ssl_pending', 'connected', 'failed', 'legacy', 'release_pending', 'alias',
];

/**
 * 主な公開URL（sites.custom_domain）に採用してよい状態か。
 * ここに入ったホストだけが proxy.ts の配信先と
 * lib/site-origin.ts の決済戻り先許可リストに載る。
 */
export function isServable(status: DomainStatus): boolean {
  return status === 'connected' || status === 'legacy';
}

// ── 正規化 ────────────────────────────────────────────

export interface NormalizedDomain {
  /** punycode（ASCII）に変換済みのホスト名。DBにはこれを保存する */
  host: string;
  /** 利用者に見せる表示用。IDNならUnicodeのまま */
  display: string;
  isWww: boolean;
}

export type NormalizeResult =
  | { ok: true; value: NormalizedDomain }
  | { ok: false; error: string };

const LABEL_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * 利用者が入力した文字列を、DNSで引ける1つのホスト名にそろえる。
 * スキーム・パス・ポート・末尾ドット・全角空白・大文字・IDNを吸収する。
 */
export function normalizeDomain(input: unknown): NormalizeResult {
  if (typeof input !== 'string') return { ok: false, error: 'ドメインを入力してください' };

  // 前後の空白（全角含む）だけを落とす。途中に空白があるものは打ち間違いなので
  // 詰めて通してしまわず、はっきり弾く。
  let s = input.replace(/^[\s　]+|[\s　]+$/g, '');
  if (!s) return { ok: false, error: 'ドメインを入力してください' };
  if (/[\s　]/.test(s)) return { ok: false, error: 'ドメインに空白は使えません' };

  s = s.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, ''); // スキーム
  s = s.replace(/^[^@/]*@/, '');                       // user:pass@
  s = s.split('/')[0].split('?')[0].split('#')[0];     // パス以降
  s = s.replace(/:\d+$/, '');                          // ポート
  s = s.replace(/\.+$/, '');                           // 末尾ドット
  s = s.toLowerCase();

  if (!s) return { ok: false, error: 'ドメインを入力してください' };
  if (s.includes('[') || s.includes(']') || s.includes(':')) {
    return { ok: false, error: 'IPアドレスではなくドメイン名を入力してください' };
  }

  const display = s;

  // IDN → punycode。WHATWG URL に任せる（Node組み込みで完結する）
  let host: string;
  try {
    host = new URL(`http://${s}`).hostname;
  } catch {
    return { ok: false, error: 'ドメインの形式が正しくありません（例: example.com）' };
  }
  host = host.replace(/\.+$/, '').toLowerCase();

  if (host.length > 253) return { ok: false, error: 'ドメインが長すぎます' };

  const labels = host.split('.');
  if (labels.length < 2) return { ok: false, error: 'ドメインの形式が正しくありません（例: example.com）' };
  for (const l of labels) {
    if (l.length < 1 || l.length > 63) return { ok: false, error: 'ドメインの形式が正しくありません（例: example.com）' };
    if (!LABEL_RE.test(l)) return { ok: false, error: 'ドメインの形式が正しくありません（例: example.com）' };
  }

  const tld = labels[labels.length - 1];
  // 全部数字のTLDは存在しない。IPv4を弾くのもここ。
  if (/^\d+$/.test(tld)) return { ok: false, error: 'IPアドレスではなくドメイン名を入力してください' };
  if (tld.length < 2) return { ok: false, error: 'ドメインの形式が正しくありません（例: example.com）' };

  return { ok: true, value: { host, display, isWww: labels[0] === 'www' } };
}

/** www あり／なしの相方を返す（www.example.com ⇄ example.com） */
export function wwwSibling(host: string): string | null {
  const labels = host.split('.');
  if (labels[0] === 'www') {
    const rest = labels.slice(1);
    return rest.length >= 2 ? rest.join('.') : null;
  }
  if (labels.length < 2) return null;
  return `www.${host}`;
}

// ── 予約ホスト ────────────────────────────────────────

/**
 * 顧客の独自ドメインとして受け付けてはいけないホスト。
 * 自社の配信基盤・管理画面・サブドメイン空間を顧客に取られないようにする。
 */
export function isReservedHost(host: string, mainHost?: string | null): boolean {
  const h = host.toLowerCase();
  const fixed = ['onrender.com', 'localhost', 'larubot.tokyo', 'laruvisona.jp', 'laruhp.com', 'vercel.app', 'render.com'];
  for (const f of fixed) {
    if (h === f || h.endsWith(`.${f}`)) return true;
  }
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.test') || h.endsWith('.invalid')) return true;
  const m = (mainHost || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '').split(':')[0];
  if (m && (h === m || h.endsWith(`.${m}`))) return true;
  return false;
}

// ── 所有確認（TXTチャレンジ）──────────────────────────

export const CHALLENGE_LABEL = '_laruhp-challenge';
export const CHALLENGE_PREFIX = 'laruhp-site-verification=';

/** 利用者が追加するTXTレコードの名前 */
export function challengeRecordName(host: string): string {
  return `${CHALLENGE_LABEL}.${host}`;
}

/** そのレコードに入れる値 */
export function challengeRecordValue(token: string): string {
  return `${CHALLENGE_PREFIX}${token}`;
}

export function generateVerificationToken(): string {
  return randomBytes(16).toString('hex');
}

/**
 * TXTレコード群に、このサイト固有のトークンが含まれるか。
 *
 * dns.resolveTxt は文字列の配列の配列を返す（1レコードが255文字ごとに
 * 分割されることがあるため）。呼び出し側で join した文字列の配列を渡す。
 */
export function checkOwnership(txtRecords: string[], token: string): boolean {
  if (!token) return false;
  const expected = challengeRecordValue(token);
  return txtRecords.some(r => r.replace(/^"|"$/g, '').trim() === expected);
}

// ── 向き先の確認 ──────────────────────────────────────

/** DNS名の比較用の正規化（末尾ドットと大文字を落とす） */
export function normalizeDnsName(name: string): string {
  return name.trim().replace(/\.+$/, '').toLowerCase();
}

/**
 * CNAMEが期待する宛先「そのもの」か。
 * 以前は includes() だったので、別のRenderサービスでも通ってしまった。
 */
export function cnameMatchesTarget(records: string[], expectedTarget: string): boolean {
  const want = normalizeDnsName(expectedTarget);
  if (!want) return false;
  return records.some(r => normalizeDnsName(r) === want);
}

export interface DnsEvidence {
  txt: string[];
  cname: string[];
  a: string[];
}

export interface PointsHereResult {
  pointsHere: boolean;
  /** どの根拠で判断したか。UIと調査ログのために残す */
  how: 'cname' | 'a' | null;
}

/**
 * 配信先がこちらを向いているか。
 *
 * CNAMEが見えないケースは正常にありうる（Cloudflareのプロキシ、apexの
 * ALIAS/ANAME展開など）。そのため「CNAMEが無い＝失敗」とはせず、
 * Aレコードが期待IPと一致するかでも判断する。
 * ただしAレコードはRender全体の共有IPなので、これ単独では所有の証明にしない。
 */
export function checkPointsHere(
  ev: DnsEvidence,
  opts: { expectedTarget: string; expectedApexIps: string[] },
): PointsHereResult {
  if (cnameMatchesTarget(ev.cname, opts.expectedTarget)) return { pointsHere: true, how: 'cname' };
  const ips = new Set(opts.expectedApexIps.map(s => s.trim()).filter(Boolean));
  if (ev.a.some(ip => ips.has(ip.trim()))) return { pointsHere: true, how: 'a' };
  return { pointsHere: false, how: null };
}

// ── 状態の決定 ────────────────────────────────────────

export type RenderCheck =
  /** Renderの照会が成功し、verified だった */
  | 'verified'
  /** Renderの照会が成功したが、まだ未検証だった */
  | 'unverified'
  /** 登録・照会に失敗した。結果が分からない（未検証と同じ扱いにはできない） */
  | 'unavailable'
  /** RENDER_API_KEY等が未設定で、この確認自体を行わない運用 */
  | 'not_configured';

export type ProbeResult =
  /** 署名付きの往復が成立し、このサービスに届いていることを確認できた */
  | 'reached'
  /** 3xx が返った。転送先は追わない（追った先の応答を根拠にしないため） */
  | 'redirected'
  /** 応答が無い、署名が合わない、別ホストだった */
  | 'not_reached'
  /** 署名鍵が未設定などで、この確認自体ができない */
  | 'unavailable';

export interface StatusInput {
  /** テナント固有のTXTで所有を確認できたか */
  ownership: boolean;
  /** 公開DNS上で配信先がこちらを向いているか（案内用の補助的な根拠） */
  dnsPointsHere: boolean;
  /**
   * そのホスト名で実際にこのサービスへ到達できたか。
   * 固定の文字列を返すだけの確認は別のサーバーでも真似できるので、
   * 要求ごとの nonce と署名で往復が成立したときだけ 'reached' にする。
   */
  probe: ProbeResult;
  renderCheck: RenderCheck;
  /**
   * probe が 'redirected' のとき、その転送先が
   * 「同じサイトの、確認済みの主な公開URL」だったか。
   *
   * Location が同じサイトを指すことだけでは所有の根拠にしない。
   * 呼び出し側で、申請ホストの所有確認（TXT）と外部登録の帰属を
   * 確かめたうえで、この値を立てる。
   */
  redirectToOwnHost?: boolean;
}

/**
 * 事実の組み合わせから状態を決める。
 *
 * 「確認していない」「確認して駄目だった」「確認する必要がない」を混ぜない。
 * 接続済みにする条件は、署名付きの到達確認が成立していること（probe = reached）。
 * 署名鍵が無い運用では到達確認自体ができないので、接続済みにはしない。
 * DOMAIN_PROBE_SECRET は独自ドメイン機能の必須設定として扱う。
 */
export function deriveStatus(input: StatusInput): DomainStatus {
  if (!input.ownership) return 'pending_ownership';

  // 転送されるホスト。
  // 所有確認が済んでいて、転送先が同じサイトの確認済みホストなら「別名」。
  // 転送先の応答は見ない（追わない）ので、これ自体は接続済みではない。
  if (input.probe === 'redirected') {
    return input.redirectToOwnHost ? 'alias' : 'ssl_pending';
  }

  // 到達確認は必須。ここを飛ばすと、TLSでつながるかも、こちらのサービスが
  // 応答しているかも確かめないまま主URLへ採用できてしまう。
  // Render の verificationStatus は「DNSの確認が済んだ」であって、
  // 公開できる状態（証明書の発行・ルーティングの反映）とは別物。
  if (input.probe !== 'reached') {
    if (input.probe === 'unavailable') return 'ssl_pending';
    return input.dnsPointsHere ? 'ssl_pending' : 'pending_dns';
  }

  const renderOk = input.renderCheck === 'verified' || input.renderCheck === 'not_configured';
  return renderOk ? 'connected' : 'ssl_pending';
}

/** 利用者向けの状態ラベルと、次にやること */
export function statusLabel(status: DomainStatus): { label: string; next: string } {
  switch (status) {
    case 'pending_ownership':
      return { label: '持ち主の確認待ち', next: '下の「持ち主の確認」の 1 行を、ドメインの会社の DNS の設定に足してから、「確認する」を押してください。' };
    case 'pending_dns':
      return { label: 'DNS の設定待ち', next: '下の「サイトの場所」の 1 行を、ドメインの会社の DNS の設定に足してから、「確認する」を押してください。' };
    case 'ssl_pending':
      return { label: '仕上げの準備中', next: '安全な通信（https）の準備をしています。数分〜数十分かかります。' };
    case 'connected':
      // 「つながりました」と「主な公開URL」は別。ここでは配信ポインタの話をしない。
      return { label: 'つながりました', next: 'このドメインでサイトを開けます。主な公開URLにするかは、下で選べます。' };
    case 'failed':
      return { label: 'つながっていません', next: '足した内容が合っているかを確かめて、もう一度「確認する」を押してください。' };
    case 'legacy':
      return { label: 'もう一度確認', next: 'いまも、このドメインでサイトを開けます。確認のしかたが新しくなったので、もう一度「確認する」を押してください。' };
    case 'release_pending':
      return { label: '解除の途中', next: 'このドメインでは、もうサイトは開きません。片付けが 1 つ残っています。「もう一度解除する」を押してください。' };
    case 'alias':
      return { label: '自動で移動', next: 'このドメインを開くと、主な公開URLへ自動で移ります。' };
  }
}

/** 利用者に見せるDNSレコードの一覧 */
export interface DnsInstruction {
  purpose: string;
  type: 'TXT' | 'CNAME' | 'A';
  name: string;
  value: string;
  /** 同じ目的の選択肢が複数あるとき、こちらを勧める */
  recommended?: boolean;
  /** 「どちらか一方でよい」ことを示すグループ名 */
  group?: string;
  /** 名前の欄の言い添え（ドメインが最初から付いている会社では、手前だけを入れる） */
  nameHint?: string;
  note?: string;
}

/**
 * 複数ラベルの公開サフィックス（抜粋）。
 *
 * example.co.jp のようなドメインは、ラベル数が3でもDNSゾーンの頂点(apex)であり、
 * 多くのレジストラでCNAMEを置けない。ラベル数だけで判定すると誤った案内になる。
 * ただしここは網羅リストではないので、判定は「おすすめ」を決めるためだけに使い、
 * A と CNAME の両方を必ず画面に出す。
 */
const MULTI_LABEL_SUFFIXES = [
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'ad.jp', 'ed.jp', 'gr.jp', 'lg.jp',
  'co.uk', 'org.uk', 'me.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'com.br', 'com.cn', 'com.tw',
  'co.kr', 'or.kr', 'com.sg', 'com.hk', 'com.mx', 'co.in', 'com.tr',
];

/**
 * そのホストがDNSゾーンの頂点である「可能性が高い」か。
 * 断定はしない（顧客が example.com のDNSでサブゾーンを委任している場合もある）。
 */
export function looksLikeApex(host: string): boolean {
  const labels = host.split('.');
  for (const suf of MULTI_LABEL_SUFFIXES) {
    if (host.endsWith(`.${suf}`)) return labels.length === suf.split('.').length + 1;
  }
  return labels.length === 2;
}

/**
 * DNS の設定をする単位（ドメインの会社で買った名前。www.example.co.jp なら example.co.jp）。
 * 推測なので、案内の言い添えにだけ使う。
 */
export function zoneOf(host: string): string {
  const suf = MULTI_LABEL_SUFFIXES.find((s) => host.endsWith(`.${s}`));
  return host.split('.').slice(-(suf ? suf.split('.').length + 1 : 2)).join('.');
}

/** 多くの会社の画面は、名前の欄に「.example.com」が最初から付いている。全部を入れると二重になり、いつまでも確認が通らない */
function nameHint(name: string, zone: string): string {
  const head = name === zone ? '' : name.endsWith(`.${zone}`) ? name.slice(0, -(zone.length + 1)) : null;
  if (head === null) return '';
  return head
    ? `名前の欄に「.${zone}」が最初から付いている会社では、「${head}」だけを入れます。`
    : `名前の欄に「.${zone}」が最初から付いている会社では、空のまま（または @）にします。`;
}

export function dnsInstructions(
  host: string,
  token: string,
  opts: { expectedTarget: string; expectedApexIp: string },
): DnsInstruction[] {
  const apex = looksLikeApex(host);
  const zone = zoneOf(host);
  const rows: DnsInstruction[] = [
    {
      purpose: '持ち主の確認',
      type: 'TXT',
      name: challengeRecordName(host),
      value: challengeRecordValue(token),
      nameHint: nameHint(challengeRecordName(host), zone),
      note: 'この 1 行は、つながったあとも残してください。もう入っている TXT は消さずに、足します（同じ名前の TXT が 2 つあっても大丈夫です）。',
    },
  ];

  // サイトの場所は A か CNAME のどちらか一方。どちらが正しいかは顧客のDNSゾーン次第
  // なので、こちらで決め打ちにせず両方を出し、可能性が高いほうを先に出す。
  const where: DnsInstruction[] = [
    {
      purpose: 'サイトの場所',
      group: 'delivery',
      type: 'CNAME',
      name: host,
      value: opts.expectedTarget,
      recommended: !apex,
      nameHint: nameHint(host, zone),
      note: '「www.」や「shop.」などが前に付くドメインは、こちらです。',
    },
    {
      purpose: 'サイトの場所',
      group: 'delivery',
      type: 'A',
      name: host,
      value: opts.expectedApexIp,
      recommended: apex,
      nameHint: nameHint(host, zone),
      note: '前に何も付かないドメイン（example.com の形）は、こちらです。',
    },
  ];
  rows.push(...(apex ? where.reverse() : where));

  return rows;
}

/** 画面と説明に出す、現時点の対応範囲 */
export const DNS_SUPPORT_NOTES = [
  'もう入っている MX（メールの設定）や TXT は、消さずに残してください。消すと、メールが届かなくなることがあります。',
  '同じ名前の A や CNAME がもう入っているときは、それを上の内容に書き替えます（2 つあると、つながらないことがあります）。',
  '足した内容が行き渡るまで、数分〜最大 48 時間かかることがあります。「確認する」で通らないときは、時間をおいて、もう一度押してください。',
  'Cloudflare をお使いのときは、オレンジ色の雲（プロキシ）を付けたままでもつながります。',
];

/**
 * このホストが「転送元」なら、その転送先を返す。主な公開URLなら null。
 *
 * 主な公開URL以外の確認済みホストは、proxy.ts がパスとクエリを保ったまま
 * 主な公開URLへ308で転送する。alias は外部側で転送されているホストなので、
 * 観測した転送先をそのまま示す。
 */
export function forwardTargetFor(
  r: { host: string; status: DomainStatus; redirects_to?: string | null },
  primary: string | null,
): string | null {
  if (primary && primary === r.host) return null;
  if (r.status === 'alias') return r.redirects_to ?? primary ?? null;
  if (r.status === 'connected' || r.status === 'legacy') return primary ?? null;
  return null;
}
