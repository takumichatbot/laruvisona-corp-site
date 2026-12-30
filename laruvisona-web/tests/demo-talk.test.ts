// LARU CALL の受付の AI と話してみる段（2026-12-03・オーナー「ブラウザで AI と話して試す を laruvisona の HP などにも表示させてほしい」）。
// ⚠️ 窓の本体は larubot.tokyo の laru-demo-talk.js（上限・止め札・記録しないことは向こうで守る）。こちらは置き場所だけ。
// ⚠️ 公開のデモがオフのあいだは、段ごと出ない。空の段・壊れたボタンを見せない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('会社トップ: 製品の段の直後に置く。最初は隠したまま描く（窓の側が出す）', () => {
  const top = read('components/immersive/CompanyExperience.tsx');
  assert.match(top, /import DemoTalk from "@\/components\/company\/DemoTalk";/);
  assert.match(top, /<Products index=\{product\} setIndex=\{setProduct\}(?: extra=\{extraRoutes\})? \/>[\s\S]{0,400}<DemoTalk \/>\s*<Users \/>/);
  const c = read('components/company/DemoTalk.tsx');
  assert.match(c, /data-laru-demo-talk-section\s+hidden\s+style=\{\{ display: 'none' \}\}/, '最初は hidden（オフ・読み込めないときに空の段を出さない）');
  assert.match(c, /data-laru-demo-talk\n\s+data-base=\{BASE\}/);
  assert.match(c, /const BASE = 'https:\/\/larubot\.tokyo';/);
  assert.match(c, /s\.src = `\$\{BASE\}\/static\/laru-demo-talk\.js`;/);
  assert.match(c, /export default memo\(DemoTalk\);/, '親の描き直しで、窓が切り替えた表示を巻き戻さない');
  assert.match(c, /api\(\)\?\.stopAll\(\);/, 'ページを離れるとき、つながったままの通話を残さない');
  // 鍵・AI の会社の入口は、こちらには無い（SDP の受け渡しは larubot.tokyo の口だけ）
  for (const bad of ['api.openai.com', 'Bearer', 'sk-', 'getUserMedia', 'RTCPeerConnection']) assert.ok(!c.includes(bad), bad);
});

test('書くのは実際の動きだけ: 行わないことを書く。効果の数字・言い過ぎを書かない', () => {
  const c = read('components/company/DemoTalk.tsx');
  assert.match(c, /ブラウザのマイクでつながります。電話はかかりません。/, '行のつなぎ目に空白を入れない');
  assert.match(c, /1回 2分まで。ログインも登録も要りません。/);
  assert.match(c, /お試しなので、受付の記録・折り返し・予約の手配は行いません。/);
  assert.match(c, /href=\{`\$\{BASE\}\/laru-call`\}/, '料金・申込の正本は LARU CALL のページ');
  for (const bad of ['必ず', '導入社', '社が導入', '業界No', '満足度', '%', '人間と同じ', '完璧']) assert.ok(!c.includes(bad), bad);
});

test('LARU CALL のタブから段へ下りる道は、段が出ているあいだだけ', () => {
  const top = read('components/immersive/CompanyExperience.tsx');
  assert.match(top, /\{p\.id === "call" && \(\s*<a href="#lv-demo" className="lv-text-link lv-demo-jump">/);
  assert.match(read('components/company/DemoTalk.tsx'), /id="lv-demo"/);
  const css = read('components/immersive/company.css');
  assert.match(css, /\.lv-demo-jump \{\n  display: none;\n\}/, '既定は出さない（デモがオフのときに、行き先の無い道を見せない）');
  assert.match(css, /\.lv-experience:has\(\.lv-demo:not\(\[hidden\]\)\) \.lv-product-copy \.lv-demo-jump \{\n  display: inline-flex;/);
});

test('見た目: 隠しているあいだは場所を取らない。スマホ幅では縦に並べる', () => {
  const css = read('components/immersive/company.css');
  assert.match(css, /\.lv-demo\[hidden\] \{\n  display: none;\n\}/);
  assert.match(css, /@media \(max-width: 900px\) \{\n  \.lv-demo \{[\s\S]{0,120}\}\n  \.lv-demo-body \{\n    grid-template-columns: 1fr;/);
});

test('プライバシーポリシー: AI チャットとお試しで、何がどこへ送られるか。会話は保存しない', () => {
  const p = read('app/privacy/page.tsx');
  assert.match(p, /title: '6\. AIチャット・AI電話受付のお試しについて'/);
  assert.match(p, /ブラウザのマイクの音声が、応答を作るためにAIの提供会社（OpenAI）へ送られます。/);
  assert.match(p, /このお試しの会話を、当社は録音・保存しません。/);
  assert.match(p, /https:\/\/larubot\.tokyo\/privacy/);
  assert.match(p, /最終更新日: 2026年12月22日/);
  const titles = Array.from(p.matchAll(/title: '(\d)\. /g)).map(m => Number(m[1]));
  assert.deepEqual(titles, [1, 2, 3, 4, 5, 6, 7, 8, 9], '番号が飛んでいない');
});

test('既定の題・共有の絵は、会社トップの言葉（創造を、実装する。）。古い言い回しを残さない', () => {
  const root = read('app/layout.tsx');
  assert.match(root, /const SITE_TITLE = '株式会社LaruVisona \| 創造を、実装する。';/);
  assert.match(root, /LARU HP・LARUbot・LARU CALL/);
  const og = read('app/opengraph-image.tsx');
  assert.match(og, /創造を、実装する。/);
  assert.match(og, /\['LARU HP', 'LARUbot', 'LARU CALL', '受託開発'\]/);
  for (const f of [root, og]) assert.ok(!f.includes('「想像」'), '古い言い回しが残っている');
  assert.match(read('app/page.tsx'), /自社サービスLARU HP・LARUbot・LARU CALLを企画から運用まで/);
});

test('プライバシーポリシー：LARU アプリの章（集める情報・AI の会社へ送る内容と同意・預ける会社・消し方）。アプリの「AI に送る内容」と同じ送り先', () => {
  const page = read('app/privacy/page.tsx');
  assert.match(page, /id="laru-app"/);
  for (const line of ['電話（LARU CALL）：通話の音声と文字（留守番電話の音声を含みます）、お客さまのお名前・電話番号・ご用件、会社の Q&A と会社の情報、AI からかける電話で担当者が入れた「お伝えすること」 → OpenAI、Google（Gemini）', 'チャット（LARUbot）：お客さまとの会話と画像、登録した Q&A・資料・商品、名刺の写真、メールの内容、お客さま・案件の情報（お名前・会社名・対応の記録）、会社の情報 → Google（Gemini）、OpenAI', 'SEO（LARU SEO）：キーワード、記事の文、会社の紹介、調べるサイトの URL と公開されている中身、ホームページのチャットでお客さまが書いた質問（キーワードを拾うとき） → Google（Gemini）、OpenAI', 'HP（LARU HP）：サイトの文、お問い合わせ・会話・口コミの内容 → Anthropic（Claude）／AI で写真を作るときの説明の文、取り込むホームページの URL と公開されている中身 → Google（Gemini）']) assert.ok(page.includes(line), line);
  assert.match(page, /同意をいただきます。同意は、アプリの「アカウントと契約」の「AI に送る内容」から、いつでも取り消せます/);
  assert.match(page, /この方針と同じ水準で情報を守ることを求めます/);
  assert.match(page, /「アカウントの削除へ進む」から、いつでもアカウントを削除できます/);
  // LARU HP のポリシー：いまの預け先と、AI の機能の送り先
  const hp = read('app/laruHP/privacy/page.tsx');
  assert.match(hp, /7\. AIの機能について/); assert.match(hp, /Anthropic（Claude）へ送られます/); assert.match(hp, /Amazon Web Services：写真・ファイルの保管/);
  assert.doesNotMatch(hp, /データはSupabase（PostgreSQL）に暗号化して保存されます/);
});
