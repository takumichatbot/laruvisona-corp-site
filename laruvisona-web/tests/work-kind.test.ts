import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WORKS } from '../lib/works-data.ts';
import { FLASTAL_OPERATOR, WORK_KIND } from '../lib/work-kind.ts';
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PAGES = ['components/immersive/CompanyExperience.tsx', 'app/services/page.tsx', 'app/works/page.tsx', 'app/works/[slug]/page.tsx'];

test('自社プロダクトと受託開発：どのページも、同じ言い方（lib/work-kind.ts）から出す', () => {
  for (const p of PAGES) {
    const s = read(p);
    assert.match(s, /WORK_KIND/, p);
    assert.doesNotMatch(s, /クライアントのサービス開発|role: ["']自社プロダクト/, `${p}：言い方を、じかに書かない`);
  }
  assert.match(WORK_KIND.client.role, /受託開発/); assert.match(WORK_KIND.own.role, /自社プロダクト/);
});

test('実績：だれが運営しているサービスかと、当社の担当を、全部に書く。FLASTAL は受託開発で、当社の運営とは書かない', () => {
  for (const w of WORKS) { assert.ok(w.operator && w.scope, w.slug); if (w.kind === 'own') assert.equal(w.operator, '株式会社LaruVisona', w.slug); }
  const f = WORKS.find((w) => w.slug === 'flastal')!;
  assert.equal(f.kind, 'client'); assert.equal(f.operator, FLASTAL_OPERATOR); assert.doesNotMatch(f.scope, /すべて/); assert.match(f.scope, /企画はクライアント/);
  assert.doesNotMatch(read('app/works/page.tsx'), /企画・設計・開発・運用まで手がけた/, '受託の FLASTAL も、企画から手がけたように読める');
  assert.doesNotMatch(read('lib/organization-ld.ts').replace(/\/\/.*$/gm, ''), /flastal/i, '会社の構造化データに、クライアントのサービスを入れない');
});

test('LARUbot の説明に、いまは無い機能・確かめられない数を書かない', () => {
  const t = JSON.stringify(WORKS.filter((w) => w.kind === 'own'));
  assert.doesNotMatch(t, /全\s*\d+\s*機能|リアルタイムAI音声通話|約5分|15業種|10業種/);
});
