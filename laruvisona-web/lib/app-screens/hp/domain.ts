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

type DnsRecord = { purpose: string; type: 'TXT' | 'CNAME' | 'A'; name: string; value: string; recommended?: boolean; group?: string; nameHint?: string; note?: string };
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
  if (d.forwardsTo) return `このドメインで開くと、${d.forwardsTo} に自動で移ります。前に配った URL や QR コードも、そのまま使えます。`;
  if (d.status === 'failed' || d.status === 'release_pending') return 'まだ、このドメインではサイトを開けません。下の内容を確かめてください。';
  return '準備中です。まだ、このドメインではサイトを開けません。';
}

async function domainsOf(e: Env, site: string): Promise<DomainsAnswer> {
  const d = need(await e.api('GET', `/api/sites/${site}/domain`), '独自ドメインの状態を読み込めませんでした。時間をおいて、もう一度お試しください。');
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
        confirm: { title: `${d.host} を主な公開URLにしますか？`, text: 'いまの公開URLを開いた人は、新しいURLへ自動で移ります。前に配った URL や QR コードも、そのまま使えます。', ok: '主な公開URLにする' } });
    }
    if (admin && pendingRelease) {
      // 解除待ち：外の側の解除をやり直す（Web の「もう一度解除する」「記録を削除」と同じ操作）
      acts.push({ label: 'もう一度解除する', style: 'primary', method: 'DELETE', path: doPath('domain.release', { site: site.id, host: d.host }) });
    } else if (admin) {
      acts.push({ label: '解除', style: 'danger', method: 'DELETE', path: doPath('domain.release', { site: site.id, host: d.host }),
        confirm: { title: `${d.host} を解除しますか？`, text: d.isPrimary ? 'このドメインでの公開を止めます。サイトは、標準の URL で見られるようになります。' : 'このドメインの設定を外します。', ok: '解除する' } });
    }
    blocks.push({
      type: 'kv', title: d.host, rows: [
        { label: '状態', value: d.isPrimary ? `${d.label}・主な公開URL` : d.label, kind: 'badge' },
        ...(d.forwardsTo && !d.isPrimary ? [{ label: '移る先', value: d.forwardsTo }] : []),
        ...(d.lastCheckedAt ? [{ label: '前回の確認', value: shortTime(d.lastCheckedAt) }] : []),
      ],
    });
    blocks.push({ type: 'note', tone: tone(d), text: [stateText(d), d.isPrimary || d.forwardsTo ? '' : d.next, d.lastError ? `前回の確認: ${d.lastError}` : ''].filter(Boolean).join('\n') });
    if (NEEDS_DNS.has(d.status) && d.records.length) {
      blocks.push({ type: 'text', title: 'ドメインの会社の画面で、下の内容を足します', text: 'お名前.com・ムームードメインなど、ドメインを買った会社の管理画面で「DNS 設定（DNS レコード）」を開き、種類・名前・値を 1 行ずつ足します。コピーして貼り付けてください。終わったら、下の「確認する」を押します。' });
      const shown = d.records.filter((r) => r.name && r.value);   // 値の決まっていないレコード（配信先の設定が無い環境）は、出さない
      const main = shown.find((r) => r.group);                    // どちらか一方でよいもののうち、先に試すもの
      for (const r of shown) {
        const title = r.group && r !== main ? `上の 1 行を足せないときは、代わりにこちら（種類：${r.type}）` : `${r.purpose}（種類：${r.type}）`;
        blocks.push({ type: 'copy', title, label: '名前', text: r.name, ...(r.nameHint ? { help: r.nameHint } : {}) });
        blocks.push({ type: 'copy', label: '値', text: r.value, ...(r.note ? { help: r.note } : {}) });
      }
    }
    if (acts.length) blocks.push({ type: 'buttons', items: acts });
  }

  if (admin && paid) {
    blocks.push({
      type: 'form', id: 'add', title: data.domains.length ? 'ドメインを足す' : 'ドメインを追加する',
      help: '「追加」を押すと、次にすることが出ます。ドメインは、いまの会社のままで大丈夫です（移す必要はありません）。',
      fields: [{ key: 'customDomain', label: 'ドメイン', type: 'text', required: true, max: 253, placeholder: 'www.example.com', help: 'https:// は付けずに、ドメインだけを入れます。' }],
      submit: { label: '追加', method: 'PUT', path: doPath('domain.add', { site: site.id }) },
    });
  } else if (admin) {
    blocks.push({ type: 'note', tone: 'info', text: '独自ドメインは、有料のプランで使えます。', action: { label: 'プランを見る', open: { plans: 'hp' } } });
  } else {
    blocks.push({ type: 'note', tone: 'info', text: '独自ドメインの追加・確認・解除は、会社の管理者だけができます。' });
  }
  blocks.push({ type: 'text', title: 'まだドメインを持っていないとき', text: `${DOMAIN_BILLING_NOTE}\n${DOMAIN_OWNERSHIP_NOTE}` });
  if (data.notes?.length && data.domains.some((d) => NEEDS_DNS.has(d.status))) blocks.push({ type: 'text', title: 'DNS の設定について', text: data.notes.map((n) => `・${n}`).join('\n') });
  return {
    screen: 'hp.domain', title: '独自ドメイン',
    sub: 'お持ちのドメインを、このサイトの公開URLにします。無くても、標準の URL で公開できます。',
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
      if (r.status === 400 || r.status === 409) throw fieldError('customDomain', typeof r.data?.error === 'string' ? r.data.error : 'このドメインは、追加できませんでした。入れた文字を確かめてください。');
      const d = need(r, 'ドメインを追加できませんでした。時間をおいて、もう一度お試しください。');
      return { screen: await domainScreen(e, { tone: 'ok', message: `${d.host ?? raw} を追加しました。次は、下の内容をドメインの会社の画面で足してください。終わったら「確認する」を押します。` }), message: '追加しました。' };
    },
  },
  'domain.verify': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const host = hostOf(e);
      const d = need(await e.api('POST', `/api/sites/${site.id}/domain/verify`, { host }), '確かめられませんでした。時間をおいて、もう一度お試しください。');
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
      need(await e.api('POST', `/api/sites/${site.id}/domain/primary`, { host }), '切り替えられませんでした。時間をおいて、もう一度お試しください。');
      return { screen: await domainScreen(e, { tone: 'ok', message: `${host} を主な公開URLにしました。前の公開URLを開いた人は、このURLへ自動で移ります（前のドメインは、解除しなくて大丈夫です）。` }), message: '主な公開URLにしました。' };
    },
  },
  'domain.release': {
    method: 'DELETE',
    async run(e) {
      const site = await siteSummary(e);
      const host = hostOf(e);
      const d = need(await e.api('DELETE', `/api/sites/${site.id}/domain?host=${encodeURIComponent(host)}`), '解除できませんでした。時間をおいて、もう一度お試しください。');
      const text = d.released ? `${host} を解除しました。` : (typeof d.message === 'string' && d.message) || `${host} では、もうサイトは開きません。片付けが 1 つ残っています。`;
      return { screen: await domainScreen(e, { tone: d.released ? 'ok' : 'info', message: text }), message: d.released ? '解除しました。' : 'このドメインでの公開を止めました。' };
    },
  },
};

export const domainModule: Module = { screens: { 'hp.domain': (e) => domainScreen(e) }, ops };
