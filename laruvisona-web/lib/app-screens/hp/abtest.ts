/* HP の画面の記述：A/B テスト（同じ種類の節の A 案と B 案を、訪問者の半分ずつに見せて、問い合わせが多い方を選ぶ）。2026-12-17

  Web の /laruHP/ab-test と同じ仕事。見た数と、見た人のうち問い合わせた割合で比べる（lib/ab-test.ts）。
  ・B 案を作るのは「ページとデザイン」の節の画面（B 案を作る）。B 案を作ったら、公開し直すと訪問者に出る
  ・始める（数え直す）：見た数を 0 にし、今日から問い合わせを数える
  ・決める：勝った案だけを残す（負けた案の節を消す。B に決めたら B 案がふつうの節になる）。公開し直すとサイトに出る
*/
import { abBaseRate, abSampleNeeded, applyAbWinner, type AbVerdict, type Variant } from '@/lib/ab-test';
import { blockLabel } from '@/lib/studio-schema';
import { canWrite, need, type Env, type Module, type OpEnv } from '../registry';
import { AppFail, count, doPath, fieldError, longDate, toScreen, vText, type Action, type Block, type Screen } from '../wire';
import { loadSite, siteIdOf } from './common';

type Results = {
  views: Record<Variant, number>; conversions: Record<Variant, number>; startedAt: string | null; autoEndDays: number;
  winner: Variant | null; notes: Record<Variant, string>; pairs: Array<{ pageId: string; pageName: string; type: string }>; verdict: AbVerdict;
};
async function resultsOf(e: Env, site: string): Promise<Results> {
  return need(await e.api('GET', `/api/sites/${site}/ab-results`), 'A/B テストの結果を読み込めませんでした。') as Results;
}

async function abScreen(e: Env): Promise<Screen> {
  const site = siteIdOf(e);
  const r = await resultsOf(e, site);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  if (!r.pairs.length) {
    blocks.push({ type: 'note', tone: 'info', text: r.winner
      ? `前のテストは ${r.winner.toUpperCase()} 案に決めました。新しく比べるときは、「ページとデザイン」で節を開き、「B 案を作る」から作ってください。`
      : 'まだ B 案がありません。「ページとデザイン」で比べたい節（最初の画面・ひと押し など）を開き、「B 案を作る」から作ってください。B 案を作って公開し直すと、訪問者の半分に B 案が出ます。' });
    blocks.push({ type: 'buttons', items: [{ label: 'ページとデザインへ', open: toScreen('hp.edit', { site }) }] });
    return { screen: 'hp.abtest', title: 'A/Bテスト', blocks };
  }
  const label = (p: Results['pairs'][number]) => `${p.pageName}の「${blockLabel({ id: '', type: p.type, data: {} } as never)}」`;
  blocks.push({ type: 'text', text: `比べている節：${r.pairs.map(label).join('・')}` });
  if (r.startedAt) blocks.push({ type: 'text', text: `${longDate(r.startedAt)}から数えています（目安 ${r.autoEndDays} 日）。` });
  const rate = (v: Variant) => `${r.verdict.rate[v]}%`;
  blocks.push({ type: 'stats', title: '結果', items: [
    { label: 'A 案を見た人', value: count(r.views.a) }, { label: 'B 案を見た人', value: count(r.views.b) },
    { label: 'A 案の問い合わせ', value: `${count(r.conversions.a)}（${rate('a')}）` }, { label: 'B 案の問い合わせ', value: `${count(r.conversions.b)}（${rate('b')}）` },
  ] });
  blocks.push({ type: 'note', tone: r.verdict.decided ? 'ok' : 'info', text: r.verdict.text });
  if (!r.verdict.decided) {
    // 要る人数の目安（Web の画面と同じ計算。lib/ab-test.ts abSampleNeeded）
    const base = abBaseRate(r.views, r.conversions);
    const n = (lift: number) => count(abSampleNeeded(base.rate, lift));
    blocks.push({ type: 'text', text: `決めるのに要る人数の目安（それぞれの案）：1.2 倍の差なら約 ${n(0.2)} 人・1.5 倍なら約 ${n(0.5)} 人・2 倍なら約 ${n(1)} 人。いまの問い合わせの割合 ${Math.round(base.rate * 1000) / 10}%${base.assumed ? '（まだ問い合わせが無いので 3% と見ています）' : ''}で計算しています。` });
  }
  blocks.push({
    type: 'form', id: 'notes', title: 'それぞれの案のメモ', help: '何を変えたかを書いておくと、決めるときに分かりやすくなります。',
    fields: (['a', 'b'] as const).map((v) => ({ key: v, label: `${v.toUpperCase()} 案`, type: 'textarea' as const, value: r.notes[v], max: 200, readonly: !write })),
    ...(write ? { submit: { label: 'メモを保存', method: 'PATCH' as const, path: doPath('abtest.notes', { site }) } } : {}),
  });
  if (write) {
    const decide = (v: Variant): Action => ({
      label: `${v.toUpperCase()} 案に決める`, style: r.verdict.decided && r.verdict.leader === v ? 'primary' : 'secondary', method: 'POST', path: doPath('abtest.winner', { site, winner: v }), then: 'reload',
      confirm: { title: `${v.toUpperCase()} 案に決めますか？`, text: v === 'a' ? 'B 案の節を消して、テストを終えます。公開し直すと、サイトに出ます。' : 'A 案の節を消し、B 案をふつうの節にして、テストを終えます。公開し直すと、サイトに出ます。', ok: '決める' },
    });
    blocks.push({ type: 'buttons', items: [
      decide('a'), decide('b'),
      { label: r.startedAt ? '数え直す（今日から）' : 'テストを始める（今日から数える）', method: 'POST', path: doPath('abtest.start', { site }), then: 'reload',
        confirm: { title: '今日から数えますか？', text: 'これまでの見た数を 0 にして、今日からの問い合わせを数えます。', ok: '数え直す' } },
    ] });
  }
  return { screen: 'hp.abtest', title: 'A/Bテスト', blocks };
}

const ops: Module['ops'] = {
  'abtest.notes': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      const patch: Record<string, string> = {};
      for (const v of ['a', 'b'] as const) {
        const t = vText(e.values, v);
        if (t === undefined) continue;
        if (t.length > 200) throw fieldError(v, '200 字までです。');
        patch[v === 'a' ? 'abVariantANote' : 'abVariantBNote'] = t.trim();
      }
      need(await e.api('PATCH', `/api/sites/${site}`, { settings_patch: patch }), 'メモを保存できませんでした。');
      return { message: 'メモを保存しました。' };
    },
  },
  'abtest.start': {
    method: 'POST',
    async run(e: OpEnv) {
      const site = siteIdOf(e);
      need(await e.api('PATCH', `/api/sites/${site}`, { settings_patch: { abStats: null, abWinner: null, abTestStartedAt: e.now.toISOString() } }), '始められませんでした。');
      return { message: '今日から数えます。' };
    },
  },
  'abtest.winner': {
    method: 'POST',
    async run(e: OpEnv) {
      const winner = e.params.winner === 'a' || e.params.winner === 'b' ? e.params.winner : null;
      if (!winner) throw new AppFail(400, '決める案を選び直してください。');
      const { site, version } = await loadSite(e);
      const applied = applyAbWinner(site.blocks_json, winner);
      if (!applied.changed) throw new AppFail(409, '比べている節がありません（ほかの画面で変わっています）。画面を読み込み直してください。');
      const r = await e.api('PUT', `/api/sites/${site.id}`, {
        blocks_json: applied.blocks_json, settings_json_patch: { abWinner: winner, abStats: null, abTestStartedAt: null }, ...(version ? { expected_version: version } : {}),
      });
      if (r.status === 409 && r.data?.code === 'version_conflict') throw new AppFail(409, 'ほかの画面か端末で、このサイトが更新されています。画面を読み込み直してから、もう一度お試しください。', { code: 'version_conflict' });
      need(r, '決められませんでした。');
      return { message: `${winner.toUpperCase()} 案に決めました。${site.published ? '公開し直すと、サイトに出ます。' : ''}` };
    },
  },
};

export const abtestModule: Module = { screens: { 'hp.abtest': abScreen }, ops };
