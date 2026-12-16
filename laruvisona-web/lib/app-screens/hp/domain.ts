/*
  HP：独自ドメイン（Web の「設定 → 独自ドメイン」と同じ仕事）。2026-12-17
  追加 → DNS のレコードを設定（名前と値をコピー）→ 確認する → 主な公開URLにする → 解除。
  読み書きは、今ある API（/api/sites/[id]/domain・verify・primary）をそのまま使う。言葉は Web の画面と同じ。
  ドメインを買う所への案内（登録事業者へのリンク）は、アプリには置かない（費用と名義の注意だけを出す）。
*/
import { DOMAIN_BILLING_NOTE, DOMAIN_OWNERSHIP_NOTE } from '@/lib/domain-guidance';
import { isFreePlan } from '@/lib/hp-account/usage-budget';
import { isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { doPath, fieldError, invalid, shortTime, vText, type Action, type Block, type Screen } from '../wire';
import { planOf, siteSummary } from './common';

type DnsRecord = { purpose: string; type: 'TXT' | 'CNAME' | 'A'; name: string; value: string; recommended?: boolean; group?: string; note?: string };
type DomainRow = {
  host: string; status: string; label: string; next: string; isPrimary: boolean; canBePrimary: boolean;
  forwardsTo?: string | null; lastError: string | null; lastCheckedAt: string | null; records: DnsRecord[];
};
type DomainsAnswer = { liveDomain: string | null; migrationPending?: boolean; domains: DomainRow[]; notes?: string[] };

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
/** 設定の手順が要る状態（DNS のレコードを出す） */
const NEEDS_DNS = new Set(['pending_ownership', 'pending_dns', 'failed', 'legacy', 'ssl_pending']);
const tone = (d: DomainRow): 'ok' | 'warn' | 'info' => (d.isPrimary || d.status === 'connected' || d.status === 'alias' ? 'ok' : d.status === 'failed' || d.status === 'release_pending' ? 'warn' : 'info');

/** そのドメインが、いまどうなっているか（Web の画面と同じ文） */
function stateText(d: DomainRow): string {
  if (d.isPrimary) return 'このドメインでサイトを公開しています。検索エンジンにもこのURLが載ります。';
  if (d.forwardsTo) return `このドメインで開いても、${d.forwardsTo} に自動で切り替わります。ページの下層やチラシのQRコードもそのまま使えます。`;
  if (d.status === 'failed' || d.status === 'release_pending') return 'まだこのドメインでは公開できていません。下の手順をご確認ください。';
  return '準備中です。まだこのドメインでは公開されていません。';
}

async function domainsOf(e: Env, site: string): Promise<DomainsAnswer> {
  const d = need(await e.api('GET', `/api/sites/${site}/domain`), '独自ドメイン設定を確認できません');
  return { liveDomain: typeof d.liveDomain === 'string' ? d.liveDomain : null, migrationPending: d.migrationPending === true, domains: Array.isArray(d.domains) ? d.domains as DomainRow[] : [], notes: Array.isArray(d.notes) ? d.notes.filter((x: unknown): x is string => typeof x === 'string') : [] };
}

async function domainScreen(e: Env, o: { message?: string; tone?: 'ok' | 'info' | 'warn' } = {}): Promise<Screen> {
  const site = await siteSummary(e);
  const admin = isAdmin(e.ctx);
  const [data, plan] = await Promise.all([domainsOf(e, site.id), planOf(e)]);
  const paid = !isFreePlan(plan.plan);
  const blocks: Block[] = [];
  if (o.message) blocks.push({ type: 'note', tone: o.tone ?? 'info', text: o.message });
  blocks.push({ type: 'kv', rows: [{ label: '主な公開URL', value: data.liveDomain ? data.liveDomain : 'まだ独自ドメインではありません' }] });

  for (const d of data.domains) {
    const acts: Action[] = [];
    const pendingRelease = d.status === 'release_pending';
    if (admin && !pendingRelease && d.status !== 'alias') {
      acts.push({ label: '確認する', style: d.isPrimary || d.status === 'connected' ? 'secondary' : 'primary', method: 'POST', path: doPath('domain.verify', { site: site.id, host: d.host }) });
    }
    if (admin && d.canBePrimary) {
      acts.push({ label: '主な公開URLにする', method: 'POST', path: doPath('domain.primary', { site: site.id, host: d.host }),
        confirm: { title: `${d.host} を主な公開URLにしますか？`, text: 'もう一方のドメインは、このURLへ自動で転送されます（解除しなくてかまいません）。', ok: '主な公開URLにする' } });
    }
    if (admin && pendingRelease) {
      // 解除待ち：外の側の解除をやり直す（Web の「解除を再試行」「記録を削除」と同じ操作）
      acts.push({ label: '解除を再試行', style: 'primary', method: 'DELETE', path: doPath('domain.release', { site: site.id, host: d.host }) });
    } else if (admin) {
      acts.push({ label: '解除', style: 'danger', method: 'DELETE', path: doPath('domain.release', { site: site.id, host: d.host }),
        confirm: { title: `${d.host} を解除しますか？`, text: d.isPrimary ? 'このドメインでの公開を止めます。サイトは、標準の URL で見られるようになります。' : 'このドメインの設定を外します。', ok: '解除する' } });
    }
    blocks.push({
      type: 'kv', title: d.host, rows: [
        { label: '状態', value: d.isPrimary ? `${d.label}・主な公開URL` : d.label, kind: 'badge' },
        ...(d.forwardsTo && !d.isPrimary ? [{ label: '転送先', value: d.forwardsTo }] : []),
        ...(d.lastCheckedAt ? [{ label: '前回の確認', value: shortTime(d.lastCheckedAt) }] : []),
      ],
    });
    blocks.push({ type: 'note', tone: tone(d), text: [stateText(d), d.isPrimary || d.forwardsTo ? '' : d.next, d.lastError ? `前回の確認: ${d.lastError}` : ''].filter(Boolean).join('\n') });
    if (NEEDS_DNS.has(d.status) && d.records.length) {
      blocks.push({ type: 'text', title: 'お使いのDNSに、次のレコードを追加してください', text: 'ドメインを管理しているサービス（お名前.com・ムームードメインなど）の「DNS 設定」で、下のレコードを足します。名前と値は、コピーして貼り付けてください。' });
      for (const r of d.records) {
        if (!r.name || !r.value) continue;        // 値の決まっていないレコード（配信先の設定が無い環境）は、出さない
        const pick = r.group ? (r.recommended ? '← こちらの可能性が高い' : '（どちらか一方でかまいません）') : '';
        blocks.push({ type: 'copy', title: `${r.purpose}（種類: ${r.type}）${pick}`, label: '名前', text: r.name });
        blocks.push({ type: 'copy', label: '値', text: r.value, ...(r.note ? { help: r.note } : {}) });
      }
    }
    if (acts.length) blocks.push({ type: 'buttons', items: acts });
  }

  if (admin && paid) {
    blocks.push({
      type: 'form', id: 'add', title: data.domains.length ? 'ドメインを足す' : 'ドメインを追加する',
      help: '移管は不要です。下の欄にドメインを入れて「追加」を押すと、そのドメイン専用のDNS設定を表示します。',
      fields: [{ key: 'customDomain', label: 'ドメイン', type: 'text', required: true, max: 253, placeholder: 'www.example.com', help: 'https:// は付けずに、ドメインだけを入れます。' }],
      submit: { label: '追加', method: 'PUT', path: doPath('domain.add', { site: site.id }) },
    });
  } else if (admin) {
    blocks.push({ type: 'note', tone: 'info', text: '独自ドメインは有料プランでお使いいただけます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  } else {
    blocks.push({ type: 'note', tone: 'info', text: '独自ドメインの追加・確認・解除は、会社の管理者だけができます。' });
  }
  blocks.push({ type: 'text', title: 'まだドメインを持っていない', text: `${DOMAIN_BILLING_NOTE}\n${DOMAIN_OWNERSHIP_NOTE}` });
  if (data.notes?.length) blocks.push({ type: 'text', title: 'DNS の設定について', text: data.notes.map((n) => `・${n}`).join('\n') });
  return {
    screen: 'hp.domain', title: '独自ドメイン',
    sub: 'お持ちのドメインを、このサイトの公開URLにします。まだお持ちでなくても、標準URLで公開できます。',
    blocks,
  };
}

const hostOf = (e: OpEnv): string => {
  const h = (e.params.host ?? '').trim().toLowerCase();
  if (!HOST.test(h) || h.length > 253) throw invalid('ドメインを確かめてください。');
  return h;
};

const ops: Module['ops'] = {
  'domain.add': {
    method: 'PUT',
    async run(e) {
      const site = await siteSummary(e);
      // 貼り付けた URL（https://…/）からも、ドメインだけを取り出す
      const raw = (vText(e.values, 'customDomain') ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      if (!raw) throw fieldError('customDomain', 'ドメインを入れてください。');
      const r = await e.api('PUT', `/api/sites/${site.id}/domain`, { customDomain: raw });
      if (r.status === 400 || r.status === 409) throw fieldError('customDomain', typeof r.data?.error === 'string' ? r.data.error : 'このドメインは追加できません。');
      const d = need(r, '登録に失敗しました');
      return { screen: await domainScreen(e, { tone: 'ok', message: `${d.host ?? raw} を追加しました。下のDNSレコードを設定してから「確認する」を押してください。` }), message: '追加しました。' };
    },
  },
  'domain.verify': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const host = hostOf(e);
      const d = need(await e.api('POST', `/api/sites/${site.id}/domain/verify`, { host }), '確認に失敗しました');
      const done = d.switched ? '独自ドメインでの公開に切り替えました。' : '';
      const text = `${d.label ?? ''}：${d.next ?? ''}${done}`;
      const good = d.status === 'connected' || d.switched === true;
      return { screen: await domainScreen(e, { tone: good ? 'ok' : 'info', message: text }), message: good ? '確認できました。' : '確認しました。' };
    },
  },
  'domain.primary': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const host = hostOf(e);
      need(await e.api('POST', `/api/sites/${site.id}/domain/primary`, { host }), '切り替えに失敗しました');
      return { screen: await domainScreen(e, { tone: 'ok', message: `${host} を主な公開URLにしました。もう一方のドメインは、このURLへ自動で転送されます（解除しなくてかまいません）。` }), message: '主な公開URLにしました。' };
    },
  },
  'domain.release': {
    method: 'DELETE',
    async run(e) {
      const site = await siteSummary(e);
      const host = hostOf(e);
      const d = need(await e.api('DELETE', `/api/sites/${site.id}/domain?host=${encodeURIComponent(host)}`), '解除に失敗しました');
      const text = d.released ? `${host} を解除しました` : (typeof d.message === 'string' && d.message) || `${host} の配信は停止しましたが、外部側の解除が残っています`;
      return { screen: await domainScreen(e, { tone: d.released ? 'ok' : 'info', message: text }), message: d.released ? '解除しました。' : '配信を止めました。' };
    },
  },
};

export const domainModule: Module = { screens: { 'hp.domain': (e) => domainScreen(e) }, ops };
